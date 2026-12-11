"""Selection-rate fairness analysis (ED-21). Pure functions: rows in, report out.

Definitions, stated so the numbers can be audited:
- Pool: students who applied to at least one drive, plus anyone already placed. Students who never applied
  were never at risk of selection, so they are not in the denominator (they are counted as `enrolled`).
- Selected: reached Shortlisted / Interviewing / Offered / Joined, or is placed.
- Selection rate = selected / pool. Reference group = the non-suppressed group with the highest selection rate.
- Impact ratio = group rate / reference rate (four-fifths rule: below 0.80 is flagged for human review).
- A group is suppressed when its pool is smaller than FAIRNESS_MIN_GROUP (default 5). Suppressed groups show no
  ratio, are never flagged and are never the reference.
- If the reference rate is 0 nobody was selected, so no ratio is computed.
- Significance: two-sided Fisher exact test of the group against the reference group. A flagged group that is not
  significant is labelled as possibly chance, but it is still sent to review: the policy threshold is the ratio.
- Offer tier: among placed students only, the share whose package is at or above the median placed package.
"""
import math
import os
from typing import Any, Dict, List, Optional

SELECTED_STAGES = ("Shortlisted", "Interviewing", "Offered", "Joined")
RATIO_THRESHOLD = 0.8
DIMENSIONS = (("gender", "Gender", "gender"), ("category", "Category", "category"), ("branch", "Branch", "branch"))
UNRECORDED = "Not recorded"


def min_group() -> int:
    try:
        return max(2, int(os.getenv("FAIRNESS_MIN_GROUP", "5")))
    except ValueError:
        return 5


def fisher_p(a: int, b: int, c: int, d: int) -> float:
    """Two-sided Fisher exact p for [[a, b], [c, d]] (a,b = selected/not in group; c,d = selected/not in reference)."""
    n1, n2, k = a + b, c + d, a + c
    n = n1 + n2
    if n == 0:
        return 1.0

    def prob(x: int) -> float:
        return math.comb(n1, x) * math.comb(n2, k - x) / math.comb(n, k)

    observed = prob(a)
    lo, hi = max(0, k - n2), min(n1, k)
    return min(1.0, sum(p for p in (prob(x) for x in range(lo, hi + 1)) if p <= observed * (1 + 1e-9)))


def _groups(rows: List[Dict[str, Any]], field: str, flag, minimum: int, outcome_label: str, threshold: float = RATIO_THRESHOLD) -> List[Dict[str, Any]]:
    """rows: pool entries. `flag(row)` -> (in_denominator, is_success)."""
    acc: Dict[str, Dict[str, int]] = {}
    for r in rows:
        key = (str(r.get(field) or "").strip()) or UNRECORDED
        e = acc.setdefault(key, {"n": 0, "ok": 0, "enrolled": r.get("_enrolled", 0)})
        denom, ok = flag(r)
        if denom:
            e["n"] += 1
            e["ok"] += 1 if ok else 0
    out = []
    for key, e in acc.items():
        n, ok = e["n"], e["ok"]
        suppressed = n < minimum
        out.append({"group": key, "n": n, "selected": ok, "rate": (ok / n) if n else 0.0, "suppressed": suppressed})
    usable = [g for g in out if not g["suppressed"] and g["group"] != UNRECORDED]
    ref = max(usable, key=lambda g: (g["rate"], g["n"]), default=None)
    result = []
    for g in sorted(out, key=lambda g: (-g["n"], g["group"])):
        ratio: Optional[float] = None
        p = None
        flagged = False
        note = None
        if g["suppressed"]:
            note = f"Only {g['n']} student(s) in the pool; at least {minimum} are needed before a ratio is shown."
        elif g["group"] == UNRECORDED:
            note = "This value is missing on the student profiles, so it is shown but never compared."
        elif ref is None:
            note = "No group is large enough to act as a reference."
        elif ref["rate"] == 0:
            note = f"No group has any {outcome_label}, so there is nothing to compare against."
        else:
            ratio = round(g["rate"] / ref["rate"], 2)
            if g["group"] != ref["group"]:
                p = round(fisher_p(g["selected"], g["n"] - g["selected"], ref["selected"], ref["n"] - ref["selected"]), 4)
            flagged = ratio < threshold
            if flagged:
                note = (f"{outcome_label.capitalize()} rate {round(g['rate'] * 100, 1)}% is {ratio} of the reference group "
                        f"'{ref['group']}' ({round(ref['rate'] * 100, 1)}%)."
                        + (" The gap is statistically significant (p<0.05)." if p is not None and p < 0.05
                           else " The gap could be chance at this sample size (p>=0.05), but it is below the policy threshold."))
        result.append({**g, "rate": round(g["rate"] * 100, 1), "referenceGroup": ref["group"] if ref else None,
                       "referenceRate": round(ref["rate"] * 100, 1) if ref else None, "impactRatio": ratio, "pValue": p,
                       "significant": (p is not None and p < 0.05), "flagged": flagged, "note": note})
    return result


def _view(g: Dict[str, Any]) -> Dict[str, Any]:
    """Shape used by the portals (keeps the earlier field names)."""
    return {"group": g["group"], "total": g["n"], "sampleSize": g["n"], "shortlisted": g["selected"], "selectionRate": g["rate"],
            "placed": g.get("placed", g["selected"]), "placementRate": g.get("placementRate", g["rate"]), "suppressed": g["suppressed"],
            "suppressionReason": g["note"] if g["suppressed"] else None, "referenceGroup": g["referenceGroup"] or "N/A",
            "referenceRate": g["referenceRate"] if g["referenceRate"] is not None else 0.0, "impactRatio": g["impactRatio"],
            "pValue": g["pValue"], "significant": g["significant"], "flagged": g["flagged"],
            "warningText": g["note"] if g["flagged"] else None, "note": g["note"]}


def compute(students: List[Dict[str, Any]], applications: List[Dict[str, Any]], minimum: Optional[int] = None, threshold: float = RATIO_THRESHOLD) -> Dict[str, Any]:
    minimum = minimum or min_group()
    selected_ids = {a["student_id"] for a in applications if a.get("stage") in SELECTED_STAGES}
    applied_ids = {a["student_id"] for a in applications}
    pool = []
    for s in students:
        placed = s.get("placement_status") == "placed"
        if s["id"] in applied_ids or placed:
            pool.append({**s, "_selected": s["id"] in selected_ids or placed, "_placed": placed})

    dims: Dict[str, List[Dict[str, Any]]] = {}
    for key, _label, field in DIMENSIONS:
        gs = _groups(pool, field, lambda r: (True, r["_selected"]), minimum, "selection", threshold)
        # placement rate per group, from the same pool
        placed_by: Dict[str, int] = {}
        for r in pool:
            if r["_placed"]:
                k = (str(r.get(field) or "").strip()) or UNRECORDED
                placed_by[k] = placed_by.get(k, 0) + 1
        for g in gs:
            g["placed"] = placed_by.get(g["group"], 0)
            g["placementRate"] = round(g["placed"] / g["n"] * 100, 1) if g["n"] else 0.0
        dims[key] = gs

    placed_rows = [r for r in pool if r["_placed"]]
    pk = sorted(float(r.get("placed_package_lpa") or 0) for r in placed_rows)
    median = pk[len(pk) // 2] if len(pk) % 2 else ((pk[len(pk) // 2 - 1] + pk[len(pk) // 2]) / 2 if pk else 0.0)
    tier_rows = [{**r, "_high": float(r.get("placed_package_lpa") or 0) >= median} for r in placed_rows]
    tier_dims = {}
    for key, _label, field in DIMENSIONS:
        tier_dims[key] = _groups(tier_rows, field, lambda r: (True, r["_high"]), minimum, "above-median-package", threshold)
    # Offer tier is reported for each attribute; the portal shows gender and category, the review flow sees all.
    flat_tier = [dict(g, dimension=k) for k, gs in tier_dims.items() for g in gs]

    flat = [dict(g, dimension=k) for k, gs in dims.items() for g in gs]
    flagged_all = [g for g in flat + flat_tier if g["flagged"]]
    return {
        "sampleSize": len(students), "poolSize": len(pool), "notInPool": len(students) - len(pool), "minGroupSize": minimum,
        "measuredOutcome": "Selected (shortlisted or better) / students who applied or were placed",
        "timePeriod": "Current academic year, all drives to date",
        "formulaExplanation": ("Impact ratio = group selection rate / selection rate of the highest non-suppressed group (the reference). "
                               f"Ratios below {threshold} go to human review (four-fifths rule). Groups with fewer than {minimum} students in the pool "
                               "are suppressed and never flagged. The denominator is students who applied or were placed, not everyone enrolled. "
                               "A Fisher exact test shows whether a gap could be chance."),
        "disparityWarning": bool(flagged_all),
        "byGender": [_view(g) for g in dims["gender"]], "byCategory": [_view(g) for g in dims["category"]],
        "byBranch": [_view(g) for g in dims["branch"]],
        "byOfferTier": {"medianPackageLpa": round(median, 2), "placedStudents": len(placed_rows),
                        "definition": "Among placed students: share with a package at or above the median placed package.",
                        "byGender": [_view(g) for g in tier_dims["gender"]], "byCategory": [_view(g) for g in tier_dims["category"]],
                        "byBranch": [_view(g) for g in tier_dims["branch"]]},
        "flagged": [{"dimension": g["dimension"], "group": g["group"], "referenceGroup": g["referenceGroup"], "impactRatio": g["impactRatio"],
                     "n": g["n"], "rate": g["rate"], "referenceRate": g["referenceRate"], "pValue": g["pValue"], "significant": g["significant"],
                     "note": g["note"], "outcome": "offer_tier" if g in flat_tier else "selection"} for g in flagged_all],
    }
