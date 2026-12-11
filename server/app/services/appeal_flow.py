"""What an eligibility appeal is about, and what accepting it does (ED-12).

The audit trail for an appeal names the appeal, the student and drive, the exact eligibility decision that was contested, the policy version
that decision used, and the inputs it saw. Accepting an appeal for a drive registers the student when registration is still possible, so the
appeal status and the registration state cannot disagree.
"""
import json
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from ..db import query, query_all, query_one, safe_json_parse
from .audit import log_audit
from .consistency import compute_drive_status


def decision_context(student_id: int, drive_id: Optional[int]) -> Optional[Dict[str, Any]]:
    """The newest recorded eligibility decision for this student and drive, with the policy version and the input snapshot it used."""
    if not drive_id:
        return None
    d = query_one("SELECT * FROM eligibility_decisions WHERE student_id = $1 AND drive_kind = 'company' AND drive_id = $2 ORDER BY id DESC LIMIT 1", [student_id, drive_id])
    drive = query_one("SELECT id, company_name, role_title, eligibility_policy_id, jd_version FROM drives WHERE id = $1", [drive_id])
    pid = (d or {}).get("policy_id") or (drive or {}).get("eligibility_policy_id")
    pol = query_one("SELECT id, name, version, version_no, status FROM eligibility_policies WHERE id = $1", [pid]) if pid else None
    snap = safe_json_parse((d or {}).get("input_snapshot_json"), None)
    rules = safe_json_parse((d or {}).get("rules_json"), []) or []
    if not d and not pol:
        return None
    return {"decisionId": d["id"] if d else None, "decisionEligible": bool(d["eligible"]) if d else None, "decisionAt": d.get("created_at") if d else None,
            "failedRules": [r.get("rule") for r in rules if not r.get("passed")],
            "policyId": pol["id"] if pol else None, "policyName": pol.get("name") if pol else None, "policyVersion": pol.get("version") if pol else None,
            "policyStatus": pol.get("status") if pol else None, "jdVersion": (drive or {}).get("jd_version"), "inputSnapshot": snap,
            "snapshotRecorded": snap is not None}


def registration_closed(drive: dict) -> Optional[str]:
    deadline = str(drive.get("registration_deadline") or drive.get("drive_date") or "")[:10]
    if compute_drive_status(drive) == "completed" or (deadline and deadline < datetime.now(timezone.utc).date().isoformat()):
        return f"Registration for this drive closed{(' on ' + deadline) if deadline else ''}."
    return None


def register_after_accept(appeal: dict, officer: dict, reason: str) -> Dict[str, Any]:
    """Register the appellant for the drive. Returns {registered, note}; never raises, so the decision itself is still recorded."""
    drive = query_one("SELECT * FROM drives WHERE id = $1 AND college_id = $2", [appeal["drive_id"], appeal["college_id"]])
    if not drive:
        return {"registered": False, "note": "The drive no longer exists."}
    if query_one("SELECT id FROM drive_applications WHERE drive_id = $1 AND student_id = $2", [drive["id"], appeal["student_id"]]):
        return {"registered": True, "note": "The student was already registered."}
    closed = registration_closed(drive)
    if closed:
        return {"registered": False, "note": closed + " The student was not registered; add them manually if the officer wants an exception."}
    ctx = decision_context(appeal["student_id"], drive["id"]) or {}
    query("""INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage, attendance, interview_feedback, updated_at)
             VALUES ($1,$2,$3,TRUE,$4,$5,'Registered','registered',$6,CURRENT_TIMESTAMP)""",
          [drive["id"], appeal["student_id"], appeal["college_id"], json.dumps([{"rule": r, "passed": False, "overridden": True} for r in ctx.get("failedRules", [])]),
           ctx.get("policyVersion"), f"Eligibility appeal #{appeal['id']} accepted by {officer['name']}: {reason}"[:500]])
    log_audit("DRIVE_REGISTERED_BY_APPEAL", college_id=appeal["college_id"], actor_id=officer["id"], actor_name=officer["name"], actor_role=officer["role"], target_type="drive",
              target_id=str(drive["id"]), student_id=appeal["student_id"], policy_version=ctx.get("policyVersion"),
              details={"appealId": appeal["id"], "studentId": appeal["student_id"], "driveId": drive["id"], "decisionId": ctx.get("decisionId"), "overriddenRules": ctx.get("failedRules", [])})
    return {"registered": True, "note": "The student is now registered for the drive."}


def close_pending_review(student_id: int, drive_id: int, officer: dict, note: str) -> int:
    """An accepted appeal settles the open agent review item for the same student and drive, so the officer is not asked twice."""
    from ..routes.agent_routes import _close
    rows = query_all("SELECT * FROM agent_actions WHERE agent = 'eligibility' AND subject_type = 'drive' AND subject_id = $1 AND student_id = $2 AND status = 'pending_review'",
                     [str(drive_id), student_id])
    for r in rows:
        _close(r, "overridden", officer, note)
    return len(rows)


def resolve_open_for_override(student_id: int, drive_id: int, officer: dict, reason: str) -> int:
    """An officer override of the same eligibility result makes an open appeal on it moot: close it as accepted so the student sees one outcome."""
    from ..services.student_portal import notify_student_id
    rows = query_all("SELECT * FROM appeals WHERE student_id = $1 AND drive_id = $2 AND status = 'open'", [student_id, drive_id])
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    for a in rows:
        note = f"Settled by an officer override of the eligibility result: {reason}"[:500]
        query("UPDATE appeals SET status = 'accepted', officer_reason = $1, reviewed_by = $2, decided_at = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4 AND status = 'open'",
              [note, officer["id"], now, a["id"]])
        log_audit("APPEAL_ACCEPTED", college_id=a["college_id"], actor_id=officer["id"], actor_name=officer["name"], actor_role=officer["role"], target_type="appeal",
                  target_id=str(a["id"]), student_id=student_id,
                  details={"appealId": a["id"], "studentId": student_id, "driveId": drive_id, "previousStatus": "open", "newStatus": "accepted", "officerReason": note,
                           "via": "eligibility_override", "decision": decision_context(student_id, drive_id)})
        notify_student_id(student_id, f"Appeal accepted: {a.get('decision_ref') or 'your appeal'}", note, "success")
    return len(rows)
