"""Officer question banks for mock drives: validation, provenance and review state (ED-10).

Every question carries `origin` ("officer" for hand-written, "generated" for system/AI drafted) and, once an officer has
looked at it, `reviewedBy` / `reviewedAt`. A drive containing generated questions cannot reach students until each of
them has been reviewed (or replaced). Nothing here calls an AI; it only validates and records.
"""
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

SECTIONS = {
    "aptitude": "aptitude_questions_json",
    "machine": "machine_questions_json",
    "coding": "coding_questions_json",
    "interview": "interview_questions_json",
}
MAX_QUESTIONS = 200
META = ("origin", "reviewedBy", "reviewedAt")


def _text(q: dict, *keys: str) -> str:
    for k in keys:
        if str(q.get(k) or "").strip():
            return str(q[k]).strip()
    return ""


def validate_mcq(q: Any, label: str, n: int) -> dict:
    if not isinstance(q, dict):
        raise ValueError(f"{label} question {n} is malformed.")
    text = _text(q, "q", "question")
    opts = [str(o).strip() for o in (q.get("options") or [])]
    if not text:
        raise ValueError(f"{label} question {n} has no question text.")
    if len(opts) < 2 or any(not o for o in opts):
        raise ValueError(f"{label} question {n} needs at least two non-blank options.")
    if len({o.lower() for o in opts}) != len(opts):
        raise ValueError(f"{label} question {n} has duplicate options.")
    try:
        ans = int(q.get("ans"))
    except (TypeError, ValueError):
        raise ValueError(f"{label} question {n} has no valid correct answer.")
    if not 0 <= ans < len(opts):
        raise ValueError(f"{label} question {n}: correct answer {'ABCDEF'[ans] if 0 <= ans < 6 else ans} does not exist (only {len(opts)} options).")
    return {**q, "q": text, "options": opts, "ans": ans}


def _validate_task(q: Any, label: str, n: int, need_cases: bool) -> dict:
    if not isinstance(q, dict):
        raise ValueError(f"{label} task {n} is malformed.")
    title, prompt = _text(q, "title"), _text(q, "prompt", "description", "statement")
    if not title:
        raise ValueError(f"{label} task {n} needs a title.")
    if not prompt:
        raise ValueError(f"{label} task {n} needs a problem statement.")
    try:
        marks = int(q.get("marks") if q.get("marks") not in (None, "") else 10)
    except (TypeError, ValueError):
        raise ValueError(f"{label} task {n}: marks must be a whole number.")
    if not 1 <= marks <= 50:
        raise ValueError(f"{label} task {n}: marks must be between 1 and 50.")
    cases = q.get("testCases")
    if cases is not None:
        if not isinstance(cases, list) or any(not isinstance(c, dict) or "input" not in c or "expected" not in c for c in cases):
            raise ValueError(f"{label} task {n}: each test case needs an input and an expected output.")
    elif need_cases and not (q.get("expectedKeywords") or []):
        pass   # allowed: scored by keyword heuristic and labelled as such in the report
    kws = q.get("expectedKeywords")
    if kws is not None and (not isinstance(kws, list) or any(not str(k).strip() for k in kws)):
        raise ValueError(f"{label} task {n}: expectedKeywords must be a list of non-blank words.")
    return {**q, "title": title, "prompt": prompt, "marks": marks}


def validate_question(section: str, q: Any, n: int) -> dict:
    label = section.capitalize()
    if section == "aptitude":
        return validate_mcq(q, label, n)
    if section == "machine":
        return validate_mcq(q, label, n) if isinstance(q, dict) and "options" in q else _validate_task(q, label, n, False)
    if section == "coding":
        return _validate_task(q, label, n, True)
    if section == "interview":
        if isinstance(q, str):
            q = {"question": q}
        if not isinstance(q, dict) or not _text(q, "question", "prompt"):
            raise ValueError(f"Interview question {n} has no question text.")
        return {**q, "question": _text(q, "question", "prompt")}
    raise ValueError(f"Unknown section '{section}'.")


def validate_list(section: str, items: Any) -> List[dict]:
    if not isinstance(items, list):
        raise ValueError("questions must be a list.")
    if len(items) > MAX_QUESTIONS:
        raise ValueError(f"At most {MAX_QUESTIONS} questions per section.")
    return [validate_question(section, q, i + 1) for i, q in enumerate(items)]


def keep_valid(section: str, items: Any) -> Tuple[List[dict], int]:
    """For drafted content: keep the questions that pass validation and report how many were dropped."""
    good, dropped = [], 0
    for i, q in enumerate(items if isinstance(items, list) else []):
        try:
            good.append(validate_question(section, q, i + 1))
        except ValueError:
            dropped += 1
    return good, dropped


def tag(items: List[dict], origin: str) -> List[dict]:
    return [{**q, "origin": q.get("origin") or origin} for q in items]


def signature(q: dict) -> str:
    return repr({k: v for k, v in sorted(q.items()) if k not in META})


def needs_review(q: dict) -> bool:
    return q.get("origin") == "generated" and not q.get("reviewedBy")


def review_summary(banks: Dict[str, List[dict]]) -> Dict[str, Any]:
    by = {s: sum(1 for q in qs if needs_review(q)) for s, qs in banks.items()}
    return {"unreviewed": sum(by.values()), "bySection": by, "total": sum(len(q) for q in banks.values()),
            "generated": sum(1 for qs in banks.values() for q in qs if q.get("origin") == "generated")}


def mark_reviewed(q: dict, user: dict) -> dict:
    return {**q, "reviewedBy": user.get("name") or "Officer", "reviewedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat()}


def reconcile(section: str, stored: List[dict], incoming: List[dict], user: dict) -> List[dict]:
    """Questions that match a stored one keep its provenance; changed or new ones are officer-authored and reviewed by the editor."""
    known = {signature(q): q for q in stored}
    out = []
    for q in incoming:
        old = known.get(signature(q))
        out.append({**q, **{k: old[k] for k in META if old and k in old}} if old else mark_reviewed({**{k: v for k, v in q.items() if k not in META}, "origin": "officer"}, user))
    return out


def public_question(section: str, q: dict) -> dict:
    """What a student may see: no answer key, explanation, hidden tests or review metadata."""
    return {k: v for k, v in q.items() if k not in ("ans", "explanation", "testCases", "expectedKeywords", *META)}
