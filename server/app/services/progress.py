"""Student progress history: snapshots of readiness, skills, assessment and task figures taken from the platform's own
records, and the before/after comparisons the mentor's progress module shows.

A snapshot is written when the stored readiness score changes (the score stored before the change is kept as a
baseline the first time), when a mentor is allocated (the mentorship baseline) and when a mentor reviews progress and
something changed since the last snapshot. Comparisons only ever use these stored rows and the activity tables, so a
"+13 points" figure is the difference between two real records.
"""
import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from ..db import query, query_all, query_one, safe_json_parse

STATE_RANK = {"Expired": 0, "Claimed": 0, "Evidence-linked": 1, "Observed": 2, "Verified": 3}
PROFICIENCY_RANK = {"Beginner": 1, "Intermediate": 2, "Advanced": 3, "Expert": 4}
PENDING_STATES = ("Claimed", "Evidence-linked", "Observed", "Expired")
SOURCE_LABELS = {
    "baseline": "Stored score before recalculation",
    "readiness_update": "Readiness recalculated",
    "mentorship_start": "Mentorship started",
    "progress_review": "Progress reviewed",
    "seed": "Earlier record",
}
DIRECTION_LABELS = {"improved": "Improved", "declined": "Declined", "unchanged": "Unchanged"}


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def direction(delta: Optional[float]) -> Optional[str]:
    if delta is None:
        return None
    if delta > 0:
        return "improved"
    if delta < 0:
        return "declined"
    return "unchanged"


def diff(current: Optional[float], previous: Optional[float]) -> Optional[float]:
    if current is None or previous is None:
        return None
    return round(float(current) - float(previous), 1)


def compare(current: Optional[float], previous: Optional[float], **extra) -> dict:
    d = diff(current, previous)
    return {"current": current, "previous": previous, "delta": d, "direction": direction(d), **extra}


def _pct(a: Optional[float], b: Optional[float]) -> Optional[float]:
    return round(a * 100 / b, 1) if a is not None and b else None


def _avg(xs: List[float]) -> Optional[float]:
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 1) if xs else None


# ----------------------------------------------------------------------------------------------------------------
# current figures & snapshots
# ----------------------------------------------------------------------------------------------------------------
def task_completion(tasks: List[dict]) -> Optional[float]:
    live = [t for t in tasks if t.get("status") != "cancelled"]
    return _pct(len([t for t in live if t.get("status") == "completed"]), len(live)) if live else None


def metrics(student_id: int) -> Optional[dict]:
    from .evaluations import machine_overall

    st = query_one("SELECT id, college_id, readiness_score FROM student_profiles WHERE id = $1", [student_id])
    if not st:
        return None
    skills = query_all("SELECT name, state, proficiency_level, confidence FROM skills WHERE student_id = $1", [student_id])
    tasks = query_all("SELECT status FROM learning_tasks WHERE student_id = $1", [student_id])
    latest_attempt = query_one("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC LIMIT 1", [student_id])
    return {
        "college_id": st.get("college_id"),
        "readiness": float(st.get("readiness_score") or 0),
        "verified": len([k for k in skills if k.get("state") == "Verified"]),
        "pending": len([k for k in skills if k.get("state") in PENDING_STATES]),
        "skills": {k["name"]: {"state": k.get("state"), "proficiency": k.get("proficiency_level"), "confidence": k.get("confidence")}
                   for k in skills if k.get("name")},
        "assessmentPct": machine_overall(latest_attempt)["pct"] if latest_attempt else None,
        "taskCompletionPct": task_completion(tasks),
    }


def _same(a: Any, b: Any) -> bool:
    if a is None or b is None:
        return a is None and b is None
    try:
        return abs(float(a) - float(b)) < 0.05
    except (TypeError, ValueError):
        return a == b


def latest(student_id: int) -> Optional[dict]:
    return query_one("SELECT * FROM progress_snapshots WHERE student_id = $1 ORDER BY id DESC LIMIT 1", [student_id])


def capture(student_id: int, source: str, readiness: Optional[float] = None, components: Optional[dict] = None,
            force: bool = False, at: Optional[str] = None) -> Optional[dict]:
    """Store a snapshot of the student's current figures, unless nothing changed since the last one (or force)."""
    m = metrics(student_id)
    if not m:
        return None
    if readiness is not None:
        m["readiness"] = float(readiness)
    skills_json = json.dumps(m["skills"], sort_keys=True)
    last = latest(student_id)
    if last and not force and _same(last.get("readiness"), m["readiness"]) and last.get("skills_json") == skills_json \
            and _same(last.get("assessment_pct"), m["assessmentPct"]) and _same(last.get("task_completion_pct"), m["taskCompletionPct"]):
        return None
    return query_one(
        """INSERT INTO progress_snapshots (college_id, student_id, readiness, components_json, verified_skills, pending_skills, skills_json,
               assessment_pct, task_completion_pct, source, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *""",
        [m["college_id"], student_id, m["readiness"], json.dumps(components or {}), m["verified"], m["pending"], skills_json,
         m["assessmentPct"], m["taskCompletionPct"], source, at or now_iso()])


def record_readiness_change(student_id: int, previous: Any, current: float, components: Optional[dict] = None) -> None:
    """Called when the stored readiness score changes. The first time, the old stored score is kept as a baseline."""
    if previous is not None and not latest(student_id):
        capture(student_id, "baseline", readiness=float(previous), force=True)
    capture(student_id, "readiness_update", readiness=current, components=components, force=True)


def snapshots(student_id: int) -> List[dict]:
    out = []
    for r in query_all("SELECT * FROM progress_snapshots WHERE student_id = $1 ORDER BY created_at, id", [student_id]):
        out.append({**{k: v for k, v in r.items() if not k.endswith("_json")}, "skills": safe_json_parse(r.get("skills_json"), {}) or {},
                    "components": safe_json_parse(r.get("components_json"), {}) or {},
                    "sourceLabel": SOURCE_LABELS.get(r.get("source"), r.get("source"))})
    return out


# ----------------------------------------------------------------------------------------------------------------
# comparisons
# ----------------------------------------------------------------------------------------------------------------
def baseline_snapshot(snaps: List[dict], start: Optional[str]) -> Optional[dict]:
    """The snapshot that stands for "when mentorship started": the mentorship-start record, else the last one before
    the start, else the first one after it."""
    if not snaps:
        return None
    if start:
        at = _ts(start)
        marked = [x for x in snaps if x.get("source") == "mentorship_start" and _ts(x.get("created_at")) >= at[:10]]
        if marked:
            return marked[0]
        before = [x for x in snaps if _ts(x.get("created_at")) < at]
        if before:
            return before[-1]
    return snaps[0]


def _ts(value: Any) -> str:
    """Comparable timestamp text: ISO dates and times, with or without the T separator or a trailing Z."""
    return str(value or "").replace(" ", "T").rstrip("Z")


def readiness_comparison(snaps: List[dict], current: float, start: Optional[str]) -> dict:
    previous = None
    for x in reversed(snaps):
        if not _same(x.get("readiness"), current):
            previous = x
            break
    base = baseline_snapshot(snaps, start)
    return {
        "previous": compare(current, previous and previous["readiness"], since=previous and previous["created_at"],
                            sourceLabel=previous and previous["sourceLabel"]),
        "sinceMentorship": compare(current, base and base["readiness"], since=base and base["created_at"],
                                   sourceLabel=base and base["sourceLabel"]),
        "series": [{"at": x["created_at"], "value": x["readiness"], "source": x["sourceLabel"]} for x in snaps],
    }


def _skill_rank(v: Optional[dict]) -> Optional[int]:
    if not v:
        return None
    return STATE_RANK.get(v.get("state") or "Claimed", 0) * 10 + PROFICIENCY_RANK.get(v.get("proficiency") or "", 0)


def competency_comparison(before: Optional[Dict[str, dict]], now: Dict[str, dict]) -> List[dict]:
    out = []
    names = sorted(set(now) | set(before or {}), key=str.lower)
    for name in names:
        b = (before or {}).get(name) if before is not None else None
        a = now.get(name)
        if before is None:
            change = None
        elif b is None:
            change = "new"
        elif a is None:
            change = "removed"
        else:
            change = direction((_skill_rank(a) or 0) - (_skill_rank(b) or 0))
        out.append({"name": name, "before": b, "current": a, "change": change})
    return out


def series_comparison(values: List[Optional[float]]) -> dict:
    """First vs latest, and the earlier attempts' average vs the recent attempts' average."""
    vals = [v for v in values if v is not None]
    if not vals:                                           # same keys as a real comparison, so a page never reads a field off nothing
        return {"count": 0, "firstVsLatest": None, "earlierVsRecent": None, "best": None, "worst": None}
    recent_n = 2 if len(vals) >= 4 else 1
    earlier, recent = vals[:-recent_n], vals[-recent_n:]
    return {
        "count": len(vals),
        "firstVsLatest": compare(vals[-1], vals[0] if len(vals) > 1 else None),
        "earlierVsRecent": compare(_avg(recent), _avg(earlier) if earlier else None, earlierCount=len(earlier), recentCount=len(recent)),
        "best": max(vals), "worst": min(vals),
    }


def split_by(rows: List[dict], start: Optional[str], key) -> Dict[str, List[dict]]:
    if not start:
        return {"before": [], "after": rows}
    at = _ts(start)
    return {"before": [r for r in rows if key(r) and _ts(key(r)) < at], "after": [r for r in rows if not key(r) or _ts(key(r)) >= at]}
