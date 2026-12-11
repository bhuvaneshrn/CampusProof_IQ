"""Mentor / Assessor workspace.

Every endpoint here is for the `mentor` role and works only on the students allocated to the calling mentor
(mentor_allocations, managed by the T&P cell). A mentor's user account is linked to its `mentors` row through
mentors.user_id; the first request links it by e-mail or creates the row, so a mentor account created by an admin
works without extra setup.

Scope rules:
  * read endpoints cover every student the mentor has ever been allocated (history stays visible after an
    allocation is completed);
  * write endpoints need an ACTIVE allocation;
  * rows of another mentor or another college answer 404, so ids cannot be probed.
"""
import json
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile

from ..auth import get_tenant_row, require_roles, resolve_college_id
from ..db import query, query_all, query_one, safe_json_parse, transactional
from ..security import EVIDENCE_TYPES, read_validated_upload, store_upload
from ..services import attestations as att
from ..services import evaluations as ev
from ..services import integrity as ig
from ..services import learning_tasks as lt
from ..services import progress as pg
from ..services.access import capabilities, changes as _changes, require_capability
from ..services.audit import log_access, log_audit
from .files_routes import UPLOAD_DIR, file_available, file_url_for

router = APIRouter()

MENTOR_ONLY = require_roles("mentor")

ASSESSMENT_RUBRIC = [
    {"key": "problem_solving", "label": "Problem solving & approach"},
    {"key": "code_quality", "label": "Code quality & correctness"},
    {"key": "domain_knowledge", "label": "Domain / conceptual knowledge"},
    {"key": "communication", "label": "Explanation & communication"},
]
INTERVIEW_RUBRIC = [
    {"key": "technical_depth", "label": "Technical depth"},
    {"key": "problem_solving", "label": "Structured problem solving"},
    {"key": "communication", "label": "Clarity of communication"},
    {"key": "confidence", "label": "Confidence & composure"},
    {"key": "authenticity", "label": "Answer authenticity (own work, no reading)"},
]
VIVA_RUBRIC = [
    {"key": "understanding", "label": "Practical understanding of the work"},
    {"key": "walkthrough", "label": "Ability to explain the implementation"},
    {"key": "ownership", "label": "Evidence of authorship / ownership"},
    {"key": "questions", "label": "Answers to technical questions"},
]
RUBRICS = {"mock_attempt": ASSESSMENT_RUBRIC, "interview_submission": INTERVIEW_RUBRIC, "viva": VIVA_RUBRIC}
RUBRIC_SCALE = 5

VERDICTS = ("Exceeds expectations", "Meets expectations", "Needs improvement", "Not yet competent")
TASK_TYPES = ("practice", "mini_project", "reading", "assessment", "presentation", "certification")
TASK_PRIORITIES = ("Low", "Medium", "High")
OPEN_TASK = ("pending", "in_progress", "needs_revision")
MEETING_TYPES = ("One-on-one", "Group", "Follow-up", "Career guidance", "Technical review", "Academic support")
MEETING_STATUSES = ("scheduled", "completed", "cancelled", "missed")
FEEDBACK_CATEGORIES = ("General", "Technical", "Academic", "Behavioural", "Career", "Communication")
PENDING_SKILL_STATES = ("Claimed", "Evidence-linked", "Observed", "Expired")
ALLOCATION_STATUSES = ("active", "paused", "completed")
ENROLLMENT_STATUSES = ("enrolled", "in_progress", "completed", "dropped")
PROGRAMME_STATUSES = ("planned", "active", "completed", "cancelled")
INTERVENTION_STATUSES = ("Pending", "In Progress", "Completed")


# ----------------------------------------------------------------------------------------------------------------
# helpers
# ----------------------------------------------------------------------------------------------------------------
def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _today() -> str:
    return date.today().isoformat()


_DT_FORMATS = ("%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M",
               "%Y-%m-%d %I:%M %p", "%Y-%m-%d")


def _parse_dt(value: Any) -> Optional[datetime]:
    """Dates are stored as text in several historical formats ('2026-12-10 04:00 PM', ISO, plain dates)."""
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.replace(tzinfo=None)
    if isinstance(value, date):
        return datetime(value.year, value.month, value.day)
    text = str(value).strip()
    text = re.sub(r"\.\d+", "", text).replace("+00:00", "Z")
    for fmt in _DT_FORMATS:
        try:
            return datetime.strptime(text, fmt)
        except ValueError:
            continue
    return None


def _day(value: Any) -> Optional[str]:
    dt = _parse_dt(value)
    return dt.date().isoformat() if dt else None


def _clean(value: Any, limit: int = 2000) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    return text[:limit] if text else None


def _require_text(body: dict, key: str, label: str, limit: int = 300) -> str:
    text = _clean(body.get(key), limit)
    if not text:
        raise HTTPException(status_code=400, detail=f"{label} is required.")
    return text


def _valid_date(value: Any, label: str, required: bool = False) -> Optional[str]:
    if value in (None, ""):
        if required:
            raise HTTPException(status_code=400, detail=f"{label} is required.")
        return None
    if not _parse_dt(value):
        raise HTTPException(status_code=400, detail=f"{label} is not a valid date.")
    return str(value).strip()


def _choice(value: Any, allowed: Iterable[str], label: str, default: Optional[str] = None) -> Optional[str]:
    if value in (None, ""):
        return default
    if value not in allowed:
        raise HTTPException(status_code=400, detail=f"{label} must be one of: {', '.join(allowed)}.")
    return value


def _int(value: Any, label: str, lo: int, hi: int, default: Optional[int] = None) -> Optional[int]:
    if value in (None, ""):
        return default
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"{label} must be a whole number.")
    if not lo <= number <= hi:
        raise HTTPException(status_code=400, detail=f"{label} must be between {lo} and {hi}.")
    return number


def _in(ids: Iterable[int], start: int = 1):
    """'$1,$2,...' placeholders for an IN list; callers guarantee ids is non-empty."""
    ids = list(ids)
    return ",".join(f"${i}" for i in range(start, start + len(ids))), ids


def _audit(user: dict, action: str, college_id: int, target_type: str, target_id: Any, details: Optional[dict] = None):
    sid = (details or {}).get("studentId")
    log_audit(action, college_id=college_id, actor_id=user["id"], actor_name=user["name"], actor_role=user["role"],
              target_type=target_type, target_id=str(target_id), details=details or {},
              student_id=sid if isinstance(sid, int) else None)


def _notify(student_id: int, college_id: int, title: str, message: str, category: str = "info"):
    st = query_one("SELECT user_id FROM student_profiles WHERE id = $1", [student_id])
    if st and st.get("user_id"):
        query("INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,$5)",
              [st["user_id"], college_id, title[:200], message[:1000], category])


def _mentor(user: dict) -> dict:
    """The caller's `mentors` row: linked by user_id, else by e-mail within the college, else created."""
    cid = resolve_college_id(user)
    row = query_one("SELECT * FROM mentors WHERE user_id = $1 AND college_id = $2 ORDER BY id LIMIT 1", [user["id"], cid])
    if row:
        return row
    if user.get("email"):
        row = query_one("SELECT * FROM mentors WHERE college_id = $1 AND user_id IS NULL AND LOWER(email) = LOWER($2) ORDER BY id LIMIT 1",
                        [cid, user["email"]])
        if row:
            query("UPDATE mentors SET user_id = $1 WHERE id = $2", [user["id"], row["id"]])
            return {**row, "user_id": user["id"]}
    created = query_one(
        """INSERT INTO mentors (user_id, college_id, name, email, mentor_type, department, skills_json, programmes_json, max_capacity)
           VALUES ($1,$2,$3,$4,'College Mentor',$5,'[]','[]',15) RETURNING *""",
        [user["id"], cid, user["name"], user.get("email"), user.get("department") or None],
    )
    # Two first requests can race here; the oldest row wins and a duplicate we just made is removed (it has no data yet).
    first = query_one("SELECT * FROM mentors WHERE user_id = $1 AND college_id = $2 ORDER BY id LIMIT 1", [user["id"], cid])
    if first["id"] != created["id"]:
        query("DELETE FROM mentors WHERE id = $1", [created["id"]])
    return first


class Scope:
    """The mentor, their college and the students they can see / act on."""

    def __init__(self, user: dict):
        self.user = user
        self.mentor = _mentor(user)
        self.mid = self.mentor["id"]
        self.cid = self.mentor["college_id"]
        allocs = query_all(
            "SELECT * FROM mentor_allocations WHERE mentor_id = $1 AND college_id = $2 AND status NOT IN ('recommended', 'declined') ORDER BY id DESC",
            [self.mid, self.cid])
        self.allocations = allocs
        self.active_ids = sorted({a["student_id"] for a in allocs if a.get("status") == "active"})
        self.all_ids = sorted({a["student_id"] for a in allocs})
        self.caps = capabilities(self.mentor.get("mentor_type"))

    def need(self, cap: str) -> None:
        """403 when the mentor's category does not include this kind of work (checked on the backend for every write)."""
        require_capability(self.mentor.get("mentor_type"), cap)

    def student(self, student_id: Any, active: bool = True) -> dict:
        try:
            sid = int(student_id)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="studentId is required.")
        if sid not in (self.active_ids if active else self.all_ids):
            raise HTTPException(status_code=404, detail="Student not found among your allocated students.")
        return query_one("SELECT * FROM student_profiles WHERE id = $1", [sid])


def _scope(user: dict = Depends(MENTOR_ONLY)) -> Scope:
    return Scope(user)


def _students(ids: List[int]) -> Dict[int, dict]:
    if not ids:
        return {}
    ph, params = _in(ids)
    rows = query_all(
        f"SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.id IN ({ph})", params)
    return {r["id"]: r for r in rows}


def _rows_for(table: str, ids: List[int], extra: str = "", order: str = "id DESC") -> List[dict]:
    if not ids:
        return []
    ph, params = _in(ids)
    return query_all(f"SELECT * FROM {table} WHERE student_id IN ({ph}) {extra} ORDER BY {order}", params)


def _attempt_pct(a: dict) -> Optional[float]:
    return ev.machine_overall(a)["pct"]


def _skill_id_of(req: dict) -> Optional[int]:
    if req.get("skill_id"):
        return int(req["skill_id"])
    m = re.search(r"Re-Verification Request #(\d+)", req.get("title") or "")
    return int(m.group(1)) if m else None


def _visible_requests(s: Scope, where: str = "", params: Optional[list] = None) -> List[dict]:
    """Requests addressed to this mentor, or unaddressed requests from their allocated students."""
    params = list(params or [])
    base = [s.cid, s.user["id"]]
    student_clause = ""
    if s.all_ids:
        ph, ids = _in(s.all_ids, 3)
        student_clause = f" OR (mr.mentor_id IS NULL AND mr.student_id IN ({ph}))"
        base += ids
    shift = len(base)
    where_sql = re.sub(r"\$(\d+)", lambda m: f"${int(m.group(1)) + shift}", where)
    rows = query_all(
        f"""SELECT mr.*, u.name AS student_name, sp.branch, sp.roll_no, sp.github_project_url, sp.github_username
            FROM mentor_requests mr JOIN student_profiles sp ON sp.id = mr.student_id JOIN users u ON u.id = sp.user_id
            WHERE mr.college_id = $1 AND (mr.mentor_id = $2{student_clause}) {where_sql}
            ORDER BY mr.id DESC""",
        base + params,
    )
    for r in rows:
        r["skillId"] = _skill_id_of(r)
    return rows


def _visible_request(s: Scope, req_id: int) -> dict:
    req = get_tenant_row(s.user, "mentor_requests", req_id)
    mine = req.get("mentor_id") == s.user["id"]
    unaddressed = req.get("mentor_id") is None and req["student_id"] in s.all_ids
    if not (mine or unaddressed):
        raise HTTPException(status_code=404, detail="Not found.")
    if req["student_id"] not in s.active_ids:
        raise HTTPException(status_code=409, detail="This student is no longer actively allocated to you.")
    return req


def _own(s: Scope, table: str, row_id: int) -> dict:
    row = get_tenant_row(s.user, table, row_id)
    if row.get("mentor_id") != s.mid:
        raise HTTPException(status_code=404, detail="Not found.")
    return row


def _is_upcoming(value: Any, now: datetime) -> bool:
    dt = _parse_dt(value)
    return bool(dt and dt >= now)


def _last_interaction(student_id: int, meetings, feedback, tasks, requests, evaluations) -> Optional[str]:
    stamps = []
    stamps += [m.get("scheduled_at") for m in meetings if m["student_id"] == student_id and m.get("status") == "completed"]
    stamps += [f.get("created_at") for f in feedback if f["student_id"] == student_id]
    stamps += [t.get("reviewed_at") for t in tasks if t["student_id"] == student_id and t.get("reviewed_at")]
    stamps += [r.get("decided_at") for r in requests if r["student_id"] == student_id and r.get("decided_at")]
    stamps += [e.get("updated_at") for e in evaluations if e["student_id"] == student_id]
    parsed = [(d, v) for v in stamps if v for d in [_parse_dt(v)] if d]
    return max(parsed)[1] if parsed else None


def _academic_year(batch_year: Any) -> Optional[str]:
    """batch_year is the graduating year; the academic year runs June to May."""
    try:
        grad = int(str(batch_year)[:4])
    except (TypeError, ValueError):
        return None
    today = date.today()
    current_end = today.year + 1 if today.month >= 6 else today.year
    year = 4 - (grad - current_end)
    if year < 1:
        return "Pre-first year"
    return {1: "First year", 2: "Second year", 3: "Third year"}.get(year, "Final year")


def _co_mentors(s: Scope, ids: List[int]) -> List[dict]:
    """Other mentors currently allocated to these students (a student can have several, per skill/project/programme)."""
    if not ids:
        return []
    ph, params = _in(ids, 2)
    return query_all(
        f"""SELECT ma.student_id, ma.allocation_type, ma.skill_focus, ma.programme, m.name AS mentor_name, m.mentor_type
            FROM mentor_allocations ma JOIN mentors m ON m.id = ma.mentor_id
            WHERE ma.mentor_id != $1 AND ma.status = 'active' AND ma.student_id IN ({ph})""", [s.mid] + params)


def _mentorship_status(alloc: dict, flags: List[str], open_iv: Optional[dict]) -> str:
    status = alloc.get("status")
    if status == "paused":
        return "Paused"
    if status in ("completed", "reassigned"):
        return "Completed" if status == "completed" else "Reassigned"
    if open_iv:
        return "Intervention"
    if flags:
        return "Needs support"
    return "On track"


def _summaries(s: Scope, ids: List[int]) -> List[dict]:
    """One row per student with the figures every mentor page shows."""
    if not ids:
        return []
    studs = _students(ids)
    skills = _rows_for("skills", ids)
    tasks = _rows_for("learning_tasks", ids)
    attempts = _rows_for("mock_attempts", ids)
    interviews = _rows_for("mock_interview_submissions", ids)
    interventions = _rows_for("student_interventions", ids)
    meetings = [m for m in _rows_for("mentor_meetings", ids) if m.get("mentor_id") == s.mid]
    feedback = [f for f in _rows_for("mentor_feedback", ids) if f.get("mentor_id") == s.mid]
    evaluations = [e for e in _rows_for("mentor_evaluations", ids) if e.get("mentor_id") == s.mid]
    requests = _visible_requests(s)
    co = _co_mentors(s, ids)
    today = _today()
    alloc_by_student: Dict[int, dict] = {}
    for a in s.allocations:  # newest first: the first one seen is the current allocation
        alloc_by_student.setdefault(a["student_id"], a)

    out = []
    for sid in ids:
        st = studs.get(sid)
        if not st:
            continue
        sk = [x for x in skills if x["student_id"] == sid]
        tk = [x for x in tasks if x["student_id"] == sid]
        att = sorted([x for x in attempts if x["student_id"] == sid], key=lambda x: x["id"], reverse=True)
        scores = [p for p in (_attempt_pct(a) for a in att) if p is not None]
        ivs = [x for x in interventions if x["student_id"] == sid]
        open_iv = next((x for x in ivs if x.get("status") != "Completed"), None)
        overdue = [t for t in tk if t.get("status") in OPEN_TASK and t.get("due_date") and (_day(t["due_date"]) or "9999") < today]
        pending_req = [r for r in requests if r["student_id"] == sid and r.get("status") in ("pending", "scheduled")]
        declining = len(scores) >= 2 and scores[0] <= scores[1] - 10
        if open_iv and open_iv.get("readiness_before") is not None and (st.get("readiness_score") or 0) < float(open_iv["readiness_before"]) - 5:
            declining = True
        readiness = int(st.get("readiness_score") or 0)
        flags = []
        if readiness < 60:
            flags.append(f"Low readiness ({readiness}%)")
        if int(st.get("backlogs") or 0) > 0:
            flags.append(f"{st['backlogs']} backlog(s)")
        if overdue:
            flags.append(f"{len(overdue)} overdue task(s)")
        if declining:
            flags.append("Declining assessment performance")
        if open_iv:
            flags.append(f"Open intervention: {open_iv.get('reason')}")
        alloc = alloc_by_student.get(sid) or {}
        mine = [a for a in s.allocations if a["student_id"] == sid and a.get("status") in ("active", "paused")]
        out.append({
            "id": sid,
            "name": st.get("name"),
            "email": st.get("email"),
            "rollNo": st.get("roll_no"),
            "branch": st.get("branch"),
            "batchYear": st.get("batch_year"),
            "academicYear": _academic_year(st.get("batch_year")),
            "mentorCategory": s.mentor.get("mentor_type"),
            "assignments": [{"id": a["id"], "type": a.get("allocation_type") or "General", "focus": a.get("skill_focus"),
                             "programme": a.get("programme"), "status": a.get("status")} for a in mine],
            "coMentors": [{"name": c["mentor_name"], "type": c["mentor_type"], "allocationType": c.get("allocation_type") or "General",
                           "focus": c.get("skill_focus")} for c in co if c["student_id"] == sid],
            "cgpa": st.get("cgpa"),
            "backlogs": st.get("backlogs"),
            "readiness": readiness,
            "placementStatus": st.get("placement_status"),
            "githubUsername": st.get("github_username"),
            "githubProjectUrl": st.get("github_project_url"),
            "verifiedSkills": [x["name"] for x in sk if x.get("state") == "Verified"],
            "pendingSkillVerifications": len([x for x in sk if x.get("state") in PENDING_SKILL_STATES]) + len(
                [r for r in pending_req if r.get("request_type") == "attestation"]),
            "activeTasks": len([t for t in tk if t.get("status") in OPEN_TASK]),
            "submittedTasks": len([t for t in tk if t.get("status") in lt.AWAITING_REVIEW]),
            "pendingAttestations": len([r for r in pending_req if r.get("request_type") == "attestation"]),
            "overdueTasks": len(overdue),
            "taskCompletionPct": lt.progress_summary(tk)["completionPct"] if [t for t in tk if t.get("status") != "cancelled"] else None,
            "latestAssessmentPct": scores[0] if scores else None,
            "previousAssessmentPct": scores[1] if len(scores) > 1 else None,
            "latestInterviewScore": next((f"{i.get('total_score')}/{i.get('max_score')}" for i in sorted(
                [x for x in interviews if x["student_id"] == sid], key=lambda x: x["id"], reverse=True)), None),
            "declining": declining,
            "lastInteraction": _last_interaction(sid, meetings, feedback, tk, requests, evaluations),
            "interventionStatus": open_iv.get("status") if open_iv else None,
            "interventionReason": open_iv.get("reason") if open_iv else None,
            "needsSupport": bool(flags),
            "supportFlags": flags,
            "allocationId": alloc.get("id"),
            "allocationStatus": alloc.get("status"),
            "mentorshipStatus": _mentorship_status(alloc, flags, open_iv),
            "allocationType": alloc.get("allocation_type") or "General",
            "skillFocus": alloc.get("skill_focus"),
            "programme": alloc.get("programme"),
            "allocationFollowUp": alloc.get("follow_up_date"),
            "allocatedAt": alloc.get("created_at"),
        })
    return out


def _pending_assessments(s: Scope) -> Dict[str, List[dict]]:
    ids = s.active_ids
    if not ids:
        return {"mock_attempt": [], "interview_submission": []}
    done = {(e["source_type"], e["source_id"]) for e in query_all(
        "SELECT source_type, source_id FROM mentor_evaluations WHERE mentor_id = $1", [s.mid])}
    attempts = [a for a in _rows_for("mock_attempts", ids) if ("mock_attempt", a["id"]) not in done]
    done |= {("interview_submission", r["source_id"]) for r in _rows_for("interview_reviews", ids, "AND source_type = 'interview_submission'")}
    subs = [x for x in _rows_for("mock_interview_submissions", ids)
            if x.get("status") in ("evaluated", "submitted", "completed") and ("interview_submission", x["id"]) not in done]
    return {"mock_attempt": attempts, "interview_submission": subs}


# ----------------------------------------------------------------------------------------------------------------
# dashboard & students
# ----------------------------------------------------------------------------------------------------------------
@router.get("/mentor/dashboard")
def mentor_dashboard(s: Scope = Depends(_scope)):
    now = datetime.now()
    today = _today()
    ids = s.active_ids
    summaries = _summaries(s, ids)
    requests = _visible_requests(s)
    pending_att = [r for r in requests if r.get("request_type") == "attestation" and r.get("status") in att.OPEN]
    vivas = [r for r in requests if r.get("status") == "scheduled" and _is_upcoming(r.get("scheduled_at"), now)]
    viva_due = [r for r in requests if r.get("request_type") in ("walkthrough", "viva") and r.get("status") == "scheduled"
                and not _is_upcoming(r.get("scheduled_at"), now)]
    tasks = _rows_for("learning_tasks", ids)
    mentor_tasks = [t for t in tasks if t.get("mentor_id") == s.mid and t.get("status") in OPEN_TASK]
    submissions = [t for t in tasks if t.get("status") in lt.AWAITING_REVIEW]
    overdue = [t for t in tasks if t.get("status") in OPEN_TASK and t.get("due_date") and (_day(t["due_date"]) or "9999") < today]
    meetings = query_all("SELECT * FROM mentor_meetings WHERE mentor_id = $1 ORDER BY scheduled_at", [s.mid])
    upcoming_meetings = [m for m in meetings if m.get("status") == "scheduled" and _is_upcoming(m.get("scheduled_at"), now)]
    follow_ups = [m for m in meetings if m.get("follow_up_status") == "pending"]
    due_follow_ups = [m for m in follow_ups if (_day(m.get("follow_up_date")) or "9999") <= today]
    pending_eval = _pending_assessments(s)
    week_ago = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=7)
    activity = query_all(
        "SELECT id, action, target_type, target_id, details_json, created_at FROM audit_logs WHERE actor_id = $1 ORDER BY id DESC LIMIT 12",
        [s.user["id"]])
    completed_week = [a for a in activity if (_parse_dt(a.get("created_at")) or datetime.min) >= week_ago]
    names = {x["id"]: x["name"] for x in summaries}

    def item(kind, title, detail, page, filt, when=None, student_id=None, severity="normal"):
        return {"kind": kind, "title": title, "detail": detail, "page": page, "filter": filt, "when": when,
                "studentId": student_id, "severity": severity}

    actions = []
    actions += [item("attestation", f"Attestation: {r.get('skill_name') or r['title']}", r.get("student_name"), "attestation",
                     {"status": "pending", "requestId": r["id"]},
                     r.get("created_at"), r["student_id"]) for r in pending_att]
    actions += [item("assessment", f"Evaluate mock assessment #{a['id']}", names.get(a["student_id"]), "assessment",
                     {"status": "pending"}, a.get("created_at"), a["student_id"]) for a in pending_eval["mock_attempt"]]
    actions += [item("interview", f"Review mock interview #{x['id']}", names.get(x["student_id"]), "rubric",
                     {"status": "pending"}, x.get("created_at"), x["student_id"]) for x in pending_eval["interview_submission"]]
    actions += [item("submission", f"Review submission: {t['title']}", names.get(t["student_id"]), "tasks",
                     {"status": "review"}, t.get("submitted_at") or t.get("created_at"), t["student_id"]) for t in submissions]
    actions += [item("deadline", f"Missed deadline: {t['title']}", f"{names.get(t['student_id'])} • due {t.get('due_date')}", "tasks",
                     {"status": "overdue"}, t.get("due_date"), t["student_id"], "high") for t in overdue]
    actions += [item("viva", f"Upcoming {r.get('request_type')}: {r['title']}", f"{r.get('student_name')} • {r.get('scheduled_at')}",
                     "attestation" if r.get("request_type") == "attestation" else "walkthrough",
                     {"status": "scheduled", "requestId": r["id"]}, r.get("scheduled_at"), r["student_id"]) for r in vivas]
    actions += [item("viva", f"Evaluate {r.get('request_type')}: {r['title']}", f"{r.get('student_name')} • held {r.get('scheduled_at')}",
                     "walkthrough", {"status": "awaiting", "requestId": r["id"]}, r.get("scheduled_at"), r["student_id"], "high") for r in viva_due]
    actions += [item("follow_up", f"Follow-up due: {m['title']}", f"{names.get(m['student_id'])} • {m.get('follow_up_date')}",
                     "meetings", {"view": "followups"}, m.get("follow_up_date"), m["student_id"], "high") for m in due_follow_ups]
    actions += [item("declining", "Declining performance", f"{x['name']}: {x['previousAssessmentPct']}% → {x['latestAssessmentPct']}%",
                     "progress", {"filter": "declining"}, None, x["id"], "high") for x in summaries if x["declining"]]
    feedback_given = {f["student_id"] for f in query_all("SELECT student_id FROM mentor_feedback WHERE mentor_id = $1", [s.mid])}
    actions += [item("feedback", "Feedback pending", f"No feedback recorded yet for {x['name']}", "reports",
                     {"studentId": x["id"]}, None, x["id"]) for x in summaries if x["id"] not in feedback_given]

    recent = sorted(summaries, key=lambda x: _parse_dt(x["lastInteraction"]) or datetime.min, reverse=True)
    return {
        "mentor": _mentor_card(s),
        "kpis": {
            "totalAssigned": len(s.all_ids),
            "underMentorship": len(ids),
            "pendingAttestations": len(pending_att),
            "assessmentsAwaiting": len(pending_eval["mock_attempt"]) + len(pending_eval["interview_submission"]),
            "activeTasks": len(mentor_tasks),
            "submissionsAwaiting": len(submissions),
            "overdueTasks": len(overdue),
            "upcomingVivas": len(vivas),
            "upcomingMeetings": len(upcoming_meetings),
            "pendingFollowUps": len(follow_ups),
            "needsSupport": len([x for x in summaries if x["needsSupport"]]),
            "completedThisWeek": len(completed_week),
        },
        "recentStudents": recent[:8],
        "actionCentre": actions[:60],
        "upcoming": sorted(
            [{"type": "meeting", "id": m["id"], "title": m["title"], "studentName": names.get(m["student_id"]), "at": m["scheduled_at"]}
             for m in upcoming_meetings]
            + [{"type": r.get("request_type"), "id": r["id"], "title": r["title"], "studentName": r.get("student_name"), "at": r.get("scheduled_at")}
               for r in vivas],
            key=lambda x: _parse_dt(x["at"]) or datetime.max)[:8],
        "recentActivity": [{**a, "details": safe_json_parse(a.get("details_json"), {})} for a in activity],
    }


def _mentor_card(s: Scope) -> dict:
    m = s.mentor
    return {
        "id": m["id"], "name": m.get("name"), "email": m.get("email"), "mentorType": m.get("mentor_type"),
        "department": m.get("department"), "skills": safe_json_parse(m.get("skills_json"), []),
        "programmes": safe_json_parse(m.get("programmes_json"), []), "maxCapacity": m.get("max_capacity") or 15,
        "bio": m.get("bio"), "officeHours": m.get("office_hours"), "phone": m.get("phone"), "status": m.get("status"),
        "activeStudents": len(s.active_ids),
        "workloadPct": min(100, round(len(s.active_ids) * 100 / max(1, int(m.get("max_capacity") or 15)))),
        "capabilities": sorted(s.caps),
    }


@router.get("/mentor/students")
def my_students(include: str = Query("active"), s: Scope = Depends(_scope)):
    ids = s.all_ids if include == "all" else s.active_ids
    return {"students": _summaries(s, ids)}


@router.get("/mentor/students/{student_id}")
def student_detail(student_id: int, s: Scope = Depends(_scope)):
    """Everything about one allocated student, grouped by the sections of the mentor's student profile."""
    st = s.student(student_id, active=False)
    sid = st["id"]
    log_access(s.user, "STUDENT_RECORD_VIEWED", s.cid, "student", sid, student_id=sid, details={"via": "mentor"})
    user = query_one("SELECT name, email, phone FROM users WHERE id = $1", [st["user_id"]]) or {}
    summary = (_summaries(s, [sid]) or [{}])[0]
    skills = query_all("SELECT * FROM skills WHERE student_id = $1 ORDER BY name", [sid])
    evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1 ORDER BY id DESC", [sid])
    tasks = query_all("SELECT * FROM learning_tasks WHERE student_id = $1 ORDER BY id DESC", [sid])
    requests = [r for r in _visible_requests(s) if r["student_id"] == sid]
    evaluations = [{**e, "rubric": safe_json_parse(e.get("rubric_json"), {})} for e in query_all(
        "SELECT * FROM mentor_evaluations WHERE student_id = $1 AND mentor_id = $2 ORDER BY id DESC", [sid, s.mid])]
    eval_by = {(e["source_type"], e["source_id"]): e for e in evaluations}

    drives = {d["id"]: d for d in query_all("SELECT id, title, company_name FROM mock_drives WHERE college_id = $1", [s.cid])}
    attempts = []
    attempt_rows = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [sid])
    attempt_reviews = _reviews_by_attempt([a["id"] for a in attempt_rows])
    for a in attempt_rows:
        d = drives.get(a.get("mock_drive_id")) or {}
        review = (attempt_reviews.get(a["id"]) or [None])[-1]
        attempts.append({"id": a["id"], "createdAt": a.get("created_at"), "targetRole": a.get("target_role"), "driveTitle": d.get("title"),
                         "company": d.get("company_name"), "pct": _attempt_pct(a), "aptitude": [a.get("aptitude_score"), a.get("aptitude_total")],
                         "machine": [a.get("machine_score"), a.get("machine_total")], "interview": [a.get("interview_score"), a.get("interview_total")],
                         "weakTopics": safe_json_parse(a.get("weak_topics_json"), []), "proctoring": a.get("proctoring_status"),
                         "feedback": a.get("feedback"), "evaluation": eval_by.get(("mock_attempt", a["id"])),
                         "rounds": ev.machine_rounds(a),
                         "review": review and {k: review[k] for k in ("id", "version", "mentor_name", "mentor_score", "mentor_max", "mentor_pct",
                                                                      "final_result", "verdict", "strengths", "weaknesses", "created_at")}})

    tests = {t["id"]: t for t in query_all("SELECT id, title, target_role FROM mock_interview_tests WHERE college_id = $1", [s.cid])}
    interviews = []
    for x in query_all("SELECT * FROM mock_interview_submissions WHERE student_id = $1 ORDER BY id DESC", [sid]):
        ai = safe_json_parse(x.get("evaluation_json"), {}) or {}
        t = tests.get(x.get("test_id")) or {}
        interviews.append({"id": x["id"], "title": t.get("title"), "targetRole": t.get("target_role"), "status": x.get("status"),
                           "score": x.get("total_score"), "maxScore": x.get("max_score"), "createdAt": x.get("created_at"),
                           "aiVerdict": ai.get("readinessVerdict"), "aiFeedback": ai.get("overallFeedback"),
                           "strengths": ai.get("strengths") or [], "improvements": ai.get("improvements") or [],
                           "proctoring": ai.get("proctoringStatus"), "evaluation": eval_by.get(("interview_submission", x["id"]))})

    viva_attempts = _viva_attempts([sid])
    vivas = [{**_viva_session(r, viva_attempts, datetime.now()), "evaluation": eval_by.get(("viva", r["id"]))}
             for r in requests if r.get("request_type") in VIVA_TYPES]
    interview_reports = [_report_out(r) for r in query_all("SELECT * FROM interview_reviews WHERE student_id = $1 ORDER BY id", [sid])]
    for i, r in enumerate(interview_reports):
        prev = interview_reports[i - 1] if i else None
        r["trend"] = ev.trend(r.get("overall_pct"), prev and prev["overall_pct"])
        r["delta"] = ev.delta(r.get("overall_pct"), prev and prev["overall_pct"])
    attestations = [r for r in requests if r.get("request_type") == "attestation"]
    skill_names = {k["id"]: k["name"] for k in skills}
    att_events = att.events_by_request([r["id"] for r in attestations])
    for r in attestations:
        r["skillName"] = skill_names.get(r.get("skillId")) or r.get("skill_name")
        r["statusLabel"] = att.label(r.get("status"))
        r["history"] = list(reversed(att_events.get(r["id"], [])))
    gh_checks = query_all("SELECT * FROM github_verifications WHERE student_id = $1 ORDER BY id DESC", [sid])

    def ev_out(e):
        return {"id": e["id"], "type": e["type"], "title": e["title"], "sourceUrl": e.get("source_url"), "fileUrl": e.get("file_url"),
                "fileAvailable": file_available(e.get("file_url")), "status": e.get("status"), "verifierNote": e.get("verifier_note"), "verifiedBy": e.get("verified_by"),
                "linkedSkills": safe_json_parse(e.get("linked_skills_json"), []), "createdAt": e.get("created_at"),
                "analysis": safe_json_parse(e.get("github_analysis_json"), {}) if _is_github(e) else None}

    states: Dict[str, int] = {}
    for k in skills:
        states[k.get("state") or "Claimed"] = states.get(k.get("state") or "Claimed", 0) + 1
    ivs = query_all("SELECT * FROM student_interventions WHERE student_id = $1 ORDER BY id DESC", [sid])
    meetings = query_all("SELECT * FROM mentor_meetings WHERE student_id = $1 AND mentor_id = $2 ORDER BY scheduled_at DESC", [sid, s.mid])
    today = _today()
    task_status: Dict[str, int] = {}
    for tk in tasks:
        key = lt.stage(tk, today)
        task_status[key] = task_status.get(key, 0) + 1
    task_rows = tasks
    tasks = [{**t, "assignedByMe": t.get("mentor_id") == s.mid} for t in lt.serialize_many(tasks, today, lt.mentor_names_for(tasks))]

    return {
        "profile": {
            "id": sid, "name": user.get("name"), "email": user.get("email"), "phone": st.get("phone") or user.get("phone"),
            "rollNo": st.get("roll_no"), "branch": st.get("branch"), "batchYear": st.get("batch_year"),
            "academicYear": _academic_year(st.get("batch_year")), "cgpa": st.get("cgpa"), "backlogs": st.get("backlogs"),
            "twelfthPct": st.get("twelfth_pct"), "readiness": st.get("readiness_score"), "placementStatus": st.get("placement_status"),
            "placedCompany": st.get("placed_company"), "placedPackageLpa": st.get("placed_package_lpa"),
            "targetRoles": safe_json_parse(st.get("target_roles_json"), []),
            "githubUsername": st.get("github_username"), "githubProjectUrl": st.get("github_project_url"),
            "githubConnected": bool(st.get("github_connected")), "leetcodeUsername": st.get("leetcode_username"),
            "leetcodeSolved": st.get("leetcode_solved"), "profileCompleteness": st.get("profile_completeness"),
            "hasResume": bool(st.get("resume_text") or st.get("resume_file_url")),
        },
        "summary": summary,
        "allocations": [{**a, "history": safe_json_parse(a.get("history_json"), [])} for a in s.allocations if a["student_id"] == sid],
        "skills": skills,
        "attestations": attestations,
        "attempts": attempts,
        "interviews": interviews,
        "github": {"username": st.get("github_username"), "projectUrl": st.get("github_project_url"),
                   "connected": bool(st.get("github_connected")), "evidence": [ev_out(e) for e in evidence if _is_github(e)],
                   "verification": _gh_status(gh_checks, [e for e in evidence if _is_github(e)]),
                   "history": [{**c, "skills": safe_json_parse(c.get("skills_json"), [])} for c in gh_checks]},
        "otherEvidence": [ev_out(e) for e in evidence if not _is_github(e)],
        "tasks": tasks,
        "vivas": vivas,
        "vivaAttempts": viva_attempts,
        "interviewReports": list(reversed(interview_reports)),
        "progress": {
            "readiness": st.get("readiness_score"), "skillStates": states, "taskStatus": task_status,
            "tasks": lt.progress_summary(task_rows, today),
            "assessmentTrend": [{"id": a["id"], "at": a["createdAt"], "pct": a["pct"]} for a in reversed(attempts)],
            "interviewTrend": [{"id": i["id"], "at": i["createdAt"], "score": i["score"]} for i in reversed(interviews) if i["status"] == "evaluated"],
            "mentorAssessmentTrend": [{"id": a["id"], "at": a["createdAt"], "machinePct": a["pct"], "mentorPct": a["review"]["mentor_pct"]}
                                      for a in reversed(attempts) if a.get("review")],
            "interviewReportTrend": [{"id": r["id"], "at": r.get("interview_date") or r["created_at"], "pct": r["overall_pct"],
                                      "readiness": r["readiness"]} for r in interview_reports],
            "vivaTrend": [{"id": v["id"], "at": v["created_at"], "pct": v["score_pct"], "subject": v.get("subject_label"),
                           "attempt": v["attempt_no"], "outcome": v["outcome"]} for v in sorted(viva_attempts, key=lambda v: v["id"])],
            "interventions": [{**iv, "history": safe_json_parse(iv.get("history_json"), [])} for iv in ivs],
            "enrollments": query_all(
                """SELECT e.*, p.title AS programme_title, p.skill_area FROM mentor_programme_enrollments e
                   JOIN mentor_training_programmes p ON p.id = e.programme_id WHERE e.student_id = $1 AND p.mentor_id = $2""", [sid, s.mid]),
        },
        "feedback": query_all("SELECT * FROM mentor_feedback WHERE student_id = $1 AND mentor_id = $2 ORDER BY id DESC", [sid, s.mid]),
        "meetings": meetings,
        "evaluations": evaluations,
    }


# ----------------------------------------------------------------------------------------------------------------
# allocations
# ----------------------------------------------------------------------------------------------------------------
@router.get("/mentor/allocations")
def my_allocations(s: Scope = Depends(_scope)):
    studs = _students(s.all_ids)
    rows = []
    for a in s.allocations:
        st = studs.get(a["student_id"]) or {}
        rows.append({**a, "student_name": st.get("name"), "branch": st.get("branch"), "roll_no": st.get("roll_no"),
                     "readiness_score": st.get("readiness_score"),
                     "followUpOverdue": bool(a.get("status") == "active" and a.get("follow_up_date") and (_day(a["follow_up_date"]) or "9999") < _today())})
    return {"mentor": _mentor_card(s), "allocations": rows}


@router.put("/mentor/allocations/{alloc_id}")
@transactional
def update_allocation(alloc_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("mentorship")
    alloc = _own(s, "mentor_allocations", alloc_id)
    if body.get("status") not in (None, "", alloc.get("status")):
        raise HTTPException(status_code=403, detail="Allocation status is managed by the T&P cell. Use 'Request change' instead.")
    if alloc.get("status") not in ("active", "paused"):
        raise HTTPException(status_code=409, detail="This allocation has ended.")
    status = None
    follow = _valid_date(body.get("followUpDate"), "Follow-up date")
    notes = _clean(body.get("notes"))
    focus = _clean(body.get("skillFocus"), 200)
    query("""UPDATE mentor_allocations SET status = COALESCE($1, status), follow_up_date = COALESCE($2, follow_up_date),
             notes = COALESCE($3, notes), skill_focus = COALESCE($4, skill_focus) WHERE id = $5""",
          [status, follow, notes, focus, alloc["id"]])
    _audit(s.user, "MENTOR_ALLOCATION_UPDATED", s.cid, "mentor_allocation", alloc["id"],
           {"studentId": alloc["student_id"], "changes": _changes(alloc, {"follow_up_date": follow, "notes": notes, "skill_focus": focus})})
    return {"message": "Allocation updated."}


# ----------------------------------------------------------------------------------------------------------------
# mentorship tasks & submissions
# ----------------------------------------------------------------------------------------------------------------
def _task_in_scope(s: Scope, task_id: int, active: bool = True) -> dict:
    task = get_tenant_row(s.user, "learning_tasks", task_id)
    if task["student_id"] not in (s.active_ids if active else s.all_ids):
        raise HTTPException(status_code=404, detail="Not found.")
    return task


def _assignments(tasks: List[dict]) -> List[dict]:
    """Tasks this mentor assigned, grouped by assignment (one assignment can go to several students)."""
    groups: Dict[str, dict] = {}
    for t in tasks:
        if not t.get("assignedByMe"):
            continue
        key = t.get("group_key") or f"task-{t['id']}"
        g = groups.setdefault(key, {"key": key, "title": t["title"], "skillName": t.get("skill_name"), "taskType": t.get("task_type"),
                                    "priority": t.get("priority"), "dueDate": t.get("due_date"), "startDate": t.get("start_date"),
                                    "assignedAt": t.get("assigned_at") or t.get("created_at"), "taskIds": [], "students": 0,
                                    "counts": {k: 0 for k in ("pending", "in_progress", "submitted", "under_review",
                                                              "needs_revision", "completed", "overdue", "cancelled")}})
        g["taskIds"].append(t["id"])
        g["students"] += 1
        g["counts"][t["stage"]] = g["counts"].get(t["stage"], 0) + 1
    out = []
    for g in groups.values():
        live = g["students"] - g["counts"]["cancelled"]
        c = g["counts"]
        g["submittedPct"] = round((c["submitted"] + c["under_review"] + c["completed"]) * 100 / live) if live else 0
        g["completedPct"] = round(c["completed"] * 100 / live) if live else 0
        out.append(g)
    return sorted(out, key=lambda g: g["assignedAt"] or "", reverse=True)


@router.get("/mentor/tasks")
def list_tasks(s: Scope = Depends(_scope)):
    ids = s.all_ids
    studs = _students(ids)
    today = _today()
    rows = _rows_for("learning_tasks", ids)
    tasks = []
    for t in lt.serialize_many(rows, today, lt.mentor_names_for(rows)):
        tasks.append({**t, "student_name": (studs.get(t["student_id"]) or {}).get("name"),
                      "assignedByMe": t.get("mentor_id") == s.mid, "studentActive": t["student_id"] in s.active_ids})
    return {"tasks": tasks, "assignments": _assignments(tasks), "taskTypes": TASK_TYPES, "priorities": TASK_PRIORITIES,
            "statusLabels": lt.STATUS_LABELS}


@router.get("/mentor/tasks/{task_id}")
def task_detail(task_id: int, s: Scope = Depends(_scope)):
    task = _task_in_scope(s, task_id, active=False)
    out = lt.serialize_many([task], _today(), lt.mentor_names_for([task]))[0]
    out["student_name"] = (_students([task["student_id"]]).get(task["student_id"]) or {}).get("name")
    out["assignedByMe"] = task.get("mentor_id") == s.mid
    out["studentActive"] = task["student_id"] in s.active_ids
    return {"task": out}


@router.post("/mentor/task-resources", status_code=201)
async def upload_task_resource(file: UploadFile = File(...), s: Scope = Depends(_scope)):
    """Upload a reference file; attach the returned fileUrl as a resource of a task. Students of that task can open it."""
    s.need("mentorship")
    raw, ext = await read_validated_upload(file, EVIDENCE_TYPES)
    file_url = file_url_for(store_upload(raw, ext, UPLOAD_DIR))
    _audit(s.user, "MENTOR_TASK_RESOURCE_UPLOADED", s.cid, "file", file_url, {"name": file.filename, "bytes": len(raw)})
    return {"fileUrl": file_url, "fileName": (file.filename or "attachment")[:200], "message": "File uploaded."}


def _insert_task(s: Scope, st: dict, f: dict, group: str) -> dict:
    """Assign one task to one student: row, history event, notification and audit entry."""
    now = _now_iso()
    row = query_one(
        """INSERT INTO learning_tasks (student_id, college_id, skill_name, title, description, task_type, due_date, status,
               assigned_by, mentor_id, priority, expected_outcomes, resources_json, start_date, assigned_at, attempt_count,
               group_key, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10,$11,$12,$13,$14,0,$15,$14) RETURNING *""",
        [st["id"], s.cid, f["skill"], f["title"], f["description"], f["task_type"], f["due"], s.user["id"], s.mid, f["priority"],
         f["outcomes"], lt.dumps_resources(f["resources"]), f["start"], now, group])
    lt.record_event(row, s.user, "assigned", None, "pending", f"Due {f['due']}" + (f", start {f['start']}" if f["start"] else ""))
    _notify(st["id"], s.cid, f"New mentorship task: {f['title']}",
            f"{s.user['name']} assigned you \"{f['title']}\" ({f['skill']}). Deadline: {f['due']}.")
    _audit(s.user, "MENTOR_TASK_ASSIGNED", s.cid, "learning_task", row["id"], {"studentId": st["id"], "title": f["title"], "group": group})
    return row


@router.post("/mentor/tasks", status_code=201)
@transactional
def create_task(body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("mentorship")
    student_ids = body.get("studentIds") or ([body["studentId"]] if body.get("studentId") else [])
    if not student_ids:
        raise HTTPException(status_code=400, detail="Choose at least one student.")
    students = [s.student(x) for x in dict.fromkeys(student_ids)]
    title = _require_text(body, "title", "Title")
    skill = _require_text(body, "skillName", "Skill / competency", 120)
    desc = _require_text(body, "description", "Instructions", 6000)
    outcomes = _clean(body.get("expectedOutcomes"), 3000)
    task_type = _choice(body.get("taskType"), TASK_TYPES, "taskType", "practice")
    priority = _choice(body.get("priority"), TASK_PRIORITIES, "priority", "Medium")
    due = _valid_date(body.get("dueDate"), "Submission deadline", required=True)
    start = _valid_date(body.get("startDate"), "Start date")
    if start and (_day(start) or "") > (_day(due) or ""):
        raise HTTPException(status_code=400, detail="The start date must be on or before the submission deadline.")
    if (_day(due) or "") < _today():
        raise HTTPException(status_code=400, detail="The submission deadline cannot be in the past.")
    resources = lt.clean_resources(body.get("resources"))
    group = uuid.uuid4().hex
    fields = {"title": title, "skill": skill, "description": desc, "outcomes": outcomes, "task_type": task_type,
              "priority": priority, "due": due, "start": start, "resources": resources}
    created = [_insert_task(s, st, fields, group) for st in students]
    return {"message": f"Task assigned to {len(created)} student(s).", "tasks": created, "groupKey": group}


@router.put("/mentor/tasks/{task_id}")
@transactional
def update_task(task_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("mentorship")
    task = _task_in_scope(s, task_id)
    if task.get("mentor_id") != s.mid:
        raise HTTPException(status_code=404, detail="Not found.")
    action = body.get("status")
    if action not in (None, "", "cancelled", "reopen"):
        raise HTTPException(status_code=400, detail="Task status follows the student's work and your review; you can only cancel or reopen a task.")
    old = task.get("status")
    if action == "cancelled":
        if old in ("completed", "cancelled"):
            raise HTTPException(status_code=409, detail=f"A {lt.STATUS_LABELS.get(old, old).lower()} task cannot be cancelled.")
        reason = _clean(body.get("reason"), 500)
        query("UPDATE learning_tasks SET status = 'cancelled', updated_at = $1 WHERE id = $2", [_now_iso(), task_id])
        lt.record_event(task, s.user, "cancelled", old, "cancelled", reason)
        _notify(task["student_id"], s.cid, f"Task cancelled: {task['title']}", reason or f"{s.user['name']} cancelled this task.", "warning")
        _audit(s.user, "MENTOR_TASK_CANCELLED", s.cid, "learning_task", task_id,
               {"studentId": task["student_id"], "reason": reason, "status": {"from": old, "to": "cancelled"}})
        return {"message": "Task cancelled."}
    if action == "reopen":
        if old != "cancelled":
            raise HTTPException(status_code=409, detail="Only a cancelled task can be reopened.")
        due = _valid_date(body.get("dueDate"), "Submission deadline") or task.get("due_date")
        if (_day(due) or "") < _today():
            raise HTTPException(status_code=400, detail="Set a new deadline in the future to reopen this task.")
        new = "needs_revision" if int(task.get("attempt_count") or 0) else "pending"
        query("UPDATE learning_tasks SET status = $1, due_date = $2, updated_at = $3 WHERE id = $4", [new, due, _now_iso(), task_id])
        lt.record_event(task, s.user, "reopened", old, new, f"Due {due}")
        _notify(task["student_id"], s.cid, f"Task reopened: {task['title']}", f"New deadline: {due}.")
        _audit(s.user, "MENTOR_TASK_REOPENED", s.cid, "learning_task", task_id,
               {"studentId": task["student_id"], "status": {"from": old, "to": new}, "dueDate": {"from": task.get("due_date"), "to": due}})
        return {"message": "Task reopened."}

    if old in ("completed", "cancelled"):
        raise HTTPException(status_code=409, detail="Completed and cancelled tasks cannot be edited.")
    due = _valid_date(body.get("dueDate"), "Submission deadline")
    start = _valid_date(body.get("startDate"), "Start date")
    resources = lt.clean_resources(body["resources"]) if "resources" in body else None
    query("""UPDATE learning_tasks SET title = COALESCE($1, title), description = COALESCE($2, description),
             due_date = COALESCE($3, due_date), priority = COALESCE($4, priority), skill_name = COALESCE($5, skill_name),
             expected_outcomes = COALESCE($6, expected_outcomes), resources_json = COALESCE($7, resources_json),
             start_date = COALESCE($8, start_date), updated_at = $9 WHERE id = $10""",
          [_clean(body.get("title"), 300), _clean(body.get("description"), 6000), due,
           _choice(body.get("priority"), TASK_PRIORITIES, "priority"), _clean(body.get("skillName"), 120),
           _clean(body.get("expectedOutcomes"), 3000), lt.dumps_resources(resources) if resources is not None else None,
           start, _now_iso(), task_id])
    if due and _day(due) != _day(task.get("due_date")):
        lt.record_event(task, s.user, "deadline_changed", old, old, f"{task.get('due_date')} → {due}")
        _notify(task["student_id"], s.cid, f"Deadline changed: {task['title']}", f"The new submission deadline is {due}.")
    changed = [k for k in ("title", "description", "priority", "skillName", "expectedOutcomes", "resources", "startDate") if k in body]
    if changed:
        lt.record_event(task, s.user, "updated", old, old, ", ".join(changed))
    _audit(s.user, "MENTOR_TASK_UPDATED", s.cid, "learning_task", task_id,
           {"studentId": task["student_id"], "fields": changed + (["dueDate"] if due else []),
            "changes": _changes(task, {"title": _clean(body.get("title"), 300), "description": _clean(body.get("description"), 6000),
                                       "due_date": due, "priority": _choice(body.get("priority"), TASK_PRIORITIES, "priority"),
                                       "skill_name": _clean(body.get("skillName"), 120), "expected_outcomes": _clean(body.get("expectedOutcomes"), 3000),
                                       "start_date": start, "resources_json": lt.dumps_resources(resources) if resources is not None else None})})
    return {"message": "Task updated."}


def _reviewable(s: Scope, task: dict) -> dict:
    """Another mentor's task is reviewed by that mentor; self-directed tasks (no mentor) by any active mentor of the student."""
    if task.get("mentor_id") not in (None, s.mid):
        raise HTTPException(status_code=403, detail="This task was assigned by another mentor, who reviews it.")
    return task


@router.post("/mentor/tasks/{task_id}/start-review")
@transactional
def start_review(task_id: int, s: Scope = Depends(_scope)):
    """Move a submission to Under Review so the student sees that their mentor is looking at it."""
    s.need("mentorship")
    task = _reviewable(s, _task_in_scope(s, task_id))
    if task.get("status") == "under_review":
        return {"message": "Already under review."}
    if task.get("status") != "submitted":
        raise HTTPException(status_code=409, detail="Only submitted work can be reviewed.")
    sub = lt.ensure_current_submission(task)
    now = _now_iso()
    query("UPDATE learning_tasks SET status = 'under_review', updated_at = $1 WHERE id = $2 AND status = 'submitted'", [now, task_id])
    if sub:
        query("UPDATE learning_task_submissions SET status = 'under_review', review_started_at = $1, reviewer_id = $2, reviewer_name = $3 WHERE id = $4",
              [now, s.user["id"], s.user["name"], sub["id"]])
    _audit(s.user, "MENTOR_TASK_REVIEW_STARTED", s.cid, "learning_task", task_id,
           {"studentId": task["student_id"], "status": {"from": "submitted", "to": "under_review"}, "attempt": sub and sub.get("attempt_no")})
    lt.record_event(task, s.user, "review_started", "submitted", "under_review", None, sub and sub["id"])
    _notify(task["student_id"], s.cid, f"Under review: {task['title']}", f"{s.user['name']} is reviewing your submission.")
    return {"message": "Marked as under review."}


@router.post("/mentor/tasks/{task_id}/review")
@transactional
def review_task(task_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("mentorship")
    task = _reviewable(s, _task_in_scope(s, task_id))
    decision = _choice(body.get("decision"), ("approve", "revise"), "decision")
    if not decision:
        raise HTTPException(status_code=400, detail="decision is required.")
    if task.get("status") not in lt.AWAITING_REVIEW:
        raise HTTPException(status_code=409, detail="Only submitted work can be reviewed.")
    feedback = _clean(body.get("feedback"), 4000)
    corrections = _clean(body.get("corrections"), 4000)
    if decision == "revise" and not (feedback or corrections):
        raise HTTPException(status_code=400, detail="Explain what needs to change when requesting a resubmission.")
    score = _int(body.get("score"), "score", 0, 100)
    new_status = "completed" if decision == "approve" else "needs_revision"
    due = _valid_date(body.get("newDueDate"), "New deadline") if decision == "revise" else None
    if due and (_day(due) or "") < _today():
        raise HTTPException(status_code=400, detail="The new deadline cannot be in the past.")
    now = _now_iso()
    sub = lt.ensure_current_submission(task)
    if sub:
        query("""UPDATE learning_task_submissions SET status = $1, decision = $2, feedback = $3, corrections = $4, score = $5,
                 reviewed_at = $6, reviewer_id = $7, reviewer_name = $8, review_started_at = COALESCE(review_started_at, $6) WHERE id = $9""",
              ["approved" if decision == "approve" else "revision_requested", decision, feedback, corrections, score, now,
               s.user["id"], s.user["name"], sub["id"]])
    review_text = "\n\n".join(x for x in (feedback, f"Corrections:\n{corrections}" if corrections else None) if x)
    query("""UPDATE learning_tasks SET status = $1, reviewer_feedback = $2, score = $3, reviewed_at = $4, completed_at = $5,
             due_date = COALESCE($6, due_date), updated_at = $4 WHERE id = $7""",
          [new_status, review_text or None, score, now, now if decision == "approve" else None, due, task_id])
    lt.record_event(task, s.user, "approved" if decision == "approve" else "revision_requested", task["status"], new_status,
                    (f"Score {score}/100. " if score is not None else "") + (feedback or corrections or "") + (f" New deadline {due}." if due else ""),
                    sub and sub["id"])
    if decision == "approve":
        skill = query_one("SELECT * FROM skills WHERE student_id = $1 AND LOWER(name) = LOWER($2)", [task["student_id"], task["skill_name"]])
        if skill and skill.get("state") == "Claimed":
            query("UPDATE skills SET state = 'Evidence-linked', explanation = $1 WHERE id = $2",
                  [f"Mentor-reviewed task \"{task['title']}\" completed.", skill["id"]])
    _notify(task["student_id"], s.cid, f"Task {'approved' if decision == 'approve' else 'needs corrections'}: {task['title']}",
            (feedback or corrections or f"{s.user['name']} approved your submission.") + (f" New deadline: {due}." if due else ""),
            "success" if decision == "approve" else "warning")
    _audit(s.user, "MENTOR_TASK_APPROVED" if decision == "approve" else "MENTOR_TASK_RETURNED", s.cid, "learning_task", task_id,
           {"studentId": task["student_id"], "score": {"from": task.get("score"), "to": score}, "attempt": sub and sub.get("attempt_no"),
            "status": {"from": task["status"], "to": new_status}, "dueDate": {"from": task.get("due_date"), "to": due} if due else None})
    return {"message": "Submission approved — task completed." if decision == "approve" else "Returned to the student for resubmission."}


# ----------------------------------------------------------------------------------------------------------------
# learning & training programmes
# ----------------------------------------------------------------------------------------------------------------
def _refresh_programme(programme_id: int):
    rows = query_all("SELECT status, progress FROM mentor_programme_enrollments WHERE programme_id = $1 AND status != 'dropped'", [programme_id])
    rate = round(sum(int(r.get("progress") or 0) for r in rows) / len(rows)) if rows else 0
    query("UPDATE mentor_training_programmes SET participants_count = $1, completion_rate = $2 WHERE id = $3", [len(rows), rate, programme_id])


@router.get("/mentor/learning")
def learning_overview(s: Scope = Depends(_scope)):
    programmes = query_all("SELECT * FROM mentor_training_programmes WHERE mentor_id = $1 ORDER BY id DESC", [s.mid])
    studs = _students(s.all_ids)
    enrol = []
    if programmes:
        ph, pids = _in([p["id"] for p in programmes])
        enrol = query_all(f"SELECT * FROM mentor_programme_enrollments WHERE programme_id IN ({ph}) ORDER BY id", pids)
    for p in programmes:
        p["enrollments"] = [{**e, "student_name": (studs.get(e["student_id"]) or {}).get("name")} for e in enrol if e["programme_id"] == p["id"]]
    tasks = _rows_for("learning_tasks", s.active_ids)
    plans = []
    for sid in s.active_ids:
        own = [t for t in tasks if t["student_id"] == sid]
        plans.append({
            "studentId": sid, "studentName": (studs.get(sid) or {}).get("name"),
            "selfDirected": len([t for t in own if not t.get("mentor_id")]),
            "mentorAssigned": len([t for t in own if t.get("mentor_id")]),
            "completed": len([t for t in own if t.get("status") == "completed"]),
            "total": len(own),
            "skills": sorted({t["skill_name"] for t in own if t.get("status") != "completed"}),
        })
    return {"programmes": programmes, "learningPlans": plans}


@router.post("/mentor/programmes", status_code=201)
@transactional
def create_programme(body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("training")
    title = _require_text(body, "title", "Programme title")
    start = _valid_date(body.get("scheduledDate"), "Start date", required=True)
    end = _valid_date(body.get("endDate"), "End date")
    if end and _parse_dt(end) < _parse_dt(start):
        raise HTTPException(status_code=400, detail="End date cannot be before the start date.")
    row = query_one(
        """INSERT INTO mentor_training_programmes (college_id, mentor_id, title, skill_area, scheduled_date, end_date, status,
               participants_count, completion_rate, description, mode) VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,$8,$9) RETURNING *""",
        [s.cid, s.mid, title, _clean(body.get("skillArea"), 200), start, end,
         _choice(body.get("status"), PROGRAMME_STATUSES, "status", "planned"), _clean(body.get("description")),
         _clean(body.get("mode"), 40) or "Online"])
    _audit(s.user, "MENTOR_PROGRAMME_CREATED", s.cid, "mentor_programme", row["id"], {"title": title})
    for sid in body.get("studentIds") or []:
        _enrol(s, row["id"], sid)
    _refresh_programme(row["id"])
    return {"programme": row}


@router.put("/mentor/programmes/{programme_id}")
@transactional
def update_programme(programme_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("training")
    p = _own(s, "mentor_training_programmes", programme_id)
    query("""UPDATE mentor_training_programmes SET title = COALESCE($1, title), skill_area = COALESCE($2, skill_area),
             scheduled_date = COALESCE($3, scheduled_date), end_date = COALESCE($4, end_date), status = COALESCE($5, status),
             description = COALESCE($6, description), mode = COALESCE($7, mode) WHERE id = $8""",
          [_clean(body.get("title"), 300), _clean(body.get("skillArea"), 200), _valid_date(body.get("scheduledDate"), "Start date"),
           _valid_date(body.get("endDate"), "End date"), _choice(body.get("status"), PROGRAMME_STATUSES, "status"),
           _clean(body.get("description")), _clean(body.get("mode"), 40), p["id"]])
    _audit(s.user, "MENTOR_PROGRAMME_UPDATED", s.cid, "mentor_programme", p["id"], {"status": body.get("status")})
    return {"message": "Programme updated."}


def _enrol(s: Scope, programme_id: int, student_id: Any):
    st = s.student(student_id)
    if query_one("SELECT id FROM mentor_programme_enrollments WHERE programme_id = $1 AND student_id = $2", [programme_id, st["id"]]):
        return False
    now = _now_iso()
    query("""INSERT INTO mentor_programme_enrollments (college_id, programme_id, student_id, status, progress, created_at, updated_at)
             VALUES ($1,$2,$3,'enrolled',0,$4,$4)""", [s.cid, programme_id, st["id"], now])
    return True


@router.post("/mentor/programmes/{programme_id}/enrollments", status_code=201)
@transactional
def enrol_students(programme_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("training")
    p = _own(s, "mentor_training_programmes", programme_id)
    ids = body.get("studentIds") or []
    if not ids:
        raise HTTPException(status_code=400, detail="Choose at least one student.")
    added = sum(1 for sid in ids if _enrol(s, p["id"], sid))
    for sid in ids:
        _notify(int(sid), s.cid, f"Enrolled in {p['title']}", f"{s.user['name']} enrolled you in the training programme \"{p['title']}\".")
    _refresh_programme(p["id"])
    _audit(s.user, "MENTOR_PROGRAMME_ENROLLED", s.cid, "mentor_programme", p["id"], {"studentIds": ids})
    return {"message": f"{added} student(s) enrolled."}


@router.put("/mentor/enrollments/{enrollment_id}")
@transactional
def update_enrollment(enrollment_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("training")
    e = get_tenant_row(s.user, "mentor_programme_enrollments", enrollment_id)
    _own(s, "mentor_training_programmes", e["programme_id"])
    status = _choice(body.get("status"), ENROLLMENT_STATUSES, "status")
    progress = _int(body.get("progress"), "progress", 0, 100)
    if status == "completed":
        progress = 100
    query("""UPDATE mentor_programme_enrollments SET status = COALESCE($1, status), progress = COALESCE($2, progress),
             notes = COALESCE($3, notes), updated_at = $4 WHERE id = $5""",
          [status, progress, _clean(body.get("notes")), _now_iso(), e["id"]])
    _refresh_programme(e["programme_id"])
    _audit(s.user, "MENTOR_ENROLLMENT_UPDATED", s.cid, "programme_enrollment", e["id"], {"status": status, "progress": progress})
    return {"message": "Progress updated."}


# ----------------------------------------------------------------------------------------------------------------
# progress tracking & interventions
# ----------------------------------------------------------------------------------------------------------------
def _fresh_readiness(st: dict) -> int:
    """Recompute the canonical readiness score from the student's records (stores it, and a history snapshot, if it changed)."""
    from ..services.consistency import compute_canonical_readiness

    sid = st["id"]
    return compute_canonical_readiness(
        st, query_all("SELECT * FROM skills WHERE student_id = $1", [sid]), query_all("SELECT * FROM evidence_items WHERE student_id = $1", [sid]),
        query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [sid]), persist=True)


def _mentorship_start(s: Scope, sid: int) -> Optional[str]:
    starts = [a.get("started_at") or a.get("created_at") for a in s.allocations if a["student_id"] == sid]
    starts = [str(x) for x in starts if x]
    return min(starts) if starts else None


def _task_window(tasks: List[dict]) -> dict:
    summary = lt.progress_summary(tasks, _today()) if tasks else {}
    live = [t for t in tasks if t.get("status") != "cancelled"]
    return {"total": len(live), "completed": len([t for t in live if t.get("status") == "completed"]),
            "completionPct": pg.task_completion(tasks), "onTimePct": summary.get("onTimePct")}


def _progress_comparisons(s: Scope, sid: int, readiness: float) -> dict:
    """Before/after figures for one student, all from stored records."""
    start = _mentorship_start(s, sid)
    snaps = pg.snapshots(sid)
    tasks = query_all("SELECT * FROM learning_tasks WHERE student_id = $1", [sid])
    attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id", [sid])
    split_tasks = pg.split_by(tasks, start, lambda t: str(t.get("assigned_at") or t.get("created_at") or ""))
    split_att = pg.split_by(attempts, start, lambda a: str(a.get("created_at") or ""))
    before_tasks, after_tasks = _task_window(split_tasks["before"]), _task_window(split_tasks["after"])
    before_avg = pg._avg([ev.machine_overall(a)["pct"] for a in split_att["before"]])
    after_avg = pg._avg([ev.machine_overall(a)["pct"] for a in split_att["after"]])
    current_skills = (pg.metrics(sid) or {}).get("skills", {})
    base = pg.baseline_snapshot(snaps, start)
    competencies = pg.competency_comparison(base["skills"] if base else None, current_skills)
    return {
        "mentorshipStart": start,
        "readiness": pg.readiness_comparison(snaps, readiness, start),
        "competencies": {"baselineAt": base and base["created_at"], "baselineLabel": base and base["sourceLabel"], "items": competencies,
                         "counts": {k: len([c for c in competencies if c["change"] == k]) for k in ("improved", "declined", "unchanged", "new")}},
        "assessments": {
            "machine": pg.series_comparison([ev.machine_overall(a)["pct"] for a in attempts]),
            "beforeAfterMentorship": pg.compare(after_avg, before_avg, beforeCount=len(split_att["before"]), afterCount=len(split_att["after"])),
        },
        "tasks": {"before": before_tasks, "after": after_tasks,
                  "completion": pg.compare(after_tasks["completionPct"], before_tasks["completionPct"]),
                  "onTime": pg.compare(after_tasks["onTimePct"], before_tasks["onTimePct"])},
        "snapshots": len(snaps),
    }


@router.get("/mentor/progress")
def progress_overview(s: Scope = Depends(_scope)):
    ids = s.active_ids
    for sid in ids:
        st = query_one("SELECT * FROM student_profiles WHERE id = $1", [sid])
        if st:
            _fresh_readiness(st)
            pg.capture(sid, "progress_review")
    interventions = _rows_for("student_interventions", ids)
    studs = _students(ids)
    attempts = _rows_for("mock_attempts", ids, order="id")
    trend = {sid: [{"id": a["id"], "at": a.get("created_at"), "pct": _attempt_pct(a)} for a in attempts if a["student_id"] == sid] for sid in ids}
    today = _today()
    students = []
    for x in _summaries(s, ids):
        comp = _progress_comparisons(s, x["id"], x["readiness"])
        students.append({**x, "assessmentTrend": trend.get(x["id"], []), "readinessChange": comp["readiness"]["previous"],
                         "readinessSinceMentorship": comp["readiness"]["sinceMentorship"],
                         "assessmentChange": comp["assessments"]["machine"].get("firstVsLatest"),
                         "taskCompletionChange": comp["tasks"]["completion"], "competencyCounts": comp["competencies"]["counts"],
                         "mentorshipStart": comp["mentorshipStart"]})
    return {
        "students": students,
        "interventions": [_intervention_out(iv, studs, today, s) for iv in interventions],
        "statuses": INTERVENTION_STATUSES, "priorities": ("Low", "Medium", "High"),
    }


def _intervention_out(iv: dict, studs: Dict[int, dict], today: str, s: Scope) -> dict:
    return {**{k: v for k, v in iv.items() if k != "history_json"}, "student_name": (studs.get(iv["student_id"]) or {}).get("name"),
            "history": safe_json_parse(iv.get("history_json"), []) or [],
            "readinessChange": pg.compare(iv.get("readiness_after"), iv.get("readiness_before")) if iv.get("readiness_after") is not None else None,
            "overdue": bool(iv.get("follow_up_date") and (_day(iv["follow_up_date"]) or "9999") < today and iv.get("status") != "Completed"),
            "mine": iv.get("mentor_id") == s.mid}


@router.get("/mentor/progress/{student_id}")
def student_progress(student_id: int, s: Scope = Depends(_scope)):
    st = s.student(student_id, active=False)
    sid = st["id"]
    readiness = _fresh_readiness(st) if sid in s.active_ids else int(st.get("readiness_score") or 0)
    pg.capture(sid, "progress_review")
    user = query_one("SELECT name, email FROM users WHERE id = $1", [st["user_id"]]) or {}
    summary = (_summaries(s, [sid]) or [{}])[0]
    today = _today()
    skills = query_all("SELECT * FROM skills WHERE student_id = $1 ORDER BY name", [sid])
    tasks = query_all("SELECT * FROM learning_tasks WHERE student_id = $1 ORDER BY id DESC", [sid])
    attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id", [sid])
    reviews = _reviews_by_attempt([a["id"] for a in attempts])
    drives = {d["id"]: d["title"] for d in query_all("SELECT id, title FROM mock_drives WHERE college_id = $1", [s.cid])}
    requests = [r for r in _visible_requests(s) if r["student_id"] == sid]
    meetings = query_all("SELECT * FROM mentor_meetings WHERE student_id = $1 AND mentor_id = $2 ORDER BY scheduled_at DESC", [sid, s.mid])
    feedback = query_all("SELECT * FROM mentor_feedback WHERE student_id = $1 AND mentor_id = $2 ORDER BY id DESC", [sid, s.mid])
    interventions = query_all("SELECT * FROM student_interventions WHERE student_id = $1 ORDER BY id DESC", [sid])
    late = query_one("SELECT COUNT(*) AS n FROM learning_task_submissions WHERE student_id = $1 AND late = TRUE", [sid]) or {}
    reports = query_all("SELECT id, title, overall_pct, readiness, interview_date, created_at FROM interview_reviews WHERE student_id = $1 ORDER BY id", [sid])
    vivas = query_all("SELECT id, subject_label, attempt_no, score_pct, outcome, created_at FROM viva_evaluations WHERE student_id = $1 ORDER BY id", [sid])
    att_events = query_all("""SELECT ae.created_at, ae.event, ae.proficiency_level, mr.skill_name FROM attestation_events ae
                              JOIN mentor_requests mr ON mr.id = ae.request_id WHERE ae.student_id = $1 AND ae.proficiency_level IS NOT NULL
                              ORDER BY ae.id""", [sid])
    assessments = []
    for a in attempts:
        latest_review = (reviews.get(a["id"]) or [None])[-1]
        assessments.append({"id": a["id"], "at": a.get("created_at"), "driveTitle": drives.get(a.get("mock_drive_id")),
                            "machinePct": ev.machine_overall(a)["pct"], "mentorPct": latest_review and latest_review["mentor_pct"],
                            "finalResult": latest_review and latest_review["final_result"]})
    comparisons = _progress_comparisons(s, sid, readiness)
    comparisons["assessments"]["mentor"] = pg.series_comparison([a["mentorPct"] for a in assessments])
    comparisons["interviews"] = pg.series_comparison([r["overall_pct"] for r in reports])
    comparisons["proficiencyEvents"] = att_events
    snaps = pg.snapshots(sid)
    open_tasks = [t for t in tasks if t.get("status") in OPEN_TASK]
    return {
        "student": {"id": sid, "name": user.get("name"), "email": user.get("email"), "branch": st.get("branch"), "rollNo": st.get("roll_no"),
                    "cgpa": st.get("cgpa"), "backlogs": st.get("backlogs"), "active": sid in s.active_ids},
        "summary": summary,
        "current": {
            "readiness": readiness,
            "readinessComponents": snaps[-1]["components"] if snaps and snaps[-1]["components"] else None,
            "verifiedSkills": [{"name": k["name"], "proficiency": k.get("proficiency_level"), "verifiedBy": k.get("verified_by"),
                                "verifiedAt": k.get("verified_at"), "expiresAt": k.get("expires_at")} for k in skills if k.get("state") == "Verified"],
            "pendingVerifications": [{"name": k["name"], "state": k.get("state")} for k in skills if k.get("state") in PENDING_SKILL_STATES],
            "openAttestations": [{"id": r["id"], "skill": r.get("skill_name") or r["title"], "status": att.label(r.get("status"))}
                                 for r in requests if r.get("request_type") == "attestation" and r.get("status") in att.OPEN],
            "assessments": assessments,
            "tasks": lt.progress_summary(tasks, today),
            "pendingSubmissions": [{"id": t["id"], "title": t["title"], "submittedAt": t.get("submitted_at")} for t in tasks if t.get("status") in lt.AWAITING_REVIEW],
            "missedDeadlines": [{"id": t["id"], "title": t["title"], "dueDate": t.get("due_date")} for t in open_tasks
                                if t.get("due_date") and (_day(t["due_date"]) or "9999") < today],
            "lateSubmissions": int(late.get("n") or 0),
            "activity": {
                "meetingsCompleted": len([m for m in meetings if m.get("status") == "completed"]),
                "meetingsScheduled": len([m for m in meetings if m.get("status") == "scheduled"]),
                "meetingsMissed": len([m for m in meetings if m.get("status") == "missed"]),
                "lastMeeting": next((m.get("scheduled_at") for m in meetings if m.get("status") == "completed"), None),
                "pendingFollowUps": len([m for m in meetings if m.get("follow_up_status") == "pending"]),
                "feedbackGiven": len(feedback),
                "tasksAssigned": len([t for t in tasks if t.get("mentor_id") == s.mid]),
                "vivaAttempts": len(vivas), "assessmentReviews": sum(len(v) for v in reviews.values()), "interviewReports": len(reports),
                "lastInteraction": summary.get("lastInteraction"),
            },
            "interventions": [_intervention_out(iv, {sid: {"name": user.get("name")}}, today, s) for iv in interventions],
            "feedback": feedback,
            "interviewReports": reports,
            "vivaAttempts": vivas,
        },
        "comparisons": comparisons,
        "history": [{"at": x["created_at"], "readiness": x["readiness"], "verified": x["verified_skills"], "pending": x["pending_skills"],
                     "assessmentPct": x["assessment_pct"], "taskCompletionPct": x["task_completion_pct"], "source": x["sourceLabel"]} for x in snaps],
        "statuses": INTERVENTION_STATUSES,
    }


def _iv_history(iv: Optional[dict], user: dict, status: str, note: str, changes: Optional[dict] = None) -> str:
    hist = safe_json_parse((iv or {}).get("history_json"), []) or []
    hist.append({"at": _now_iso(), "by": user["name"], "status": status, "note": note, **({"changes": changes} if changes else {})})
    return json.dumps(hist)


@router.post("/mentor/interventions", status_code=201)
@transactional
def create_intervention(body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("mentorship")
    st = s.student(body.get("studentId"))
    reason = _require_text(body, "reason", "Reason for intervention", 300)
    gaps = _require_text(body, "learningGaps", "Identified learning gaps", 3000)
    plan = _require_text(body, "actionPlan", "Recommended actions", 3000)
    follow = _valid_date(body.get("followUpDate"), "Follow-up date", required=True)
    if (_day(follow) or "") < _today():
        raise HTTPException(status_code=400, detail="The follow-up date cannot be in the past.")
    priority = _choice(body.get("priority"), ("Low", "Medium", "High"), "priority", "Medium")
    status = _choice(body.get("status"), ("Pending", "In Progress"), "status", "Pending")
    if query_one("SELECT id FROM student_interventions WHERE student_id = $1 AND mentor_id = $2 AND status <> 'Completed' AND reason = $3",
                 [st["id"], s.mid, reason]):
        raise HTTPException(status_code=409, detail="You already have an open intervention with this reason for the student.")
    verified = len(query_all("SELECT id FROM skills WHERE student_id = $1 AND state = 'Verified'", [st["id"]]))
    readiness = _fresh_readiness(st)
    row = query_one(
        """INSERT INTO student_interventions (college_id, student_id, mentor_id, reason, status, priority, follow_up_date,
               readiness_before, skills_before_count, action_plan, learning_gaps, observations, history_json, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *""",
        [s.cid, st["id"], s.mid, reason, status, priority, follow, float(readiness), verified, plan, gaps,
         _clean(body.get("observations"), 4000), _iv_history(None, s.user, status, "Intervention opened by mentor"), s.user["id"]])
    _audit(s.user, "INTERVENTION_CREATED", s.cid, "student_intervention", row["id"],
           {"studentId": st["id"], "priority": priority, "status": status, "reason": reason, "followUpDate": follow})
    return {"intervention": row, "message": "Intervention recorded."}


@router.put("/mentor/interventions/{intervention_id}")
@transactional
def update_intervention(intervention_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("mentorship")
    iv = get_tenant_row(s.user, "student_interventions", intervention_id)
    if iv["student_id"] not in s.active_ids:
        raise HTTPException(status_code=404, detail="Not found.")
    if iv.get("mentor_id") not in (None, s.mid):
        raise HTTPException(status_code=403, detail="This intervention is managed by another mentor.")
    if iv.get("status") == "Completed":
        raise HTTPException(status_code=409, detail="This intervention is closed. Open a new one if support is needed again.")
    status = _choice(body.get("status"), INTERVENTION_STATUSES, "status", iv.get("status"))
    note = _clean(body.get("outcomeNotes"), 4000)
    if status == "Completed" and not note:
        raise HTTPException(status_code=400, detail="Record the outcome before closing the intervention.")
    follow = _valid_date(body.get("followUpDate"), "Follow-up date")
    gaps, plan, obs = _clean(body.get("learningGaps"), 3000), _clean(body.get("actionPlan"), 3000), _clean(body.get("observations"), 4000)
    changes = {k: v for k, v in (("status", status if status != iv.get("status") else None), ("followUpDate", follow if follow != iv.get("follow_up_date") else None),
                                 ("learningGaps", gaps if gaps and gaps != iv.get("learning_gaps") else None),
                                 ("actionPlan", plan if plan and plan != iv.get("action_plan") else None),
                                 ("observations", obs if obs and obs != iv.get("observations") else None)) if v}
    if not changes and not note:
        raise HTTPException(status_code=400, detail="Nothing to update.")
    st = query_one("SELECT * FROM student_profiles WHERE id = $1", [iv["student_id"]])
    readiness = _fresh_readiness(st)
    verified = len(query_all("SELECT id FROM skills WHERE student_id = $1 AND state = 'Verified'", [iv["student_id"]]))
    now = _now_iso()
    query("""UPDATE student_interventions SET status = $1, follow_up_date = COALESCE($2, follow_up_date), outcome_notes = COALESCE($3, outcome_notes),
             action_plan = COALESCE($4, action_plan), learning_gaps = COALESCE($5, learning_gaps), observations = COALESCE($6, observations),
             readiness_after = $7, skills_after_count = $8, history_json = $9, mentor_id = COALESCE(mentor_id, $10),
             closed_at = $11, updated_at = CURRENT_TIMESTAMP WHERE id = $12""",
          [status, follow, note, plan, gaps, obs, float(readiness), verified,
           _iv_history(iv, s.user, status, note or ", ".join(f"{k} updated" for k in changes), {k: v for k, v in changes.items() if k in ("status", "followUpDate")}),
           s.mid, now if status == "Completed" else None, iv["id"]])
    _audit(s.user, "INTERVENTION_UPDATED", s.cid, "student_intervention", iv["id"],
           {"studentId": iv["student_id"], "fields": sorted(changes),
            "changes": _changes(iv, {"status": status, "follow_up_date": follow, "action_plan": plan, "learning_gaps": gaps,
                                     "observations": obs, "outcome_notes": note}),
            "readiness": {"from": iv.get("readiness_before"), "to": float(readiness)}})
    change = pg.compare(float(readiness), iv.get("readiness_before"))
    return {"message": f"Intervention {'closed' if status == 'Completed' else 'updated'}. Readiness {float(iv.get('readiness_before') or 0):g}% → {float(readiness):g}%"
                       + (f" ({'+' if change['delta'] > 0 else ''}{change['delta']} pts)." if change["delta"] is not None else "."),
            "readinessChange": change}


# ----------------------------------------------------------------------------------------------------------------
# meetings & follow-ups (mentor-only records: discussion notes and concerns are never shared outside this workspace)
# ----------------------------------------------------------------------------------------------------------------
def _meeting_history(m: Optional[dict], user: dict, event: str, note: Optional[str] = None) -> str:
    hist = safe_json_parse((m or {}).get("history_json"), []) or []
    hist.append({"at": _now_iso(), "by": user["name"], "event": event, **({"note": note} if note else {})})
    return json.dumps(hist)


def _meeting_out(r: dict, studs: Dict[int, dict], now: datetime, today: str) -> dict:
    follow_day = _day(r.get("follow_up_date"))
    pending = r.get("follow_up_status") == "pending"
    return {**{k: v for k, v in r.items() if k != "history_json"}, "history": safe_json_parse(r.get("history_json"), []) or [],
            "student_name": (studs.get(r["student_id"]) or {}).get("name"),
            "upcoming": r.get("status") == "scheduled" and _is_upcoming(r.get("scheduled_at"), now),
            "awaitingNotes": r.get("status") == "scheduled" and not _is_upcoming(r.get("scheduled_at"), now),
            "followUpState": None if not pending else ("overdue" if (follow_day or "9999") < today else "due" if follow_day == today else "upcoming"),
            "followUpDue": pending and (follow_day or "9999") <= today}


@router.get("/mentor/meetings")
def list_meetings(s: Scope = Depends(_scope)):
    rows = query_all("SELECT * FROM mentor_meetings WHERE mentor_id = $1 ORDER BY scheduled_at DESC", [s.mid])
    studs = _students(list({r["student_id"] for r in rows} | set(s.all_ids)))
    now, today = datetime.now(), _today()
    return {"meetings": [_meeting_out(r, studs, now, today) for r in rows], "meetingTypes": MEETING_TYPES, "statuses": MEETING_STATUSES}


@router.post("/mentor/meetings", status_code=201)
@transactional
def create_meeting(body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("mentorship")
    st = s.student(body.get("studentId"))
    title = _require_text(body, "title", "Title")
    when = _valid_date(body.get("scheduledAt"), "Date and time", required=True)
    parent = None
    if body.get("parentMeetingId"):
        parent = _own(s, "mentor_meetings", body["parentMeetingId"])
        if parent["student_id"] != st["id"]:
            raise HTTPException(status_code=400, detail="A follow-up meeting must be with the same student.")
    now = _now_iso()
    row = query_one(
        """INSERT INTO mentor_meetings (college_id, mentor_id, student_id, title, meeting_type, scheduled_at, duration_minutes,
               mode, location, agenda, status, follow_up_status, created_by, created_at, updated_at, history_json, parent_meeting_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'scheduled','none',$11,$12,$12,$13,$14) RETURNING *""",
        [s.cid, s.mid, st["id"], title, _choice(body.get("meetingType"), MEETING_TYPES, "meetingType", "Follow-up" if parent else "One-on-one"), when,
         _int(body.get("durationMinutes"), "Duration", 5, 480, 30), _clean(body.get("mode"), 40) or "Online",
         _clean(body.get("location"), 300), _clean(body.get("agenda")), s.user["id"], now,
         _meeting_history(None, s.user, "Scheduled", f"Follow-up of \"{parent['title']}\"" if parent else None), parent and parent["id"]])
    if parent:
        query("UPDATE mentor_meetings SET history_json = $1, updated_at = $2 WHERE id = $3",
              [_meeting_history(parent, s.user, "Follow-up meeting scheduled", f"{title} on {when}"), now, parent["id"]])
    _notify(st["id"], s.cid, f"Mentor meeting scheduled: {title}", f"{s.user['name']} scheduled \"{title}\" on {when}."
            + (f" Agenda: {_clean(body.get('agenda'), 300)}" if body.get("agenda") else ""))
    _audit(s.user, "MENTOR_MEETING_SCHEDULED", s.cid, "mentor_meeting", row["id"], {"studentId": st["id"], "at": when, "parent": parent and parent["id"]})
    return {"meeting": row, "message": "Meeting scheduled; the student has been notified."}


@router.put("/mentor/meetings/{meeting_id}")
@transactional
def update_meeting(meeting_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("mentorship")
    m = _own(s, "mentor_meetings", meeting_id)
    if m["student_id"] not in s.active_ids:
        raise HTTPException(status_code=409, detail="This student is no longer actively allocated to you.")
    status = _choice(body.get("status"), MEETING_STATUSES, "status")
    follow_date = _valid_date(body.get("followUpDate"), "Follow-up date")
    follow_status = _choice(body.get("followUpStatus"), ("none", "pending", "done"), "followUpStatus")
    notes, concerns = _clean(body.get("notes"), 6000), _clean(body.get("studentConcerns"), 4000)
    recs, follow_notes = _clean(body.get("recommendations"), 4000), _clean(body.get("followUpNotes"), 4000)
    if follow_date and not follow_status and m.get("follow_up_status") != "done":
        follow_status = "pending"
    if follow_date and (follow_date[:10] < str(m.get("scheduled_at") or "")[:10]):
        raise HTTPException(status_code=400, detail="The follow-up date must be on or after the meeting date.")
    if status == "completed" and not (notes or m.get("notes")):
        raise HTTPException(status_code=400, detail="Add the discussion notes before marking the meeting completed.")
    if follow_status == "done" and m.get("follow_up_status") != "done" and not follow_notes:
        raise HTTPException(status_code=400, detail="Record what was done for the follow-up before closing it.")
    if follow_status == "pending" and not (follow_date or m.get("follow_up_date")):
        raise HTTPException(status_code=400, detail="Set a follow-up date.")
    new_time = _valid_date(body.get("scheduledAt"), "Date and time")
    now = _now_iso()
    events = []
    if status and status != m.get("status"):
        events.append(f"Marked {status}")
    if new_time and new_time != m.get("scheduled_at"):
        events.append(f"Rescheduled from {m.get('scheduled_at')} to {new_time}")
    if follow_status == "pending" and (follow_date or "") != (m.get("follow_up_date") or "") and follow_date:
        events.append(f"Follow-up set for {follow_date}")
    if follow_status == "done" and m.get("follow_up_status") != "done":
        events.append("Follow-up completed")
    if (notes and notes != m.get("notes")) or concerns or recs:
        events.append("Notes updated")
    hist_row = m
    history = m.get("history_json")
    for e in events:
        history = _meeting_history({**hist_row, "history_json": history}, s.user, e, follow_notes if e == "Follow-up completed" else None)
    query("""UPDATE mentor_meetings SET title = COALESCE($1, title), scheduled_at = COALESCE($2, scheduled_at),
             duration_minutes = COALESCE($3, duration_minutes), mode = COALESCE($4, mode), location = COALESCE($5, location),
             agenda = COALESCE($6, agenda), status = COALESCE($7, status), notes = COALESCE($8, notes),
             action_items = COALESCE($9, action_items), follow_up_date = COALESCE($10, follow_up_date),
             follow_up_status = COALESCE($11, follow_up_status), follow_up_notes = COALESCE($12, follow_up_notes),
             meeting_type = COALESCE($13, meeting_type), student_concerns = COALESCE($14, student_concerns),
             recommendations = COALESCE($15, recommendations), follow_up_completed_at = COALESCE($16, follow_up_completed_at),
             history_json = $17, updated_at = $18 WHERE id = $19""",
          [_clean(body.get("title"), 300), new_time, _int(body.get("durationMinutes"), "Duration", 5, 480),
           _clean(body.get("mode"), 40), _clean(body.get("location"), 300), _clean(body.get("agenda")), status,
           notes, _clean(body.get("actionItems")), follow_date, follow_status, follow_notes,
           _choice(body.get("meetingType"), MEETING_TYPES, "meetingType"), concerns, recs,
           now if follow_status == "done" and m.get("follow_up_status") != "done" else None, history or "[]", now, m["id"]])
    # A completed follow-up meeting closes its parent meeting's pending follow-up.
    if status == "completed" and m.get("parent_meeting_id"):
        parent = query_one("SELECT * FROM mentor_meetings WHERE id = $1 AND mentor_id = $2", [m["parent_meeting_id"], s.mid])
        if parent and parent.get("follow_up_status") == "pending":
            query("""UPDATE mentor_meetings SET follow_up_status = 'done', follow_up_completed_at = $1, follow_up_notes = COALESCE(follow_up_notes, $2),
                     history_json = $3, updated_at = $1 WHERE id = $4""",
                  [now, f"Completed in follow-up meeting \"{m['title']}\".", _meeting_history(parent, s.user, "Follow-up completed",
                                                                                          f"In follow-up meeting \"{m['title']}\""), parent["id"]])
    if new_time and new_time != m.get("scheduled_at"):
        _notify(m["student_id"], s.cid, f"Meeting rescheduled: {m['title']}", f"New time: {new_time}.")
    if status == "cancelled":
        _notify(m["student_id"], s.cid, f"Meeting cancelled: {m['title']}", f"{s.user['name']} cancelled this meeting.", "warning")
    if status == "completed" and m.get("status") != "completed":
        # Only the recommendations, action items and follow-up date reach the student; notes and concerns stay private.
        recs_all, actions = recs or m.get("recommendations"), _clean(body.get("actionItems")) or m.get("action_items")
        follow_all = follow_date or m.get("follow_up_date")
        if recs_all or actions or follow_all:
            _notify(m["student_id"], s.cid, f"Meeting summary: {m['title']}",
                    " ".join(x for x in (f"Recommendations: {recs_all}." if recs_all else "", f"Action items: {actions}." if actions else "",
                                         f"Follow-up on {follow_all}." if follow_all else "") if x))
    action = {"completed": "MENTOR_MEETING_COMPLETED", "cancelled": "MENTOR_MEETING_CANCELLED", "missed": "MENTOR_MEETING_MISSED"}.get(
        status or "", "MENTOR_FOLLOW_UP_CLOSED" if follow_status == "done" else "MENTOR_MEETING_UPDATED")
    _audit(s.user, action, s.cid, "mentor_meeting", m["id"],
           {"studentId": m["student_id"], "status": status, "followUp": follow_status,
            "changes": _changes(m, {"title": _clean(body.get("title"), 300), "scheduled_at": new_time, "status": status,
                                    "follow_up_date": follow_date, "follow_up_status": follow_status, "notes": notes,
                                    "student_concerns": concerns, "recommendations": recs, "action_items": _clean(body.get("actionItems")),
                                    "follow_up_notes": follow_notes, "location": _clean(body.get("location"), 300),
                                    "meeting_type": _choice(body.get("meetingType"), MEETING_TYPES, "meetingType")})})
    return {"message": "Follow-up marked completed." if follow_status == "done" and m.get("follow_up_status") != "done" else "Meeting updated."}


# ----------------------------------------------------------------------------------------------------------------
# attestations, walkthroughs & vivas (mentor_requests)
# ----------------------------------------------------------------------------------------------------------------
@router.get("/mentor/attestations")
def list_attestations(s: Scope = Depends(_scope)):
    reqs = [r for r in _visible_requests(s) if r.get("request_type") == "attestation"]
    skills = _rows_for("skills", list({r["student_id"] for r in reqs}))
    evidence = _rows_for("evidence_items", list({r["student_id"] for r in reqs}))
    events = att.events_by_request([r["id"] for r in reqs])
    out = []
    for r in reqs:
        sk = _skill_for(r, skills)
        name = (sk or {}).get("name") or r.get("skill_name")
        ev = att.evidence_for(r, name, evidence)
        last = next((e for e in reversed(events.get(r["id"], [])) if e["event"] in ("approved", "rejected", "resubmission_requested")), None)
        out.append({**r, "skill": sk, "skillName": name, "statusLabel": att.label(r.get("status")), "studentActive": r["student_id"] in s.active_ids,
                    "evidenceCount": len(ev), "evidence": [_ev_brief(e) for e in ev[:3]],
                    "attempt": int(r.get("attempt_count") or 1), "lastDecision": last,
                    "submittedAt": next((e["created_at"] for e in reversed(events.get(r["id"], [])) if e["event"] in ("requested", "resubmitted")), r.get("created_at"))})
    return {"requests": out, "rubric": VIVA_RUBRIC, "scale": RUBRIC_SCALE, "proficiencyLevels": att.PROFICIENCY_LEVELS,
            "statusLabels": att.STATUS_LABELS}


def _skill_for(req: dict, skills: List[dict]) -> Optional[dict]:
    sid = _skill_id_of(req)
    if sid:
        return next((k for k in skills if k["id"] == sid), None)
    if req.get("skill_name"):
        return next((k for k in skills if k["student_id"] == req["student_id"] and k["name"].lower() == req["skill_name"].lower()), None)
    return None


def _ev_brief(e: dict) -> dict:
    return {"id": e["id"], "title": e["title"], "type": e["type"], "status": e["status"], "source_url": e.get("source_url"),
            "file_url": e.get("file_url"), "fileAvailable": file_available(e.get("file_url")), "verifier_note": e.get("verifier_note"),
            "verified_by": e.get("verified_by"), "ai_suggestion": e.get("ai_suggestion"), "created_at": e.get("created_at"),
            "linkedSkills": safe_json_parse(e.get("linked_skills_json"), []) or [],
            "analysis": safe_json_parse(e.get("github_analysis_json"), {}) if _is_github(e) else None}


def _attestation(s: Scope, req_id: int) -> dict:
    req = get_tenant_row(s.user, "mentor_requests", req_id)
    mine = req.get("mentor_id") == s.user["id"]
    unaddressed = req.get("mentor_id") is None and req["student_id"] in s.all_ids
    if req.get("request_type") != "attestation" or not (mine or unaddressed or (req.get("decided_by") == s.user["id"])):
        raise HTTPException(status_code=404, detail="Not found.")
    return req


@router.get("/mentor/attestations/{req_id}")
def attestation_detail(req_id: int, s: Scope = Depends(_scope)):
    """Everything a mentor needs to decide one attestation request."""
    req = _attestation(s, req_id)
    sid = req["student_id"]
    summary = (_summaries(s, [sid]) or [{}])[0]
    st = query_one("SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.id = $1", [sid])
    skills = query_all("SELECT * FROM skills WHERE student_id = $1 ORDER BY name", [sid])
    skill = _skill_for(req, skills)
    name = (skill or {}).get("name") or req.get("skill_name")
    all_ev = query_all("SELECT * FROM evidence_items WHERE student_id = $1 ORDER BY id DESC", [sid])
    ev = att.evidence_for(req, name, all_ev)
    lname = (name or "").lower()
    tasks = [t for t in query_all("SELECT * FROM learning_tasks WHERE student_id = $1 ORDER BY id DESC", [sid])
             if lname and (t.get("skill_name") or "").lower() == lname]
    github_ev = [e for e in all_ev if _is_github(e)]
    gh_checks = query_all("SELECT * FROM github_verifications WHERE student_id = $1 ORDER BY id DESC", [sid])

    # AI-generated assessment: what the automated checks said about this evidence / skill
    ai_items = []
    for e in ev:
        if e.get("ai_suggestion"):
            ai_items.append({"source": f"Evidence check: {e['title']}", "summary": e["ai_suggestion"]})
        a = safe_json_parse(e.get("github_analysis_json"), {}) if _is_github(e) else {}
        if a:
            mapped = [str(x) for x in a.get("mappedSkills") or []]
            ai_items.append({"source": f"GitHub analysis: {a.get('fullName') or e.get('source_url')}",
                             "summary": a.get("overview") or "",
                             "facts": {"Student contribution": f"{a.get('studentContributionPercent', 0)}%",
                                       "Complexity": a.get("complexityRating"), "Contributors": a.get("totalMembers"),
                                       "Skills detected": ", ".join(mapped) or "—",
                                       "Claimed skill detected": "yes" if lname and lname in [m.lower() for m in mapped] else "no",
                                       "Live GitHub data": "yes" if a.get("live") else "no (fallback)"}})
    if skill and skill.get("source") not in ("Self-declared", None) and skill.get("explanation"):
        ai_items.append({"source": f"Current skill record ({skill.get('source')})", "summary": skill["explanation"],
                         "facts": {"Confidence": f"{skill.get('confidence')}%"}})

    # previous verification history for the same competency
    previous = [r for r in _visible_requests(s) if r["student_id"] == sid and r["id"] != req["id"] and r.get("request_type") == "attestation"
                and ((name and ((r.get("skill_name") or "").lower() == lname or _skill_id_of(r) == (skill or {}).get("id"))))]
    events = att.events_by_request([req["id"]] + [p["id"] for p in previous])
    evaluation = query_one("SELECT * FROM mentor_evaluations WHERE source_type = 'viva' AND source_id = $1 ORDER BY id DESC LIMIT 1", [req["id"]])
    if evaluation:
        evaluation["rubric"] = safe_json_parse(evaluation.get("rubric_json"), {})
    decider = query_one("SELECT name FROM users WHERE id = $1", [req["decided_by"]]) if req.get("decided_by") else None
    return {
        "request": {**req, "statusLabel": att.label(req.get("status")), "attempt": int(req.get("attempt_count") or 1),
                    "evidenceIds": att.evidence_ids(req), "decidedByName": (decider or {}).get("name"),
                    "studentActive": sid in s.active_ids, "canDecide": sid in s.active_ids and req.get("status") in att.OPEN},
        "student": {"id": sid, "name": st.get("name"), "email": st.get("email"), "rollNo": st.get("roll_no"), "branch": st.get("branch"),
                    "academicYear": _academic_year(st.get("batch_year")), "cgpa": st.get("cgpa"), "readiness": st.get("readiness_score"),
                    "githubUsername": st.get("github_username"), "githubProjectUrl": st.get("github_project_url"),
                    "verifiedSkills": summary.get("verifiedSkills", []), "mentorshipStatus": summary.get("mentorshipStatus")},
        "claim": {"skillName": name, "description": req.get("description"), "projectUrl": req.get("artifact_url"), "title": req.get("title")},
        "verification": skill,
        "evidence": [_ev_brief(e) for e in ev],
        "otherEvidence": [_ev_brief(e) for e in all_ev if e not in ev][:10],
        "projects": {"githubProjectUrl": st.get("github_project_url"), "githubUsername": st.get("github_username"),
                     "githubEvidence": [_ev_brief(e) for e in github_ev], "githubVerifications": gh_checks[:5],
                     "tasks": [{"id": t["id"], "title": t["title"], "status": t["status"], "score": t.get("score"),
                                "submission_url": t.get("submission_url"), "reviewer_feedback": t.get("reviewer_feedback"),
                                "completed_at": t.get("completed_at")} for t in tasks]},
        "aiAssessment": ai_items,
        "history": list(reversed(events.get(req["id"], []))),
        "previousRequests": [{"id": p["id"], "title": p["title"], "status": p.get("status"), "statusLabel": att.label(p.get("status")),
                              "created_at": p.get("created_at"), "decided_at": p.get("decided_at"), "outcome_notes": p.get("outcome_notes"),
                              "events": list(reversed(events.get(p["id"], [])))} for p in previous],
        "practical": {"status": req.get("practical_status") or "none", "scheduledAt": req.get("scheduled_at"), "mode": req.get("mode"),
                      "location": req.get("location"), "instructions": req.get("practical_notes"), "evaluation": evaluation},
        "rubric": VIVA_RUBRIC, "scale": RUBRIC_SCALE, "proficiencyLevels": att.PROFICIENCY_LEVELS, "verdicts": VERDICTS,
    }


def _decide_attestation(s: Scope, req: dict, body: Dict[str, Any]) -> dict:
    """approve / reject / resubmit: updates the request, the skill record, history, notifications and the audit log."""
    if req["student_id"] not in s.active_ids:
        raise HTTPException(status_code=409, detail="This student is no longer actively allocated to you.")
    decision = _choice(body.get("decision"), ("approve", "reject", "resubmit"), "decision")
    if not decision:
        raise HTTPException(status_code=400, detail="decision is required.")
    old = req.get("status") or "pending"
    if old not in att.OPEN:
        raise HTTPException(status_code=409, detail=f"This request is already {att.label(old).lower()}.")
    comments = _clean(body.get("comments") if body.get("comments") is not None else body.get("notes"), 4000)
    observations = _clean(body.get("observations"), 4000)
    corrections = _clean(body.get("corrections"), 4000)
    proficiency = _choice(body.get("proficiencyLevel"), att.PROFICIENCY_LEVELS, "proficiencyLevel")
    if decision == "reject" and not comments:
        raise HTTPException(status_code=400, detail="A reason is required to reject: explain why the evidence is insufficient.")
    basis = None
    if decision == "reject":
        try:
            basis = ig.check_basis(body.get("basis"))
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    if decision == "resubmit" and not corrections:
        raise HTTPException(status_code=400, detail="List the corrections or additional evidence the student must provide.")
    if decision == "approve" and not proficiency:
        raise HTTPException(status_code=400, detail="Choose the proficiency level the student demonstrated.")
    score = _int(body.get("score"), "score", 0, 100)
    evaluation = None
    if body.get("rubric"):
        evaluation = _save_evaluation(s, "viva", req["id"], req["student_id"], body["rubric"], body.get("verdict"), observations or comments)
        if score is None:
            score = round(evaluation["total"] * 100 / evaluation["max"])
    now = _now_iso()
    skill = att.claimed_skill(req)
    skill_name = _clean(body.get("skillName"), 120) or (skill or {}).get("name") or req.get("skill_name")
    if decision == "approve" and not skill and not skill_name:
        raise HTTPException(status_code=400, detail="Name the competency being confirmed (skillName).")
    if decision == "approve":
        # A skill is never verified from a claim alone: there must be evidence behind it, or the mentor's own assessment on this request.
        all_ev = query_all("SELECT * FROM evidence_items WHERE student_id = $1", [req["student_id"]])
        has_proof = bool(att.evidence_for(req, skill_name, all_ev)) or bool(observations) or evaluation is not None or score is not None or bool(att.evidence_ids(req))
        if not has_proof:
            raise HTTPException(status_code=422, detail="There is no proof for this skill yet. Ask the student to attach evidence, or record what you observed (observations, a rubric or a score) before approving.")
    if decision == "approve" and not skill:
        skill = att.find_or_create_skill(req["student_id"], s.cid, skill_name)

    new_status = {"approve": "completed", "reject": "rejected", "resubmit": "resubmission_requested"}[decision]
    due = _valid_date(body.get("resubmissionDue"), "Resubmission date") if decision == "resubmit" else None
    query("""UPDATE mentor_requests SET status = $1, score = COALESCE($2, score), outcome_notes = $3, rubric_notes = COALESCE($3, rubric_notes),
             observations = $4, corrections = $5, proficiency_level = $6, decided_by = $7, decided_at = $8, mentor_id = $7, updated_at = $8,
             skill_id = COALESCE(skill_id, $9), skill_name = COALESCE(skill_name, $10), resubmission_due = $11 WHERE id = $12""",
          [new_status, score, comments, observations, corrections if decision == "resubmit" else None, proficiency, s.user["id"], now,
           (skill or {}).get("id"), skill_name, due, req["id"]])

    if skill:
        if decision == "approve":
            confidence = _int(body.get("confidence"), "confidence", 50, 100) or max(att.PROFICIENCY_CONFIDENCE[proficiency], score or 0)
            months = _int(body.get("validityMonths"), "validityMonths", 1, 36)
            att.verify_skill(skill, s.user["name"], confidence, comments or f"Attested by {s.user['name']} at {proficiency} level.",
                             "Mentor Attestation", months, proficiency, req["id"])
        elif skill.get("state") != "Verified":     # a rejected attestation must not undo a verification from other evidence
            text = f"Attestation {'declined' if decision == 'reject' else 'needs more evidence'}: {comments or corrections}"
            query("UPDATE skills SET state = 'Claimed', explanation = $1 WHERE id = $2", [text[:1000], skill["id"]])

    event = {"approve": "approved", "reject": "rejected", "resubmit": "resubmission_requested"}[decision]
    att.record_event(req, s.user, event, old, new_status, comments, observations, corrections if decision == "resubmit" else None,
                     proficiency, score, (evaluation or {}).get("scores"), {**att.snapshot(req), **({"decisionBasis": basis} if basis else {})})
    title = {"approve": f"Competency confirmed: {skill_name or req['title']}", "reject": f"Attestation declined: {skill_name or req['title']}",
             "resubmit": f"More evidence needed: {skill_name or req['title']}"}[decision]
    message = {"approve": f"{s.user['name']} confirmed your {skill_name} competency at {proficiency} level." + (f" {comments}" if comments else ""),
               "reject": comments or "", "resubmit": f"{corrections}" + (f" Please resubmit by {due}." if due else "")}[decision]
    _notify(req["student_id"], s.cid, title, message, "success" if decision == "approve" else "warning")
    _audit(s.user, {"approve": "MENTOR_ATTESTATION_APPROVED", "reject": "MENTOR_ATTESTATION_REJECTED",
                    "resubmit": "MENTOR_ATTESTATION_RESUBMISSION_REQUESTED"}[decision], s.cid, "mentor_request", req["id"],
           {"studentId": req["student_id"], "skill": skill_name, "proficiency": proficiency, "score": score,
            "status": {"from": old, "to": new_status}, "comments": comments, "corrections": corrections if decision == "resubmit" else None,
            "decisionBasis": basis})
    return {"message": {"approve": f"Approved: {skill_name} is now Verified on the student's profile.",
                        "reject": "Rejected; the student has been told why.",
                        "resubmit": "Returned to the student with your corrections."}[decision],
            "status": new_status, "skillUpdated": bool(skill), "skillId": (skill or {}).get("id")}


@router.post("/mentor/attestations/{req_id}/decision")
@transactional
def attestation_decision(req_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("verification")
    return _decide_attestation(s, _attestation(s, req_id), body)


@router.post("/mentor/attestations/{req_id}/practical")
@transactional
def attestation_practical(req_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    """Schedule a practical assessment, or record its result before the final decision."""
    s.need("verification")
    req = _attestation(s, req_id)
    if req["student_id"] not in s.active_ids:
        raise HTTPException(status_code=409, detail="This student is no longer actively allocated to you.")
    old = req.get("status") or "pending"
    if old not in att.OPEN:
        raise HTTPException(status_code=409, detail=f"This request is already {att.label(old).lower()}.")
    action = _choice(body.get("action"), ("schedule", "record"), "action")
    now = _now_iso()
    if action == "schedule":
        when = _valid_date(body.get("scheduledAt"), "Date and time", required=True)
        instructions = _clean(body.get("instructions"), 3000)
        query("""UPDATE mentor_requests SET status = 'scheduled', scheduled_at = $1, mode = $2, location = $3, practical_notes = $4,
                 practical_status = 'scheduled', mentor_id = $5, updated_at = $6 WHERE id = $7""",
              [when, _clean(body.get("mode"), 40) or "Online", _clean(body.get("location"), 300), instructions, s.user["id"], now, req["id"]])
        att.record_event(req, s.user, "practical_scheduled", old, "scheduled", instructions, None, None, None, None, None, {"scheduledAt": when})
        _notify(req["student_id"], s.cid, f"Practical assessment scheduled: {req.get('skill_name') or req['title']}",
                f"{s.user['name']} scheduled a practical assessment on {when}." + (f" {instructions}" if instructions else ""))
        _audit(s.user, "MENTOR_PRACTICAL_SCHEDULED", s.cid, "mentor_request", req["id"],
               {"studentId": req["student_id"], "at": when, "status": {"from": old, "to": "scheduled"}})
        return {"message": "Practical assessment scheduled; the student has been notified."}
    if action == "record":
        observations = _clean(body.get("observations"), 4000)
        if not observations:
            raise HTTPException(status_code=400, detail="Record what you observed during the practical assessment.")
        evaluation = _save_evaluation(s, "viva", req["id"], req["student_id"], body.get("rubric"), body.get("verdict"), observations)
        score = round(evaluation["total"] * 100 / evaluation["max"])
        query("""UPDATE mentor_requests SET status = 'pending', practical_status = 'completed', observations = $1, score = $2,
                 mentor_id = $3, updated_at = $4 WHERE id = $5""", [observations, score, s.user["id"], now, req["id"]])
        att.record_event(req, s.user, "practical_recorded", old, "pending", None, observations, None,
                         _choice(body.get("proficiencyLevel"), att.PROFICIENCY_LEVELS, "proficiencyLevel"), score,
                         evaluation["scores"], {"verdict": evaluation["verdict"]})
        _audit(s.user, "MENTOR_PRACTICAL_RECORDED", s.cid, "mentor_request", req["id"],
               {"studentId": req["student_id"], "score": {"from": req.get("score"), "to": score}, "verdict": evaluation["verdict"]})
        return {"message": f"Practical assessment recorded ({score}%). Now make the final decision.", "score": score}
    raise HTTPException(status_code=400, detail="action must be schedule or record.")


# ----------------------------------------------------------------------------------------------------------------
# walkthrough / viva workspace
# ----------------------------------------------------------------------------------------------------------------
VIVA_TYPES = ("walkthrough", "viva")
VIVA_SOURCE_TYPES = ("evidence", "task_submission", "attestation", "mock_attempt", "github", "other")
VIVA_OPEN_STATES = ev.VIVA_OPEN


def _viva(s: Scope, req_id: int, active: bool = True) -> dict:
    req = get_tenant_row(s.user, "mentor_requests", req_id)
    mine = req.get("mentor_id") == s.user["id"] or req.get("decided_by") == s.user["id"]
    unaddressed = req.get("mentor_id") is None and req["student_id"] in s.all_ids
    if req.get("request_type") not in VIVA_TYPES or not (mine or unaddressed):
        raise HTTPException(status_code=404, detail="Not found.")
    if active and req["student_id"] not in s.active_ids:
        raise HTTPException(status_code=409, detail="This student is no longer actively allocated to you.")
    return req


def _viva_subject(req: dict) -> str:
    return req.get("subject_key") or ev.subject_key(req.get("source_type"), req.get("source_id"), req.get("artifact_url"), req.get("title") or "")


def _future(when: str, label: str):
    if (_parse_dt(when) or datetime.max) < datetime.now() - timedelta(minutes=5):
        raise HTTPException(status_code=400, detail=f"The {label} cannot be in the past.")


def _viva_event(s: Scope, req: dict, event: str, to_status: Optional[str], note: Optional[str] = None,
                scheduled_from: Optional[str] = None, scheduled_to: Optional[str] = None):
    query("""INSERT INTO viva_events (college_id, request_id, student_id, actor_id, actor_name, event, from_status, to_status,
             scheduled_from, scheduled_to, note, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)""",
          [req.get("college_id") or s.cid, req["id"], req["student_id"], s.user["id"], s.user["name"], event, req.get("status"),
           to_status, scheduled_from, scheduled_to, note, _now_iso()])


def _viva_attempt_out(r: dict) -> dict:
    return {**r, "questions": safe_json_parse(r.get("questions_json"), []) or [], "rubric": safe_json_parse(r.get("rubric_json"), {}) or {},
            "liveModification": safe_json_parse(r.get("live_modification_json"), None), "coherence": safe_json_parse(r.get("coherence_json"), None),
            "outcomeLabel": ev.VIVA_OUTCOMES.get(r.get("outcome"), r.get("outcome")),
            "trendLabel": ev.TREND_LABELS.get(r.get("trend"), r.get("trend")),
            "delta": ev.delta(r.get("score_pct"), r.get("previous_score_pct"))}


def _viva_attempts(student_ids: List[int]) -> List[dict]:
    if not student_ids:
        return []
    ph, params = _in(student_ids)
    return [_viva_attempt_out(r) for r in query_all(
        f"SELECT * FROM viva_evaluations WHERE student_id IN ({ph}) ORDER BY student_id, subject_key, attempt_no, id", params)]


def _viva_session(r: dict, attempts: List[dict], now: datetime) -> dict:
    status = r.get("status") or "pending"
    awaiting = status == "scheduled" and not _is_upcoming(r.get("scheduled_at"), now)
    subject = _viva_subject(r)
    own = [a for a in attempts if a["request_id"] == r["id"]]
    earlier = [a for a in attempts if a["subject_key"] == subject and a["student_id"] == r["student_id"] and a["request_id"] != r["id"]
               and a["id"] < (own[-1]["id"] if own else 2 ** 62)]
    return {**r, "subjectKey": subject, "stage": "awaiting" if awaiting else status,
            "statusLabel": "Awaiting evaluation" if awaiting else ev.VIVA_STATUS_LABELS.get(status, status),
            "attemptNo": own[-1]["attempt_no"] if own else (earlier[-1]["attempt_no"] + 1 if earlier else 1),
            "latestAttempt": own[-1] if own else None,
            "previousAttempt": earlier[-1] if earlier else None}


@router.get("/mentor/vivas")
def list_vivas(s: Scope = Depends(_scope)):
    now = datetime.now()
    reqs = [r for r in _visible_requests(s) if r.get("request_type") in VIVA_TYPES]
    attempts = _viva_attempts(sorted({r["student_id"] for r in reqs}))
    legacy = {e["source_id"]: {**e, "rubric": safe_json_parse(e.get("rubric_json"), {})} for e in query_all(
        "SELECT * FROM mentor_evaluations WHERE mentor_id = $1 AND source_type = 'viva'", [s.mid])}
    sessions = []
    for r in reqs:
        out = _viva_session(r, attempts, now)
        out["evaluation"] = legacy.get(r["id"])
        out["studentActive"] = r["student_id"] in s.active_ids
        sessions.append(out)
    return {"sessions": sessions, "rubric": VIVA_RUBRIC, "scale": RUBRIC_SCALE, "verdicts": VERDICTS,
            "outcomes": ev.VIVA_OUTCOMES, "statusLabels": ev.VIVA_STATUS_LABELS}


@router.get("/mentor/vivas/sources/{student_id}")
def viva_sources(student_id: int, s: Scope = Depends(_scope)):
    """The projects and submissions a walkthrough / viva can be about."""
    st = s.student(student_id, active=False)
    sid = st["id"]
    out = []
    if st.get("github_project_url"):
        out.append({"type": "github", "id": None, "label": "GitHub project (profile)", "detail": st["github_project_url"],
                    "url": st["github_project_url"]})
    for e in query_all("SELECT * FROM evidence_items WHERE student_id = $1 ORDER BY id DESC", [sid]):
        out.append({"type": "evidence", "id": e["id"], "label": e["title"], "detail": f"{e['type']} evidence • {e.get('status') or 'Pending'}",
                    "url": e.get("source_url") or e.get("file_url"), "skills": safe_json_parse(e.get("linked_skills_json"), []) or []})
    for sub in query_all(
            """SELECT ls.*, t.title AS task_title, t.skill_name FROM learning_task_submissions ls JOIN learning_tasks t ON t.id = ls.task_id
               WHERE ls.student_id = $1 AND COALESCE(ls.status, '') <> 'superseded' ORDER BY ls.id DESC""", [sid]):
        out.append({"type": "task_submission", "id": sub["id"], "label": f"Task: {sub['task_title']} (attempt {sub.get('attempt_no') or 1})",
                    "detail": f"{sub.get('skill_name') or 'Task'} • submitted {_day(sub.get('submitted_at')) or ''}".strip(),
                    "url": sub.get("submission_url") or sub.get("file_url")})
    for r in query_all("SELECT * FROM mentor_requests WHERE student_id = $1 AND request_type = 'attestation' ORDER BY id DESC", [sid]):
        out.append({"type": "attestation", "id": r["id"], "label": f"Attestation: {r.get('skill_name') or r['title']}",
                    "detail": att.label(r.get("status")), "url": r.get("artifact_url")})
    drives = {d["id"]: d for d in query_all("SELECT id, title FROM mock_drives WHERE college_id = $1", [s.cid])}
    for a in query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [sid]):
        title = (drives.get(a.get("mock_drive_id")) or {}).get("title") or f"Mock drive #{a.get('mock_drive_id')}"
        out.append({"type": "mock_attempt", "id": a["id"], "label": f"Mock assessment: {title}",
                    "detail": f"Attempt #{a['id']} • {_day(a.get('created_at')) or ''} • {ev.machine_overall(a)['pct']}%", "url": None})
    skills = query_all("SELECT id, name, state FROM skills WHERE student_id = $1 ORDER BY name", [sid])
    return {"sources": out, "skills": skills}


@router.get("/mentor/integrity/brief")
def integrity_brief(studentId: int, skill: Optional[str] = None, evidenceId: Optional[int] = None, s: Scope = Depends(_scope)):
    """Repository-specific preparation for a walkthrough: what the repo analysis supports or does not, questions about this
    repository and a live-modification task. Advisory only: it changes nothing and cannot decide anything."""
    s.need("evaluation")
    st = s.student(studentId, active=False)
    rows = query_all("SELECT * FROM evidence_items WHERE student_id = $1 ORDER BY id DESC", [st["id"]])
    if evidenceId is not None:
        row = next((e for e in rows if e["id"] == evidenceId), None)
        if not row:
            raise HTTPException(status_code=404, detail="That evidence was not found for this student.")
    else:
        row = next((e for e in rows if _is_github(e) and safe_json_parse(e.get("github_analysis_json"), {})), None)
    analysis = safe_json_parse(row.get("github_analysis_json"), {}) if row else None
    consented = (safe_json_parse(st.get("consent_json"), {}) or {}).get("githubReadOnly") is True
    if not consented:
        analysis = None      # the student has not (or no longer) allowed their GitHub data to be read
    url = (row or {}).get("source_url") or st.get("github_project_url")
    out = {"githubConsent": consented, "repoUrl": url, "evidenceId": (row or {}).get("id"), "coherence": ig.coherence(analysis, st, skill),
           "plan": ig.walkthrough_plan(analysis, skill, url), "liveModificationOutcomes": ig.MODIFICATION_OUTCOMES,
           "coherenceAssessments": ig.COHERENCE_ASSESSMENTS, "adverseBases": ig.HUMAN_BASES}
    _audit(s.user, "MENTOR_INTEGRITY_BRIEF_VIEWED", s.cid, "student", st["id"], {"studentId": st["id"], "evidenceId": out["evidenceId"]})
    return out


def _resolve_viva_source(st_id: int, source_type: Optional[str], source_id: Any) -> Optional[dict]:
    """Checks a chosen project / submission belongs to the student and returns a label and link for it."""
    if not source_type or source_type in ("github", "other"):
        return None
    sid = _int(source_id, "sourceId", 1, 2 ** 31 - 1)
    if sid is None:
        raise HTTPException(status_code=400, detail="Choose the project or submission.")
    if source_type == "evidence":
        row = query_one("SELECT * FROM evidence_items WHERE id = $1 AND student_id = $2", [sid, st_id])
        return row and {"id": sid, "label": row["title"], "url": row.get("source_url") or row.get("file_url")}
    if source_type == "task_submission":
        row = query_one("""SELECT ls.*, t.title AS task_title FROM learning_task_submissions ls JOIN learning_tasks t ON t.id = ls.task_id
                           WHERE ls.id = $1 AND ls.student_id = $2""", [sid, st_id])
        return row and {"id": sid, "label": f"Task: {row['task_title']} (attempt {row.get('attempt_no') or 1})",
                        "url": row.get("submission_url") or row.get("file_url")}
    if source_type == "attestation":
        row = query_one("SELECT * FROM mentor_requests WHERE id = $1 AND student_id = $2 AND request_type = 'attestation'", [sid, st_id])
        return row and {"id": sid, "label": f"Attestation: {row.get('skill_name') or row['title']}", "url": row.get("artifact_url")}
    if source_type == "mock_attempt":
        row = query_one("SELECT * FROM mock_attempts WHERE id = $1 AND student_id = $2", [sid, st_id])
        return row and {"id": sid, "label": f"Mock assessment attempt #{sid}", "url": None}
    return None


@router.post("/mentor/vivas", status_code=201)
@transactional
def schedule_viva(body: Dict[str, Any], s: Scope = Depends(_scope)):
    """Schedule a walkthrough / viva. With previousRequestId it schedules the next attempt at the same project."""
    s.need("evaluation")
    previous = None
    if body.get("previousRequestId"):
        previous = _viva(s, body["previousRequestId"])
        if previous.get("status") in VIVA_OPEN_STATES:
            raise HTTPException(status_code=409, detail="That session is still open; evaluate, reschedule or cancel it instead.")
        inherited = {"studentId": previous["student_id"], "requestType": previous.get("request_type"), "title": previous["title"],
                     "sourceType": previous.get("source_type"), "sourceId": previous.get("source_id"),
                     "sourceLabel": previous.get("source_label"), "artifactUrl": previous.get("artifact_url"),
                     "skillId": previous.get("skill_id"), "mode": previous.get("mode"), "location": previous.get("location"),
                     "durationMinutes": previous.get("duration_minutes")}
        body = {**inherited, **{k: v for k, v in body.items() if v not in (None, "")}}
    st = s.student(body.get("studentId"))
    kind = _choice(body.get("requestType"), VIVA_TYPES, "requestType", "viva")
    title = _require_text(body, "title", "Title")
    when = _valid_date(body.get("scheduledAt"), "Date and time", required=True)
    _future(when, "date and time")
    source_type = _choice(body.get("sourceType"), VIVA_SOURCE_TYPES, "sourceType", "other")
    source = _resolve_viva_source(st["id"], source_type, body.get("sourceId"))
    if source_type not in ("github", "other") and not source:
        raise HTTPException(status_code=404, detail="That project or submission was not found for this student.")
    artifact = _clean(body.get("artifactUrl"), 500) or (source or {}).get("url")
    if source_type == "github" and not artifact:
        artifact = st.get("github_project_url")
    if source_type == "github" and not artifact:
        raise HTTPException(status_code=400, detail="Give the GitHub project URL.")
    skill_id = None
    if body.get("skillId"):
        skill = get_tenant_row(s.user, "skills", body["skillId"])
        if skill["student_id"] != st["id"]:
            raise HTTPException(status_code=400, detail="That skill belongs to another student.")
        skill_id = skill["id"]
    instructions = _clean(body.get("instructions"), 4000)
    duration = _int(body.get("durationMinutes"), "Duration", 5, 480, 30)
    label = (source or {}).get("label") or ("GitHub project" if source_type == "github" else _clean(body.get("sourceLabel"), 300))
    subject = _viva_subject(previous) if previous else ev.subject_key(source_type, (source or {}).get("id"), artifact, title)
    now = _now_iso()
    row = query_one(
        """INSERT INTO mentor_requests (student_id, mentor_id, college_id, request_type, title, artifact_url, status, scheduled_at,
               skill_id, mode, location, instructions, source_type, source_id, source_label, subject_key, previous_request_id,
               duration_minutes, reschedule_count, updated_at, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,'scheduled',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,0,$18,$18) RETURNING *""",
        [st["id"], s.user["id"], s.cid, kind, title, artifact, when, skill_id, _clean(body.get("mode"), 40) or "Online",
         _clean(body.get("location"), 300), instructions, source_type, (source or {}).get("id"), label, subject,
         previous["id"] if previous else None, duration, now])
    _viva_event(s, {**row, "status": None}, "scheduled", "scheduled", instructions, None, when)
    _notify(st["id"], s.cid, f"{kind.title()} scheduled: {title}",
            f"{s.user['name']} scheduled a {kind} on {when}" + (f" about {label}" if label else "") + "."
            + (f" Instructions: {instructions}" if instructions else ""))
    _audit(s.user, "MENTOR_VIVA_SCHEDULED", s.cid, "mentor_request", row["id"],
           {"studentId": st["id"], "type": kind, "at": when, "source": source_type, "previous": previous["id"] if previous else None})
    return {"session": row, "message": "Session scheduled; the student has been notified."}


@router.post("/mentor/vivas/{req_id}/reschedule")
@transactional
def reschedule_viva(req_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("evaluation")
    req = _viva(s, req_id)
    if req.get("status") not in VIVA_OPEN_STATES:
        raise HTTPException(status_code=409, detail=f"This session is {ev.VIVA_STATUS_LABELS.get(req.get('status'), req.get('status')).lower()}; it cannot be rescheduled.")
    when = _valid_date(body.get("scheduledAt"), "New date and time", required=True)
    _future(when, "new date and time")
    reason = _clean(body.get("reason"), 1000)
    first = req.get("status") == "pending" or not req.get("scheduled_at")
    if not first and not reason:
        raise HTTPException(status_code=400, detail="Give a reason for rescheduling; the student sees it.")
    instructions = _clean(body.get("instructions"), 4000)
    query("""UPDATE mentor_requests SET status = 'scheduled', scheduled_at = $1, mode = COALESCE($2, mode), location = COALESCE($3, location),
             instructions = COALESCE($4, instructions), reschedule_count = COALESCE(reschedule_count, 0) + $5, mentor_id = $6, updated_at = $7
             WHERE id = $8""",
          [when, _clean(body.get("mode"), 40), _clean(body.get("location"), 300), instructions, 0 if first else 1, s.user["id"], _now_iso(), req["id"]])
    _viva_event(s, req, "scheduled" if first else "rescheduled", "scheduled", reason or instructions, req.get("scheduled_at"), when)
    _notify(req["student_id"], s.cid, f"{(req.get('request_type') or 'Session').title()} {'scheduled' if first else 'rescheduled'}: {req['title']}",
            f"New time: {when}." + (f" Reason: {reason}" if reason else ""), "info")
    _audit(s.user, "MENTOR_VIVA_RESCHEDULED", s.cid, "mentor_request", req["id"], {"from": req.get("scheduled_at"), "to": when, "reason": reason})
    return {"message": "Session scheduled; the student has been notified." if first else "Session rescheduled; the student has been notified."}


@router.post("/mentor/vivas/{req_id}/cancel")
@transactional
def cancel_viva(req_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("evaluation")
    req = _viva(s, req_id)
    if req.get("status") not in VIVA_OPEN_STATES:
        raise HTTPException(status_code=409, detail="Only a requested or scheduled session can be cancelled.")
    reason = _clean(body.get("reason"), 1000)
    if not reason:
        raise HTTPException(status_code=400, detail="Give a reason for cancelling; the student sees it.")
    now = _now_iso()
    query("UPDATE mentor_requests SET status = 'cancelled', cancel_reason = $1, cancelled_at = $2, updated_at = $2 WHERE id = $3",
          [reason, now, req["id"]])
    _viva_event(s, req, "cancelled", "cancelled", reason)
    _notify(req["student_id"], s.cid, f"{(req.get('request_type') or 'Session').title()} cancelled: {req['title']}", f"Reason: {reason}", "warning")
    _audit(s.user, "MENTOR_VIVA_CANCELLED", s.cid, "mentor_request", req["id"], {"reason": reason})
    return {"message": "Session cancelled; the student has been notified."}


def _viva_source_detail(req: dict) -> dict:
    t, sid, st_id = req.get("source_type"), req.get("source_id"), req["student_id"]
    out: Dict[str, Any] = {"type": t or ("github" if req.get("artifact_url") else "other"), "label": req.get("source_label"),
                           "url": req.get("artifact_url")}
    if t == "evidence" and sid:
        e = query_one("SELECT * FROM evidence_items WHERE id = $1 AND student_id = $2", [sid, st_id])
        out["evidence"] = _ev_brief(e) if e else None
    elif t == "task_submission" and sid:
        sub = query_one("""SELECT ls.*, t.title AS task_title, t.skill_name, t.description AS task_description, t.expected_outcomes
                           FROM learning_task_submissions ls JOIN learning_tasks t ON t.id = ls.task_id WHERE ls.id = $1 AND ls.student_id = $2""",
                        [sid, st_id])
        if sub:
            out["submission"] = {**sub, "fileAvailable": file_available(sub.get("file_url"))}
    elif t == "attestation" and sid:
        r = query_one("""SELECT id, skill_name, title, description, artifact_url, status, proficiency_level FROM mentor_requests
                         WHERE id = $1 AND student_id = $2""", [sid, st_id])
        if r:
            out["attestation"] = {**r, "statusLabel": att.label(r.get("status"))}
    elif t == "mock_attempt" and sid:
        a = query_one("SELECT * FROM mock_attempts WHERE id = $1 AND student_id = $2", [sid, st_id])
        if a:
            drive = query_one("SELECT * FROM mock_drives WHERE id = $1", [a.get("mock_drive_id")]) if a.get("mock_drive_id") else None
            out["attempt"] = {"id": a["id"], "driveTitle": (drive or {}).get("title"), "createdAt": a.get("created_at"),
                              "machine": ev.machine_overall(a),
                              "code": [{"question": i["question"], "code": i.get("code"), "language": i.get("language")}
                                       for i in ev.attempt_items(a, drive) if i["section"] in ("machine", "coding") and i.get("code")]}
    if out["url"] and "github.com" in out["url"].lower():
        check = query_one("SELECT * FROM github_verifications WHERE student_id = $1 AND repo_url = $2 ORDER BY id DESC LIMIT 1", [st_id, out["url"]])
        if check:
            out["githubCheck"] = {**check, "analysis": safe_json_parse(check.get("analysis_json"), {}),
                                  "skills": safe_json_parse(check.get("skills_json"), [])}
    return out


@router.get("/mentor/vivas/{req_id}")
def viva_detail(req_id: int, s: Scope = Depends(_scope)):
    req = _viva(s, req_id, active=False)
    st = query_one("""SELECT sp.id, sp.branch, sp.roll_no, sp.batch_year, sp.readiness_score, sp.github_username, u.name, u.email
                      FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.id = $1""", [req["student_id"]])
    attempts = _viva_attempts([req["student_id"]])
    session = _viva_session(req, attempts, datetime.now())
    session["studentActive"] = req["student_id"] in s.active_ids
    subject = session["subjectKey"]
    related = [x for x in query_all("SELECT * FROM mentor_requests WHERE student_id = $1 AND request_type IN ('walkthrough', 'viva') ORDER BY id",
                                    [req["student_id"]]) if _viva_subject(x) == subject]
    skill = query_one("SELECT id, name, state, proficiency_level FROM skills WHERE id = $1", [req["skill_id"]]) if req.get("skill_id") else None
    legacy = query_one("SELECT * FROM mentor_evaluations WHERE source_type = 'viva' AND source_id = $1 ORDER BY id DESC LIMIT 1", [req["id"]])
    return {
        "session": session, "student": st, "skill": skill, "source": _viva_source_detail(req),
        "events": query_all("SELECT * FROM viva_events WHERE request_id = $1 ORDER BY id", [req["id"]]),
        "attempts": [a for a in attempts if a["subject_key"] == subject],
        "sessionsForSubject": [{"id": x["id"], "title": x["title"], "status": x.get("status"),
                                "statusLabel": ev.VIVA_STATUS_LABELS.get(x.get("status"), x.get("status")),
                                "scheduled_at": x.get("scheduled_at"), "cancel_reason": x.get("cancel_reason")} for x in related],
        "legacyEvaluation": legacy and {**legacy, "rubric": safe_json_parse(legacy.get("rubric_json"), {})},
        "rubric": VIVA_RUBRIC, "scale": RUBRIC_SCALE, "verdicts": VERDICTS, "outcomes": ev.VIVA_OUTCOMES,
        "proficiencyLevels": att.PROFICIENCY_LEVELS,
    }


def _viva_questions(raw: Any) -> List[dict]:
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail="questions must be a list.")
    out = []
    for i, q in enumerate(raw[:40]):
        if not isinstance(q, dict):
            continue
        text = _clean(q.get("question"), 1000)
        if not text:
            continue
        out.append({"question": text, "answer": _clean(q.get("answer"), 4000),
                    "rating": _int(q.get("rating"), f"Rating for question {i + 1}", 0, RUBRIC_SCALE),
                    "notes": _clean(q.get("notes"), 1000)})
    if not out:
        raise HTTPException(status_code=400, detail="Record at least one technical question you asked and the student's answer.")
    if any(not q["answer"] for q in out):
        raise HTTPException(status_code=400, detail="Record the student's answer for every question (write \"No answer\" if they could not answer).")
    return out


@router.post("/mentor/vivas/{req_id}/evaluate")
@transactional
def evaluate_viva(req_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    """Record one attempt: questions & answers, rubric, observations, outcome; updates the skill and the student's record."""
    s.need("evaluation")
    req = _viva(s, req_id)
    if req.get("status") not in VIVA_OPEN_STATES:
        raise HTTPException(status_code=409, detail=f"This session is already {ev.VIVA_STATUS_LABELS.get(req.get('status'), req.get('status')).lower()}.")
    questions = _viva_questions(body.get("questions"))
    outcome = _choice(body.get("outcome"), tuple(ev.VIVA_OUTCOMES), "outcome")
    if not outcome:
        raise HTTPException(status_code=400, detail="Choose the outcome of the session.")
    observations = _clean(body.get("observations"), 4000)
    if not observations:
        raise HTTPException(status_code=400, detail="Record your observations from the session.")
    recommendations = _clean(body.get("recommendations"), 4000)
    if outcome != "passed" and not recommendations:
        raise HTTPException(status_code=400, detail="Give improvement recommendations when the student has not passed.")
    comments = _clean(body.get("comments"), 4000)
    strengths = _clean(body.get("strengths"), 2000)
    code_notes = _clean(body.get("codeNotes"), 4000)
    proficiency = _choice(body.get("proficiencyLevel"), att.PROFICIENCY_LEVELS, "proficiencyLevel")
    _rubric_total("viva", body.get("rubric"))  # validate before anything is written
    try:
        integrity = ig.check_integrity_input(body.get("liveModification"), body.get("coherence"))
        basis = ig.check_basis(body.get("basis")) if outcome == "not_competent" else None
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not _choice(body.get("verdict"), VERDICTS, "verdict"):
        raise HTTPException(status_code=400, detail="Choose an overall verdict.")
    evaluation = _save_evaluation(s, "viva", req["id"], req["student_id"], body.get("rubric"), body.get("verdict"), observations)
    score_pct = ev.pct(evaluation["total"], evaluation["max"])
    subject = _viva_subject(req)
    prior = query_all("SELECT attempt_no, score_pct FROM viva_evaluations WHERE student_id = $1 AND subject_key = $2 ORDER BY attempt_no, id",
                      [req["student_id"], subject])
    previous_pct = prior[-1]["score_pct"] if prior else None
    attempt_no = (prior[-1]["attempt_no"] if prior else 0) + 1
    trend = ev.trend(score_pct, previous_pct)
    now = _now_iso()
    row = query_one(
        """INSERT INTO viva_evaluations (college_id, request_id, student_id, mentor_id, evaluator_id, evaluator_name, subject_key, subject_label,
               attempt_no, questions_json, rubric_json, understanding, explanation, total_score, max_score, score_pct, previous_score_pct,
               trend, verdict, outcome, code_reviewed, code_notes, observations, comments, strengths, recommendations, created_at,
               live_modification_json, coherence_json, decision_basis)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30) RETURNING *""",
        [s.cid, req["id"], req["student_id"], s.mid, s.user["id"], s.user["name"], subject, req.get("source_label") or req["title"],
         attempt_no, json.dumps(questions), json.dumps(evaluation["scores"]), evaluation["scores"].get("understanding"),
         evaluation["scores"].get("walkthrough"), evaluation["total"], evaluation["max"], score_pct, previous_pct, trend,
         evaluation["verdict"], outcome, bool(code_notes) or bool(body.get("codeReviewed")), code_notes, observations, comments,
         strengths, recommendations, now, json.dumps(integrity.get("liveModification")) if integrity.get("liveModification") else None,
         json.dumps(integrity.get("coherence")) if integrity.get("coherence") else None, basis])
    status = {"passed": "completed", "follow_up": "follow_up", "not_competent": "rejected"}[outcome]
    summary = f"{ev.VIVA_OUTCOMES[outcome]}: {evaluation['total']}/{evaluation['max']} ({score_pct}%)"
    query("""UPDATE mentor_requests SET status = $1, score = $2, rubric_notes = $3, outcome_notes = $4, decided_by = $5, decided_at = $6,
             mentor_id = $5, updated_at = $6 WHERE id = $7""",
          [status, round(score_pct or 0), observations, comments or summary, s.user["id"], now, req["id"]])
    _viva_event(s, req, "evaluated", status, summary)

    # competency & progress records
    skill_note = None
    skill = query_one("SELECT * FROM skills WHERE id = $1 AND student_id = $2", [req["skill_id"], req["student_id"]]) if req.get("skill_id") else None
    if skill:
        if outcome == "passed":
            level = proficiency or ("Advanced" if (score_pct or 0) >= 85 else "Intermediate" if (score_pct or 0) >= 65 else "Beginner")
            att.verify_skill(skill, s.user["name"], max(att.PROFICIENCY_CONFIDENCE.get(level, 75), round(score_pct or 0)),
                             observations, f"Mentor {req.get('request_type') or 'viva'}", proficiency=level)
            skill_note = f"{skill['name']} verified ({level})."
        elif skill.get("state") != "Verified":
            query("UPDATE skills SET explanation = $1 WHERE id = $2",
                  [f"{(req.get('request_type') or 'Viva').title()} attempt {attempt_no}: {ev.VIVA_OUTCOMES[outcome]}. {recommendations or ''}".strip(), skill["id"]])
            skill_note = f"{skill['name']} is not verified yet; the recommendations were added to it."
    query("""INSERT INTO mentor_feedback (college_id, mentor_id, student_id, category, rating, strengths, improvements, comments,
             shared_with_student, related_type, related_id, created_at) VALUES ($1,$2,$3,'Technical',$4,$5,$6,$7,TRUE,'viva',$8,$9)""",
          [s.cid, s.mid, req["student_id"], max(1, min(5, round((score_pct or 0) / 20))), strengths, recommendations,
           f"{(req.get('request_type') or 'viva').title()} \"{req['title']}\" attempt {attempt_no}: {summary}. {comments or ''}".strip(), row["id"], now])
    _notify(req["student_id"], s.cid, f"{(req.get('request_type') or 'Viva').title()} evaluated: {req['title']}",
            f"{s.user['name']}: {summary}." + (f" Recommendations: {recommendations}" if recommendations else ""),
            "success" if outcome == "passed" else "warning")
    _audit(s.user, "MENTOR_VIVA_EVALUATED", s.cid, "mentor_request", req["id"],
           {"studentId": req["student_id"], "attempt": attempt_no, "scorePct": score_pct, "previousPct": previous_pct, "trend": trend,
            "outcome": outcome, "skillId": req.get("skill_id"), "decisionBasis": basis,
            "liveModification": (integrity.get("liveModification") or {}).get("outcome"),
            "coherence": (integrity.get("coherence") or {}).get("assessment")})
    return {"message": f"Attempt {attempt_no} recorded. {summary}." + (f" {skill_note}" if skill_note else ""),
            "attempt": _viva_attempt_out(row), "status": status}


def _rubric_total(source_type: str, rubric: Any):
    criteria = RUBRICS[source_type]
    if not isinstance(rubric, dict):
        raise HTTPException(status_code=400, detail="rubric must be an object of criterion scores.")
    scores = {}
    for c in criteria:
        scores[c["key"]] = _int(rubric.get(c["key"]), c["label"], 0, RUBRIC_SCALE)
        if scores[c["key"]] is None:
            raise HTTPException(status_code=400, detail=f"Score every rubric criterion ({c['label']} is missing).")
    return scores, sum(scores.values()), len(criteria) * RUBRIC_SCALE


def _save_evaluation(s: Scope, source_type: str, source_id: int, student_id: int, rubric: Any, verdict: Optional[str],
                     comments: Optional[str]) -> dict:
    scores, total, max_score = _rubric_total(source_type, rubric)
    verdict = _choice(verdict, VERDICTS, "verdict")
    if not verdict:
        raise HTTPException(status_code=400, detail="Choose an overall verdict.")
    now = _now_iso()
    existing = query_one("SELECT id FROM mentor_evaluations WHERE source_type = $1 AND source_id = $2 AND mentor_id = $3",
                         [source_type, source_id, s.mid])
    if existing:
        query("""UPDATE mentor_evaluations SET rubric_json = $1, total_score = $2, max_score = $3, verdict = $4, comments = $5,
                 updated_at = $6 WHERE id = $7""", [json.dumps(scores), total, max_score, verdict, comments, now, existing["id"]])
        row_id = existing["id"]
    else:
        row_id = query_one(
            """INSERT INTO mentor_evaluations (college_id, mentor_id, student_id, source_type, source_id, rubric_json, total_score,
                   max_score, verdict, comments, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) RETURNING id""",
            [s.cid, s.mid, student_id, source_type, source_id, json.dumps(scores), total, max_score, verdict, comments, now])["id"]
    return {"id": row_id, "total": total, "max": max_score, "verdict": verdict, "updated": bool(existing), "scores": scores}


def _verify_skill(s: Scope, skill: dict, confidence: int, note: Optional[str], source: str, months: Optional[int] = None):
    att.verify_skill(skill, s.user["name"], confidence, note, source, months)


@router.post("/mentor/requests/{req_id}/decision")
@transactional
def decide_request(req_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    """approve / reject / schedule an attestation, walkthrough or viva. Approving can carry a viva rubric."""
    s.need("verification")
    req = _visible_request(s, req_id)
    decision = _choice(body.get("decision"), ("approve", "reject", "schedule"), "decision")
    if not decision:
        raise HTTPException(status_code=400, detail="decision is required.")
    if req.get("status") in ("completed", "rejected"):
        raise HTTPException(status_code=409, detail=f"This request is already {req['status']}.")
    notes = _clean(body.get("notes"))
    now = _now_iso()
    if req.get("request_type") == "attestation" and decision == "schedule":
        return attestation_practical(req["id"], {**body, "action": "schedule", "instructions": notes}, s)
    if decision == "schedule":
        when = _valid_date(body.get("scheduledAt"), "Date and time", required=True)
        query("""UPDATE mentor_requests SET status = 'scheduled', scheduled_at = $1, mode = COALESCE($2, mode),
                 location = COALESCE($3, location), mentor_id = $4, updated_at = $5 WHERE id = $6""",
              [when, _clean(body.get("mode"), 40), _clean(body.get("location"), 300), s.user["id"], now, req["id"]])
        _notify(req["student_id"], s.cid, f"Viva scheduled: {req['title']}", f"{s.user['name']} scheduled your walkthrough/viva on {when}.")
        _audit(s.user, "MENTOR_VIVA_SCHEDULED", s.cid, "mentor_request", req["id"], {"at": when})
        return {"message": "Session scheduled; the student has been notified."}

    if req.get("request_type") == "attestation":
        verdict_level = {"Exceeds expectations": "Advanced", "Meets expectations": "Intermediate"}.get(body.get("verdict"), "Intermediate")
        return _decide_attestation(s, req, {**body, "comments": notes, "proficiencyLevel": body.get("proficiencyLevel") or (verdict_level if decision == "approve" else None)})
    if decision == "reject" and not notes:
        raise HTTPException(status_code=400, detail="Give the student a reason when rejecting.")
    score = _int(body.get("score"), "score", 0, 100)
    evaluation = None
    if body.get("rubric"):
        evaluation = _save_evaluation(s, "viva", req["id"], req["student_id"], body["rubric"], body.get("verdict"), notes)
        if score is None:
            score = round(evaluation["total"] * 100 / evaluation["max"])
    status = "completed" if decision == "approve" else "rejected"
    query("""UPDATE mentor_requests SET status = $1, score = COALESCE($2, score), rubric_notes = COALESCE($3, rubric_notes),
             outcome_notes = $3, decided_by = $4, decided_at = $5, mentor_id = $4, updated_at = $5 WHERE id = $6""",
          [status, score, notes, s.user["id"], now, req["id"]])
    skill_id = _skill_id_of(req)
    skill = query_one("SELECT * FROM skills WHERE id = $1 AND student_id = $2", [skill_id, req["student_id"]]) if skill_id else None
    if skill:
        if decision == "approve":
            _verify_skill(s, skill, max(70, score or 80), notes, "Mentor Attestation")
        else:
            query("UPDATE skills SET state = 'Claimed', explanation = $1 WHERE id = $2", [f"Attestation declined: {notes}", skill["id"]])
    _notify(req["student_id"], s.cid, f"{req.get('request_type', 'Request').title()} {'approved' if decision == 'approve' else 'declined'}: {req['title']}",
            notes or f"{s.user['name']} approved your request.", "success" if decision == "approve" else "warning")
    _audit(s.user, "MENTOR_ATTESTATION_APPROVED" if decision == "approve" else "MENTOR_ATTESTATION_REJECTED", s.cid, "mentor_request",
           req["id"], {"studentId": req["student_id"], "score": score, "skillId": skill_id, "evaluation": evaluation})
    return {"message": "Approved." if decision == "approve" else "Rejected; the student has been told why.",
            "skillUpdated": bool(skill)}


# ----------------------------------------------------------------------------------------------------------------
# skill assessment
# ----------------------------------------------------------------------------------------------------------------
@router.get("/mentor/skills")
def list_skills(s: Scope = Depends(_scope)):
    studs = _students(s.all_ids)
    skills = _rows_for("skills", s.all_ids, order="student_id, name")
    evidence = _rows_for("evidence_items", s.all_ids)
    out = []
    for sk in skills:
        name = sk["name"].lower()
        out.append({**sk, "student_name": (studs.get(sk["student_id"]) or {}).get("name"),
                    "studentActive": sk["student_id"] in s.active_ids,
                    "evidence": [{"id": e["id"], "title": e["title"], "type": e["type"], "status": e["status"],
                                  "source_url": e.get("source_url"), "file_url": e.get("file_url"),
                                  "fileAvailable": file_available(e.get("file_url")), "created_at": e.get("created_at"),
                                  "verified_by": e.get("verified_by")}
                                 for e in evidence if e["student_id"] == sk["student_id"]
                                 and name in [str(x).lower() for x in safe_json_parse(e.get("linked_skills_json"), []) or []]]})
    return {"skills": out}


@router.post("/mentor/skills/{skill_id}/assess")
@transactional
def assess_skill(skill_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("verification")
    skill = get_tenant_row(s.user, "skills", skill_id)
    if skill["student_id"] not in s.active_ids:
        raise HTTPException(status_code=404, detail="Not found.")
    decision = _choice(body.get("decision"), ("verify", "reject", "expire"), "decision")
    if not decision:
        raise HTTPException(status_code=400, detail="decision is required.")
    notes = _clean(body.get("notes"))
    if decision != "verify" and not notes:
        raise HTTPException(status_code=400, detail="Explain the decision so the student knows what to do next.")
    if decision == "verify":
        confidence = _int(body.get("confidence"), "confidence", 0, 100, 85)
        months = _int(body.get("validityMonths"), "validityMonths", 1, 36)
        _verify_skill(s, skill, confidence, notes, _clean(body.get("method"), 80) or "Mentor Assessment", months)
    elif decision == "reject":
        query("UPDATE skills SET state = 'Claimed', confidence = CASE WHEN confidence > 40 THEN 40 ELSE confidence END, "
              "explanation = $1 WHERE id = $2", [f"Not verified by mentor: {notes}", skill["id"]])
    else:
        query("UPDATE skills SET state = 'Expired', explanation = $1 WHERE id = $2", [f"Marked expired by mentor: {notes}", skill["id"]])
    _notify(skill["student_id"], s.cid, f"Skill {skill['name']}: {'verified' if decision == 'verify' else 'needs more evidence' if decision == 'reject' else 'expired'}",
            notes or f"{s.user['name']} verified your {skill['name']} competency.", "success" if decision == "verify" else "warning")
    after = query_one("SELECT state, confidence FROM skills WHERE id = $1", [skill["id"]]) or {}
    _audit(s.user, f"MENTOR_SKILL_{decision.upper()}", s.cid, "skill", skill["id"],
           {"studentId": skill["student_id"], "skill": skill["name"], "notes": notes,
            "state": {"from": skill.get("state"), "to": after.get("state")}, "confidence": {"from": skill.get("confidence"), "to": after.get("confidence")}})
    return {"message": f"{skill['name']} {'verified' if decision == 'verify' else 'updated'}."}


# ----------------------------------------------------------------------------------------------------------------
# GitHub project verification
# ----------------------------------------------------------------------------------------------------------------
def _is_github(e: dict) -> bool:
    return "github" in (e.get("type") or "").lower() or "github.com" in (e.get("source_url") or "").lower()


OWNERSHIP = ("Sole author", "Major contributor", "Minor contributor", "Not demonstrated")
GITHUB_DECISIONS = ("Verified", "Needs Info", "Rejected")


def _gh_status(checks: List[dict], evidence: List[dict]) -> dict:
    """Current project verification status for the student profile."""
    latest = checks[0] if checks else None
    if latest:
        return {"status": latest["decision"], "by": latest.get("verifier_name"), "at": latest.get("created_at"), "repo": latest.get("repo_url"),
                "ownership": latest.get("ownership"), "qualityRating": latest.get("quality_rating")}
    verified = next((e for e in evidence if e.get("status") == "Verified"), None)
    if verified:
        return {"status": "Verified", "by": verified.get("verified_by"), "at": None, "repo": verified.get("source_url")}
    if evidence:
        return {"status": evidence[0].get("status") or "Pending", "by": None, "at": None, "repo": evidence[0].get("source_url")}
    return {"status": "Not submitted", "by": None, "at": None, "repo": None}


@router.get("/mentor/github")
def github_overview(s: Scope = Depends(_scope)):
    studs = _students(s.all_ids)
    evidence = [e for e in _rows_for("evidence_items", s.all_ids) if _is_github(e)]
    checks = _rows_for("github_verifications", s.all_ids)
    skills = _rows_for("skills", s.all_ids, order="name")
    students = []
    for sid in s.all_ids:
        st = studs.get(sid) or {}
        ev = [e for e in evidence if e["student_id"] == sid]
        mine = [c for c in checks if c["student_id"] == sid]
        students.append({"id": sid, "name": st.get("name"), "branch": st.get("branch"), "githubUsername": st.get("github_username"),
                         "githubProjectUrl": st.get("github_project_url"), "githubConnected": bool(st.get("github_connected")),
                         "active": sid in s.active_ids, "verification": _gh_status(mine, ev),
                         "skills": [k["name"] for k in skills if k["student_id"] == sid],
                         "history": [{**c, "skills": safe_json_parse(c.get("skills_json"), []), "analysis": safe_json_parse(c.get("analysis_json"), {})}
                                     for c in mine],
                         "evidence": [{**e, "linkedSkills": safe_json_parse(e.get("linked_skills_json"), []),
                                       "analysis": safe_json_parse(e.get("github_analysis_json"), {})} for e in ev]})
    return {"students": students, "ownershipOptions": OWNERSHIP, "decisions": GITHUB_DECISIONS}


def _record_github_check(s: Scope, ev: dict, decision: str, body: Dict[str, Any], analysis: Optional[dict] = None) -> dict:
    stored = safe_json_parse(ev.get("github_analysis_json"), {}) or {}
    a = analysis or stored
    pct = a.get("studentContributionPercent") if isinstance(a, dict) else None
    keep = {k: a.get(k) for k in ("fullName", "repoUrl", "description", "defaultBranch", "stars", "forks", "totalMembers", "languages",
                                    "studentContributionPercent", "mappedSkills", "complexityRating", "topMainBranchCommitter", "live",
                                    "analyzedAt") if isinstance(a, dict) and k in a}
    return query_one(
        """INSERT INTO github_verifications (college_id, student_id, evidence_id, repo_url, decision, ownership, quality_rating, contribution_pct,
               observations, comments, skills_json, analysis_json, verifier_id, verifier_name, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *""",
        [s.cid, ev["student_id"], ev["id"], ev.get("source_url") or "", decision,
         _choice(body.get("ownership"), OWNERSHIP, "ownership"), _int(body.get("qualityRating"), "qualityRating", 1, 5),
         float(pct) if isinstance(pct, (int, float)) else None, _clean(body.get("observations"), 4000),
         _clean(body.get("comments") if body.get("comments") is not None else body.get("note"), 2000),
         json.dumps(safe_json_parse(ev.get("linked_skills_json"), []) or []), json.dumps(keep), s.user["id"], s.user["name"], _now_iso()])


@router.post("/mentor/evidence/{ev_id}/decide")
@transactional
def decide_mentor_evidence(ev_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    """Verify, reject or ask for more on any evidence item of an actively allocated student (GitHub items also log a check)."""
    s.need("verification")
    ev = get_tenant_row(s.user, "evidence_items", ev_id)
    if ev["student_id"] not in s.active_ids:
        raise HTTPException(status_code=404, detail="Not found.")
    if body.get("decision") in ("Rejected", "Needs Info") and not _clean(body.get("note")):
        raise HTTPException(status_code=400, detail="Add a note telling the student what is missing.")
    from .roles_routes import decide_evidence  # shared rules: file checks, skill updates, notifications, audit
    result = decide_evidence(ev_id, body, s.user)
    if _is_github(ev):
        _record_github_check(s, ev, body.get("decision") or "Verified", body)
    return result


@router.post("/mentor/github/verify")
@transactional
def verify_github_project(body: Dict[str, Any], s: Scope = Depends(_scope)):
    """Verify a student's GitHub project with ownership, quality, observations and comments. Uses the same evidence rules
    as the evidence centre (linked skills become Verified), and keeps every verification in github_verifications."""
    s.need("verification")
    st = s.student(body.get("studentId"))
    decision = _choice(body.get("decision"), GITHUB_DECISIONS, "decision")
    if not decision:
        raise HTTPException(status_code=400, detail="decision is required.")
    comments = _clean(body.get("comments"), 2000)
    observations = _clean(body.get("observations"), 4000)
    if decision != "Verified" and not comments:
        raise HTTPException(status_code=400, detail="Tell the student what is missing or why the project was not verified.")
    ownership = _choice(body.get("ownership"), OWNERSHIP, "ownership")
    if decision == "Verified" and not ownership:
        raise HTTPException(status_code=400, detail="Record the student's ownership of the project before verifying it.")
    if decision == "Verified" and ownership == "Not demonstrated":
        raise HTTPException(status_code=400, detail="A project cannot be verified when ownership was not demonstrated.")
    skills = [str(x).strip()[:120] for x in (body.get("skills") or []) if str(x).strip()][:15]
    analysis = body.get("analysis") if isinstance(body.get("analysis"), dict) else None
    if body.get("evidenceId"):
        ev = get_tenant_row(s.user, "evidence_items", body["evidenceId"])
        if ev["student_id"] != st["id"] or not _is_github(ev):
            raise HTTPException(status_code=400, detail="That evidence is not one of this student's GitHub projects.")
    else:
        url = _clean(body.get("repoUrl"), 500) or st.get("github_project_url")
        if not url or "github.com/" not in url.lower() or not url.lower().startswith(("http://", "https://")):
            raise HTTPException(status_code=400, detail="Give the GitHub repository URL (https://github.com/owner/repo).")
        ev = query_one("SELECT * FROM evidence_items WHERE student_id = $1 AND LOWER(source_url) = LOWER($2) ORDER BY id DESC LIMIT 1", [st["id"], url])
        if not ev:   # the profile's project link has no evidence item yet: create one so the decision is stored like any evidence
            ev = query_one(
                """INSERT INTO evidence_items (student_id, college_id, type, title, source_url, linked_skills_json, status, ai_suggestion,
                       github_analysis_json) VALUES ($1,$2,'github_repo',$3,$4,$5,'Pending',$6,$7) RETURNING *""",
                [st["id"], s.cid, f"GitHub project: {url.rstrip('/').split('github.com/')[-1]}", url, json.dumps(skills),
                 "Added by the mentor for project verification.", json.dumps(analysis or {})])
    if skills:   # add the mentor's skills to what the student linked; never drop the student's own claims
        existing = [str(x) for x in (safe_json_parse(ev.get("linked_skills_json"), []) or [])]
        merged = existing + [k for k in skills if k.lower() not in {e.lower() for e in existing}]
        query("UPDATE evidence_items SET linked_skills_json = $1 WHERE id = $2", [json.dumps(merged), ev["id"]])
        ev = {**ev, "linked_skills_json": json.dumps(merged)}
    if analysis:
        query("UPDATE evidence_items SET github_analysis_json = $1 WHERE id = $2", [json.dumps(analysis), ev["id"]])
    from .roles_routes import decide_evidence
    note = " ".join(x for x in (f"[{ownership}]" if ownership else None, comments) if x)
    decide_evidence(ev["id"], {"decision": decision, "note": note}, s.user)
    row = _record_github_check(s, ev, decision, {**body, "ownership": ownership}, analysis)
    _audit(s.user, "MENTOR_GITHUB_PROJECT_" + decision.upper().replace(" ", "_"), s.cid, "evidence", ev["id"],
           {"studentId": st["id"], "repo": ev.get("source_url"), "ownership": ownership, "quality": row.get("quality_rating")})
    return {"message": {"Verified": "Project verified; linked skills are now Verified on the student's profile.",
                        "Needs Info": "Asked the student for more information.", "Rejected": "Project verification rejected."}[decision],
            "verification": row, "evidenceId": ev["id"]}


# ----------------------------------------------------------------------------------------------------------------
# assessment evaluation (detailed review; machine results stay untouched)
# ----------------------------------------------------------------------------------------------------------------
def _review_out(r: dict) -> dict:
    return {**r, "marks": safe_json_parse(r.get("question_marks_json"), []) or [], "rubric": safe_json_parse(r.get("rubric_json"), {}) or {},
            "recommendedTasks": safe_json_parse(r.get("recommended_tasks_json"), []) or [],
            "createdTaskIds": safe_json_parse(r.get("created_task_ids_json"), []) or []}


def _reviews_by_attempt(attempt_ids: List[int]) -> Dict[int, List[dict]]:
    if not attempt_ids:
        return {}
    ph, params = _in(attempt_ids)
    out: Dict[int, List[dict]] = {}
    for r in query_all(f"SELECT * FROM assessment_reviews WHERE attempt_id IN ({ph}) ORDER BY attempt_id, version, id", params):
        out.setdefault(r["attempt_id"], []).append(_review_out(r))
    return out


def _attempt_in_scope(s: Scope, attempt_id: int, active: bool = False) -> dict:
    a = get_tenant_row(s.user, "mock_attempts", attempt_id)
    if a["student_id"] not in (s.active_ids if active else s.all_ids):
        raise HTTPException(status_code=404, detail="Not found.")
    return a


@router.get("/mentor/assessments")
def list_assessments(s: Scope = Depends(_scope)):
    studs = _students(s.all_ids)
    evals = {e["source_id"]: {**e, "rubric": safe_json_parse(e.get("rubric_json"), {})} for e in query_all(
        "SELECT * FROM mentor_evaluations WHERE mentor_id = $1 AND source_type = 'mock_attempt'", [s.mid])}
    drives = {d["id"]: d for d in query_all("SELECT id, title, company_name, drive_category FROM mock_drives WHERE college_id = $1", [s.cid])}
    attempts = _rows_for("mock_attempts", s.all_ids, order="student_id, id")
    reviews = _reviews_by_attempt([a["id"] for a in attempts])
    out, last_pct = [], {}
    for a in attempts:
        d = drives.get(a.get("mock_drive_id")) or {}
        machine = ev.machine_overall(a)
        prev = last_pct.get(a["student_id"])
        last_pct[a["student_id"]] = machine["pct"]
        latest = (reviews.get(a["id"]) or [None])[-1]
        out.append({**{k: v for k, v in a.items() if not k.endswith("_json")}, "pct": machine["pct"], "machine": machine,
                    "rounds": ev.machine_rounds(a), "student_name": (studs.get(a["student_id"]) or {}).get("name"),
                    "branch": (studs.get(a["student_id"]) or {}).get("branch"),
                    "drive_title": d.get("title"), "company_name": d.get("company_name"), "drive_category": d.get("drive_category"),
                    "weakTopics": safe_json_parse(a.get("weak_topics_json"), []), "evaluation": evals.get(a["id"]),
                    "review": latest and {k: latest[k] for k in ("id", "version", "mentor_name", "mentor_score", "mentor_max", "mentor_pct",
                                                                 "final_result", "verdict", "created_at")},
                    "reviewCount": len(reviews.get(a["id"]) or []), "previousPct": prev, "trend": ev.trend(machine["pct"], prev),
                    "studentActive": a["student_id"] in s.active_ids})
    out.sort(key=lambda x: x["id"], reverse=True)
    return {"attempts": out, "rubric": ASSESSMENT_RUBRIC, "scale": RUBRIC_SCALE, "verdicts": VERDICTS, "finalResults": ev.FINAL_RESULTS,
            "trendLabels": ev.TREND_LABELS}


@router.get("/mentor/assessments/{attempt_id}")
def assessment_detail(attempt_id: int, s: Scope = Depends(_scope)):
    a = _attempt_in_scope(s, attempt_id)
    drive = query_one("SELECT * FROM mock_drives WHERE id = $1", [a.get("mock_drive_id")]) if a.get("mock_drive_id") else None
    st = query_one("""SELECT sp.id, sp.branch, sp.roll_no, sp.batch_year, sp.cgpa, sp.readiness_score, u.name, u.email
                      FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.id = $1""", [a["student_id"]])
    machine = ev.machine_overall(a)
    rounds = ev.machine_rounds(a)
    all_attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id", [a["student_id"]])
    reviews = _reviews_by_attempt([x["id"] for x in all_attempts])
    drive_titles = {d["id"]: d["title"] for d in query_all("SELECT id, title FROM mock_drives WHERE college_id = $1", [s.cid])}

    def brief(x: dict) -> dict:
        m = ev.machine_overall(x)
        latest = (reviews.get(x["id"]) or [None])[-1]
        return {"id": x["id"], "createdAt": x.get("created_at"), "driveTitle": drive_titles.get(x.get("mock_drive_id")),
                "sameDrive": x.get("mock_drive_id") == a.get("mock_drive_id"), "machinePct": m["pct"], "qualified": m["qualified"],
                "rounds": ev.machine_rounds(x), "mentorPct": latest and latest["mentor_pct"],
                "finalResult": latest and latest["final_result"]}

    earlier = [brief(x) for x in all_attempts if x["id"] < a["id"]]
    later = [brief(x) for x in all_attempts if x["id"] > a["id"]]
    prev = earlier[-1] if earlier else None
    my_reviews = reviews.get(a["id"]) or []
    latest = my_reviews[-1] if my_reviews else None
    comparison = None
    if prev:
        prev_rounds = {r["key"]: r for r in prev["rounds"]}
        comparison = {
            "previousAttemptId": prev["id"], "previousDate": prev["createdAt"],
            "machine": {"current": machine["pct"], "previous": prev["machinePct"], "delta": ev.delta(machine["pct"], prev["machinePct"]),
                        "trend": ev.trend(machine["pct"], prev["machinePct"])},
            "mentor": {"current": latest and latest["mentor_pct"], "previous": prev["mentorPct"],
                       "delta": ev.delta(latest and latest["mentor_pct"], prev["mentorPct"]),
                       "trend": ev.trend(latest and latest["mentor_pct"], prev["mentorPct"]) if latest and prev["mentorPct"] is not None else None},
            "rounds": [{"key": r["key"], "label": r["label"], "current": r["pct"], "previous": (prev_rounds.get(r["key"]) or {}).get("pct"),
                        "delta": ev.delta(r["pct"], (prev_rounds.get(r["key"]) or {}).get("pct")),
                        "trend": ev.trend(r["pct"], (prev_rounds.get(r["key"]) or {}).get("pct"))} for r in rounds],
        }
    legacy = query_one("SELECT * FROM mentor_evaluations WHERE source_type = 'mock_attempt' AND source_id = $1 AND mentor_id = $2", [a["id"], s.mid])
    return {
        "attempt": {"id": a["id"], "createdAt": a.get("created_at"), "status": a.get("status"), "targetRole": a.get("target_role"),
                    "proctoringStatus": a.get("proctoring_status"), "escCount": a.get("esc_count"), "qualified": bool(a.get("qualified")),
                    "monthLabel": a.get("month_label"), "academicYear": a.get("academic_year"),
                    "answersRecorded": bool(ev.attempt_answers(a))},
        "drive": drive and {"id": drive["id"], "title": drive.get("title"), "company": drive.get("company_name"),
                            "category": drive.get("drive_category") or "Mock drive", "scheduledDate": drive.get("scheduled_date"),
                            "rounds": safe_json_parse(drive.get("rounds_config_json"), []), "targetRole": drive.get("target_role")},
        "student": st, "machine": {**machine, "rounds": rounds}, "ai": ev.ai_summary(a), "items": ev.attempt_items(a, drive),
        "reviews": my_reviews, "latestReview": latest, "previousAttempts": earlier, "laterAttempts": later, "comparison": comparison,
        "legacyEvaluation": legacy and {**legacy, "rubric": safe_json_parse(legacy.get("rubric_json"), {})},
        "canReview": a["student_id"] in s.active_ids,
        "rubric": ASSESSMENT_RUBRIC, "scale": RUBRIC_SCALE, "verdicts": VERDICTS, "finalResults": ev.FINAL_RESULTS,
        "taskTypes": TASK_TYPES, "trendLabels": ev.TREND_LABELS,
    }


def _review_marks(items: List[dict], raw: Any) -> List[dict]:
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail="marks must be an object keyed by question.")
    out = []
    for it in items:
        entry = raw.get(it["key"])
        value = entry.get("marks") if isinstance(entry, dict) else entry
        where = f"{it['sectionLabel']}" + (f" Q{it['number']}" if it.get("number") else "")
        if value is None or value == "":
            raise HTTPException(status_code=400, detail=f"Give a mentor mark for every question ({where} is missing).")
        try:
            value = round(float(value), 2)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail=f"The mark for {where} must be a number.")
        if value < 0 or value > float(it["maxMarks"] or 0) + 1e-9:
            raise HTTPException(status_code=400, detail=f"The mark for {where} must be between 0 and {it['maxMarks']}.")
        comment = _clean(entry.get("comment"), 1500) if isinstance(entry, dict) else None
        machine = it.get("machineMarks")
        out.append({"key": it["key"], "section": it["section"], "sectionLabel": it["sectionLabel"], "number": it.get("number"),
                    "maxMarks": it["maxMarks"], "machineMarks": machine, "mentorMarks": value, "comment": comment,
                    "adjusted": machine is None or abs(float(machine) - value) > 0.005})
    return out


@router.post("/mentor/assessments/{attempt_id}/review")
@transactional
def review_assessment(attempt_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    """Submit the mentor's evaluation of one attempt. Each submission is a new version; machine scores are never changed."""
    s.need("evaluation")
    a = _attempt_in_scope(s, attempt_id, active=True)
    drive = query_one("SELECT * FROM mock_drives WHERE id = $1", [a.get("mock_drive_id")]) if a.get("mock_drive_id") else None
    items = ev.attempt_items(a, drive)
    if not items:
        raise HTTPException(status_code=409, detail="This attempt has no scored rounds to evaluate.")
    marks = _review_marks(items, body.get("marks"))
    scores, _, _ = _rubric_total("mock_attempt", body.get("rubric"))
    verdict = _choice(body.get("verdict"), VERDICTS, "verdict")
    final_result = _choice(body.get("finalResult"), ev.FINAL_RESULTS, "finalResult")
    if not verdict or not final_result:
        raise HTTPException(status_code=400, detail="Choose the overall verdict and the final result.")
    strengths = _clean(body.get("strengths"), 3000)
    weaknesses = _clean(body.get("weaknesses"), 3000)
    if not strengths or not weaknesses:
        raise HTTPException(status_code=400, detail="Identify the student's strengths and weaknesses.")
    comments = _clean(body.get("comments"), 4000)
    recommendations = _clean(body.get("recommendations"), 4000)
    raw_tasks = body.get("recommendedTasks") or []
    if not isinstance(raw_tasks, list) or len(raw_tasks) > 8:
        raise HTTPException(status_code=400, detail="Recommend at most 8 improvement tasks.")
    tasks = []
    for i, t in enumerate(raw_tasks):
        if not isinstance(t, dict) or not _clean(t.get("title")):
            continue
        item = {"title": _clean(t.get("title"), 200), "skillName": _clean(t.get("skillName"), 120) or "General",
                "description": _clean(t.get("description"), 3000), "dueDate": _valid_date(t.get("dueDate"), f"Task {i + 1} deadline"),
                "assign": bool(t.get("assign"))}
        if item["assign"]:
            if not item["description"] or not item["dueDate"]:
                raise HTTPException(status_code=400, detail=f"Task \"{item['title']}\" needs instructions and a deadline to be assigned.")
            if (_day(item["dueDate"]) or "") < _today():
                raise HTTPException(status_code=400, detail=f"Task \"{item['title']}\" has a deadline in the past.")
        tasks.append(item)
    if final_result != "Pass" and not (recommendations or tasks):
        raise HTTPException(status_code=400, detail="Recommend how the student should improve (text or improvement tasks).")

    machine = ev.machine_overall(a)
    mentor_score = round(sum(m["mentorMarks"] for m in marks), 2)
    mentor_max = round(sum(float(m["maxMarks"] or 0) for m in marks), 2)
    mentor_pct = ev.pct(mentor_score, mentor_max)
    student = s.student(a["student_id"])
    created_ids = []
    group = uuid.uuid4().hex
    for t in tasks:
        if t["assign"]:
            row = _insert_task(s, student, {"title": t["title"], "skill": t["skillName"], "description": t["description"],
                                            "outcomes": f"Improvement task from your mock assessment attempt #{a['id']} review.",
                                            "task_type": "practice", "priority": "High" if final_result == "Fail" else "Medium",
                                            "due": t["dueDate"], "start": None, "resources": []}, group)
            t["taskId"] = row["id"]
            created_ids.append(row["id"])
    version = (query_one("SELECT MAX(version) AS v FROM assessment_reviews WHERE attempt_id = $1", [a["id"]]) or {}).get("v") or 0
    row = query_one(
        """INSERT INTO assessment_reviews (college_id, attempt_id, student_id, mentor_id, mentor_name, version, question_marks_json, rubric_json,
               machine_score, machine_max, mentor_score, mentor_max, mentor_pct, verdict, final_result, strengths, weaknesses, comments,
               recommendations, recommended_tasks_json, created_task_ids_json, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *""",
        [s.cid, a["id"], a["student_id"], s.mid, s.user["name"], int(version) + 1, json.dumps(marks), json.dumps(scores),
         machine["score"], machine["total"], mentor_score, mentor_max, mentor_pct, verdict, final_result, strengths, weaknesses,
         comments, recommendations, json.dumps(tasks), json.dumps(created_ids), _now_iso()])
    _save_evaluation(s, "mock_attempt", a["id"], a["student_id"], scores, verdict, comments or recommendations)
    _notify(a["student_id"], s.cid, "Mentor evaluation of your mock assessment",
            f"{s.user['name']}: {final_result}, mentor score {mentor_score}/{mentor_max} ({mentor_pct}%). The automated score "
            f"{machine['score']}/{machine['total']} is unchanged." + (f" {len(created_ids)} improvement task(s) assigned." if created_ids else ""),
            "success" if final_result == "Pass" else "warning")
    _audit(s.user, "MENTOR_ASSESSMENT_EVALUATED", s.cid, "mock_attempt", a["id"],
           {"studentId": a["student_id"], "version": row["version"], "mentorScore": mentor_score, "mentorMax": mentor_max,
            "machineScore": machine["score"], "finalResult": final_result, "tasks": created_ids,
            "previous": query_one("SELECT version, mentor_score, mentor_max, final_result, mentor_name FROM assessment_reviews WHERE attempt_id = $1 AND version = $2",
                                  [a["id"], row["version"] - 1]) if row["version"] > 1 else None})
    return {"message": f"Evaluation v{row['version']} submitted ({final_result}, {mentor_pct}%)."
                       + (f" {len(created_ids)} improvement task(s) assigned." if created_ids else ""),
            "review": _review_out(row)}


# ----------------------------------------------------------------------------------------------------------------
# interview rubric review (its own six-criterion reports)
# ----------------------------------------------------------------------------------------------------------------
def _report_out(r: dict) -> dict:
    crit = ev.criteria_of(r)
    return {**{k: v for k, v in r.items() if k != "criteria_json"}, "criteria": crit}


def _interview_transcript(source_type: Optional[str], source_id: Any, student_id: int, cid: int) -> Optional[dict]:
    if source_type == "interview_submission" and source_id:
        x = query_one("SELECT * FROM mock_interview_submissions WHERE id = $1 AND student_id = $2", [source_id, student_id])
        if not x:
            return None
        t = query_one("SELECT title, target_role FROM mock_interview_tests WHERE id = $1", [x.get("test_id")]) or {}
        ai = safe_json_parse(x.get("evaluation_json"), {}) or {}
        per_q = ai.get("questionEvaluations") or []
        questions = safe_json_parse(x.get("questions_json"), []) or []
        answers = safe_json_parse(x.get("answers_json"), []) or []
        rows = []
        for i, q in enumerate(questions):
            qid = q.get("id", i + 1) if isinstance(q, dict) else i + 1
            e = next((p for p in per_q if isinstance(p, dict) and p.get("id") == qid), per_q[i] if i < len(per_q) else None)
            rows.append({"question": q.get("question") if isinstance(q, dict) else str(q),
                         "category": q.get("category") if isinstance(q, dict) else None,
                         "answer": answers[i] if i < len(answers) else None,
                         "aiScore": e and f"{e.get('score')}/{e.get('maxMarks')}", "aiFeedback": e and e.get("feedback")})
        return {"type": source_type, "id": x["id"], "title": t.get("title") or f"AI mock interview #{x['id']}", "targetRole": t.get("target_role"),
                "date": x.get("evaluated_at") or x.get("created_at"), "status": x.get("status"),
                "aiScore": {"score": x.get("total_score"), "max": x.get("max_score")},
                "aiVerdict": ai.get("readinessVerdict"), "aiFeedback": ai.get("overallFeedback"),
                "aiStrengths": ai.get("strengths") or [], "aiImprovements": ai.get("improvements") or [],
                "proctoring": ai.get("proctoringStatus"), "questions": rows}
    if source_type == "mock_attempt" and source_id:
        a = query_one("SELECT * FROM mock_attempts WHERE id = $1 AND student_id = $2", [source_id, student_id])
        if not a:
            return None
        drive = query_one("SELECT * FROM mock_drives WHERE id = $1", [a.get("mock_drive_id")]) if a.get("mock_drive_id") else None
        ai = ev.ai_summary(a)
        rows = [{"question": i["question"], "answer": i.get("answer"), "aiScore": i.get("aiScore"), "aiFeedback": i.get("aiFeedback")}
                for i in ev.attempt_items(a, drive) if i["section"] == "interview"]
        return {"type": source_type, "id": a["id"], "title": f"{(drive or {}).get('title') or 'Mock drive'}: interview round",
                "targetRole": a.get("target_role"), "date": a.get("created_at"), "status": a.get("status"),
                "aiScore": {"score": a.get("interview_score"), "max": a.get("interview_total")},
                "aiVerdict": ai["verdict"], "aiFeedback": ai["feedback"], "aiStrengths": ai["strengths"], "aiImprovements": ai["improvements"],
                "proctoring": a.get("proctoring_status"), "questions": rows}
    return None


def _interview_sources(student_id: int, cid: int, reviewed: set) -> List[dict]:
    out = []
    tests = {t["id"]: t for t in query_all("SELECT id, title, target_role FROM mock_interview_tests WHERE college_id = $1", [cid])}
    for x in query_all("SELECT id, test_id, status, total_score, max_score, created_at FROM mock_interview_submissions WHERE student_id = $1 ORDER BY id DESC",
                       [student_id]):
        if x.get("status") not in ("evaluated", "submitted", "completed"):
            continue
        t = tests.get(x.get("test_id")) or {}
        out.append({"type": "interview_submission", "id": x["id"], "label": t.get("title") or f"AI mock interview #{x['id']}",
                    "detail": f"AI {x.get('total_score')}/{x.get('max_score')} • {_day(x.get('created_at')) or ''}",
                    "date": x.get("created_at"), "reviewed": ("interview_submission", x["id"]) in reviewed})
    drives = {d["id"]: d["title"] for d in query_all("SELECT id, title FROM mock_drives WHERE college_id = $1", [cid])}
    for a in query_all("SELECT id, mock_drive_id, interview_score, interview_total, created_at FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC",
                       [student_id]):
        if int(a.get("interview_total") or 0) <= 0:
            continue
        out.append({"type": "mock_attempt", "id": a["id"], "label": f"{drives.get(a.get('mock_drive_id')) or 'Mock drive'}: interview round",
                    "detail": f"AI {a.get('interview_score')}/{a.get('interview_total')} • {_day(a.get('created_at')) or ''}",
                    "date": a.get("created_at"), "reviewed": ("mock_attempt", a["id"]) in reviewed})
    return out


@router.get("/mentor/interview-reviews")
def interview_reviews_overview(s: Scope = Depends(_scope)):
    studs = _students(s.all_ids)
    reports = [_report_out(r) for r in _rows_for("interview_reviews", s.all_ids, order="student_id, id")]
    reviewed = {(r["source_type"], r["source_id"]) for r in reports if r.get("source_id")}
    by_student: Dict[int, List[dict]] = {}
    for r in reports:
        by_student.setdefault(r["student_id"], []).append(r)
    students = []
    for sid in s.all_ids:
        st = studs.get(sid) or {}
        mine = by_student.get(sid, [])
        latest = mine[-1] if mine else None
        prev = mine[-2] if len(mine) > 1 else None
        students.append({"studentId": sid, "name": st.get("name"), "branch": st.get("branch"), "rollNo": st.get("roll_no"),
                         "active": sid in s.active_ids, "reports": len(mine),
                         "latest": latest and {k: latest[k] for k in ("id", "overall_pct", "readiness", "interview_date", "created_at", "title", "mentor_name")},
                         "previousPct": prev and prev["overall_pct"],
                         "trend": ev.trend(latest and latest["overall_pct"], prev and prev["overall_pct"]) if latest else None,
                         "criteria": latest and {c["key"]: (latest["criteria"].get(c["key"]) or {}).get("score") for c in ev.INTERVIEW_CRITERIA}})
    queue = []
    tests = {t["id"]: t for t in query_all("SELECT id, title, target_role FROM mock_interview_tests WHERE college_id = $1", [s.cid])}
    for x in _rows_for("mock_interview_submissions", s.active_ids):
        if x.get("status") in ("evaluated", "submitted", "completed") and ("interview_submission", x["id"]) not in reviewed:
            t = tests.get(x.get("test_id")) or {}
            ai = safe_json_parse(x.get("evaluation_json"), {}) or {}
            queue.append({"type": "interview_submission", "id": x["id"], "studentId": x["student_id"],
                          "studentName": (studs.get(x["student_id"]) or {}).get("name"), "title": t.get("title") or f"AI mock interview #{x['id']}",
                          "targetRole": t.get("target_role"), "date": x.get("created_at"), "aiScore": x.get("total_score"),
                          "aiMax": x.get("max_score"), "aiVerdict": ai.get("readinessVerdict")})
    return {"students": students, "reports": [{k: v for k, v in r.items()} for r in reversed(reports)], "queue": queue,
            "criteria": ev.INTERVIEW_CRITERIA, "scale": ev.INTERVIEW_SCALE, "readinessLevels": ev.READINESS_LEVELS,
            "studentNames": {sid: (studs.get(sid) or {}).get("name") for sid in s.all_ids}}


@router.get("/mentor/interview-reviews/context/{student_id}")
def interview_review_context(student_id: int, sourceType: Optional[str] = Query(None), sourceId: Optional[int] = Query(None),
                             s: Scope = Depends(_scope)):
    """What the mentor needs while scoring: the interview to review and the student's previous report."""
    st = s.student(student_id, active=False)
    reports = [_report_out(r) for r in query_all("SELECT * FROM interview_reviews WHERE student_id = $1 ORDER BY id", [st["id"]])]
    reviewed = {(r["source_type"], r["source_id"]) for r in reports if r.get("source_id")}
    transcript = _interview_transcript(sourceType, sourceId, st["id"], s.cid) if sourceType in ("interview_submission", "mock_attempt") else None
    if sourceType in ("interview_submission", "mock_attempt") and sourceId and not transcript:
        raise HTTPException(status_code=404, detail="That interview was not found for this student.")
    return {"sources": _interview_sources(st["id"], s.cid, reviewed), "transcript": transcript,
            "previousReport": reports[-1] if reports else None,
            "history": [{k: r[k] for k in ("id", "title", "overall_pct", "readiness", "interview_date", "created_at", "mentor_name")} for r in reversed(reports)],
            "criteria": ev.INTERVIEW_CRITERIA, "scale": ev.INTERVIEW_SCALE, "readinessLevels": ev.READINESS_LEVELS}


@router.get("/mentor/interview-reviews/{report_id}")
def interview_report(report_id: int, s: Scope = Depends(_scope)):
    r = get_tenant_row(s.user, "interview_reviews", report_id)
    if r["student_id"] not in s.all_ids:
        raise HTTPException(status_code=404, detail="Not found.")
    report = _report_out(r)
    st = query_one("""SELECT sp.id, sp.branch, sp.roll_no, sp.batch_year, sp.readiness_score, u.name, u.email
                      FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.id = $1""", [r["student_id"]])
    mentor = query_one("SELECT id, name, email, mentor_type, department FROM mentors WHERE id = $1", [r.get("mentor_id")]) if r.get("mentor_id") else None
    history = [_report_out(x) for x in query_all("SELECT * FROM interview_reviews WHERE student_id = $1 ORDER BY id", [r["student_id"]])]
    earlier = [x for x in history if x["id"] < r["id"]]
    previous = earlier[-1] if earlier else None
    return {
        "report": report, "student": st, "mentor": mentor or {"name": r.get("mentor_name")},
        "competencies": [{**c, **(report["criteria"].get(c["key"]) or {}), "pct": ev.pct((report["criteria"].get(c["key"]) or {}).get("score"), ev.INTERVIEW_SCALE)}
                         for c in ev.INTERVIEW_CRITERIA],
        "previous": previous and {k: previous[k] for k in ("id", "title", "overall_pct", "readiness", "interview_date", "created_at", "mentor_name")},
        "comparison": ev.compare_reports(r, previous) if previous else None,
        "overallTrend": ev.trend(r.get("overall_pct"), previous and previous["overall_pct"]),
        "overallDelta": ev.delta(r.get("overall_pct"), previous and previous["overall_pct"]),
        "history": [{**{k: x[k] for k in ("id", "title", "overall_pct", "readiness", "interview_date", "created_at", "mentor_name", "source_type")},
                     "scores": {c["key"]: (x["criteria"].get(c["key"]) or {}).get("score") for c in ev.INTERVIEW_CRITERIA}} for x in history],
        "transcript": _interview_transcript(r.get("source_type"), r.get("source_id"), r["student_id"], s.cid),
        "criteria": ev.INTERVIEW_CRITERIA, "scale": ev.INTERVIEW_SCALE,
    }


@router.post("/mentor/interview-reviews", status_code=201)
@transactional
def create_interview_review(body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("evaluation")
    st = s.student(body.get("studentId"))
    source_type = _choice(body.get("sourceType"), ev.INTERVIEW_SOURCES, "sourceType")
    if not source_type:
        raise HTTPException(status_code=400, detail="Say which interview this report is for.")
    source_id, transcript = None, None
    if source_type != "live":
        source_id = _int(body.get("sourceId"), "sourceId", 1, 2 ** 31 - 1)
        transcript = _interview_transcript(source_type, source_id, st["id"], s.cid)
        if not transcript:
            raise HTTPException(status_code=404, detail="That interview was not found for this student.")
        if query_one("SELECT id FROM interview_reviews WHERE source_type = $1 AND source_id = $2", [source_type, source_id]):
            raise HTTPException(status_code=409, detail="This interview already has a rubric report.")
    title = _clean(body.get("title"), 200) or (transcript or {}).get("title")
    if not title:
        raise HTTPException(status_code=400, detail="Give the interview a title.")
    when = _valid_date(body.get("interviewDate"), "Interview date") or _day((transcript or {}).get("date")) or _today()
    raw = body.get("criteria")
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail="criteria must be an object keyed by criterion.")
    criteria = {}
    for c in ev.INTERVIEW_CRITERIA:
        entry = raw.get(c["key"]) if isinstance(raw.get(c["key"]), dict) else {}
        score = _int(entry.get("score"), c["label"], 0, ev.INTERVIEW_SCALE)
        if score is None:
            raise HTTPException(status_code=400, detail=f"Rate every criterion ({c['label']} is missing).")
        comments = _clean(entry.get("comments"), 2000)
        if not comments:
            raise HTTPException(status_code=400, detail=f"Add a comment for {c['label']}.")
        criteria[c["key"]] = {"score": score, "comments": comments, "strengths": _clean(entry.get("strengths"), 1000),
                              "improvements": _clean(entry.get("improvements"), 1000)}
    total = sum(v["score"] for v in criteria.values())
    max_score = len(ev.INTERVIEW_CRITERIA) * ev.INTERVIEW_SCALE
    overall_pct = ev.pct(total, max_score)
    readiness = _choice(body.get("readiness"), ev.READINESS_LEVELS, "readiness") or ev.suggested_readiness(overall_pct)
    strengths = _clean(body.get("strengths"), 3000)
    weaknesses = _clean(body.get("weaknesses"), 3000)
    recommendations = _clean(body.get("recommendations"), 4000)
    if not strengths or not weaknesses or not recommendations:
        raise HTTPException(status_code=400, detail="Give the overall strengths, weaknesses and recommendations.")
    summary = _clean(body.get("summary"), 4000)
    row = query_one(
        """INSERT INTO interview_reviews (college_id, student_id, mentor_id, mentor_name, source_type, source_id, title, interview_date,
               criteria_json, overall_score, max_score, overall_pct, readiness, strengths, weaknesses, recommendations, summary, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *""",
        [s.cid, st["id"], s.mid, s.user["name"], source_type, source_id, title, when, json.dumps(criteria), total, max_score, overall_pct,
         readiness, strengths, weaknesses, recommendations, summary, _now_iso()])
    _notify(st["id"], s.cid, f"Interview report: {title}",
            f"{s.user['name']} rated your interview {total}/{max_score} ({overall_pct}%): {readiness}. Recommendations: {recommendations}",
            "success" if readiness == ev.READINESS_LEVELS[0] else "info")
    _audit(s.user, "MENTOR_INTERVIEW_RUBRIC_REVIEWED", s.cid, "interview_review", row["id"],
           {"studentId": st["id"], "source": source_type, "sourceId": source_id, "overallPct": overall_pct, "readiness": readiness})
    return {"message": f"Interview report saved: {overall_pct}%, {readiness}.", "report": _report_out(row)}


# ----------------------------------------------------------------------------------------------------------------
# legacy list + quick rubric (kept for existing clients)
# ----------------------------------------------------------------------------------------------------------------
@router.get("/mentor/interviews")
def list_interviews(s: Scope = Depends(_scope)):
    studs = _students(s.all_ids)
    evals = {e["source_id"]: {**e, "rubric": safe_json_parse(e.get("rubric_json"), {})} for e in query_all(
        "SELECT * FROM mentor_evaluations WHERE mentor_id = $1 AND source_type = 'interview_submission'", [s.mid])}
    tests = {t["id"]: t for t in query_all("SELECT id, title, target_role FROM mock_interview_tests WHERE college_id = $1", [s.cid])}
    out = []
    for x in _rows_for("mock_interview_submissions", s.all_ids):
        t = tests.get(x.get("test_id")) or {}
        out.append({"id": x["id"], "student_id": x["student_id"], "student_name": (studs.get(x["student_id"]) or {}).get("name"),
                    "test_title": t.get("title"), "target_role": t.get("target_role"), "status": x.get("status"),
                    "total_score": x.get("total_score"), "max_score": x.get("max_score"), "created_at": x.get("created_at"),
                    "evaluated_at": x.get("evaluated_at"), "questions": safe_json_parse(x.get("questions_json"), []),
                    "answers": safe_json_parse(x.get("answers_json"), []), "aiEvaluation": safe_json_parse(x.get("evaluation_json"), {}),
                    "evaluation": evals.get(x["id"]), "studentActive": x["student_id"] in s.active_ids})
    return {"submissions": out, "rubric": INTERVIEW_RUBRIC, "scale": RUBRIC_SCALE, "verdicts": VERDICTS}


@router.post("/mentor/evaluations")
@transactional
def save_evaluation(body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("evaluation")
    source_type = _choice(body.get("sourceType"), ("mock_attempt", "interview_submission"), "sourceType")
    if not source_type:
        raise HTTPException(status_code=400, detail="sourceType is required.")
    table = "mock_attempts" if source_type == "mock_attempt" else "mock_interview_submissions"
    src = get_tenant_row(s.user, table, body.get("sourceId"))
    if src["student_id"] not in s.active_ids:
        raise HTTPException(status_code=404, detail="Not found.")
    comments = _clean(body.get("comments"))
    result = _save_evaluation(s, source_type, src["id"], src["student_id"], body.get("rubric"), body.get("verdict"), comments)
    label = "mock assessment" if source_type == "mock_attempt" else "mock interview"
    _notify(src["student_id"], s.cid, f"Mentor evaluation of your {label}",
            f"{s.user['name']}: {result['verdict']} ({result['total']}/{result['max']}). {comments or ''}".strip())
    _audit(s.user, "MENTOR_ASSESSMENT_EVALUATED" if source_type == "mock_attempt" else "MENTOR_INTERVIEW_RUBRIC_REVIEWED", s.cid,
           source_type, src["id"], {"studentId": src["student_id"], "total": result["total"], "max": result["max"], "verdict": result["verdict"]})
    return {"message": "Evaluation updated." if result["updated"] else "Evaluation saved.", "evaluation": result}


# ----------------------------------------------------------------------------------------------------------------
# feedback, reports, history, profile
# ----------------------------------------------------------------------------------------------------------------
@router.get("/mentor/feedback")
def list_feedback(s: Scope = Depends(_scope)):
    rows = query_all("SELECT * FROM mentor_feedback WHERE mentor_id = $1 ORDER BY id DESC", [s.mid])
    studs = _students(list({r["student_id"] for r in rows}))
    return {"feedback": [{**r, "student_name": (studs.get(r["student_id"]) or {}).get("name")} for r in rows],
            "categories": FEEDBACK_CATEGORIES}


@router.post("/mentor/feedback", status_code=201)
@transactional
def create_feedback(body: Dict[str, Any], s: Scope = Depends(_scope)):
    s.need("feedback")
    st = s.student(body.get("studentId"))
    category = _choice(body.get("category"), FEEDBACK_CATEGORIES, "category", "General")
    rating = _int(body.get("rating"), "rating", 1, 5)
    strengths, improvements, comments = _clean(body.get("strengths")), _clean(body.get("improvements")), _clean(body.get("comments"))
    if not (strengths or improvements or comments):
        raise HTTPException(status_code=400, detail="Write at least one of strengths, improvements or comments.")
    shared = bool(body.get("sharedWithStudent", True))
    row = query_one(
        """INSERT INTO mentor_feedback (college_id, mentor_id, student_id, category, rating, strengths, improvements, comments,
               shared_with_student, related_type, related_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *""",
        [s.cid, s.mid, st["id"], category, rating, strengths, improvements, comments, shared,
         _clean(body.get("relatedType"), 40), _int(body.get("relatedId"), "relatedId", 0, 2_000_000_000), _now_iso()])
    if shared:
        _notify(st["id"], s.cid, f"New {category.lower()} feedback from your mentor",
                " ".join(x for x in [strengths and f"Strengths: {strengths}", improvements and f"Work on: {improvements}", comments] if x))
    _audit(s.user, "MENTOR_FEEDBACK_RECORDED", s.cid, "mentor_feedback", row["id"], {"studentId": st["id"], "category": category, "shared": shared})
    return {"feedback": row}


@router.get("/mentor/reports")
def mentor_reports(s: Scope = Depends(_scope)):
    ids = s.all_ids
    summaries = _summaries(s, ids)
    meetings = query_all("SELECT student_id, status FROM mentor_meetings WHERE mentor_id = $1", [s.mid])
    feedback = query_all("SELECT student_id, rating FROM mentor_feedback WHERE mentor_id = $1", [s.mid])
    evals = query_all("SELECT student_id, source_type, total_score, max_score FROM mentor_evaluations WHERE mentor_id = $1", [s.mid])
    requests = _visible_requests(s)
    rows = []
    for x in summaries:
        sid = x["id"]
        ratings = [f["rating"] for f in feedback if f["student_id"] == sid and f.get("rating")]
        ev = [e for e in evals if e["student_id"] == sid and e.get("max_score")]
        rows.append({**x,
                     "meetingsHeld": len([m for m in meetings if m["student_id"] == sid and m["status"] == "completed"]),
                     "feedbackCount": len([f for f in feedback if f["student_id"] == sid]),
                     "avgRating": round(sum(ratings) / len(ratings), 1) if ratings else None,
                     "evaluations": len(ev),
                     "avgEvaluationPct": round(sum(e["total_score"] * 100 / e["max_score"] for e in ev) / len(ev), 1) if ev else None,
                     "attestationsApproved": len([r for r in requests if r["student_id"] == sid and r.get("status") == "completed"])})
    return {
        "mentor": _mentor_card(s),
        "generatedAt": _now_iso(),
        "totals": {
            "students": len(ids), "active": len(s.active_ids),
            "meetingsHeld": len([m for m in meetings if m["status"] == "completed"]),
            "feedbackGiven": len(feedback), "evaluations": len(evals),
            "attestationsApproved": len([r for r in requests if r.get("status") == "completed"]),
            "attestationsRejected": len([r for r in requests if r.get("status") == "rejected"]),
            "avgReadiness": round(sum(x["readiness"] for x in summaries) / len(summaries), 1) if summaries else None,
            "needsSupport": len([x for x in summaries if x["needsSupport"] and x["allocationStatus"] == "active"]),
        },
        "students": rows,
    }


@router.get("/mentor/profile")
def get_profile(s: Scope = Depends(_scope)):
    return {"mentor": _mentor_card(s), "user": {"name": s.user["name"], "email": s.user.get("email"), "department": s.user.get("department")}}


@router.put("/mentor/profile")
@transactional
def update_profile(body: Dict[str, Any], s: Scope = Depends(_scope)):
    skills = body.get("skills")
    if skills is not None:
        if not isinstance(skills, list):
            raise HTTPException(status_code=400, detail="skills must be a list.")
        skills = [str(x).strip()[:60] for x in skills if str(x).strip()][:30]
    # Text fields: key absent -> keep; key present (even blank) -> set, so a mentor can clear a value.
    sets, params = [], []
    for key, col, limit in (("bio", "bio", 2000), ("officeHours", "office_hours", 300), ("phone", "phone", 40)):
        if key in body:
            params.append(_clean(body.get(key), limit))
            sets.append(f"{col} = ${len(params)}")
    if skills is not None:
        params.append(json.dumps(skills))
        sets.append(f"skills_json = ${len(params)}")
    if body.get("department") is not None:
        params.append(_clean(body.get("department"), 80))
        sets.append(f"department = ${len(params)}")
    if sets:
        params.append(s.mid)
        query(f"UPDATE mentors SET {', '.join(sets)} WHERE id = ${len(params)}", params)
    _audit(s.user, "MENTOR_PROFILE_UPDATED", s.cid, "mentor", s.mid, {"fields": sorted(k for k in body)})
    return {"message": "Profile saved."}
