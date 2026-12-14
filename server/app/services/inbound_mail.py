"""Direct IMAP company email poller that extracts drive slot proposals."""
import email
import imaplib
import os
import re
from email.header import decode_header
from typing import List


def _decode_str(val: str) -> str:
    if not val:
        return ""
    parts = decode_header(val)
    out = []
    for chunk, enc in parts:
        if isinstance(chunk, bytes):
            out.append(chunk.decode(enc or "utf-8", errors="ignore"))
        else:
            out.append(str(chunk))
    return "".join(out)


def poll_company_imap_inbox(limit: int = 10) -> dict:
    """Connect to configured IMAP inbox and parse recent company drive slot emails."""
    host = (os.getenv("IMAP_HOST") or "").strip()
    user = (os.getenv("IMAP_USER") or "").strip()
    password = (os.getenv("IMAP_PASSWORD") or "").strip()
    port = int(os.getenv("IMAP_PORT") or 993)

    if not host or not user or not password:
        return {
            "configured": False,
            "proposals": [],
            "message": "IMAP inbox not configured (set IMAP_HOST, IMAP_USER, IMAP_PASSWORD to enable direct mailbox polling).",
        }

    proposals: List[dict] = []
    try:
        mail = imaplib.IMAP4_SSL(host, port)
        mail.login(user, password)
        mail.select("INBOX")
        _, msg_nums = mail.search(None, "ALL")
        ids = (msg_nums[0] or b"").split()[-limit:]
        for num in reversed(ids):
            _, data = mail.fetch(num, "(RFC822)")
            if not data or not data[0]:
                continue
            msg = email.message_from_bytes(data[0][1])
            subj = _decode_str(msg.get("Subject", ""))
            sender = _decode_str(msg.get("From", ""))
            body = ""
            if msg.is_multipart():
                for part in msg.walk():
                    if part.get_content_type() == "text/plain":
                        payload = part.get_payload(decode=True)
                        if payload:
                            body = payload.decode("utf-8", errors="ignore")
                            break
            else:
                payload = msg.get_payload(decode=True)
                if payload:
                    body = payload.decode("utf-8", errors="ignore")

            combined = f"{subj}\n{body}"
            if any(k in combined.lower() for k in ("drive", "campus", "hiring", "slot", "interview", "placement")):
                date_m = re.search(r"\b(20\d{2}-\d{2}-\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20\d{2})\b", combined, re.I)
                proposals.append({
                    "subject": subj[:140],
                    "from": sender[:120],
                    "proposedDate": date_m.group(1) if date_m else "TBD",
                    "snippet": re.sub(r"\s+", " ", body).strip()[:240],
                })
        mail.logout()
        return {"configured": True, "proposals": proposals, "message": f"Polled {len(ids)} message(s); found {len(proposals)} drive proposal(s)."}
    except Exception as err:
        return {"configured": True, "proposals": [], "error": str(err), "message": f"IMAP poll failed: {err}"}
