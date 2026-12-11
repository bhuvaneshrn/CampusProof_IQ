"""Bulk company invitations with consent safeguards, delivery tracking and reply correlation (ED-15).

Safeguards, all enforced on the server:
  * Recipients come only from the college's contact list, each with a declared lawful basis.
  * Addresses are de-duplicated on a normalised key; one mailbox exists once per college.
  * Opted-out, hard-bounced and complaining contacts are suppressed permanently and can never be selected again.
  * A contact is never emailed twice within FREQUENCY_DAYS, and opt-outs that arrive between preview and send are honoured.
  * Every message has its own Message-ID and reply token, so bounces and replies are traced to the exact message.
  * The audit chain records counts and outcomes only, never recipient addresses (it is append-only and cannot be erased).
"""
import hashlib
import html as html_lib
import json
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import HTMLResponse

from ..auth import require_roles, resolve_college_id
from ..db import query, query_all, query_one, transactional
from ..services import mailer
from ..services.audit import log_audit
from ..services.mail_parse import clean_text
from ..services.mail_replies import classify_reply, parse_bounce

router = APIRouter()
VIEW_ROLES = ("tnp_officer", "college_admin", "main_admin")
DECIDE_ROLES = ("tnp_officer", "college_admin")
FREQUENCY_DAYS = 7
MAX_AUDIENCE = 200
MAX_IMPORT = 500
SUPPRESSED = ("opted_out", "bounced", "complained")
CLASSES = ("interested", "declined", "info_request", "unsubscribe", "unknown", "auto_reply")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: Optional[datetime] = None) -> str:
    return (dt or _now()).replace(microsecond=0).isoformat()


def _audit(action: str, user: dict, cid: int, target_type: str, target_id: Any, details: dict):
    log_audit(action, college_id=cid, actor_id=user.get("id"), actor_name=user.get("name", "System"), actor_role=user.get("role", "system"),
              target_type=target_type, target_id=str(target_id), details=details)


def _college_name(cid: int) -> str:
    return (query_one("SELECT name FROM colleges WHERE id = $1", [cid]) or {}).get("name") or "the college"


def _unsub_url(token: str) -> Optional[str]:
    base = os.getenv("PUBLIC_BASE_URL", "").rstrip("/")
    return f"{base}/api/inbound/unsubscribe/{token}" if base else None


def _row(table: str, cid: int, row_id: int, label: str) -> dict:
    row = query_one(f"SELECT * FROM {table} WHERE id = $1 AND college_id = $2", [row_id, cid])
    if not row:
        raise HTTPException(status_code=404, detail=f"{label} not found.")
    return row


# ------------------------------------------------------------------------------------------------ templates
@router.get("/tnp/invitations/templates")
def list_templates(current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    return {"templates": query_all("SELECT * FROM mail_templates WHERE college_id = $1 ORDER BY name", [cid]), "variables": list(mailer.VARIABLES)}


@router.post("/tnp/invitations/templates", status_code=201)
def save_template(body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    name, subject, text = str(body.get("name") or "").strip(), str(body.get("subject") or "").strip(), str(body.get("body") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Template name is required.")
    problem = mailer.validate_template(subject, text)
    if problem:
        raise HTTPException(status_code=400, detail=problem)
    existing = query_one("SELECT id FROM mail_templates WHERE college_id = $1 AND name = $2", [cid, name])
    if existing:
        query("UPDATE mail_templates SET subject = $1, body = $2, updated_at = $3 WHERE id = $4", [subject, text, _iso(), existing["id"]])
        return query_one("SELECT * FROM mail_templates WHERE id = $1", [existing["id"]])
    return query_one("INSERT INTO mail_templates (college_id, name, subject, body, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
                     [cid, name, subject, text, current_user["id"], _iso()])


# ------------------------------------------------------------------------------------------------ contacts
@router.get("/tnp/invitations/contacts")
def list_contacts(status: Optional[str] = None, current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    rows = query_all("SELECT * FROM mail_contacts WHERE college_id = $1 ORDER BY company_name, email", [cid])
    counts: Dict[str, int] = {}
    for r in rows:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    return {"contacts": [r for r in rows if not status or r["status"] == status], "counts": counts, "bases": list(mailer.BASES)}


def _add_contact(cid: int, user: dict, company: str, name: str, email_raw: str, basis: str, source: str, user_id: Optional[int] = None) -> Dict[str, Any]:
    email = mailer.normalise_email(email_raw)
    if not email:
        return {"outcome": "invalid", "email": str(email_raw)[:120], "reason": "Not a valid email address."}
    if not company.strip():
        return {"outcome": "invalid", "email": email, "reason": "Company name is required."}
    if basis not in mailer.BASES:
        return {"outcome": "invalid", "email": email, "reason": f"basis must be one of {', '.join(mailer.BASES)}."}
    key = mailer.dedupe_key(email)
    existing = query_one("SELECT id, status FROM mail_contacts WHERE college_id = $1 AND dedupe_key = $2", [cid, key])
    if existing:
        return {"outcome": "suppressed" if existing["status"] in SUPPRESSED else "duplicate", "email": email, "contactId": existing["id"],
                "status": existing["status"], "reason": f"Already on the list ({existing['status']})."}
    row = query_one("""INSERT INTO mail_contacts (college_id, company_name, contact_name, email, dedupe_key, basis, source, user_id, status, created_by, created_at)
                       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',$9,$10) RETURNING id""",
                    [cid, company.strip()[:120], (name or "").strip()[:120] or None, email, key, basis, source, user_id, user["id"], _iso()])
    return {"outcome": "created", "email": email, "contactId": row["id"]}


@router.post("/tnp/invitations/contacts", status_code=201)
@transactional
def import_contacts(body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    items = body.get("contacts") if isinstance(body.get("contacts"), list) else [body]
    if len(items) > MAX_IMPORT:
        raise HTTPException(status_code=400, detail=f"Import at most {MAX_IMPORT} contacts at a time.")
    results = [_add_contact(cid, current_user, str(i.get("companyName") or ""), str(i.get("contactName") or ""), str(i.get("email") or ""),
                            str(i.get("basis") or ""), "imported") for i in items if isinstance(i, dict)]
    summary = {k: sum(1 for r in results if r["outcome"] == k) for k in ("created", "duplicate", "suppressed", "invalid")}
    _audit("MAIL_CONTACTS_IMPORTED", current_user, cid, "mail_contacts", "import", summary)
    return {"summary": summary, "results": results}


@router.post("/tnp/invitations/contacts/sync-recruiters")
@transactional
def sync_recruiters(current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    created = 0
    for u in query_all("SELECT id, name, email, department FROM users WHERE college_id = $1 AND role = 'recruiter' AND status = 'active'", [cid]):
        m = re.search(r"\(([^)]+)\)\s*$", u.get("department") or "")
        company = m.group(1) if m else (u.get("department") or u["name"])
        if _add_contact(cid, current_user, company, u["name"], u["email"], "existing_relationship", "recruiter_account", u["id"])["outcome"] == "created":
            created += 1
    _audit("MAIL_CONTACTS_IMPORTED", current_user, cid, "mail_contacts", "recruiters", {"created": created, "source": "recruiter_accounts"})
    return {"created": created}


def _suppress(contact_id: int, status: str, reason: str):
    """Opt-outs and complaints are permanent. A bounce is recorded only while the contact is active; an opt-out may still replace a bounce."""
    cur = query_one("SELECT status FROM mail_contacts WHERE id = $1", [contact_id])
    if cur and (cur["status"] == "active" or (cur["status"] == "bounced" and status in ("opted_out", "complained"))):
        query("UPDATE mail_contacts SET status = $1, status_reason = $2, status_at = $3 WHERE id = $4", [status, reason, _iso(), contact_id])
    query("UPDATE mail_messages SET status = 'skipped', skip_reason = $1 WHERE contact_id = $2 AND status = 'queued'", [f"suppressed_{status}", contact_id])


@router.post("/tnp/invitations/contacts/{contact_id}/suppress")
@transactional
def suppress_contact(contact_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    _row("mail_contacts", cid, contact_id, "Contact")
    reason = str(body.get("reason") or "").strip() or "Requested by the company"
    _suppress(contact_id, "opted_out", f"Marked by {current_user['name']}: {reason}"[:300])
    _audit("MAIL_CONTACT_SUPPRESSED", current_user, cid, "mail_contact", contact_id, {"reason": reason})
    return {"message": "Contact suppressed. It will never be emailed again."}


# ------------------------------------------------------------------------------------------------ campaigns
def _stats(campaign_id: int) -> Dict[str, Any]:
    by = {r["status"]: int(r["c"]) for r in query_all("SELECT status, COUNT(*) AS c FROM mail_messages WHERE campaign_id = $1 GROUP BY status", [campaign_id])}
    replies = query_all("SELECT classification, message_row_id FROM mail_replies WHERE campaign_id = $1", [campaign_id])
    human = [r for r in replies if r["classification"] not in ("auto_reply", "bounce")]
    replied = {r["message_row_id"] for r in human if r["message_row_id"]}
    reached = by.get("sent", 0) + by.get("delivered", 0)
    return {"byStatus": by, "recipients": sum(by.values()) - by.get("skipped", 0), "skipped": by.get("skipped", 0), "sent": reached,
            "failed": by.get("failed", 0), "bounced": by.get("bounced", 0), "repliedMessages": len(replied), "replies": len(human),
            "autoReplies": sum(1 for r in replies if r["classification"] == "auto_reply"),
            "replyRatePct": round(100 * len(replied) / reached, 1) if reached else None,
            "byClassification": {k: sum(1 for r in human if r["classification"] == k) for k in CLASSES[:5]}}


def _campaign_view(c: dict, with_messages: bool = False) -> dict:
    out = {**c, "stats": _stats(c["id"])}
    if with_messages:
        out["messages"] = query_all("""SELECT id, contact_id, email, company_name, status, skip_reason, error, attempts, sent_at, delivered_at, bounced_at
                                       FROM mail_messages WHERE campaign_id = $1 ORDER BY id""", [c["id"]])
    return out


@router.post("/tnp/invitations/campaigns", status_code=201)
@transactional
def create_campaign(body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    name = str(body.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Campaign name is required.")
    tpl = _row("mail_templates", cid, int(body["templateId"]), "Template") if body.get("templateId") else None
    subject = str(body.get("subject") or (tpl or {}).get("subject") or "").strip()
    text = str(body.get("body") or (tpl or {}).get("body") or "").strip()
    problem = mailer.validate_template(subject, text)
    if problem:
        raise HTTPException(status_code=400, detail=problem)
    ids = body.get("contactIds")
    if body.get("allActive") is True:
        contacts = query_all("SELECT * FROM mail_contacts WHERE college_id = $1 ORDER BY id", [cid])
    elif isinstance(ids, list) and ids:
        contacts = [c for c in (query_one("SELECT * FROM mail_contacts WHERE id = $1 AND college_id = $2", [int(i), cid]) for i in dict.fromkeys(ids)) if c]
    else:
        raise HTTPException(status_code=400, detail="Choose contacts (contactIds) or set allActive.")
    if not contacts:
        raise HTTPException(status_code=400, detail="None of the chosen contacts exist in this college.")
    if len(contacts) > MAX_AUDIENCE:
        raise HTTPException(status_code=400, detail=f"A campaign is limited to {MAX_AUDIENCE} recipients.")

    transport = mailer.get_transport()
    college = _college_name(cid)
    camp = query_one("""INSERT INTO mail_campaigns (college_id, name, subject, body, template_id, status, sandbox, created_by, created_at)
                        VALUES ($1,$2,$3,$4,$5,'draft',$6,$7,$8) RETURNING *""",
                     [cid, name[:150], subject, text, (tpl or {}).get("id"), bool(transport.sandbox), current_user["id"], _iso()])
    cutoff = _iso(_now() - timedelta(days=FREQUENCY_DAYS))
    skipped: List[dict] = []
    for c in contacts:
        token, mid = uuid.uuid4().hex, f"<{uuid.uuid4().hex}@{mailer.mail_domain()}>"
        reason = None
        if c["status"] in SUPPRESSED:
            reason = f"suppressed_{c['status']}"
        elif c["basis"] not in mailer.BASES:
            reason = "no_lawful_basis"
        elif query_one("SELECT 1 AS x FROM mail_messages WHERE contact_id = $1 AND status IN ('sent','delivered') AND sent_at >= $2 LIMIT 1", [c["id"], cutoff]):
            reason = "recently_contacted"
        values = {"company_name": c["company_name"], "contact_name": c.get("contact_name") or "Hiring Team", "college_name": college, "officer_name": current_user["name"]}
        rendered_subject = mailer.render(subject, values, header=True)[:mailer.MAX_SUBJECT]
        rendered_body = mailer.render(text, values) + mailer.footer(college, _unsub_url(token))
        query("""INSERT INTO mail_messages (campaign_id, college_id, contact_id, email, company_name, message_id, reply_token, status, skip_reason, subject, body, updated_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)""",
              [camp["id"], cid, c["id"], c["email"], c["company_name"], mid, token, "skipped" if reason else "queued", reason, rendered_subject, rendered_body, _iso()])
        if reason:
            skipped.append({"email": c["email"], "reason": reason})
    _audit("MAIL_CAMPAIGN_CREATED", current_user, cid, "mail_campaign", camp["id"],
           {"name": name, "audience": len(contacts), "queued": len(contacts) - len(skipped), "skipped": len(skipped), "sandbox": bool(transport.sandbox)})
    return {"campaign": _campaign_view(camp, True), "skipped": skipped, "transport": transport.name,
            "note": "Review the recipient list. Nothing is sent until you press Send."}


@router.get("/tnp/invitations/campaigns")
def list_campaigns(current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    return {"campaigns": [_campaign_view(c) for c in query_all("SELECT * FROM mail_campaigns WHERE college_id = $1 ORDER BY id DESC", [cid])],
            "transport": mailer.get_transport().name}


@router.get("/tnp/invitations/campaigns/{campaign_id}")
def campaign_detail(campaign_id: int, current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    return _campaign_view(_row("mail_campaigns", cid, campaign_id, "Campaign"), True)


def _deliver(msg: dict, college: str, transport) -> str:
    contact = query_one("SELECT status FROM mail_contacts WHERE id = $1", [msg["contact_id"]])
    if not contact or contact["status"] != "active":                      # opted out / bounced between preview and send
        query("UPDATE mail_messages SET status = 'skipped', skip_reason = 'suppressed_before_send', updated_at = $1 WHERE id = $2", [_iso(), msg["id"]])
        return "skipped"
    headers = mailer.build_headers(msg["message_id"], msg["reply_token"], f"{college} Placement Cell", _unsub_url(msg["reply_token"]))
    result, attempts = None, msg["attempts"] or 0
    for _ in range(3):
        attempts += 1
        result = transport.send(msg["email"], msg["subject"], msg["body"], dict(headers))
        if result.ok or not result.transient:
            break
    if result.ok:
        query("UPDATE mail_messages SET status = 'sent', attempts = $1, error = NULL, skip_reason = NULL, sent_at = $2, updated_at = $2 WHERE id = $3", [attempts, _iso(), msg["id"]])
        return "sent"
    query("UPDATE mail_messages SET status = 'failed', attempts = $1, error = $2, skip_reason = $3, updated_at = $4 WHERE id = $5",
          [attempts, (result.error or "")[:300], "transient" if result.transient else "permanent", _iso(), msg["id"]])
    if result.permanent:
        _suppress(msg["contact_id"], "bounced", f"Rejected at send: {(result.error or '')[:200]}")
    return "failed"


def _run(camp: dict, only_failed: bool) -> Dict[str, int]:
    college, transport = _college_name(camp["college_id"]), mailer.get_transport()
    cond = "status = 'failed' AND skip_reason = 'transient' AND attempts < 6" if only_failed else "status = 'queued'"
    tally = {"sent": 0, "failed": 0, "skipped": 0}
    for msg in query_all(f"SELECT * FROM mail_messages WHERE campaign_id = $1 AND {cond} ORDER BY id", [camp["id"]]):
        tally[_deliver(msg, college, transport)] += 1
    return tally


@router.post("/tnp/invitations/campaigns/{campaign_id}/send")
def send_campaign(campaign_id: int, current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    camp = _row("mail_campaigns", cid, campaign_id, "Campaign")
    if camp["status"] != "draft":
        raise HTTPException(status_code=409, detail=f"This campaign is already {camp['status']}.")
    query("UPDATE mail_campaigns SET status = 'sending' WHERE id = $1 AND status = 'draft'", [campaign_id])
    tally = _run(camp, only_failed=False)
    query("UPDATE mail_campaigns SET status = 'sent', sent_at = $1 WHERE id = $2", [_iso(), campaign_id])
    _audit("MAIL_CAMPAIGN_SENT", current_user, cid, "mail_campaign", campaign_id, {**tally, "sandbox": bool(camp["sandbox"])})
    return {"message": ("SANDBOX: nothing was actually emailed. " if camp["sandbox"] else "") + f"{tally['sent']} sent, {tally['failed']} failed, {tally['skipped']} skipped.",
            "tally": tally, "campaign": _campaign_view(_row("mail_campaigns", cid, campaign_id, "Campaign"), True)}


@router.post("/tnp/invitations/campaigns/{campaign_id}/retry-failed")
def retry_failed(campaign_id: int, current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    camp = _row("mail_campaigns", cid, campaign_id, "Campaign")
    if camp["status"] != "sent":
        raise HTTPException(status_code=409, detail="Only a campaign that has been sent can be retried.")
    tally = _run(camp, only_failed=True)
    _audit("MAIL_CAMPAIGN_RETRIED", current_user, cid, "mail_campaign", campaign_id, tally)
    return {"message": f"Retried: {tally['sent']} sent, {tally['failed']} still failing. Permanent failures (bad addresses) are never retried.", "tally": tally}


@router.post("/tnp/invitations/campaigns/{campaign_id}/cancel")
def cancel_campaign(campaign_id: int, current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    camp = _row("mail_campaigns", cid, campaign_id, "Campaign")
    if camp["status"] != "draft":
        raise HTTPException(status_code=409, detail="Only a draft can be cancelled.")
    query("UPDATE mail_campaigns SET status = 'cancelled', cancelled_at = $1 WHERE id = $2", [_iso(), campaign_id])
    query("UPDATE mail_messages SET status = 'skipped', skip_reason = 'campaign_cancelled' WHERE campaign_id = $1 AND status = 'queued'", [campaign_id])
    return {"message": "Campaign cancelled; nothing was sent."}


# ------------------------------------------------------------------------------------------------ replies, bounces, events
def _message_by_email(cid: int, email: str) -> Optional[dict]:
    contact = query_one("SELECT id FROM mail_contacts WHERE college_id = $1 AND dedupe_key = $2", [cid, mailer.dedupe_key(email)])
    if not contact:
        return None
    return query_one("SELECT * FROM mail_messages WHERE contact_id = $1 AND status IN ('sent','delivered','bounced') ORDER BY id DESC LIMIT 1", [contact["id"]])


def _match(cid: int, p: dict, from_email: str, subject: str, body: str) -> Dict[str, Any]:
    refs = [str(x) for x in ([p.get("inReplyTo")] + list(p.get("references") or [])) if x]
    for ref in refs:
        m = query_one("SELECT * FROM mail_messages WHERE college_id = $1 AND message_id = $2", [cid, ref.strip()])
        if m:
            return {"message": m, "method": "in_reply_to", "confidence": 0.99}
    token = re.search(r"invites\+([0-9a-f]{32})@", " ".join(str(x) for x in (p.get("to"), body)), re.I)
    if token:
        m = query_one("SELECT * FROM mail_messages WHERE college_id = $1 AND reply_token = $2", [cid, token.group(1).lower()])
        if m:
            return {"message": m, "method": "reply_token", "confidence": 0.95}
    m = _message_by_email(cid, from_email) if from_email else None
    if m:
        same = re.sub(r"^(?:re|fwd?):\s*", "", subject or "", flags=re.I).strip().lower() == (m["subject"] or "").strip().lower()
        return {"message": m, "method": "sender_and_subject" if same else "sender_only", "confidence": 0.7 if same else 0.4}
    return {"message": None, "method": "none", "confidence": 0.0}


def ingest_reply(cid: int, p: dict, actor: dict) -> Dict[str, Any]:
    raw_from = str(p.get("from") or "")
    angle = re.search(r"<([^>]+)>", raw_from)
    from_email = mailer.normalise_email(angle.group(1) if angle else raw_from) or ""
    subject = str(p.get("subject") or "")[:300]
    body = clean_text(str(p.get("text") or p.get("body") or ""))[:5000]
    received = str(p.get("receivedAt") or _iso())
    dedupe = hashlib.sha256(f"{from_email}|{subject}|{received}|{body[:500]}".encode()).hexdigest()[:40]
    if query_one("SELECT id FROM mail_replies WHERE college_id = $1 AND dedupe_hash = $2", [cid, dedupe]):
        return {"duplicate": True}
    bounce = parse_bounce(from_email, subject, body)
    match = {"message": None, "method": "none", "confidence": 0.0} if bounce else _match(cid, p, from_email, subject, body)
    classification = "bounce" if bounce else classify_reply(subject, body, p.get("headers") if isinstance(p.get("headers"), dict) else None)
    if bounce and bounce["recipient"]:
        m = _message_by_email(cid, bounce["recipient"])
        if m:
            match = {"message": m, "method": "bounce_recipient", "confidence": 0.9}
            query("UPDATE mail_messages SET status = 'bounced', error = $1, bounced_at = $2, updated_at = $2 WHERE id = $3", [f"{bounce['kind']} bounce", _iso(), m["id"]])
            if bounce["kind"] == "hard":
                _suppress(m["contact_id"], "bounced", "Hard bounce reported by the receiving server")
    msg = match["message"]
    reply = query_one("""INSERT INTO mail_replies (college_id, campaign_id, message_row_id, from_email, subject, body, received_at, match_method, match_confidence,
                         classification, dedupe_hash, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id""",
                      [cid, msg["campaign_id"] if msg else None, msg["id"] if msg else None, from_email or "unknown", subject, body, received, match["method"],
                       match["confidence"], classification, dedupe, _iso()])
    if classification == "unsubscribe" and from_email:
        contact = query_one("SELECT id FROM mail_contacts WHERE college_id = $1 AND dedupe_key = $2", [cid, mailer.dedupe_key(from_email)])
        if contact:
            _suppress(contact["id"], "opted_out", "Opted out by reply")
            _audit("MAIL_OPT_OUT", actor, cid, "mail_contact", contact["id"], {"via": "reply"})
    _audit("MAIL_REPLY_RECEIVED", actor, cid, "mail_reply", reply["id"],
           {"classification": classification, "match": match["method"], "campaignId": msg["campaign_id"] if msg else None})
    return {"duplicate": False, "replyId": reply["id"], "classification": classification, "match": match["method"], "confidence": match["confidence"],
            "campaignId": msg["campaign_id"] if msg else None}


@router.post("/tnp/invitations/replies", status_code=201)
@transactional
def record_reply(body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    """For replies that arrive in an inbox the webhook does not watch: the officer pastes them in."""
    return ingest_reply(resolve_college_id(current_user), body, current_user)


@router.get("/tnp/invitations/replies")
def list_replies(campaignId: Optional[int] = None, unmatched: bool = False, current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    rows = query_all("SELECT * FROM mail_replies WHERE college_id = $1 ORDER BY id DESC LIMIT 300", [cid])
    if campaignId is not None:
        rows = [r for r in rows if r["campaign_id"] == campaignId]
    if unmatched:
        rows = [r for r in rows if r["match_method"] in ("none", "sender_only")]
    return {"replies": rows}


@router.put("/tnp/invitations/replies/{reply_id}")
def review_reply(reply_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    _row("mail_replies", cid, reply_id, "Reply")
    cls = body.get("classification")
    if cls is not None and cls not in CLASSES:
        raise HTTPException(status_code=400, detail="Unknown classification.")
    if cls:
        query("UPDATE mail_replies SET classification = $1, reviewed = TRUE WHERE id = $2", [cls, reply_id])
    else:
        query("UPDATE mail_replies SET reviewed = TRUE WHERE id = $1", [reply_id])
    return {"message": "Reply updated."}


@router.post("/inbound/mail-events", status_code=202)
async def inbound_mail_events(request: Request):
    """Signed provider webhook: delivered / bounced / complaint events and inbound replies. See INBOUND_MAIL_SECRET."""
    raw = await request.body()
    ok, status = mailer.verify_inbound_signature(raw, request.headers.get("x-signature", ""))
    if not ok:
        raise HTTPException(status_code=status, detail="Inbound mail is not configured." if status == 503 else "Bad signature.")
    try:
        payload = json.loads(raw)
    except ValueError:
        raise HTTPException(status_code=400, detail="Body must be JSON.")
    events = payload if isinstance(payload, list) else [payload]
    if len(events) > 100:
        raise HTTPException(status_code=413, detail="At most 100 events per call.")

    def work():
        done = []
        for ev in events:
            college = query_one("SELECT id FROM colleges WHERE LOWER(code) = LOWER($1)", [str(ev.get("collegeCode") or "")])
            if not college:
                done.append({"error": "unknown collegeCode"})
                continue
            cid, actor, kind = college["id"], {"id": None, "name": "Mail provider", "role": "system"}, str(ev.get("type") or "")
            msg = query_one("SELECT * FROM mail_messages WHERE college_id = $1 AND message_id = $2", [cid, str(ev.get("messageId") or "")]) if ev.get("messageId") else None
            if kind == "reply":
                done.append(ingest_reply(cid, ev, actor))
            elif kind == "delivered" and msg:
                query("UPDATE mail_messages SET status = 'delivered', delivered_at = $1, updated_at = $1 WHERE id = $2 AND status = 'sent'", [_iso(), msg["id"]])
                done.append({"ok": True})
            elif kind == "bounced" and msg:
                hard = str(ev.get("bounceType") or "hard").lower() != "soft"
                query("UPDATE mail_messages SET status = 'bounced', error = $1, bounced_at = $2, updated_at = $2 WHERE id = $3", [f"{'hard' if hard else 'soft'} bounce", _iso(), msg["id"]])
                if hard:
                    _suppress(msg["contact_id"], "bounced", "Hard bounce reported by the provider")
                done.append({"ok": True})
            elif kind == "complaint" and msg:
                _suppress(msg["contact_id"], "complained", "Recipient marked the message as spam")
                _audit("MAIL_COMPLAINT", actor, cid, "mail_contact", msg["contact_id"], {"campaignId": msg["campaign_id"]})
                done.append({"ok": True})
            else:
                done.append({"error": f"unhandled event '{kind}' or unknown messageId"})
        return {"results": done}
    return await run_in_threadpool(work)


# ------------------------------------------------------------------------------------------------ public opt-out
def _page(title: str, inner: str) -> HTMLResponse:
    return HTMLResponse(f"<!doctype html><meta charset=utf-8><meta name=robots content=noindex><title>{html_lib.escape(title)}</title>"
                        f"<body style='font-family:sans-serif;max-width:480px;margin:60px auto;padding:0 16px'>{inner}</body>")


@router.get("/inbound/unsubscribe/{token}")
def unsubscribe_page(token: str):
    """Shows a confirmation only. Opting out needs the POST below, so mail scanners that pre-fetch links cannot unsubscribe anyone."""
    if not re.fullmatch(r"[0-9a-f]{32}", token) or not query_one("SELECT id FROM mail_messages WHERE reply_token = $1", [token]):
        return _page("Link not valid", "<h3>This link is not valid.</h3>")
    return _page("Stop invitations", f"<h3>Stop receiving placement invitations?</h3><form method=post action='/api/inbound/unsubscribe/{token}'>"
                                     "<button style='padding:8px 16px'>Yes, stop emailing me</button></form>")


@router.post("/inbound/unsubscribe/{token}")
@transactional
def unsubscribe_confirm(token: str):
    msg = query_one("SELECT * FROM mail_messages WHERE reply_token = $1", [token]) if re.fullmatch(r"[0-9a-f]{32}", token) else None
    if not msg:
        return _page("Link not valid", "<h3>This link is not valid.</h3>")
    _suppress(msg["contact_id"], "opted_out", "Opted out via unsubscribe link")
    _audit("MAIL_OPT_OUT", {"id": None, "name": "Recipient", "role": "system"}, msg["college_id"], "mail_contact", msg["contact_id"], {"via": "link"})
    return _page("Done", "<h3>You will not receive further invitations.</h3>")
