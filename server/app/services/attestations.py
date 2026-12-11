"""Competency attestation: a student asks a mentor to confirm a skill; the mentor reviews the evidence, may run a
practical assessment, then approves, rejects or asks for a resubmission.

mentor_requests (request_type = 'attestation') holds the current state; attestation_events keeps every step
(request, practical assessment, decision, resubmission) with the comments, observations and proficiency recorded at
that moment, so earlier decisions are never overwritten.

Stored status            Shown as
  pending                  Pending review
  scheduled                Practical assessment scheduled
  resubmission_requested   Resubmission requested
  completed                Approved          ('completed' is kept for compatibility with existing records)
  rejected                 Rejected
"""
import json
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional

from ..db import query, query_all, query_one, safe_json_parse
from .university_policies import college_university_policies

STATUS_LABELS = {
    "pending": "Pending review",
    "scheduled": "Practical scheduled",
    "resubmission_requested": "Resubmission requested",
    "completed": "Approved",
    "rejected": "Rejected",
}
OPEN = ("pending", "scheduled")
PROFICIENCY_LEVELS = ("Beginner", "Intermediate", "Advanced", "Expert")
PROFICIENCY_CONFIDENCE = {"Beginner": 70, "Intermediate": 80, "Advanced": 90, "Expert": 95}
EVENT_LABELS = {
    "requested": "Attestation requested",
    "resubmitted": "Student resubmitted with more evidence",
    "practical_scheduled": "Practical assessment scheduled",
    "practical_recorded": "Practical assessment recorded",
    "approved": "Competency approved",
    "rejected": "Claim rejected",
    "resubmission_requested": "Resubmission requested",
}


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def record_event(req: dict, actor: Optional[dict], event: str, from_status: Optional[str], to_status: Optional[str],
                 comments: Optional[str] = None, observations: Optional[str] = None, corrections: Optional[str] = None,
                 proficiency: Optional[str] = None, score: Optional[int] = None, rubric: Optional[dict] = None,
                 snapshot: Optional[dict] = None) -> None:
    query(
        """INSERT INTO attestation_events (college_id, request_id, student_id, actor_id, actor_name, actor_role, event, from_status,
               to_status, proficiency_level, comments, observations, corrections, score, rubric_json, snapshot_json, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)""",
        [req.get("college_id"), req["id"], req.get("student_id"), (actor or {}).get("id"), (actor or {}).get("name"),
         (actor or {}).get("role"), event, from_status, to_status, proficiency, comments, observations, corrections, score,
         json.dumps(rubric) if rubric else None, json.dumps(snapshot) if snapshot else None, now_iso()])


def events_by_request(ids: Iterable[int]) -> Dict[int, List[dict]]:
    ids = sorted({int(i) for i in ids})
    out: Dict[int, List[dict]] = {i: [] for i in ids}
    if not ids:
        return out
    ph = ",".join(f"${i}" for i in range(1, len(ids) + 1))
    for e in query_all(f"SELECT * FROM attestation_events WHERE request_id IN ({ph}) ORDER BY id", ids):
        e["label"] = EVENT_LABELS.get(e["event"], e["event"].replace("_", " ").capitalize())
        e["rubric"] = safe_json_parse(e.get("rubric_json"), None)
        e["snapshot"] = safe_json_parse(e.get("snapshot_json"), None)
        out.setdefault(e["request_id"], []).append(e)
    return out


def evidence_ids(req: dict) -> List[int]:
    raw = safe_json_parse(req.get("evidence_ids_json"), []) or []
    out = []
    for x in raw if isinstance(raw, list) else []:
        try:
            out.append(int(x))
        except (TypeError, ValueError):
            continue
    return out


def linked_to(evidence: dict, skill_name: Optional[str]) -> bool:
    if not skill_name:
        return False
    return skill_name.lower() in [str(x).lower() for x in (safe_json_parse(evidence.get("linked_skills_json"), []) or [])]


def evidence_for(req: dict, skill_name: Optional[str], all_evidence: List[dict]) -> List[dict]:
    """Evidence the student attached to the request; otherwise everything they linked to the claimed skill."""
    chosen = evidence_ids(req)
    mine = [e for e in all_evidence if e["student_id"] == req["student_id"]]
    if chosen:
        return [e for e in mine if e["id"] in chosen]
    return [e for e in mine if linked_to(e, skill_name)]


def verify_skill(skill: dict, verifier_name: str, confidence: int, note: Optional[str], source: str, months: Optional[int] = None,
                 proficiency: Optional[str] = None, request_id: Optional[int] = None) -> None:
    today = date.today()
    if months is None:
        days = college_university_policies(skill["college_id"])["skillExpiryDays"]
        expires = (today + timedelta(days=days)).isoformat()
    else:
        expires = date(today.year + (today.month - 1 + months) // 12, (today.month - 1 + months) % 12 + 1, min(today.day, 28)).isoformat()
    query("""UPDATE skills SET state = 'Verified', source = $1, confidence = $2, verified_by = $3, verified_at = $4, expires_at = $5,
             explanation = $6, proficiency_level = COALESCE($7, proficiency_level),
             attested_request_id = COALESCE($8, attested_request_id) WHERE id = $9""",
          [source, confidence, verifier_name, today.isoformat(), expires, note or f"Verified by {verifier_name} ({source}).",
           proficiency, request_id, skill["id"]])


def find_or_create_skill(student_id: int, college_id: int, name: str) -> dict:
    skill = query_one("SELECT * FROM skills WHERE student_id = $1 AND LOWER(name) = LOWER($2) ORDER BY id LIMIT 1", [student_id, name])
    if skill:
        return skill
    return query_one(
        """INSERT INTO skills (student_id, college_id, name, state, source, confidence, explanation)
           VALUES ($1,$2,$3,'Claimed','Self-declared',40,'Claimed through an attestation request.') RETURNING *""",
        [student_id, college_id, name])


def claimed_skill(req: dict) -> Optional[dict]:
    from re import search
    sid = req.get("skill_id")
    if not sid:
        m = search(r"Re-Verification Request #(\d+)", req.get("title") or "")
        sid = int(m.group(1)) if m else None
    if sid:
        return query_one("SELECT * FROM skills WHERE id = $1 AND student_id = $2", [sid, req["student_id"]])
    if req.get("skill_name"):
        return query_one("SELECT * FROM skills WHERE student_id = $1 AND LOWER(name) = LOWER($2) ORDER BY id LIMIT 1",
                         [req["student_id"], req["skill_name"]])
    return None


def snapshot(req: dict) -> dict:
    """What the student had submitted when a step happened (kept with the event)."""
    return {"description": req.get("description"), "evidenceIds": evidence_ids(req), "projectUrl": req.get("artifact_url"),
            "attempt": int(req.get("attempt_count") or 1)}


def notify_user(user_id: Optional[int], college_id: Optional[int], title: str, message: str, category: str = "info") -> None:
    if user_id:
        query("INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,$5)",
              [user_id, college_id, title[:200], message[:1000], category])


def mentor_user_ids_for(student_id: int) -> List[int]:
    rows = query_all("""SELECT DISTINCT m.user_id FROM mentor_allocations ma JOIN mentors m ON m.id = ma.mentor_id
                        WHERE ma.student_id = $1 AND ma.status = 'active' AND m.user_id IS NOT NULL""", [student_id])
    return [r["user_id"] for r in rows]


def label(status: Optional[str]) -> str:
    return STATUS_LABELS.get(status or "pending", (status or "pending").replace("_", " ").capitalize())


def to_int(value: Any) -> Optional[int]:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None
