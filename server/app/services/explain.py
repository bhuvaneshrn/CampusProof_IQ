"""One shape for "why am I seeing this?" on every score and recommendation (ED-19).

An explanation says, in plain language, why the item exists, which recorded facts drove it, how far it can be trusted
and what kind of reasoning produced it. Confidence here is stated honestly:
  * "data"  - how complete and definitive the records behind a rule are (not a probability of being right),
  * "match" - how much of the student's need an option covers,
  * "model" - a calibrated model probability (see the at-risk outlook).
"""
from typing import Any, Dict, List, Optional

BASES = ("rule", "match", "model", "ai")
MEANINGS = {
    "data": "How complete and definitive the recorded data behind this is. It is not a probability that the advice is right.",
    "match": "How much of the student's recorded need this option covers.",
    "model": "Model probability from the documented formula; see its calibration notes.",
    "ai": "An AI estimate. It is advisory and a person decides.",
}


def label(value: float) -> str:
    return "high" if value >= 0.75 else "medium" if value >= 0.5 else "low"


def confidence(value: float, kind: str = "data") -> Dict[str, Any]:
    value = max(0.0, min(1.0, float(value)))
    return {"value": round(value, 2), "label": label(value), "kind": kind, "meaning": MEANINGS[kind]}


def explanation(why: str, factors: List[Dict[str, Any]], conf: Dict[str, Any], basis: str = "rule", sources: Optional[List[str]] = None) -> Dict[str, Any]:
    return {"why": why, "factors": factors, "confidence": conf, "basis": basis, "sources": sources or []}


def factor(name: str, value: Any, effect: str = "") -> Dict[str, Any]:
    return {"name": name, "value": str(value), "effect": effect}


def problems(e: Any) -> List[str]:
    """What is missing from an explanation; empty means it is complete. Used by tests over every producer."""
    if not isinstance(e, dict):
        return ["no explanation"]
    out = []
    if len(str(e.get("why") or "").strip()) < 15:
        out.append("why is missing or too short")
    if not e.get("factors") or any(not f.get("name") or f.get("value") in (None, "") for f in e["factors"]):
        out.append("factors are missing or incomplete")
    c = e.get("confidence") or {}
    if not isinstance(c.get("value"), (int, float)) or c.get("label") not in ("high", "medium", "low") or c.get("kind") not in MEANINGS:
        out.append("confidence is missing or malformed")
    if e.get("basis") not in BASES:
        out.append("basis is missing")
    return out


def skill_confidence_explanation(sk: Dict[str, Any], evidence_count: int, verified_evidence: int) -> Dict[str, Any]:
    """Why this skill shows the evidence confidence it does."""
    state, conf = sk.get("state") or "Claimed", int(sk.get("confidence") or 0)
    factors = [factor("Status", state, {"Verified": "set by an authorised reviewer", "Evidence-linked": "backed by submitted evidence, not yet reviewed",
                                        "Observed": "inferred by the system", "Claimed": "declared by the student only", "Expired": "verification lapsed"}.get(state, "")),
               factor("Source", sk.get("source") or "Self-declared"), factor("Linked evidence", f"{evidence_count} item(s), {verified_evidence} verified")]
    if state == "Verified":
        factors.append(factor("Verified by", f"{sk.get('verified_by') or 'a reviewer'}{(' on ' + str(sk['verified_at'])) if sk.get('verified_at') else ''}"))
    why = {"Verified": f"A reviewer verified this skill, so it counts toward readiness and eligibility. The {conf}% shown is the evidence strength recorded at verification.",
           "Evidence-linked": f"Evidence is attached ({evidence_count} item(s)) but no reviewer has verified it yet, so it counts only partly. Evidence strength is estimated at {conf}%.",
           "Observed": f"The system noticed this skill in your work but nobody has verified it, so it is not counted as verified. Estimated at {conf}%.",
           "Expired": "Its verification has expired. Submit fresh evidence to restore it.",
           }.get(state, f"You declared this skill. Nothing has been verified, so it carries little weight ({conf}%).")
    return explanation(why, factors, confidence(conf / 100.0 if state != "Expired" else 0.2, "data"), "rule" if state == "Verified" else "ai" if state == "Observed" else "rule")
