import io
import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from pypdf import PdfReader
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

from ..auth import require_roles
from ..services.mock_registration import registration_status, require_open
from ..db import is_postgres, query, query_all, query_one, safe_json_parse, transaction, transactional
from ..services.ai import (
    build_candidate_resume_pdf,
    evaluate_mock_interview_answers,
    generate_mock_interview_from_resume,
    generate_resume_with_groq,
)
from ..security import EVIDENCE_TYPES, RESUME_TYPES, read_validated_upload, store_upload
from ..services import attestations as att
from ..services import learning_tasks as lt
from ..services.audit import log_audit
from ..services.github import analyze_github_profile, analyze_github_repository
from functools import partial
from anyio import from_thread
from .files_routes import file_available, file_url_for

router = APIRouter()

UPLOAD_DIR = Path(__file__).resolve().parent.parent.parent / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

ROLE_REQUIREMENTS = {
    "Backend Developer": {
        "mustHave": ["Node.js", "SQL", "Python", "TypeScript"],
        "preferred": ["Docker", "PostgreSQL", "REST API"],
    },
    "Full Stack Engineer": {
        "mustHave": ["React", "Node.js", "TypeScript", "SQL"],
        "preferred": ["Docker", "MongoDB", "JavaScript"],
    },
    "AI / ML Engineer": {
        "mustHave": ["Python", "Machine Learning", "SQL"],
        "preferred": ["Docker", "PowerBI", "FastAPI"],
    },
    "Cloud Platform Associate": {
        "mustHave": ["Python", "Docker", "SQL"],
        "preferred": ["Kubernetes", "TypeScript"],
    },
}


def _get_student_context(user_id: int):
    user = query_one("SELECT * FROM users WHERE id = $1", [user_id])
    student = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [user_id])
    college = query_one("SELECT * FROM colleges WHERE id = $1", [student["college_id"]]) if student else None
    return user, student, college


def _extract_file_text(raw_bytes: bytes, filename: str, content_type: str = "") -> str:
    try:
        if "pdf" in content_type.lower() or filename.lower().endswith(".pdf"):
            reader = PdfReader(io.BytesIO(raw_bytes))
            return "\n".join((p.extract_text() or "") for p in reader.pages)[:12000]
        if content_type.startswith("text/") or filename.lower().endswith((".txt", ".md")):
            return raw_bytes.decode("utf-8", errors="ignore")[:12000]
    except Exception:
        pass
    return ""


@router.get("/dashboard")
def student_dashboard(current_user: dict = Depends(require_roles("student"))):
    from ..fastpaths import student_dashboard_data
    return student_dashboard_data(current_user["id"], ROLE_REQUIREMENTS)


EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PHONE_RE = re.compile(r"^\+?[0-9][0-9 \-]{6,18}$")
GH_USER_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")


def _num_field(body: dict, key: str, label: str, lo: float, hi: float, integer: bool = False):
    v = body.get(key)
    if v is None or v == "":
        return None
    try:
        n = int(v) if integer else float(v)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"{label} must be a number.")
    if integer and float(v) != int(v):
        raise HTTPException(status_code=400, detail=f"{label} must be a whole number.")
    if not lo <= n <= hi:
        raise HTTPException(status_code=400, detail=f"{label} must be between {lo:g} and {hi:g}.")
    return n


def _text_field(body: dict, key: str, max_len: int, pattern=None, label: str = "") -> Optional[str]:
    v = body.get(key)
    if v is None:
        return None
    v = str(v).strip()
    if not v:
        return None
    if len(v) > max_len:
        raise HTTPException(status_code=400, detail=f"{label or key} is too long (max {max_len} characters).")
    if pattern is not None and not pattern.match(v):
        raise HTTPException(status_code=400, detail=f"{label or key} is not valid.")
    return v


@router.put("/profile")
def update_profile(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    cgpa = _num_field(body, "cgpa", "CGPA", 0, 10)
    twelfth_pct = _num_field(body, "twelfthPct", "12th percentage", 0, 100)
    backlogs = _num_field(body, "backlogs", "Backlogs", 0, 60, integer=True)
    branch = _text_field(body, "branch", 40, label="Branch")
    division = _text_field(body, "division", 10, label="Division")
    batch_year = _text_field(body, "batchYear", 4, re.compile(r"^(19|20)\d{2}$"), "Graduation year")
    if body.get("targetRoles") is not None:
        roles = body["targetRoles"] if isinstance(body["targetRoles"], list) else [body["targetRoles"]]
        roles = [str(r).strip()[:80] for r in roles if str(r).strip()][:5]
        if not roles:
            raise HTTPException(status_code=400, detail="Give at least one target role.")
        target_roles = json.dumps(roles)
    else:
        target_roles = None
    gh_user = _text_field(body, "githubUsername", 39, GH_USER_RE, "GitHub username")
    gh_url = _text_field(body, "githubProjectUrl", 500, re.compile(r"^https?://"), "GitHub project URL")
    lc_user = _text_field(body, "leetcodeUsername", 60, label="LeetCode username")
    lc_solved = _num_field(body, "leetcodeSolved", "LeetCode solved", 0, 10000, integer=True)
    address = _text_field(body, "address", 500, label="Address")
    phone = _text_field(body, "phone", 20, PHONE_RE, "Phone number")
    parent_phone = _text_field(body, "parentPhone", 20, PHONE_RE, "Parent phone number")
    parent_email = _text_field(body, "parentEmail", 200, EMAIL_RE, "Parent email")
    new_email = (_text_field(body, "email", 200, EMAIL_RE, "Email") or "").lower() or None

    if new_email and new_email != (current_user.get("email") or "").lower():
        dup = query_one("SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND id <> $2", [new_email, current_user["id"]])
        if dup:
            raise HTTPException(status_code=409, detail="Email ID is already in use by another account.")
        query("UPDATE users SET email = $1 WHERE id = $2", [new_email, current_user["id"]])
    if phone is not None:
        query("UPDATE users SET phone = $1 WHERE id = $2", [phone, current_user["id"]])

    query(
        """UPDATE student_profiles
           SET cgpa = COALESCE($1, cgpa),
               twelfth_pct = COALESCE($2, twelfth_pct),
               backlogs = COALESCE($3, backlogs),
               branch = COALESCE($4, branch),
               division = COALESCE($5, division),
               batch_year = COALESCE($6, batch_year),
               target_roles_json = COALESCE($7, target_roles_json),
               github_username = COALESCE($8, github_username),
               github_project_url = COALESCE($9, github_project_url),
               github_connected = CASE WHEN COALESCE($8, github_username, '') <> '' OR COALESCE($9, github_project_url, '') <> '' THEN TRUE ELSE github_connected END,
               leetcode_username = COALESCE($10, leetcode_username),
               leetcode_solved = COALESCE($11, leetcode_solved),
               address = COALESCE($12, address),
               phone = COALESCE($13, phone),
               parent_phone = COALESCE($14, parent_phone),
               parent_email = COALESCE($15, parent_email)
           WHERE id = $16""",
        [cgpa, twelfth_pct, backlogs, branch, division, batch_year, target_roles, gh_user, gh_url, lc_user, lc_solved, address, phone, parent_phone, parent_email, student["id"]],
    )

    log_audit(
        "STUDENT_PROFILE_UPDATED",
        college_id=student["college_id"],
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role="student",
        target_type="student",
        target_id=str(student["id"]),
    )
    return {"message": "Profile updated successfully."}


@router.post("/resume/upload")
def upload_resume(
    resumeText: str = Form(""),
    resume: Optional[UploadFile] = File(None),
    current_user: dict = Depends(require_roles("student")),
):
    _, student, _ = _get_student_context(current_user["id"])
    extracted_text = resumeText.strip()
    file_url = student.get("resume_file_url")

    if resume and resume.filename:
        raw_bytes, ext = from_thread.run(read_validated_upload, resume, RESUME_TYPES)
        file_url = file_url_for(store_upload(raw_bytes, ext, UPLOAD_DIR))
        text_try = _extract_file_text(raw_bytes, resume.filename, resume.content_type or "")
        extracted_text = text_try or extracted_text or f"Uploaded resume file: {resume.filename}"

    query("UPDATE student_profiles SET resume_text = $1, resume_file_url = $2 WHERE id = $3", [extracted_text, file_url, student["id"]])
    query(
        """INSERT INTO evidence_items (student_id, college_id, type, title, file_url, status, ai_suggestion)
           VALUES ($1,$2,'resume','Uploaded Student Resume',$3,'Pending','Uploaded resume ready for Groq enhancement')""",
        [student["id"], student["college_id"], file_url],
    )
    return {"message": "Resume uploaded and saved.", "resumeText": extracted_text, "fileUrl": file_url}


@router.post("/resume/gdrive")
def submit_resume_gdrive(
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles("student")),
):
    _, student, _ = _get_student_context(current_user["id"])
    gdrive_url = str(body.get("gdriveUrl") or "").strip()
    if not gdrive_url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Please enter a valid Google Drive URL (starting with https://).")
    title = str(body.get("title") or f"{current_user['name']} — Resume (Google Drive)").strip()
    query("UPDATE student_profiles SET resume_file_url = $1 WHERE id = $2", [gdrive_url, student["id"]])
    ev_row = query_one(
        """INSERT INTO evidence_items (student_id, college_id, type, title, source_url, status, ai_suggestion)
           VALUES ($1,$2,'resume',$3,$4,'Pending','Google Drive resume link submitted; awaiting T&P verification.') RETURNING id""",
        [student["id"], student["college_id"], title, gdrive_url],
    )
    log_audit(
        "RESUME_GDRIVE_SUBMITTED",
        college_id=student["college_id"],
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role="student",
        target_type="evidence",
        target_id=str(ev_row["id"]) if ev_row else str(student["id"]),
        details={"sourceUrl": gdrive_url},
    )
    return {"sourceUrl": gdrive_url, "evidenceId": ev_row["id"] if ev_row else None, "message": "Google Drive resume link submitted for T&P verification."}


_BLANK = {"", "none", "null", "undefined", "n/a", "nan"}


def _clean(v: Any) -> Optional[str]:
    if v is None:
        return None
    t = str(v).strip()
    return None if t.lower() in _BLANK else t


_PLACEHOLDER_RE = re.compile(r"\b(None|null|undefined|NaN)\b")


def _scrub(text: Any) -> str:
    """Drop ' | '-separated parts that carry a placeholder, then any stray placeholder word."""
    t = _clean(text) or ""
    parts = [p for p in t.split("|") if not _PLACEHOLDER_RE.search(p)]
    t = "|".join(parts) if len(parts) > 1 or "|" not in t else (parts[0] if parts else "")
    t = _PLACEHOLDER_RE.sub("", t)
    return re.sub(r"\s{2,}", " ", re.sub(r"\(\s*\)", "", t)).strip(" |,;")


def ground_resume(resume: dict, student: dict, user: dict, college: Optional[dict], skills: List[dict], evidence: List[dict]) -> dict:
    """Make a generated resume match the records: skills are labelled by their actual verification status, projects and
    achievements come only from the student's own evidence, and no field carries None/null. AI wording is kept only for
    the headline, summary and project highlights of projects that exist."""
    from ..services.department import skill_category
    resume = dict(resume or {})
    pending = {str(r.get("skill_name") or "").lower() for r in query_all(
        "SELECT skill_name FROM mentor_requests WHERE student_id = $1 AND request_type = 'attestation' AND status IN ('pending','scheduled','resubmission_requested')",
        [student["id"]])}
    verified, others = [], []
    for sk in sorted(skills, key=lambda x: x.get("name") or ""):
        cat = "expired" if sk.get("state") == "Expired" else skill_category(sk, pending)
        if cat == "verified":
            verified.append(sk["name"] + (f" ({sk['proficiency_level']})" if _clean(sk.get("proficiency_level")) else ""))
        elif cat != "expired":
            others.append(f"{sk['name']} ({ {'pending': 'evidence submitted, not yet verified', 'self_declared': 'self-declared', 'ai_inferred': 'AI-inferred, not verified'}.get(cat, cat) })")
    resume["verifiedSkills"] = verified
    resume["additionalSkills"] = others
    projects = [e for e in evidence if e.get("type") in ("github_repo", "private_project")]
    ai_projects = {str(p.get("title") or "").strip().lower(): p for p in (resume.get("projects") or []) if isinstance(p, dict)}
    out_projects = []
    for e in projects:
        ai_p = ai_projects.get(str(e.get("title") or "").strip().lower(), {})
        url = _clean(e.get("source_url"))
        out_projects.append({
            "title": e["title"],
            "techStack": [x for x in (safe_json_parse(e.get("linked_skills_json"), []) or []) if _clean(x)],
            "highlights": [h for h in (ai_p.get("highlights") or []) if _clean(h)][:4] or ([_clean(e.get("description"))] if _clean(e.get("description")) else []),
            "url": url if url and url.startswith(("http://", "https://")) else None,
            "verificationBadge": "Verified by " + (e.get("verified_by") or "reviewer") if e.get("status") == "Verified" else "Pending verification",
        })
    resume["projects"] = out_projects
    achievements = [f"{e['title']} (verified {str(e.get('type') or '').replace('_', ' ')})" for e in evidence
                    if e.get("status") == "Verified" and e.get("type") in ("certificate", "competition", "achievement", "lab_work")]
    if student.get("leetcode_solved"):
        achievements.append(f"Solved {student['leetcode_solved']} problems on LeetCode (self-reported)")
    resume["achievements"] = achievements
    resume["education"] = {k: v for k, v in {
        "degree": f"B.E. / B.Tech in {_clean(student.get('branch'))}" if _clean(student.get("branch")) else None,
        "institution": _clean((college or {}).get("name")),
        "cgpa": f"{student['cgpa']} / 10" if _clean(student.get("cgpa")) and float(student.get("cgpa") or 0) > 0 else None,
        "batch": f"Class of {student['batch_year']}" if _clean(student.get("batch_year")) else None}.items() if v}
    for key in ("headline", "summary"):
        resume[key] = _scrub(resume.get(key))
    for p_ in out_projects:
        p_["highlights"] = [x for x in (_scrub(h) for h in p_["highlights"]) if x]
    resume["githubUrl"] = f"https://github.com/{student['github_username']}" if _clean(student.get("github_username")) else None
    resume["groundedAt"] = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    return resume


@router.post("/resume/generate")
def generate_resume(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    user, student, college = _get_student_context(current_user["id"])
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1", [student["id"]])

    result = from_thread.run(partial(generate_resume_with_groq, student={**student, "collegeName": (college or {}).get("name")}, user=user, skills=skills, evidence=evidence, draft_resume_text=body.get("draftResumeText") or student.get("resume_text"), target_role=body.get("targetRole")))
    result["resume"] = ground_resume(result["resume"], student, user, college, skills, evidence)

    query("UPDATE student_profiles SET generated_resume_json = $1 WHERE id = $2", [json.dumps(result["resume"]), student["id"]])
    log_audit(
        "GROQ_RESUME_GENERATED",
        college_id=student["college_id"],
        actor_id=user["id"],
        actor_name=user["name"],
        actor_role="student",
        target_type="student",
        target_id=str(student["id"]),
        details={"provider": result["provider"], "atsScore": result["resume"].get("atsScore")},
    )
    return result


@router.get("/resume/pdf")
def download_resume_pdf(current_user: dict = Depends(require_roles("student"))):
    user, student, college = _get_student_context(current_user["id"])
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1", [student["id"]])
    resume = safe_json_parse(student.get("generated_resume_json"), None)
    if not resume or not resume.get("summary"):
        gen = from_thread.run(partial(generate_resume_with_groq, student={**student, "collegeName": (college or {}).get("name")}, user=user, skills=skills, evidence=evidence, draft_resume_text=student.get("resume_text")))
        resume = gen["resume"]
    resume = ground_resume(resume, student, user, college, skills, evidence)   # always reflects the current records

    pdf_bytes = build_candidate_resume_pdf(user=user, student=student, college=college, resume=resume)
    safe_fname = re.sub(r"\s+", "_", user["name"])
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_fname}_CampusProof_Resume.pdf"'},
    )


EVIDENCE_KINDS = ("certificate", "resume", "marksheet", "other_document", "github_repo", "lab_work", "competition", "private_project", "achievement")


@router.post("/evidence", status_code=201)
def submit_evidence(request: Request, current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])

    content_type = (request.headers.get("content-type") or "").lower()
    uploaded_file: Optional[UploadFile] = None
    description, project_raw = None, None
    if "multipart/form-data" in content_type:
        form = from_thread.run(request.form)
        ev_type = str(form.get("type") or "")
        title = str(form.get("title") or "")
        source_url = str(form.get("sourceUrl") or "") or None
        qr_code_ref = str(form.get("qrCodeRef") or "") or None
        linked_raw = form.get("linkedSkills") or ""
        nda_raw = form.get("ndaDeclared") or "false"
        description = str(form.get("description") or "").strip()[:2000] or None
        project_raw = form.get("linkedProjectId")
        f_obj = form.get("file")
        if f_obj is not None and hasattr(f_obj, "filename") and f_obj.filename:
            uploaded_file = f_obj
    else:
        body = from_thread.run(request.json)
        ev_type = str(body.get("type") or "")
        title = str(body.get("title") or "")
        source_url = body.get("sourceUrl") or None
        qr_code_ref = body.get("qrCodeRef") or None
        linked_raw = body.get("linkedSkills") or []
        nda_raw = body.get("ndaDeclared") or False
        description = str(body.get("description") or "").strip()[:2000] or None
        project_raw = body.get("linkedProjectId")

    title = title.strip()[:300]
    if not ev_type or not title:
        raise HTTPException(status_code=400, detail="Evidence type and title are required.")
    if ev_type not in EVIDENCE_KINDS:
        raise HTTPException(status_code=400, detail="Choose a listed evidence type.")
    if source_url and not str(source_url).startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Links must start with http:// or https://.")
    if uploaded_file is None and not source_url and ev_type not in ("private_project",):
        raise HTTPException(status_code=400, detail="Attach a file or give a link for this evidence.")
    linked_project_id = None
    if project_raw not in (None, "", "null"):
        try:
            linked_project_id = int(project_raw)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Invalid project.")
        if not query_one("SELECT id FROM evidence_items WHERE id = $1 AND student_id = $2 AND type IN ('github_repo', 'private_project')",
                         [linked_project_id, student["id"]]):
            raise HTTPException(status_code=400, detail="Link evidence only to one of your own projects.")

    parsed_skills: List[str] = []
    if isinstance(linked_raw, list):
        parsed_skills = [str(s).strip() for s in linked_raw if str(s).strip()]
    elif isinstance(linked_raw, str) and linked_raw.strip():
        json_try = safe_json_parse(linked_raw, None)
        if isinstance(json_try, list):
            parsed_skills = [str(s).strip() for s in json_try if str(s).strip()]
        else:
            parsed_skills = [s.strip() for s in linked_raw.split(",") if s.strip()]

    github_analysis = None
    final_skills = parsed_skills
    inferred_from_repo = False
    file_url = None
    file_name = None
    stored_path = None
    ai_suggestion = "Submitted by student; awaiting T&P / Mentor verification."

    if uploaded_file is not None:
        from .student_portal_routes import save_upload_checked
        stored = save_upload_checked(uploaded_file)
        raw_bytes = stored["raw"]
        file_url, file_name, stored_path = stored["url"], stored["name"], stored["path"]
        kb = max(1, round(len(raw_bytes) / 1024))
        ai_suggestion = f'Uploaded file "{uploaded_file.filename}" ({kb} KB); awaiting College Admin / T&P verification.'

        if ev_type == "resume":
            extracted = _extract_file_text(raw_bytes, uploaded_file.filename, uploaded_file.content_type or "") or (student.get("resume_text") or "")
            query("UPDATE student_profiles SET resume_file_url = $1, resume_text = $2 WHERE id = $3", [file_url, extracted, student["id"]])

    if ev_type == "github_repo" and source_url:
        try:
            github_analysis = from_thread.run(partial(analyze_github_repository, source_url, student.get("github_username") or current_user["name"]))
        except ValueError as err:
            raise HTTPException(status_code=400, detail=str(err))
        if not final_skills and github_analysis.get("mappedSkills"):
            final_skills = github_analysis["mappedSkills"]
            inferred_from_repo = True
        top_user = (github_analysis.get("topMainBranchCommitter") or {}).get("username")
        ai_suggestion = f"AI Profiler: {github_analysis['totalMembers']} contributor(s), top main committer @{top_user}. Recommended action: Verify linked languages."
        query(
            "UPDATE student_profiles SET github_connected = TRUE, github_project_url = COALESCE(github_project_url, $1) WHERE id = $2",
            [source_url, student["id"]],
        )

    nda_bool = nda_raw is True or str(nda_raw).lower() == "true"
    try:
        ev_row = query_one(
            """INSERT INTO evidence_items
               (student_id, college_id, type, title, source_url, qr_code_ref, file_url, linked_skills_json, status, ai_suggestion, nda_declared,
                github_analysis_json, description, file_name, linked_project_id, version_no, updated_at)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Pending',$9,$10,$11,$12,$13,$14,1,$15) RETURNING id""",
            [
                student["id"],
                student["college_id"],
                ev_type,
                title,
                source_url,
                qr_code_ref,
                file_url,
                json.dumps(final_skills),
                ai_suggestion,
                nda_bool,
                json.dumps(github_analysis or {}),
                description,
                file_name,
                linked_project_id,
                datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
            ],
        )
    except Exception:
        if stored_path is not None:                     # no orphaned file without its record
            stored_path.unlink(missing_ok=True)
        raise

    for skill_name in final_skills:
        existing_skill = query_one("SELECT * FROM skills WHERE student_id = $1 AND LOWER(name) = LOWER($2)", [student["id"], skill_name])
        if not existing_skill:
            query(
                """INSERT INTO skills (student_id, college_id, name, state, source, confidence, evidence_summary, explanation)
                   VALUES ($1,$2,$3,'Evidence-linked',$4,74,$5,$6)""",
                [student["id"], student["college_id"], skill_name,
                 "AI-inferred (GitHub analysis)" if inferred_from_repo else ev_type, f"Linked to {title}",
                 "Inferred from the repository's languages by the AI profiler; not verified until a mentor or officer reviews it."
                 if inferred_from_repo else "Evidence submitted; awaiting officer or mentor verification."],
            )
        elif existing_skill.get("state") in ("Claimed", "Expired"):
            query(
                "UPDATE skills SET state = 'Evidence-linked', source = $1, evidence_summary = $2 WHERE id = $3",
                [ev_type, f"Fresh evidence submitted: {title}", existing_skill["id"]],
            )

    log_audit(
        "EVIDENCE_SUBMITTED",
        college_id=student["college_id"],
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role="student",
        target_type="evidence",
        target_id=str(ev_row["id"]),
        details={"type": ev_type, "title": title, "sourceUrl": source_url},
    )

    return {
        "id": ev_row["id"],
        "fileUrl": file_url,
        "fileName": file_name,
        "fileAvailable": file_available(file_url),
        "githubAnalysis": github_analysis,
        "message": "Evidence saved" + (" with its file stored and readable" if file_url else "") + "; sent for verification.",
    }


@router.post("/skills", status_code=201)
def add_skill(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    name = (body.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Skill name is required.")
    taxonomy = body.get("taxonomyCode") or "ESCO-ICT-2510"
    row = query_one(
        """INSERT INTO skills (student_id, college_id, name, taxonomy_code, state, source, confidence, explanation)
           VALUES ($1,$2,$3,$4,'Claimed','Self-declared',40,'Claimed by student. Attach GitHub, test, or mentor proof to verify.') RETURNING *""",
        [student["id"], student["college_id"], name, taxonomy],
    )
    return row


@router.post("/skills/{skill_id}/reverify")
@transactional
def reverify_skill(skill_id: int, current_user: dict = Depends(require_roles("student"))):
    student = query_one("SELECT id, college_id FROM student_profiles WHERE user_id = $1", [current_user["id"]])
    skill = query_one("SELECT * FROM skills WHERE id = $1 AND student_id = $2", [skill_id, student["id"]])
    if not skill:
        raise HTTPException(status_code=404, detail="Skill not found.")
    if skill.get("state") not in ("Claimed", "Expired"):
        raise HTTPException(status_code=409, detail=f"Skill is '{skill.get('state')}'; re-verification applies to Claimed or Expired skills.")
    name = skill["name"].lower()
    has_evidence = any(name in [str(s).lower() for s in (safe_json_parse(e.get("linked_skills_json"), []) or [])]
                       for e in query_all("SELECT linked_skills_json FROM evidence_items WHERE student_id = $1", [student["id"]]))
    if not has_evidence:
        raise HTTPException(status_code=400, detail="Attach evidence linked to this skill before requesting re-verification.")
    query("UPDATE skills SET state = 'Evidence-linked', explanation = 'Re-verification requested by student.' WHERE id = $1 AND student_id = $2",
          [skill_id, student["id"]])
    open_req = query_one("""SELECT id FROM mentor_requests WHERE student_id = $1 AND request_type = 'attestation' AND skill_id = $2
                            AND status IN ('pending', 'scheduled', 'resubmission_requested')""", [student["id"], skill_id])
    if open_req:
        raise HTTPException(status_code=409, detail="A verification request for this skill is already open.")
    linked = [e.get("id") for e in query_all("SELECT id, linked_skills_json FROM evidence_items WHERE student_id = $1", [student["id"]])
              if att.linked_to(e, skill["name"]) and e.get("id")]
    req = query_one(
        """INSERT INTO mentor_requests (student_id, college_id, request_type, title, status, skill_id, skill_name, description,
               evidence_ids_json, attempt_count, practical_status, updated_at)
           VALUES ($1,$2,'attestation',$3,'pending',$4,$5,$6,$7,1,'none',$8) RETURNING *""",
        [student["id"], student["college_id"], f"Skill Re-Verification Request #{skill_id} ({skill['name']})", skill_id, skill["name"],
         f"Re-verification of {skill['name']} ({skill.get('state')}) using the linked evidence.", json.dumps(linked), att.now_iso()])
    if req:
        att.record_event(req, {"id": current_user["id"], "name": current_user["name"], "role": "student"}, "requested", None, "pending",
                         "Re-verification requested.", snapshot=att.snapshot(req))
    log_audit("SKILL_REVERIFICATION_REQUESTED", college_id=student["college_id"], actor_id=current_user["id"],
              actor_name=current_user["name"], actor_role="student", target_type="skill", target_id=str(skill_id))
    return {"message": "Re-verification request queued for Mentor/T&P review."}


@router.post("/learning-path/generate")
def generate_learning_path(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    target_role = body.get("targetRole") or "Backend Developer"
    reqs = ROLE_REQUIREMENTS.get(target_role) or ROLE_REQUIREMENTS["Backend Developer"]
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    verified_names = {s["name"].lower() for s in skills if s.get("state") == "Verified"}

    gaps = [s for s in (reqs["mustHave"] + reqs["preferred"]) if s.lower() not in verified_names]
    created = []
    for gap_skill in gaps[:3]:
        exists = query_one(
            "SELECT id FROM learning_tasks WHERE student_id = $1 AND LOWER(skill_name) = LOWER($2) AND status = 'pending'",
            [student["id"], gap_skill],
        )
        if not exists:
            ins = query_one(
                """INSERT INTO learning_tasks (student_id, college_id, skill_name, title, description, task_type, due_date, status)
                   VALUES ($1,$2,$3,$4,$5,'mini_project','2026-12-29','pending') RETURNING *""",
                [
                    student["id"],
                    student["college_id"],
                    gap_skill,
                    f"Build & Push Verified {gap_skill} Proof Module",
                    f"Create a focused project or assessment artifact demonstrating {gap_skill} for {target_role} and submit the repo/link.",
                ],
            )
            created.append(ins)
    return {"message": f"Generated {len(created)} evidence-producing task(s) for {target_role}.", "created": created}


# ---------------------------------------------------------------------------------------------------------------
# competency attestation requests (reviewed by the student's allocated mentors)
# ---------------------------------------------------------------------------------------------------------------
def _attestation_evidence_ids(student: dict, value: Any) -> List[int]:
    if value in (None, ""):
        return []
    if not isinstance(value, list):
        raise HTTPException(status_code=400, detail="evidenceIds must be a list.")
    ids = sorted({att.to_int(v) for v in value if att.to_int(v) is not None})
    if ids:
        ph = ",".join(f"${i}" for i in range(2, len(ids) + 2))
        owned = {r["id"] for r in query_all(f"SELECT id FROM evidence_items WHERE student_id = $1 AND id IN ({ph})", [student["id"]] + ids)}
        if owned != set(ids):
            raise HTTPException(status_code=400, detail="Attach only your own evidence items.")
    return ids


def _clean_project_url(value: Any) -> Optional[str]:
    from urllib.parse import urlparse
    text = str(value or "").strip()[:500]
    if not text:
        return None
    if urlparse(text).scheme not in ("http", "https") or not urlparse(text).netloc:
        raise HTTPException(status_code=400, detail="Project link must be a full http:// or https:// address.")
    return text


@router.get("/attestations")
def my_attestations(current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    reqs = query_all("SELECT * FROM mentor_requests WHERE student_id = $1 AND request_type = 'attestation' ORDER BY id DESC", [student["id"]])
    evidence = query_all("SELECT id, student_id, title, type, status, source_url, file_url, linked_skills_json FROM evidence_items WHERE student_id = $1 ORDER BY id DESC",
                         [student["id"]])
    skills = query_all("SELECT id, name, state, proficiency_level, verified_by, verified_at FROM skills WHERE student_id = $1 ORDER BY name", [student["id"]])
    events = att.events_by_request([r["id"] for r in reqs])
    out = []
    for r in reqs:
        skill = att.claimed_skill(r)
        name = (skill or {}).get("name") or r.get("skill_name")
        history = []
        for e in reversed(events.get(r["id"], [])):
            # mentor observations are internal assessment notes; the student sees comments, corrections and the outcome
            history.append({k: e.get(k) for k in ("id", "event", "label", "actor_name", "actor_role", "from_status", "to_status",
                                                     "proficiency_level", "comments", "corrections", "score", "created_at")})
        out.append({"id": r["id"], "title": r["title"], "status": r.get("status"), "statusLabel": att.label(r.get("status")),
                    "skillName": name, "skill": skill and {k: skill.get(k) for k in ("id", "name", "state", "proficiency_level", "verified_by", "verified_at", "expires_at")},
                    "description": r.get("description"), "projectUrl": r.get("artifact_url"), "evidenceIds": att.evidence_ids(r),
                    "evidence": [{k: e.get(k) for k in ("id", "title", "type", "status", "source_url", "file_url")}
                                 for e in att.evidence_for(r, name, evidence)],
                    "attempt": int(r.get("attempt_count") or 1), "proficiencyLevel": r.get("proficiency_level"),
                    "comments": r.get("outcome_notes"), "corrections": r.get("corrections"), "resubmissionDue": r.get("resubmission_due"),
                    "scheduledAt": r.get("scheduled_at") if r.get("status") == "scheduled" else None, "mode": r.get("mode"),
                    "location": r.get("location"), "practicalInstructions": r.get("practical_notes"),
                    "createdAt": r.get("created_at"), "decidedAt": r.get("decided_at"),
                    "canResubmit": r.get("status") == "resubmission_requested", "history": history})
    return {"requests": out, "evidenceOptions": [{**e, "linkedSkills": safe_json_parse(e.get("linked_skills_json"), []) or []} for e in evidence],
            "skills": skills, "statusLabels": att.STATUS_LABELS}


@router.post("/attestations", status_code=201)
@transactional
def request_attestation(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    skill = None
    if body.get("skillId"):
        skill = query_one("SELECT * FROM skills WHERE id = $1 AND student_id = $2", [att.to_int(body["skillId"]), student["id"]])
        if not skill:
            raise HTTPException(status_code=404, detail="Skill not found.")
    else:
        name = str(body.get("skillName") or "").strip()[:120]
        if not name:
            raise HTTPException(status_code=400, detail="Choose the skill or competency you want confirmed.")
        skill = att.find_or_create_skill(student["id"], student["college_id"], name)
    if skill.get("state") == "Verified" and not body.get("reattest"):
        raise HTTPException(status_code=409, detail=f"{skill['name']} is already verified.")
    open_req = query_one("""SELECT id FROM mentor_requests WHERE student_id = $1 AND request_type = 'attestation' AND skill_id = $2
                            AND status IN ('pending', 'scheduled', 'resubmission_requested')""", [student["id"], skill["id"]])
    if open_req:
        raise HTTPException(status_code=409, detail=f"You already have an open attestation request for {skill['name']}.")
    description = str(body.get("description") or "").strip()[:4000]
    if len(description) < 20:
        raise HTTPException(status_code=400, detail="Describe what you can do with this skill and how your evidence shows it (at least 20 characters).")
    ev_ids = _attestation_evidence_ids(student, body.get("evidenceIds"))
    project = _clean_project_url(body.get("projectUrl"))
    if not ev_ids and not project:
        raise HTTPException(status_code=400, detail="Attach at least one evidence item or a project link for the mentor to review.")
    now = att.now_iso()
    req = query_one(
        """INSERT INTO mentor_requests (student_id, college_id, request_type, title, artifact_url, status, skill_id, skill_name, description,
               evidence_ids_json, attempt_count, practical_status, updated_at)
           VALUES ($1,$2,'attestation',$3,$4,'pending',$5,$6,$7,$8,1,'none',$9) RETURNING *""",
        [student["id"], student["college_id"], f"Attestation: {skill['name']}", project, skill["id"], skill["name"], description,
         json.dumps(ev_ids), now])
    if skill.get("state") == "Claimed":
        query("UPDATE skills SET state = 'Evidence-linked', explanation = 'Mentor attestation requested.' WHERE id = $1", [skill["id"]])
    actor = {"id": current_user["id"], "name": current_user.get("name"), "role": "student"}
    att.record_event(req, actor, "requested", None, "pending", description, snapshot=att.snapshot(req))
    for uid in att.mentor_user_ids_for(student["id"]):
        att.notify_user(uid, student["college_id"], f"Attestation request: {skill['name']}", f"{current_user.get('name')} asked you to confirm {skill['name']}.")
    log_audit("ATTESTATION_REQUESTED", college_id=student["college_id"], actor_id=current_user["id"], actor_name=current_user.get("name"),
              actor_role="student", target_type="mentor_request", target_id=str(req["id"]), details={"skill": skill["name"]})
    return {"message": "Attestation request sent to your mentor.", "request": req}


@router.post("/attestations/{req_id}/resubmit")
def resubmit_attestation(req_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    req = query_one("SELECT * FROM mentor_requests WHERE id = $1 AND student_id = $2 AND request_type = 'attestation'", [req_id, student["id"]])
    if not req:
        raise HTTPException(status_code=404, detail="Request not found.")
    if req.get("status") != "resubmission_requested":
        raise HTTPException(status_code=409, detail="You can resubmit only when your mentor has asked for more evidence.")
    response = str(body.get("response") or "").strip()[:4000]
    if not response:
        raise HTTPException(status_code=400, detail="Explain what you changed or added in response to the mentor's corrections.")
    ev_ids = _attestation_evidence_ids(student, body.get("evidenceIds")) if "evidenceIds" in body else att.evidence_ids(req)
    project = _clean_project_url(body.get("projectUrl")) if "projectUrl" in body else req.get("artifact_url")
    description = str(body.get("description") or "").strip()[:4000] or req.get("description")
    if not ev_ids and not project:
        raise HTTPException(status_code=400, detail="Attach at least one evidence item or a project link.")
    attempt = int(req.get("attempt_count") or 1) + 1
    now = att.now_iso()
    query("""UPDATE mentor_requests SET status = 'pending', evidence_ids_json = $1, artifact_url = $2, description = $3, attempt_count = $4,
             updated_at = $5 WHERE id = $6""", [json.dumps(ev_ids), project, description, attempt, now, req_id])
    updated = {**req, "evidence_ids_json": json.dumps(ev_ids), "artifact_url": project, "description": description, "attempt_count": attempt}
    att.record_event(updated, {"id": current_user["id"], "name": current_user.get("name"), "role": "student"}, "resubmitted",
                     "resubmission_requested", "pending", response, snapshot=att.snapshot(updated))
    targets = {req.get("decided_by")} if req.get("decided_by") else set(att.mentor_user_ids_for(student["id"]))
    for uid in targets:
        att.notify_user(uid, student["college_id"], f"Attestation resubmitted: {req.get('skill_name') or req['title']}",
                        f"{current_user.get('name')} responded to your corrections (attempt {attempt}).")
    log_audit("ATTESTATION_RESUBMITTED", college_id=student["college_id"], actor_id=current_user["id"], actor_name=current_user.get("name"),
              actor_role="student", target_type="mentor_request", target_id=str(req_id), details={"attempt": attempt})
    return {"message": "Resubmitted for mentor review.", "attempt": attempt}


# ---------------------------------------------------------------------------------------------------------------
# learning tasks (mentor-assigned and learning-path tasks): view, start, submit / resubmit with evidence
# ---------------------------------------------------------------------------------------------------------------
def _own_task(student: dict, task_id: int) -> dict:
    task = query_one("SELECT * FROM learning_tasks WHERE id = $1 AND student_id = $2", [task_id, student["id"]])
    if not task:
        raise HTTPException(status_code=404, detail="Task not found.")
    return task


def _student_actor(current_user: dict) -> dict:
    return {"id": current_user["id"], "name": current_user.get("name"), "role": "student"}


@router.get("/tasks")
def list_my_tasks(current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    rows = query_all("SELECT * FROM learning_tasks WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    today = datetime.now().date().isoformat()
    tasks = lt.serialize_many(rows, today, lt.mentor_names_for(rows))
    for t in tasks:   # the student sees the review, not the mentor's internal reviewer bookkeeping
        for sub in t.get("submissions", []):
            sub.pop("reviewer_id", None)
    return {"tasks": tasks, "summary": lt.progress_summary(rows, today), "statusLabels": lt.STATUS_LABELS}


@router.post("/tasks/{task_id}/start")
@transactional
def start_my_task(task_id: int, current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    task = _own_task(student, task_id)
    if task.get("status") != "pending":
        raise HTTPException(status_code=409, detail=f"This task is already {lt.STATUS_LABELS.get(task.get('status'), task.get('status')).lower()}.")
    now = lt.now_iso()
    query("UPDATE learning_tasks SET status = 'in_progress', started_at = $1, updated_at = $1 WHERE id = $2 AND status = 'pending'", [now, task_id])
    lt.record_event(task, _student_actor(current_user), "started", "pending", "in_progress")
    log_audit("STUDENT_TASK_STARTED", college_id=task.get("college_id"), actor_id=current_user["id"], actor_name=current_user.get("name"),
              actor_role="student", target_type="learning_task", target_id=str(task_id), student_id=student["id"],
              details={"studentId": student["id"], "status": {"from": "pending", "to": "in_progress"}})
    return {"message": "Task started. Submit your work before the deadline."}


def _submit_task(current_user: dict, task_id: int, url: Optional[str], note: Optional[str], upload) -> dict:
    _, student, _ = _get_student_context(current_user["id"])
    task = _own_task(student, task_id)
    status = task.get("status")
    if status == "under_review":
        raise HTTPException(status_code=409, detail="Your mentor is reviewing this submission. You can resubmit if they request changes.")
    if status not in lt.SUBMITTABLE:
        raise HTTPException(status_code=409, detail=f"A {lt.STATUS_LABELS.get(status, status).lower()} task cannot be submitted.")
    url = lt.clean_link(url)
    note = (note or "").strip()[:4000] or None
    file_url = file_name = None
    if upload is not None:
        raw, ext = from_thread.run(read_validated_upload, upload, EVIDENCE_TYPES)
        file_url = file_url_for(store_upload(raw, ext, UPLOAD_DIR))
        file_name = (upload.filename or "evidence")[:200]
    if not (url or file_url or note):
        raise HTTPException(status_code=400, detail="Add a link, upload a file, or describe what you did.")

    now = lt.now_iso()
    prev = query_one("SELECT * FROM learning_task_submissions WHERE task_id = $1 ORDER BY attempt_no DESC, id DESC LIMIT 1", [task_id])
    if not prev and (task.get("submission_url") or task.get("submission_note")):
        prev = lt.ensure_current_submission(task)       # keep a legacy submission as attempt 1
    replacing = status == "submitted" and prev is not None
    if replacing:
        query("UPDATE learning_task_submissions SET status = 'superseded' WHERE id = $1", [prev["id"]])
    attempt = (int(prev["attempt_no"]) if prev else 0) + 1
    due = lt.day_of(task.get("due_date"))
    late = bool(due and now[:10] > due)
    sub = query_one(
        """INSERT INTO learning_task_submissions (college_id, task_id, student_id, attempt_no, submission_url, submission_note,
               file_url, file_name, status, late, submitted_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'submitted',$9,$10) RETURNING *""",
        [task.get("college_id"), task_id, student["id"], attempt, url, note, file_url, file_name, late, now])
    query("""UPDATE learning_tasks SET status = 'submitted', submission_url = $1, submission_note = $2, submitted_at = $3,
             attempt_count = $4, started_at = COALESCE(started_at, $3), updated_at = $3 WHERE id = $5""",
          [url or "", note or "", now, attempt, task_id])
    event = "replaced" if replacing else ("resubmitted" if status == "needs_revision" else "submitted")
    lt.record_event(task, _student_actor(current_user), event, status, "submitted",
                    f"Attempt {attempt}" + (" (after the deadline)" if late else ""), sub["id"])
    if task.get("mentor_id"):
        mentor = query_one("SELECT user_id FROM mentors WHERE id = $1", [task["mentor_id"]])
        verb = "resubmitted" if event == "resubmitted" else "submitted"
        lt.notify_user((mentor or {}).get("user_id"), task.get("college_id"), f"Submission to review: {task['title']}",
                       f"{current_user.get('name')} {verb} attempt {attempt}" + (" after the deadline." if late else "."))
    log_audit("STUDENT_TASK_SUBMITTED", college_id=task.get("college_id"), actor_id=current_user["id"], actor_name=current_user.get("name"),
              actor_role="student", target_type="learning_task", target_id=str(task_id), student_id=student["id"],
              details={"studentId": student["id"], "attempt": attempt, "late": late, "status": {"from": status, "to": "submitted"}, "event": event})
    return {"message": "Submitted for mentor review." if task.get("mentor_id") else "Submitted for review.",
            "attempt": attempt, "late": late}


@router.post("/tasks/{task_id}/submit")
def submit_my_task(task_id: int, request: Request, current_user: dict = Depends(require_roles("student"))):
    """JSON {submissionUrl, submissionNote} or multipart with an optional `file` (supporting evidence)."""
    content_type = (request.headers.get("content-type") or "").lower()
    upload = None
    if "multipart/form-data" in content_type:
        form = from_thread.run(request.form)
        url, note = form.get("submissionUrl"), form.get("submissionNote")
        f_obj = form.get("file")
        if f_obj is not None and hasattr(f_obj, "filename") and f_obj.filename:
            upload = f_obj
    else:
        body = from_thread.run(request.json)
        url, note = body.get("submissionUrl"), body.get("submissionNote")
    with transaction():                                  # the request body is read first: no lock is held while it uploads
        return _submit_task(current_user, task_id, str(url or ""), str(note or ""), upload)


@router.post("/learning-path/{task_id}/submit")
@transactional
def submit_learning_task(task_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    """Earlier link-only submit; kept for older clients and recorded like any other submission."""
    return _submit_task(current_user, task_id, body.get("submissionUrl"), body.get("submissionNote"), None)


def _mock_policy(md: dict) -> Optional[dict]:
    return query_one("SELECT * FROM eligibility_policies WHERE id = $1", [md["eligibility_policy_id"]]) if md.get("eligibility_policy_id") else None


def _check_mock_drive_eligibility(student: dict, md: dict, attempts: Optional[List[dict]] = None) -> dict:
    """CGPA / 12th rules of the drive, plus the drive policy's mock-score rule evaluated on the current month's result
    (previous month's only when there is none this month). See student_portal.mock_eligibility."""
    from ..services.student_portal import mock_eligibility
    if attempts is None:
        attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    return mock_eligibility(student, md, attempts, _mock_policy(md))


@router.get("/mock-drives")
def get_mock_drives(current_user: dict = Depends(require_roles("student"))):
    from ..services.consistency import compute_drive_status, get_effective_mock_result
    from ..services.evaluations import machine_overall
    from ..services import student_portal as sp

    student = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [current_user["id"]])
    drives = query_all(
        "SELECT * FROM mock_drives WHERE college_id = $1 AND COALESCE(approval_status, 'approved') = 'approved' AND COALESCE(status, 'published') <> 'rejected' ORDER BY id DESC",
        [student["college_id"]],
    )
    regs = query_all("SELECT * FROM mock_registrations WHERE college_id = $1", [student["college_id"]])
    attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    now = datetime.now(timezone.utc)
    out_drives = []
    for d in drives:
        elig = _check_mock_drive_eligibility(student, d, attempts)
        sp.record_decision(student, "mock", d["id"], elig, "viewed", elig["mockBasis"])
        my_reg = next((r for r in regs if r["mock_drive_id"] == d["id"] and r["student_id"] == student["id"]), None)
        my_attempts = [a for a in attempts if a.get("mock_drive_id") == d["id"]]
        deadline = d.get("registration_deadline") or d.get("scheduled_date")
        status = compute_drive_status({"drive_date": d.get("scheduled_date"), "status_override": d.get("status") if d.get("status") in ("completed", "ongoing", "upcoming") else None})
        window_status = "closed" if status == "completed" else registration_status(d, now)
        out_drives.append(public_mock_drive(d, {
            "companyName": d.get("company_name"),
            "minCgpa": d.get("min_cgpa"),
            "minTwelfthPct": d.get("min_twelfth_pct"),
            "eligible": elig["eligible"],
            "eligibilityReasons": elig["reasons"],
            "mockBasis": elig["mockBasis"],
            "roundsCount": d.get("rounds_count") or 3,
            "roundsConfig": safe_json_parse(d.get("rounds_config_json"), ["Aptitude", "Machine Test", "Interview"]),
            "scheduledDate": d.get("scheduled_date"),
            "scheduledTime": d.get("scheduled_time"),
            "durationMinutes": d.get("duration_minutes") or 60,
            "academicYear": d.get("academic_year"),
            "monthLabel": d.get("month_label") or (str(d.get("scheduled_date"))[:7] if d.get("scheduled_date") else None),
            "driveCategory": d.get("drive_category") or "College Mock Drive",
            "organizer": d.get("organizer") or "T&P Cell",
            "registrationDeadline": deadline,
            "registrationStartsAt": d.get("registration_starts_at"),
            "registrationEndsAt": d.get("registration_ends_at"),
            "registrationStatus": window_status,
            "registrationOpen": window_status == "open",
            "computedStatus": status,
            "isRegistered": my_reg is not None,
            "registration": my_reg and {"status": my_reg.get("status"), "attendance": my_reg.get("attendance") if my_reg.get("attendance") in ("present", "absent") and (my_attempts or my_reg.get("attendance") == "absent")
                                                      else ("present" if my_attempts else "absent" if status == "completed" else "registered"),
                                        "registeredAt": str(my_reg.get("registered_at") or "") or None, "qualified": bool(my_reg.get("qualified"))},
            "myAttempts": [{"id": a["id"], "date": str(a.get("created_at") or ""), **{k: v for k, v in machine_overall(a).items()}} for a in my_attempts],
            "registeredCount": sum(1 for r in regs if r["mock_drive_id"] == d["id"]),
            "machineQuestions": safe_json_parse(d.get("machine_questions_json"), []),
            "codingQuestions": [{k: v for k, v in q.items() if k not in ("testCases", "expectedKeywords")} for q in (safe_json_parse(d.get("coding_questions_json"), []) or []) if isinstance(q, dict)],
            "paragraphQuestions": safe_json_parse(d.get("paragraph_questions_json"), []),
            "interviewQuestions": safe_json_parse(d.get("interview_questions_json"), []),
        }))
    return {
        "mockDrives": out_drives,
        "attempts": [
            {
                **a,
                "weakTopics": safe_json_parse(a.get("weak_topics_json"), []),
                "reasonCodes": safe_json_parse(a.get("reason_codes_json"), []),
                "roundScores": safe_json_parse(a.get("round_scores_json"), {}),
                "codingSubmissions": safe_json_parse(a.get("coding_submissions_json"), []),
            }
            for a in attempts
        ],
        "mockEligibility": get_effective_mock_result(student["id"], attempts),
        "decisions": sp.decision_history(student, "mock"),
    }


@router.post("/mock-drives/{mock_drive_id}/register")
def register_mock_drive(mock_drive_id: int, current_user: dict = Depends(require_roles("student"))):
    from ..services import student_portal as sp
    _, student, _ = _get_student_context(current_user["id"])
    lookup = """SELECT * FROM mock_drives WHERE id = $1 AND college_id = $2 AND COALESCE(approval_status, 'approved') = 'approved'
                AND COALESCE(status, 'published') <> 'rejected'"""
    params = [mock_drive_id, student["college_id"]]
    mock_drive = query_one(lookup, params)
    if not mock_drive:
        raise HTTPException(status_code=404, detail="Mock drive not found for your college.")

    require_open(mock_drive, datetime.now(timezone.utc))
    elig = _check_mock_drive_eligibility(student, mock_drive)
    sp.record_decision(student, "mock", mock_drive_id, elig, "registration", elig["mockBasis"])
    if not elig["eligible"]:
        failed = "; ".join(f"{r['rule']} (yours: {r['actual']})" for r in elig["reasons"] if not r["passed"])
        raise HTTPException(status_code=403, detail=f"Not eligible for this mock drive: {failed}")
    with transaction():
        mock_drive = query_one(lookup + (" FOR UPDATE" if is_postgres() else ""), params)
        if not mock_drive:
            raise HTTPException(status_code=404, detail="Mock drive not found for your college.")
        existing = query_one("SELECT id FROM mock_registrations WHERE mock_drive_id = $1 AND student_id = $2",
                             [mock_drive_id, student["id"]])
        if existing:
            raise HTTPException(status_code=409, detail=f'You are already registered for "{mock_drive["title"]}".')
        require_open(mock_drive, datetime.now(timezone.utc))
        query(
            "INSERT INTO mock_registrations (mock_drive_id, student_id, college_id, status, eligible, eligibility_reason, attendance) VALUES ($1,$2,$3,'registered',$4,$5,'registered')",
            [mock_drive_id, student["id"], student["college_id"], True, elig["mockBasis"]["explanation"]],
        )
    sp.notify_student_id(student["id"], f"Registered: {mock_drive['title']}",
                         f"Your registration is confirmed for {mock_drive.get('scheduled_date') or 'the scheduled date'}"
                         + (f" at {mock_drive['scheduled_time']}" if mock_drive.get("scheduled_time") else "") + ".", "success")
    log_audit(
        "MOCK_DRIVE_REGISTERED",
        college_id=student["college_id"],
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role="student",
        target_type="mock_drive",
        target_id=str(mock_drive_id),
        details={"title": mock_drive["title"], "eligibilityBasis": elig["mockBasis"]["explanation"]},
    )
    return {"registered": True, "message": f'Registered for "{mock_drive["title"]}" ({mock_drive.get("rounds_count") or 3} rounds).'}


@router.post("/mock-drives/{mock_drive_id}/submit", status_code=201)
def submit_mock_drive(mock_drive_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    user, student, _ = _get_student_context(current_user["id"])
    # FIX: a student could previously submit to ANOTHER college's mock drive (lookup was by id only)
    mock_drive = query_one("SELECT * FROM mock_drives WHERE id = $1 AND college_id = $2", [mock_drive_id, student["college_id"]])
    if not mock_drive:
        raise HTTPException(status_code=404, detail="Mock drive not found.")

    if not query_one("SELECT id FROM mock_registrations WHERE mock_drive_id = $1 AND student_id = $2", [mock_drive_id, student["id"]]):
        raise HTTPException(status_code=409, detail="Register for this mock drive before attempting it.")
    elig = _check_mock_drive_eligibility(student, mock_drive)
    if not elig["eligible"]:
        failed = "; ".join(f"{r['rule']} (yours: {r['actual']})" for r in elig["reasons"] if not r["passed"])
        raise HTTPException(status_code=403, detail=f"Not eligible to submit this mock drive: {failed}")

    esc_count = int(body.get("escCount") or 0)
    proctoring_flagged = bool(body.get("proctoringFlagged")) or esc_count >= 2
    proctoring_status = str(body.get("proctoringStatus") or ("RED_FLAGGED" if proctoring_flagged else "CLEAN"))

    apt_answers = body.get("aptitudeAnswers") or {}
    machine_code = str(body.get("machineCode") or "")
    coding_submissions = body.get("codingSubmissions") or []
    paragraph_answers = body.get("paragraphAnswers") or []
    interview_answers = body.get("interviewAnswers") or []
    apt_questions = safe_json_parse(mock_drive.get("aptitude_questions_json"), []) or []
    coding_questions = safe_json_parse(mock_drive.get("coding_questions_json"), []) or []
    paragraph_questions = safe_json_parse(mock_drive.get("paragraph_questions_json"), []) or []

    correct = 0
    weak_topics = []
    reason_codes = []
    for idx, q in enumerate(apt_questions):
        ans_val = apt_answers.get(str(idx)) if str(idx) in apt_answers else apt_answers.get(idx)
        try:
            chosen = int(ans_val) if ans_val is not None else -1
        except Exception:
            chosen = -1
        if chosen == int(q.get("ans", -1)):
            correct += 1
        else:
            topic = q.get("topic") or "Core Fundamentals"
            if topic not in weak_topics:
                weak_topics.append(topic)
            reason_codes.append(f"APT-Q{idx + 1}: Incorrect on {q.get('topic') or 'Concept'}")

    apt_total = 30
    apt_score = round((correct / len(apt_questions)) * apt_total) if apt_questions else 20

    machine_total = 20
    machine_len = len(machine_code.strip())
    has_logic = any(kw in machine_code.lower() for kw in ("def ", "function ", "select ", "return ", "for ", "while ", "if "))
    if machine_len > 60 and has_logic:
        machine_score = 16
    elif machine_len > 25:
        machine_score = 12
    else:
        machine_score = 6
    if machine_score < 14:
        if "Coding / SQL Optimization" not in weak_topics:
            weak_topics.append("Coding / SQL Optimization")
        reason_codes.append("MT-01: Solution lacked edge-case handling or full query logic")

    # Coding assessment evaluation (if coding questions exist or coding submissions provided)
    coding_total = 30 if (coding_questions or coding_submissions) else 0
    coding_score = 0
    evaluated_coding = []
    from ..services import code_runner
    if coding_total > 0:
        subs = coding_submissions if isinstance(coding_submissions, list) else []
        per_q_max = round(coding_total / max(1, len(coding_questions) or len(subs)))
        for idx, cq in enumerate(coding_questions or subs):
            sub_item = subs[idx] if idx < len(subs) else {}
            code_txt = str((sub_item.get("code") if isinstance(sub_item, dict) else sub_item) or "")
            lang = (sub_item.get("language") if isinstance(sub_item, dict) else "python") or "python"
            tests = [t for t in (cq.get("testCases") or []) if isinstance(t, dict)] if isinstance(cq, dict) else []
            method, tests_passed = "keyword_heuristic", None
            if tests and code_txt.strip() and code_runner.status()["configured"] and lang in code_runner.LANGUAGES:
                try:
                    res = code_runner.run_tests(lang, code_txt, [{"input": t.get("input"), "expected": t.get("expected"), "hidden": True} for t in tests])
                    tests_passed = sum(1 for r in res if r["passed"])
                    ratio, method = tests_passed / len(tests), "test_cases"
                except code_runner.RunnerUnavailable:
                    tests_passed = None
            if method == "keyword_heuristic":
                keywords = cq.get("expectedKeywords") or ["return", "for", "if", "def", "function"]
                matched_kw = sum(1 for kw in keywords if str(kw).lower() in code_txt.lower())
                ratio = min(1.0, (0.4 if len(code_txt.strip()) > 35 else 0.15) + 0.6 * (matched_kw / max(1, len(keywords))))
            q_score = round(per_q_max * ratio) if code_txt.strip() else 0
            coding_score += q_score
            evaluated_coding.append({
                "questionId": cq.get("id", idx + 1) if isinstance(cq, dict) else idx + 1,
                "title": cq.get("title", f"Coding Problem {idx + 1}") if isinstance(cq, dict) else f"Coding Problem {idx + 1}",
                "language": lang,
                "score": q_score,
                "maxScore": per_q_max,
                "passed": q_score >= round(per_q_max * 0.6),
                "method": method,
                "testsPassed": tests_passed,
                "testsTotal": len(tests) if method == "test_cases" else None,
                "code": code_txt[:20000],  # kept so a mentor can review the submitted code
            })
        coding_score = min(coding_total, coding_score)
        if coding_score < round(coding_total * 0.6):
            if "Data Structures & Coding" not in weak_topics:
                weak_topics.append("Data Structures & Coding")
            reason_codes.append(f"COD-01: Coding score {coding_score}/{coding_total} ({round(coding_score * 100 / coding_total)}%) below 60% threshold")

    interview_questions_raw = safe_json_parse(mock_drive.get("interview_questions_json"), []) or []
    formatted_iq = []
    for idx, q in enumerate(interview_questions_raw):
        if isinstance(q, dict):
            formatted_iq.append({
                "id": q.get("id", idx + 1),
                "category": q.get("category", "Interview"),
                "question": q.get("question") or q.get("prompt") or str(q),
                "expectedFocus": q.get("expectedFocus", mock_drive.get("target_role") or "Technical clarity"),
                "maxMarks": 20,
            })
        else:
            formatted_iq.append({
                "id": idx + 1,
                "category": "Interview",
                "question": str(q),
                "expectedFocus": mock_drive.get("target_role") or "Technical clarity",
                "maxMarks": 20,
            })

    ans_list = [str(a or "") for a in interview_answers] if isinstance(interview_answers, list) else []
    if not formatted_iq and ans_list:
        formatted_iq = [
            {"id": i + 1, "category": "Interview", "question": f"Interview Prompt {i + 1}", "expectedFocus": mock_drive.get("target_role") or "Technical clarity", "maxMarks": 20}
            for i in range(len(ans_list))
        ]

    interview_total = 20
    interview_eval = None
    if formatted_iq:
        interview_eval = from_thread.run(partial(
            evaluate_mock_interview_answers,
            student=student,
            user=user,
            target_role=mock_drive.get("target_role") or "Software Engineer",
            resume_text=student.get("resume_text") or "",
            questions=formatted_iq,
            answers=ans_list,
        ))
        interview_score = max(0, min(interview_total, round((int(interview_eval.get("overallScore") or 0) / 100) * interview_total)))
    else:
        interview_score = 0

    if interview_score < 15:
        if "Technical Articulation" not in weak_topics:
            weak_topics.append("Technical Articulation")
        eval_imp = (interview_eval or {}).get("improvements") or []
        reason_codes.append(f"INT-02: {eval_imp[0] if eval_imp else 'Expand architectural reasoning with concrete metrics'}")

    # Paragraph / Descriptive evaluation
    par_ans_list = [str(a or "") for a in paragraph_answers] if isinstance(paragraph_answers, list) else []
    paragraph_total = sum(int(pq.get("maxMarks") or 15) for pq in paragraph_questions) if paragraph_questions else 0
    paragraph_score = 0
    paragraph_marks = []
    for idx, pq in enumerate(paragraph_questions):
        ans_txt = par_ans_list[idx] if idx < len(par_ans_list) else ""
        words = len(ans_txt.strip().split())
        mx = int(pq.get("maxMarks") or 15)
        if words >= 35:
            mark = mx
        elif words >= 18:
            mark = round(mx * 0.75)
        elif words >= 6:
            mark = round(mx * 0.45)
        else:
            mark = 0
        paragraph_score += mark
        paragraph_marks.append({"score": mark, "maxScore": mx, "words": words})

    apt_pct = round((apt_score / apt_total) * 100, 1)
    mac_pct = round((machine_score / machine_total) * 100, 1)
    cod_pct = round((coding_score / coding_total) * 100, 1) if coding_total > 0 else None
    par_pct = round((paragraph_score / paragraph_total) * 100, 1) if paragraph_total > 0 else None
    itv_pct = round((interview_score / interview_total) * 100, 1)
    total_scored = apt_score + machine_score + coding_score + paragraph_score + interview_score
    total_possible = apt_total + machine_total + coding_total + paragraph_total + interview_total
    overall_pct = round((total_scored / total_possible) * 100, 1) if total_possible > 0 else 0.0
    qualified = overall_pct >= 60.0 and not proctoring_flagged

    round_scores = {
        "aptitude": {"score": apt_score, "total": apt_total, "pct": apt_pct},
        "machine": {"score": machine_score, "total": machine_total, "pct": mac_pct},
        "interview": {"score": interview_score, "total": interview_total, "pct": itv_pct},
        "overall": {"score": total_scored, "total": total_possible, "pct": overall_pct, "qualified": qualified},
    }
    if coding_total > 0:
        round_scores["coding"] = {"score": coding_score, "total": coding_total, "pct": cod_pct}
    if paragraph_total > 0:
        round_scores["paragraph"] = {"score": paragraph_score, "total": paragraph_total, "pct": par_pct}

    month_label = mock_drive.get("month_label") or str(mock_drive.get("scheduled_date") or "")[:7] or "2026-12"
    academic_year = mock_drive.get("academic_year") or "2026-27"
    ai_feedback_note = f" AI Interview Verdict: {interview_eval.get('readinessVerdict')} — {interview_eval.get('overallFeedback')}" if interview_eval and interview_eval.get("overallFeedback") else ""
    summary_line = (
        f"Mock Drive completed ({overall_pct}% — {'RED FLAGGED (2 ESC Exits)' if proctoring_flagged else ('Qualified' if qualified else 'Needs Improvement')}): "
        f"Aptitude {apt_score}/{apt_total} ({apt_pct}%), Machine {machine_score}/{machine_total} ({mac_pct}%)"
        + (f", Coding {coding_score}/{coding_total} ({cod_pct}%)" if coding_total > 0 else "")
        + f", Interview {interview_score}/{interview_total} ({itv_pct}%).{ai_feedback_note}"
    )

    attempt_row = query_one(
        """INSERT INTO mock_attempts
           (mock_drive_id, student_id, college_id, target_role, aptitude_score, aptitude_total,
            machine_score, machine_total, coding_score, coding_total, coding_submissions_json,
            paragraph_score, paragraph_total, paragraph_answers_json,
            interview_score, interview_total, round_scores_json, qualified, month_label, academic_year,
            proctoring_status, esc_count, status, weak_topics_json, reason_codes_json, answers_json, feedback)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,'Completed',$23,$24,$25,$26) RETURNING *""",
        [
            mock_drive["id"], student["id"], student["college_id"], mock_drive["target_role"],
            apt_score, apt_total, machine_score, machine_total, coding_score, coding_total, json.dumps(evaluated_coding),
            paragraph_score, paragraph_total, json.dumps(par_ans_list),
            interview_score, interview_total, json.dumps(round_scores), qualified, month_label, academic_year,
            proctoring_status, esc_count,
            json.dumps(weak_topics), json.dumps(reason_codes),
            json.dumps({"aptitudeAnswers": apt_answers, "machineCode": machine_code, "codingSubmissions": evaluated_coding, "paragraphAnswers": par_ans_list, "paragraphMarks": paragraph_marks, "interviewAnswers": interview_answers, "interviewEvaluation": interview_eval, "proctoringFlagged": proctoring_flagged, "proctoringStatus": proctoring_status, "escCount": esc_count}),
            summary_line,
        ],
    )
    if proctoring_flagged:
        log_audit(
            "MOCK_DRIVE_RED_FLAGGED",
            college_id=student["college_id"],
            actor_id=current_user["id"],
            actor_name=current_user["name"],
            actor_role="student",
            target_type="mock_drive",
            target_id=str(mock_drive["id"]),
            details={"escCount": esc_count, "reason": "Exited fullscreen / pressed ESC twice"},
        )

    # Sync registration attendance & qualification + canonical readiness score
    reg = query_one("SELECT id FROM mock_registrations WHERE mock_drive_id = $1 AND student_id = $2", [mock_drive["id"], student["id"]])
    if reg:
        query("UPDATE mock_registrations SET attendance = 'present', qualified = $1, status = 'completed' WHERE id = $2", [qualified, reg["id"]])
    else:
        query(
            "INSERT INTO mock_registrations (mock_drive_id, student_id, college_id, status, attendance, qualified) VALUES ($1,$2,$3,'completed','present',$4)",
            [mock_drive["id"], student["id"], student["college_id"], qualified],
        )

    from ..services.student_portal import notify_student_id
    notify_student_id(student["id"], f"Mock drive result: {mock_drive['title']}",
                      f"Machine score {overall_pct}% — {'Qualified' if qualified else 'Not qualified'}. See Assessments for the breakdown.",
                      "success" if qualified else "info")
    from ..services.consistency import compute_canonical_readiness
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1", [student["id"]])
    all_attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    compute_canonical_readiness(student, skills, evidence, all_attempts, persist=True)

    return {"attempt": attempt_row, "roundScores": round_scores, "weakTopics": weak_topics, "reasonCodes": reason_codes, "interviewEvaluation": interview_eval}


# =====================================================================
# RESUME-BASED AI MOCK INTERVIEW TESTS (SCHEDULED BY T&P OFFICER)
# =====================================================================
@router.get("/mock-interviews")
def list_student_mock_interviews(current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    tests = query_all("SELECT * FROM mock_interview_tests WHERE college_id = $1 ORDER BY id DESC", [student["college_id"]])
    subs = query_all("SELECT * FROM mock_interview_submissions WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    sub_by_test = {s["test_id"]: s for s in subs}
    registered_ids = {r["test_id"] for r in query_all(
        "SELECT test_id FROM mock_interview_registrations WHERE student_id = $1", [student["id"]]
    )}
    now = datetime.now(timezone.utc)

    assigned = []
    for t in tests:
        assigned_ids = safe_json_parse(t.get("assigned_student_ids_json"), []) or []
        if t.get("assignment_scope") == "all" or student["id"] in [int(x) for x in assigned_ids]:
            sub = sub_by_test.get(t["id"])
            assigned.append(
                {
                    **t,
                    "assignedStudentIds": assigned_ids,
                    "registrationRequired": bool(t.get("registration_starts_at")),
                    "isRegistered": t["id"] in registered_ids or sub is not None,
                    "registrationStatus": registration_status(t, now),
                    "submission": {
                        "id": sub["id"],
                        "resume_text": sub.get("resume_text"),
                        "resume_file_url": sub.get("resume_file_url"),
                        "questions": safe_json_parse(sub.get("questions_json"), []),
                        "answers": safe_json_parse(sub.get("answers_json"), []),
                        "evaluation": safe_json_parse(sub.get("evaluation_json"), {}),
                        "total_score": sub.get("total_score") or 0,
                        "max_score": sub.get("max_score") or 100,
                        "status": sub.get("status"),
                        "provider": sub.get("provider"),
                    }
                    if sub
                    else None,
                }
            )

    return {
        "tests": assigned,
        "studentResumeText": student.get("resume_text") or "",
        "studentResumeFileUrl": student.get("resume_file_url"),
    }


@router.post("/mock-interviews/{test_id}/register")
@transactional
def register_student_mock_interview(test_id: int, current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    lock = " FOR UPDATE" if is_postgres() else ""
    test = query_one("SELECT * FROM mock_interview_tests WHERE id = $1 AND college_id = $2" + lock,
                     [test_id, student["college_id"]])
    if not test:
        raise HTTPException(status_code=404, detail="Mock interview test not found for your college.")
    assigned = safe_json_parse(test.get("assigned_student_ids_json"), []) or []
    if test.get("assignment_scope") != "all" and student["id"] not in [int(value) for value in assigned]:
        raise HTTPException(status_code=403, detail="This mock interview test is not assigned to you.")
    now = datetime.now(timezone.utc)
    require_open(test, now)
    query(
        """INSERT INTO mock_interview_registrations (test_id, student_id, registered_at)
           VALUES ($1,$2,$3) ON CONFLICT (test_id, student_id) DO NOTHING""",
        [test_id, student["id"], now.isoformat()],
    )
    return {"registered": True, "message": "Registered for the mock interview."}


@router.post("/mock-interviews/{test_id}/start")
def start_student_mock_interview(
    test_id: int,
    resumeText: str = Form(""),
    resume: Optional[UploadFile] = File(None),
    current_user: dict = Depends(require_roles("student")),
):
    user, student, _ = _get_student_context(current_user["id"])
    test = query_one("SELECT * FROM mock_interview_tests WHERE id = $1 AND college_id = $2", [test_id, student["college_id"]])
    if not test:
        raise HTTPException(status_code=404, detail="Mock interview test not found for your college.")
    if test.get("status") == "ended":
        raise HTTPException(status_code=403, detail="This exam has been ended by your T&P Officer.")

    assigned_ids = safe_json_parse(test.get("assigned_student_ids_json"), []) or []
    if test.get("assignment_scope") != "all" and student["id"] not in [int(x) for x in assigned_ids]:
        raise HTTPException(status_code=403, detail="This mock interview test is not assigned to you.")

    existing_sub = query_one("SELECT * FROM mock_interview_submissions WHERE test_id = $1 AND student_id = $2", [test_id, student["id"]])
    if test.get("registration_starts_at") and not existing_sub and not query_one(
        "SELECT test_id FROM mock_interview_registrations WHERE test_id = $1 AND student_id = $2",
        [test_id, student["id"]],
    ):
        raise HTTPException(status_code=403, detail="Register for this mock interview before starting it.")
    if existing_sub:
        st_status = existing_sub.get("status")
        if st_status == "evaluated":
            raise HTTPException(status_code=403, detail="This mock interview allows only one attempt. Ask your T&P Officer to grant a retest.")
        if st_status == "questions_generated" and (safe_json_parse(existing_sub.get("questions_json"), []) or []):
            raise HTTPException(status_code=403, detail="Mock interview already started. Complete your active attempt without regenerating questions.")

    final_resume_text = resumeText.strip() or (student.get("resume_text") or "").strip()
    file_url = student.get("resume_file_url")

    if resume and resume.filename:
        raw_bytes, ext = from_thread.run(read_validated_upload, resume, RESUME_TYPES)
        file_url = file_url_for(store_upload(raw_bytes, ext, UPLOAD_DIR))
        extracted = _extract_file_text(raw_bytes, resume.filename, resume.content_type or "")
        if extracted:
            final_resume_text = extracted
        query("UPDATE student_profiles SET resume_text = $1, resume_file_url = $2 WHERE id = $3", [final_resume_text, file_url, student["id"]])
    elif resumeText.strip():
        query("UPDATE student_profiles SET resume_text = $1 WHERE id = $2", [final_resume_text, student["id"]])

    if not final_resume_text:
        raise HTTPException(status_code=400, detail="Please upload your resume file or paste your resume text to generate the mock interview.")

    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    gen = from_thread.run(partial(generate_mock_interview_from_resume, student=student, user=user, skills=skills, resume_text=final_resume_text, target_role=test.get("target_role") or "Software Engineer", question_count=int(test.get("question_count") or 5)))
    questions = gen["questions"]

    init_live_progress = {
        "answeredCount": 0,
        "totalQuestions": len(questions),
        "proctoringWarnings": 0,
        "lastWarningReason": "",
        "cameraActive": True,
        "updatedAt": int(time.time() * 1000),
    }

    if existing_sub:
        prev_eval = safe_json_parse(existing_sub.get("evaluation_json"), {}) or {}
        preserved_eval = {
            "isRetest": bool(prev_eval.get("isRetest") or existing_sub.get("status") == "retake_granted"),
            "hadCopyCase": bool(prev_eval.get("hadCopyCase") or prev_eval.get("proctoringFlagged") or prev_eval.get("proctoringStatus") == "COPY"),
            "retakeCount": int(prev_eval.get("retakeCount") or 0),
            "retakeGrantedBy": prev_eval.get("retakeGrantedBy"),
            "previousScore": prev_eval.get("previousScore"),
            "previousProctoringStatus": prev_eval.get("previousProctoringStatus"),
            "liveProgress": init_live_progress,
        }
        sub_row = query_one(
            """UPDATE mock_interview_submissions
               SET resume_text = $1, resume_file_url = $2, questions_json = $3, answers_json = '[]',
                   evaluation_json = $4, total_score = 0, status = 'questions_generated', provider = $5
               WHERE id = $6 RETURNING *""",
            [final_resume_text, file_url, json.dumps(questions), json.dumps(preserved_eval), gen["provider"], existing_sub["id"]],
        )
    else:
        sub_row = query_one(
            """INSERT INTO mock_interview_submissions
               (test_id, student_id, college_id, resume_text, resume_file_url, questions_json, evaluation_json, status, provider)
               VALUES ($1,$2,$3,$4,$5,$6,$7,'questions_generated',$8) RETURNING *""",
            [test_id, student["id"], student["college_id"], final_resume_text, file_url, json.dumps(questions), json.dumps({"liveProgress": init_live_progress}), gen["provider"]],
        )

    return {
        "submission": {
            "id": sub_row["id"],
            "questions": questions,
            "resume_file_url": file_url,
            "status": "questions_generated",
            "provider": gen["provider"],
        }
    }


@router.post("/mock-interviews/{test_id}/progress")
def update_student_mock_interview_progress(test_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    sub = query_one("SELECT * FROM mock_interview_submissions WHERE test_id = $1 AND student_id = $2", [test_id, student["id"]])
    if not sub or sub.get("status") != "questions_generated":
        return {"ok": False}

    existing_eval = safe_json_parse(sub.get("evaluation_json"), {}) or {}
    existing_eval["liveProgress"] = {
        "answeredCount": int(body.get("answeredCount") or 0),
        "totalQuestions": int(body.get("totalQuestions") or 0),
        "proctoringWarnings": int(body.get("proctoringWarnings") or 0),
        "lastWarningReason": str(body.get("lastWarningReason") or "")[:200],
        "cameraActive": bool(body.get("cameraActive", True)),
        "updatedAt": int(time.time() * 1000),
    }
    query("UPDATE mock_interview_submissions SET evaluation_json = $1 WHERE id = $2", [json.dumps(existing_eval), sub["id"]])
    return {"ok": True}


@router.post("/mock-interviews/{test_id}/submit")
def submit_student_mock_interview(test_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    user, student, _ = _get_student_context(current_user["id"])
    test = query_one("SELECT * FROM mock_interview_tests WHERE id = $1 AND college_id = $2", [test_id, student["college_id"]])
    if not test:
        raise HTTPException(status_code=404, detail="Mock interview test not found.")
    if test.get("status") == "ended":
        raise HTTPException(status_code=403, detail="This exam has been ended by your T&P Officer.")

    sub = query_one("SELECT * FROM mock_interview_submissions WHERE test_id = $1 AND student_id = $2", [test_id, student["id"]])
    if not sub:
        raise HTTPException(status_code=400, detail="Start the mock interview by uploading your resume first.")
    if sub.get("status") == "evaluated":
        raise HTTPException(status_code=403, detail="This mock interview has already been submitted and evaluated. Only your T&P Officer can allow a retest.")

    questions = safe_json_parse(sub.get("questions_json"), []) or []
    answers = body.get("answers") or []
    if not isinstance(answers, list):
        answers = []

    proctoring_flagged = bool(body.get("proctoringFlagged"))
    proctoring_warnings = int(body.get("proctoringWarnings") or 0)
    proctoring_reason = str(body.get("proctoringReason") or "").strip()
    proctoring_events = body.get("proctoringEvents") if isinstance(body.get("proctoringEvents"), list) else []

    existing_eval = safe_json_parse(sub.get("evaluation_json"), {}) or {}
    had_copy_case = bool(existing_eval.get("hadCopyCase") or proctoring_flagged)
    is_retest = bool(existing_eval.get("isRetest") or int(existing_eval.get("retakeCount") or 0) > 0)

    evaluation = from_thread.run(partial(evaluate_mock_interview_answers, student=student, user=user, target_role=test.get("target_role") or "Software Engineer", resume_text=sub.get("resume_text") or student.get("resume_text") or "", questions=questions, answers=[str(a or "") for a in answers]))
    evaluation["proctoringFlagged"] = proctoring_flagged
    evaluation["proctoringStatus"] = "COPY" if proctoring_flagged else "CLEAN"
    evaluation["proctoringWarnings"] = proctoring_warnings
    evaluation["proctoringReason"] = proctoring_reason
    evaluation["proctoringEvents"] = [str(ev) for ev in proctoring_events[:10]]
    evaluation["autoSubmitted"] = proctoring_flagged
    evaluation["isRetest"] = is_retest
    evaluation["hadCopyCase"] = had_copy_case
    evaluation["retakeCount"] = int(existing_eval.get("retakeCount") or 0)
    if existing_eval.get("retakeGrantedBy"):
        evaluation["retakeGrantedBy"] = existing_eval.get("retakeGrantedBy")
    if existing_eval.get("previousScore") is not None:
        evaluation["previousScore"] = existing_eval.get("previousScore")
    if existing_eval.get("previousProctoringStatus"):
        evaluation["previousProctoringStatus"] = existing_eval.get("previousProctoringStatus")

    total_score = int(evaluation.get("overallScore") or 0)
    query(
        """UPDATE mock_interview_submissions
           SET answers_json = $1, evaluation_json = $2, total_score = $3, max_score = 100,
               status = 'evaluated', provider = $4, evaluated_at = CURRENT_TIMESTAMP
           WHERE id = $5""",
        [json.dumps(answers), json.dumps(evaluation), total_score, evaluation.get("provider"), sub["id"]],
    )

    log_audit(
        "MOCK_INTERVIEW_FLAGGED_COPY" if proctoring_flagged else "MOCK_INTERVIEW_EVALUATED",
        college_id=student["college_id"],
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role="student",
        target_type="mock_interview",
        target_id=str(test_id),
        details={
            "score": total_score,
            "verdict": evaluation.get("readinessVerdict"),
            "proctoringStatus": evaluation["proctoringStatus"],
            "proctoringWarnings": proctoring_warnings,
            "proctoringReason": proctoring_reason,
        },
    )

    return {"evaluation": evaluation, "totalScore": total_score, "maxScore": 100}


@router.post("/drives/{drive_id}/register")
def register_campus_drive(drive_id: int, current_user: dict = Depends(require_roles("student"))):
    """Check eligibility (recorded) and register only when eligible, before the deadline, and once."""
    from ..services.consistency import compute_drive_status, evaluate_student_eligibility
    from ..services import student_portal as sp

    _, student, _ = _get_student_context(current_user["id"])
    drive = query_one("SELECT * FROM drives WHERE id = $1 AND college_id = $2 AND status = 'approved'", [drive_id, student["college_id"]])
    if not drive:
        raise HTTPException(status_code=404, detail="Drive not found.")

    policy = query_one("SELECT * FROM eligibility_policies WHERE id = $1", [drive["eligibility_policy_id"]]) if drive.get("eligibility_policy_id") else None
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    eval_out = evaluate_student_eligibility(student, drive, policy, skills, attempts)
    eligible = eval_out["eligible"]
    sp.record_decision(student, "company", drive["id"], eval_out, "registration", eval_out["mockEligibility"])

    existing = query_one("SELECT id, stage FROM drive_applications WHERE drive_id = $1 AND student_id = $2", [drive["id"], student["id"]])
    if existing:
        return {**eval_out, "registered": True, "message": f"You are already registered (stage: {existing.get('stage') or 'Registered'})."}
    if not eligible:
        return {**eval_out, "registered": False, "message": "Not eligible under the drive's policy. See the rule results; you may raise an appeal."}
    deadline = str(drive.get("registration_deadline") or drive.get("drive_date") or "")[:10]
    if compute_drive_status(drive) == "completed" or (deadline and deadline < datetime.now(timezone.utc).date().isoformat()):
        raise HTTPException(status_code=409, detail=f"Registration for this drive closed{(' on ' + deadline) if deadline else ''}.")
    query(
        """INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage, attendance, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,'Registered','registered',CURRENT_TIMESTAMP)""",
        [drive["id"], student["id"], student["college_id"], True, json.dumps(eval_out["ruleResults"]), eval_out["policyVersion"]],
    )
    sp.notify_student_id(student["id"], f"Registered: {drive['company_name']} — {drive['role_title']}",
                         f"Registration confirmed for the drive on {drive.get('drive_date')}" + (f" at {drive['room']}" if drive.get("room") else "") + ".", "success")
    log_audit("DRIVE_REGISTERED", college_id=student["college_id"], actor_id=current_user["id"], actor_name=current_user["name"], actor_role="student",
              target_type="drive", target_id=str(drive["id"]), details={"company": drive["company_name"], "policyVersion": eval_out["policyVersion"]})
    return {**eval_out, "registered": True, "message": f"Registered for {drive['company_name']} — {drive['role_title']}."}


@router.post("/appeals", status_code=201)
def create_appeal(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    from datetime import timedelta
    _, student, _ = _get_student_context(current_user["id"])
    reason = (body.get("reason") or "").strip()[:2000]
    if len(reason) < 15:
        raise HTTPException(status_code=400, detail="Explain the reason for your appeal (at least 15 characters).")
    drive_id = None
    if body.get("driveId"):
        try:
            drive_id = int(body["driveId"])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Invalid drive.")
        if not query_one("SELECT id FROM drives WHERE id = $1 AND college_id = $2", [drive_id, student["college_id"]]):
            raise HTTPException(status_code=404, detail="Drive not found.")
        if query_one("SELECT id FROM appeals WHERE student_id = $1 AND drive_id = $2 AND status = 'open'", [student["id"], drive_id]):
            raise HTTPException(status_code=409, detail="You already have an open appeal for this drive.")
    url = str(body.get("supportingEvidenceUrl") or "").strip()[:500]
    if url and not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="The supporting link must start with http:// or https://.")
    deadline = (datetime.now(timezone.utc).date() + timedelta(days=14)).isoformat()
    row = query_one(
        """INSERT INTO appeals (student_id, college_id, drive_id, decision_ref, reason, supporting_evidence_url, status, deadline, appeal_type, additional_info)
           VALUES ($1,$2,$3,$4,$5,$6,'open',$7,'eligibility',$8) RETURNING *""",
        [student["id"], student["college_id"], drive_id, body.get("decisionRef") or ("DRIVE-ELIGIBILITY" if drive_id else "ELIG-APPEAL"), reason, url,
         deadline, str(body.get("additionalInfo") or "").strip()[:4000] or None],
    )
    log_audit("APPEAL_RAISED", college_id=student["college_id"], actor_id=current_user["id"], actor_name=current_user["name"], actor_role="student",
              target_type="appeal", target_id=str(row["id"]), details={"driveId": drive_id})
    return row


@router.delete("/appeals/{appeal_id}")
def delete_appeal(appeal_id: int, current_user: dict = Depends(require_roles("student"))):
    student = query_one("SELECT id, college_id FROM student_profiles WHERE user_id = $1", [current_user["id"]])
    appeal = query_one("SELECT * FROM appeals WHERE id = $1 AND student_id = $2", [appeal_id, student["id"]])
    if not appeal:
        raise HTTPException(status_code=404, detail="Appeal not found.")
    if appeal.get("status") != "open":
        raise HTTPException(status_code=409, detail=f"Appeal is already {appeal.get('status')} and cannot be withdrawn.")
    query("UPDATE appeals SET status = 'withdrawn', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [appeal_id])   # keep the record
    log_audit("APPEAL_WITHDRAWN", college_id=student["college_id"], actor_id=current_user["id"], actor_name=current_user["name"],
              actor_role="student", target_type="appeal", target_id=str(appeal_id))
    return {"message": "Appeal withdrawn."}


@router.put("/projects/{project_id}/nda")
def update_project_nda(project_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    student = query_one("SELECT id, college_id FROM student_profiles WHERE user_id = $1", [current_user["id"]])
    nda = body.get("ndaDeclared")
    if not isinstance(nda, bool):
        raise HTTPException(status_code=400, detail="ndaDeclared (true/false) is required.")
    ev = query_one("SELECT id FROM evidence_items WHERE id = $1 AND student_id = $2", [project_id, student["id"]])
    if not ev:
        raise HTTPException(status_code=404, detail="Evidence not found.")
    # securityScanStatus is NOT accepted from students any more: only the scanner service may write it.
    query("UPDATE evidence_items SET nda_declared = $1 WHERE id = $2 AND student_id = $3", [nda, project_id, student["id"]])
    log_audit("EVIDENCE_NDA_DECLARATION_CHANGED", college_id=student["college_id"], actor_id=current_user["id"],
              actor_name=current_user["name"], actor_role="student", target_type="evidence", target_id=str(project_id),
              details={"ndaDeclared": nda})
    return {"message": "NDA declaration updated."}


@router.put("/privacy")
def update_privacy(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    current = safe_json_parse(student.get("consent_json"), {}) or {}
    updated = {**current, **body, "updatedAt": datetime.now(timezone.utc).isoformat()}
    gh_ro = bool(body["githubReadOnly"]) if body.get("githubReadOnly") is not None else None
    query(
        "UPDATE student_profiles SET consent_json = $1, github_connected = COALESCE($2, github_connected) WHERE id = $3",
        [json.dumps(updated), gh_ro, student["id"]],
    )
    log_audit(
        "DPDP_CONSENT_UPDATED",
        college_id=student["college_id"],
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role="student",
        target_type="student",
        target_id=str(student["id"]),
        details=updated,
    )
    return {"consent": updated}


@router.get("/privacy/export")
def export_privacy(current_user: dict = Depends(require_roles("student"))):
    from datetime import datetime, timezone
    user = query_one("SELECT id, name, email, role, college_id, university_id, department, status, mfa_enabled, phone, created_at "
                     "FROM users WHERE id = $1", [current_user["id"]])                    # NO password_hash
    student = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [current_user["id"]])
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1", [student["id"]])
    audit_logs = query_all(
        "SELECT id, action, actor_role, target_type, target_id, details_json, created_at FROM audit_logs "
        "WHERE college_id = $1 AND ((actor_id = $2 AND actor_role = 'student') OR (target_type = 'student' AND target_id = $3)) "
        "ORDER BY id DESC", [student["college_id"], user["id"], str(student["id"])])      # no other tables' ids
    return {"exportedAt": datetime.now(timezone.utc).isoformat(), "dpdpCompliance": "India DPDP Act 2023 Data Principal Export",
            "user": user, "student": student, "skills": skills, "evidence": evidence, "auditLogs": audit_logs}


def public_mock_drive(d: dict, extra: dict) -> dict:
    item = {**d, **extra}
    item.pop("aptitude_questions_json", None)                      # raw JSON column contains the answer key
    item["aptitudeQuestions"] = [{k: v for k, v in q.items() if k != "ans"}
                                 for q in (safe_json_parse(d.get("aptitude_questions_json"), []) or [])]
    return item


@router.get("/github/profile")
def get_student_github_profile(current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    ev = query_one(
        "SELECT * FROM evidence_items WHERE student_id = $1 AND type = 'github_profile' ORDER BY id DESC LIMIT 1",
        [student["id"]],
    )
    cached = safe_json_parse((ev or {}).get("github_analysis_json"), None)
    if cached and cached.get("username"):
        return {"profile": cached}
    if student.get("github_username"):
        try:
            profile = from_thread.run(partial(analyze_github_profile, student["github_username"]))
            return {"profile": profile}
        except Exception:
            pass
    return {"profile": None}


@router.post("/github/profile")
def link_student_github_profile(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    user, student, _ = _get_student_context(current_user["id"])
    raw_input = str(body.get("profileUrl") or body.get("username") or "").strip()
    if not raw_input:
        raise HTTPException(status_code=400, detail="Please enter a GitHub profile link or username.")

    try:
        profile = from_thread.run(partial(analyze_github_profile, raw_input))
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))

    if profile.get("analysisFailed") and not profile.get("username"):
        raise HTTPException(status_code=502, detail=profile.get("error") or "Could not fetch GitHub profile.")

    gh_user = profile["username"]
    query("UPDATE student_profiles SET github_username = $1 WHERE id = $2", [gh_user, student["id"]])

    langs_str = ", ".join(profile.get("allLanguages") or []) or "None detected"
    advisory = (
        f"GitHub profile @{gh_user}: {profile.get('publicRepos', 0)} public repos, "
        f"{profile.get('followers', 0)} followers, {profile.get('totalStars', 0)} stars. "
        f"Languages: {langs_str}."
    )
    existing_ev = query_one(
        "SELECT id FROM evidence_items WHERE student_id = $1 AND type = 'github_profile' ORDER BY id DESC LIMIT 1",
        [student["id"]],
    )
    if existing_ev:
        query(
            """UPDATE evidence_items
               SET title = $1, source_url = $2, linked_skills_json = $3, github_analysis_json = $4,
                   ai_suggestion = $5, status = 'Evidence-linked'
               WHERE id = $6""",
            [
                f"GitHub Profile: @{gh_user}",
                profile["profileUrl"],
                json.dumps(profile.get("allLanguages") or []),
                json.dumps(profile),
                advisory[:1000],
                existing_ev["id"],
            ],
        )
    else:
        query(
            """INSERT INTO evidence_items
               (student_id, college_id, type, title, source_url, linked_skills_json, github_analysis_json, status, ai_suggestion)
               VALUES ($1,$2,'github_profile',$3,$4,$5,$6,'Evidence-linked',$7)""",
            [
                student["id"],
                student["college_id"],
                f"GitHub Profile: @{gh_user}",
                profile["profileUrl"],
                json.dumps(profile.get("allLanguages") or []),
                json.dumps(profile),
                advisory[:1000],
            ],
        )

    log_audit(
        "GITHUB_PROFILE_LINKED",
        college_id=student["college_id"],
        actor_id=user["id"],
        actor_name=user["name"],
        actor_role="student",
        target_type="student",
        target_id=str(student["id"]),
        details={"githubUsername": gh_user, "languages": profile.get("allLanguages") or []},
    )
    return {"profile": profile, "message": f"GitHub profile @{gh_user} linked and analyzed."}
