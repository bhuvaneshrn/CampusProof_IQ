"""Outbound company invitations (ED-15): template rendering, address normalisation and the sending transport.

Two transports share one interface:
  * SmtpTransport - real delivery, used only when SMTP_HOST is configured.
  * SandboxTransport - the default. NOTHING leaves the server. It simulates the two failures that matter: an address on a
    reserved ".invalid" domain is refused permanently (like an unknown mailbox) and a local part containing "tempfail" is a
    temporary failure, so the failure handling can be exercised without sending real mail.
A message is only ever "sent" (accepted by the provider). "Delivered", "bounced" and replies arrive later as signed events.
"""
import os
import re
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr
from typing import Any, Dict, List, Optional, Tuple

VARIABLES = ("company_name", "contact_name", "college_name", "officer_name")
_VAR_RE = re.compile(r"\{\{\s*([a-zA-Z_]+)\s*\}\}")
EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9\-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9\-]{0,61}[A-Za-z0-9])?)+$")
BASES = ("existing_relationship", "public_business_contact", "opt_in")
MAX_SUBJECT, MAX_BODY = 200, 8000


def validate_template(subject: str, body: str) -> Optional[str]:
    """Returns an error message, or None when the template is acceptable."""
    if not subject.strip() or not body.strip():
        return "Subject and body are required."
    if len(subject) > MAX_SUBJECT or len(body) > MAX_BODY:
        return f"Subject is limited to {MAX_SUBJECT} characters and body to {MAX_BODY}."
    unknown = sorted({m for m in _VAR_RE.findall(subject + body) if m not in VARIABLES})
    if unknown:
        return f"Unknown variable(s): {', '.join('{{' + u + '}}' for u in unknown)}. Allowed: {', '.join('{{' + v + '}}' for v in VARIABLES)}."
    return None


def _one_line(value: Any) -> str:
    return re.sub(r"[\r\n\t]+", " ", str(value or "")).strip()


def render(text: str, values: Dict[str, str], *, header: bool = False) -> str:
    """Fills {{variables}}. Values are flattened to one line so a contact name can never inject a header or extra paragraph."""
    def sub(m):
        return _one_line(values.get(m.group(1), ""))
    out = _VAR_RE.sub(sub, text)
    return _one_line(out) if header else out


def normalise_email(raw: str) -> Optional[str]:
    email = _one_line(raw).lower()
    return email if EMAIL_RE.match(email) else None


def dedupe_key(email: str) -> str:
    """One mailbox, one key: lower-case, '+tag' removed, and dots ignored for Gmail/Googlemail."""
    local, domain = email.lower().rsplit("@", 1)
    local = local.split("+", 1)[0]
    if domain in ("gmail.com", "googlemail.com"):
        local, domain = local.replace(".", ""), "gmail.com"
    return f"{local}@{domain}"


def footer(college_name: str, unsubscribe_url: Optional[str]) -> str:
    lines = ["", "--", f"Sent by the Training & Placement Cell, {college_name}.",
             "You are receiving this because your company has a placement relationship with, or is a public business contact of, the college.",
             "To stop receiving invitations, reply with the word STOP" + (f" or open {unsubscribe_url}" if unsubscribe_url else "") + "."]
    return "\n".join(lines)


class Result:
    def __init__(self, ok: bool, error: Optional[str] = None, transient: bool = False, permanent: bool = False):
        self.ok, self.error, self.transient, self.permanent = ok, error, transient, permanent


class SandboxTransport:
    sandbox = True
    name = "sandbox (nothing is actually sent)"

    def send(self, to: str, subject: str, body: str, headers: Dict[str, str]) -> Result:
        local, domain = to.rsplit("@", 1)
        if domain.endswith(".invalid"):
            return Result(False, "550 5.1.1 Mailbox does not exist (simulated)", permanent=True)
        if "tempfail" in local:
            return Result(False, "451 4.3.0 Temporary failure, try again later (simulated)", transient=True)
        return Result(True)


class SmtpTransport:
    sandbox = False

    def __init__(self):
        self.host = os.environ["SMTP_HOST"]
        self.port = int(os.getenv("SMTP_PORT") or 587)
        self.user, self.password = os.getenv("SMTP_USER"), os.getenv("SMTP_PASSWORD")
        self.sender = os.getenv("SMTP_FROM") or self.user or ""
        self.name = f"SMTP {self.host}"

    def send(self, to: str, subject: str, body: str, headers: Dict[str, str]) -> Result:
        msg = EmailMessage()
        msg["From"] = formataddr((headers.pop("X-Sender-Name", "Training & Placement Cell"), self.sender))
        msg["To"], msg["Subject"] = to, subject
        for k, v in headers.items():
            msg[k] = v
        msg.set_content(body)
        try:
            with smtplib.SMTP(self.host, self.port, timeout=20) as s:
                s.starttls(context=ssl.create_default_context())
                if self.user:
                    s.login(self.user, self.password or "")
                s.send_message(msg)
            return Result(True)
        except smtplib.SMTPRecipientsRefused as e:
            return Result(False, f"Recipient refused: {e.recipients.get(to, ('', b''))[0]}", permanent=True)
        except smtplib.SMTPResponseException as e:
            return Result(False, f"{e.smtp_code} {e.smtp_error!r}"[:300], permanent=500 <= e.smtp_code < 600, transient=400 <= e.smtp_code < 500)
        except (smtplib.SMTPException, OSError) as e:
            return Result(False, f"{type(e).__name__}: {e}"[:300], transient=True)


def get_transport():
    return SmtpTransport() if os.getenv("SMTP_HOST") else SandboxTransport()


def mail_domain() -> str:
    return os.getenv("MAIL_DOMAIN") or "campusproof.invalid"


def build_headers(message_id: str, reply_token: str, sender_name: str, unsubscribe_url: Optional[str]) -> Dict[str, str]:
    reply_domain = os.getenv("MAIL_REPLY_DOMAIN")
    h = {"Message-ID": message_id, "X-Sender-Name": sender_name, "X-Campaign-Token": reply_token}
    if reply_domain:
        h["Reply-To"] = f"invites+{reply_token}@{reply_domain}"
    if unsubscribe_url:
        h["List-Unsubscribe"] = f"<{unsubscribe_url}>"
    return h


def verify_inbound_signature(raw: bytes, header_value: str) -> Tuple[bool, int]:
    """(ok, http_status_if_not_ok). The webhook is disabled until INBOUND_MAIL_SECRET (16+ chars) is set."""
    import hashlib
    import hmac
    secret = os.getenv("INBOUND_MAIL_SECRET", "")
    if len(secret) < 16:
        return False, 503
    given = (header_value or "").removeprefix("sha256=")
    return (hmac.compare_digest(given, hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()), 401)
