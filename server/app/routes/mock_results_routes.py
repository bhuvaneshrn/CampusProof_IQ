"""Mock drive results for T&P staff (Results tab) and the student's own Mock Drive History.

All reads go through services.mock_results, which queries the existing mock_attempts / mock_drives / AI-interview records;
there is no separate result storage. Access: tnp_officer, college_admin (their college) and dept_coordinator (own
department only, forced in the query). Students can only reach their own attempts.
"""
from datetime import datetime, timezone
from typing import Any, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from ..auth import require_roles
from ..db import query_one
from ..services import mock_results as mr
from ..services.audit import log_audit
from ..services.reporting import XLSX_MEDIA, build_pdf, build_xlsx

router = APIRouter()           # mounted at /api
student_router = APIRouter()   # mounted at /api/student

STAFF = require_roles("tnp_officer", "college_admin", "dept_coordinator", "main_admin")
STUDENT = require_roles("student")
EXPORT_KINDS = ("all", "filtered", "department", "year", "consolidated", "student")
# compact column set for the PDF so a page stays readable (indices into mr.RESULT_HEADERS)
PDF_COLS = [0, 1, 2, 3, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17]
PDF_NAMES = ["Roll No", "Student", "Dept", "Year", "Mock Drive", "Date", "Aptitude", "Machine", "Coding", "Written", "AI Int.", "Score", "%", "Qualified"]


def _filters(academicYear, batch, department, studentYear, driveId, studentId, search, dateFrom, dateTo, status) -> mr.Filters:
    return mr.Filters(academicYear=academicYear, batch=batch, department=department, studentYear=studentYear, driveId=driveId,
                      studentId=studentId, search=search, dateFrom=dateFrom, dateTo=dateTo, status=status)


# ----------------------------------------------------------------------------------------------------------------
# staff: list, filters, detail, export
# ----------------------------------------------------------------------------------------------------------------
@router.get("/tnp/mock-results")
def list_results(
    academicYear: Optional[str] = None, batch: Optional[str] = None, department: Optional[str] = None, studentYear: Optional[str] = None,
    driveId: Optional[str] = None, studentId: Optional[str] = None, search: Optional[str] = None, dateFrom: Optional[str] = None,
    dateTo: Optional[str] = None, status: Optional[str] = None, sort: str = "date", dir: str = "desc",
    page: int = Query(1, ge=1), pageSize: int = Query(25, ge=1, le=100), collegeId: Optional[int] = None,
    current_user: dict = Depends(STAFF),
):
    f = _filters(academicYear, batch, department, studentYear, driveId, studentId, search, dateFrom, dateTo, status)
    rows = mr.scoped_results(current_user, f, collegeId)
    ordered = mr.sort_rows(rows, sort, dir)
    pages = max(1, -(-len(ordered) // pageSize))
    page = min(page, pages)
    return {"rows": ordered[(page - 1) * pageSize: page * pageSize], "total": len(ordered), "page": page, "pages": pages, "pageSize": pageSize,
            "stats": mr.stats(rows)}


@router.get("/tnp/mock-results/options")
def result_options(collegeId: Optional[int] = None, current_user: dict = Depends(STAFF)):
    return mr.filter_options(current_user, collegeId)


def _sections(kind: str, rows: List[dict], f: mr.Filters, current_user: dict, collegeId: Optional[int]) -> List[dict]:
    results = {"title": "Mock drive results", "headers": mr.RESULT_HEADERS, "rows": [mr.result_row(r) for r in rows]}
    if kind in ("all", "filtered"):
        return [results]
    if kind in ("department", "year"):
        key, order = ("department", None) if kind == "department" else ("studentYear", {y: i for i, y in enumerate(mr.STUDENT_YEARS)})
        names = sorted({str(r.get(key) or "—") for r in rows}, key=lambda n: (order.get(n, 9) if order else 0, n))
        summary = {"title": f"Summary by {kind}", "headers": mr.GROUP_HEADERS, "rows": [mr.group_row(g) for g in sorted(mr._group(rows, key), key=lambda g: names.index(g["name"]))]}
        return [summary] + [{"title": f"{'Department' if kind == 'department' else 'Year'}: {n}", "headers": mr.RESULT_HEADERS,
                             "rows": [mr.result_row(r) for r in rows if str(r.get(key) or "—") == n]} for n in names]
    if kind == "consolidated":
        s = mr.stats(rows)
        overall = [["Students attempted", s["students"]], ["Total attempts", s["attempts"]], ["Completed assessments", s["completed"]], ["Qualified", s["qualified"]],
                   ["Average %", s["avgPct"]], ["Highest %", s["highestPct"]]]
        return [{"title": "Overall", "headers": ["Measure", "Value"], "rows": overall},
                {"title": "By mock drive", "headers": mr.GROUP_HEADERS, "rows": [mr.group_row(g) for g in s["byDrive"]]},
                {"title": "By department", "headers": mr.GROUP_HEADERS, "rows": [mr.group_row(g) for g in s["byDepartment"]]},
                {"title": "By year", "headers": mr.GROUP_HEADERS, "rows": [mr.group_row(g) for g in s["byYear"]]}, results]
    # one student: their attempts with section-wise scores and the AI interview evaluation
    if not f.studentId:
        raise HTTPException(status_code=400, detail="Choose a student to export an individual report.")
    out = [results]
    sect, ai = [], []
    for r in rows:
        d = mr.detail(r["id"], user=current_user, college_id=collegeId)
        for s in d["sections"]:
            sect.append([d["driveName"], d["date"], s["label"], s["score"], s["total"], s["pct"]])
        if d["interview"]:
            iv = d["interview"]
            ai.append([d["driveName"], d["date"], iv.get("verdict"), iv.get("feedback"), "; ".join(iv.get("strengths") or []), "; ".join(iv.get("improvements") or [])])
    out.append({"title": "Section-wise scores", "headers": ["Mock Drive", "Date", "Section", "Score", "Max", "Percent"], "rows": sect})
    if ai:
        out.append({"title": "AI interview evaluation", "headers": ["Mock Drive", "Date", "Verdict", "Feedback", "Strengths", "Improvements"], "rows": ai})
    return out


@router.get("/tnp/mock-results/export")
def export_results(
    format: str = Query("pdf"), kind: str = Query("filtered"),
    academicYear: Optional[str] = None, batch: Optional[str] = None, department: Optional[str] = None, studentYear: Optional[str] = None,
    driveId: Optional[str] = None, studentId: Optional[str] = None, search: Optional[str] = None, dateFrom: Optional[str] = None,
    dateTo: Optional[str] = None, status: Optional[str] = None, sort: str = "date", dir: str = "desc", collegeId: Optional[int] = None,
    current_user: dict = Depends(STAFF),
):
    fmt = {"excel": "xlsx"}.get(format.lower(), format.lower())
    if fmt not in ("pdf", "xlsx", "csv"):
        raise HTTPException(status_code=400, detail="format must be pdf, xlsx or csv.")
    if kind not in EXPORT_KINDS:
        raise HTTPException(status_code=400, detail=f"kind must be one of {', '.join(EXPORT_KINDS)}.")
    # 'all' means everything the caller is authorised to see; every other kind honours the selected filters
    f = mr.Filters() if kind == "all" else _filters(academicYear, batch, department, studentYear, driveId, studentId, search, dateFrom, dateTo, status)
    rows = mr.sort_rows(mr.scoped_results(current_user, f, collegeId), sort, dir)
    sections = _sections(kind, rows, f, current_user, collegeId)
    scope = f"Department: {mr.coordinator_department(current_user)}" if current_user.get("role") == "dept_coordinator" else "All departments"
    title = {"all": "Mock Drive Results — All", "filtered": "Mock Drive Results — Filtered", "department": "Mock Drive Results — Department-wise",
             "year": "Mock Drive Results — Year-wise", "consolidated": "Consolidated Mock Drive Report", "student": "Student Mock Drive Results"}[kind]
    subtitle = f"{scope} | {f.describe()} | {len(rows)} result(s)"
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    fname = f"Mock_Results_{kind}_{stamp}"
    log_audit("MOCK_RESULTS_EXPORTED", college_id=current_user.get("collegeId"), actor_id=current_user["id"], actor_name=current_user["name"],
              actor_role=current_user["role"], target_type="mock_results", target_id=kind,
              details={"format": fmt, "kind": kind, "rows": len(rows), "filters": f.describe()})
    if fmt == "xlsx":
        return Response(build_xlsx(title, subtitle, sections), media_type=XLSX_MEDIA, headers={"Content-Disposition": f'attachment; filename="{fname}.xlsx"'})
    if fmt == "pdf":
        pdf_sections = [{**s, "headers": PDF_NAMES, "rows": [[r[i] for i in PDF_COLS] for r in s["rows"]]} if s["headers"] is mr.RESULT_HEADERS else s for s in sections]
        return Response(build_pdf(title, subtitle, pdf_sections), media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{fname}.pdf"'})
    # CSV is one flat table: grouped kinds get a leading Group column, consolidated is the per-drive summary
    if kind == "consolidated":
        headers, data = sections[1]["headers"], sections[1]["rows"]
    elif kind in ("department", "year"):
        headers, data = ["Group"] + mr.RESULT_HEADERS, [[s["title"].split(": ", 1)[1]] + r for s in sections[1:] for r in s["rows"]]
    else:
        headers, data = mr.RESULT_HEADERS, sections[0]["rows"]
    return Response(mr.to_csv(headers, data), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{fname}.csv"'})


@router.get("/tnp/mock-results/{attempt_id}")
def result_detail(attempt_id: int, collegeId: Optional[int] = None, current_user: dict = Depends(STAFF)):
    return mr.detail(attempt_id, user=current_user, college_id=collegeId)


# ----------------------------------------------------------------------------------------------------------------
# student: own history only (no student id is accepted; the student comes from the session)
# ----------------------------------------------------------------------------------------------------------------
def _own(current_user: dict) -> dict:
    s = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [current_user["id"]])
    if not s:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    return s


@student_router.get("/mock-history")
def my_mock_history(current_user: dict = Depends(STUDENT)):
    return mr.student_history(_own(current_user))


@student_router.get("/mock-history/{attempt_id}")
def my_mock_result(attempt_id: int, current_user: dict = Depends(STUDENT)):
    return mr.detail(attempt_id, student_id=_own(current_user)["id"])
