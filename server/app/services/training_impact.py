"""Training recommendations and measured gains (ED-08).

Recommendations come from the same measured gap the JD profiler reports (demand in recent job descriptions against the cohort's live
Verified skills). Nothing is recommended without postings to measure demand from.

Gains compare each enrolled student with their own situation on the enrolment date, and with students NOT enrolled over the same
period, so ordinary progress is not credited to the programme:
  * skill gain: of the students who did not hold a live Verified skill at enrolment, the share who hold one now with a verification date
    after the enrolment day (same-day counts as 'before'). The date used is the latest verification on record, so a re-verification
    can move a skill into 'after'.
  * shortlisting: share of a student's applications that reached Shortlisted or beyond, for applications made before vs after enrolment.
A group under MIN_N people or applications is reported as 'insufficient data', not as a percentage. This is an association, not proof
that the programme caused the change.
"""
from datetime import date
from typing import Any, Dict, List, Optional

from ..db import query_all, query_one
from . import jd_profile

MIN_N = 5
ADVANCED = ("Shortlisted", "Interviewing", "Offered", "Joined")


def _day(v: Any) -> Optional[str]:
    return str(v)[:10] if v else None


def matches(area: Optional[str], skill: str) -> bool:
    a, s = (area or "").strip().lower(), skill.strip().lower()
    return bool(a and s) and (s in a or a in s)


def _live_verified_on(sk: Dict[str, Any], day: Optional[str]) -> bool:
    """Did the student hold this skill, verified, on `day`?"""
    return sk.get("state") in ("Verified", "Expired") and bool(sk.get("verified_at")) and _day(sk["verified_at"]) <= (day or "0000")


def _now_live(sk: Optional[Dict[str, Any]], today: str) -> bool:
    return bool(sk) and sk.get("state") == "Verified" and (not sk.get("expires_at") or _day(sk["expires_at"]) >= today)


def recommendations(college_id: int, days: int = 90) -> Dict[str, Any]:
    prof = jd_profile.build_profile(college_id, days)
    programmes = query_all("SELECT id, title, skill_area, status, participants_count FROM mentor_training_programmes WHERE college_id = $1 AND status IN ('planned','active')", [college_id])
    students = query_all("SELECT sp.id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status = 'active'", [college_id])
    skills = query_all("SELECT student_id, LOWER(name) AS name, state, expires_at FROM skills WHERE college_id = $1", [college_id])
    today = date.today().isoformat()
    items = []
    for r in prof["skills"]:
        if r["gapPts"] is None or r["gapPts"] <= 0:
            continue
        have = {s["student_id"] for s in skills if s["name"] == r["skill"].lower() and _now_live(s, today)}
        lacking = [s["id"] for s in students if s["id"] not in have]
        existing = [p for p in programmes if matches(p["skill_area"], r["skill"])]
        items.append({"skill": r["skill"], "demandPct": r["demandPct"], "cohortVerifiedPct": r["cohortVerifiedPct"], "gapPts": r["gapPts"], "trend": r["trend"],
                      "studentsLacking": len(lacking), "candidateStudentIds": lacking[:50], "existingProgrammes": existing,
                      "action": (f"Enrol the {len(lacking)} students without a verified {r['skill']} in \"{existing[0]['title']}\"." if existing
                                 else f"No active programme covers {r['skill']}. Start one for the {len(lacking)} students without it."),
                      "priority": round(r["gapPts"] * (len(lacking) / max(1, len(students))), 1)})
    items.sort(key=lambda x: (-x["priority"], x["skill"]))
    note = prof["notes"][0] if prof["notes"] and not prof["skills"] else None
    return {"generatedAt": prof["generatedAt"], "basis": prof["method"], "windowDays": days, "postingsConsidered": prof["currentWindow"]["postings"],
            "items": items, "notes": prof["notes"], "insufficientData": not prof["skills"], "reason": note}


def _rate(num: int, den: int) -> Dict[str, Any]:
    if den < MIN_N:
        return {"n": den, "gained": num, "pct": None, "note": f"insufficient data (fewer than {MIN_N})"}
    return {"n": den, "gained": num, "pct": round(num * 100 / den, 1), "note": None}


def impact(college_id: int, programme_id: int) -> Optional[Dict[str, Any]]:
    prog = query_one("SELECT * FROM mentor_training_programmes WHERE id = $1 AND college_id = $2", [programme_id, college_id])
    if not prog:
        return None
    area = prog.get("skill_area") or ""
    enrol = [e for e in query_all("SELECT * FROM mentor_programme_enrollments WHERE programme_id = $1 AND status <> 'dropped'", [programme_id])]
    base = {"programme": {"id": prog["id"], "title": prog["title"], "skillArea": area}, "enrolled": len(enrol),
            "caveat": "This compares enrolled students with similar students who were not enrolled. It shows association, not proof that the programme caused the change."}
    if not area.strip():
        return {**base, "skillGain": None, "shortlisting": None, "reason": "This programme has no skill area, so there is no skill to measure."}
    if not enrol:
        return {**base, "skillGain": None, "shortlisting": None, "reason": "Nobody is enrolled yet."}
    today = date.today().isoformat()
    since = min(_day(e["created_at"]) for e in enrol)
    enrol_day = {e["student_id"]: _day(e["created_at"]) for e in enrol}
    students = query_all("SELECT sp.id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status = 'active'", [college_id])
    skills = [k for k in query_all("SELECT * FROM skills WHERE college_id = $1", [college_id]) if matches(area, k["name"])]
    by_student: Dict[int, List[Dict[str, Any]]] = {}
    for k in skills:
        by_student.setdefault(k["student_id"], []).append(k)

    def gain_for(sid: int, day: str) -> Optional[bool]:
        mine = by_student.get(sid, [])
        if any(_live_verified_on(k, day) for k in mine):
            return None                                            # already held it at the start: cannot gain it
        return any(_now_live(k, today) and _day(k.get("verified_at")) and _day(k["verified_at"]) > day for k in mine)

    def tally(ids, day_of):
        res = [gain_for(sid, day_of(sid)) for sid in ids]
        eligible = [r for r in res if r is not None]
        return _rate(sum(1 for r in eligible if r), len(eligible)), len(res) - len(eligible)
    e_rate, e_already = tally(list(enrol_day), lambda s: enrol_day[s])
    others = [s["id"] for s in students if s["id"] not in enrol_day]
    c_rate, c_already = tally(others, lambda s: since)
    diff = round(e_rate["pct"] - c_rate["pct"], 1) if e_rate["pct"] is not None and c_rate["pct"] is not None else None
    skill_gain = {"measuredFrom": since, "enrolled": {**e_rate, "alreadyHeldAtEnrolment": e_already}, "notEnrolled": {**c_rate, "alreadyHeldAtStart": c_already},
                  "differencePts": diff, "reading": ("Enrolled students gained a verified skill more often." if diff and diff > 0 else "No advantage over students who were not enrolled." if diff is not None else "Not enough students to compare.")}

    apps = query_all("SELECT student_id, stage, created_at FROM drive_applications WHERE college_id = $1", [college_id])

    def sl(ids, day_of):
        b = [a for a in apps if a["student_id"] in ids and _day(a["created_at"]) <= day_of(a["student_id"])]
        f = [a for a in apps if a["student_id"] in ids and _day(a["created_at"]) > day_of(a["student_id"])]
        rb = _rate(sum(1 for a in b if a["stage"] in ADVANCED), len(b))
        rf = _rate(sum(1 for a in f if a["stage"] in ADVANCED), len(f))
        return {"before": rb, "after": rf, "changePts": round(rf["pct"] - rb["pct"], 1) if rb["pct"] is not None and rf["pct"] is not None else None}
    shortlisting = {"enrolled": sl(set(enrol_day), lambda s: enrol_day[s]), "notEnrolled": sl(set(others), lambda s: since),
                    "unit": "applications that reached Shortlisted or beyond, out of applications made before / after the enrolment date"}
    return {**base, "skillGain": skill_gain, "shortlisting": shortlisting, "reason": None}


def all_impacts(college_id: int) -> List[Dict[str, Any]]:
    return [x for x in (impact(college_id, p["id"]) for p in query_all("SELECT id FROM mentor_training_programmes WHERE college_id = $1 ORDER BY id DESC", [college_id])) if x]
