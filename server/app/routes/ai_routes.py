import os
from functools import partial
from typing import Optional
from uuid import UUID, uuid4

from anyio import from_thread
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.responses import JSONResponse
from kombu.exceptions import OperationalError
from pydantic import BaseModel
from redis import RedisError

from ..auth import get_current_user, require_roles
from ..db import query, query_all, query_one, safe_json_parse
from ..redis_store import redis_client
from ..services.ai import (
    chat_with_groq_consultant,
    generate_student_overview_with_groq,
    synthesize_with_deepgram,
    transcribe_with_deepgram,
)
from ..services.audit import log_audit
from ..services.github import analyze_github_repository, record_github_verification
from ..worker import JOB_TTL_SECONDS, analyze_repository, queue

router = APIRouter()


class GitHubAnalyzeBody(BaseModel):
    repoUrl: str
    studentUsername: Optional[str] = ""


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


@router.get("/student-overview/{student_id}")
def student_overview(
    student_id: int,
    current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "dept_coordinator", "mentor", "main_admin")),
):
    student = query_one("SELECT * FROM student_profiles WHERE id = $1", [student_id])
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")

    if (
        current_user["role"] in ("college_admin", "tnp_officer", "dept_coordinator", "mentor")
        and current_user.get("collegeId")
        and int(student["college_id"]) != int(current_user["collegeId"])
    ):
        raise HTTPException(status_code=403, detail="Cross-tenant access denied: student belongs to another college.")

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
    audit_logs = query_all(
        "SELECT * FROM audit_logs WHERE college_id = $1 AND target_id = $2 ORDER BY id DESC LIMIT 15",
        [student["college_id"], str(student_id)],
    )

    ai_overview = from_thread.run(partial(generate_student_overview_with_groq, student=student, user=user, skills=skills, evidence=evidence, mock_attempts=mock_attempts, drive_apps=drive_apps))

    github_analysis = None
    if student.get("github_project_url"):
        try:
            github_analysis = from_thread.run(partial(analyze_github_repository, student["github_project_url"], student.get("github_username") or user["name"]))
        except Exception:
            github_analysis = None

    return {
        "student": {
            **student,
            "targetRoles": safe_json_parse(student.get("target_roles_json"), []),
            "generatedResume": safe_json_parse(student.get("generated_resume_json"), None),
            "consent": safe_json_parse(student.get("consent_json"), {}),
        },
        "user": user,
        "college": college,
        "skills": skills,
        "evidence": [
            {
                **e,
                "linkedSkills": safe_json_parse(e.get("linked_skills_json"), []),
                "githubAnalysis": safe_json_parse(e.get("github_analysis_json"), None),
            }
            for e in evidence
        ],
        "mockAttempts": [
            {
                **m,
                "weakTopics": safe_json_parse(m.get("weak_topics_json"), []),
                "reasonCodes": safe_json_parse(m.get("reason_codes_json"), []),
            }
            for m in mock_attempts
        ],
        "driveApplications": [{**a, "ruleResults": safe_json_parse(a.get("rule_results_json"), [])} for a in drive_apps],
        "appeals": appeals,
        "auditLogs": audit_logs,
        "aiOverview": ai_overview,
        "githubAnalysis": github_analysis,
    }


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
