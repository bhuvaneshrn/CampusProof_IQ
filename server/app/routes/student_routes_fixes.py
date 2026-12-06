# #####################################################################################
# DO NOT COPY THIS FILE OVER student_routes.py.  It only holds replacement functions.
# Run from the server folder:   python tools/apply_fixes.py        (backs up, validates, refuses damaged files)
# #####################################################################################
"""Drop-in REPLACEMENTS for functions in student_routes.py (same route paths).
Already imported there: HTTPException, query, query_all, query_one, safe_json_parse, log_audit, datetime, timezone, _get_student_context.
"""
import json
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException

from ..auth import require_roles
from ..db import query, query_all, query_one, safe_json_parse
from ..services.audit import log_audit

router = APIRouter()


@router.get("/privacy/export")
async def export_privacy(current_user: dict = Depends(require_roles("student"))):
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


# In get_mock_drives(): build each item, then drop the raw answer-key column and strip `ans` from questions:
def public_mock_drive(d: dict, extra: dict) -> dict:
    item = {**d, **extra}
    item.pop("aptitude_questions_json", None)                      # raw JSON column contains the answer key
    item["aptitudeQuestions"] = [{k: v for k, v in q.items() if k != "ans"}
                                 for q in (safe_json_parse(d.get("aptitude_questions_json"), []) or [])]
    return item
# usage inside get_mock_drives list-comprehension:  public_mock_drive(d, {"roundsCount": ..., "isRegistered": ..., "machineQuestions": ..., "interviewQuestions": ...})


@router.put("/projects/{project_id}/nda")
async def update_project_nda(project_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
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


@router.post("/skills/{skill_id}/reverify")
async def reverify_skill(skill_id: int, current_user: dict = Depends(require_roles("student"))):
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
    query("INSERT INTO mentor_requests (student_id, college_id, request_type, title, status) VALUES ($1,$2,'attestation',$3,'pending')",
          [student["id"], student["college_id"], f"Skill Re-Verification Request #{skill_id}"])
    log_audit("SKILL_REVERIFICATION_REQUESTED", college_id=student["college_id"], actor_id=current_user["id"],
              actor_name=current_user["name"], actor_role="student", target_type="skill", target_id=str(skill_id))
    return {"message": "Re-verification request queued for Mentor/T&P review."}


@router.delete("/appeals/{appeal_id}")
async def delete_appeal(appeal_id: int, current_user: dict = Depends(require_roles("student"))):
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


@router.get("/mock-drives")
async def get_mock_drives(current_user: dict = Depends(require_roles("student"))):
    student = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [current_user["id"]])
    drives = query_all("SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC", [student["college_id"]])
    regs = query_all("SELECT * FROM mock_registrations WHERE college_id = $1", [student["college_id"]])
    attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    return {
        "mockDrives": [
            public_mock_drive(d, {
                "roundsCount": d.get("rounds_count") or 3,
                "roundsConfig": safe_json_parse(d.get("rounds_config_json"), ["Aptitude", "Machine Test", "Interview"]),
                "scheduledDate": d.get("scheduled_date") or "2026-12-20",
                "isRegistered": any(r["mock_drive_id"] == d["id"] and r["student_id"] == student["id"] for r in regs),
                "registeredCount": sum(1 for r in regs if r["mock_drive_id"] == d["id"]),
                "machineQuestions": safe_json_parse(d.get("machine_questions_json"), []),
                "interviewQuestions": safe_json_parse(d.get("interview_questions_json"), []),
            })
            for d in drives
        ],
        "attempts": [
            {**a, "weakTopics": safe_json_parse(a.get("weak_topics_json"), []), "reasonCodes": safe_json_parse(a.get("reason_codes_json"), [])}
            for a in attempts
        ],
    }


@router.post("/mock-drives/{mock_drive_id}/submit", status_code=201)
async def submit_mock_drive(mock_drive_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    student = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [current_user["id"]])
    # FIX: a student could previously submit to ANOTHER college's mock drive (lookup was by id only)
    mock_drive = query_one("SELECT * FROM mock_drives WHERE id = $1 AND college_id = $2", [mock_drive_id, student["college_id"]])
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
    machine_score = 16 if machine_len > 40 else (11 if machine_len > 10 else 6)      # KNOWN WEAKNESS (unchanged): length-based
    if machine_score < 14:
        if "Coding / SQL Optimization" not in weak_topics:
            weak_topics.append("Coding / SQL Optimization")
        reason_codes.append("MT-01: Solution lacked edge-case handling or full query logic")

    valid_inter = sum(1 for a in interview_answers if len(str(a or "").strip()) > 20) if isinstance(interview_answers, list) else 0
    interview_score = min(20, 8 + valid_inter * 4)                                      # KNOWN WEAKNESS (unchanged): length-based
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
            mock_drive["id"], student["id"], student["college_id"], mock_drive["target_role"], apt_score, machine_score, interview_score,
            json.dumps(weak_topics), json.dumps(reason_codes),
            json.dumps({"aptitudeAnswers": apt_answers, "machineCode": machine_code, "interviewAnswers": interview_answers}),
            f"Mock Drive completed: Aptitude {apt_score}/30, Machine {machine_score}/20, Interview {interview_score}/20.",
        ],
    )
    return {"attempt": attempt_row, "weakTopics": weak_topics, "reasonCodes": reason_codes}