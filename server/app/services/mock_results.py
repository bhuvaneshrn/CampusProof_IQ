"""Mock drive results: one read model over the records the platform already keeps.

Nothing is stored here. A "result" is a `mock_attempts` row (the saved assessment) joined to its mock drive, the student
and, when the drive had an AI interview round, the linked `mock_interview_submissions` row. The T&P officer and
department-coordinator Results tabs, their exports and the student's Mock Drive History all read through this module, so
they can never disagree and an export always reflects the latest saved attempt.

Scope is enforced here, in the query, not in the UI: a department coordinator's department is forced from their own
account and a different department in the request is refused.
"""
import csv
import io
from collections import defaultdict
from typing import Any, Dict, List, Optional

from fastapi import HTTPException

from ..auth import resolve_college_id
from ..db import query_all, query_one, safe_json_parse
from . import evaluations as ev
from .access import coordinator_department, same_text

STUDENT_YEARS = ("FE", "SE", "TE", "BE")
PAGE_SIZES = (10, 25, 50, 100)

# only the columns the list needs: answers_json and the other large JSON blobs are loaded for a single result, never for a page
_LIST_SQL = """
SELECT ma.id, ma.mock_drive_id, ma.student_id, ma.college_id, ma.status, ma.qualified, ma.created_at, ma.academic_year, ma.month_label,
       ma.proctoring_status, ma.aptitude_score, ma.aptitude_total, ma.machine_score, ma.machine_total, ma.coding_score, ma.coding_total,
       ma.paragraph_score, ma.paragraph_total, ma.interview_score, ma.interview_total, ma.round_scores_json, ma.coding_submissions_json,
       md.title AS drive_title, md.company_name, md.drive_category, md.target_role AS drive_role,
       u.name AS student_name, u.email AS student_email, sp.roll_no, sp.branch, sp.batch_year, sp.division
FROM mock_attempts ma
JOIN student_profiles sp ON sp.id = ma.student_id
JOIN users u ON u.id = sp.user_id
LEFT JOIN mock_drives md ON md.id = ma.mock_drive_id
"""


def _day(v: Any) -> str:
    return str(v)[:10] if v else ""


def _ay_start(ay: Any) -> Optional[int]:
    try:
        return int(str(ay)[:4])
    except (TypeError, ValueError):
        return None


def study_year(batch_year: Any, academic_year: Any) -> Optional[str]:
    """Year of study when the assessment was taken. Same convention as the notification segments: in AY 2026-27 the 2026
    batch is BE, 2027 is TE, 2028 is SE and 2029 is FE."""
    try:
        gap = int(str(batch_year)[:4]) - (_ay_start(academic_year) or 0)
    except (TypeError, ValueError):
        return None
    return {0: "BE", 1: "TE", 2: "SE", 3: "FE"}.get(gap)


def _shape(r: dict) -> dict:
    """List-row view of one attempt. Scores use the same machine-score functions the student sees, so numbers match."""
    overall = ev.machine_overall(r)
    rounds = {x["key"]: {"label": x["label"], "score": x["score"], "total": x["total"], "pct": x["pct"]} for x in ev.machine_rounds(r)}
    status = r.get("status") or "Completed"
    return {
        "id": r["id"], "studentId": r["student_id"], "studentName": r.get("student_name"), "email": r.get("student_email"),
        "rollNo": r.get("roll_no"), "department": r.get("branch"), "batch": r.get("batch_year"), "division": r.get("division"),
        "studentYear": study_year(r.get("batch_year"), r.get("academic_year")), "academicYear": r.get("academic_year"),
        "driveId": r.get("mock_drive_id"), "driveName": r.get("drive_title") or r.get("drive_role") or "Mock drive",
        "company": r.get("company_name"), "category": r.get("drive_category"), "role": r.get("drive_role"),
        "status": status, "completed": status.lower() == "completed", "date": _day(r.get("created_at")),
        "score": overall["score"], "max": overall["total"], "pct": overall["pct"], "qualified": bool(r.get("qualified")),
        "proctoring": r.get("proctoring_status") or "CLEAN", "rounds": rounds,
        "interviewPct": (rounds.get("interview") or {}).get("pct"),
    }


class Filters:
    FIELDS = ("academicYear", "batch", "department", "studentYear", "driveId", "studentId", "search", "dateFrom", "dateTo", "status")

    def __init__(self, **kw: Any):
        for k in self.FIELDS:
            v = kw.get(k)
            setattr(self, k, (str(v).strip() if v is not None else "") or None)
        if self.studentYear and self.studentYear.upper() not in STUDENT_YEARS:
            raise HTTPException(status_code=400, detail=f"studentYear must be one of {', '.join(STUDENT_YEARS)}.")
        if self.studentYear:
            self.studentYear = self.studentYear.upper()
        for k in ("driveId", "studentId"):
            if getattr(self, k) is not None and not getattr(self, k).isdigit():
                raise HTTPException(status_code=400, detail=f"{k} must be a number.")
        if self.dateFrom and self.dateTo and self.dateFrom > self.dateTo:
            raise HTTPException(status_code=400, detail="'From' date must be on or before 'To' date.")

    def describe(self) -> str:
        parts = [f"{label}: {getattr(self, k)}" for k, label in (
            ("academicYear", "Academic year"), ("batch", "Batch"), ("department", "Department"), ("studentYear", "Year"),
            ("status", "Status"), ("dateFrom", "From"), ("dateTo", "To"), ("search", "Search")) if getattr(self, k)]
        return " | ".join(parts) or "No filters"


def scoped_results(user: dict, f: Filters, college_id: Optional[Any] = None) -> List[dict]:
    """Every result the caller may see that matches the filters, newest first."""
    cid = resolve_college_id(user, college_id)
    where, params = ["ma.college_id = $1"], [cid]
    if user.get("role") == "dept_coordinator":
        own = coordinator_department(user)
        if f.department and not same_text(f.department, own):
            raise HTTPException(status_code=403, detail="You can only view results of your own department.")
        dept = own
    else:
        dept = f.department
    if dept:
        params.append(dept.lower())
        where.append(f"LOWER(sp.branch) = ${len(params)}")
    for col, val in (("ma.academic_year", f.academicYear), ("sp.batch_year", f.batch)):
        if val:
            params.append(val)
            where.append(f"{col} = ${len(params)}")
    for col, val in (("ma.mock_drive_id", f.driveId), ("ma.student_id", f.studentId)):
        if val:
            params.append(int(val))
            where.append(f"{col} = ${len(params)}")
    if f.status:
        params.append(f.status.lower())
        where.append(f"LOWER(ma.status) = ${len(params)}")
    rows = query_all(_LIST_SQL + " WHERE " + " AND ".join(where) + " ORDER BY ma.created_at DESC, ma.id DESC", params)
    out = []
    needle = (f.search or "").lower()
    for r in rows:
        day = _day(r.get("created_at"))
        if (f.dateFrom and day < f.dateFrom) or (f.dateTo and day > f.dateTo):
            continue
        item = _shape(r)
        if f.studentYear and item["studentYear"] != f.studentYear:
            continue
        if needle and needle not in " ".join(str(item.get(k) or "") for k in ("studentName", "rollNo", "email", "driveName", "company")).lower():
            continue
        out.append(item)
    return out


# ----------------------------------------------------------------------------------------------------------------
# statistics
# ----------------------------------------------------------------------------------------------------------------
def _avg(vals: List[float]) -> Optional[float]:
    return round(sum(vals) / len(vals), 1) if vals else None


def _group(rows: List[dict], key: str) -> List[dict]:
    g: Dict[str, List[dict]] = defaultdict(list)
    for r in rows:
        g[str(r.get(key) or "—")].append(r)
    out = []
    for name, items in g.items():
        pcts = [x["pct"] for x in items if x["pct"] is not None]
        out.append({"name": name, "attempts": len(items), "students": len({x["studentId"] for x in items}),
                    "completed": sum(1 for x in items if x["completed"]), "avgPct": _avg(pcts), "highestPct": max(pcts) if pcts else None,
                    "qualified": sum(1 for x in items if x["qualified"])})
    return out


def stats(rows: List[dict]) -> dict:
    pcts = [r["pct"] for r in rows if r["pct"] is not None]
    best = max((r for r in rows if r["pct"] is not None), key=lambda r: r["pct"], default=None)
    order = {y: i for i, y in enumerate(STUDENT_YEARS)}
    return {
        "attempts": len(rows), "students": len({r["studentId"] for r in rows}), "completed": sum(1 for r in rows if r["completed"]),
        "qualified": sum(1 for r in rows if r["qualified"]), "avgPct": _avg(pcts), "highestPct": max(pcts) if pcts else None,
        "highestStudent": ({"name": best["studentName"], "drive": best["driveName"], "pct": best["pct"]} if best else None),
        "byDepartment": sorted(_group(rows, "department"), key=lambda g: g["name"]),
        "byYear": sorted(_group(rows, "studentYear"), key=lambda g: order.get(g["name"], 9)),
        "byDrive": sorted(_group(rows, "driveName"), key=lambda g: -g["attempts"]),
    }


def filter_options(user: dict, college_id: Optional[Any] = None) -> dict:
    """Values the filter controls offer: only those that exist in the caller's own scope."""
    rows = scoped_results(user, Filters(), college_id)
    drives: Dict[Any, str] = {}
    for r in rows:
        drives.setdefault(r["driveId"], r["driveName"])
    return {
        "academicYears": sorted({r["academicYear"] for r in rows if r["academicYear"]}, reverse=True),
        "batches": sorted({str(r["batch"]) for r in rows if r["batch"]}),
        "departments": sorted({r["department"] for r in rows if r["department"]}),
        "studentYears": [y for y in STUDENT_YEARS if any(r["studentYear"] == y for r in rows)] or list(STUDENT_YEARS),
        "drives": [{"id": k, "name": v} for k, v in sorted(drives.items(), key=lambda kv: str(kv[1]))],
        "statuses": sorted({r["status"] for r in rows}),
        "lockedDepartment": coordinator_department(user) if user.get("role") == "dept_coordinator" else None,
    }


SORTS = {"date": "date", "name": "studentName", "score": "pct", "department": "department", "drive": "driveName", "roll": "rollNo"}


def sort_rows(rows: List[dict], key: str, direction: str) -> List[dict]:
    field = SORTS.get(key, "date")
    rev = direction != "asc"
    present = [r for r in rows if r.get(field) not in (None, "")]
    absent = [r for r in rows if r.get(field) in (None, "")]
    present.sort(key=lambda r: (str(r[field]).lower() if isinstance(r[field], str) else r[field], r["id"]), reverse=rev)
    return present + absent                            # rows with no value always last


# ----------------------------------------------------------------------------------------------------------------
# one result in full
# ----------------------------------------------------------------------------------------------------------------
def _question_feedback(evaluation: dict, sub: Optional[dict]) -> List[dict]:
    asked = safe_json_parse((sub or {}).get("questions_json"), []) or []
    out = []
    for n, q in enumerate(evaluation.get("questionEvaluations") or []):
        if not isinstance(q, dict):
            continue
        text = ev._question_text(asked[n]) if n < len(asked) else ""
        out.append({"question": q.get("question") or text or f"Question {n + 1}", "score": q.get("score"), "max": q.get("maxMarks"), "feedback": q.get("feedback")})
    return out


def _interview_block(attempt: dict, answers: dict) -> Optional[dict]:
    sub = None
    if attempt.get("mock_drive_id"):
        sub = query_one("""SELECT s.* FROM mock_interview_submissions s JOIN mock_interview_tests t ON t.id = s.test_id
                           WHERE t.mock_drive_id = $1 AND s.student_id = $2 ORDER BY s.id DESC LIMIT 1""",
                        [attempt["mock_drive_id"], attempt["student_id"]])
    evaluation = (safe_json_parse(sub.get("evaluation_json"), {}) if sub else None) or answers.get("interviewEvaluation") or {}
    if not isinstance(evaluation, dict) or not (evaluation or sub):
        return None
    criteria = {k: evaluation.get(k) for k in ("communicationScore", "technicalScore", "problemSolvingScore", "projectExplanationScore") if evaluation.get(k) is not None}
    return {
        "score": attempt.get("interview_score"), "max": attempt.get("interview_total"),
        "submissionScore": sub.get("total_score") if sub and sub.get("status") == "evaluated" else None,
        "verdict": evaluation.get("readinessVerdict"), "feedback": evaluation.get("overallFeedback"),
        "strengths": evaluation.get("strengths") or [], "improvements": evaluation.get("improvements") or [], "criteria": criteria,
        "questions": _question_feedback(evaluation, sub),
        "provider": (sub or {}).get("provider") or evaluation.get("provider"),
        "proctoring": evaluation.get("proctoringStatus"), "evaluatedAt": _day((sub or {}).get("evaluated_at")),
    }


def detail(attempt_id: int, student_id: Optional[int] = None, user: Optional[dict] = None, college_id: Optional[Any] = None) -> dict:
    """One result in full. Either the owning student (`student_id`) or a staff `user` is authorised by the caller;
    anything outside that scope is a 404, exactly like a result that does not exist."""
    row = query_one(_LIST_SQL.replace("ma.id,", "ma.id, ma.feedback, ma.weak_topics_json, ma.reason_codes_json, ma.answers_json, ma.esc_count,", 1)
                    + " WHERE ma.id = $1", [attempt_id])
    if not row:
        raise HTTPException(status_code=404, detail="Result not found.")
    if student_id is not None:
        if row["student_id"] != student_id:
            raise HTTPException(status_code=404, detail="Result not found.")
    elif user is not None:
        if row["college_id"] != resolve_college_id(user, college_id):
            raise HTTPException(status_code=404, detail="Result not found.")
        if user.get("role") == "dept_coordinator" and not same_text(row.get("branch"), coordinator_department(user)):
            raise HTTPException(status_code=404, detail="Result not found.")
    answers = ev.attempt_answers(row)
    base = _shape(row)
    drive = query_one("SELECT * FROM mock_drives WHERE id = $1", [row["mock_drive_id"]]) if row.get("mock_drive_id") else None
    cgpa = query_one("SELECT cgpa FROM student_profiles WHERE id = $1", [row["student_id"]]) or {}
    return {
        **base,
        "cgpa": cgpa.get("cgpa"), "scheduledDate": (drive or {}).get("scheduled_date"),
        "sections": [{"key": k, **v} for k, v in base["rounds"].items()],
        "interview": _interview_block(row, answers),
        "feedback": row.get("feedback"), "weakTopics": safe_json_parse(row.get("weak_topics_json"), []) or [],
        "reasonCodes": safe_json_parse(row.get("reason_codes_json"), []) or [],
        "proctoringEscCount": row.get("esc_count") or 0,
    }


def student_history(student: dict) -> dict:
    """The student's own list: registered-but-not-attempted drives first, then every attempt, newest first."""
    rows = query_all(_LIST_SQL + " WHERE ma.student_id = $1 ORDER BY ma.created_at DESC, ma.id DESC", [student["id"]])
    items = [_shape(r) for r in rows]
    attempted = {i["driveId"] for i in items}
    regs = query_all("""SELECT md.id, md.title, md.company_name, md.scheduled_date FROM mock_registrations mr
                        JOIN mock_drives md ON md.id = mr.mock_drive_id WHERE mr.student_id = $1""", [student["id"]])
    pending = [{"id": None, "driveId": d["id"], "driveName": d["title"], "company": d.get("company_name"), "date": d.get("scheduled_date"),
                "status": "Registered — not attempted", "completed": False, "score": None, "max": None, "pct": None, "qualified": None}
               for d in regs if d["id"] not in attempted]
    pcts = [i["pct"] for i in items if i["pct"] is not None]
    return {"items": pending + items,
            "summary": {"attempted": len(items), "completed": sum(1 for i in items if i["completed"]), "avgPct": _avg(pcts),
                        "bestPct": max(pcts) if pcts else None}}


# ----------------------------------------------------------------------------------------------------------------
# export tables (shared by PDF, Excel and CSV so the three always agree)
# ----------------------------------------------------------------------------------------------------------------
RESULT_HEADERS = ["Roll No", "Student", "Department", "Year", "Batch", "Academic Year", "Mock Drive", "Date", "Status",
                  "Aptitude", "Machine Test", "Coding", "Written", "AI Interview", "Score", "Max", "Percent", "Qualified", "Proctoring"]


def _round_cell(r: dict, key: str) -> str:
    x = r["rounds"].get(key)
    return f"{x['score']}/{x['total']}" if x else "—"


def result_row(r: dict) -> list:
    return [r["rollNo"], r["studentName"], r["department"], r["studentYear"], r["batch"], r["academicYear"], r["driveName"], r["date"], r["status"],
            _round_cell(r, "aptitude"), _round_cell(r, "machine"), _round_cell(r, "coding"), _round_cell(r, "paragraph"), _round_cell(r, "interview"),
            r["score"], r["max"], r["pct"], bool(r["qualified"]), r["proctoring"]]


GROUP_HEADERS = ["Group", "Students", "Attempts", "Completed", "Qualified", "Average %", "Highest %"]


def group_row(g: dict) -> list:
    return [g["name"], g["students"], g["attempts"], g["completed"], g["qualified"], g["avgPct"], g["highestPct"]]


def to_csv(headers: List[str], rows: List[list]) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(headers)
    for r in rows:
        # a value that starts like a formula would run when the file is opened in a spreadsheet
        w.writerow([("'" + c) if isinstance(c, str) and c[:1] in ("=", "+", "-", "@") else ("" if c is None else c) for c in r])
    return ("﻿" + buf.getvalue()).encode("utf-8")
