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
from ..db import query, query_all, query_one, safe_json_parse
from ..services.ai import (
    evaluate_mock_interview_answers,
    generate_mock_interview_from_resume,
    generate_resume_with_groq,
)
from ..services.audit import log_audit
from ..services.github import analyze_github_repository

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
async def student_dashboard(current_user: dict = Depends(require_roles("student"))):
    user, student, college = _get_student_context(current_user["id"])
    if not student:
        raise HTTPException(status_code=404, detail="Student profile not found.")

    skills = query_all("SELECT * FROM skills WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    tasks = query_all("SELECT * FROM learning_tasks WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    drives = query_all(
        """SELECT d.*, p.min_cgpa, p.max_backlogs, p.allowed_branches_json, p.min_verified_skills, p.version AS policy_version
           FROM drives d
           LEFT JOIN eligibility_policies p ON p.id = d.eligibility_policy_id
           WHERE d.college_id = $1 AND d.status = 'approved'
           ORDER BY d.drive_date ASC""",
        [student["college_id"]],
    )
    applications = query_all(
        """SELECT da.*, d.company_name, d.role_title, d.drive_date, d.room, d.package_lpa
           FROM drive_applications da
           JOIN drives d ON d.id = da.drive_id
           WHERE da.student_id = $1 ORDER BY da.id DESC""",
        [student["id"]],
    )
    appeals = query_all("SELECT * FROM appeals WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    mock_attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    mock_drives = query_all("SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC", [student["college_id"]])
    mock_regs = query_all("SELECT mock_drive_id FROM mock_registrations WHERE student_id = $1", [student["id"]])
    reg_set = {r["mock_drive_id"] for r in mock_regs}

    verified_count = sum(1 for s in skills if s.get("state") == "Verified")
    expired_skills = [s for s in skills if s.get("state") == "Expired"]
    target_roles = safe_json_parse(student.get("target_roles_json"), ["Backend Developer"])
    pending_task = next((t for t in tasks if t.get("status") == "pending"), None)
    next_deadline = (pending_task or {}).get("due_date") or (drives[0].get("drive_date") if drives else None) or "2026-12-18"

    return {
        "user": {"id": user["id"], "name": user["name"], "email": user["email"], "department": user.get("department")},
        "college": college,
        "profile": {
            **student,
            "targetRoles": target_roles,
            "generatedResume": safe_json_parse(student.get("generated_resume_json"), None),
            "consent": safe_json_parse(student.get("consent_json"), {}),
        },
        "summary": {
            "verifiedSkillsCount": verified_count,
            "totalSkillsCount": len(skills),
            "openGapsCount": sum(1 for t in tasks if t.get("status") != "completed"),
            "pendingAppealsCount": sum(1 for a in appeals if a.get("status") == "open"),
            "expiringSkillsCount": len(expired_skills),
            "nextDeadline": next_deadline,
        },
        "skills": skills,
        "tasks": tasks,
        "evidence": [
            {
                **e,
                "linkedSkills": safe_json_parse(e.get("linked_skills_json"), []),
                "githubAnalysis": safe_json_parse(e.get("github_analysis_json"), None),
            }
            for e in evidence
        ],
        "drives": [
            {
                **d,
                "mustHaveSkills": safe_json_parse(d.get("must_have_skills_json"), []),
                "preferredSkills": safe_json_parse(d.get("preferred_skills_json"), []),
            }
            for d in drives
        ],
        "recentInterviews": [a for a in applications if a.get("stage") in ("Interviewing", "Shortlisted", "Offered", "Joined")],
        "applications": [{**a, "ruleResults": safe_json_parse(a.get("rule_results_json"), [])} for a in applications],
        "appeals": appeals,
        "mockAttempts": [
            {
                **m,
                "weakTopics": safe_json_parse(m.get("weak_topics_json"), []),
                "reasonCodes": safe_json_parse(m.get("reason_codes_json"), []),
            }
            for m in mock_attempts
        ],
        "mockDrivesCount": len(mock_drives),
        "mockDrives": [
            {
                "id": d["id"],
                "title": d["title"],
                "target_role": d["target_role"],
                "roundsCount": d.get("rounds_count") or 3,
                "roundsConfig": safe_json_parse(d.get("rounds_config_json"), ["Aptitude", "Machine Test", "Interview"]),
                "scheduledDate": d.get("scheduled_date") or "2026-12-20",
                "isRegistered": d["id"] in reg_set,
            }
            for d in mock_drives
        ],
        "roleCatalog": ROLE_REQUIREMENTS,
    }


@router.put("/profile")
async def update_profile(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    cgpa = float(body["cgpa"]) if body.get("cgpa") is not None else None
    backlogs = int(body["backlogs"]) if body.get("backlogs") is not None else None
    branch = body.get("branch") or None
    batch_year = body.get("batchYear") or None
    target_roles = json.dumps(body["targetRoles"]) if body.get("targetRoles") is not None else None
    gh_user = body.get("githubUsername")
    gh_url = body.get("githubProjectUrl")
    lc_user = body.get("leetcodeUsername")
    lc_solved = int(body["leetcodeSolved"]) if body.get("leetcodeSolved") is not None else None

    query(
        """UPDATE student_profiles
           SET cgpa = COALESCE($1, cgpa),
               backlogs = COALESCE($2, backlogs),
               branch = COALESCE($3, branch),
               batch_year = COALESCE($4, batch_year),
               target_roles_json = COALESCE($5, target_roles_json),
               github_username = COALESCE($6, github_username),
               github_project_url = COALESCE($7, github_project_url),
               github_connected = CASE WHEN COALESCE($6, github_username, '') <> '' OR COALESCE($7, github_project_url, '') <> '' THEN TRUE ELSE github_connected END,
               leetcode_username = COALESCE($8, leetcode_username),
               leetcode_solved = COALESCE($9, leetcode_solved)
           WHERE id = $10""",
        [cgpa, backlogs, branch, batch_year, target_roles, gh_user, gh_url, lc_user, lc_solved, student["id"]],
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
async def upload_resume(
    resumeText: str = Form(""),
    resume: Optional[UploadFile] = File(None),
    current_user: dict = Depends(require_roles("student")),
):
    _, student, _ = _get_student_context(current_user["id"])
    extracted_text = resumeText.strip()
    file_url = student.get("resume_file_url")

    if resume and resume.filename:
        raw_bytes = await resume.read()
        safe_name = re.sub(r"[^a-zA-Z0-9._-]", "_", resume.filename)
        saved_name = f"{int(time.time() * 1000)}-{safe_name}"
        (UPLOAD_DIR / saved_name).write_bytes(raw_bytes)
        file_url = f"/uploads/{saved_name}"
        text_try = _extract_file_text(raw_bytes, resume.filename, resume.content_type or "")
        extracted_text = text_try or extracted_text or f"Uploaded resume file: {resume.filename}"

    query("UPDATE student_profiles SET resume_text = $1, resume_file_url = $2 WHERE id = $3", [extracted_text, file_url, student["id"]])
    query(
        """INSERT INTO evidence_items (student_id, college_id, type, title, file_url, status, ai_suggestion)
           VALUES ($1,$2,'resume','Uploaded Student Resume',$3,'Pending','Uploaded resume ready for Groq enhancement')""",
        [student["id"], student["college_id"], file_url],
    )
    return {"message": "Resume uploaded and saved.", "resumeText": extracted_text, "fileUrl": file_url}


@router.post("/resume/generate")
async def generate_resume(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    user, student, college = _get_student_context(current_user["id"])
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1", [student["id"]])

    result = await generate_resume_with_groq(
        student={**student, "collegeName": (college or {}).get("name")},
        user=user,
        skills=skills,
        evidence=evidence,
        draft_resume_text=body.get("draftResumeText") or student.get("resume_text"),
        target_role=body.get("targetRole"),
    )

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
async def download_resume_pdf(current_user: dict = Depends(require_roles("student"))):
    user, student, college = _get_student_context(current_user["id"])
    resume = safe_json_parse(student.get("generated_resume_json"), None)
    if not resume or not resume.get("summary"):
        skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
        evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1", [student["id"]])
        gen = await generate_resume_with_groq(
            student={**student, "collegeName": (college or {}).get("name")},
            user=user,
            skills=skills,
            evidence=evidence,
            draft_resume_text=student.get("resume_text"),
        )
        resume = gen["resume"]

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=45, rightMargin=45, topMargin=45, bottomMargin=45)
    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("TitleCustom", parent=styles["Heading1"], fontSize=18, textColor=colors.HexColor("#17151B"), spaceAfter=4)
    sub_st = ParagraphStyle("SubCustom", parent=styles["Normal"], fontSize=9.5, textColor=colors.HexColor("#6A6158"), spaceAfter=6)
    head_st = ParagraphStyle("HeadCustom", parent=styles["Heading2"], fontSize=11.5, textColor=colors.HexColor("#BF3B0B"), spaceBefore=8, spaceAfter=4)
    body_st = ParagraphStyle("BodyCustom", parent=styles["Normal"], fontSize=10, textColor=colors.HexColor("#17151B"), leading=14, spaceAfter=4)

    story = [
        Paragraph(user["name"], title_st),
        Paragraph(f"{user['email']} | {(college or {}).get('name') or 'CampusProof IQ'} | Branch: {student.get('branch')} | CGPA: {student.get('cgpa')}", sub_st),
    ]
    if student.get("github_username"):
        story.append(Paragraph(f"GitHub: https://github.com/{student['github_username']} | LeetCode Solved: {student.get('leetcode_solved') or 0}", sub_st))
    story.append(Paragraph(resume.get("headline") or "Evidence-Verified Candidate", head_st))
    story.append(Paragraph(resume.get("summary") or "", body_st))
    story.append(Paragraph("VERIFIED SKILLS (EVIDENCE-GATED)", head_st))
    story.append(Paragraph("  •  ".join(resume.get("verifiedSkills") or []) or "Pending verification", body_st))
    if resume.get("additionalSkills"):
        story.append(Paragraph("ADDITIONAL SKILLS", head_st))
        story.append(Paragraph("  •  ".join(resume["additionalSkills"]), body_st))

    story.append(Paragraph("VERIFIED PROJECTS", head_st))
    for proj in resume.get("projects") or []:
        story.append(Paragraph(f"<b>{proj.get('title')}</b> [{proj.get('verificationBadge') or 'Verified'}]", body_st))
        story.append(Paragraph(f"Stack: {', '.join(proj.get('techStack') or [])}", sub_st))
        for h in proj.get("highlights") or []:
            story.append(Paragraph(f"• {h}", body_st))

    edu = resume.get("education") or {}
    story.append(Paragraph("EDUCATION", head_st))
    story.append(Paragraph(f"{edu.get('degree') or student.get('branch')} — {edu.get('institution') or (college or {}).get('name')}", body_st))
    story.append(Paragraph(f"CGPA: {edu.get('cgpa') or student.get('cgpa')} | Batch: {edu.get('batch') or student.get('batch_year')}", body_st))
    story.append(Spacer(1, 12))
    story.append(Paragraph("Generated by CampusProof IQ (Python FastAPI) & Groq Resume Architect — Every verified skill is backed by auditable evidence.", sub_st))

    doc.build(story)
    safe_fname = re.sub(r"\s+", "_", user["name"])
    return Response(
        content=buf.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_fname}_CampusProof_Resume.pdf"'},
    )


@router.post("/evidence", status_code=201)
async def submit_evidence(request: Request, current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])

    content_type = (request.headers.get("content-type") or "").lower()
    uploaded_file: Optional[UploadFile] = None
    if "multipart/form-data" in content_type:
        form = await request.form()
        ev_type = str(form.get("type") or "")
        title = str(form.get("title") or "")
        source_url = str(form.get("sourceUrl") or "") or None
        qr_code_ref = str(form.get("qrCodeRef") or "") or None
        linked_raw = form.get("linkedSkills") or ""
        nda_raw = form.get("ndaDeclared") or "false"
        f_obj = form.get("file")
        if f_obj is not None and hasattr(f_obj, "filename") and f_obj.filename:
            uploaded_file = f_obj
    else:
        body = await request.json()
        ev_type = str(body.get("type") or "")
        title = str(body.get("title") or "")
        source_url = body.get("sourceUrl") or None
        qr_code_ref = body.get("qrCodeRef") or None
        linked_raw = body.get("linkedSkills") or []
        nda_raw = body.get("ndaDeclared") or False

    if not ev_type or not title:
        raise HTTPException(status_code=400, detail="Evidence type and title are required.")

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
    file_url = None
    ai_suggestion = "Submitted by student; awaiting T&P / Mentor verification."

    if uploaded_file is not None:
        raw_bytes = await uploaded_file.read()
        safe_name = re.sub(r"[^a-zA-Z0-9._-]", "_", uploaded_file.filename)
        saved_name = f"{int(time.time() * 1000)}-{safe_name}"
        (UPLOAD_DIR / saved_name).write_bytes(raw_bytes)
        file_url = f"/uploads/{saved_name}"
        kb = max(1, round(len(raw_bytes) / 1024))
        ai_suggestion = f'Uploaded file "{uploaded_file.filename}" ({kb} KB); awaiting College Admin / T&P verification.'

        if ev_type == "resume":
            extracted = _extract_file_text(raw_bytes, uploaded_file.filename, uploaded_file.content_type or "") or (student.get("resume_text") or "")
            query("UPDATE student_profiles SET resume_file_url = $1, resume_text = $2 WHERE id = $3", [file_url, extracted, student["id"]])

    if ev_type == "github_repo" and source_url:
        try:
            github_analysis = await analyze_github_repository(source_url, student.get("github_username") or current_user["name"])
        except ValueError as err:
            raise HTTPException(status_code=400, detail=str(err))
        if not final_skills and github_analysis.get("mappedSkills"):
            final_skills = github_analysis["mappedSkills"]
        top_user = (github_analysis.get("topMainBranchCommitter") or {}).get("username")
        ai_suggestion = f"AI Profiler: {github_analysis['totalMembers']} contributor(s), top main committer @{top_user}. Recommended action: Verify linked languages."
        query(
            "UPDATE student_profiles SET github_connected = TRUE, github_project_url = COALESCE(github_project_url, $1) WHERE id = $2",
            [source_url, student["id"]],
        )

    nda_bool = nda_raw is True or str(nda_raw).lower() == "true"
    ev_row = query_one(
        """INSERT INTO evidence_items
           (student_id, college_id, type, title, source_url, qr_code_ref, file_url, linked_skills_json, status, ai_suggestion, nda_declared, github_analysis_json)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Pending',$9,$10,$11) RETURNING id""",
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
        ],
    )

    for skill_name in final_skills:
        existing_skill = query_one("SELECT * FROM skills WHERE student_id = $1 AND LOWER(name) = LOWER($2)", [student["id"], skill_name])
        if not existing_skill:
            query(
                """INSERT INTO skills (student_id, college_id, name, state, source, confidence, evidence_summary, explanation)
                   VALUES ($1,$2,$3,'Evidence-linked',$4,74,$5,'Evidence submitted; awaiting officer or mentor verification.')""",
                [student["id"], student["college_id"], skill_name, ev_type, f"Linked to {title}"],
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
        "githubAnalysis": github_analysis,
        "message": "Document / evidence uploaded and sent for verification.",
    }


@router.post("/skills", status_code=201)
async def add_skill(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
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
async def reverify_skill(skill_id: int, current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    query(
        "UPDATE skills SET state = 'Evidence-linked', explanation = 'Re-verification requested by student.' WHERE id = $1 AND student_id = $2",
        [skill_id, student["id"]],
    )
    query(
        "INSERT INTO mentor_requests (student_id, college_id, request_type, title, status) VALUES ($1,$2,'attestation',$3,'pending')",
        [student["id"], student["college_id"], f"Skill Re-Verification Request #{skill_id}"],
    )
    return {"message": "Re-verification request queued for Mentor/T&P review."}


@router.post("/learning-path/generate")
async def generate_learning_path(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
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


@router.post("/learning-path/{task_id}/submit")
async def submit_learning_task(task_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    query(
        "UPDATE learning_tasks SET status = 'submitted', submission_url = $1, submission_note = $2 WHERE id = $3 AND student_id = $4",
        [body.get("submissionUrl") or "", body.get("submissionNote") or "", task_id, student["id"]],
    )
    return {"message": "Task submitted for mentor/T&P review."}


@router.get("/mock-drives")
async def get_mock_drives(current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    drives = query_all("SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC", [student["college_id"]])
    regs = query_all("SELECT * FROM mock_registrations WHERE college_id = $1", [student["college_id"]])
    attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    return {
        "mockDrives": [
            {
                **d,
                "roundsCount": d.get("rounds_count") or 3,
                "roundsConfig": safe_json_parse(d.get("rounds_config_json"), ["Aptitude", "Machine Test", "Interview"]),
                "scheduledDate": d.get("scheduled_date") or "2026-12-20",
                "isRegistered": any(r["mock_drive_id"] == d["id"] and r["student_id"] == student["id"] for r in regs),
                "registeredCount": sum(1 for r in regs if r["mock_drive_id"] == d["id"]),
                "aptitudeQuestions": safe_json_parse(d.get("aptitude_questions_json"), []),
                "machineQuestions": safe_json_parse(d.get("machine_questions_json"), []),
                "interviewQuestions": safe_json_parse(d.get("interview_questions_json"), []),
            }
            for d in drives
        ],
        "attempts": [
            {
                **a,
                "weakTopics": safe_json_parse(a.get("weak_topics_json"), []),
                "reasonCodes": safe_json_parse(a.get("reason_codes_json"), []),
            }
            for a in attempts
        ],
    }


@router.post("/mock-drives/{mock_drive_id}/register")
async def register_mock_drive(mock_drive_id: int, current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    mock_drive = query_one("SELECT * FROM mock_drives WHERE id = $1 AND college_id = $2", [mock_drive_id, student["college_id"]])
    if not mock_drive:
        raise HTTPException(status_code=404, detail="Mock drive not found for your college.")

    existing = query_one("SELECT id FROM mock_registrations WHERE mock_drive_id = $1 AND student_id = $2", [mock_drive_id, student["id"]])
    if not existing:
        query(
            "INSERT INTO mock_registrations (mock_drive_id, student_id, college_id, status) VALUES ($1,$2,$3,'registered')",
            [mock_drive_id, student["id"], student["college_id"]],
        )
        log_audit(
            "MOCK_DRIVE_REGISTERED",
            college_id=student["college_id"],
            actor_id=current_user["id"],
            actor_name=current_user["name"],
            actor_role="student",
            target_type="mock_drive",
            target_id=str(mock_drive_id),
            details={"title": mock_drive["title"]},
        )

    return {"registered": True, "message": f'Registered for "{mock_drive["title"]}" ({mock_drive.get("rounds_count") or 3} rounds).'}


@router.post("/mock-drives/{mock_drive_id}/submit", status_code=201)
async def submit_mock_drive(mock_drive_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    mock_drive = query_one("SELECT * FROM mock_drives WHERE id = $1", [mock_drive_id])
    if not mock_drive:
        raise HTTPException(status_code=404, detail="Mock drive not found.")

    apt_answers = body.get("aptitudeAnswers") or {}
    machine_code = str(body.get("machineCode") or "")
    interview_answers = body.get("interviewAnswers") or []
    apt_questions = safe_json_parse(mock_drive.get("aptitude_questions_json"), []) or []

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

    apt_score = round((correct / len(apt_questions)) * 30) if apt_questions else 20
    machine_len = len(machine_code.strip())
    machine_score = 16 if machine_len > 40 else (11 if machine_len > 10 else 6)
    if machine_score < 14:
        if "Coding / SQL Optimization" not in weak_topics:
            weak_topics.append("Coding / SQL Optimization")
        reason_codes.append("MT-01: Solution lacked edge-case handling or full query logic")

    valid_inter = sum(1 for a in interview_answers if len(str(a or "").strip()) > 20) if isinstance(interview_answers, list) else 0
    interview_score = min(20, 8 + valid_inter * 4)
    if interview_score < 15:
        if "Technical Articulation" not in weak_topics:
            weak_topics.append("Technical Articulation")
        reason_codes.append("INT-02: Expand architectural reasoning with concrete metrics")

    attempt_row = query_one(
        """INSERT INTO mock_attempts
           (mock_drive_id, student_id, college_id, target_role, aptitude_score, aptitude_total,
            machine_score, machine_total, interview_score, interview_total, status, weak_topics_json,
            reason_codes_json, answers_json, feedback)
           VALUES ($1,$2,$3,$4,$5,30,$6,20,$7,20,'Completed',$8,$9,$10,$11) RETURNING *""",
        [
            mock_drive["id"],
            student["id"],
            student["college_id"],
            mock_drive["target_role"],
            apt_score,
            machine_score,
            interview_score,
            json.dumps(weak_topics),
            json.dumps(reason_codes),
            json.dumps({"aptitudeAnswers": apt_answers, "machineCode": machine_code, "interviewAnswers": interview_answers}),
            f"Mock Drive completed: Aptitude {apt_score}/30, Machine {machine_score}/20, Interview {interview_score}/20.",
        ],
    )
    return {"attempt": attempt_row, "weakTopics": weak_topics, "reasonCodes": reason_codes}


# =====================================================================
# RESUME-BASED AI MOCK INTERVIEW TESTS (SCHEDULED BY T&P OFFICER)
# =====================================================================
@router.get("/mock-interviews")
async def list_student_mock_interviews(current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    tests = query_all("SELECT * FROM mock_interview_tests WHERE college_id = $1 ORDER BY id DESC", [student["college_id"]])
    subs = query_all("SELECT * FROM mock_interview_submissions WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    sub_by_test = {s["test_id"]: s for s in subs}

    assigned = []
    for t in tests:
        assigned_ids = safe_json_parse(t.get("assigned_student_ids_json"), []) or []
        if t.get("assignment_scope") == "all" or student["id"] in [int(x) for x in assigned_ids]:
            sub = sub_by_test.get(t["id"])
            assigned.append(
                {
                    **t,
                    "assignedStudentIds": assigned_ids,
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


@router.post("/mock-interviews/{test_id}/start")
async def start_student_mock_interview(
    test_id: int,
    resumeText: str = Form(""),
    resume: Optional[UploadFile] = File(None),
    current_user: dict = Depends(require_roles("student")),
):
    user, student, _ = _get_student_context(current_user["id"])
    test = query_one("SELECT * FROM mock_interview_tests WHERE id = $1 AND college_id = $2", [test_id, student["college_id"]])
    if not test:
        raise HTTPException(status_code=404, detail="Mock interview test not found for your college.")

    assigned_ids = safe_json_parse(test.get("assigned_student_ids_json"), []) or []
    if test.get("assignment_scope") != "all" and student["id"] not in [int(x) for x in assigned_ids]:
        raise HTTPException(status_code=403, detail="This mock interview test is not assigned to you.")

    final_resume_text = resumeText.strip() or (student.get("resume_text") or "").strip()
    file_url = student.get("resume_file_url")

    if resume and resume.filename:
        raw_bytes = await resume.read()
        safe_name = re.sub(r"[^a-zA-Z0-9._-]", "_", resume.filename)
        saved_name = f"{int(time.time() * 1000)}-{safe_name}"
        (UPLOAD_DIR / saved_name).write_bytes(raw_bytes)
        file_url = f"/uploads/{saved_name}"
        extracted = _extract_file_text(raw_bytes, resume.filename, resume.content_type or "")
        if extracted:
            final_resume_text = extracted
        query("UPDATE student_profiles SET resume_text = $1, resume_file_url = $2 WHERE id = $3", [final_resume_text, file_url, student["id"]])
    elif resumeText.strip():
        query("UPDATE student_profiles SET resume_text = $1 WHERE id = $2", [final_resume_text, student["id"]])

    if not final_resume_text:
        raise HTTPException(status_code=400, detail="Please upload your resume file or paste your resume text to generate the mock interview.")

    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    gen = await generate_mock_interview_from_resume(
        student=student,
        user=user,
        skills=skills,
        resume_text=final_resume_text,
        target_role=test.get("target_role") or "Software Engineer",
        question_count=int(test.get("question_count") or 5),
    )
    questions = gen["questions"]

    existing_sub = query_one("SELECT id FROM mock_interview_submissions WHERE test_id = $1 AND student_id = $2", [test_id, student["id"]])
    if existing_sub:
        sub_row = query_one(
            """UPDATE mock_interview_submissions
               SET resume_text = $1, resume_file_url = $2, questions_json = $3, answers_json = '[]',
                   evaluation_json = '{}', total_score = 0, status = 'questions_generated', provider = $4
               WHERE id = $5 RETURNING *""",
            [final_resume_text, file_url, json.dumps(questions), gen["provider"], existing_sub["id"]],
        )
    else:
        sub_row = query_one(
            """INSERT INTO mock_interview_submissions
               (test_id, student_id, college_id, resume_text, resume_file_url, questions_json, status, provider)
               VALUES ($1,$2,$3,$4,$5,$6,'questions_generated',$7) RETURNING *""",
            [test_id, student["id"], student["college_id"], final_resume_text, file_url, json.dumps(questions), gen["provider"]],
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


@router.post("/mock-interviews/{test_id}/submit")
async def submit_student_mock_interview(test_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    user, student, _ = _get_student_context(current_user["id"])
    test = query_one("SELECT * FROM mock_interview_tests WHERE id = $1 AND college_id = $2", [test_id, student["college_id"]])
    if not test:
        raise HTTPException(status_code=404, detail="Mock interview test not found.")

    sub = query_one("SELECT * FROM mock_interview_submissions WHERE test_id = $1 AND student_id = $2", [test_id, student["id"]])
    if not sub:
        raise HTTPException(status_code=400, detail="Start the mock interview by uploading your resume first.")

    questions = safe_json_parse(sub.get("questions_json"), []) or []
    answers = body.get("answers") or []
    if not isinstance(answers, list):
        answers = []

    evaluation = await evaluate_mock_interview_answers(
        student=student,
        user=user,
        target_role=test.get("target_role") or "Software Engineer",
        resume_text=sub.get("resume_text") or student.get("resume_text") or "",
        questions=questions,
        answers=[str(a or "") for a in answers],
    )

    total_score = int(evaluation.get("overallScore") or 0)
    query(
        """UPDATE mock_interview_submissions
           SET answers_json = $1, evaluation_json = $2, total_score = $3, max_score = 100,
               status = 'evaluated', provider = $4, evaluated_at = CURRENT_TIMESTAMP
           WHERE id = $5""",
        [json.dumps(answers), json.dumps(evaluation), total_score, evaluation.get("provider"), sub["id"]],
    )

    log_audit(
        "MOCK_INTERVIEW_EVALUATED",
        college_id=student["college_id"],
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role="student",
        target_type="mock_interview",
        target_id=str(test_id),
        details={"score": total_score, "verdict": evaluation.get("readinessVerdict")},
    )

    return {"evaluation": evaluation, "totalScore": total_score, "maxScore": 100}


@router.post("/drives/{drive_id}/register")
async def register_campus_drive(drive_id: int, current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    drive = query_one("SELECT * FROM drives WHERE id = $1 AND college_id = $2", [drive_id, student["college_id"]])
    if not drive:
        raise HTTPException(status_code=404, detail="Drive not found.")

    policy = query_one("SELECT * FROM eligibility_policies WHERE id = $1", [drive["eligibility_policy_id"]]) if drive.get("eligibility_policy_id") else None
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    verified_skills = [s["name"].lower() for s in skills if s.get("state") == "Verified"]
    must_have = safe_json_parse(drive.get("must_have_skills_json"), []) or []

    rule_results = []
    if policy:
        branches = safe_json_parse(policy.get("allowed_branches_json"), []) or []
        rule_results.append({"rule": f"CGPA >= {policy['min_cgpa']}", "actual": str(student["cgpa"]), "passed": float(student["cgpa"]) >= float(policy["min_cgpa"])})
        rule_results.append({"rule": f"Backlogs <= {policy['max_backlogs']}", "actual": str(student["backlogs"]), "passed": int(student["backlogs"]) <= int(policy["max_backlogs"])})
        rule_results.append({"rule": "Allowed Branch", "actual": str(student["branch"]), "passed": (not branches) or (student["branch"] in branches)})
        rule_results.append({"rule": f"Verified Skills >= {policy['min_verified_skills']}", "actual": str(len(verified_skills)), "passed": len(verified_skills) >= int(policy["min_verified_skills"])})

    for req_sk in must_have:
        has_ver = req_sk.lower() in verified_skills
        rule_results.append({"rule": f"Must-Have: {req_sk} (Verified)", "actual": "Verified" if has_ver else "Missing / Unverified", "passed": has_ver})

    eligible = all(r["passed"] for r in rule_results)
    pol_ver = (policy or {}).get("version") or "v1.0"
    existing = query_one("SELECT id FROM drive_applications WHERE drive_id = $1 AND student_id = $2", [drive["id"], student["id"]])
    if existing:
        query(
            "UPDATE drive_applications SET eligible = $1, rule_results_json = $2, policy_version = $3 WHERE id = $4",
            [eligible, json.dumps(rule_results), pol_ver, existing["id"]],
        )
    else:
        query(
            """INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage)
               VALUES ($1,$2,$3,$4,$5,$6,'Registered')""",
            [drive["id"], student["id"], student["college_id"], eligible, json.dumps(rule_results), pol_ver],
        )
    return {"eligible": eligible, "ruleResults": rule_results, "policyVersion": pol_ver}


@router.post("/appeals", status_code=201)
async def create_appeal(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    reason = (body.get("reason") or "").strip()
    if not reason:
        raise HTTPException(status_code=400, detail="Appeal reason is required.")
    drive_id = int(body["driveId"]) if body.get("driveId") else None
    row = query_one(
        """INSERT INTO appeals (student_id, college_id, drive_id, decision_ref, reason, supporting_evidence_url, status, deadline)
           VALUES ($1,$2,$3,$4,$5,$6,'open','2026-12-20') RETURNING *""",
        [student["id"], student["college_id"], drive_id, body.get("decisionRef") or "ELIG-APPEAL", reason, body.get("supportingEvidenceUrl") or ""],
    )
    return row


@router.delete("/appeals/{appeal_id}")
async def delete_appeal(appeal_id: int, current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    query("DELETE FROM appeals WHERE id = $1 AND student_id = $2", [appeal_id, student["id"]])
    return {"message": "Appeal withdrawn."}


@router.put("/projects/{project_id}/nda")
async def update_project_nda(project_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    _, student, _ = _get_student_context(current_user["id"])
    nda_val = bool(body["ndaDeclared"]) if body.get("ndaDeclared") is not None else None
    scan_val = body.get("securityScanStatus") or None
    query(
        "UPDATE evidence_items SET nda_declared = COALESCE($1, nda_declared), security_scan_status = COALESCE($2, security_scan_status) WHERE id = $3 AND student_id = $4",
        [nda_val, scan_val, project_id, student["id"]],
    )
    return {"message": "Project NDA & security status updated."}


@router.put("/privacy")
async def update_privacy(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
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
async def export_privacy(current_user: dict = Depends(require_roles("student"))):
    user, student, _ = _get_student_context(current_user["id"])
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1", [student["id"]])
    audit_logs = query_all(
        "SELECT * FROM audit_logs WHERE college_id = $1 AND (actor_id = $2 OR target_id = $3) ORDER BY id DESC",
        [student["college_id"], user["id"], str(student["id"])],
    )
    return {
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "dpdpCompliance": "India DPDP Act 2023 Data Principal Export",
        "user": user,
        "student": student,
        "skills": skills,
        "evidence": evidence,
        "auditLogs": audit_logs,
    }
