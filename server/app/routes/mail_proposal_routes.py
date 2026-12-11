"""Company email -> suggested drive slot -> officer confirmation (ED-14).

Proposal-only automation:
  * An email (pasted by an officer, or delivered by a signed inbound-mail webhook) is parsed into a PROPOSAL.
  * A proposal is an event in the tamper-evident audit chain. No drive exists, nothing is visible to students or
    recruiters, and no reply is ever sent until a staff member explicitly approves it.
  * Approval re-runs every conflict check against the live calendar, needs the warnings to be acknowledged, and then
    creates the drive through the same function as the manual "Create Drive" form.
  * Only the sender's DOMAIN and a content hash are stored (the log is append-only, so a sender's address could never be erased).
"""
import hashlib
import hmac
import json
import os
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from ..auth import require_roles, resolve_college_id
from ..db import query_all, query_one, safe_json_parse, transactional
from ..services import agents
from ..services.audit import log_audit
from ..services.mail_parse import clean_text, parse_email, parse_sender
from .roles_routes import insert_drive

router = APIRouter()
VIEW_ROLES = ("tnp_officer", "college_admin", "main_admin")
DECIDE_ROLES = ("tnp_officer", "college_admin")
ACTIONS = ("EMAIL_DRIVE_PROPOSED", "EMAIL_DRIVE_APPROVED", "EMAIL_DRIVE_REJECTED")
DEFAULT_ROOMS = ["Auditorium A", "Auditorium B", "Seminar Hall"]
MAX_BODY = 200_000
NEARBY_DAYS = 14
BUSY_DAY_LIMIT = 2


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_dt(value: Any) -> Optional[datetime]:
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def _proposal_id(college_id: int, sender: str, subject: str, body: str) -> str:
    norm = "|".join([str(college_id), (sender or "").strip().lower(), re.sub(r"\s+", " ", subject or "").strip().lower(),
                     re.sub(r"\s+", " ", clean_text(body)).strip().lower()])
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16]


# ------------------------------------------------------------------------------------------------ conflict checks
def check_conflicts(college_id: int, drive_date: Optional[str], room: Optional[str], company: Optional[str], start_time: Optional[str] = None) -> Dict[str, Any]:
    hard: List[str] = []
    warnings: List[str] = []
    try:
        day = date.fromisoformat(str(drive_date))
    except (TypeError, ValueError):
        return {"hard": ["The drive date is missing or not a valid date."], "warnings": [], "suggestedRoom": None, "alternatives": [], "checkedAt": _now().isoformat()}
    lo, hi = (day - timedelta(days=NEARBY_DAYS)).isoformat(), (day + timedelta(days=NEARBY_DAYS + 10)).isoformat()
    drives = query_all("SELECT id, company_name, role_title, drive_date, room, status FROM drives WHERE college_id = $1 AND drive_date >= $2 AND drive_date <= $3",
                       [college_id, lo, hi])
    mocks = query_all("SELECT id, title, scheduled_date FROM mock_drives WHERE college_id = $1 AND scheduled_date >= $2 AND scheduled_date <= $3",
                      [college_id, lo, hi])
    rooms = sorted({d["room"] for d in query_all("SELECT DISTINCT room FROM drives WHERE college_id = $1", [college_id]) if d.get("room")} | set(DEFAULT_ROOMS))

    def booked(d: date) -> set:
        return {x["room"] for x in drives if x["drive_date"] == d.isoformat()}

    if day < _now().date():
        hard.append(f"{day.isoformat()} is in the past.")
    free = [r for r in rooms if r not in booked(day)]
    suggested = room if room and room in free else (free[0] if free else None)
    if room and room not in free:
        clash = next(x for x in drives if x["drive_date"] == day.isoformat() and x["room"] == room)
        hard.append(f"Room clash: {room} is already booked on {day.isoformat()} for {clash['company_name']} ({clash['role_title']}).")
    if not room and not free:
        hard.append(f"Every known room is booked on {day.isoformat()}.")
    same_day = [x for x in drives if x["drive_date"] == day.isoformat()]
    if len(same_day) >= BUSY_DAY_LIMIT:
        warnings.append(f"{len(same_day)} other drives already run that day ({', '.join(x['company_name'] for x in same_day[:3])}); students may face clashes.")
    if mocks and any(m["scheduled_date"] == day.isoformat() for m in mocks):
        warnings.append("A college mock drive is scheduled the same day.")
    if company:
        near = [x for x in drives if x["company_name"].strip().lower() == company.strip().lower() and abs((date.fromisoformat(x["drive_date"]) - day).days) <= NEARBY_DAYS]
        if near:
            warnings.append(f"{company} already has a drive on {near[0]['drive_date']} ({near[0]['role_title']}, status {near[0]['status']}); this may be a duplicate.")
    if day.weekday() == 6:
        warnings.append("The date is a Sunday.")
    elif day.weekday() == 5:
        warnings.append("The date is a Saturday.")
    alternatives = []
    probe = max(day, _now().date())
    for i in range(1, 15):
        d = probe + timedelta(days=i)
        if d.weekday() == 6 or d == day:
            continue
        open_rooms = [r for r in rooms if r not in booked(d)]
        if open_rooms and len([x for x in drives if x["drive_date"] == d.isoformat()]) < BUSY_DAY_LIMIT:
            alternatives.append({"date": d.isoformat(), "room": open_rooms[0]})
        if len(alternatives) == 4:
            break
    return {"hard": hard, "warnings": warnings, "suggestedRoom": suggested, "alternatives": alternatives, "checkedAt": _now().replace(microsecond=0).isoformat()}


# ------------------------------------------------------------------------------------------------ event store
def _events(college_id: int) -> Dict[str, dict]:
    rows = query_all("SELECT id, actor_name, details_json, created_at FROM audit_logs WHERE college_id = $1 AND action IN ('EMAIL_DRIVE_PROPOSED','EMAIL_DRIVE_APPROVED','EMAIL_DRIVE_REJECTED') ORDER BY id",
                     [college_id])
    out: Dict[str, dict] = {}
    for r in rows:
        d = safe_json_parse(r.get("details_json"), {}) or {}
        pid = d.get("proposalId")
        if not pid:
            continue
        rec = out.setdefault(pid, {"id": pid, "state": "proposed", "decision": None})
        if d.get("event") == "proposed":
            rec.update(d, createdAt=str(r.get("created_at")), proposedBy=r.get("actor_name"))
        elif d.get("event") in ("approved", "rejected") and rec["state"] == "proposed":
            rec["state"] = d["event"]
            rec["decision"] = {"by": r.get("actor_name"), "at": d.get("decidedAt"), "note": d.get("note"), "driveId": d.get("driveId"),
                               "overrides": d.get("overrides"), "acknowledgedWarnings": d.get("acknowledgedWarnings")}
    return {k: v for k, v in out.items() if v.get("parse")}


def _view(rec: dict, college_id: int, live: bool = True) -> dict:
    fields = rec["parse"]["fields"]
    val = lambda k: (fields.get(k) or {}).get("value")      # noqa: E731
    out = {"id": rec["id"], "state": rec["state"], "createdAt": rec.get("createdAt"), "receivedAt": rec.get("receivedAt"), "subject": rec.get("subject"),
           "source": rec.get("source"), "sender": rec.get("sender"), "parse": rec["parse"], "decision": rec["decision"],
           "automation": "Proposal only: nothing is scheduled, published or sent until an officer approves."}
    if rec["state"] == "proposed" and live:
        out["conflicts"] = check_conflicts(college_id, val("driveDate"), None, val("companyName"), val("startTime"))
    else:
        out["conflicts"] = rec.get("conflicts")
    return out


def _create(college_id: int, actor: dict, subject: str, sender: str, body: str, received_at: Optional[datetime], tz_name: Optional[str],
            source: str, auth_results: Optional[dict] = None) -> dict:
    if len(body or "") > MAX_BODY:
        raise HTTPException(status_code=413, detail="Email body is too large.")
    pid = _proposal_id(college_id, sender, subject, body)
    existing = _events(college_id).get(pid)
    if existing:
        return {"duplicate": True, "proposal": _view(existing, college_id)}
    parsed = parse_email(subject, sender, body, received_at, tz_name)
    snd = parse_sender(sender)
    auth = auth_results or {}
    trust = "authenticated" if str(auth.get("dkim", "")).lower() == "pass" and str(auth.get("dmarc", "")).lower() == "pass" else "unverified"
    if trust == "unverified":
        parsed["warnings"].append("Sender identity could not be authenticated (no passing DKIM/DMARC result). Confirm with the company before approving.")
    sender_public = {"domain": snd["domain"], "freeMail": snd["freeMail"], "trust": trust}
    f = parsed["fields"]
    conflicts = check_conflicts(college_id, (f.get("driveDate") or {}).get("value"), None, (f.get("companyName") or {}).get("value"))
    log_audit("EMAIL_DRIVE_PROPOSED", college_id=college_id, actor_id=actor.get("id"), actor_name=actor.get("name", "Mail intake"),
              actor_role=actor.get("role", "system"), target_type="email_proposal", target_id=pid,
              details={"event": "proposed", "proposalId": pid, "source": source, "subject": (subject or "")[:200], "sender": sender_public,
                       "receivedAt": (received_at or _now()).replace(microsecond=0).isoformat(), "parse": parsed, "conflicts": conflicts,
                       "contentSha256": hashlib.sha256((body or "").encode("utf-8")).hexdigest()})
    agents.record("ingestion", "parse_company_email", college_id, "Read a company email and extracted drive details.", subject_type="email_proposal", subject_id=pid,
                  inputs={"source": source, "senderDomain": snd["domain"], "trust": trust}, outputs={"fields": sorted(f), "missing": parsed.get("missing")},
                  confidence=parsed.get("overallConfidence"))
    agents.record("scheduling", "propose_drive", college_id, "Proposed scheduling a placement drive from a company email. Nothing is scheduled until an officer approves.",
                  subject_type="email_proposal", subject_id=pid, inputs={"date": (f.get("driveDate") or {}).get("value"), "hardConflicts": len(conflicts.get("hard", []))},
                  outputs={"suggestedRoom": conflicts.get("suggestedRoom")}, confidence=parsed.get("overallConfidence"), impact="candidacy", needs_review=True)
    return {"duplicate": False, "proposal": _view(_events(college_id)[pid], college_id)}


# ------------------------------------------------------------------------------------------------ endpoints
@router.post("/tnp/email-proposals", status_code=201)
def submit_email(body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    subject, sender, text = str(body.get("subject") or ""), str(body.get("from") or ""), str(body.get("body") or "")
    if not text.strip():
        raise HTTPException(status_code=400, detail="Paste the email body.")
    return _create(cid, current_user, subject, sender, text, _parse_dt(body.get("receivedAt")), body.get("timezone"), "officer_paste")


@router.get("/tnp/email-proposals")
def list_proposals(state: Optional[str] = None, current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    items = sorted(_events(cid).values(), key=lambda r: r.get("createdAt") or "", reverse=True)
    if state:
        items = [r for r in items if r["state"] == state]
    return {"proposals": [_view(r, cid) for r in items],
            "counts": {s: sum(1 for r in _events(cid).values() if r["state"] == s) for s in ("proposed", "approved", "rejected")}}


@router.get("/tnp/email-proposals/{proposal_id}")
def get_proposal(proposal_id: str, current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    rec = _events(cid).get(proposal_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Proposal not found.")
    return _view(rec, cid)


def _num(v: Any, label: str) -> Optional[float]:
    if v in (None, ""):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"{label} must be a number.")


@router.post("/tnp/email-proposals/{proposal_id}/approve", status_code=201)
@transactional
def approve(proposal_id: str, body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    rec = _events(cid).get(proposal_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Proposal not found.")
    if rec["state"] != "proposed":
        raise HTTPException(status_code=409, detail=f"This proposal was already {rec['state']}.")
    fields = {k: v.get("value") for k, v in rec["parse"]["fields"].items()}
    ov = body.get("overrides") or {}
    merged = {**fields, **{k: v for k, v in ov.items() if v not in (None, "")}}
    company, role = str(merged.get("companyName") or "").strip(), str(merged.get("roleTitle") or "").strip()
    if not company or not role:
        raise HTTPException(status_code=400, detail="Company name and role are required; fill them in before approving.")
    package = _num(merged.get("packageLpa"), "packageLpa")
    if not package or package <= 0:
        raise HTTPException(status_code=400, detail="The package (LPA) is required and is never assumed; enter the figure the company stated.")
    drive_date = str(merged.get("driveDate") or "")
    conflicts = check_conflicts(cid, drive_date, ov.get("room"), company, merged.get("startTime"))
    if conflicts["hard"]:
        raise HTTPException(status_code=409, detail={"message": "; ".join(conflicts["hard"]), "conflicts": conflicts})
    all_warnings = list(dict.fromkeys(rec["parse"]["warnings"] + conflicts["warnings"]))
    if all_warnings and body.get("acknowledgeWarnings") is not True:
        raise HTTPException(status_code=409, detail={"message": "Review and acknowledge the warnings to approve.", "warnings": all_warnings, "conflicts": conflicts})
    room = ov.get("room") or conflicts["suggestedRoom"]
    note = str(body.get("note") or "").strip()
    drive = insert_drive(cid, current_user, {
        "companyName": company, "roleTitle": role, "driveDate": drive_date, "room": room, "packageLpa": package,
        "location": merged.get("location") or "Campus", "mustHaveSkills": merged.get("mustHaveSkills") or [],
        "preferredSkills": merged.get("preferredSkills") or [], "policyId": merged.get("policyId"),
        "source": {"type": "company_email", "proposalId": proposal_id}})
    log_audit("EMAIL_DRIVE_APPROVED", college_id=cid, actor_id=current_user["id"], actor_name=current_user["name"], actor_role=current_user["role"],
              target_type="email_proposal", target_id=proposal_id,
              details={"event": "approved", "proposalId": proposal_id, "driveId": drive["id"], "decidedAt": _now().replace(microsecond=0).isoformat(), "note": note,
                       "overrides": ov, "acknowledgedWarnings": all_warnings, "room": room})
    agents.resolve_for_subject("scheduling", "email_proposal", proposal_id, cid, "overridden" if ov else "approved", current_user, note)
    return {"message": f"Approved: {company} - {role} scheduled for {drive_date} in {room}.", "drive": drive}


@router.post("/tnp/email-proposals/{proposal_id}/reject")
@transactional
def reject(proposal_id: str, body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    rec = _events(cid).get(proposal_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Proposal not found.")
    if rec["state"] != "proposed":
        raise HTTPException(status_code=409, detail=f"This proposal was already {rec['state']}.")
    reason = str(body.get("reason") or "").strip()
    if len(reason) < 5:
        raise HTTPException(status_code=400, detail="Give a reason (at least 5 characters).")
    log_audit("EMAIL_DRIVE_REJECTED", college_id=cid, actor_id=current_user["id"], actor_name=current_user["name"], actor_role=current_user["role"],
              target_type="email_proposal", target_id=proposal_id,
              details={"event": "rejected", "proposalId": proposal_id, "decidedAt": _now().replace(microsecond=0).isoformat(), "note": reason})
    agents.resolve_for_subject("scheduling", "email_proposal", proposal_id, cid, "rejected", current_user, reason)
    return {"message": "Proposal rejected. Nothing was scheduled and the company was not contacted."}


@router.post("/inbound/company-mail", status_code=202)
async def inbound_company_mail(request: Request):
    """Signed webhook for a mail provider. Disabled until INBOUND_MAIL_SECRET is set. Header: X-Signature: sha256=<hex HMAC of the raw body>."""
    secret = os.getenv("INBOUND_MAIL_SECRET", "")
    if len(secret) < 16:
        raise HTTPException(status_code=503, detail="Inbound mail is not configured.")
    raw = await request.body()
    if len(raw) > MAX_BODY + 20_000:
        raise HTTPException(status_code=413, detail="Payload too large.")
    given = request.headers.get("x-signature", "").removeprefix("sha256=")
    expected = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(given, expected):
        raise HTTPException(status_code=401, detail="Bad signature.")
    try:
        payload = json.loads(raw)
    except ValueError:
        raise HTTPException(status_code=400, detail="Body must be JSON.")

    def work():
        college = query_one("SELECT id FROM colleges WHERE LOWER(code) = LOWER($1)", [str(payload.get("collegeCode") or "")])
        if not college:
            raise HTTPException(status_code=404, detail="Unknown collegeCode.")
        res = _create(college["id"], {"id": None, "name": "Mail intake", "role": "system"}, str(payload.get("subject") or ""), str(payload.get("from") or ""),
                      str(payload.get("text") or payload.get("body") or payload.get("html") or ""), _parse_dt(payload.get("receivedAt")), payload.get("timezone"),
                      "inbound_webhook", payload.get("authResults") if isinstance(payload.get("authResults"), dict) else None)
        return {"proposalId": res["proposal"]["id"], "duplicate": res["duplicate"]}
    return await run_in_threadpool(work)
