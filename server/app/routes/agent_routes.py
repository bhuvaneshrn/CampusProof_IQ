"""Agent action log and human review of candidacy-affecting agent decisions (ED-17)."""
import json
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException

from ..auth import require_roles, resolve_college_id
from ..db import query, query_all, query_one, transactional
from ..services import agents
from ..services.audit import log_audit

router = APIRouter()
VIEW_ROLES = ("tnp_officer", "college_admin", "main_admin")
DECIDE_ROLES = ("tnp_officer", "college_admin")


def _view(r: Dict[str, Any]) -> Dict[str, Any]:
    return {"id": r["id"], "agent": r["agent"], "action": r["action"], "summary": r["summary"], "subjectType": r.get("subject_type"), "subjectId": r.get("subject_id"),
            "studentId": r.get("student_id"), "inputs": json.loads(r.get("inputs_json") or "{}"), "outputs": json.loads(r.get("outputs_json") or "{}"),
            "confidence": r.get("confidence"), "impact": r["impact"], "status": r["status"], "decidedBy": r.get("decided_by_name"),
            "decidedAt": r.get("decided_at"), "decisionNote": r.get("decision_note"), "createdAt": r["created_at"]}


@router.get("/tnp/agent-actions")
def list_actions(agent: Optional[str] = None, status: Optional[str] = None, impact: Optional[str] = None, limit: int = 100,
                 current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    sql, params = "SELECT * FROM agent_actions WHERE college_id = $1", [cid]
    for col, val, allowed in (("agent", agent, agents.AGENTS), ("status", status, agents.STATUSES), ("impact", impact, agents.IMPACTS)):
        if val:
            if val not in allowed:
                raise HTTPException(status_code=400, detail=f"{col} must be one of: {', '.join(allowed)}.")
            params.append(val)
            sql += f" AND {col} = ${len(params)}"
    rows = query_all(sql + f" ORDER BY id DESC LIMIT {max(1, min(int(limit), 500))}", params)
    allrows = query_all("SELECT agent, status FROM agent_actions WHERE college_id = $1", [cid])
    return {"actions": [_view(r) for r in rows],
            "byAgent": {a: {s: sum(1 for r in allrows if r["agent"] == a and r["status"] == s) for s in agents.STATUSES} for a in agents.AGENTS},
            "pendingReview": sum(1 for r in allrows if r["status"] == "pending_review")}


def _open_item(action_id: int, cid: int) -> Dict[str, Any]:
    row = query_one("SELECT * FROM agent_actions WHERE id = $1 AND college_id = $2", [action_id, cid])
    if not row:
        raise HTTPException(status_code=404, detail="Action not found.")
    if row["status"] != "pending_review":
        raise HTTPException(status_code=409, detail=f"This action was already {row['status']}.")
    return row


def _close(row: dict, status: str, user: dict, note: str):
    query("UPDATE agent_actions SET status = $1, decided_by = $2, decided_by_name = $3, decided_at = $4, decision_note = $5 WHERE id = $6",
          [status, user["id"], user["name"], agents._now(), note[:500], row["id"]])
    log_audit("AGENT_ACTION_" + status.upper(), college_id=row["college_id"], actor_id=user["id"], actor_name=user["name"], actor_role=user["role"],
              target_type="agent_action", target_id=str(row["id"]), student_id=row.get("student_id"),
              details={"agent": row["agent"], "action": row["action"], "subject": f"{row.get('subject_type')}:{row.get('subject_id')}", "note": note[:500]})


@router.post("/tnp/agent-actions/{action_id}/approve")
@transactional
def approve(action_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    """Uphold the agent's decision. A scheduling proposal is approved on its own page, where the drive details are entered."""
    cid = resolve_college_id(current_user)
    row = _open_item(action_id, cid)
    if row["agent"] == "scheduling":
        raise HTTPException(status_code=409, detail="Approve or reject this proposal from Company Emails → Drives.")
    _close(row, "approved", current_user, str(body.get("note") or ""))
    if row["agent"] == "eligibility" and row.get("student_id"):
        from ..services.student_portal import notify_student_id
        notify_student_id(row["student_id"], "Eligibility decision confirmed",
                          "A placement officer reviewed the automatic eligibility result and confirmed it. You can raise an appeal from your Appeals page.", "info")
    return {"ok": True}


@router.post("/tnp/agent-actions/{action_id}/override")
@transactional
def override(action_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    """Reverse an adverse eligibility result. The officer must give a reason; the student is registered and told why."""
    cid = resolve_college_id(current_user)
    row = _open_item(action_id, cid)
    reason = str(body.get("reason") or "").strip()
    if len(reason) < 10:
        raise HTTPException(status_code=400, detail="Give a reason for the override (at least 10 characters).")
    if row["agent"] != "eligibility" or row.get("subject_type") != "drive":
        raise HTTPException(status_code=409, detail="Only eligibility decisions can be overridden here.")
    drive = query_one("SELECT * FROM drives WHERE id = $1 AND college_id = $2", [int(row["subject_id"]), cid])
    if not drive:
        raise HTTPException(status_code=404, detail="The drive no longer exists.")
    if query_one("SELECT id FROM drive_applications WHERE drive_id = $1 AND student_id = $2", [drive["id"], row["student_id"]]):
        raise HTTPException(status_code=409, detail="The student is already registered for this drive.")
    failed = json.loads(row.get("outputs_json") or "{}").get("failedRules", [])
    query("""INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage, attendance, interview_feedback, updated_at)
             VALUES ($1,$2,$3,TRUE,$4,$5,'Registered','registered',$6,CURRENT_TIMESTAMP)""",
          [drive["id"], row["student_id"], cid, json.dumps([{"rule": r, "passed": False, "overridden": True} for r in failed]),
           json.loads(row.get("inputs_json") or "{}").get("policyVersion"), f"Eligibility overridden by an officer: {reason}"[:500]])
    _close(row, "overridden", current_user, reason)
    from ..services import appeal_flow
    appeal_flow.resolve_open_for_override(row["student_id"], drive["id"], current_user, reason)
    from ..services.student_portal import notify_student_id
    notify_student_id(row["student_id"], f"Registered: {drive['company_name']} — {drive['role_title']}",
                      "A placement officer reviewed the automatic eligibility result and registered you for this drive.", "success")
    return {"ok": True, "registered": True}
