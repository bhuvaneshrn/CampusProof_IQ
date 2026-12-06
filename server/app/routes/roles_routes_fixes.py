# #####################################################################################
# DO NOT COPY THIS FILE OVER roles_routes.py.  It only holds replacement functions.
# Run from the server folder:   python tools/apply_fixes.py        (backs up, validates, refuses damaged files)
# #####################################################################################
"""Drop-in REPLACEMENTS for functions in roles_routes.py (same route paths, same decorators).
Delete the old function of the same name, paste these in, and update the import at the top:
    from ..auth import require_roles, resolve_college_id, get_tenant_row
Everything else used here (HTTPException, query, query_one, safe_json_parse, log_audit, json) is already imported there.
"""
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException

from ..auth import get_tenant_row, require_roles, resolve_college_id
from ..db import query, query_one, safe_json_parse
from ..services.audit import log_audit

router = APIRouter()


def _audit(action, user, college_id, target_type, target_id, details=None):
    log_audit(action, college_id=college_id, actor_id=user["id"], actor_name=user["name"], actor_role=user["role"],
              target_type=target_type, target_id=str(target_id), details=details or {})


@router.post("/tnp/drives/{drive_id}/approve")
async def approve_drive(drive_id: int, current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    drive = get_tenant_row(current_user, "drives", drive_id)
    if drive.get("status") != "pending_tnp":
        raise HTTPException(status_code=409, detail=f"Drive is '{drive.get('status')}'; only pending_tnp drives can be approved.")
    query("UPDATE drives SET status = 'approved' WHERE id = $1 AND college_id = $2", [drive_id, drive["college_id"]])
    _audit("DRIVE_APPROVED", current_user, drive["college_id"], "drive", drive_id,
           {"company": drive.get("company_name"), "role": drive.get("role_title")})
    return {"message": "Drive requirement approved and visible to eligible students."}


@router.post("/tnp/ai-approvals/{approval_id}/decide")
async def decide_ai_approval(approval_id: int, body: Dict[str, Any],
                             current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    decision = body.get("decision") or "approved"
    reason = (body.get("reason") or "").strip()
    if decision not in ("approved", "rejected", "overridden"):
        raise HTTPException(status_code=400, detail="decision must be approved, rejected or overridden.")
    if decision in ("rejected", "overridden") and not reason:
        raise HTTPException(status_code=400, detail=f"A recorded reason is required to {decision[:-2] if decision == 'rejected' else 'override'}.")
    item = get_tenant_row(current_user, "ai_approvals", approval_id)
    if item.get("status") != "pending":
        raise HTTPException(status_code=409, detail=f"Suggestion already {item.get('status')}.")
    query("UPDATE ai_approvals SET status = $1, officer_reason = $2, decided_by = $3 WHERE id = $4 AND college_id = $5",
          [decision, reason or "Confirmed by T&P Officer", current_user["id"], approval_id, item["college_id"]])
    _audit(f"AI_SUGGESTION_{decision.upper()}", current_user, item["college_id"], "ai_approval", approval_id,
           {"reason": reason, "type": item.get("suggestion_type")})
    return {"message": f"AI suggestion {decision}."}


@router.post("/tnp/appeals/{appeal_id}/decide")
async def decide_appeal(appeal_id: int, body: Dict[str, Any],
                        current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    status = body.get("status") or "accepted"
    reason = (body.get("officerReason") or "").strip()
    if status not in ("accepted", "rejected"):
        raise HTTPException(status_code=400, detail="status must be accepted or rejected.")
    if not reason:
        raise HTTPException(status_code=400, detail="An officer reason is required to decide an appeal.")
    appeal = get_tenant_row(current_user, "appeals", appeal_id)
    if appeal.get("status") != "open":
        raise HTTPException(status_code=409, detail=f"Appeal is already {appeal.get('status')}.")
    query("UPDATE appeals SET status = $1, officer_reason = $2, reviewed_by = $3, updated_at = CURRENT_TIMESTAMP "
          "WHERE id = $4 AND college_id = $5", [status, reason, current_user["id"], appeal_id, appeal["college_id"]])
    _audit(f"APPEAL_{status.upper()}", current_user, appeal["college_id"], "appeal", appeal_id, {"officerReason": reason})
    return {"message": f"Appeal {status}."}


@router.post("/tnp/recruiters/{recruiter_id}/status")
async def update_recruiter_status(recruiter_id: int, body: Dict[str, Any],
                                  current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    status = body.get("status") or "active"
    if status not in ("active", "disabled"):
        raise HTTPException(status_code=400, detail="status must be active or disabled.")
    college_id = resolve_college_id(current_user)
    target = query_one("SELECT id, role, college_id FROM users WHERE id = $1", [recruiter_id])
    if not target or target.get("role") != "recruiter" or target.get("college_id") != college_id:
        raise HTTPException(status_code=404, detail="Recruiter not found.")
    query("UPDATE users SET status = $1 WHERE id = $2", [status, recruiter_id])
    _audit("RECRUITER_STATUS_CHANGED", current_user, college_id, "user", recruiter_id, {"status": status})
    return {"message": f"Recruiter status updated to {status}."}


@router.post("/mentor/requests/{req_id}/evaluate")
async def evaluate_mentor_request(req_id: int, body: Dict[str, Any],
                                  current_user: dict = Depends(require_roles("mentor", "tnp_officer", "college_admin"))):
    req = get_tenant_row(current_user, "mentor_requests", req_id)
    status = body.get("status")            # NOT defaulted: scheduling a viva must not mark the request completed
    if status is not None and status not in ("pending", "scheduled", "completed", "rejected"):
        raise HTTPException(status_code=400, detail="Invalid status.")
    score = None
    if body.get("score") is not None:
        try:
            score = int(body["score"])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="score must be a whole number.")
        if not 0 <= score <= 100:
            raise HTTPException(status_code=400, detail="score must be between 0 and 100.")
    notes = body.get("rubricNotes") if body.get("rubricNotes") else None     # blank must not wipe existing notes
    sched = body.get("scheduledAt") or None
    query("UPDATE mentor_requests SET status = COALESCE($1, status), score = COALESCE($2, score), "
          "rubric_notes = COALESCE($3, rubric_notes), scheduled_at = COALESCE($4, scheduled_at) WHERE id = $5 AND college_id = $6",
          [status, score, notes, sched, req_id, req["college_id"]])
    _audit("MENTOR_EVALUATION_SUBMITTED", current_user, req["college_id"], "mentor_request", req_id,
           {"status": status, "score": score, "rubricNotes": notes})
    return {"message": "Evaluation saved."}


STAGES = ("Registered", "Shortlisted", "Interviewing", "Offered", "Joined", "Rejected", "Withdrawn")


@router.post("/recruiter/interviews/{app_id}/feedback")
async def record_interview_feedback(app_id: int, body: Dict[str, Any],
                                    current_user: dict = Depends(require_roles("recruiter", "tnp_officer"))):
    app = get_tenant_row(current_user, "drive_applications", app_id)
    if current_user["role"] == "recruiter":
        drive = query_one("SELECT recruiter_id FROM drives WHERE id = $1", [app["drive_id"]])
        if not drive or drive.get("recruiter_id") != current_user["id"]:
            raise HTTPException(status_code=404, detail="Not found.")
    stage = body.get("stage") or None
    if stage is not None and stage not in STAGES:          # if your UI sends other stage names, add them here
        raise HTTPException(status_code=400, detail=f"stage must be one of: {', '.join(STAGES)}.")
    offer_status = body.get("offerStatus") or None
    if offer_status is not None and len(str(offer_status)) > 30:
        raise HTTPException(status_code=400, detail="Invalid offerStatus.")
    pkg = None
    if body.get("offerPackageLpa"):
        try:
            pkg = float(body["offerPackageLpa"])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="offerPackageLpa must be a number.")
        if not 0 <= pkg <= 500:
            raise HTTPException(status_code=400, detail="offerPackageLpa out of range.")
    query("""UPDATE drive_applications SET stage = COALESCE($1, stage), interview_feedback = COALESCE($2, interview_feedback),
             offer_package_lpa = COALESCE($3, offer_package_lpa), offer_status = COALESCE($4, offer_status)
             WHERE id = $5 AND college_id = $6""",
          [stage, body.get("feedback") or None, pkg, offer_status, app_id, app["college_id"]])
    _audit("INTERVIEW_OUTCOME_RECORDED", current_user, app["college_id"], "drive_application", app_id,
           {"stage": stage, "offerStatus": offer_status, "offerPackageLpa": pkg})
    return {"message": "Interview feedback / offer outcome recorded."}


@router.post("/recruiter/shortlist", status_code=201)
async def add_shortlist(body: Dict[str, Any], current_user: dict = Depends(require_roles("recruiter"))):
    college_id = resolve_college_id(current_user)
    if body.get("studentId") is None:
        raise HTTPException(status_code=400, detail="studentId is required.")
    student = get_tenant_row(current_user, "student_profiles", body["studentId"])      # same college or 404
    consent = safe_json_parse(student.get("consent_json"), {}) or {}
    if consent.get("recruiterVisible") is not True:
        raise HTTPException(status_code=403, detail="This student has not consented to recruiter visibility.")
    drive_id = None
    if body.get("driveId"):
        drive = get_tenant_row(current_user, "drives", body["driveId"])
        if drive.get("recruiter_id") != current_user["id"]:
            raise HTTPException(status_code=404, detail="Not found.")
        drive_id = drive["id"]
    dup = query_one("SELECT * FROM recruiter_shortlists WHERE recruiter_id = $1 AND student_id = $2 AND COALESCE(drive_id, 0) = COALESCE($3, 0)",
                    [current_user["id"], student["id"], drive_id])
    if dup:
        return dup
    import json as _json
    row = query_one("INSERT INTO recruiter_shortlists (recruiter_id, student_id, college_id, drive_id, match_reasons_json, status, notes) "
                    "VALUES ($1,$2,$3,$4,$5,'shortlisted',$6) RETURNING *",
                    [current_user["id"], student["id"], college_id, drive_id, _json.dumps(body.get("matchReasons") or []), body.get("notes") or ""])
    _audit("RECRUITER_SHORTLISTED", current_user, college_id, "student", student["id"], {"driveId": drive_id})
    return row