"""Classifies inbound mail for invitation tracking (ED-15): auto-replies, bounces (DSN) and human replies.

Classification is advisory: it labels a reply for the officer and honours opt-outs; it never schedules or approves anything.
"""
import re
from typing import Dict, Optional, Tuple

AUTO_SUBJECT = re.compile(r"^(?:re:\s*)?(?:automatic reply|auto(?:matic)?[- ]?reply|autoreply|out of (?:the )?office|vacation|away from (?:my )?(?:desk|office))", re.I)
BOUNCE_SUBJECT = re.compile(r"undeliverable|delivery status notification|returned mail|mail delivery (?:failed|subsystem)|delivery failure|failure notice", re.I)
UNSUB = re.compile(r"^\W*(?:stop|unsubscribe|remove me|opt[- ]?out)\b|\bunsubscribe me\b|\bremove (?:me|us) from\b|\b(?:do not|don'?t) (?:contact|email|mail) (?:me|us)\b|\bstop (?:emailing|mailing|sending)\b", re.I | re.M)
DECLINED = re.compile(r"not interested|unable to (?:participate|attend|come|visit)|cannot (?:participate|attend|visit)|can'?t (?:make it|participate|attend)|regret|decline|not hiring|no (?:current )?openings|not at this time|pass on this|won'?t be (?:able|participating)", re.I)
INTERESTED = re.compile(r"\binterested\b|happy to|glad to|we would (?:like|love) to|keen|confirm(?:ed|ing)?\b|looking forward|available on|please (?:schedule|book|proceed)|\bsure\b|\byes\b", re.I)
INFO = re.compile(r"could you (?:please )?(?:share|send|tell|clarify)|please (?:share|send|clarify)|what (?:is|are)|when (?:is|are|can)|how (?:many|do)|more details|\?", re.I)


def strip_quoted(body: str) -> str:
    """The sender's own words: drops '>' quoted lines and everything after an 'On ... wrote:' / 'Original Message' marker."""
    lines = []
    for ln in (body or "").splitlines():
        if re.match(r"^\s*on .{5,120} wrote:\s*$", ln, re.I) or re.match(r"^-{2,}\s*(?:original message|forwarded)", ln, re.I):
            break
        if ln.lstrip().startswith(">"):
            continue
        lines.append(ln)
    return "\n".join(lines).strip()


def classify_reply(subject: str, body: str, headers: Optional[Dict[str, str]] = None) -> str:
    h = {str(k).lower(): str(v).lower() for k, v in (headers or {}).items()}
    if h.get("auto-submitted", "no") != "no" or h.get("precedence") in ("bulk", "auto_reply", "junk") or h.get("x-autoreply") or AUTO_SUBJECT.search(subject or ""):
        return "auto_reply"
    text = strip_quoted(body)
    if UNSUB.search(text[:600]):
        return "unsubscribe"
    if DECLINED.search(text):
        return "declined"
    if INTERESTED.search(text):
        return "interested"
    if INFO.search(text):
        return "info_request"
    return "unknown"


def parse_bounce(from_email: str, subject: str, body: str) -> Optional[Dict[str, Optional[str]]]:
    """Recognises a delivery-failure notice. Returns {recipient, kind: hard|soft} or None for ordinary mail."""
    local = (from_email or "").split("@")[0].lower()
    if local not in ("mailer-daemon", "postmaster", "mail-daemon") and not BOUNCE_SUBJECT.search(subject or ""):
        return None
    rcpt = re.search(r"(?:final|original)-recipient:\s*rfc822;\s*<?([\w.+\-]+@[\w.\-]+)", body or "", re.I) or \
        re.search(r"(?:to|for|recipient)[^<\n]{0,40}<([\w.+\-]+@[\w.\-]+)>", body or "", re.I) or \
        re.search(r"([\w.+\-]+@[\w.\-]+\.\w+)", body or "")
    status = re.search(r"\b([245])\.\d{1,3}\.\d{1,3}\b", body or "")
    kind = "soft" if status and status.group(1) == "4" else "hard"
    return {"recipient": rcpt.group(1).lower() if rcpt else None, "kind": kind}
