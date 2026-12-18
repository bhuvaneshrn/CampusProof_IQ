"""Lightweight resume identity-consistency check.

Pulls a candidate name out of resume text and compares it with the registered student name. The result is an
advisory signal for the student and the T&P cell, never a verdict: a mismatch is a "please review" flag, not proof
of fraud, and nothing here blocks an upload or rejects a student.

Statuses: match | partial | mismatch | not_found | unreadable
"""
import re
import unicodedata
from datetime import datetime, timezone
from difflib import SequenceMatcher
from typing import Any, Dict, List, Optional

_HEADING_WORDS = {
    "resume", "curriculum", "vitae", "cv", "profile", "summary", "objective", "contact", "education", "skills",
    "experience", "projects", "career", "personal", "details", "declaration", "page", "objective:", "name",
    "engineer", "developer", "student", "intern", "software", "bachelor", "technology", "university", "college",
    "institute", "email", "phone", "mobile", "address", "github", "linkedin", "portfolio",
}
_TITLES = {"mr", "mrs", "ms", "miss", "dr", "prof", "shri", "smt", "sri"}
_LABEL_RE = re.compile(r"^\s*(?:full\s+)?name\s*[:\-–]\s*(.+)$", re.IGNORECASE)
_NAME_LINE_RE = re.compile(r"^[A-Za-z][A-Za-z.'\-]*(?:\s+[A-Za-z][A-Za-z.'\-]*){0,4}$")


def _fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "")
    return "".join(c for c in s if not unicodedata.combining(c))


def _tokens(name: str) -> List[str]:
    """Lower-case alphabetic tokens; titles dropped; 'K.R.' style initials split into single letters."""
    s = _fold(name).lower().replace(".", " ").replace("-", " ").replace("'", "")
    out = [t for t in re.findall(r"[a-z]+", s) if t not in _TITLES]
    return out


def extract_candidate_name(text: str) -> Optional[str]:
    """Best-effort name from the top of a resume: an explicit 'Name:' label, else the first plausible name-like line."""
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()][:25]
    for ln in lines:
        m = _LABEL_RE.match(ln)
        if m:
            cand = re.split(r"\s{2,}|\||,|\t", m.group(1).strip())[0].strip()
            if cand and _NAME_LINE_RE.match(cand):
                return cand
    for ln in lines[:12]:
        if "@" in ln or "http" in ln.lower() or re.search(r"\d", ln):
            continue
        cand = ln.strip(" *#_:|")
        if not _NAME_LINE_RE.match(cand):
            continue
        words = cand.split()
        if any(w.lower().strip(".:") in _HEADING_WORDS for w in words):
            continue
        if len(words) == 1 and len(words[0]) < 3:
            continue
        return cand.title() if cand.isupper() or cand.islower() else cand
    return None


def _token_match(a: str, b: str) -> float:
    """1.0 exact, 0.9 initial vs full token, else fuzzy ratio (0 if clearly different)."""
    if a == b:
        return 1.0
    if len(a) == 1 or len(b) == 1:
        return 0.9 if a[0] == b[0] else 0.0
    r = SequenceMatcher(None, a, b).ratio()
    return r if r >= 0.8 else 0.0


def compare_names(registered: str, extracted: str) -> Dict[str, Any]:
    """Order-insensitive, initial- and typo-tolerant comparison. Returns {score 0..1, status}."""
    reg, ext = _tokens(registered), _tokens(extracted)
    if not reg or not ext:
        return {"score": 0.0, "status": "not_found"}
    # Glued initials ("RN Bhuvanesh", "BHUVANESH RN") become single letters so they can match "R. N." style tokens.
    def split_initials(ts: List[str]) -> List[str]:
        longest = max(ts, key=len)
        return [c for t in ts for c in (t if (t != longest and 2 <= len(t) <= 3) else [t])]

    best = 0.0
    for r_tokens, e_tokens in ((reg, ext), (split_initials(reg), split_initials(ext)), (reg, split_initials(ext)), (split_initials(reg), ext)):
        short, long_ = (r_tokens, e_tokens) if len(r_tokens) <= len(e_tokens) else (e_tokens, r_tokens)
        remaining = list(long_)
        total = 0.0
        for t in short:
            sc, idx = max(((_token_match(t, o), i) for i, o in enumerate(remaining)), default=(0.0, -1))
            if sc > 0:
                total += sc
                remaining.pop(idx)
        score = total / len(short)
        if sum(1 for t in remaining if len(t) > 1) > 1:   # several unmatched full words: likely someone else's name
            score *= 0.85
        if len(short) == 1 and len([t for t in long_ if len(t) > 1]) > 1:   # one-word name vs full name: similar, not equal
            score = min(score, 0.8)
        best = max(best, score)
    status = "match" if best >= 0.85 else "partial" if best >= 0.55 else "mismatch"
    return {"score": round(best, 2), "status": status}


_MESSAGES = {
    "match": "The name on your resume matches your registered name.",
    "partial": "The name on your resume looks similar to, but not exactly the same as, your registered name. "
               "This is usually fine (initials, name order or spelling) — please confirm it is your resume.",
    "mismatch": "The name on your resume does not match your registered name. Please check that you uploaded your own resume.",
    "not_found": "We could not find a clear name on your resume, so it could not be compared with your registered name.",
    "unreadable": "We could not read text from this file (it may be a scanned image), so the name could not be checked.",
}


def check_resume_name(registered_name: str, resume_text: str, *, readable: bool = True) -> Dict[str, Any]:
    """Run the check and return a JSON-serialisable record. `readable=False` means no text could be extracted."""
    base: Dict[str, Any] = {"registeredName": registered_name, "extractedName": None, "score": 0.0,
                            "checkedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
                            "resolution": None, "resolutionNote": None, "resolvedAt": None}
    text = (resume_text or "").strip()
    if not readable or len(text) < 20:
        return {**base, "status": "unreadable", "message": _MESSAGES["unreadable"], "needsReview": True}
    extracted = extract_candidate_name(text)
    if not extracted:
        # Fall back to looking for the registered name tokens anywhere near the top of the document.
        head = _fold(text[:800]).lower()
        reg = _tokens(registered_name)
        if reg and sum(1 for t in reg if len(t) > 1 and t in head) >= max(1, len([t for t in reg if len(t) > 1])):
            return {**base, "status": "match", "score": 0.8, "message": _MESSAGES["match"], "needsReview": False}
        return {**base, "status": "not_found", "message": _MESSAGES["not_found"], "needsReview": True}
    cmp_ = compare_names(registered_name, extracted)
    status = cmp_["status"]
    if status == "mismatch":
        # The extractor can pick a wrong heading line; accept if the registered name appears near the top anyway.
        head = _fold(text[:800]).lower()
        reg = [t for t in _tokens(registered_name) if len(t) > 1]
        if reg and all(t in head for t in reg):
            status = "partial"
    return {**base, "extractedName": extracted, "score": cmp_["score"], "status": status,
            "message": _MESSAGES[status], "needsReview": status != "match"}


def public_check(check: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Shape sent to clients; a resolved (student-confirmed) check no longer needs the student's attention."""
    if not check:
        return None
    out = dict(check)
    out["needsAttention"] = bool(check.get("needsReview")) and not check.get("resolution")
    return out
