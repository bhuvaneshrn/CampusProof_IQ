"""DPDP data-principal rights, guardian consent for under-18s, erasure workflow and breach register (ED-20)."""
import json
from datetime import timedelta
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException

from ..auth import invalidate_user, require_roles, resolve_college_id
from ..db import query, query_all, query_one, transactional
from ..services import privacy as pv
from ..services.audit import log_audit
from ..services.student_portal import notify_student_id

student_router = APIRouter()      # mounted at /api/student
router = APIRouter()              # mounted at /api
OFFICERS = ("tnp_officer", "college_admin")
VIEW = ("tnp_officer", "college_admin", "main_admin")
REQUEST_TYPES = ("erasure", "correction", "grievance")


def _student(user: dict) -> dict:
    st = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [user["id"]])
    if not st:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    return st


def _audit(action: str, user: dict, cid: Optional[int], target_type: str, target_id: Any, details: dict, student_id: Optional[int] = None):
    log_audit(action, college_id=cid, actor_id=user.get("id"), actor_name=user.get("name", "System"), actor_role=user.get("role", "system"),
              target_type=target_type, target_id=str(target_id), details=details, student_id=student_id)


# ================================================================================================ student side
@student_router.get("/privacy/notice")
def get_notice(current_user: dict = Depends(require_roles("student"))):
    st = _student(current_user)
    consent = json.loads(st.get("consent_json") or "{}")
    return {"notice": pv.notice(), "consent": {k: consent.get(k) is True for k in pv.CONSENT_PURPOSES}, "consentNoticeVersion": consent.get("noticeVersion"),
            "noticeChangedSinceConsent": consent.get("noticeVersion") not in (None, pv.NOTICE_VERSION),
            "age": pv.status_for(st), "guardian": {k: v for k, v in pv.guardian(st).items() if k in ("status", "name", "relationship", "verifiedAt", "requestedAt")},
            "requests": query_all("SELECT id, request_type, status, executable_after, due_at, resolution_note, created_at FROM privacy_requests WHERE student_id = $1 ORDER BY id DESC", [st["id"]]),
            "consentHistory": query_all("SELECT purpose, granted, notice_version, via, created_at FROM consent_events WHERE student_id = $1 ORDER BY id DESC LIMIT 50", [st["id"]])}


@student_router.put("/privacy")
@transactional
def update_privacy(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    st = _student(current_user)
    try:
        updated = pv.set_consent(st, body)
    except pv.ConsentError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc))
    _audit("DPDP_CONSENT_UPDATED", current_user, st["college_id"], "student", st["id"], {k: v for k, v in body.items()}, st["id"])
    return {"consent": updated}


@student_router.put("/privacy/age")
@transactional
def set_age(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    st = _student(current_user)
    age = pv.age_on(body.get("dateOfBirth"))
    if age is None or not 5 <= age <= 100:
        raise HTTPException(status_code=400, detail="Enter a valid date of birth (YYYY-MM-DD).")
    query("UPDATE student_profiles SET date_of_birth = $1 WHERE id = $2", [str(body["dateOfBirth"])[:10], st["id"]])
    st = {**st, "date_of_birth": str(body["dateOfBirth"])[:10]}
    if age < pv.ADULT_AGE and not pv.guardian(st).get("status") == "verified":
        pv.withdraw_optional_consents(st, "under_18_safeguard")        # nothing optional stays on without a verified guardian
    _audit("STUDENT_AGE_RECORDED", current_user, st["college_id"], "student", st["id"], {"isMinor": age < pv.ADULT_AGE}, st["id"])   # no date of birth in the audit chain
    return pv.status_for(st)


@student_router.post("/privacy/guardian", status_code=201)
@transactional
def request_guardian_consent(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    st = _student(current_user)
    if not pv.status_for(st)["isMinor"]:
        raise HTTPException(status_code=409, detail="Guardian consent is only needed for students under 18.")
    name, rel, contact = str(body.get("guardianName") or "").strip(), str(body.get("relationship") or "").strip(), str(body.get("guardianContact") or "").strip()
    if len(name) < 2 or len(rel) < 2 or len(contact) < 5:
        raise HTTPException(status_code=400, detail="Give your guardian's name, relationship and a phone number or email.")
    query("UPDATE student_profiles SET guardian_json = $1 WHERE id = $2",
          [json.dumps({"status": "pending", "name": name[:100], "relationship": rel[:50], "contact": contact[:120], "requestedAt": pv.iso()}), st["id"]])
    _audit("GUARDIAN_CONSENT_REQUESTED", current_user, st["college_id"], "student", st["id"], {}, st["id"])
    return {"status": "pending", "message": "Your college will contact your guardian and record their consent."}


@student_router.post("/privacy/requests", status_code=201)
@transactional
def create_request(body: Dict[str, Any], current_user: dict = Depends(require_roles("student"))):
    st = _student(current_user)
    kind = str(body.get("type") or "")
    if kind not in REQUEST_TYPES:
        raise HTTPException(status_code=400, detail=f"type must be one of: {', '.join(REQUEST_TYPES)}.")
    details = str(body.get("details") or "").strip()[:2000]
    if kind != "erasure" and len(details) < 10:
        raise HTTPException(status_code=400, detail="Describe your request (at least 10 characters).")
    if query_one("SELECT id FROM privacy_requests WHERE student_id = $1 AND request_type = $2 AND status = 'requested'", [st["id"], kind]):
        raise HTTPException(status_code=409, detail="You already have an open request of this kind.")
    cfg = pv.settings()
    when = pv.now()
    after = pv.iso(when + timedelta(days=cfg["coolingOffDays"])) if kind == "erasure" else None
    due = pv.iso(when + timedelta(days=cfg["grievanceResponseDays"])) if kind != "erasure" else None
    row = query_one("""INSERT INTO privacy_requests (college_id, student_id, request_type, details, status, executable_after, due_at, created_at)
                       VALUES ($1,$2,$3,$4,'requested',$5,$6,$7) RETURNING id""", [st["college_id"], st["id"], kind, details, after, due, pv.iso(when)])
    _audit("PRIVACY_REQUEST_CREATED", current_user, st["college_id"], "privacy_request", row["id"], {"type": kind}, st["id"])
    msg = (f"Erasure requested. Nothing is deleted until {after[:10]} so you can change your mind; cancel any time before then." if kind == "erasure"
           else f"Request received. Your college must respond by {due[:10]}.")
    return {"id": row["id"], "message": msg, "executableAfter": after, "dueAt": due}


@student_router.post("/privacy/requests/{request_id}/cancel")
@transactional
def cancel_request(request_id: int, current_user: dict = Depends(require_roles("student"))):
    st = _student(current_user)
    row = query_one("SELECT * FROM privacy_requests WHERE id = $1 AND student_id = $2", [request_id, st["id"]])
    if not row:
        raise HTTPException(status_code=404, detail="Request not found.")
    if row["status"] != "requested":
        raise HTTPException(status_code=409, detail=f"This request is already {row['status']}.")
    query("UPDATE privacy_requests SET status = 'cancelled', resolved_at = $1, resolution_note = 'Cancelled by the student' WHERE id = $2", [pv.iso(), request_id])
    _audit("PRIVACY_REQUEST_CANCELLED", current_user, st["college_id"], "privacy_request", request_id, {"type": row["request_type"]}, st["id"])
    return {"ok": True}


@student_router.get("/privacy/export")
def export_privacy(current_user: dict = Depends(require_roles("student"))):
    st = _student(current_user)
    out = pv.build_export(current_user["id"])
    _audit("PRIVACY_EXPORT_DOWNLOADED", current_user, st["college_id"], "student", st["id"], {"sections": len(out)}, st["id"])
    return out


# ================================================================================================ officer side
@router.get("/tnp/privacy/requests")
def list_requests(current_user: dict = Depends(require_roles(*VIEW))):
    cid = resolve_college_id(current_user)
    rows = query_all("""SELECT r.id, r.request_type, r.details, r.status, r.executable_after, r.due_at, r.resolution_note, r.created_at, r.student_id, u.name AS student_name
                        FROM privacy_requests r JOIN student_profiles sp ON sp.id = r.student_id JOIN users u ON u.id = sp.user_id
                        WHERE r.college_id = $1 ORDER BY r.id DESC LIMIT 200""", [cid])
    now = pv.iso()
    for r in rows:
        r["overdue"] = r["status"] == "requested" and bool(r.get("due_at")) and r["due_at"] < now
        r["canExecute"] = r["status"] == "requested" and r["request_type"] == "erasure" and (r.get("executable_after") or "") <= now
    return {"requests": rows, "settings": pv.settings()}


@router.post("/tnp/privacy/requests/{request_id}/resolve")
@transactional
def resolve_request(request_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*OFFICERS))):
    cid = resolve_college_id(current_user)
    row = query_one("SELECT * FROM privacy_requests WHERE id = $1 AND college_id = $2", [request_id, cid])
    if not row:
        raise HTTPException(status_code=404, detail="Request not found.")
    if row["status"] != "requested":
        raise HTTPException(status_code=409, detail=f"This request is already {row['status']}.")
    action, note = str(body.get("action") or ""), str(body.get("note") or "").strip()[:1000]
    if action not in ("execute", "refuse", "complete"):
        raise HTTPException(status_code=400, detail="action must be execute, refuse or complete.")
    if action in ("refuse", "complete") and len(note) < 10:
        raise HTTPException(status_code=400, detail="Write the response the student will receive (at least 10 characters).")
    counts: Dict[str, Any] = {}
    if action == "execute":
        if row["request_type"] != "erasure":
            raise HTTPException(status_code=409, detail="Only erasure requests are executed. Use 'complete' to answer a correction or grievance.")
        if (row.get("executable_after") or "") > pv.iso():
            raise HTTPException(status_code=409, detail=f"The cooling-off period ends on {row['executable_after'][:10]}.")
        uid = query_one("SELECT user_id FROM student_profiles WHERE id = $1", [row["student_id"]])["user_id"]
        counts = pv.erase_student(row["student_id"])
        invalidate_user(uid)
        status, note = "completed", note or "Personal data erased."
    else:
        status = "refused" if action == "refuse" else "completed"
        if action == "complete" and row["request_type"] == "erasure":
            raise HTTPException(status_code=409, detail="Use 'execute' to erase, or 'refuse' with the legal reason.")
        notify_student_id(row["student_id"], f"Your {row['request_type']} request: {status}", note, "info")
    query("UPDATE privacy_requests SET status = $1, resolved_by = $2, resolved_at = $3, resolution_note = $4 WHERE id = $5", [status, current_user["id"], pv.iso(), note, request_id])
    _audit("PRIVACY_REQUEST_" + status.upper(), current_user, cid, "privacy_request", request_id, {"type": row["request_type"], **counts}, row["student_id"])
    return {"status": status, **counts}


@router.get("/tnp/privacy/guardians")
def pending_guardians(current_user: dict = Depends(require_roles(*VIEW))):
    cid = resolve_college_id(current_user)
    out = []
    for r in query_all("SELECT sp.id, sp.guardian_json, sp.date_of_birth, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status = 'active'", [cid]):
        g = json.loads(r.get("guardian_json") or "{}")
        if g.get("status") == "pending":
            out.append({"studentId": r["id"], "studentName": r["name"], "age": pv.age_on(r.get("date_of_birth")), "guardianName": g.get("name"),
                        "relationship": g.get("relationship"), "contact": g.get("contact"), "requestedAt": g.get("requestedAt")})
    return {"pending": out}


@router.post("/tnp/privacy/guardians/{student_id}/verify")
@transactional
def verify_guardian(student_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*OFFICERS))):
    cid = resolve_college_id(current_user)
    st = query_one("SELECT * FROM student_profiles WHERE id = $1 AND college_id = $2", [student_id, cid])
    if not st:
        raise HTTPException(status_code=404, detail="Student not found.")
    g = pv.guardian(st)
    if g.get("status") != "pending":
        raise HTTPException(status_code=409, detail="There is no pending guardian consent for this student.")
    decision, method = str(body.get("decision") or "verify"), str(body.get("method") or "").strip()
    if decision not in ("verify", "reject"):
        raise HTTPException(status_code=400, detail="decision must be verify or reject.")
    if len(method) < 10:
        raise HTTPException(status_code=400, detail="Record how consent was confirmed (for example, signed form or call back to the guardian), at least 10 characters.")
    g = {**g, "status": "verified" if decision == "verify" else "rejected", "verifiedAt": pv.iso(), "verifiedBy": current_user["name"], "method": method[:300]}
    query("UPDATE student_profiles SET guardian_json = $1 WHERE id = $2", [json.dumps(g), student_id])
    _audit("GUARDIAN_CONSENT_" + g["status"].upper(), current_user, cid, "student", student_id, {"method": method[:300]}, student_id)
    notify_student_id(student_id, "Guardian consent " + g["status"], "Your guardian's consent was " + g["status"] + ". " + ("You can now choose your optional consents." if decision == "verify" else "Please contact the placement office."), "info")
    return {"status": g["status"]}


# ------------------------------------------------------------------------------------------------ breach register
def _breach_view(r: dict) -> dict:
    now = pv.iso()
    return {"id": r["id"], "title": r["title"], "description": r["description"], "detectedAt": r["detected_at"], "status": r["status"],
            "dataCategories": json.loads(r["data_categories_json"] or "[]"), "affectedAll": bool(r["affected_all"]), "affectedCount": len(json.loads(r["affected_ids_json"] or "[]")),
            "containment": r.get("containment"), "boardDeadline": r["board_deadline"], "containedAt": r.get("contained_at"), "boardNotifiedAt": r.get("board_notified_at"),
            "principalsNotifiedAt": r.get("principals_notified_at"), "closedAt": r.get("closed_at"),
            "boardOverdue": not r.get("board_notified_at") and r["board_deadline"] < now and r["status"] != "closed"}


@router.get("/tnp/privacy/breaches")
def list_breaches(current_user: dict = Depends(require_roles(*VIEW))):
    cid = resolve_college_id(current_user)
    return {"breaches": [_breach_view(r) for r in query_all("SELECT * FROM breach_incidents WHERE college_id = $1 ORDER BY id DESC", [cid])], "settings": pv.settings()}


@router.post("/tnp/privacy/breaches", status_code=201)
@transactional
def report_breach(body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "main_admin"))):
    cid = resolve_college_id(current_user, body.get("collegeId"))
    title, desc = str(body.get("title") or "").strip(), str(body.get("description") or "").strip()
    cats = [str(c)[:60] for c in (body.get("dataCategories") or []) if str(c).strip()][:12]
    if len(title) < 5 or len(desc) < 20 or not cats:
        raise HTTPException(status_code=400, detail="Give a title, a description of at least 20 characters and the categories of data involved.")
    detected = pv.now()
    if body.get("detectedAt"):
        try:
            from datetime import datetime, timezone
            detected = datetime.fromisoformat(str(body["detectedAt"]).replace("Z", "+00:00"))
            detected = detected if detected.tzinfo else detected.replace(tzinfo=timezone.utc)
        except ValueError:
            raise HTTPException(status_code=400, detail="detectedAt must be a date-time.")
        if detected > pv.now():
            raise HTTPException(status_code=400, detail="detectedAt cannot be in the future.")
    ids = body.get("affectedStudentIds") or []
    all_ = body.get("affectedAll") is True
    if not all_ and (not isinstance(ids, list) or not ids):
        raise HTTPException(status_code=400, detail="Say who is affected: affectedAll, or a list of affectedStudentIds.")
    if all_:
        ids = [r["id"] for r in query_all("SELECT sp.id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status = 'active'", [cid])]
    else:
        ids = [r["id"] for r in query_all("SELECT id FROM student_profiles WHERE college_id = $1", [cid]) if r["id"] in {int(i) for i in ids if str(i).isdigit()}]
    deadline = pv.iso(detected + timedelta(hours=pv.settings()["breachBoardHours"]))
    row = query_one("""INSERT INTO breach_incidents (college_id, title, description, detected_at, data_categories_json, affected_ids_json, affected_all, containment, status, board_deadline, created_by, created_at)
                       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'reported',$9,$10,$11) RETURNING *""",
                    [cid, title[:200], desc[:4000], pv.iso(detected), json.dumps(cats), json.dumps(ids), all_, str(body.get("containment") or "")[:2000] or None, deadline, current_user["id"], pv.iso()])
    _audit("BREACH_REPORTED", current_user, cid, "breach", row["id"], {"categories": cats, "affected": len(ids), "boardDeadline": deadline})
    return _breach_view(row)


@router.post("/tnp/privacy/breaches/{breach_id}/advance")
@transactional
def advance_breach(breach_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "main_admin"))):
    cid = resolve_college_id(current_user, body.get("collegeId"))
    row = query_one("SELECT * FROM breach_incidents WHERE id = $1 AND college_id = $2", [breach_id, cid])
    if not row:
        raise HTTPException(status_code=404, detail="Breach not found.")
    step = str(body.get("step") or "")
    if step not in pv.BREACH_STEPS[1:]:
        raise HTTPException(status_code=400, detail=f"step must be one of: {', '.join(pv.BREACH_STEPS[1:])}.")
    if row["status"] == "closed":
        raise HTTPException(status_code=409, detail="This incident is closed.")
    note = str(body.get("note") or "").strip()[:2000]
    if len(note) < 10:
        raise HTTPException(status_code=400, detail="Record what was done (at least 10 characters).")
    col = {"contained": "contained_at", "board_notified": "board_notified_at", "principals_notified": "principals_notified_at", "closed": "closed_at"}[step]
    if step == "closed" and not (row.get("board_notified_at") and row.get("principals_notified_at")):
        raise HTTPException(status_code=409, detail="Notify the Data Protection Board and the affected students before closing.")
    sent = 0
    if step == "principals_notified":
        text = str(body.get("message") or "").strip()
        if len(text) < 20:
            raise HTTPException(status_code=400, detail="Write the message the affected students will receive (what happened, what data, what they can do), at least 20 characters.")
        for sid in json.loads(row["affected_ids_json"] or "[]"):
            notify_student_id(sid, "Notice of a personal data breach", text, "warning")
            sent += 1
    query(f"UPDATE breach_incidents SET {col} = $1, status = $2, containment = COALESCE($3, containment) WHERE id = $4",
          [pv.iso(), step, note if step == "contained" else None, breach_id])
    _audit("BREACH_" + step.upper(), current_user, cid, "breach", breach_id, {"note": note, "studentsNotified": sent})
    return _breach_view(query_one("SELECT * FROM breach_incidents WHERE id = $1", [breach_id]))
