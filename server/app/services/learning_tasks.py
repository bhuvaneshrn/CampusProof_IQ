"""Mentorship / learning task lifecycle, shared by the mentor and student endpoints.

Stored status (learning_tasks.status)      Shown as
  pending          task assigned, not started   Assigned
  in_progress      student started work         In Progress
  submitted        waiting for the mentor       Submitted
  under_review     mentor opened the review     Under Review
  needs_revision   mentor asked for changes     Revision Requested (open again; the student resubmits)
  completed        mentor approved              Completed
  cancelled        mentor withdrew the task     Cancelled
"Overdue" is not stored: an open task (pending / in_progress / needs_revision) whose due date has passed is shown as
Overdue until it is submitted, so the state is always right without a scheduler.

Every submission is a row in learning_task_submissions (attempt 1, 2, ...) and keeps its own review; every state
change is a row in learning_task_events. learning_tasks keeps only the current state and the latest review.
"""
import json
import re
from datetime import date, datetime, timezone
from typing import Any, Dict, Iterable, List, Optional
from urllib.parse import urlparse

from fastapi import HTTPException

from ..db import query, query_all, query_one, safe_json_parse

STATUS_LABELS = {
    "pending": "Assigned",
    "in_progress": "In Progress",
    "submitted": "Submitted",
    "under_review": "Under Review",
    "needs_revision": "Revision Requested",
    "completed": "Completed",
    "cancelled": "Cancelled",
    "overdue": "Overdue",
}
OPEN = ("pending", "in_progress", "needs_revision")
AWAITING_REVIEW = ("submitted", "under_review")
SUBMITTABLE = OPEN + ("submitted",)          # "submitted" = replace the attempt before the mentor starts reviewing
MAX_RESOURCES = 15
EVENT_LABELS = {
    "assigned": "Task assigned",
    "updated": "Task details updated",
    "deadline_changed": "Deadline changed",
    "started": "Student started work",
    "submitted": "Work submitted",
    "resubmitted": "Corrected work resubmitted",
    "replaced": "Submission replaced before review",
    "review_started": "Mentor started the review",
    "approved": "Approved and completed",
    "revision_requested": "Resubmission requested",
    "cancelled": "Task cancelled",
    "reopened": "Task reopened",
}


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def day_of(value: Any) -> Optional[str]:
    """YYYY-MM-DD of a stored date ('2026-12-10', '2026-12-10 04:00 PM', ISO timestamps)."""
    if not value:
        return None
    m = re.match(r"(\d{4}-\d{2}-\d{2})", str(value).strip())
    return m.group(1) if m else None


def is_overdue(task: dict, today: Optional[str] = None) -> bool:
    due = day_of(task.get("due_date"))
    return task.get("status") in OPEN and bool(due) and due < (today or date.today().isoformat())


def stage(task: dict, today: Optional[str] = None) -> str:
    """The status a person sees: the stored status, or 'overdue' for an open task past its deadline."""
    return "overdue" if is_overdue(task, today) else (task.get("status") or "pending")


# ---------------------------------------------------------------------------------------------------------------
# resources
# ---------------------------------------------------------------------------------------------------------------
def clean_resources(value: Any) -> List[dict]:
    """Validate the resources a mentor attaches: links (http/https) or files uploaded through /mentor/task-resources."""
    if value in (None, ""):
        return []
    if not isinstance(value, list):
        raise HTTPException(status_code=400, detail="resources must be a list.")
    if len(value) > MAX_RESOURCES:
        raise HTTPException(status_code=400, detail=f"Attach at most {MAX_RESOURCES} resources.")
    out = []
    for item in value:
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail="Each resource needs a title and a link or file.")
        title = str(item.get("title") or "").strip()[:200]
        url = str(item.get("url") or "").strip()[:1000]
        file_url = str(item.get("fileUrl") or "").strip()[:300]
        if file_url:
            if not re.match(r"^/api/files/[A-Za-z0-9][A-Za-z0-9._-]{0,199}$", file_url):
                raise HTTPException(status_code=400, detail="A resource file must be uploaded first.")
            out.append({"kind": "file", "title": title or str(item.get("fileName") or "Attachment")[:200],
                        "fileUrl": file_url, "fileName": str(item.get("fileName") or "")[:200]})
        elif url:
            if urlparse(url).scheme not in ("http", "https") or not urlparse(url).netloc:
                raise HTTPException(status_code=400, detail=f"Resource link must start with http:// or https:// ({url[:60]}).")
            out.append({"kind": "link", "title": title or url, "url": url})
        elif title:
            raise HTTPException(status_code=400, detail=f"Resource \"{title}\" needs a link or a file.")
    return out


def resources_of(task: dict) -> List[dict]:
    value = safe_json_parse(task.get("resources_json"), [])
    return value if isinstance(value, list) else []


def clean_link(value: Any, label: str = "Submission link") -> Optional[str]:
    text = str(value or "").strip()[:1000]
    if not text:
        return None
    parsed = urlparse(text)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HTTPException(status_code=400, detail=f"{label} must be a full http:// or https:// address.")
    return text


# ---------------------------------------------------------------------------------------------------------------
# history
# ---------------------------------------------------------------------------------------------------------------
def record_event(task: dict, actor: Optional[dict], event: str, from_status: Optional[str], to_status: Optional[str],
                 note: Optional[str] = None, submission_id: Optional[int] = None) -> None:
    query(
        """INSERT INTO learning_task_events (college_id, task_id, student_id, submission_id, actor_id, actor_name, actor_role,
               event, from_status, to_status, note, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)""",
        [task.get("college_id"), task["id"], task.get("student_id"), submission_id, (actor or {}).get("id"),
         (actor or {}).get("name"), (actor or {}).get("role"), event, from_status, to_status, (note or None) and str(note)[:2000],
         now_iso()])


def _placeholders(ids: List[int]) -> str:
    return ",".join(f"${i}" for i in range(1, len(ids) + 1))


def submissions_by_task(task_ids: Iterable[int]) -> Dict[int, List[dict]]:
    ids = sorted({int(i) for i in task_ids})
    out: Dict[int, List[dict]] = {i: [] for i in ids}
    if not ids:
        return out
    for row in query_all(f"SELECT * FROM learning_task_submissions WHERE task_id IN ({_placeholders(ids)}) ORDER BY attempt_no, id", ids):
        out.setdefault(row["task_id"], []).append(row)
    return out


def events_by_task(task_ids: Iterable[int]) -> Dict[int, List[dict]]:
    ids = sorted({int(i) for i in task_ids})
    out: Dict[int, List[dict]] = {i: [] for i in ids}
    if not ids:
        return out
    for row in query_all(f"SELECT * FROM learning_task_events WHERE task_id IN ({_placeholders(ids)}) ORDER BY id", ids):
        out.setdefault(row["task_id"], []).append(row)
    return out


def _legacy_attempt(task: dict) -> Optional[dict]:
    """Tasks submitted before submissions were recorded keep their only submission on the task row itself."""
    if not (task.get("submission_url") or task.get("submission_note")):
        return None
    reviewed = task.get("status") in ("completed", "needs_revision")
    return {"id": None, "task_id": task["id"], "attempt_no": 1, "submission_url": task.get("submission_url") or None,
            "submission_note": task.get("submission_note") or None, "file_url": None, "file_name": None,
            "status": {"completed": "approved", "needs_revision": "revision_requested"}.get(task.get("status"), task.get("status")),
            "late": False, "submitted_at": task.get("submitted_at") or task.get("created_at"), "reviewer_name": None,
            "decision": {"completed": "approve", "needs_revision": "revise"}.get(task.get("status")) if reviewed else None,
            "feedback": task.get("reviewer_feedback") if reviewed else None, "corrections": None, "score": task.get("score"),
            "reviewed_at": task.get("reviewed_at"), "legacy": True}


def ensure_current_submission(task: dict) -> Optional[dict]:
    """The latest submission row, creating it from a legacy task row when needed (so a review is always stored)."""
    row = query_one("SELECT * FROM learning_task_submissions WHERE task_id = $1 ORDER BY attempt_no DESC, id DESC LIMIT 1", [task["id"]])
    if row:
        return row
    legacy = _legacy_attempt(task)
    if not legacy and task.get("status") not in AWAITING_REVIEW:
        return None
    return query_one(
        """INSERT INTO learning_task_submissions (college_id, task_id, student_id, attempt_no, submission_url, submission_note,
               status, submitted_at) VALUES ($1,$2,$3,1,$4,$5,'submitted',$6) RETURNING *""",
        [task.get("college_id"), task["id"], task["student_id"], (legacy or {}).get("submission_url"),
         (legacy or {}).get("submission_note"), str(task.get("submitted_at") or task.get("created_at") or now_iso())])


def serialize(task: dict, submissions: List[dict], events: List[dict], today: Optional[str] = None,
              mentor_names: Optional[Dict[int, str]] = None, with_history: bool = True) -> dict:
    today = today or date.today().isoformat()
    attempts = list(submissions)
    if not attempts:
        legacy = _legacy_attempt(task)
        attempts = [legacy] if legacy else []
    latest = attempts[-1] if attempts else None
    st = stage(task, today)
    due = day_of(task.get("due_date"))
    days_left = (date.fromisoformat(due) - date.fromisoformat(today)).days if due else None
    out = {
        **task,
        "resources": resources_of(task),
        "stage": st,
        "statusLabel": STATUS_LABELS.get(st, st),
        "overdue": st == "overdue",
        "daysLeft": days_left,
        "attempts": len(attempts),
        "latestSubmission": latest,
        "lateSubmission": bool(latest and latest.get("late")),
        "mentorName": (mentor_names or {}).get(task.get("mentor_id")) if task.get("mentor_id") else None,
        "source": "mentor" if task.get("mentor_id") else "learning_path",
        "canStart": task.get("status") == "pending",
        "canSubmit": task.get("status") in SUBMITTABLE,
        "awaitingReview": task.get("status") in AWAITING_REVIEW,
    }
    if with_history:
        out["submissions"] = list(reversed(attempts))
        out["history"] = [{**e, "label": EVENT_LABELS.get(e["event"], e["event"].replace("_", " ").capitalize())} for e in reversed(events)]
    return out


def serialize_many(tasks: List[dict], today: Optional[str] = None, mentor_names: Optional[Dict[int, str]] = None) -> List[dict]:
    ids = [t["id"] for t in tasks]
    subs = submissions_by_task(ids)
    evs = events_by_task(ids)
    return [serialize(t, subs.get(t["id"], []), evs.get(t["id"], []), today, mentor_names) for t in tasks]


def mentor_names_for(tasks: List[dict]) -> Dict[int, str]:
    ids = sorted({t["mentor_id"] for t in tasks if t.get("mentor_id")})
    if not ids:
        return {}
    return {r["id"]: r["name"] for r in query_all(f"SELECT id, name FROM mentors WHERE id IN ({_placeholders(ids)})", ids)}


def progress_summary(tasks: List[dict], today: Optional[str] = None) -> dict:
    """Task figures for a student's progress record."""
    today = today or date.today().isoformat()
    live = [t for t in tasks if t.get("status") != "cancelled"]
    done = [t for t in live if t.get("status") == "completed"]
    on_time = [t for t in done if not day_of(t.get("due_date")) or (day_of(t.get("submitted_at") or t.get("completed_at")) or "") <= day_of(t.get("due_date"))]
    scores = [int(t["score"]) for t in done if t.get("score") is not None]
    return {
        "total": len(live),
        "open": len([t for t in live if t.get("status") in OPEN]),
        "awaitingReview": len([t for t in live if t.get("status") in AWAITING_REVIEW]),
        "revisionRequested": len([t for t in live if t.get("status") == "needs_revision"]),
        "overdue": len([t for t in live if is_overdue(t, today)]),
        "completed": len(done),
        "completionPct": round(len(done) * 100 / len(live)) if live else 0,
        "onTimePct": round(len(on_time) * 100 / len(done)) if done else None,
        "averageScore": round(sum(scores) / len(scores), 1) if scores else None,
    }


def notify_user(user_id: Optional[int], college_id: Optional[int], title: str, message: str, category: str = "info") -> None:
    if user_id:
        query("INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,$5)",
              [user_id, college_id, title[:200], message[:1000], category])


def dumps_resources(resources: List[dict]) -> str:
    return json.dumps(resources)
