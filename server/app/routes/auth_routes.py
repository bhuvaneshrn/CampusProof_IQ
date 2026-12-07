import io
import json
import os
import re
import time
from functools import partial
from pathlib import Path
from typing import Optional

import bcrypt
from anyio import from_thread
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from pypdf import PdfReader

from ..auth import APP_ENV, PRIVILEGED_ROLES, decode_token, get_current_user, invalidate_user, sign_token
from ..db import query, query_all, query_one
from ..mfa import begin_enrollment, consume_login_code, encrypt_secret, verify_enrollment
from ..redis_store import cache_get, cache_set
from ..security import demo_mode, login_throttle
from ..services.audit import log_audit
from ..services.github import analyze_github_repository

router = APIRouter()

UPLOAD_DIR = Path(__file__).resolve().parent.parent.parent / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


def _extract_resume_text(raw_bytes: bytes, filename: str, content_type: str = "") -> str:
    try:
        if "pdf" in content_type.lower() or filename.lower().endswith(".pdf"):
            reader = PdfReader(io.BytesIO(raw_bytes))
            text = "\n".join((page.extract_text() or "") for page in reader.pages)
            return text[:12000]
        return raw_bytes.decode("utf-8", errors="ignore")[:12000]
    except Exception:
        return f"Uploaded file: {filename}"


def _verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def _hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode("utf-8"), bcrypt.gensalt(rounds=8)).decode("utf-8")


class LoginBody(BaseModel):
    email: str
    password: str
    mfaCode: Optional[str] = None
    githubProjectUrl: Optional[str] = None


class ChangePasswordBody(BaseModel):
    currentPassword: str
    newPassword: str


class MfaPassword(BaseModel):
    password: str


class ToggleMfaBody(MfaPassword):
    enabled: bool
    code: str
    enrollmentToken: str = ""


@router.get("/colleges")
def get_colleges():
    data = cache_get("colleges:v1")
    if data is None:
        data = {
            "colleges": query_all("SELECT id, name, code, city, tier, status FROM colleges ORDER BY id ASC"),
            "departments": query_all("SELECT id, college_id, name, code FROM departments ORDER BY id ASC"),
        }
        cache_set("colleges:v1", data, 30)
    demo_accounts = APP_ENV != "production" and (os.getenv("SEED_DEMO_DATA") or "").strip().lower() == "true"
    return JSONResponse(
        content={**data, "demoAccountsEnabled": demo_accounts},
        headers={"Cache-Control": "public, max-age=60"},
    )


@router.post("/login")
def login(body: LoginBody, request: Request):
    if not body.email or not body.password:
        raise HTTPException(status_code=400, detail="Email and password are required.")

    key = "account:" + body.email.strip().lower()
    login_throttle.check(key)

    user = query_one("SELECT * FROM users WHERE LOWER(email) = LOWER($1)", [body.email.strip()])
    if not user or not _verify_password(body.password, user["password_hash"]):
        login_throttle.fail(key)
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if user.get("status") != "active":
        raise HTTPException(status_code=403, detail="Account is disabled. Contact your administrator.")

    mfa_passed = False
    if user["role"] in PRIVILEGED_ROLES or user.get("mfa_enabled"):
        if not body.mfaCode:
            resp = {
                "mfaRequired": True,
                "role": user["role"],
                "name": user["name"],
                "message": "Privileged role requires MFA verification code.",
            }
            if demo_mode():
                resp["demoOtpHint"] = os.getenv("DEMO_MFA_CODE")
            return JSONResponse(resp, headers={"Cache-Control": "no-store"})
        result = consume_login_code(user, body.mfaCode)
        if result == "not_enrolled":
            raise HTTPException(status_code=403, detail="MFA is not enrolled for this account. Contact your administrator.")
        if result != "ok":
            login_throttle.fail(key)
            log_audit("LOGIN_MFA_FAILED", college_id=user.get("college_id"), actor_id=user["id"],
                      actor_name=user["name"], actor_role=user["role"], target_type="user", target_id=str(user["id"]))
            raise HTTPException(status_code=401, detail="Invalid MFA code.")
        mfa_passed = True
    login_throttle.reset(key)
    github_analysis = None
    gh_url = (body.githubProjectUrl or "").strip()
    if user["role"] == "student" and gh_url:
        profile = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [user["id"]])
        if profile:
            github_analysis = from_thread.run(partial(analyze_github_repository, gh_url, profile.get("github_username") or user["name"]))
            query(
                "UPDATE student_profiles SET github_project_url = $1, github_username = COALESCE(github_username, $2), github_connected = TRUE WHERE id = $3",
                [gh_url, github_analysis.get("ownerUsername"), profile["id"]],
            )
            existing_ev = query_one(
                "SELECT id FROM evidence_items WHERE student_id = $1 AND source_url = $2",
                [profile["id"], gh_url],
            )
            if not existing_ev:
                skills_slice = ", ".join((github_analysis.get("mappedSkills") or [])[:3])
                query(
                    """INSERT INTO evidence_items (student_id, college_id, type, title, source_url, linked_skills_json, status, ai_suggestion, github_analysis_json)
                       VALUES ($1,$2,'github_repo',$3,$4,$5,'Pending',$6,$7)""",
                    [
                        profile["id"],
                        user.get("college_id"),
                        f"Login Linked Repo: {github_analysis.get('fullName')}",
                        gh_url,
                        json.dumps(github_analysis.get("mappedSkills") or []),
                        f"AI suggests verifying {skills_slice} from {github_analysis.get('fullName')}.",
                        json.dumps(github_analysis),
                    ],
                )

    token = sign_token(user, mfa_verified=mfa_passed)
    college = query_one("SELECT id, name, code, city FROM colleges WHERE id = $1", [user["college_id"]]) if user.get("college_id") else None

    log_audit(
        "USER_LOGIN",
        college_id=user.get("college_id"),
        university_id=user.get("university_id"),
        actor_id=user["id"],
        actor_name=user["name"],
        actor_role=user["role"],
        target_type="user",
        target_id=str(user["id"]),
        details={"mfaPassed": mfa_passed, "githubLinked": bool(gh_url)},
    )

    return {
        "token": token,
        "user": {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "role": user["role"],
            "collegeId": user.get("college_id"),
            "universityId": user.get("university_id"),
            "department": user.get("department"),
            "mfaEnabled": bool(user.get("mfa_enabled")),
            "college": college,
        },
        "githubAnalysis": github_analysis,
    }


@router.post("/register", status_code=201)
def register(
    name: str = Form(...),
    email: str = Form(...),
    password: str = Form(...),
    collegeId: str = Form(...),
    branch: str = Form("CSE"),
    batchYear: str = Form("2026"),
    cgpa: str = Form("7.5"),
    backlogs: str = Form("0"),
    rollNo: str = Form(""),
    githubUsername: str = Form(""),
    githubProjectUrl: str = Form(""),
    targetRole: str = Form("Backend Developer"),
    resumeText: str = Form(""),
    resume: Optional[UploadFile] = File(None),
):
    if not name or not email or not password or not collegeId:
        raise HTTPException(status_code=400, detail="Name, email, password, and college are required.")

    existing = query_one("SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [email.strip()])
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    college = query_one("SELECT * FROM colleges WHERE id = $1", [int(collegeId)])
    if not college:
        raise HTTPException(status_code=404, detail="Selected college not found.")

    pw_hash = _hash_password(password)
    user = query_one(
        """INSERT INTO users (college_id, university_id, department, role, name, email, password_hash, status, mfa_enabled)
           VALUES ($1,$2,$3,'student',$4,$5,$6,'active',FALSE) RETURNING *""",
        [college["id"], college["university_id"], branch, name.strip(), email.strip().lower(), pw_hash],
    )

    file_resume_text = ""
    file_url = None
    if resume and resume.filename:
        raw_bytes = from_thread.run(resume.read)
        safe_name = re.sub(r"[^a-zA-Z0-9._-]", "_", resume.filename)
        saved_name = f"{int(time.time() * 1000)}-{safe_name}"
        (UPLOAD_DIR / saved_name).write_bytes(raw_bytes)
        file_url = f"/uploads/{saved_name}"
        file_resume_text = _extract_resume_text(raw_bytes, resume.filename, resume.content_type or "")

    combined_resume = "\n\n".join(x for x in [resumeText.strip(), file_resume_text.strip()] if x).strip()

    gh_analysis = None
    if githubProjectUrl.strip():
        gh_analysis = from_thread.run(partial(analyze_github_repository, githubProjectUrl.strip(), githubUsername or name))

    try:
        cgpa_val = float(cgpa)
    except Exception:
        cgpa_val = 7.5
    try:
        backlogs_val = int(backlogs)
    except Exception:
        backlogs_val = 0

    sp_row = query_one(
        """INSERT INTO student_profiles
           (user_id, college_id, roll_no, branch, batch_year, cgpa, backlogs, target_roles_json,
            github_username, github_project_url, github_connected, resume_text, resume_file_url,
            placement_status, readiness_score, profile_completeness)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'unplaced',62,$14) RETURNING id""",
        [
            user["id"],
            college["id"],
            rollNo or f"{college['code']}{batchYear}{branch}{user['id']}",
            branch,
            batchYear,
            cgpa_val,
            backlogs_val,
            json.dumps([targetRole]),
            githubUsername or (gh_analysis or {}).get("ownerUsername") or "",
            githubProjectUrl or "",
            bool(githubProjectUrl.strip() or githubUsername.strip()),
            combined_resume,
            file_url,
            80 if (combined_resume or githubProjectUrl.strip()) else 60,
        ],
    )
    student_id = sp_row["id"]

    if gh_analysis and gh_analysis.get("languages"):
        for lang in gh_analysis["languages"][:4]:
            query(
                """INSERT INTO skills (student_id, college_id, name, taxonomy_code, state, source, confidence, evidence_summary, explanation)
                   VALUES ($1,$2,$3,'ESCO-ICT-2511','Evidence-linked','GitHub Repo (Pending T&P)',$4,$5,$6)""",
                [
                    student_id,
                    college["id"],
                    lang["name"],
                    min(90, round(55 + lang["percentage"] / 2)),
                    f"Detected {lang['percentage']}% in {gh_analysis['fullName']}",
                    f"Imported from {gh_analysis['fullName']} during registration.",
                ],
            )
        skills_slice = ", ".join((gh_analysis.get("mappedSkills") or [])[:3])
        query(
            """INSERT INTO evidence_items (student_id, college_id, type, title, source_url, linked_skills_json, status, ai_suggestion, github_analysis_json)
               VALUES ($1,$2,'github_repo',$3,$4,$5,'Pending',$6,$7)""",
            [
                student_id,
                college["id"],
                f"Initial Repo: {gh_analysis['fullName']}",
                githubProjectUrl,
                json.dumps(gh_analysis.get("mappedSkills") or []),
                f"AI recommends verification of {skills_slice}.",
                json.dumps(gh_analysis),
            ],
        )

    if file_url or combined_resume:
        query(
            """INSERT INTO evidence_items (student_id, college_id, type, title, file_url, status, ai_suggestion)
               VALUES ($1,$2,'resume','Uploaded Student Resume',$3,'Pending','Ready for Groq AI Resume Enhancement & Skill Extraction')""",
            [student_id, college["id"], file_url],
        )

    log_audit(
        "STUDENT_SELF_REGISTERED",
        college_id=college["id"],
        university_id=college["university_id"],
        actor_id=user["id"],
        actor_name=user["name"],
        actor_role="student",
        target_type="student",
        target_id=str(student_id),
        details={"branch": branch, "githubLinked": bool(githubProjectUrl.strip()), "resumeUploaded": bool(file_url or combined_resume)},
    )

    token = sign_token(user)
    return {
        "token": token,
        "user": {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "role": user["role"],
            "collegeId": college["id"],
            "universityId": college["university_id"],
            "department": branch,
            "college": college,
        },
        "githubAnalysis": gh_analysis,
    }


@router.get("/me")
def get_me(current_user: dict = Depends(get_current_user)):
    from ..fastpaths import me_data
    return me_data(current_user["id"])


@router.post("/change-password")
def change_password(body: ChangePasswordBody, request: Request, current_user: dict = Depends(get_current_user)):
    if not body.currentPassword or not body.newPassword or len(body.newPassword) < 6:
        raise HTTPException(status_code=400, detail="Provide current password and a new password (min 6 characters).")
    user = query_one("SELECT * FROM users WHERE id = $1", [current_user["id"]])
    if not _verify_password(body.currentPassword, user["password_hash"]):
        raise HTTPException(status_code=400, detail="Current password is incorrect.")
    if len(body.newPassword.encode()) > 72:
        raise HTTPException(400, "Password must be at most 72 UTF-8 bytes.")
    updated = query_one(
        "UPDATE users SET password_hash = $1, session_version = session_version + 1 "
        "WHERE id = $2 AND session_version = $3 RETURNING *",
        [_hash_password(body.newPassword), user["id"], user["session_version"]],
    )
    if not updated:
        raise HTTPException(409, "Account settings changed. Sign in again.")
    invalidate_user(user["id"])
    log_audit(
        "PASSWORD_CHANGED",
        college_id=user.get("college_id"),
        university_id=user.get("university_id"),
        actor_id=user["id"],
        actor_name=user["name"],
        actor_role=user["role"],
        target_type="user",
        target_id=str(user["id"]),
    )
    return {"message": "Password updated successfully.", "token": sign_token(updated, mfa_verified=bool(decode_token(request).get("mfa")))}


def verify_settings_password(current_user, password):
    user = query_one("SELECT * FROM users WHERE id = $1", [current_user["id"]])
    key = "mfa-settings:" + str(current_user["id"])
    login_throttle.check(key)
    if not user or not _verify_password(password, user["password_hash"]):
        login_throttle.fail(key)
        raise HTTPException(401, "Current password is incorrect.")
    return user, key


@router.post("/mfa/setup")
def setup_mfa(body: MfaPassword, current_user: dict = Depends(get_current_user)):
    user, _ = verify_settings_password(current_user, body.password)
    if user["mfa_enabled"] and user["mfa_secret"]:
        raise HTTPException(409, "An authenticator is already enrolled.")
    return JSONResponse(begin_enrollment(user), headers={"Cache-Control": "no-store"})


@router.post("/toggle-mfa")
def toggle_mfa(body: ToggleMfaBody, current_user: dict = Depends(get_current_user)):
    user, key = verify_settings_password(current_user, body.password)
    if body.enabled:
        if user["mfa_enabled"] and user["mfa_secret"]:
            raise HTTPException(409, "An authenticator is already enrolled.")
        secret, step = verify_enrollment(user, body.enrollmentToken, body.code)
        if step is None:
            login_throttle.fail(key)
            raise HTTPException(401, "Invalid authenticator code.")
        stored = encrypt_secret(secret)
    else:
        if user["role"] in PRIVILEGED_ROLES:
            raise HTTPException(403, "This role requires MFA.")
        if consume_login_code(user, body.code) != "ok":
            login_throttle.fail(key)
            raise HTTPException(401, "Invalid authenticator code.")
        stored, step = None, None
    updated = query_one(
        """UPDATE users SET mfa_enabled = $1, mfa_secret = $2, mfa_last_step = $3,
                              session_version = session_version + 1
           WHERE id = $4 AND session_version = $5 AND status = 'active' RETURNING *""",
        [body.enabled, stored, step, user["id"], user["session_version"]],
    )
    if not updated:
        raise HTTPException(409, "Account settings changed. Sign in again.")
    invalidate_user(user["id"])
    login_throttle.reset(key)
    log_audit("MFA_ENABLED" if body.enabled else "MFA_DISABLED",
              college_id=user.get("college_id"), university_id=user.get("university_id"),
              actor_id=user["id"], actor_name=user["name"], actor_role=user["role"],
              target_type="user", target_id=str(user["id"]))
    return {"mfaEnabled": body.enabled, "token": sign_token(updated, mfa_verified=body.enabled)}


@router.post("/notifications/{notif_id}/read")
def mark_notification_read(notif_id: int, current_user: dict = Depends(get_current_user)):
    query("UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2", [notif_id, current_user["id"]])
    return {"ok": True}
