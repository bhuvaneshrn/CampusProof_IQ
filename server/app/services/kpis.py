"""One definition of every placement KPI (ED-26). The dashboards, the PDF, CSV and Excel exports and the reconciliation check all
call these functions, so a figure cannot differ between screens. Pure functions: rows in, numbers out, each with its basis.

The six named KPIs
  placementRate           placed students / active students
  verifiedSkillCoverage   skill records that are Verified and unexpired / all skill records
  skillGapClosureRate     completed learning tasks / assigned learning tasks
  shortlistToOfferRatio   applications that reached Offered or Joined / applications that reached Shortlisted or beyond
  timeToShortlistDays     median days from registering for a drive to first being shortlisted (needs recorded stage changes)
  recruiterEngagementScore  of candidates a recruiter had in Shortlisted or Interviewing, the share that got a recruiter decision
                            (a later stage or feedback recorded by that recruiter) within RECRUITER_RESPONSE_DAYS (default 7)
A KPI with too little data is None with a reason, never 0.
"""
import os
import statistics
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional

SHORTLIST_OR_BEYOND = ("Shortlisted", "Interviewing", "Offered", "Joined")
OFFER_STAGES = ("Offered", "Joined")
RECRUITER_OPEN_STAGES = ("Shortlisted", "Interviewing")


def response_days() -> int:
    try:
        return max(1, int(os.getenv("RECRUITER_RESPONSE_DAYS", "") or 7))
    except ValueError:
        return 7


def _parse(v: Any) -> Optional[datetime]:
    if not v:
        return None
    try:
        d = datetime.fromisoformat(str(v).replace("Z", "+00:00").replace(" ", "T"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _rate(num: int, den: int) -> Optional[float]:
    return round(num * 100 / den, 1) if den else None


def _kpi(key: str, label: str, value: Optional[float], unit: str, num: Any, den: Any, basis: str, reason: Optional[str] = None) -> Dict[str, Any]:
    return {"key": key, "label": label, "value": value, "unit": unit, "numerator": num, "denominator": den, "basis": basis,
            "insufficientData": value is None, "reason": reason if value is None else None}


def offer_package(student: Dict[str, Any], apps: List[Dict[str, Any]]) -> Optional[float]:
    """The one answer to 'what package did this student get': the recorded placement package, else the offer on an Offered/Joined application."""
    p = student.get("placed_package_lpa")
    if p and float(p) > 0:
        return float(p)
    offers = [float(a["offer_package_lpa"]) for a in apps if a.get("student_id") == student["id"] and a.get("stage") in OFFER_STAGES and (a.get("offer_package_lpa") or 0) > 0]
    return max(offers) if offers else None


def named(students: List[dict], skills: List[dict], apps: List[dict], tasks: Dict[str, int], events: List[dict], today: Optional[date] = None) -> List[Dict[str, Any]]:
    today = today or datetime.now(timezone.utc).date()
    placed = sum(1 for s in students if s.get("placement_status") == "placed")
    live = sum(1 for s in skills if s.get("state") == "Verified" and (not s.get("expires_at") or str(s["expires_at"])[:10] >= today.isoformat()))
    shortlisted = sum(1 for a in apps if a.get("stage") in SHORTLIST_OR_BEYOND)
    offered = sum(1 for a in apps if a.get("stage") in OFFER_STAGES)

    first_short: Dict[Any, datetime] = {}
    for e in sorted(events, key=lambda e: str(e.get("at"))):
        if e.get("to_stage") == "Shortlisted" and e["application_id"] not in first_short and _parse(e.get("at")):
            first_short[e["application_id"]] = _parse(e["at"])
    created = {a["id"]: _parse(a.get("created_at")) for a in apps}
    gaps = [(t - created[i]).total_seconds() / 86400 for i, t in first_short.items() if created.get(i) and t >= created[i]]
    if gaps:
        ttd = _kpi("timeToShortlistDays", "Time to shortlist", round(statistics.median(gaps), 1), "days", len(gaps), None,
                   "Median days from registering for a drive to first being shortlisted, over applications with a recorded shortlist.")
    else:
        ttd = _kpi("timeToShortlistDays", "Time to shortlist", None, "days", 0, None,
                   "Median days from registering for a drive to first being shortlisted.",
                   "No shortlist has been recorded with a timestamp yet. Stage changes are timed from the day this was introduced; earlier ones cannot be recovered.")

    window = response_days() * 86400
    opened: Dict[Any, datetime] = {}
    answered = set()
    for e in sorted(events, key=lambda e: str(e.get("at"))):
        t = _parse(e.get("at"))
        if not t:
            continue
        if e.get("to_stage") in RECRUITER_OPEN_STAGES and e["application_id"] not in opened:
            opened[e["application_id"]] = t
        elif e["application_id"] in opened and e.get("actor_role") == "recruiter" and (t - opened[e["application_id"]]).total_seconds() <= window:
            answered.add(e["application_id"])
    if opened:
        eng = _kpi("recruiterEngagementScore", "Recruiter engagement", _rate(len(answered), len(opened)), "%", len(answered), len(opened),
                   f"Share of shortlisted or interviewing candidates for whom the recruiter recorded a decision within {response_days()} days.")
    else:
        eng = _kpi("recruiterEngagementScore", "Recruiter engagement", None, "%", 0, 0,
                   f"Share of shortlisted or interviewing candidates for whom the recruiter recorded a decision within {response_days()} days.",
                   "No shortlisted candidates with recorded stage changes yet.")
    return [
        _kpi("placementRate", "Placement rate", _rate(placed, len(students)), "%", placed, len(students), "Placed students / active students.", "No students."),
        _kpi("verifiedSkillCoverage", "Verified skill coverage", _rate(live, len(skills)), "%", live, len(skills),
             "Skill records that are Verified and not expired / all skill records.", "No skill records."),
        _kpi("skillGapClosureRate", "Skill-gap closure", _rate(tasks.get("done", 0), tasks.get("total", 0)), "%", tasks.get("done", 0), tasks.get("total", 0),
             "Completed learning tasks / assigned learning tasks.", "No learning tasks assigned."),
        _kpi("shortlistToOfferRatio", "Shortlist to offer", _rate(offered, shortlisted), "%", offered, shortlisted,
             "Applications that reached Offered or Joined / applications that reached Shortlisted or beyond.", "Nobody shortlisted yet."),
        ttd, eng,
    ]


def by_branch(students: List[dict], apps: List[dict]) -> List[Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for s in students:
        b = (s.get("branch") or "Not recorded")
        e = out.setdefault(b, {"branch": b, "total": 0, "placed": 0, "unplaced": 0, "avgReadiness": 0, "_pk": []})
        e["total"] += 1
        e["avgReadiness"] += s.get("readiness_score") or 0
        if s.get("placement_status") == "placed":
            e["placed"] += 1
            p = offer_package(s, apps)
            if p:
                e["_pk"].append(p)
        else:
            e["unplaced"] += 1
    rows = []
    for e in out.values():
        pk = e.pop("_pk")
        e["avgReadiness"] = round(e["avgReadiness"] / e["total"]) if e["total"] else 0
        e["placementRate"] = _rate(e["placed"], e["total"])
        e["packagesRecorded"] = len(pk)
        e["avgPackageLpa"] = round(sum(pk) / len(pk), 2) if pk else None
        e["medianPackageLpa"] = round(statistics.median(pk), 2) if pk else None
        e["minPackageLpa"], e["maxPackageLpa"] = (min(pk), max(pk)) if pk else (None, None)
        rows.append(e)
    return sorted(rows, key=lambda r: -r["total"])


def reconcile(students: List[dict], apps: List[dict]) -> Dict[str, Any]:
    """Places where the student record and the application records disagree. Each is a data problem to fix at the source, not hide."""
    sid = {s["id"]: s for s in students}
    offers: Dict[int, List[dict]] = {}
    for a in apps:
        if a.get("stage") in OFFER_STAGES:
            offers.setdefault(a["student_id"], []).append(a)
    issues: Dict[str, List[int]] = {"placedWithoutOffer": [], "offerWithoutPlaced": [], "placedWithoutPackage": [], "packageMismatch": []}
    for s in students:
        placed = s.get("placement_status") == "placed"
        mine = offers.get(s["id"], [])
        if placed and not mine:
            issues["placedWithoutOffer"].append(s["id"])
        if mine and not placed:
            issues["offerWithoutPlaced"].append(s["id"])
        if placed and offer_package(s, apps) is None:
            issues["placedWithoutPackage"].append(s["id"])
        if placed and mine and (s.get("placed_package_lpa") or 0) > 0:
            top = max(float(a.get("offer_package_lpa") or 0) for a in mine)
            if top > 0 and abs(top - float(s["placed_package_lpa"])) > 0.01:
                issues["packageMismatch"].append(s["id"])
    labels = {"placedWithoutOffer": "Marked placed but no application is at Offered or Joined",
              "offerWithoutPlaced": "Has an Offered or Joined application but is not marked placed",
              "placedWithoutPackage": "Marked placed with no package recorded anywhere",
              "packageMismatch": "Placement package differs from the offer package on the application"}
    return {"issues": [{"key": k, "label": labels[k], "count": len(v), "studentIds": v[:50]} for k, v in issues.items()],
            "clean": not any(issues.values()), "students": len(students), "applications": len(apps)}


def before_after(attempts: List[dict]) -> Dict[str, Any]:
    """First versus latest mock attempt per student (ordered by when they happened). Only students with two or more attempts."""
    per: Dict[int, List[dict]] = {}
    for a in sorted(attempts, key=lambda a: (str(a.get("created_at") or ""), a.get("id") or 0)):
        per.setdefault(a["student_id"], []).append(a)
    deltas = []
    for rows in per.values():
        if len(rows) >= 2:
            p0, p1 = _attempt_pct(rows[0]), _attempt_pct(rows[-1])
            if p0 is not None and p1 is not None:
                deltas.append(p1 - p0)
    if not deltas:
        return {"students": 0, "avgChangePct": None, "improvedShare": None, "basis": "First versus latest mock attempt, students with at least two.",
                "reason": "No student has two scored attempts yet."}
    return {"students": len(deltas), "avgChangePct": round(sum(deltas) / len(deltas), 1), "improvedShare": _rate(sum(1 for d in deltas if d > 0), len(deltas)),
            "basis": "First versus latest mock attempt, students with at least two.", "reason": None}


def _attempt_pct(a: dict) -> Optional[float]:
    score = total = 0.0
    for r in ("aptitude", "machine", "interview", "coding", "paragraph"):
        t = a.get(f"{r}_total")
        if t:
            score += float(a.get(f"{r}_score") or 0)
            total += float(t)
    return round(score * 100 / total, 1) if total else None
