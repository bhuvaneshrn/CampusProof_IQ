"""Six-month placement at-risk outlook (ED-18).

An explainable, rule-weighted model - NOT a black box and NOT an automatic decision:

  * Inputs are the student's own platform records (readiness, verified skills, mock results, CGPA/backlogs, drive
    activity, task completion, readiness trend). Gender, category and other protected attributes are never inputs.
  * Every factor reports the value used, where it came from and how many points it added, so a reviewer can see why.
  * Missing inputs are excluded (not guessed) and lower the confidence. Low confidence is shown as "insufficient data",
    never as a risk label.
  * The output is only ever a SUGGESTION for staff. Nothing here changes placement status, eligibility or candidacy; a
    human reviews each flag (see routes/risk_routes.py) and the review is written to the audit chain.
  * The probability is the model's estimate that the student is still unplaced at the horizon. It is a hand-set prior:
    `calibration_report` checks it against the cohort and says plainly when there is too little data to trust it.
"""
import math
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

MODEL_VERSION = "risk-prior-1.0"
HORIZON_MONTHS = 6
BIAS = -2.2
FLAG_THRESHOLD = 0.5            # suggested flag at or above this probability
BANDS = ((0.65, "high"), (0.5, "elevated"), (0.3, "moderate"), (0.0, "low"))
MIN_CONFIDENCE_TO_LABEL = 0.55   # below this the student is "insufficient data", not a risk band
CALIBRATION_MIN_N = 30
CALIBRATION_MIN_PER_BAND = 5
MIN_GROUP_FOR_FAIRNESS = 5


def _clamp(x: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, x))


def _logistic(z: float) -> float:
    return 1.0 / (1.0 + math.exp(-z))


def _band(p: float) -> str:
    for floor, name in BANDS:
        if p >= floor:
            return name
    return "low"


def _f(value: Any) -> Optional[float]:
    try:
        return None if value is None else float(value)
    except (TypeError, ValueError):
        return None


def graduation_date(batch_year: Any) -> Optional[datetime]:
    try:
        return datetime(int(str(batch_year)[:4]), 6, 30, tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def score_student(student: dict, skills: List[dict], mock_pcts: List[float], snapshots: List[dict],
                  applications: List[dict], now: Optional[datetime] = None) -> Dict[str, Any]:
    """student: student_profiles row. mock_pcts: oldest->newest attempt percentages. snapshots: progress_snapshots oldest->newest.
    Returns the full explanation; `factors` lists every input with its status (used / missing)."""
    now = now or datetime.now(timezone.utc)
    factors: List[Dict[str, Any]] = []

    def add(key, label, weight, deficit, value_text, source, why):
        factors.append({"key": key, "label": label, "weight": weight, "used": deficit is not None,
                        "deficit": None if deficit is None else round(deficit, 3),
                        "points": None if deficit is None else round(weight * deficit, 2),
                        "value": value_text, "source": source, "why": why})

    readiness = _f(student.get("readiness_score"))
    add("readiness", "Readiness score", 2.4, None if readiness is None else _clamp((70 - readiness) / 70),
        "not recorded" if readiness is None else f"{readiness:g}/100", "student_profiles.readiness_score",
        "Target is 70 or more; the further below, the more points.")

    verified = sum(1 for s in skills if s.get("state") == "Verified")
    add("verified_skills", "Officer/mentor-verified skills", 1.2, _clamp((3 - verified) / 3),
        f"{verified} verified", "skills.state = Verified", "Target is 3 or more verified skills.")

    recent = mock_pcts[-3:]
    avg = sum(recent) / len(recent) if recent else None
    add("mock_average", "Recent mock-drive average", 1.6, None if avg is None else _clamp((60 - avg) / 60),
        "no mock attempts" if avg is None else f"{avg:.0f}% over last {len(recent)} attempt(s)", "mock_attempts",
        "Target is 60% or more.")

    if len(mock_pcts) >= 2:
        delta = mock_pcts[-1] - mock_pcts[0]
        add("mock_trend", "Mock score trend", 0.6, _clamp(-delta / 30), f"{delta:+.0f} points first->latest", "mock_attempts",
            "Falling scores add points; improving scores add none.")
    else:
        add("mock_trend", "Mock score trend", 0.6, None, "needs two attempts", "mock_attempts", "Needs at least two mock attempts.")

    cgpa = _f(student.get("cgpa"))
    add("cgpa", "CGPA", 0.8, None if not cgpa else _clamp((7 - cgpa) / 3),
        "not recorded" if not cgpa else f"{cgpa:g}", "student_profiles.cgpa", "Target is 7.0 or more.")

    backlogs = student.get("backlogs")
    add("backlogs", "Active backlogs", 1.0, None if backlogs is None else _clamp(min(int(backlogs or 0), 3) / 3),
        "not recorded" if backlogs is None else str(int(backlogs or 0)), "student_profiles.backlogs", "Each backlog adds points, up to 3.")

    n_apps = len(applications)
    add("drive_activity", "Placement-drive participation", 0.7, 1.0 if n_apps == 0 else (0.5 if n_apps == 1 else 0.0),
        f"{n_apps} drive application(s)", "drive_applications", "No applications adds the most points.")

    task_pct = _f(snapshots[-1].get("task_completion_pct")) if snapshots else None
    add("task_completion", "Learning-task completion", 0.6, None if task_pct is None else _clamp((60 - task_pct) / 60),
        "no snapshot" if task_pct is None else f"{task_pct:.0f}%", "progress_snapshots.task_completion_pct", "Target is 60% or more.")

    rd = [_f(s.get("readiness")) for s in snapshots if _f(s.get("readiness")) is not None]
    if len(rd) >= 2:
        d = rd[-1] - rd[0]
        add("readiness_trend", "Readiness trend", 0.5, _clamp(-d / 15), f"{d:+.0f} points since first snapshot", "progress_snapshots",
            "A falling readiness score adds points.")
    else:
        add("readiness_trend", "Readiness trend", 0.5, None, "needs two snapshots", "progress_snapshots", "Needs at least two snapshots.")

    total_w = sum(f["weight"] for f in factors)
    used_w = sum(f["weight"] for f in factors if f["used"])
    confidence = round(used_w / total_w, 2) if total_w else 0.0
    logit = BIAS + sum(f["points"] for f in factors if f["used"])
    prob = round(_logistic(logit), 3)

    grad = graduation_date(student.get("batch_year"))
    months_left = None if grad is None else round((grad - now).days / 30.4, 1)
    horizon_end = (now + timedelta(days=int(HORIZON_MONTHS * 30.4))).date().isoformat()
    sufficient = confidence >= MIN_CONFIDENCE_TO_LABEL
    band = _band(prob)
    return {
        "probabilityUnplaced": prob, "band": band if sufficient else "insufficient_data",
        "suggestedFlag": bool(sufficient and prob >= FLAG_THRESHOLD),
        "confidence": confidence,
        "confidenceLabel": "high" if confidence >= 0.8 else "medium" if confidence >= MIN_CONFIDENCE_TO_LABEL else "low",
        "horizonMonths": HORIZON_MONTHS, "horizonEnds": horizon_end, "monthsToGraduation": months_left,
        "factors": factors, "modelVersion": MODEL_VERSION, "computedAt": now.replace(microsecond=0).isoformat(),
        "topReasons": [f"{f['label']}: {f['value']}" for f in sorted((f for f in factors if f["used"]), key=lambda f: -f["points"])[:3]
                       if f["points"] >= 0.3],
    }


def calibration_report(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    """rows: [{probabilityUnplaced, placed(bool)}] for the whole cohort. Compares predicted risk with the observed unplaced rate.
    This is concurrent validity on current outcomes, not a prospective six-month test, and says so."""
    n = len(rows)
    bands: Dict[str, Dict[str, Any]] = {}
    for name in ("low", "moderate", "elevated", "high"):
        sel = [r for r in rows if _band(r["probabilityUnplaced"]) == name]
        bands[name] = {"n": len(sel),
                       "meanPredicted": round(sum(r["probabilityUnplaced"] for r in sel) / len(sel), 3) if sel else None,
                       "observedUnplaced": round(sum(1 for r in sel if not r["placed"]) / len(sel), 3) if sel else None}
    enough = n >= CALIBRATION_MIN_N and sum(1 for b in bands.values() if b["n"] >= CALIBRATION_MIN_PER_BAND) >= 2
    return {"status": "checked" if enough else "uncalibrated", "n": n, "bands": bands, "method": "concurrent (current placement status), not prospective",
            "note": ("Predicted and observed rates are shown side by side; treat large gaps as a reason to retune the weights."
                     if enough else
                     f"Too little outcome data (need {CALIBRATION_MIN_N}+ students and 2+ populated bands). Probabilities are an uncalibrated prior: "
                     "use the ranking and the reasons, not the absolute percentage.")}


def fairness_report(students: List[Dict[str, Any]]) -> Dict[str, Any]:
    """students: [{gender, category, branch, suggestedFlag}]. Flag rate per group; groups under the minimum size are suppressed."""
    out: Dict[str, Any] = {}
    for attr in ("gender", "category", "branch"):
        groups: Dict[str, List[bool]] = {}
        for s in students:
            groups.setdefault(str(s.get(attr) or "Unspecified"), []).append(bool(s["suggestedFlag"]))
        rows = []
        for name, flags in sorted(groups.items()):
            suppressed = len(flags) < MIN_GROUP_FOR_FAIRNESS
            rows.append({"group": name, "n": len(flags), "suppressed": suppressed,
                         "flagRate": None if suppressed else round(sum(flags) / len(flags), 3)})
        rates = [r["flagRate"] for r in rows if r["flagRate"] is not None]
        ratio = round(max(rates) / min(rates), 2) if len(rates) >= 2 and min(rates) > 0 else None
        out[attr] = {"groups": rows, "maxToMinRatio": ratio, "review": bool(ratio and ratio > 1.25)}
    out["note"] = (f"Groups under {MIN_GROUP_FOR_FAIRNESS} students are suppressed. These attributes are never model inputs; "
                   "the rates only help reviewers spot a pattern worth investigating.")
    return out
