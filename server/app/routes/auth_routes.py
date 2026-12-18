import io
import json
import logging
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

from ..auth import APP_ENV, decode_token, get_current_user, invalidate_user, sign_token
from ..db import get_db_mode, query, query_all, query_one, safe_json_parse, transaction
from ..redis_store import cache_get, cache_set
from ..security import RESUME_TYPES, demo_mode, login_throttle, read_validated_upload, store_upload
from ..services.audit import log_audit
from ..services.github import analyze_github_repository
from .files_routes import file_url_for

router = APIRouter()

DEMO_ACCOUNTS = [
    {"label": "Main Administrator", "email": "main-admin@example.test", "role": "main_admin"},
    {"label": "University Administrator", "email": "university-admin@example.test", "role": "university_admin"},
    {"label": "College Administrator A", "email": "college-admin-a@example.test", "role": "college_admin"},
    {"label": "College Administrator B", "email": "college-admin-b@example.test", "role": "college_admin"},
    {"label": "Placement Officer A", "email": "placement-officer-a@example.test", "role": "tnp_officer"},
    {"label": "Placement Officer B", "email": "placement-officer-b@example.test", "role": "tnp_officer"},
    {"label": "Department Coordinator", "email": "coordinator@example.test", "role": "dept_coordinator"},
    {"label": "Mentor", "email": "mentor@example.test", "role": "mentor"},
    {"label": "Recruiter", "email": "recruiter@example.test", "role": "recruiter"},
    *[
        {"label": f"Demo Student {index:02d}", "email": f"student{index:02d}@example.test", "role": "student"}
        for index in range(1, 19)
    ],
]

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
    githubProjectUrl: Optional[str] = None


class ChangePasswordBody(BaseModel):
    currentPassword: str
    newPassword: str


def _directory_public() -> bool:
    """PUBLIC_COLLEGE_DIRECTORY=false hides the list of colleges from anyone not signed in (multi-university deployments).
    Students then sign up with their college code, which the college shares with them."""
    return (os.getenv("PUBLIC_COLLEGE_DIRECTORY") or "true").strip().lower() != "false"


@router.get("/colleges")
def get_colleges():
    data = cache_get("colleges:v2")
    if data is None:
        if _directory_public():
            # Only what the sign-up form needs, and only active colleges: no tier or status, nothing about suspended tenants.
            data = {
                "colleges": query_all("SELECT id, name, code, city FROM colleges WHERE status = 'active' ORDER BY id ASC"),
                "departments": query_all("SELECT d.id, d.college_id, d.name, d.code FROM departments d JOIN colleges c ON c.id = d.college_id "
                                         "WHERE c.status = 'active' ORDER BY d.id ASC"),
            }
        else:
            data = {"colleges": [], "departments": [], "directoryHidden": True}
        cache_set("colleges:v2", data, 30)
    demo_password = (os.getenv("DEMO_ACCOUNT_PASSWORD") or "").strip()
    demo_accounts = (
        APP_ENV != "production"
        and (os.getenv("SEED_DEMO_DATA") or "").strip().lower() == "true"
        and (os.getenv("PUBLIC_DEMO_ACCESS") or "").strip().lower() == "true"
        and len(demo_password) >= 16
    )
    return JSONResponse(
        content={
            **data,
            "demoAccountsEnabled": demo_accounts,
            "demoAccounts": DEMO_ACCOUNTS if demo_accounts else [],
            "demoAccountPassword": demo_password if demo_accounts else None,
        },
        headers={"Cache-Control": "no-store" if demo_accounts else "public, max-age=60"},
    )


@router.post("/login")
def login(body: LoginBody, request: Request):
    if not body.email or not body.password:
        raise HTTPException(status_code=400, detail="Email and password are required.")

    if get_db_mode() == "sqlite-fallback":
        raise HTTPException(status_code=503, detail="Sign-in is temporarily unavailable because the account database could not be reached.")

    key = "account:" + body.email.strip().lower()
    login_throttle.check(key)

    user = query_one("SELECT * FROM users WHERE LOWER(email) = LOWER($1)", [body.email.strip()])
    if not user or not _verify_password(body.password, user["password_hash"]):
        login_throttle.fail(key)
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if user.get("status") != "active":
        raise HTTPException(status_code=403, detail="Account is disabled. Contact your administrator.")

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

    elif user["role"] == "student":
        # No link typed at sign-in: show the analysis already saved for the student's own repository (no GitHub call is made).
        profile = query_one("SELECT id FROM student_profiles WHERE user_id = $1", [user["id"]])
        saved = query_one(
            "SELECT github_analysis_json FROM evidence_items WHERE student_id = $1 AND type = 'github_repo' AND github_analysis_json IS NOT NULL ORDER BY id DESC LIMIT 1",
            [profile["id"]],
        ) if profile else None
        cached = safe_json_parse((saved or {}).get("github_analysis_json"), None)
        if isinstance(cached, dict) and cached.get("fullName"):
            github_analysis = cached

    token = sign_token(user)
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
        details={"githubLinked": bool(gh_url)},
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
            "college": college,
        },
        "githubAnalysis": github_analysis,
    }


@router.post("/register", status_code=201)
def register(
    name: str = Form(...),
    email: str = Form(...),
    password: str = Form(...),
    collegeId: str = Form(""),
    collegeCode: str = Form(""),
    branch: str = Form("CSE"),
    batchYear: str = Form("2026"),
    division: str = Form(""),
    twelfthPct: str = Form(""),
    cgpa: str = Form("7.5"),
    backlogs: str = Form("0"),
    rollNo: str = Form(""),
    githubUsername: str = Form(""),
    githubProjectUrl: str = Form(""),
    targetRole: str = Form("Backend Developer"),
    resumeText: str = Form(""),
    resume: Optional[UploadFile] = File(None),
):
    if get_db_mode() == "sqlite-fallback":
        raise HTTPException(status_code=503, detail="Registration is temporarily unavailable because the account database could not be reached.")
    name, email = name.strip(), email.strip().lower()
    if not name or not email or not password.strip() or not (collegeId.strip() or collegeCode.strip()):
        raise HTTPException(status_code=400, detail="Name, email, password, and college are required.")
    if len(password.encode("utf-8")) > 72:
        raise HTTPException(status_code=400, detail="Password must be 72 bytes or fewer.")

    try:
        cgpa_val = float(cgpa)
        backlogs_val = int(backlogs)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="CGPA and backlogs must be valid numbers.") from exc
    if not 0 <= cgpa_val <= 10 or backlogs_val < 0:
        raise HTTPException(status_code=400, detail="CGPA must be between 0 and 10 and backlogs cannot be negative.")

    division = division.strip()[:10] or None
    twelfth_val = None
    if twelfthPct.strip():
        try:
            twelfth_val = float(twelfthPct)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="12th marks must be a valid number.") from exc
        if not 0 <= twelfth_val <= 100:
            raise HTTPException(status_code=400, detail="12th marks must be a percentage between 0 and 100.")

    existing = query_one("SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [email])
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    if collegeCode.strip():
        college = query_one("SELECT * FROM colleges WHERE LOWER(code) = LOWER($1) AND status = 'active'", [collegeCode.strip()])
    elif not _directory_public():
        raise HTTPException(status_code=400, detail="Enter your college code to sign up.")     # an id alone is guessable
    else:
        try:
            college = query_one("SELECT * FROM colleges WHERE id = $1 AND status = 'active'", [int(collegeId)])
        except ValueError:
            raise HTTPException(status_code=400, detail="Choose a college.")
    if not college:
        raise HTTPException(status_code=404, detail="Selected college not found.")

    validated_resume = None
    file_resume_text = ""
    if resume and resume.filename:
        validated_resume = from_thread.run(read_validated_upload, resume, RESUME_TYPES)
        file_resume_text = _extract_resume_text(validated_resume[0], resume.filename, resume.content_type or "")

    combined_resume = "\n\n".join(x for x in [resumeText.strip(), file_resume_text.strip()] if x).strip()

    gh_analysis = None
    if githubProjectUrl.strip():
        gh_analysis = from_thread.run(partial(analyze_github_repository, githubProjectUrl.strip(), githubUsername or name))

    pw_hash = _hash_password(password)
    stored_resume = None
    file_url = None
    try:
        if validated_resume:
            stored_resume = store_upload(*validated_resume, UPLOAD_DIR)
            file_url = file_url_for(stored_resume)
        with transaction():
            user = query_one(
                """INSERT INTO users (college_id, university_id, department, role, name, email, password_hash, status, mfa_enabled)
                   VALUES ($1,$2,$3,'student',$4,$5,$6,'active',FALSE) ON CONFLICT(email) DO NOTHING RETURNING *""",
                [college["id"], college["university_id"], branch, name, email, pw_hash],
            )

            if not user:
                raise HTTPException(status_code=409, detail="An account with this email already exists.")
            sp_row = query_one(
                """INSERT INTO student_profiles
                   (user_id, college_id, roll_no, branch, batch_year, cgpa, backlogs, target_roles_json,
                    github_username, github_project_url, github_connected, resume_text, resume_file_url,
                    placement_status, readiness_score, profile_completeness, division, twelfth_pct)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'unplaced',62,$14,COALESCE($15,'A'),COALESCE($16,78.0)) RETURNING id""",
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
                    division,
                    twelfth_val,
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
                from ..services.resume_identity import check_resume_name
                name_check = check_resume_name(name, combined_resume, readable=bool(combined_resume))
                query("UPDATE student_profiles SET resume_name_check_json = $1 WHERE id = $2", [json.dumps(name_check), student_id])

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
    except Exception:
        if stored_resume:
            try:
                (UPLOAD_DIR / stored_resume).unlink(missing_ok=True)
            except OSError:
                logging.getLogger(__name__).exception("Could not remove the failed registration upload")
        raise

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


@router.post("/notifications/{notif_id}/read")
def mark_notification_read(notif_id: int, current_user: dict = Depends(get_current_user)):
    query("UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2", [notif_id, current_user["id"]])
    return {"ok": True}
