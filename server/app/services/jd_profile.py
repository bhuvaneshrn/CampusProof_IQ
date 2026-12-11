"""Industry Skill-Gap Profiler: JD skill extraction, safe URL fetching, demand trends and cohort comparison (ED-06).

Everything here is deterministic and measured. Demand is the share of ingested job descriptions that name a skill; there
are no built-in or default demand figures. With too few postings in a window the trend is reported as "insufficient data"
rather than guessed.
"""
import hashlib
import html as html_lib
import ipaddress
import re
import socket
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urljoin, urlparse

import httpx

from ..db import query_all, safe_json_parse
from .credentials import skill_key
from .mail_parse import PREFERRED_CUES, SKILLS

MIN_POSTINGS = 5           # per window, before a trend is claimed
TREND_POINTS = 10          # change in demand share (percentage points) that counts as rising / falling
STALE_DAYS = 30
MAX_BODY = 20000
MIN_BODY = 80
MAX_FETCH_BYTES = 1_000_000
MAX_REDIRECTS = 3


class FetchError(Exception):
    pass


def normalise(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip().lower())


def content_hash(text: str) -> str:
    return hashlib.sha256(normalise(text).encode()).hexdigest()


def extract_skills(text: str) -> Dict[str, List[str]]:
    """Skills from the platform vocabulary named in the JD, split into required and preferred by the sentence they sit in."""
    must: List[str] = []
    pref: List[str] = []
    for sk in SKILLS:
        pat = r"(?<![\w+#])" + re.escape(sk) + r"(?![\w+#])"
        hits = list(re.finditer(pat, text, 0 if sk in ("Go", "Git") else re.I))
        if not hits:
            continue
        preferred_only = True
        for h in hits:
            start = max(text.rfind(".", 0, h.start()), text.rfind("\n", 0, h.start()), text.rfind(";", 0, h.start()))
            ends = [i for i in (text.find(".", h.end()), text.find("\n", h.end()), text.find(";", h.end())) if i != -1]
            sentence = text[start + 1:(min(ends) if ends else len(text))]
            if not PREFERRED_CUES.search(sentence):
                preferred_only = False
                break
        (pref if preferred_only else must).append(sk)
    return {"must": must, "preferred": pref}


def html_to_text(raw: str) -> str:
    raw = re.sub(r"(?is)<(script|style|noscript|svg|head)\b.*?</\1>", " ", raw)
    raw = re.sub(r"(?i)<br\s*/?>|</(p|div|li|h[1-6]|tr)>", "\n", raw)
    raw = re.sub(r"(?s)<[^>]+>", " ", raw)
    text = html_lib.unescape(raw)
    return re.sub(r"[ \t\r\f\v]+", " ", re.sub(r"\n\s*\n+", "\n", text)).strip()


def _check_host(host: str, port: int):
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        raise FetchError("The address could not be resolved.")
    if not infos:
        raise FetchError("The address could not be resolved.")
    for info in infos:
        if not ipaddress.ip_address(info[4][0]).is_global:
            raise FetchError("That address points to a private or internal network and cannot be fetched.")


def validate_url(url: str) -> Tuple[str, int]:
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise FetchError("Only http(s) URLs can be fetched.")
    if p.username or p.password:
        raise FetchError("URLs with embedded credentials are not allowed.")
    port = p.port or (443 if p.scheme == "https" else 80)
    if port not in (80, 443):
        raise FetchError("Only the standard web ports are allowed.")
    _check_host(p.hostname, port)
    return p.hostname, port


def fetch_text(url: str, client: Optional[httpx.Client] = None) -> Dict[str, Any]:
    """Fetch a public page as text. Every hop (including redirects) is re-validated; size and time are capped."""
    own = client is None
    client = client or httpx.Client(timeout=8.0, follow_redirects=False, headers={"User-Agent": "CampusProofIQ-JD-Reader/1.0"})
    try:
        current = url
        for _ in range(MAX_REDIRECTS + 1):
            validate_url(current)
            with client.stream("GET", current) as resp:
                if resp.status_code in (301, 302, 303, 307, 308) and resp.headers.get("location"):
                    current = urljoin(current, resp.headers["location"])
                    continue
                if resp.status_code != 200:
                    raise FetchError(f"The page answered with status {resp.status_code}.")
                ctype = resp.headers.get("content-type", "").split(";")[0].strip().lower()
                if ctype not in ("text/html", "text/plain", "application/xhtml+xml"):
                    raise FetchError("Only HTML or plain-text pages can be read.")
                data = bytearray()
                for chunk in resp.iter_bytes():
                    data += chunk
                    if len(data) > MAX_FETCH_BYTES:
                        raise FetchError("The page is too large.")
                raw = bytes(data).decode(resp.encoding or "utf-8", errors="replace")
                text = html_to_text(raw) if ctype != "text/plain" else raw.strip()
                return {"text": text, "finalUrl": current, "fetchedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat()}
        raise FetchError("Too many redirects.")
    except httpx.HTTPError:
        raise FetchError("The page could not be fetched.")
    finally:
        if own:
            client.close()


# ---------------------------------------------------------------- profile
def _parse_day(text: Optional[str]) -> Optional[date]:
    if not text:
        return None
    try:
        return datetime.fromisoformat(str(text).replace("Z", "+00:00")).date()
    except ValueError:
        return None


def load_postings(college_id: int) -> List[Dict[str, Any]]:
    """Ingested JDs plus the college's own drive requirements, each with the date it counts from."""
    out: List[Dict[str, Any]] = []
    for r in query_all("SELECT id, title, company, source, posted_at, ingested_at, must_skills_json, preferred_skills_json FROM job_postings WHERE college_id = $1", [college_id]):
        day = _parse_day(r.get("posted_at")) or _parse_day(r["ingested_at"])
        out.append({"day": day, "ingestedAt": r["ingested_at"], "source": r["source"],
                    "must": safe_json_parse(r["must_skills_json"], []) or [], "preferred": safe_json_parse(r["preferred_skills_json"], []) or []})
    for d in query_all("SELECT created_at, drive_date, must_have_skills_json, preferred_skills_json FROM drives WHERE college_id = $1 AND status <> 'rejected'", [college_id]):
        must = safe_json_parse(d["must_have_skills_json"], []) or []
        pref = safe_json_parse(d["preferred_skills_json"], []) or []
        if must or pref:
            out.append({"day": _parse_day(str(d.get("created_at") or "")) or _parse_day(d.get("drive_date")), "ingestedAt": str(d.get("created_at") or ""),
                        "source": "drive", "must": must, "preferred": pref})
    return [p for p in out if p["day"]]


def cohort_verified(college_id: int, branch: Optional[str] = None) -> Tuple[int, Dict[str, int]]:
    sql = """SELECT sp.id FROM student_profiles sp JOIN users u ON u.id = sp.user_id
             WHERE sp.college_id = $1 AND u.status <> 'deleted'"""
    params: List[Any] = [college_id]
    if branch:
        sql += " AND sp.branch = $2"
        params.append(branch)
    ids = {r["id"] for r in query_all(sql, params)}
    today = datetime.now(timezone.utc).date()
    counts: Dict[str, set] = {}
    for s in query_all("SELECT student_id, name, expires_at FROM skills WHERE college_id = $1 AND state = 'Verified'", [college_id]):
        if s["student_id"] not in ids:
            continue
        exp = _parse_day(s.get("expires_at"))
        if exp and exp < today:
            continue
        counts.setdefault(skill_key(s["name"]), set()).add(s["student_id"])
    return len(ids), {k: len(v) for k, v in counts.items()}


def build_profile(college_id: int, days: int = 90, branch: Optional[str] = None, today: Optional[date] = None) -> Dict[str, Any]:
    days = max(7, min(int(days), 365))
    today = today or datetime.now(timezone.utc).date()
    cur_from, prev_from = today - timedelta(days=days), today - timedelta(days=2 * days)
    postings = load_postings(college_id)
    cur = [p for p in postings if cur_from < p["day"] <= today]
    prev = [p for p in postings if prev_from < p["day"] <= cur_from]
    cohort_n, verified = cohort_verified(college_id, branch)

    def share(group: List[Dict[str, Any]], key: str) -> Tuple[int, int]:
        n = sum(1 for p in group if key in {skill_key(s) for s in p["must"] + p["preferred"]})
        return n, len(group)

    rows = []
    for name in SKILLS:
        key = skill_key(name)
        n_cur, total_cur = share(cur, key)
        n_prev, total_prev = share(prev, key)
        if not n_cur and not n_prev:
            continue
        demand = round(100 * n_cur / total_cur, 1) if total_cur else None
        before = round(100 * n_prev / total_prev, 1) if total_prev else None
        enough = total_cur >= MIN_POSTINGS and total_prev >= MIN_POSTINGS
        delta = round(demand - before, 1) if enough and demand is not None and before is not None else None
        trend = "insufficient data" if delta is None else "rising" if delta >= TREND_POINTS else "falling" if delta <= -TREND_POINTS else "steady"
        req = sum(1 for p in cur if key in {skill_key(s) for s in p["must"]})
        have = verified.get(key, 0)
        cohort_pct = round(100 * have / cohort_n, 1) if cohort_n else None
        rows.append({"skill": name, "postingsCurrent": n_cur, "postingsPrevious": n_prev, "requiredIn": req, "demandPct": demand, "previousDemandPct": before,
                     "changePts": delta, "trend": trend, "cohortVerifiedStudents": have, "cohortVerifiedPct": cohort_pct,
                     "gapPts": round(max(0.0, demand - cohort_pct), 1) if demand is not None and cohort_pct is not None else None})
    rows.sort(key=lambda r: (-(r["demandPct"] or 0), r["skill"]))
    stamps = [p["ingestedAt"] for p in postings if p["ingestedAt"]]
    latest = max(stamps) if stamps else None
    latest_day = _parse_day(latest)
    sources: Dict[str, int] = {}
    for p in cur:
        sources[p["source"]] = sources.get(p["source"], 0) + 1
    notes = []
    if not cur:
        notes.append("No job descriptions fall in this window. Add some on this page; no demand figures are shown without data.")
    elif len(cur) < MIN_POSTINGS:
        notes.append(f"Only {len(cur)} posting(s) in this window; shares are indicative until at least {MIN_POSTINGS}.")
    if latest_day and (today - latest_day).days > STALE_DAYS:
        notes.append(f"The newest posting was added {(today - latest_day).days} days ago; demand may be out of date.")
    return {"generatedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat(), "windowDays": days, "branch": branch,
            "currentWindow": {"from": cur_from.isoformat(), "to": today.isoformat(), "postings": len(cur)},
            "previousWindow": {"from": prev_from.isoformat(), "to": cur_from.isoformat(), "postings": len(prev)},
            "sources": sources, "latestIngestedAt": latest, "stale": bool(latest_day and (today - latest_day).days > STALE_DAYS),
            "cohortStudents": cohort_n, "skills": rows, "notes": notes,
            "method": f"Demand = share of postings in the window naming the skill. A trend needs at least {MIN_POSTINGS} postings in both windows and a change of {TREND_POINTS}+ points. "
                      "Cohort % = students with an unexpired Verified skill / students in scope. Gap = demand minus cohort %, floored at 0."}
