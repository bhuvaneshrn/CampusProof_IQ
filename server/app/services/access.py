"""Who may see or act on a student's records. One place for the rules every route applies on the backend.

- T&P officers and college admins: every student of their college.
- Department coordinators: students of their own department only (a coordinator with no department sees none).
- Mentors: only students allocated to them. Past allocations stay readable; acting needs an active allocation.
- External Assessors: evaluate and verify; they do not run mentorship work (tasks, meetings, interventions, programmes,
  allocation follow-ups).
"""
import json
from typing import Any, Dict, Optional, Set

from fastapi import HTTPException

from ..db import query_all, query_one

def recruiter_visible(consent_json) -> bool:
    try:
        consent = json.loads(consent_json or "{}")
    except (TypeError, ValueError):
        return False
    return isinstance(consent, dict) and consent.get("recruiterVisible") is True


OFFICER_ROLES = ("tnp_officer", "college_admin")
READ_STATUSES_EXCLUDED = ("recommended", "declined")

# What each mentor category may do in the Mentor / Assessor Portal.
CAPABILITIES: Dict[str, Set[str]] = {
    "College Mentor": {"mentorship", "evaluation", "verification", "training", "feedback"},
    "Industry Mentor": {"mentorship", "evaluation", "verification", "training", "feedback"},
    "Training Mentor": {"mentorship", "evaluation", "verification", "training", "feedback"},
    "External Assessor": {"evaluation", "verification", "feedback"},
}
CAPABILITY_LABELS = {
    "mentorship": "assign and manage mentorship tasks, meetings, interventions and allocation follow-ups",
    "evaluation": "evaluate assessments, interviews and walkthroughs",
    "verification": "verify skills, evidence, projects and attestations",
    "training": "run training programmes",
    "feedback": "record feedback",
}


def capabilities(mentor_type: Optional[str]) -> Set[str]:
    return set(CAPABILITIES.get(mentor_type or "", CAPABILITIES["College Mentor"]))


def require_capability(mentor_type: Optional[str], cap: str) -> None:
    if cap not in capabilities(mentor_type):
        raise HTTPException(status_code=403, detail=f"As an {mentor_type} you cannot {CAPABILITY_LABELS.get(cap, cap)}. "
                                                    "Ask the student's mentor or the T&P cell.")


def _mentor_row(user: dict) -> Optional[dict]:
    return query_one("""SELECT id, mentor_type, college_id FROM mentors WHERE college_id = $3
                        AND (user_id = $1 OR (user_id IS NULL AND LOWER(email) = LOWER($2))) ORDER BY user_id IS NULL, id LIMIT 1""",
                     [user["id"], user.get("email") or "", user.get("collegeId")])


def mentor_student_ids(user: dict, active_only: bool = False) -> Set[int]:
    """Students allocated to this mentor (active only, or every allocation they have held)."""
    m = _mentor_row(user)
    if not m:
        return set()
    rows = query_all("SELECT student_id, status FROM mentor_allocations WHERE mentor_id = $1", [m["id"]])
    return {r["student_id"] for r in rows if (r.get("status") == "active" if active_only else r.get("status") not in READ_STATUSES_EXCLUDED)}


def same_text(a: Any, b: Any) -> bool:
    return bool(a) and bool(b) and str(a).strip().lower() == str(b).strip().lower()


def coordinator_department(user: dict) -> str:
    dept = (user.get("department") or "").strip()
    if not dept:
        raise HTTPException(status_code=403, detail="Your coordinator account has no department assigned.")
    return dept


def in_department(user: dict, student: dict) -> bool:
    dept = (user.get("department") or "").strip()
    return bool(dept) and same_text(student.get("branch"), dept)


def can_view_student(user: dict, student: Optional[dict], act: bool = False) -> bool:
    """Staff access to one student's records (the caller has already checked the college)."""
    if not student:
        return False
    role = user.get("role")
    if role == "main_admin":
        return True
    if user.get("collegeId") is not None and student.get("college_id") != user.get("collegeId"):
        return False
    if role in OFFICER_ROLES:
        return True
    if role == "dept_coordinator":
        return in_department(user, student)
    if role == "mentor":
        return student["id"] in mentor_student_ids(user, active_only=act)
    return False


def require_student_access(user: dict, student: Optional[dict], act: bool = False) -> dict:
    """404 (not 403) so that a student's existence is not revealed outside the caller's scope."""
    if not can_view_student(user, student, act):
        raise HTTPException(status_code=404, detail="Student not found.")
    return student


def student_by_id(student_id: Any) -> Optional[dict]:
    try:
        return query_one("SELECT * FROM student_profiles WHERE id = $1", [int(student_id)])
    except (TypeError, ValueError):
        return None


# ------------------------------------------------------------------------------------------------------------------
# audit helpers: previous and updated values
# ------------------------------------------------------------------------------------------------------------------
PRIVATE_FIELDS = {"notes", "student_concerns", "observations", "studentConcerns", "learning_gaps", "learningGaps"}


def changes(before: dict, after: Dict[str, Any], fields: Optional[Dict[str, str]] = None) -> Dict[str, dict]:
    """{field: {"from": old, "to": new}} for every field whose value changes. Private notes are recorded as changed
    without their text, so the audit trail never becomes a second copy of confidential mentor notes."""
    out: Dict[str, dict] = {}
    for key, new in after.items():
        if new is None:
            continue
        col = (fields or {}).get(key, key)
        old = before.get(col)
        if _norm(old) == _norm(new):
            continue
        if key in PRIVATE_FIELDS or col in PRIVATE_FIELDS:
            out[key] = {"changed": True, "private": True}
        else:
            out[key] = {"from": _short(old), "to": _short(new)}
    return out


def _norm(v: Any) -> str:
    return "" if v is None else str(v).strip()


def _short(v: Any, limit: int = 300) -> Any:
    if isinstance(v, str) and len(v) > limit:
        return v[:limit] + "…"
    return v
