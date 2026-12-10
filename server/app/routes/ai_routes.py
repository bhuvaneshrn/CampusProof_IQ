import io
import os
import re
from functools import partial
from typing import Optional
from uuid import UUID, uuid4

from anyio import from_thread
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.responses import JSONResponse, Response
from kombu.exceptions import OperationalError
from pydantic import BaseModel
from redis import RedisError
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate

from ..auth import get_current_user, require_roles
from ..db import query, query_all, query_one, safe_json_parse
from ..redis_store import redis_client
from ..security import RESUME_TYPES, read_validated_upload
from ..services.ai import (
    build_candidate_resume_pdf,
    chat_with_groq_consultant,
    extract_text_from_resume_bytes,
    generate_clean_student_document_with_groq,
    generate_resume_with_groq,
    generate_student_overview_with_groq,
    pdf_safe_text,
    score_resume_with_ats,
    synthesize_with_deepgram,
    transcribe_with_deepgram,
)
from ..services.audit import log_audit
from ..services.github import analyze_github_profile, analyze_github_repository, record_github_verification
from ..worker import JOB_TTL_SECONDS, analyze_repository, queue

router = APIRouter()


class GitHubAnalyzeBody(BaseModel):
    repoUrl: str
    studentUsername: Optional[str] = ""


class GitHubProfileBody(BaseModel):
    profileUrl: str


class ChatBody(BaseModel):
    message: str


@router.post("/github/analyze")
def github_analyze(
    body: GitHubAnalyzeBody,
    current_user: dict = Depends(get_current_user),
    prefer: str = Header(""),
):
    if not body.repoUrl:
        raise HTTPException(status_code=400, detail="GitHub repository URL or owner/repo is required.")
    if prefer.lower() == "respond-async" and os.getenv("CELERY_BROKER_URL"):
        client = redis_client()
        if client is None:
            raise HTTPException(status_code=503, detail="Analysis queue is temporarily unavailable.")
        job_id = str(uuid4())
        try:
            client.set(f"campusproof:jobs:{job_id}", current_user["id"], ex=JOB_TTL_SECONDS)
            analyze_repository.apply_async(
                args=[body.repoUrl, body.studentUsername or "", current_user["id"]],
                task_id=job_id,
                expires=JOB_TTL_SECONDS,
            )
        except (RedisError, OperationalError):
            raise HTTPException(status_code=503, detail="Analysis queue is temporarily unavailable.")
        return JSONResponse({"jobId": job_id}, status_code=202, headers={"Cache-Control": "no-store"})
    try:
        analysis = from_thread.run(partial(analyze_github_repository, body.repoUrl, body.studentUsername or ""))
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))

    record_github_verification(analysis, current_user)
    return analysis


@router.post("/github/profile")
def github_profile_verify(
    body: GitHubProfileBody,
    current_user: dict = Depends(
        require_roles(
            "college_admin",
            "tnp_officer",
            "dept_coordinator",
            "mentor",
            "recruiter",
            "university_admin",
            "main_admin",
        )
    ),
):
    """Verify any GitHub profile (all roles except student) and return profile info, repos, and languages."""
    if not body.profileUrl.strip():
        raise HTTPException(status_code=400, detail="GitHub profile URL or username is required.")
    try:
        profile = from_thread.run(partial(analyze_github_profile, body.profileUrl.strip()))
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    if profile.get("analysisFailed") and not profile.get("live"):
        raise HTTPException(status_code=502, detail=profile.get("error") or "Could not fetch GitHub profile.")
    return profile


@router.get("/github/jobs/{job_id}")
def github_job(job_id: UUID, current_user: dict = Depends(get_current_user)):
    client = redis_client()
    if client is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    try:
        key = f"campusproof:jobs:{job_id}"
        if client.get(key) != str(current_user["id"]):
            raise HTTPException(status_code=404, detail="Job not found or expired.")
        task = queue.AsyncResult(str(job_id))
        if not task.ready():
            return JSONResponse({"status": "pending"}, headers={"Cache-Control": "no-store"})
        if not task.successful():
            raise HTTPException(status_code=502, detail="GitHub analysis could not be completed.")
        result = task.result
        if "error" in result:
            raise HTTPException(status_code=result["status"], detail=result["error"])
        return JSONResponse(
            {"status": "complete", "analysis": result["analysis"]},
            headers={"Cache-Control": "no-store"},
        )
    except RedisError:
        raise HTTPException(status_code=503, detail="Analysis queue is temporarily unavailable.")


def _build_student_overview_payload(student_id: int, current_user: dict) -> dict:
    student = query_one("SELECT * FROM student_profiles WHERE id = $1", [student_id])
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")

    if (
        current_user["role"] in ("college_admin", "tnp_officer", "dept_coordinator", "mentor", "recruiter")
        and current_user.get("collegeId")
        and int(student["college_id"]) != int(current_user["collegeId"])
    ):
        raise HTTPException(status_code=403, detail="Cross-tenant access denied: student belongs to another college.")
    if current_user["role"] == "recruiter":
        consent = safe_json_parse(student.get("consent_json"), {"recruiterVisible": True}) or {}
        if consent.get("recruiterVisible") is False:
            raise HTTPException(status_code=403, detail="Student has not consented to recruiter visibility.")
    elif current_user["role"] in ("mentor", "dept_coordinator"):
        from ..services.access import require_student_access
        require_student_access(current_user, student)   # allocated students / own department only
    recruiter = current_user["role"] == "recruiter"

    user = query_one("SELECT id, name, email, department, status, created_at FROM users WHERE id = $1", [student["user_id"]])
    college = query_one("SELECT id, name, code, city FROM colleges WHERE id = $1", [student["college_id"]])
    skills = query_all("SELECT * FROM skills WHERE student_id = $1 ORDER BY confidence DESC", [student_id])
    evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1 ORDER BY id DESC", [student_id])
    mock_attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [student_id])
    drive_apps = query_all(
        """SELECT da.*, d.company_name, d.role_title, d.drive_date, d.package_lpa
           FROM drive_applications da
           JOIN drives d ON d.id = da.drive_id
           WHERE da.student_id = $1 ORDER BY da.id DESC""",
        [student_id],
    )
    appeals = query_all("SELECT * FROM appeals WHERE student_id = $1 ORDER BY id DESC", [student_id])
    # Only events about this student (target_id alone also matches other record types with the same id).
    # Recruiters get neither appeals nor the internal audit trail.
    audit_logs = [] if recruiter else query_all(
        "SELECT * FROM audit_logs WHERE college_id = $1 AND ((target_type = 'student' AND target_id = $2) OR student_id = $3) ORDER BY id DESC LIMIT 15",
        [student["college_id"], str(student_id), student_id],
    )
    if recruiter:
        appeals = []
        # recruiters see verified, non-NDA evidence without internal review notes
    shown_evidence = evidence if not recruiter else [
        {k: v for k, v in e.items() if k not in ("verifier_note", "ai_suggestion", "security_scan_status")}
        for e in evidence if e.get("status") == "Verified" and not e.get("nda_declared")]

    from ..services.consistency import (
        compute_canonical_readiness,
        compute_learning_gaps,
        effective_github_status,
        get_effective_mock_result,
    )
    from .files_routes import file_available
    from .student_routes import ROLE_REQUIREMENTS

    canonical_readiness = compute_canonical_readiness(student, skills, evidence, mock_attempts, persist=True)
    gh_status = effective_github_status(student, evidence)
    gap_info = compute_learning_gaps(student, skills, ROLE_REQUIREMENTS)
    mock_elig = get_effective_mock_result(student_id, mock_attempts)

    ai_overview = from_thread.run(partial(generate_student_overview_with_groq, student=student, user=user, skills=skills, evidence=evidence, mock_attempts=mock_attempts, drive_apps=drive_apps))
    if isinstance(ai_overview, dict):
        ai_overview["overallReadinessPct"] = canonical_readiness
        ai_overview["githubLinked"] = gh_status["connected"]
        ai_overview["openGapsCount"] = gap_info["openGapsCount"]

    github_analysis = None
    proj_url = gh_status["projectUrl"] or student.get("github_project_url")
    if proj_url:
        try:
            github_analysis = from_thread.run(partial(analyze_github_repository, proj_url, student.get("github_username") or user["name"]))
        except Exception:
            github_analysis = None

    gh_profile_ev = next((e for e in evidence if e.get("type") == "github_profile"), None)
    github_profile = safe_json_parse((gh_profile_ev or {}).get("github_analysis_json"), None)
    if (not github_profile or not github_profile.get("languages")) and student.get("github_username"):
        try:
            live_profile = from_thread.run(partial(analyze_github_profile, student["github_username"]))
            if live_profile and not live_profile.get("analysisFailed"):
                github_profile = live_profile
        except Exception:
            pass

    clean_document = from_thread.run(
        partial(
            generate_clean_student_document_with_groq,
            student={**student, "readiness_score": canonical_readiness},
            user=user,
            college=college,
            skills=skills,
            github_profile=github_profile,
            github_analysis=github_analysis,
            mock_attempts=mock_attempts,
            drive_apps=drive_apps,
        )
    )

    is_recruiter = current_user["role"] == "recruiter"
    visible_evidence = [
        e for e in evidence
        if not (is_recruiter and e.get("nda_declared"))
    ]
    if is_recruiter:
        appeals = []
        audit_logs = []
        if isinstance(ai_overview, dict):
            ai_overview = {
                **ai_overview,
                "riskFactors": [],
                "recommendedIntervention": "",
            }
        student_safe = {
            k: v for k, v in student.items()
            if k not in ("parent_phone", "parent_email", "address")
        }
    else:
        student_safe = student

    skills_by_category = {
        "verified": [s for s in skills if s.get("state") == "Verified"],
        "evidenceLinked": [s for s in skills if s.get("state") == "Evidence-linked"],
        "aiInferred": [s for s in skills if s.get("state") == "Observed"],
        "selfDeclared": [s for s in skills if s.get("state") == "Claimed"],
    }

    return {
        "student": {
            **student_safe,
            "resumeAvailable": file_available(student.get("resume_file_url")) if str(student.get("resume_file_url") or "").startswith(("/api/files/", "/uploads/")) else bool(student.get("resume_file_url")),
            "readiness_score": canonical_readiness,
            "github_connected": gh_status["connected"],
            "github_project_url": proj_url,
            "targetRoles": safe_json_parse(student.get("target_roles_json"), []),
            "generatedResume": safe_json_parse(student.get("generated_resume_json"), None),
            "consent": safe_json_parse(student.get("consent_json"), {}),
        },
        "user": user,
        "college": college,
        "skills": skills,
        "skillsByCategory": skills_by_category,
        "recruiterRestricted": is_recruiter,
        "learningGaps": gap_info if not is_recruiter else {"openGapsCount": gap_info.get("openGapsCount", 0)},
        "githubStatus": gh_status,
        "mockEligibility": mock_elig,
        "evidence": [
            {
                **({k: v for k, v in e.items() if k not in ("verifier_note", "ai_suggestion")} if is_recruiter else e),
                "fileAvailable": file_available(e.get("file_url")),
                "linkedSkills": safe_json_parse(e.get("linked_skills_json"), []),
                "githubAnalysis": safe_json_parse(e.get("github_analysis_json"), None),
            }
            for e in visible_evidence
        ],
        "mockAttempts": [
            {
                **m,
                "weakTopics": safe_json_parse(m.get("weak_topics_json"), []),
                "reasonCodes": [] if is_recruiter else safe_json_parse(m.get("reason_codes_json"), []),
            }
            for m in mock_attempts
        ],
        "driveApplications": [{**a, "ruleResults": safe_json_parse(a.get("rule_results_json"), [])} for a in drive_apps],
        "appeals": appeals,
        "auditLogs": audit_logs,
        "aiOverview": ai_overview,
        "githubAnalysis": github_analysis,
        "githubProfile": github_profile,
        "cleanDocument": clean_document,
    }


@router.get("/student-overview/{student_id}")
def student_overview(
    student_id: int,
    current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "dept_coordinator", "mentor", "recruiter", "main_admin")),
):
    return _build_student_overview_payload(student_id, current_user)


@router.get("/student-overview/{student_id}/document.pdf")
def download_student_overview_document_pdf(
    student_id: int,
    current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "dept_coordinator", "mentor", "recruiter", "main_admin")),
):
    payload = _build_student_overview_payload(student_id, current_user)
    user = payload["user"] or {}
    student = payload["student"] or {}
    college = payload["college"] or {}
    gh = payload.get("githubProfile") or {}
    doc_ai = payload.get("cleanDocument") or {}
    skills = payload.get("skills") or []

    buf = io.BytesIO()
    pdf = SimpleDocTemplate(buf, pagesize=A4, leftMargin=45, rightMargin=45, topMargin=42, bottomMargin=42)
    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("DocTitle", parent=styles["Heading1"], fontSize=17, textColor=colors.HexColor("#17151B"), spaceAfter=4)
    sub_st = ParagraphStyle("DocSub", parent=styles["Normal"], fontSize=9.5, textColor=colors.HexColor("#6A6158"), spaceAfter=6)
    head_st = ParagraphStyle("DocHead", parent=styles["Heading2"], fontSize=11.5, textColor=colors.HexColor("#BF3B0B"), spaceBefore=10, spaceAfter=4)
    body_st = ParagraphStyle("DocBody", parent=styles["Normal"], fontSize=10, textColor=colors.HexColor("#17151B"), leading=14, spaceAfter=4)

    story = [
        Paragraph(pdf_safe_text(doc_ai.get("documentTitle") or f"{user.get('name', 'Student')} - Candidate Profile Dossier"), title_st),
        Paragraph(
            pdf_safe_text(
                f"{user.get('email', '')} | {college.get('name', 'CampusProof IQ')} | "
                f"Branch: {student.get('branch')} | Batch: {student.get('batch_year')} | "
                f"CGPA: {student.get('cgpa')} | Readiness: {student.get('readiness_score')}%"
            ),
            sub_st,
        ),
        Paragraph("EXECUTIVE SUMMARY (GROQ AI)", head_st),
        Paragraph(pdf_safe_text(doc_ai.get("executiveSummary") or ""), body_st),
    ]

    story.append(Paragraph("GITHUB PROFILE & ACTIVITY", head_st))
    if gh.get("username"):
        story.append(
            Paragraph(
                f"<b>@{pdf_safe_text(gh.get('username'))}</b> ({pdf_safe_text(gh.get('profileUrl'))}) - "
                f"Repos: {gh.get('publicRepos', 0)} | Stars: {gh.get('totalStars', 0)} | Followers: {gh.get('followers', 0)}",
                body_st,
            )
        )
        if gh.get("bio"):
            story.append(Paragraph(f"Bio: {pdf_safe_text(gh.get('bio'))}", sub_st))
    if doc_ai.get("githubProfileSummary"):
        story.append(Paragraph(pdf_safe_text(doc_ai["githubProfileSummary"]), body_st))

    story.append(Paragraph("ALL PROGRAMMING LANGUAGES USED", head_st))
    langs = gh.get("languages") or []
    if langs:
        lang_text = "  *  ".join(f"{pdf_safe_text(l['name'])} ({l['percentage']}%)" for l in langs)
    else:
        lang_text = "  *  ".join(pdf_safe_text(x) for x in (doc_ai.get("allLanguages") or []) if pdf_safe_text(x)) or "No GitHub languages detected yet."
    story.append(Paragraph(lang_text, body_st))
    if doc_ai.get("languageProficiencyNarrative"):
        story.append(Paragraph(pdf_safe_text(doc_ai["languageProficiencyNarrative"]), sub_st))

    if doc_ai.get("projectHighlights"):
        story.append(Paragraph("TOP GITHUB REPOSITORIES & HIGHLIGHTS", head_st))
        for h in doc_ai["projectHighlights"]:
            h_txt = pdf_safe_text(h)
            if h_txt:
                story.append(Paragraph(f"- {h_txt}", body_st))

    story.append(Paragraph("SKILLS & VERIFICATION STATUS", head_st))
    skill_line = "  *  ".join(f"{pdf_safe_text(s['name'])} ({pdf_safe_text(s['state'])}, {s['confidence']}%)" for s in skills[:18]) or "None recorded"
    story.append(Paragraph(skill_line, body_st))

    if doc_ai.get("placementRecommendation"):
        story.append(Paragraph("PLACEMENT RECOMMENDATION", head_st))
        story.append(Paragraph(pdf_safe_text(doc_ai["placementRecommendation"]), body_st))

    pdf.build(story)
    safe_name = re.sub(r"[^A-Za-z0-9_-]+", "_", user.get("name") or "Student")
    return Response(
        content=buf.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}_Overview_Dossier.pdf"'},
    )


@router.get("/chat/history")
def chat_history(mode: str = Query("chatbot"), current_user: dict = Depends(get_current_user)):
    session_type = "consultant" if mode == "consultant" else "chatbot"
    messages = query_all(
        "SELECT id, role, content, created_at FROM chat_messages WHERE user_id = $1 AND session_type = $2 ORDER BY id ASC LIMIT 50",
        [current_user["id"], session_type],
    )
    return {"messages": messages}


@router.post("/chat")
def chat_post(body: ChatBody, current_user: dict = Depends(get_current_user)):
    msg = (body.message or "").strip()
    if not msg:
        raise HTTPException(status_code=400, detail="Message is required.")

    student = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [current_user["id"]])
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]]) if student else []
    mock_attempts = (
        query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC LIMIT 3", [student["id"]])
        if student
        else []
    )
    history = query_all(
        "SELECT role, content FROM chat_messages WHERE user_id = $1 AND session_type = $2 ORDER BY id DESC LIMIT 8",
        [current_user["id"], "chatbot"],
    )

    query(
        "INSERT INTO chat_messages (user_id, session_type, role, content) VALUES ($1,$2,$3,$4)",
        [current_user["id"], "chatbot", "user", msg],
    )

    result = from_thread.run(partial(chat_with_groq_consultant, user=current_user, student=student, skills=skills, mock_attempts=mock_attempts, message=msg, history=list(reversed(history)), mode="chatbot"))

    query(
        "INSERT INTO chat_messages (user_id, session_type, role, content) VALUES ($1,$2,$3,$4)",
        [current_user["id"], "chatbot", "assistant", result["reply"]],
    )
    return result


@router.post("/consultant/voice")
def consultant_voice(
    transcript: str = Form(""),
    greeting: str = Form("false"),
    audio: Optional[UploadFile] = File(None),
    current_user: dict = Depends(get_current_user),
):
    is_greeting = greeting.lower() == "true"
    final_transcript = transcript.strip()
    stt_provider = "call-greeting" if is_greeting else "deepgram-voice"

    student = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [current_user["id"]])
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]]) if student else []
    mock_attempts = (
        query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC LIMIT 3", [student["id"]])
        if student
        else []
    )

    if is_greeting:
        first_name = (current_user.get("name") or "there").split(" ")[0]
        verified_cnt = sum(1 for s in skills if s.get("state") == "Verified")
        expired = [s["name"] for s in skills if s.get("state") in ("Expired", "Claimed")]
        focus_hint = f" like refreshing {expired[0]}" if expired else ""
        greeting_text = (
            f"Hey {first_name}, this is Ed, your CampusProof IQ mentor! "
            f"I can see your {verified_cnt} verified skills right here. "
            f"Ask me anything about your study plan, mock drives, or placements{focus_hint} — I'm listening."
        )
        audio_data_url = from_thread.run(partial(synthesize_with_deepgram, greeting_text))
        return {
            "transcript": "",
            "sttProvider": "call-greeting",
            "chatProvider": "ed-voice-call",
            "reply": greeting_text,
            "audioDataUrl": audio_data_url,
        }

    if audio and audio.filename:
        raw_bytes = from_thread.run(audio.read)
        if raw_bytes:
            dg_res = from_thread.run(partial(transcribe_with_deepgram, raw_bytes, audio.content_type or "audio/webm"))
            if dg_res.get("transcript"):
                final_transcript = dg_res["transcript"].strip()
                stt_provider = dg_res["provider"]
            elif not final_transcript:
                no_speech = "Sorry, I didn't catch that clearly. Could you say that again?"
                return {
                    "transcript": "",
                    "sttProvider": dg_res.get("provider"),
                    "chatProvider": "ed-voice-call",
                    "reply": no_speech,
                    "audioDataUrl": from_thread.run(partial(synthesize_with_deepgram, no_speech)),
                }

    if not final_transcript:
        raise HTTPException(status_code=400, detail="No speech detected in call audio.")

    history = query_all(
        "SELECT role, content FROM chat_messages WHERE user_id = $1 AND session_type = $2 ORDER BY id DESC LIMIT 8",
        [current_user["id"], "consultant"],
    )

    query(
        "INSERT INTO chat_messages (user_id, session_type, role, content) VALUES ($1,$2,$3,$4)",
        [current_user["id"], "consultant", "user", final_transcript],
    )

    groq_res = from_thread.run(partial(chat_with_groq_consultant, user=current_user, student=student, skills=skills, mock_attempts=mock_attempts, message=final_transcript, history=list(reversed(history)), mode="consultant"))

    query(
        "INSERT INTO chat_messages (user_id, session_type, role, content) VALUES ($1,$2,$3,$4)",
        [current_user["id"], "consultant", "assistant", groq_res["reply"]],
    )

    audio_data_url = from_thread.run(partial(synthesize_with_deepgram, groq_res["reply"]))
    return {
        "transcript": final_transcript,
        "sttProvider": stt_provider,
        "chatProvider": groq_res["provider"],
        "reply": groq_res["reply"],
        "audioDataUrl": audio_data_url,
    }


@router.post("/resume/ats-score")
def score_any_resume_ats(
    resumeText: str = Form(""),
    targetRole: str = Form(""),
    resume: Optional[UploadFile] = File(None),
    current_user: dict = Depends(get_current_user),
):
    """Score any uploaded or pasted resume with ATS without tying it to the user's profile."""
    text = (resumeText or "").strip()
    if resume and resume.filename:
        raw_bytes, _ = from_thread.run(read_validated_upload, resume, RESUME_TYPES)
        extracted = extract_text_from_resume_bytes(raw_bytes, resume.filename, resume.content_type or "")
        if extracted:
            text = extracted

    try:
        result = from_thread.run(
            partial(score_resume_with_ats, resume_text=text, target_role=targetRole.strip() or None)
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))

    return {**result, "extractedText": text}
