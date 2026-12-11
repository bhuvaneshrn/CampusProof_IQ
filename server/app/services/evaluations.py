"""Building blocks for the mentor's technical evaluations: walkthrough / viva attempts, the detailed review of a mock
assessment attempt, and interview rubric reports.

The automated (machine / AI) results of an assessment are read from the attempt row and never written here; the
mentor's marks live in their own tables so both stay visible side by side.
"""
import re
from typing import Any, Dict, List, Optional

from ..db import safe_json_parse

TREND_TOLERANCE = 3.0  # percentage points either way still counts as "consistent"
TREND_LABELS = {"improved": "Improved", "declined": "Declined", "consistent": "Consistent", "first": "First attempt"}

VIVA_OUTCOMES = {"passed": "Passed", "follow_up": "Follow-up attempt needed", "not_competent": "Not yet competent"}
VIVA_STATUS_LABELS = {
    "pending": "Requested (unscheduled)",
    "scheduled": "Scheduled",
    "completed": "Completed",
    "follow_up": "Follow-up needed",
    "rejected": "Not yet competent",
    "cancelled": "Cancelled",
}
VIVA_OPEN = ("pending", "scheduled")

FINAL_RESULTS = ("Pass", "Pass with improvement plan", "Fail")

INTERVIEW_CRITERIA = [
    {"key": "communication", "label": "Communication", "hint": "Clarity, structure and listening."},
    {"key": "technical_knowledge", "label": "Technical knowledge", "hint": "Depth and accuracy of concepts."},
    {"key": "problem_solving", "label": "Problem-solving", "hint": "Breaking down a problem and reasoning to a solution."},
    {"key": "coding_ability", "label": "Coding ability", "hint": "Writing and reasoning about working code."},
    {"key": "project_explanation", "label": "Project explanation", "hint": "Explaining own projects, decisions and trade-offs."},
    {"key": "confidence_presentation", "label": "Confidence & presentation", "hint": "Composure, body language, professionalism."},
]
INTERVIEW_SCALE = 10
READINESS_LEVELS = ("Interview ready", "Nearly ready", "Needs more practice", "Not ready")
INTERVIEW_SOURCES = ("interview_submission", "mock_attempt", "live")


def pct(score: Any, total: Any) -> Optional[float]:
    try:
        score, total = float(score), float(total)
    except (TypeError, ValueError):
        return None
    return round(score * 100 / total, 1) if total > 0 else None


def trend(current: Optional[float], previous: Optional[float]) -> str:
    if previous is None or current is None:
        return "first"
    delta = current - previous
    if delta >= TREND_TOLERANCE:
        return "improved"
    if delta <= -TREND_TOLERANCE:
        return "declined"
    return "consistent"


def delta(current: Optional[float], previous: Optional[float]) -> Optional[float]:
    if current is None or previous is None:
        return None
    return round(current - previous, 1)


def _num(v: Any) -> Optional[float]:
    try:
        return round(float(v), 2)
    except (TypeError, ValueError):
        return None


def _list(v: Any) -> list:
    v = safe_json_parse(v, []) if isinstance(v, str) else v
    return v if isinstance(v, list) else []


def _dict(v: Any) -> dict:
    v = safe_json_parse(v, {}) if isinstance(v, str) else v
    return v if isinstance(v, dict) else {}


# ----------------------------------------------------------------------------------------------------------------
# viva subjects
# ----------------------------------------------------------------------------------------------------------------
def subject_key(source_type: Optional[str], source_id: Any, artifact_url: Optional[str], title: str) -> str:
    """Groups attempts at the same project / submission so improvement can be tracked across sessions."""
    if source_type and source_type != "github" and source_id:
        return f"{source_type}:{source_id}"
    if artifact_url:
        url = re.sub(r"(\.git)?/*$", "", artifact_url.strip().lower())
        return "url:" + re.sub(r"^https?://(www\.)?", "", url)
    return "title:" + re.sub(r"\s+", " ", (title or "").strip().lower())


# ----------------------------------------------------------------------------------------------------------------
# mock assessment attempts
# ----------------------------------------------------------------------------------------------------------------
ROUNDS = (
    ("aptitude", "Aptitude", "aptitude_score", "aptitude_total"),
    ("machine", "Machine test", "machine_score", "machine_total"),
    ("coding", "Coding", "coding_score", "coding_total"),
    ("paragraph", "Written answers", "paragraph_score", "paragraph_total"),
    ("interview", "AI interview", "interview_score", "interview_total"),
)


def attempt_answers(attempt: dict) -> dict:
    return _dict(attempt.get("answers_json"))


def _has_coding(attempt: dict) -> bool:
    # coding_total defaults to 30 on rows written before the coding round existed; only count it when it ran.
    if int(attempt.get("coding_total") or 0) <= 0:
        return False
    return bool(_list(attempt.get("coding_submissions_json")) or "coding" in _dict(attempt.get("round_scores_json"))
                or int(attempt.get("coding_score") or 0) > 0)


def machine_rounds(attempt: dict) -> List[dict]:
    out = []
    for key, label, sk, tk in ROUNDS:
        total = int(attempt.get(tk) or 0)
        if total <= 0 or (key == "coding" and not _has_coding(attempt)):
            continue
        score = int(attempt.get(sk) or 0)
        out.append({"key": key, "label": label, "score": score, "total": total, "pct": pct(score, total)})
    return out


def machine_overall(attempt: dict) -> dict:
    rounds = machine_rounds(attempt)
    score = sum(r["score"] for r in rounds)
    total = sum(r["total"] for r in rounds)
    return {"score": score, "total": total, "pct": pct(score, total), "qualified": bool(attempt.get("qualified"))}


def _question_text(q: Any) -> str:
    if isinstance(q, dict):
        return str(q.get("q") or q.get("question") or q.get("prompt") or q.get("title") or "")
    return str(q or "")


def attempt_items(attempt: dict, drive: Optional[dict]) -> List[dict]:
    """Every scorable item of an attempt, with the question, the student's answer / code and the machine mark.

    Questions come from the mock drive, answers from the attempt. A round whose answers were not recorded (older
    attempts) becomes a single whole-round item carrying the round's machine score, so nothing is invented.
    """
    drive = drive or {}
    ans = attempt_answers(attempt)
    rounds = {r["key"]: r for r in machine_rounds(attempt)}
    items: List[dict] = []

    def section_item(key: str, questions: list, note: str):
        r = rounds[key]
        items.append({"key": f"{key}:all", "section": key, "sectionLabel": r["label"], "number": None,
                      "question": "Whole round", "referenceQuestions": [_question_text(q) for q in questions],
                      "answer": None, "maxMarks": r["total"], "machineMarks": r["score"], "note": note})

    if "aptitude" in rounds:
        questions = _list(drive.get("aptitude_questions_json"))
        served = ans.get("servedAptitude")            # per-student set (ED-09); older attempts saw the whole bank
        if isinstance(served, list):
            questions = [questions[j] for j in served if isinstance(j, int) and 0 <= j < len(questions)]
        chosen_map = _dict(ans.get("aptitudeAnswers"))
        if questions and chosen_map:
            per = rounds["aptitude"]["total"] / len(questions)
            for i, q in enumerate(questions):
                q = q if isinstance(q, dict) else {"q": str(q)}
                raw = chosen_map.get(str(i), chosen_map.get(i))
                try:
                    chosen = int(raw) if raw is not None and raw != "" else None
                except (TypeError, ValueError):
                    chosen = None
                options = q.get("options") or []
                correct_idx = q.get("ans")
                correct = chosen is not None and correct_idx is not None and chosen == int(correct_idx)
                items.append({
                    "key": f"aptitude:{i}", "section": "aptitude", "sectionLabel": "Aptitude", "number": i + 1,
                    "question": _question_text(q), "topic": q.get("topic"), "options": options,
                    "correctOption": correct_idx, "chosenOption": chosen,
                    "answer": options[chosen] if chosen is not None and 0 <= chosen < len(options) else None,
                    "correct": correct, "maxMarks": _num(per), "machineMarks": _num(per if correct else 0),
                })
        else:
            section_item("aptitude", questions, "Per-question answers were not recorded for this attempt.")

    if "machine" in rounds:
        prompts = [q for q in _list(drive.get("machine_questions_json")) if q]
        code = ans.get("machineCode")
        items.append({
            "key": "machine:0", "section": "machine", "sectionLabel": "Machine test", "number": 1,
            "question": "\n\n".join(f"{q.get('title') or 'Task'}: {q.get('prompt') or ''}".strip() if isinstance(q, dict) else str(q) for q in prompts)
                        or "Machine test",
            "answer": None, "code": code if isinstance(code, str) and code.strip() else None,
            "maxMarks": rounds["machine"]["total"], "machineMarks": rounds["machine"]["score"],
            "note": None if isinstance(code, str) and code.strip() else "The submitted code was not recorded for this attempt.",
        })

    if "coding" in rounds:
        questions = _list(drive.get("coding_questions_json"))
        subs = _list(attempt.get("coding_submissions_json")) or _list(ans.get("codingSubmissions"))
        entries = questions or subs
        if entries:
            for i, q in enumerate(entries):
                sub = subs[i] if i < len(subs) and isinstance(subs[i], dict) else {}
                q = q if isinstance(q, dict) else {}
                code = sub.get("code")
                items.append({
                    "key": f"coding:{i}", "section": "coding", "sectionLabel": "Coding", "number": i + 1,
                    "question": f"{q.get('title') or sub.get('title') or f'Coding problem {i + 1}'}"
                                + (f"\n{q.get('prompt')}" if q.get("prompt") else ""),
                    "sampleInput": q.get("sampleInput"), "sampleOutput": q.get("sampleOutput"),
                    "language": sub.get("language"), "code": code if isinstance(code, str) and code.strip() else None,
                    "passed": sub.get("passed"),
                    "maxMarks": _num(sub.get("maxScore")) if sub.get("maxScore") is not None else _num(rounds["coding"]["total"] / len(entries)),
                    "machineMarks": _num(sub.get("score")),
                    "note": None if code else "The submitted code was not recorded for this attempt.",
                })
        else:
            section_item("coding", [], "Per-question coding results were not recorded for this attempt.")

    if "paragraph" in rounds:
        questions = _list(drive.get("paragraph_questions_json"))
        answers = _list(attempt.get("paragraph_answers_json")) or _list(ans.get("paragraphAnswers"))
        marks = _list(ans.get("paragraphMarks"))
        if questions and answers:
            for i, q in enumerate(questions):
                q = q if isinstance(q, dict) else {"prompt": str(q)}
                mark = marks[i] if i < len(marks) and isinstance(marks[i], dict) else None
                machine = _num(mark.get("score")) if mark else (rounds["paragraph"]["score"] if len(questions) == 1 else None)
                items.append({
                    "key": f"paragraph:{i}", "section": "paragraph", "sectionLabel": "Written answers", "number": i + 1,
                    "question": _question_text(q), "answer": str(answers[i]) if i < len(answers) and answers[i] else None,
                    "maxMarks": int(q.get("maxMarks") or 15), "machineMarks": machine,
                    "note": None if machine is not None else "The automated mark per question was not recorded for this attempt.",
                })
        else:
            section_item("paragraph", questions, "The written answers were not recorded for this attempt.")

    if "interview" in rounds:
        questions = _list(drive.get("interview_questions_json"))
        answers = _list(ans.get("interviewAnswers"))
        ai = _dict(ans.get("interviewEvaluation"))
        per_q = [e for e in _list(ai.get("questionEvaluations")) if isinstance(e, dict)]
        if questions and answers:
            per = rounds["interview"]["total"] / len(questions)
            for i, q in enumerate(questions):
                qid = q.get("id", i + 1) if isinstance(q, dict) else i + 1
                ev = next((e for e in per_q if e.get("id") == qid), per_q[i] if i < len(per_q) else None)
                machine = None
                if ev and _num(ev.get("maxMarks")):
                    machine = _num(float(ev.get("score") or 0) / float(ev["maxMarks"]) * per)
                items.append({
                    "key": f"interview:{i}", "section": "interview", "sectionLabel": "AI interview", "number": i + 1,
                    "question": _question_text(q), "answer": str(answers[i]) if i < len(answers) and answers[i] else None,
                    "aiFeedback": ev.get("feedback") if ev else None,
                    "aiScore": f"{ev.get('score')}/{ev.get('maxMarks')}" if ev else None,
                    "maxMarks": _num(per), "machineMarks": machine,
                })
        else:
            section_item("interview", questions, "The interview answers were not recorded for this attempt.")
    return items


def ai_summary(attempt: dict) -> dict:
    ai = _dict(attempt_answers(attempt).get("interviewEvaluation"))
    return {
        "verdict": ai.get("readinessVerdict"), "feedback": ai.get("overallFeedback"),
        "strengths": ai.get("strengths") or [], "improvements": ai.get("improvements") or [],
        "systemFeedback": attempt.get("feedback"),
        "weakTopics": _list(attempt.get("weak_topics_json")), "reasonCodes": _list(attempt.get("reason_codes_json")),
    }


def round_marks(items: List[dict], marks: Dict[str, float]) -> List[dict]:
    """Mentor marks summed per round, next to the machine marks of the same items."""
    out: Dict[str, dict] = {}
    for it in items:
        r = out.setdefault(it["section"], {"key": it["section"], "label": it["sectionLabel"], "max": 0.0, "mentor": 0.0, "machine": 0.0})
        r["max"] += float(it["maxMarks"] or 0)
        r["mentor"] += float(marks.get(it["key"], 0) or 0)
        r["machine"] += float(it["machineMarks"] or 0)
    return [{**r, "max": round(r["max"], 2), "mentor": round(r["mentor"], 2), "machine": round(r["machine"], 2),
             "mentorPct": pct(r["mentor"], r["max"])} for r in out.values()]


# ----------------------------------------------------------------------------------------------------------------
# interview rubric reports
# ----------------------------------------------------------------------------------------------------------------
def suggested_readiness(score_pct: Optional[float]) -> str:
    if score_pct is None:
        return READINESS_LEVELS[-1]
    if score_pct >= 80:
        return READINESS_LEVELS[0]
    if score_pct >= 65:
        return READINESS_LEVELS[1]
    if score_pct >= 45:
        return READINESS_LEVELS[2]
    return READINESS_LEVELS[3]


def criteria_of(report: dict) -> Dict[str, dict]:
    """Criterion scores of a report row (criteria_json) or of an already serialised report (criteria)."""
    return _dict(report.get("criteria") if "criteria" in report else report.get("criteria_json"))


def compare_reports(current: dict, previous: Optional[dict]) -> List[dict]:
    cur, prev = criteria_of(current), criteria_of(previous or {})
    out = []
    for c in INTERVIEW_CRITERIA:
        now = (cur.get(c["key"]) or {}).get("score")
        before = (prev.get(c["key"]) or {}).get("score") if previous else None
        now_pct = pct(now, INTERVIEW_SCALE) if now is not None else None
        before_pct = pct(before, INTERVIEW_SCALE) if before is not None else None
        out.append({"key": c["key"], "label": c["label"], "current": now, "previous": before,
                    "delta": None if now is None or before is None else now - before,
                    "trend": trend(now_pct, before_pct)})
    return out
