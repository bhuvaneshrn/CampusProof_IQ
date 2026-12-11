"""Agent action ledger (ED-17).

Every automated step is recorded with what it looked at, what it produced and how sure it was. Steps that could change
a student's candidacy are recorded as 'pending_review' and stay provisional until an officer confirms or overrides them.
Recording must never break the work it describes, so a ledger failure is logged and swallowed.
"""
import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from ..db import query, query_one

log = logging.getLogger("campusproof.agents")

AGENTS = ("ingestion", "profiling", "gap", "eligibility", "scheduling")
IMPACTS = ("none", "candidacy")
STATUSES = ("applied", "pending_review", "approved", "overridden", "rejected")


def _now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def record(agent: str, action: str, college_id: int, summary: str, *, subject_type: Optional[str] = None, subject_id: Any = None,
           student_id: Optional[int] = None, inputs: Optional[dict] = None, outputs: Optional[dict] = None,
           confidence: Optional[float] = None, impact: str = "none", needs_review: bool = False) -> Optional[int]:
    assert agent in AGENTS and impact in IMPACTS
    status = "pending_review" if needs_review else "applied"
    try:
        row = query_one("""INSERT INTO agent_actions (college_id, agent, action, subject_type, subject_id, student_id, summary, inputs_json, outputs_json,
                           confidence, impact, status, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id""",
                        [college_id, agent, action, subject_type, None if subject_id is None else str(subject_id), student_id, summary[:300],
                         json.dumps(inputs or {}), json.dumps(outputs or {}), confidence, impact, status, _now()])
        try:     # the ledger is the working record; the audit chain makes it tamper-evident. Names and content stay out of it.
            from .audit import log_audit
            log_audit("AGENT_ACTION_" + status.upper(), college_id=college_id, actor_id=None, actor_name=f"agent:{agent}", actor_role="system",
                      target_type="agent_action", target_id=str(row["id"]), student_id=student_id,
                      details={"agent": agent, "action": action, "impact": impact, "subject": f"{subject_type}:{subject_id}", "confidence": confidence})
        except Exception:                                                       # pragma: no cover
            log.exception("could not audit agent action")
        return row["id"]
    except Exception:                                                           # pragma: no cover
        log.exception("could not record agent action")
        return None


def resolve_for_subject(agent: str, subject_type: str, subject_id: Any, college_id: int, status: str, user: dict, note: str = "") -> int:
    """Close the open review item(s) for a subject, e.g. when its proposal is approved or rejected through its own endpoint."""
    rows = query("SELECT id FROM agent_actions WHERE college_id = $1 AND agent = $2 AND subject_type = $3 AND subject_id = $4 AND status = 'pending_review'",
                 [college_id, agent, subject_type, str(subject_id)])
    for r in rows:
        query("UPDATE agent_actions SET status = $1, decided_by = $2, decided_by_name = $3, decided_at = $4, decision_note = $5 WHERE id = $6",
              [status, user.get("id"), user.get("name"), _now(), note[:500], r["id"]])
    return len(rows)
