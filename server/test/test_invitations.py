"""ED-15: bulk company invitations - templates, dedupe, consent-safe recipients, delivery failures, reply correlation."""
import hashlib
import hmac
import json

import pytest

from test_admin_ops import app_env, headers, VPP_TNP, SPIT_ADMIN, STUDENT  # noqa: F401
from app.services import mailer  # noqa: E402
from app.services.mail_replies import classify_reply, parse_bounce  # noqa: E402

T = "/api/tnp/invitations"


# ----------------------------------------------------------------------------------------------- pure helpers
def test_template_validation_and_header_injection_safety():
    assert mailer.validate_template("Hi {{company_name}}", "Dear {{contact_name}}") is None
    assert "Unknown variable" in mailer.validate_template("Hi {{secret}}", "x")
    assert mailer.validate_template("", "x")
    out = mailer.render("Hello {{contact_name}}", {"contact_name": "Bob\r\nBcc: evil@x.com"}, header=True)
    assert "\n" not in out and "\r" not in out
    assert mailer.render("{{company_name}}", {}) == ""


def test_dedupe_key_collapses_plus_tags_dots_for_gmail_and_case():
    k = mailer.dedupe_key
    assert k("HR+drive@Acme.com") == k("hr@acme.com") == "hr@acme.com"
    assert k("a.b.c@gmail.com") == k("abc+x@googlemail.com") == "abc@gmail.com"
    assert k("a.b@acme.com") != k("ab@acme.com")           # dots only collapse for Gmail
    assert mailer.normalise_email("not an email") is None and mailer.normalise_email(" X@Y.COM ") == "x@y.com"


def test_reply_and_bounce_classification():
    assert classify_reply("Re: Drive", "Yes, we are interested. Please schedule.") == "interested"
    assert classify_reply("Re: Drive", "Not interested this year.") == "declined"
    assert classify_reply("Re: Drive", "STOP") == "unsubscribe"
    assert classify_reply("Automatic reply: Drive", "I am out of office") == "auto_reply"
    assert classify_reply("Re: Drive", "Thanks", {"Auto-Submitted": "auto-replied"}) == "auto_reply"
    assert classify_reply("Re: Drive", "Sure\n> please unsubscribe me") == "interested"       # quoted text is not the reply
    assert parse_bounce("MAILER-DAEMON@x.com", "Undeliverable", "Final-Recipient: rfc822; a@b.com\nStatus: 5.1.1") == {"recipient": "a@b.com", "kind": "hard"}
    assert parse_bounce("MAILER-DAEMON@x.com", "Undeliverable", "Final-Recipient: rfc822; a@b.com\nStatus: 4.2.2")["kind"] == "soft"
    assert parse_bounce("hr@acme.com", "Re: hello", "thanks") is None


# ----------------------------------------------------------------------------------------------- workflow
class Recorder(mailer.SandboxTransport):
    def __init__(self):
        self.sent = []

    def send(self, to, subject, body, headers):
        res = super().send(to, subject, body, headers)
        self.sent.append((to, subject, body, headers, res.ok))
        return res


@pytest.fixture
def transport(app_env, monkeypatch):
    import sys
    rec = Recorder()                                                    # patch the module instance the running app imported (app_env reloads `app`)
    monkeypatch.setattr(sys.modules["app.services.mailer"], "get_transport", lambda: rec)
    return rec


def _import(app_env, h, rows):
    r = app_env.post(f"{T}/contacts", headers=h, json={"contacts": rows})
    assert r.status_code == 201, r.text
    return r.json()


def _c(company, email, basis="existing_relationship", name="Asha"):
    return {"companyName": company, "contactName": name, "email": email, "basis": basis}


def _campaign(app_env, h, ids, name="Autumn drives", subject="Invitation: {{company_name}} campus drive", body="Dear {{contact_name}}, join {{college_name}}. - {{officer_name}}"):
    r = app_env.post(f"{T}/campaigns", headers=h, json={"name": name, "subject": subject, "body": body, "contactIds": ids})
    assert r.status_code == 201, r.text
    return r.json()


def test_import_validates_dedupes_and_requires_a_lawful_basis(app_env):
    h = headers(VPP_TNP)
    res = _import(app_env, h, [_c("Acme", "hr@acme.com"), _c("Acme", "HR+jobs@Acme.com"), _c("Gm", "a.b@gmail.com"), _c("Gm", "ab+x@gmail.com"),
                               _c("Bad", "nope"), _c("NoBasis", "x@nobasis.com", basis=""), _c("", "x@y.com")])
    assert res["summary"] == {"created": 2, "duplicate": 2, "suppressed": 0, "invalid": 3}
    assert app_env.get(f"{T}/contacts", headers=h).json()["counts"] == {"active": 2}
    assert app_env.post(f"{T}/contacts", headers=headers(STUDENT), json={"contacts": []}).status_code == 403


def test_preview_sends_nothing_and_personalises_and_adds_opt_out_footer(app_env, transport):
    h = headers(VPP_TNP)
    ids = [r["contactId"] for r in _import(app_env, h, [_c("Acme", "hr@acme.com", name="Priya")])["results"]]
    out = _campaign(app_env, h, ids)
    msg = out["campaign"]["messages"][0]
    assert out["campaign"]["status"] == "draft" and msg["status"] == "queued" and transport.sent == []
    assert out["campaign"]["sandbox"] in (True, 1)
    detail = app_env.get(f"{T}/campaigns/{out['campaign']['id']}", headers=h).json()
    assert detail["stats"]["recipients"] == 1
    sent = app_env.post(f"{T}/campaigns/{out['campaign']['id']}/send", headers=h)
    assert sent.status_code == 200 and "SANDBOX" in sent.json()["message"]
    to, subject, body, hdr, ok = transport.sent[0]
    assert subject == "Invitation: Acme campus drive" and "Dear Priya" in body and "reply with the word STOP" in body
    assert hdr["Message-ID"].startswith("<") and len(hdr["X-Campaign-Token"]) == 32
    assert app_env.post(f"{T}/campaigns/{out['campaign']['id']}/send", headers=h).status_code == 409          # not twice


def test_suppression_frequency_cap_and_opt_out_between_preview_and_send(app_env, transport):
    h = headers(VPP_TNP)
    ids = [r["contactId"] for r in _import(app_env, h, [_c("A", "a@a.com"), _c("B", "b@b.com"), _c("C", "c@c.com")])["results"]]
    a, b, c = ids
    assert app_env.post(f"{T}/contacts/{b}/suppress", headers=h, json={"reason": "asked by phone"}).status_code == 200
    first = _campaign(app_env, h, ids)
    assert {s["reason"] for s in first["skipped"]} == {"suppressed_opted_out"}
    cid = first["campaign"]["id"]
    app_env.post(f"{T}/contacts/{c}/suppress", headers=h, json={})                    # opts out AFTER the preview was made
    out = app_env.post(f"{T}/campaigns/{cid}/send", headers=h).json()
    assert out["tally"] == {"sent": 1, "failed": 0, "skipped": 0}                    # c was already skipped by suppression, only a is sent
    assert [t[0] for t in transport.sent] == ["a@a.com"]
    second = _campaign(app_env, h, [a], name="Again")
    assert second["skipped"] == [{"email": "a@a.com", "reason": "recently_contacted"}]
    re_import = _import(app_env, h, [_c("B", "b+again@b.com")])["results"][0]
    assert re_import["outcome"] == "suppressed"                                      # an opted-out mailbox cannot be re-added by changing the +tag


def test_delivery_failures_permanent_bounces_suppress_and_transient_ones_retry(app_env, transport):
    h = headers(VPP_TNP)
    ids = [r["contactId"] for r in _import(app_env, h, [_c("Good", "ok@good.com"), _c("Dead", "who@dead.invalid"), _c("Flaky", "tempfail@flaky.com")])["results"]]
    camp = _campaign(app_env, h, ids)["campaign"]
    out = app_env.post(f"{T}/campaigns/{camp['id']}/send", headers=h).json()
    assert out["tally"] == {"sent": 1, "failed": 2, "skipped": 0}
    msgs = {m["email"]: m for m in out["campaign"]["messages"]}
    assert msgs["who@dead.invalid"]["status"] == "failed" and "550" in msgs["who@dead.invalid"]["error"] and msgs["who@dead.invalid"]["attempts"] == 1
    assert msgs["tempfail@flaky.com"]["attempts"] == 3                                # retried inside the send
    contacts = {c["email"]: c for c in app_env.get(f"{T}/contacts", headers=h).json()["contacts"]}
    assert contacts["who@dead.invalid"]["status"] == "bounced" and contacts["tempfail@flaky.com"]["status"] == "active"
    retry = app_env.post(f"{T}/campaigns/{camp['id']}/retry-failed", headers=h).json()
    assert retry["tally"]["sent"] == 0 and retry["tally"]["failed"] == 1               # only the transient one is retried
    sends_to_dead = [t for t in transport.sent if t[0] == "who@dead.invalid"]
    assert len(sends_to_dead) == 1                                                       # never retried
    stats = app_env.get(f"{T}/campaigns/{camp['id']}", headers=h).json()["stats"]
    assert stats["sent"] == 1 and stats["failed"] == 2


def _sent_message(app_env, h, email="hr@acme.com"):
    ids = [r["contactId"] for r in _import(app_env, h, [_c("Acme", email)])["results"]]
    camp = _campaign(app_env, h, ids)["campaign"]
    app_env.post(f"{T}/campaigns/{camp['id']}/send", headers=h)
    from app.db import query_one
    return camp["id"], query_one("SELECT * FROM mail_messages WHERE campaign_id = $1", [camp["id"]])


def test_replies_are_correlated_by_header_token_and_sender_and_classified(app_env, transport):
    h = headers(VPP_TNP)
    cid, msg = _sent_message(app_env, h)
    r1 = app_env.post(f"{T}/replies", headers=h, json={"from": "Asha <hr@acme.com>", "subject": "Re: whatever", "text": "Yes, we are interested.",
                                                       "inReplyTo": msg["message_id"], "receivedAt": "2026-12-01T10:00:00Z"}).json()
    assert r1["match"] == "in_reply_to" and r1["classification"] == "interested" and r1["campaignId"] == cid and r1["confidence"] >= 0.95
    r2 = app_env.post(f"{T}/replies", headers=h, json={"from": "someone@other.org", "to": f"invites+{msg['reply_token']}@mail.college.edu", "subject": "fwd",
                                                       "text": "Could you share the eligibility criteria?", "receivedAt": "2026-12-01T11:00:00Z"}).json()
    assert r2["match"] == "reply_token" and r2["classification"] == "info_request"
    r3 = app_env.post(f"{T}/replies", headers=h, json={"from": "hr@acme.com", "subject": f"Re: {msg['subject']}", "text": "Confirmed for the 20th.",
                                                       "receivedAt": "2026-12-01T12:00:00Z"}).json()
    assert r3["match"] == "sender_and_subject" and 0.6 < r3["confidence"] < 0.9
    r4 = app_env.post(f"{T}/replies", headers=h, json={"from": "hr@acme.com", "subject": "Unrelated", "text": "Hello there", "receivedAt": "2026-12-01T13:00:00Z"}).json()
    assert r4["match"] == "sender_only" and r4["confidence"] < 0.5
    r5 = app_env.post(f"{T}/replies", headers=h, json={"from": "stranger@nowhere.org", "subject": "Hi", "text": "Hi", "receivedAt": "2026-12-01T14:00:00Z"}).json()
    assert r5["match"] == "none" and r5["campaignId"] is None
    auto = app_env.post(f"{T}/replies", headers=h, json={"from": "hr@acme.com", "subject": "Automatic reply: x", "text": "away", "inReplyTo": msg["message_id"],
                                                         "receivedAt": "2026-12-01T15:00:00Z"}).json()
    assert auto["classification"] == "auto_reply"
    dup = app_env.post(f"{T}/replies", headers=h, json={"from": "Asha <hr@acme.com>", "subject": "Re: whatever", "text": "Yes, we are interested.",
                                                        "inReplyTo": msg["message_id"], "receivedAt": "2026-12-01T10:00:00Z"}).json()
    assert dup["duplicate"] is True
    stats = app_env.get(f"{T}/campaigns/{cid}", headers=h).json()["stats"]
    assert stats["autoReplies"] == 1 and stats["repliedMessages"] == 1 and stats["replyRatePct"] == 100.0 and stats["byClassification"]["interested"] >= 1
    assert len(app_env.get(f"{T}/replies?unmatched=true", headers=h).json()["replies"]) == 2
    assert app_env.get(f"{T}/replies", headers=headers(SPIT_ADMIN)).json()["replies"] == []        # other college sees nothing


def test_unsubscribe_reply_and_bounce_notice_update_the_contact(app_env, transport):
    h = headers(VPP_TNP)
    cid, msg = _sent_message(app_env, h)
    app_env.post(f"{T}/replies", headers=h, json={"from": "hr@acme.com", "subject": "Re: x", "text": "STOP", "inReplyTo": msg["message_id"], "receivedAt": "2026-12-02T10:00:00Z"})
    assert app_env.get(f"{T}/contacts?status=opted_out", headers=h).json()["contacts"][0]["email"] == "hr@acme.com"
    cid2, msg2 = _sent_message(app_env, h, email="bounce@corp.com")
    app_env.post(f"{T}/replies", headers=h, json={"from": "MAILER-DAEMON@corp-mx.net", "subject": "Undeliverable: x", "text": "Final-Recipient: rfc822; bounce@corp.com\nStatus: 5.1.1",
                                                  "receivedAt": "2026-12-02T11:00:00Z"})
    from app.db import query_one
    assert query_one("SELECT status FROM mail_messages WHERE id = $1", [msg2["id"]])["status"] == "bounced"
    assert query_one("SELECT status FROM mail_contacts WHERE email = 'bounce@corp.com'")["status"] == "bounced"


def test_signed_events_webhook_delivered_bounce_complaint_and_reply(app_env, transport, monkeypatch):
    from app.db import query_one
    h = headers(VPP_TNP)
    cid, msg = _sent_message(app_env, h)
    code = query_one("SELECT c.code FROM colleges c JOIN users u ON u.college_id = c.id WHERE u.email = $1", [VPP_TNP])["code"]
    body = json.dumps([{"collegeCode": code, "type": "delivered", "messageId": msg["message_id"]},
                       {"collegeCode": code, "type": "reply", "from": "hr@acme.com", "subject": "Re: x", "text": "Happy to join", "inReplyTo": msg["message_id"], "receivedAt": "2026-12-03T10:00:00Z"}]).encode()
    monkeypatch.delenv("INBOUND_MAIL_SECRET", raising=False)
    assert app_env.post("/api/inbound/mail-events", content=body).status_code == 503
    secret = "k" * 32
    monkeypatch.setenv("INBOUND_MAIL_SECRET", secret)
    assert app_env.post("/api/inbound/mail-events", content=body, headers={"X-Signature": "sha256=" + "0" * 64}).status_code == 401
    sig = {"X-Signature": "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()}
    ok = app_env.post("/api/inbound/mail-events", content=body, headers=sig)
    assert ok.status_code == 202, ok.text
    assert query_one("SELECT status FROM mail_messages WHERE id = $1", [msg["id"]])["status"] == "delivered"
    assert ok.json()["results"][1]["classification"] == "interested"
    comp = json.dumps({"collegeCode": code, "type": "complaint", "messageId": msg["message_id"]}).encode()
    csig = {"X-Signature": "sha256=" + hmac.new(secret.encode(), comp, hashlib.sha256).hexdigest()}
    assert app_env.post("/api/inbound/mail-events", content=comp, headers=csig).status_code == 202
    assert query_one("SELECT status FROM mail_contacts WHERE email = 'hr@acme.com'")["status"] == "complained"


def test_unsubscribe_link_needs_a_post_and_audit_never_holds_addresses(app_env, transport):
    from app.db import query_all, query_one
    h = headers(VPP_TNP)
    cid, msg = _sent_message(app_env, h, email="secret.person@private-co.com")
    page = app_env.get(f"/api/inbound/unsubscribe/{msg['reply_token']}")
    assert page.status_code == 200 and "<form" in page.text
    assert query_one("SELECT status FROM mail_contacts WHERE email = 'secret.person@private-co.com'")["status"] == "active"     # a link scanner changes nothing
    assert app_env.post(f"/api/inbound/unsubscribe/{msg['reply_token']}").status_code == 200
    assert query_one("SELECT status FROM mail_contacts WHERE email = 'secret.person@private-co.com'")["status"] == "opted_out"
    assert "not valid" in app_env.get("/api/inbound/unsubscribe/" + "0" * 32).text
    trail = " ".join(r["details_json"] for r in query_all("SELECT details_json FROM audit_logs WHERE action LIKE 'MAIL_%'"))
    assert "secret.person" not in trail and "private-co.com" not in trail
    actions = {r["action"] for r in query_all("SELECT action FROM audit_logs WHERE action LIKE 'MAIL_%'")}
    assert {"MAIL_CONTACTS_IMPORTED", "MAIL_CAMPAIGN_CREATED", "MAIL_CAMPAIGN_SENT", "MAIL_OPT_OUT"} <= actions


def test_tenant_isolation_for_campaigns_and_contacts(app_env, transport):
    h = headers(VPP_TNP)
    cid, msg = _sent_message(app_env, h)
    other = headers(SPIT_ADMIN)
    assert app_env.get(f"{T}/campaigns/{cid}", headers=other).status_code == 404
    assert app_env.post(f"{T}/campaigns/{cid}/send", headers=other).status_code == 404
    assert app_env.get(f"{T}/contacts", headers=other).json()["contacts"] == []
    assert app_env.post(f"{T}/campaigns", headers=other, json={"name": "x", "subject": "s", "body": "b", "contactIds": [1]}).status_code == 400
