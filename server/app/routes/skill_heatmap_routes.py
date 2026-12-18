"""Cohort skill heatmap and the shared year / department filter options (T&P Officer and Department Coordinator).

Scope comes from services.cohort: a coordinator is locked to their own department by the server, whatever the request says.
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from ..auth import require_roles
from ..services import cohort as ch
from ..services import skill_analytics as sa
from ..services.audit import log_audit
from ..services.mock_results import to_csv
from ..services.reporting import XLSX_MEDIA, build_pdf, build_xlsx

router = APIRouter()
STAFF = require_roles("tnp_officer", "college_admin", "dept_coordinator", "main_admin")


def _scope(user: dict, department, year, batch, view, collegeId):
    if view not in ("cohort", "institution"):
        raise HTTPException(status_code=400, detail="view must be cohort or institution.")
    return ch.resolve(user, department, year, batch, collegeId, institution=(view == "institution"))


@router.get("/tnp/cohort/filters")
def cohort_filters(collegeId: Optional[int] = None, current_user: dict = Depends(STAFF)):
    return ch.options(current_user, collegeId)


@router.get("/tnp/skill-heatmap")
def skill_heatmap(department: Optional[str] = None, year: Optional[str] = None, batch: Optional[str] = None, view: str = "cohort",
                  days: int = Query(90, ge=7, le=365), collegeId: Optional[int] = None, current_user: dict = Depends(STAFF)):
    return sa.heatmap(_scope(current_user, department, year, batch, view, collegeId), days)


@router.get("/tnp/skill-heatmap/export")
def export_heatmap(format: str = "xlsx", department: Optional[str] = None, year: Optional[str] = None, batch: Optional[str] = None, view: str = "cohort",
                   days: int = Query(90, ge=7, le=365), collegeId: Optional[int] = None, current_user: dict = Depends(STAFF)):
    fmt = {"excel": "xlsx"}.get(format.lower(), format.lower())
    if fmt not in ("pdf", "xlsx", "csv"):
        raise HTTPException(status_code=400, detail="format must be pdf, xlsx or csv.")
    scope = _scope(current_user, department, year, batch, view, collegeId)
    d = sa.heatmap(scope, days)
    head = ["Skill category", "Students", "With evidence", "Avg score %", "Strong %", "Weak %", "Ready %", "Status", "Industry demand %", "Demand trend", "Postings", "Gap (pts)", "Needs training"]
    rows = [[c["label"], c["students"], c["withData"], c["avgScore"], c["strongPct"], c["weakPct"], c["readyPct"], c["status"], c["demand"]["demandPct"], c["demand"]["trend"],
             c["demand"]["postings"], c["gapPts"], c["needsTraining"]] for c in d["categories"]]

    def matrix(groups):
        return {"headers": ["Group", "Students"] + [sa.LABEL[k] for k in sa.KEYS],
                "rows": [[g["group"], g["students"]] + [g["cells"][k]["avgScore"] for k in sa.KEYS] for g in groups]}
    ind = d["industry"]
    sections = [{"title": "Skill categories: proficiency vs industry demand", "headers": head, "rows": rows,
                 "note": f"Industry data: {ind['currentPostings']} posting(s) in the last {ind['windowDays']} days; latest added {ind['latestIngestedAt'] or 'never'}. {d['method']}"},
                {"title": "Average score by year", **matrix(d["byYear"])}, {"title": "Average score by department", **matrix(d["byDepartment"])}]
    log_audit("SKILL_HEATMAP_EXPORTED", college_id=scope.college_id, actor_id=current_user["id"], actor_name=current_user["name"], actor_role=current_user["role"],
              target_type="skill_heatmap", target_id=fmt, details={"scope": scope.describe(), "format": fmt})
    title, sub = "Cohort Skill Heatmap", f"{scope.describe()} | {d['scope']['students']} student(s)"
    if fmt == "xlsx":
        return Response(build_xlsx(title, sub, sections), media_type=XLSX_MEDIA, headers={"Content-Disposition": 'attachment; filename="Cohort_Skill_Heatmap.xlsx"'})
    if fmt == "pdf":
        return Response(build_pdf(title, sub, sections), media_type="application/pdf", headers={"Content-Disposition": 'attachment; filename="Cohort_Skill_Heatmap.pdf"'})
    return Response(to_csv(head, rows), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": 'attachment; filename="Cohort_Skill_Heatmap.csv"'})


@router.get("/tnp/skill-heatmap/category/{key}")
def heatmap_category(key: str, department: Optional[str] = None, year: Optional[str] = None, batch: Optional[str] = None, view: str = "cohort",
                     days: int = Query(90, ge=7, le=365), page: int = Query(1, ge=1), pageSize: int = Query(25, ge=1, le=100), sort: str = "asc",
                     collegeId: Optional[int] = None, current_user: dict = Depends(STAFF)):
    return sa.category_detail(_scope(current_user, department, year, batch, view, collegeId), key, days, page, pageSize, "desc" if sort == "desc" else "asc")
