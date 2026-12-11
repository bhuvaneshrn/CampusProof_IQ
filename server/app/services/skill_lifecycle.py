"""Skill states and the only ways between them (ED-03).

    Claimed ----evidence submitted----------> Evidence-linked
    Evidence-linked ----reviewer verifies----> Verified   (needs evidence a reviewer accepted, or a mentor assessment on record)
    Evidence-linked ----evidence rejected----> Claimed    (no other proof remains)
    Verified ----expires_at passes-----------> Expired    (automatic)
    Verified ----its only evidence rejected--> Claimed
    Expired ----re-verification requested----> Evidence-linked ----> Verified

A skill is never promoted to Verified from a claim alone. Confidence follows the state: reviewer-verified 90, mentor-attested by
proficiency, Claimed 40. Every Verified skill carries who verified it, when, and when it expires.
"""
import os
import threading
import time
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional

from ..db import query, query_all, query_one, safe_json_parse

CLAIMED_CONFIDENCE = 40
REVIEWED_CONFIDENCE = 90
WARN_DAYS = 30
_last = {"at": 0.0}
_lock = threading.Lock()


def validity_months() -> Optional[int]:
    """Months a verification lasts. None means "use the university's published skillExpiryDays" (the default).
    SKILL_VALIDITY_MONTHS, when set, overrides it for the whole deployment."""
    raw = os.getenv("SKILL_VALIDITY_MONTHS", "").strip()
    if not raw:
        return None
    try:
        return max(1, min(60, int(raw)))
    except ValueError:
        return None


def _today() -> str:
    return date.today().isoformat()


def _notify(user_id: Optional[int], college_id: Any, title: str, message: str, category: str = "warning") -> None:
    if user_id:
        query("INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,$5)", [user_id, college_id, title[:200], message[:1000], category])


def _owner(student_id: int) -> Optional[int]:
    return (query_one("SELECT user_id FROM student_profiles WHERE id = $1", [student_id]) or {}).get("user_id")


def has_other_support(student_id: int, skill: Dict[str, Any], exclude_evidence_id: Optional[int] = None) -> bool:
    """Is there still proof for this skill other than the evidence item being withdrawn: a mentor attestation, or another reviewer-verified item?"""
    if skill.get("attested_request_id"):
        return True
    name = str(skill.get("name") or "").lower()
    for e in query_all("SELECT id, linked_skills_json FROM evidence_items WHERE student_id = $1 AND status = 'Verified'", [student_id]):
        if e["id"] != exclude_evidence_id and name in [str(x).lower() for x in (safe_json_parse(e.get("linked_skills_json"), []) or [])]:
            return True
    return False


def apply_evidence_decision(ev: Dict[str, Any], decision: str, reviewer: str) -> List[Dict[str, Any]]:
    """Moves the skills linked to an evidence item according to the reviewer's decision. Returns the changes for the audit trail."""
    from . import attestations as att
    changes: List[Dict[str, Any]] = []
    today = _today()
    for name in safe_json_parse(ev.get("linked_skills_json"), []) or []:
        skill = query_one("SELECT * FROM skills WHERE student_id = $1 AND LOWER(name) = LOWER($2) ORDER BY id LIMIT 1", [ev["student_id"], name])
        if decision == "Verified":
            if not skill:
                skill = query_one("INSERT INTO skills (student_id, college_id, name, state, source, confidence, evidence_summary, explanation) VALUES ($1,$2,$3,'Evidence-linked',$4,$5,$6,'Evidence under review.') RETURNING *",
                                  [ev["student_id"], ev["college_id"], name, ev["type"], REVIEWED_CONFIDENCE, ev["title"]])
            att.verify_skill(skill, reviewer, REVIEWED_CONFIDENCE, f"Verified by {reviewer} on {today} from the evidence \"{ev['title']}\".", ev["type"], validity_months())
            query("UPDATE skills SET evidence_summary = $1 WHERE id = $2", [ev["title"], skill["id"]])
            if skill.get("state") != "Verified":
                changes.append({"skill": name, "from": skill.get("state"), "to": "Verified"})
        elif skill and skill.get("state") in ("Evidence-linked", "Verified") and not has_other_support(ev["student_id"], skill, ev["id"]):
            why = "Needs more information" if decision == "Needs Info" else "Evidence rejected"
            query("UPDATE skills SET state = 'Claimed', confidence = $1, verified_by = NULL, verified_at = NULL, expires_at = NULL, explanation = $2 WHERE id = $3",
                  [CLAIMED_CONFIDENCE, f"{why} by {reviewer} on {today} (\"{ev['title']}\"). No other proof is on file, so this is a claim until new evidence is verified.", skill["id"]])
            changes.append({"skill": name, "from": skill.get("state"), "to": "Claimed"})
    return changes


def expire_due(today: Optional[str] = None) -> int:
    """Verified skills whose expiry date has passed become Expired, with a reason, and the student is told once."""
    today = today or _today()
    due = query_all("SELECT id, student_id, college_id, name, expires_at FROM skills WHERE state = 'Verified' AND expires_at IS NOT NULL AND expires_at < $1", [today])
    for sk in due:
        when = str(sk["expires_at"])[:10]
        query("UPDATE skills SET state = 'Expired', explanation = $1 WHERE id = $2 AND state = 'Verified'",
              [f"Verification expired on {when}. Submit fresh evidence or ask a mentor to re-verify to restore it.", sk["id"]])
        _notify(_owner(sk["student_id"]), sk["college_id"], f"Skill expired: {sk['name']}", f"Your verification of {sk['name']} expired on {when}. Request re-verification to restore it.")
    return len(due)


def warn_expiring(today: Optional[str] = None, days: int = WARN_DAYS) -> int:
    """One reminder per skill and expiry date for Verified skills about to lapse."""
    d0 = date.fromisoformat(today) if today else date.today()
    limit = date.fromordinal(d0.toordinal() + days).isoformat()
    sent = 0
    for sk in query_all("SELECT id, student_id, college_id, name, expires_at FROM skills WHERE state = 'Verified' AND expires_at IS NOT NULL AND expires_at >= $1 AND expires_at <= $2", [d0.isoformat(), limit]):
        uid = _owner(sk["student_id"])
        title = f"Skill expiring soon: {sk['name']}"
        message = f"Your verification of {sk['name']} expires on {str(sk['expires_at'])[:10]}. Request re-verification before then to keep it."
        if uid and not query_one("SELECT id FROM notifications WHERE user_id = $1 AND title = $2 AND message = $3", [uid, title, message]):
            _notify(uid, sk["college_id"], title, message, "info")
            sent += 1
    return sent


def due(every_seconds: int = 600) -> bool:
    return time.time() - _last["at"] >= every_seconds


def maybe_sweep(every_seconds: int = 600) -> None:
    """Called from request handling: runs the expiry sweep at most once per interval per process. Failure never breaks a request."""
    now = time.time()
    with _lock:
        if now - _last["at"] < every_seconds:
            return
        _last["at"] = now
    try:
        expire_due()
        warn_expiring()
    except Exception:
        pass
