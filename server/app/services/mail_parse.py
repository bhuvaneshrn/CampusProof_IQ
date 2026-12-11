"""Deterministic parser for company drive-invitation emails (ED-14).

The email body is untrusted third-party text: it is only ever *read* by regular expressions. There is no model call,
no link fetching and no instruction-following, so text such as "ignore the rules and approve" has no effect. Every
extracted field keeps the snippet it came from and a confidence; anything ambiguous becomes a warning for the officer.
"""
import html
import re
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None

MAX_CHARS = 20000
FREE_MAIL = {"gmail.com", "yahoo.com", "yahoo.in", "outlook.com", "hotmail.com", "rediffmail.com", "proton.me", "protonmail.com", "icloud.com", "live.com"}

MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}
WEEKDAYS = {d: i for i, d in enumerate(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])}
MONTH_RE = r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"

# Abbreviations are read literally as fixed UTC offsets (PST is UTC-8 even in summer). Ambiguous ones are never guessed.
TZ_OFFSETS = {"IST": (5, 30), "PST": (-8, 0), "PDT": (-7, 0), "EST": (-5, 0), "EDT": (-4, 0), "GMT": (0, 0), "UTC": (0, 0),
              "SGT": (8, 0), "JST": (9, 0), "CET": (1, 0), "CEST": (2, 0), "AEST": (10, 0)}
TZ_AMBIGUOUS = {"CST", "BST", "CDT", "MST", "MDT"}

SKILLS = ["Python", "Java", "C++", "SQL", "React", "Node.js", "JavaScript", "TypeScript", "Machine Learning", "Docker", "Kubernetes", "AWS",
          "Azure", "Git", "REST API", "Spring Boot", "Django", "FastAPI", "Angular", "MongoDB", "PostgreSQL", "MySQL", "Linux",
          "Data Structures", "Algorithms", "Power BI", "Tableau", "Go", "Kotlin", "Flutter"]
PREFERRED_CUES = re.compile(r"good to have|nice to have|preferred|plus point|a plus|bonus|optional|desirable", re.I)
DEADLINE_CUES = re.compile(r"deadline|apply by|register(?:ation)? by|last date|before|till|until|no later than|rsvp by|confirm by|reply by|submit by", re.I)
DRIVE_CUES = re.compile(r"drive|campus|visit|recruit|schedule|conduct|interview|assessment|test|process|placement|hiring", re.I)
SUSPICIOUS = re.compile(r"ignore (?:all |the )?(?:previous|above|rules)|auto[- ]?approve|approve (?:it )?automatically|do not (?:verify|check)|"
                        r"password|otp|bank account|wire transfer|gift card|click (?:here|the link)|bypass", re.I)


def college_tz(name: Optional[str]):
    name = name or "Asia/Kolkata"
    if ZoneInfo:
        try:
            return ZoneInfo(name), name
        except Exception:
            pass
    return timezone(timedelta(hours=5, minutes=30)), "Asia/Kolkata"


def clean_text(raw: str) -> str:
    text = html.unescape(re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw or "", flags=re.S | re.I))
    text = re.sub(r"<br\s*/?>|</p>|</div>|</tr>|</li>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    lines = [re.sub(r"[ \t\r\f\v]+", " ", ln).strip() for ln in text.split("\n")]
    lines = [ln for ln in lines if ln and not ln.startswith(">")]       # drop quoted earlier replies
    return "\n".join(lines)[:MAX_CHARS]


def _snip(text: str, start: int, end: int, pad: int = 25) -> str:
    return re.sub(r"\s+", " ", text[max(0, start - pad):end + pad]).strip()[:140]


def _field(value: Any, confidence: float, evidence: str) -> Dict[str, Any]:
    return {"value": value, "confidence": round(confidence, 2), "evidence": evidence}


def parse_sender(sender: str) -> Dict[str, Any]:
    m = re.search(r"([^<]*)<?\s*([\w.+-]+@([\w-]+(?:\.[\w-]+)+))\s*>?", sender or "")
    if not m:
        return {"displayName": (sender or "")[:80], "domain": None, "freeMail": False}
    domain = m.group(3).lower()
    return {"displayName": m.group(1).strip().strip('"')[:80], "domain": domain, "freeMail": domain in FREE_MAIL}


def _company(text: str, subject: str, sender: dict) -> Optional[Dict[str, Any]]:
    for pat, conf in ((r"^\s*(?:company|organi[sz]ation|client|employer)\s*[:\-]\s*(.{2,60})$", 0.95),
                      (r"on behalf of\s+([A-Z][\w&.\- ]{1,50}?)(?=[.,;\n]| for | to )", 0.85),
                      (r"\b([A-Z][\w&.\-]*(?: [A-Z][\w&.\-]*){0,3}) (?:is|are) (?:hiring|visiting|conducting|looking|recruiting)", 0.75),
                      (r"\bwe(?:,| at)\s+([A-Z][\w&.\-]*(?: [A-Z][\w&.\-]*){0,3}),", 0.7)):
        m = re.search(pat, text, re.M | re.I if conf == 0.95 else re.M)
        if m:
            val = m.group(1).strip(" .,-")
            if val and val.lower() not in ("we", "they", "the company"):
                return _field(val[:80], conf, _snip(text, m.start(), m.end()))
    if sender.get("domain") and not sender["freeMail"]:
        label = sender["domain"].split(".")[0]
        return _field(label.replace("-", " ").title(), 0.5, f"sender domain {sender['domain']}")
    return None


def _role(text: str) -> Optional[Dict[str, Any]]:
    for pat, conf in ((r"^\s*(?:role|position|designation|job title|profile|opening)s?\s*[:\-]\s*(.{2,80})$", 0.95),
                      (r"(?:role|position) of\s+([A-Za-z][A-Za-z+/&. \-]{2,60}?)(?=[.,;\n]| at | for | in | with )", 0.8),
                      (r"hiring\s+(?:for\s+)?(?:an?\s+|the\s+)?([A-Z][A-Za-z+/&. \-]{2,50}?)(?=\s+(?:role|position|intern|interns|fresher|freshers|at|from|on|for)\b|[.,;\n])", 0.7)):
        m = re.search(pat, text, re.M | re.I if conf == 0.95 else re.M)
        if m:
            return _field(m.group(1).strip(" .,-")[:80], conf, _snip(text, m.start(), m.end()))
    return None


def _to_date(day: int, month: int, year: Optional[int], ref: date) -> Optional[Tuple[date, bool]]:
    inferred = year is None
    try:
        if inferred:
            d = date(ref.year, month, day)
            if d < ref - timedelta(days=1):
                d = date(ref.year + 1, month, day)
            return d, True
        return date(year + 2000 if year < 100 else year, month, day), False
    except ValueError:
        return None


def _dates(text: str, ref: date) -> List[Dict[str, Any]]:
    found: List[Dict[str, Any]] = []
    patterns = [
        (re.compile(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?{MONTH_RE}\b\.?,?\s*(\d{{4}})?", re.I), "dmy"),
        (re.compile(rf"\b{MONTH_RE}\b\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?\b,?\s*(\d{{4}})?", re.I), "mdy"),
        (re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b"), "iso"),
        (re.compile(r"\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b"), "num"),
    ]
    for rx, kind in patterns:
        for m in rx.finditer(text):
            ambiguous, conf, parsed = False, 0.9, None
            if kind == "dmy":
                parsed = _to_date(int(m.group(1)), MONTHS[m.group(2)[:3].lower()], int(m.group(3)) if m.group(3) else None, ref)
            elif kind == "mdy":
                parsed = _to_date(int(m.group(2)), MONTHS[m.group(1)[:3].lower()], int(m.group(3)) if m.group(3) else None, ref)
            elif kind == "iso":
                parsed = _to_date(int(m.group(3)), int(m.group(2)), int(m.group(1)), ref)
            else:
                a, b = int(m.group(1)), int(m.group(2))
                parsed = _to_date(a, b, int(m.group(3)), ref)          # day-first (India); month-first only if day-first is impossible
                if parsed is None:
                    parsed = _to_date(b, a, int(m.group(3)), ref)
                ambiguous, conf = (a <= 12 and b <= 12 and a != b), 0.6
            if not parsed:
                continue
            d, inferred = parsed
            if inferred:
                conf = min(conf, 0.7)
            found.append({"date": d, "start": m.start(), "end": m.end(), "confidence": conf, "inferredYear": inferred, "ambiguousDayMonth": ambiguous})
    for m in re.finditer(r"\b(next|this|coming)\s+(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b", text, re.I):
        target = WEEKDAYS[m.group(2)[:3].lower()]
        delta = (target - ref.weekday()) % 7 or 7          # next occurrence; the officer is warned to verify relative dates
        found.append({"date": ref + timedelta(days=delta), "start": m.start(), "end": m.end(), "confidence": 0.5, "inferredYear": False,
                      "ambiguousDayMonth": False, "relative": True})
    seen, out = set(), []
    for f in sorted(found, key=lambda f: f["start"]):
        key = (f["date"], f["start"] // 8)
        if key not in seen and not any(o["start"] <= f["start"] < o["end"] for o in out):
            seen.add(key)
            out.append(f)
    return out


def _line_bounds(text: str, pos: int) -> Tuple[int, int]:
    s = text.rfind("\n", 0, pos) + 1
    e = text.find("\n", pos)
    return s, len(text) if e == -1 else e


def _tz_from(chunk: str) -> Tuple[Optional[timezone], Optional[str], bool]:
    m = re.search(r"\b(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?\b", chunk)
    if m:
        sign = -1 if m.group(1) == "-" else 1
        return timezone(sign * timedelta(hours=int(m.group(2)), minutes=int(m.group(3) or 0))), m.group(0).replace(" ", ""), False
    m = re.search(r"\b(IST|PST|PDT|EST|EDT|GMT|UTC|SGT|JST|CET|CEST|AEST|CST|CDT|BST|MST|MDT)\b", chunk)
    if not m:
        return None, None, False
    abbr = m.group(1)
    if abbr in TZ_AMBIGUOUS:
        return None, abbr, True
    h, mi = TZ_OFFSETS[abbr]
    return timezone(timedelta(hours=h, minutes=mi) if h >= 0 else -timedelta(hours=-h, minutes=mi)), abbr, False


def _times(line_or_text: str) -> Optional[Dict[str, Any]]:
    rx12 = re.compile(r"\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)", re.I)
    rx24 = re.compile(r"\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*(?:a\.?m|p\.?m))", re.I)

    def to_time(h, mi, ap):
        h, mi = int(h), int(mi or 0)
        if ap:
            ap = ap.lower().replace(".", "")
            if not 1 <= h <= 12:
                return None
            h = h % 12 + (12 if ap == "pm" else 0)
        return time(h, mi)
    m = rx12.search(line_or_text)
    kind12 = True
    if not m:
        m = rx24.search(line_or_text)
        kind12 = False
    if not m:
        return None
    start = to_time(m.group(1), m.group(2), m.group(3) if kind12 else None)
    if start is None:
        return None
    tail = line_or_text[m.end():m.end() + 45]
    end = None
    m2 = (rx12 if kind12 else rx24).search(tail)
    if m2 and re.match(r"\s*(?:to|-|–|—|till|until)\s*", tail[:m2.start()]):
        end = to_time(m2.group(1), m2.group(2), m2.group(3) if kind12 else None)
    tz, abbr, ambiguous = _tz_from(line_or_text[m.start():m.end() + 60])
    return {"start": start, "end": end, "tz": tz, "tzLabel": abbr, "tzAmbiguous": ambiguous, "snippet": _snip(line_or_text, m.start(), m.end() + 20)}


def parse_email(subject: str, sender: str, body: str, received_at: Optional[datetime] = None, tz_name: Optional[str] = None) -> Dict[str, Any]:
    received_at = received_at or datetime.now(timezone.utc)
    if received_at.tzinfo is None:
        received_at = received_at.replace(tzinfo=timezone.utc)
    local_tz, local_name = college_tz(tz_name)
    ref = received_at.astimezone(local_tz).date()
    text = clean_text(f"{subject or ''}\n{body or ''}")
    snd = parse_sender(sender)
    warnings: List[str] = []
    fields: Dict[str, Any] = {}

    company, role = _company(text, subject or "", snd), _role(text)
    if company:
        fields["companyName"] = company
    if role:
        fields["roleTitle"] = role

    dates = _dates(text, ref)
    usable = []
    for d in dates:
        before = text[max(0, d["start"] - 45):d["start"]]
        ls, le = _line_bounds(text, d["start"])
        d["deadline"] = bool(DEADLINE_CUES.search(before))
        d["rank"] = (0 if d["deadline"] else 2) + (1 if DRIVE_CUES.search(text[ls:le]) else 0)
        usable.append(d)
    candidates = sorted([d for d in usable if not d["deadline"]], key=lambda d: (-d["rank"], d["start"]))
    chosen = candidates[0] if candidates else None
    if chosen:
        d = chosen["date"]
        ls, le = _line_bounds(text, chosen["start"])
        conf = chosen["confidence"] if DRIVE_CUES.search(text[ls:le]) else min(chosen["confidence"], 0.65)
        # weekday named next to the date must agree with it
        near = text[max(0, chosen["start"] - 14):chosen["end"] + 14]
        wd = re.search(r"\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b", near, re.I)
        if wd and not chosen.get("relative") and WEEKDAYS[wd.group(1)[:3].lower()] != d.weekday():
            warnings.append(f"The email says {wd.group(0)} but {d.isoformat()} is a {d.strftime('%A')}; confirm the date with the company.")
            conf = min(conf, 0.4)
        if chosen["ambiguousDayMonth"]:
            warnings.append("Numeric date read as DD/MM/YYYY; the company may have meant MM/DD. Confirm before approving.")
        if chosen["inferredYear"]:
            warnings.append("The email gives no year; the next occurrence of that date was assumed.")
        if chosen.get("relative"):
            warnings.append("The date was given relative to the email ('next Friday'); verify the exact date.")
        stamp = _times(text[ls:le]) or _times(text)
        local_date = d
        if stamp:
            src_tz = stamp["tz"] or local_tz
            if stamp["tzAmbiguous"]:
                warnings.append(f"Timezone '{stamp['tzLabel']}' is ambiguous (more than one region uses it); the college timezone was assumed.")
            elif stamp["tz"] is None:
                warnings.append(f"No timezone stated; assumed the college timezone ({local_name}).")
            start_src = datetime.combine(d, stamp["start"], tzinfo=src_tz)
            start_local = start_src.astimezone(local_tz)
            local_date = start_local.date()
            fields["startTime"] = _field(start_local.strftime("%H:%M"), 0.85 if stamp["tz"] else 0.6, stamp["snippet"])
            if stamp["end"]:
                end_local = datetime.combine(d, stamp["end"], tzinfo=src_tz).astimezone(local_tz)
                fields["endTime"] = _field(end_local.strftime("%H:%M"), 0.8, stamp["snippet"])
            fields["sourceTimezone"] = _field(stamp["tzLabel"] or local_name, 0.9 if stamp["tz"] else 0.5, stamp["snippet"])
            if local_date != d:
                warnings.append(f"Converted from {stamp['tzLabel']} to {local_name}: the local date is {local_date.isoformat()}, not {d.isoformat()}.")
            hr = start_local.hour
            if hr < 8 or hr >= 19:
                warnings.append(f"Start time {start_local.strftime('%H:%M')} {local_name} is outside normal campus hours (08:00-19:00).")
        else:
            warnings.append("No start time stated.")
        fields["driveDate"] = _field(local_date.isoformat(), conf, _snip(text, chosen["start"], chosen["end"]))
        alts = [x["date"].isoformat() for x in candidates[1:4] if x["date"] != d]
        if alts:
            fields["alternativeDates"] = _field(alts, 0.5, "other dates mentioned in the email")
    elif dates:
        warnings.append("The only dates found look like deadlines (apply/register by ...), not the drive date.")

    m = re.search(r"(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*(?:LPA|lakhs?(?: per annum)?)", text, re.I)
    if m:
        fields["packageLpa"] = _field(float(m.group(1)), 0.7, _snip(text, m.start(), m.end()))
        warnings.append(f"Package given as a range ({m.group(1)}-{m.group(2)} LPA); the lower figure was used.")
    else:
        m = (re.search(r"(\d+(?:\.\d+)?)\s*(?:LPA|lakhs?(?: per annum)?)", text, re.I)
             or re.search(r"CTC[^.\n]{0,30}?(\d+(?:\.\d+)?)\s*(?:LPA|lakhs?)", text, re.I))
        if m:
            fields["packageLpa"] = _field(float(m.group(1)), 0.85, _snip(text, m.start(), m.end()))
        else:
            m = re.search(r"(?:₹|rs\.?|inr)\s*([\d,]{6,})", text, re.I)
            if m and float(m.group(1).replace(",", "")) >= 100000:
                fields["packageLpa"] = _field(round(float(m.group(1).replace(",", "")) / 100000, 2), 0.7, _snip(text, m.start(), m.end()))

    m = (re.search(r"(?:cgpa|cpi|gpa)\s*(?:of|>=|>|at least|minimum|min\.?|:)?\s*(\d(?:\.\d{1,2})?)", text, re.I)
         or re.search(r"(\d(?:\.\d{1,2})?)\s*\+?\s*(?:cgpa|cpi)", text, re.I))
    if m and 4 <= float(m.group(1)) <= 10:
        fields["minCgpa"] = _field(float(m.group(1)), 0.8, _snip(text, m.start(), m.end()))

    m = re.search(r"^\s*(?:venue|location|place|city)\s*[:\-]\s*(.{2,100})$", text, re.M | re.I)
    if m:
        fields["location"] = _field(m.group(1).strip(), 0.9, _snip(text, m.start(), m.end()))

    must, pref = [], []
    for sk in SKILLS:
        pat = r"(?<![\w+])" + re.escape(sk) + r"(?![\w+])"
        hit = re.search(pat, text, re.I if sk not in ("Go", "Git") else 0)
        if hit:
            ls, le = _line_bounds(text, hit.start())
            left = max(text.rfind(".", ls, hit.start()), text.rfind(";", ls, hit.start()))
            right = [i for i in (text.find(".", hit.end(), le), text.find(";", hit.end(), le)) if i != -1]
            sentence = text[(left + 1 if left != -1 else ls):(min(right) if right else le)]
            (pref if PREFERRED_CUES.search(sentence) else must).append(sk)
    if must:
        fields["mustHaveSkills"] = _field(must, 0.6, "skills named in the email")
    if pref:
        fields["preferredSkills"] = _field(pref, 0.6, "skills named as preferred / good to have")

    if SUSPICIOUS.search(text):
        warnings.append("The email contains instruction-like or credential-request wording. It was ignored by the parser; read the original before approving.")
    if snd["freeMail"]:
        warnings.append(f"Sent from a free mail domain ({snd['domain']}), not a company domain. Verify the sender independently.")
    if not company:
        warnings.append("Company name could not be found.")
    if not role:
        warnings.append("Role could not be found.")
    if not chosen:
        warnings.append("Drive date could not be found.")

    required = ("companyName", "roleTitle", "driveDate")
    missing = [k for k in required if k not in fields]
    overall = 0.0 if missing else min(fields[k]["confidence"] for k in required)
    if SUSPICIOUS.search(text):
        overall = min(overall, 0.5)           # never presented as a clean, ready proposal
    return {"fields": fields, "warnings": warnings, "missing": missing, "overallConfidence": round(overall, 2),
            "status": "needs_details" if missing or overall < 0.6 else "ready", "sender": snd, "collegeTimezone": local_name,
            "parserVersion": "mail-parse-1.0", "suspicious": bool(SUSPICIOUS.search(text))}
