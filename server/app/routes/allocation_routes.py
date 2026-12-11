"""Mentor allocation & assignment management.

Who may do what (college-scoped; other colleges' rows answer 404):
  * T&P Officer / College Admin / Main Admin ("officers"): full control. Create and edit mentor profiles, link them to
    mentor logins, allocate any mentor category to any student, approve or decline recommendations, pause / complete /
    reassign allocations, override capacity, and set the department-coordinator policy.
  * Department Coordinator: sees mentors and the allocations of students in their own department. May RECOMMEND any
    mentor for those students (an officer approves), and may ASSIGN directly only a College Mentor of their own
    department, and only while the college's policy allows it. May manage the allocations they could have made.
  * Mentor: no allocation rights. They see their own allocations in the mentor workspace and can request a change.

Allocations are never deleted: ending or reassigning one keeps the row (status completed / reassigned, ended_at,
end_reason) and appends to its history, so the record of who mentored whom, when and why stays complete.
"""
import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from ..auth import get_tenant_row, require_roles, resolve_college_id
from ..db import query, query_all, query_one, safe_json_parse, transactional
from ..services.audit import log_audit
from ..services.progress import capture as capture_progress

router = APIRouter()

OFFICERS = ("tnp_officer", "college_admin", "main_admin")
MANAGERS = OFFICERS + ("dept_coordinator",)

MENTOR_CATEGORIES = {
    "College Mentor": "Academic guidance and the student's overall progress.",
    "Industry Mentor": "Technical guidance, project development and industry-oriented learning.",
    "Training Mentor": "Aptitude, coding, communication and interview preparation.",
    "External Assessor": "Independent competency evaluation.",
}
ALLOCATION_TYPES = ("General", "Skill", "Project", "Programme")
LIVE = ("active", "paused")
STATUSES = ("recommended", "active", "paused", "completed", "reassigned", "declined")
POLICY_KEY = "mentor_policy:"


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _today() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _clean(value: Any, limit: int = 1000) -> Optional[str]:
    text = str(value).strip()[:limit] if value is not None else ""
    return text or None


def _audit(user, action, college_id, target_type, target_id, details=None):
    sid = (details or {}).get("studentId")
    log_audit(action, college_id=college_id, actor_id=user["id"], actor_name=user["name"], actor_role=user["role"],
              target_type=target_type, target_id=str(target_id), details=details or {},
              student_id=sid if isinstance(sid, int) else None)


def _notify_user(user_id, college_id, title, message, category="info"):
    if user_id:
        query("INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,$5)",
              [user_id, college_id, title[:200], message[:1000], category])


def _notify_student(student_id, college_id, title, message):
    st = query_one("SELECT user_id FROM student_profiles WHERE id = $1", [student_id])
    _notify_user((st or {}).get("user_id"), college_id, title, message)


def _notify_officers(college_id, title, message):
    for u in query_all("SELECT id FROM users WHERE college_id = $1 AND role = 'tnp_officer' AND status = 'active'", [college_id]):
        _notify_user(u["id"], college_id, title, message, "warning")


def _policy(college_id: int) -> dict:
    row = query_one("SELECT value FROM system_settings WHERE key = $1", [f"{POLICY_KEY}{college_id}"])
    stored = safe_json_parse((row or {}).get("value"), {}) or {}
    # Default keeps the behaviour the platform already had: coordinators could assign College Mentors directly.
    return {"deptCoordinatorsCanAssign": bool(stored.get("deptCoordinatorsCanAssign", True))}


def _same(a: Any, b: Any) -> bool:
    return bool(a) and bool(b) and str(a).strip().lower() == str(b).strip().lower()


def _is_officer(user: dict) -> bool:
    return user["role"] in OFFICERS


def _coord_dept(user: dict) -> str:
    dept = user.get("department")
    if not dept:
        raise HTTPException(status_code=403, detail="Your coordinator account has no department, so it cannot manage allocations.")
    return dept


def _active_count(mentor_id: int) -> int:
    return int((query_one("SELECT COUNT(*) AS n FROM mentor_allocations WHERE mentor_id = $1 AND status = 'active'", [mentor_id]) or {}).get("n") or 0)


def _history(row: dict, user: dict, event: str, note: Optional[str] = None) -> str:
    hist = safe_json_parse(row.get("history_json"), []) or []
    hist.append({"at": _now(), "by": user["name"], "role": user["role"], "event": event, "note": note or ""})
    return json.dumps(hist)


def _check_coordinator(user: dict, mentor: dict, student: dict, assigning: bool):
    """A coordinator works only on their department's students; direct assignment needs a College Mentor of the
    same department and the college policy."""
    dept = _coord_dept(user)
    if not _same(student.get("branch"), dept):
        raise HTTPException(status_code=403, detail="Department Coordinators can only manage students of their own department.")
    if assigning:
        if not _policy(student["college_id"])["deptCoordinatorsCanAssign"]:
            raise HTTPException(status_code=403, detail="Your college requires the T&P cell to approve allocations. Submit it as a recommendation.")
        if mentor.get("mentor_type") != "College Mentor" or not _same(mentor.get("department"), dept):
            raise HTTPException(status_code=403, detail="Department Coordinators may assign only College Mentors of their own department; recommend other mentors instead.")


def _manageable(user: dict, alloc: dict) -> dict:
    """Officers manage any allocation of their college; a coordinator only ones they could have made."""
    if _is_officer(user):
        return alloc
    mentor = query_one("SELECT * FROM mentors WHERE id = $1", [alloc["mentor_id"]]) or {}
    student = query_one("SELECT * FROM student_profiles WHERE id = $1", [alloc["student_id"]]) or {}
    _check_coordinator(user, mentor, student, assigning=True)
    return alloc


# ----------------------------------------------------------------------------------------------------------------
# overview
# ----------------------------------------------------------------------------------------------------------------
@router.get("/tnp/mentors")
def mentor_allocation_overview(collegeId: Optional[int] = Query(None), current_user: dict = Depends(require_roles(*MANAGERS))):
    cid = resolve_college_id(current_user, collegeId)
    coordinator = current_user["role"] == "dept_coordinator"
    dept = _coord_dept(current_user) if coordinator else None

    mentors = query_all("SELECT * FROM mentors WHERE college_id = $1 AND (user_id IS NULL OR user_id NOT IN (SELECT id FROM users WHERE status = 'deleted')) ORDER BY name", [cid])
    allocations = query_all(
        """SELECT ma.*, m.name AS mentor_name, m.mentor_type, m.department AS mentor_department, u.name AS student_name,
                  sp.branch, sp.roll_no, sp.batch_year, sp.readiness_score
           FROM mentor_allocations ma
           JOIN mentors m ON m.id = ma.mentor_id
           JOIN student_profiles sp ON sp.id = ma.student_id
           JOIN users u ON u.id = sp.user_id
           WHERE ma.college_id = $1 ORDER BY ma.id DESC""",
        [cid],
    )
    if coordinator:
        allocations = [a for a in allocations if _same(a.get("branch"), dept)]
    users = {u["id"]: u for u in query_all("SELECT id, name, role FROM users WHERE college_id = $1", [cid])}
    today = _today()
    for a in allocations:
        a["history"] = safe_json_parse(a.get("history_json"), []) or []
        a["startedAt"] = a.get("started_at") or a.get("created_at")
        a["assignedByName"] = (users.get(a.get("assigned_by")) or {}).get("name")
        a["recommendedByName"] = (users.get(a.get("recommended_by")) or {}).get("name")
        a["followUpOverdue"] = bool(a.get("status") == "active" and a.get("follow_up_date") and str(a["follow_up_date"])[:10] < today)

    all_active = query_all("SELECT mentor_id, follow_up_date FROM mentor_allocations WHERE college_id = $1 AND status = 'active'", [cid])
    cards = []
    for m in mentors:
        mine = [a for a in all_active if a["mentor_id"] == m["id"]]
        cap = int(m.get("max_capacity") or 15)
        linked = users.get(m.get("user_id"))
        cards.append({
            **m,
            "skills": safe_json_parse(m.get("skills_json"), []),
            "programmes": safe_json_parse(m.get("programmes_json"), []),
            "assignedStudentsCount": len(mine),
            "capacityLeft": max(0, cap - len(mine)),
            "workloadPct": min(100, round(len(mine) * 100 / max(1, cap))),
            "overdueFollowUps": sum(1 for a in mine if a.get("follow_up_date") and str(a["follow_up_date"])[:10] < today),
            "linkedAccount": {"id": linked["id"], "name": linked["name"]} if linked else None,
            "assignableByMe": _is_officer(current_user) or (m.get("mentor_type") == "College Mentor" and _same(m.get("department"), dept)),
        })

    linked_ids = {m.get("user_id") for m in mentors if m.get("user_id")}
    accounts = [] if coordinator else [
        {"id": u["id"], "name": u["name"], "email": u["email"], "department": u.get("department")}
        for u in query_all("SELECT id, name, email, department FROM users WHERE college_id = $1 AND role = 'mentor' AND status = 'active' ORDER BY name", [cid])
        if u["id"] not in linked_ids
    ]
    pending = query_all("SELECT id, student_id, request_type, title, status, scheduled_at FROM mentor_requests WHERE college_id = $1 AND status = 'pending'", [cid])
    if coordinator:
        dept_students = {r["id"] for r in query_all("SELECT id, branch FROM student_profiles WHERE college_id = $1", [cid]) if _same(r.get("branch"), dept)}
        pending = [p for p in pending if p["student_id"] in dept_students]
    programmes = query_all(
        """SELECT mtp.*, m.name AS mentor_name, m.mentor_type FROM mentor_training_programmes mtp
           JOIN mentors m ON m.id = mtp.mentor_id WHERE mtp.college_id = $1 ORDER BY mtp.id DESC""", [cid])
    return {
        "mentors": cards,
        "allocations": allocations,
        "programmes": programmes,
        "pendingAttestationsCount": len(pending),
        "pendingAttestations": pending,
        "unlinkedMentorAccounts": accounts,
        "policy": _policy(cid),
        "categories": [{"name": k, "description": v} for k, v in MENTOR_CATEGORIES.items()],
        "allocationTypes": ALLOCATION_TYPES,
        "viewer": {"role": current_user["role"], "department": dept, "isOfficer": _is_officer(current_user),
                   "canAssignDirectly": _is_officer(current_user) or _policy(cid)["deptCoordinatorsCanAssign"]},
    }


# ----------------------------------------------------------------------------------------------------------------
# mentor profiles (officers)
# ----------------------------------------------------------------------------------------------------------------
def _linkable_account(cid: int, user_id: Any, mentor_id: Optional[int] = None) -> Optional[dict]:
    if user_id in (None, ""):
        return None
    acct = query_one("SELECT id, name, email, role, college_id FROM users WHERE id = $1", [int(user_id)])
    if not acct or acct["college_id"] != cid or acct["role"] != "mentor":
        raise HTTPException(status_code=400, detail="Link only a mentor login of this college.")
    other = query_one("SELECT id FROM mentors WHERE user_id = $1", [acct["id"]])
    if other and other["id"] != mentor_id:
        raise HTTPException(status_code=409, detail="That login is already linked to another mentor profile.")
    return acct


@router.post("/tnp/mentors", status_code=201)
@transactional
def create_mentor(body: Dict[str, Any], current_user: dict = Depends(require_roles(*OFFICERS))):
    cid = resolve_college_id(current_user, body.get("collegeId"))
    acct = _linkable_account(cid, body.get("userId"))
    name = _clean(body.get("name"), 200) or (acct or {}).get("name")
    if not name:
        raise HTTPException(status_code=400, detail="Mentor name is required.")
    mtype = body.get("mentorType") or "College Mentor"
    if mtype not in MENTOR_CATEGORIES:
        raise HTTPException(status_code=400, detail="Invalid mentorType.")
    cap = int(body.get("maxCapacity") or 15)
    if not 1 <= cap <= 200:
        raise HTTPException(status_code=400, detail="Capacity must be between 1 and 200.")
    row = query_one(
        """INSERT INTO mentors (user_id, college_id, name, email, mentor_type, department, skills_json, programmes_json, max_capacity)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *""",
        [(acct or {}).get("id"), cid, name, _clean(body.get("email"), 200) or (acct or {}).get("email"), mtype,
         _clean(body.get("department"), 80), json.dumps(body.get("skills") or []), json.dumps(body.get("programmes") or []), cap],
    )
    _audit(current_user, "MENTOR_CREATED", cid, "mentor", row["id"], {"name": name, "type": mtype, "linkedUserId": (acct or {}).get("id")})
    return {"mentor": row}


@router.put("/tnp/mentors/{mentor_id}")
@transactional
def update_mentor(mentor_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*OFFICERS))):
    mentor = get_tenant_row(current_user, "mentors", mentor_id)
    mtype = body.get("mentorType")
    if mtype is not None and mtype not in MENTOR_CATEGORIES:
        raise HTTPException(status_code=400, detail="Invalid mentorType.")
    status = body.get("status")
    if status is not None and status not in ("active", "inactive"):
        raise HTTPException(status_code=400, detail="status must be active or inactive.")
    cap = body.get("maxCapacity")
    if cap is not None:
        cap = int(cap)
        if not 1 <= cap <= 200:
            raise HTTPException(status_code=400, detail="Capacity must be between 1 and 200.")
    acct = _linkable_account(mentor["college_id"], body.get("userId"), mentor["id"]) if "userId" in body else None
    query("""UPDATE mentors SET mentor_type = COALESCE($1, mentor_type), department = COALESCE($2, department),
             max_capacity = COALESCE($3, max_capacity), status = COALESCE($4, status), skills_json = COALESCE($5, skills_json),
             user_id = CASE WHEN $6 THEN $7 ELSE user_id END WHERE id = $8""",
          [mtype, _clean(body.get("department"), 80), cap, status,
           json.dumps(body["skills"]) if isinstance(body.get("skills"), list) else None,
           "userId" in body, (acct or {}).get("id"), mentor["id"]])
    _audit(current_user, "MENTOR_UPDATED", mentor["college_id"], "mentor", mentor["id"],
           {k: body[k] for k in ("mentorType", "department", "maxCapacity", "status", "userId") if k in body})
    return {"message": "Mentor profile updated."}


# ----------------------------------------------------------------------------------------------------------------
# allocation lifecycle
# ----------------------------------------------------------------------------------------------------------------
@router.post("/tnp/mentors/allocate", status_code=201)
@transactional
def allocate(body: Dict[str, Any], current_user: dict = Depends(require_roles(*MANAGERS))):
    """Assign one mentor to one or more students. A coordinator's request becomes a recommendation when they ask for
    one, or when the mentor / policy does not allow them to assign directly."""
    mentor = get_tenant_row(current_user, "mentors", int(body.get("mentorId") or 0))
    if mentor.get("status") == "inactive":
        raise HTTPException(status_code=409, detail="This mentor is inactive.")
    ids = body.get("studentIds") or ([body["studentId"]] if body.get("studentId") else [])
    if not ids:
        raise HTTPException(status_code=400, detail="Choose at least one student.")
    students = [get_tenant_row(current_user, "student_profiles", int(x)) for x in dict.fromkeys(ids)]
    atype = body.get("allocationType") or "General"
    if atype not in ALLOCATION_TYPES:
        raise HTTPException(status_code=400, detail=f"allocationType must be one of: {', '.join(ALLOCATION_TYPES)}.")
    focus = _clean(body.get("skillFocus"), 200) or ("Placement Readiness" if atype == "General" else None)
    if atype != "General" and not focus:
        raise HTTPException(status_code=400, detail=f"Name the {atype.lower()} this mentor is responsible for.")

    officer = _is_officer(current_user)
    recommend = bool(body.get("recommend")) and not officer
    if not officer:
        for st in students:
            if recommend:
                _check_coordinator(current_user, mentor, st, assigning=False)
            else:
                try:
                    _check_coordinator(current_user, mentor, st, assigning=True)
                except HTTPException as err:
                    if err.status_code != 403 or not _same(st.get("branch"), current_user.get("department")):
                        raise
                    recommend = True  # not allowed to assign this one directly: it goes to the T&P cell instead
    status = "recommended" if recommend else "active"

    if status == "active":
        cap = int(mentor.get("max_capacity") or 15)
        free = cap - _active_count(mentor["id"])
        if len(students) > free and not (officer and body.get("overrideCapacity")):
            raise HTTPException(status_code=409, detail=f"{mentor['name']} has {max(0, free)} of {cap} places left. "
                                                        + ("Tick 'override capacity' to exceed it." if officer else "Ask the T&P cell to raise the capacity."))

    created, skipped = [], []
    now = _now()
    for st in students:
        dup = query_one(
            """SELECT id FROM mentor_allocations WHERE mentor_id = $1 AND student_id = $2 AND status IN ('active','paused','recommended')
               AND COALESCE(allocation_type, 'General') = $3 AND LOWER(COALESCE(skill_focus, '')) = LOWER($4)""",
            [mentor["id"], st["id"], atype, focus or ""])
        if dup:
            skipped.append(st["id"])
            continue
        hist = json.dumps([{"at": now, "by": current_user["name"], "role": current_user["role"],
                            "event": "Recommended" if recommend else "Assigned", "note": _clean(body.get("notes")) or ""}])
        row = query_one(
            """INSERT INTO mentor_allocations (college_id, mentor_id, student_id, skill_focus, programme, status, assigned_by, recommended_by,
                   notes, follow_up_date, allocation_type, started_at, approved_by, approved_at, history_json, updated_at)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$12) RETURNING *""",
            [st["college_id"], mentor["id"], st["id"], focus, _clean(body.get("programme"), 200), status,
             None if recommend else current_user["id"], current_user["id"] if current_user["role"] == "dept_coordinator" else None,
             _clean(body.get("notes")) or "", body.get("followUpDate") or None, atype, now,
             None if recommend else current_user["id"], None if recommend else now, hist])
        created.append(row)
        if not recommend:
            capture_progress(st["id"], "mentorship_start", force=True)
        _audit(current_user, "MENTOR_RECOMMENDED" if recommend else "MENTOR_ALLOCATED", st["college_id"], "mentor_allocation", row["id"],
               {"mentorId": mentor["id"], "studentId": st["id"], "type": atype, "focus": focus})
        if not recommend:
            _notify_user(mentor.get("user_id"), st["college_id"], "New student allocated to you",
                         f"You are now the {mentor['mentor_type']} for a student ({atype}: {focus}).")
            _notify_student(st["id"], st["college_id"], f"{mentor['mentor_type']} assigned",
                            f"{mentor['name']} is now your {mentor['mentor_type']} for {focus}.")
    if recommend and created:
        _notify_officers(mentor["college_id"], "Mentor allocation recommended",
                         f"{current_user['name']} recommended {mentor['name']} for {len(created)} student(s). Review it under Mentor Allocation.")
    word = "recommended for T&P approval" if recommend else "assigned"
    msg = f"{len(created)} allocation(s) {word}." + (f" {len(skipped)} already existed and were skipped." if skipped else "")
    return {"message": msg, "allocations": created, "skipped": skipped, "status": status}


@router.post("/tnp/allocations/{alloc_id}/decide")
@transactional
def decide_recommendation(alloc_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*OFFICERS))):
    alloc = get_tenant_row(current_user, "mentor_allocations", alloc_id)
    if alloc.get("status") != "recommended":
        raise HTTPException(status_code=409, detail="Only recommendations can be approved or declined.")
    decision = body.get("decision")
    if decision not in ("approve", "decline"):
        raise HTTPException(status_code=400, detail="decision must be approve or decline.")
    note = _clean(body.get("note"))
    if decision == "decline" and not note:
        raise HTTPException(status_code=400, detail="Give a reason for declining.")
    mentor = query_one("SELECT * FROM mentors WHERE id = $1", [alloc["mentor_id"]])
    now = _now()
    if decision == "approve":
        cap = int(mentor.get("max_capacity") or 15)
        if _active_count(mentor["id"]) >= cap and not body.get("overrideCapacity"):
            raise HTTPException(status_code=409, detail=f"{mentor['name']} is at capacity ({cap}). Tick 'override capacity' to approve anyway.")
        query("""UPDATE mentor_allocations SET status = 'active', approved_by = $1, approved_at = $2, assigned_by = $1, started_at = $2,
                 history_json = $3, updated_at = $2 WHERE id = $4""",
              [current_user["id"], now, _history(alloc, current_user, "Approved", note), alloc["id"]])
        capture_progress(alloc["student_id"], "mentorship_start", force=True)
        _notify_user(mentor.get("user_id"), alloc["college_id"], "New student allocated to you", f"A recommended allocation ({alloc.get('skill_focus')}) was approved.")
        _notify_student(alloc["student_id"], alloc["college_id"], f"{mentor['mentor_type']} assigned", f"{mentor['name']} is now your {mentor['mentor_type']}.")
    else:
        query("UPDATE mentor_allocations SET status = 'declined', end_reason = $1, ended_at = $2, history_json = $3, updated_at = $2 WHERE id = $4",
              [note, now, _history(alloc, current_user, "Declined", note), alloc["id"]])
    _notify_user(alloc.get("recommended_by"), alloc["college_id"], f"Mentor recommendation {decision}d",
                 f"Your recommendation of {mentor['name']} was {decision}d." + (f" {note}" if note else ""))
    _audit(current_user, f"MENTOR_RECOMMENDATION_{decision.upper()}D", alloc["college_id"], "mentor_allocation", alloc["id"], {"note": note})
    return {"message": f"Recommendation {decision}d."}


@router.put("/tnp/allocations/{alloc_id}")
@transactional
def update_allocation(alloc_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*MANAGERS))):
    """Pause, resume or complete an allocation, or edit its focus, programme, follow-up and notes."""
    alloc = _manageable(current_user, get_tenant_row(current_user, "mentor_allocations", alloc_id))
    if alloc.get("status") not in LIVE:
        raise HTTPException(status_code=409, detail=f"This allocation is {alloc.get('status')} and can no longer be changed.")
    status = body.get("status")
    if status is not None and status not in ("active", "paused", "completed"):
        raise HTTPException(status_code=400, detail="status must be active, paused or completed.")
    reason = _clean(body.get("reason"))
    if status in ("paused", "completed") and status != alloc["status"] and not reason:
        raise HTTPException(status_code=400, detail=f"Give a reason for marking the allocation {status}.")
    if status == "active" and alloc["status"] == "paused":
        mentor = query_one("SELECT * FROM mentors WHERE id = $1", [alloc["mentor_id"]])
        if _active_count(mentor["id"]) >= int(mentor.get("max_capacity") or 15) and not (_is_officer(current_user) and body.get("overrideCapacity")):
            raise HTTPException(status_code=409, detail=f"{mentor['name']} is at capacity; resuming would exceed it.")
    now = _now()
    event = {"paused": "Paused", "completed": "Completed", "active": "Resumed"}.get(status or "", "Updated") if status != alloc["status"] else "Updated"
    query("""UPDATE mentor_allocations SET status = COALESCE($1, status), skill_focus = COALESCE($2, skill_focus), programme = COALESCE($3, programme),
             follow_up_date = COALESCE($4, follow_up_date), notes = COALESCE($5, notes), ended_at = $6, end_reason = COALESCE($7, end_reason),
             change_request = CASE WHEN $8 THEN NULL ELSE change_request END, history_json = $9, updated_at = $10 WHERE id = $11""",
          [status, _clean(body.get("skillFocus"), 200), _clean(body.get("programme"), 200), body.get("followUpDate") or None,
           _clean(body.get("notes")), now if status == "completed" else None, reason if status == "completed" else None,
           status in ("paused", "completed") or bool(body.get("resolveChangeRequest")),
           _history(alloc, current_user, event, reason), now, alloc["id"]])
    _audit(current_user, "MENTOR_ALLOCATION_" + event.upper(), alloc["college_id"], "mentor_allocation", alloc["id"],
           {"studentId": alloc["student_id"], "mentorId": alloc["mentor_id"], "status": status, "reason": reason})
    if status and status != alloc["status"]:
        mentor = query_one("SELECT user_id, name FROM mentors WHERE id = $1", [alloc["mentor_id"]]) or {}
        _notify_user(mentor.get("user_id"), alloc["college_id"], f"Allocation {event.lower()}", reason or f"An allocation of yours was {event.lower()}.")
    return {"message": f"Allocation {event.lower()}."}


@router.post("/tnp/allocations/{alloc_id}/reassign", status_code=201)
@transactional
def reassign(alloc_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*MANAGERS))):
    """Move a student to another mentor: the old allocation is closed as 'reassigned' and a linked new one starts."""
    alloc = _manageable(current_user, get_tenant_row(current_user, "mentor_allocations", alloc_id))
    if alloc.get("status") not in LIVE:
        raise HTTPException(status_code=409, detail="Only active or paused allocations can be reassigned.")
    reason = _clean(body.get("reason"))
    if not reason:
        raise HTTPException(status_code=400, detail="Give a reason for the reassignment.")
    new_mentor = get_tenant_row(current_user, "mentors", int(body.get("mentorId") or 0))
    if new_mentor["id"] == alloc["mentor_id"]:
        raise HTTPException(status_code=400, detail="Choose a different mentor.")
    if new_mentor.get("status") == "inactive":
        raise HTTPException(status_code=409, detail="That mentor is inactive.")
    student = query_one("SELECT * FROM student_profiles WHERE id = $1", [alloc["student_id"]])
    if not _is_officer(current_user):
        _check_coordinator(current_user, new_mentor, student, assigning=True)
    cap = int(new_mentor.get("max_capacity") or 15)
    if _active_count(new_mentor["id"]) >= cap and not (_is_officer(current_user) and body.get("overrideCapacity")):
        raise HTTPException(status_code=409, detail=f"{new_mentor['name']} is at capacity ({cap}).")
    old_mentor = query_one("SELECT * FROM mentors WHERE id = $1", [alloc["mentor_id"]]) or {}
    now = _now()
    query("""UPDATE mentor_allocations SET status = 'reassigned', ended_at = $1, end_reason = $2, change_request = NULL,
             history_json = $3, updated_at = $1 WHERE id = $4""",
          [now, reason, _history(alloc, current_user, f"Reassigned to {new_mentor['name']}", reason), alloc["id"]])
    hist = json.dumps([{"at": now, "by": current_user["name"], "role": current_user["role"],
                        "event": f"Reassigned from {old_mentor.get('name')}", "note": reason}])
    row = query_one(
        """INSERT INTO mentor_allocations (college_id, mentor_id, student_id, skill_focus, programme, status, assigned_by, notes, follow_up_date,
               allocation_type, started_at, approved_by, approved_at, reassigned_from_id, history_json, updated_at)
           VALUES ($1,$2,$3,$4,$5,'active',$6,$7,$8,$9,$10,$6,$10,$11,$12,$10) RETURNING *""",
        [alloc["college_id"], new_mentor["id"], alloc["student_id"], alloc.get("skill_focus"), alloc.get("programme"), current_user["id"],
         alloc.get("notes") or "", body.get("followUpDate") or alloc.get("follow_up_date"), alloc.get("allocation_type") or "General",
         now, alloc["id"], hist])
    capture_progress(alloc["student_id"], "mentorship_start", force=True)
    _audit(current_user, "MENTOR_REASSIGNED", alloc["college_id"], "mentor_allocation", row["id"],
           {"studentId": alloc["student_id"], "fromMentorId": alloc["mentor_id"], "toMentorId": new_mentor["id"], "reason": reason, "previousAllocationId": alloc["id"]})
    _notify_user(old_mentor.get("user_id"), alloc["college_id"], "Student reassigned", f"A student was moved to {new_mentor['name']}: {reason}")
    _notify_user(new_mentor.get("user_id"), alloc["college_id"], "New student allocated to you", f"A student was reassigned to you from {old_mentor.get('name')}.")
    _notify_student(alloc["student_id"], alloc["college_id"], "Your mentor has changed", f"{new_mentor['name']} is now your {new_mentor['mentor_type']}.")
    return {"message": f"Reassigned to {new_mentor['name']}.", "allocation": row}


@router.put("/tnp/mentor-policy")
@transactional
def update_policy(body: Dict[str, Any], current_user: dict = Depends(require_roles(*OFFICERS))):
    cid = resolve_college_id(current_user, body.get("collegeId"))
    policy = {"deptCoordinatorsCanAssign": bool(body.get("deptCoordinatorsCanAssign"))}
    key, value = f"{POLICY_KEY}{cid}", json.dumps(policy)
    if query_one("SELECT key FROM system_settings WHERE key = $1", [key]):
        query("UPDATE system_settings SET value = $1, updated_at = CURRENT_TIMESTAMP WHERE key = $2", [value, key])
    else:
        query("INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)", [key, value])
    _audit(current_user, "MENTOR_POLICY_UPDATED", cid, "college", cid, policy)
    return {"policy": policy}


# ----------------------------------------------------------------------------------------------------------------
# mentor side: request a change (mentors cannot change allocations themselves)
# ----------------------------------------------------------------------------------------------------------------
@router.post("/mentor/allocations/{alloc_id}/change-request")
@transactional
def request_change(alloc_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("mentor"))):
    alloc = get_tenant_row(current_user, "mentor_allocations", alloc_id)
    mentor = query_one("SELECT * FROM mentors WHERE id = $1", [alloc["mentor_id"]]) or {}
    if mentor.get("user_id") != current_user["id"]:
        raise HTTPException(status_code=404, detail="Not found.")
    if alloc.get("status") not in LIVE:
        raise HTTPException(status_code=409, detail="This allocation has already ended.")
    kind = body.get("kind") or "Release"
    if kind not in ("Release", "Reassign", "Pause", "Change focus", "Other"):
        raise HTTPException(status_code=400, detail="Invalid request kind.")
    reason = _clean(body.get("reason"))
    if not reason:
        raise HTTPException(status_code=400, detail="Explain why the change is needed.")
    text = f"{kind}: {reason}"
    now = _now()
    query("UPDATE mentor_allocations SET change_request = $1, change_requested_at = $2, history_json = $3, updated_at = $2 WHERE id = $4",
          [text, now, _history(alloc, current_user, "Change requested", text), alloc["id"]])
    student = query_one("SELECT u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.id = $1", [alloc["student_id"]]) or {}
    _notify_officers(alloc["college_id"], "Mentor requested an allocation change", f"{current_user['name']} — {student.get('name')}: {text}")
    _audit(current_user, "MENTOR_ALLOCATION_CHANGE_REQUESTED", alloc["college_id"], "mentor_allocation", alloc["id"],
           {"studentId": alloc["student_id"], "kind": kind, "reason": reason})
    return {"message": "Request sent to the T&P cell."}
