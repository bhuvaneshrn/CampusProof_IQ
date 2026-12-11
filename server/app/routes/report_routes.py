"""Cohort KPI report and source reconciliation (ED-26): the same numbers as the dashboards, as JSON, PDF, CSV or a real Excel workbook."""
import csv
import io
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from ..auth import require_roles, resolve_college_id
from ..db import query_all
from ..services import kpis as K
from ..services.audit import log_audit
from ..services.reporting import XLSX_MEDIA, build_pdf, build_xlsx

router = APIRouter()
ROLES = ("tnp_officer", "college_admin", "main_admin")


def cohort(cid: int, department: Optional[str] = None, batch_year: Optional[str] = None) -> Dict[str, Any]:
    students = query_all("SELECT sp.*, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted'", [cid])
    if department:
        students = [s for s in students if (s.get("branch") or "").lower() == department.lower()]
    if batch_year:
        students = [s for s in students if str(s.get("batch_year") or "") == str(batch_year)]
    ids = {s["id"] for s in students}
    apps = [a for a in query_all("SELECT * FROM drive_applications WHERE college_id = $1", [cid]) if a["student_id"] in ids]
    skills = [k for k in query_all("SELECT * FROM skills WHERE college_id = $1", [cid]) if k["student_id"] in ids]
    tasks = [t for t in query_all("SELECT student_id, status FROM learning_tasks WHERE college_id = $1", [cid]) if t["student_id"] in ids]
    events = [e for e in query_all("SELECT * FROM application_stage_events WHERE college_id = $1", [cid]) if e["student_id"] in ids]
    attempts = [a for a in query_all("SELECT * FROM mock_attempts WHERE college_id = $1", [cid]) if a["student_id"] in ids]
    counts = {"total": len(tasks), "done": sum(1 for t in tasks if t.get("status") == "completed")}
    return {"students": students, "apps": apps, "skills": skills, "events": events, "attempts": attempts,
            "named": K.named(students, skills, apps, counts, events), "branches": K.by_branch(students, apps),
            "beforeAfter": K.before_after(attempts), "reconciliation": K.reconcile(students, apps)}


def _fmt(n: Dict[str, Any]) -> Any:
    return n["value"] if n["value"] is not None else "—"


def sections(c: Dict[str, Any]) -> List[Dict[str, Any]]:
    kp = {"title": "Key performance indicators", "headers": ["KPI", "Value", "Unit", "Numerator", "Denominator", "How it is calculated", "Note"],
          "rows": [[n["label"], _fmt(n), n["unit"], n["numerator"], n["denominator"], n["basis"], n["reason"] or ""] for n in c["named"]]}
    br = {"title": "Branch outcomes and packages", "headers": ["Branch", "Students", "Placed", "Placement %", "Packages recorded", "Avg LPA", "Median LPA", "Min LPA", "Max LPA", "Avg readiness"],
          "rows": [[b["branch"], b["total"], b["placed"], b["placementRate"], b["packagesRecorded"], b["avgPackageLpa"], b["medianPackageLpa"], b["minPackageLpa"], b["maxPackageLpa"], b["avgReadiness"]]
                   for b in c["branches"]], "note": "Package = the recorded placement package, else the offer on the Offered or Joined application."}
    ba = c["beforeAfter"]
    ba_sec = {"title": "Before and after (mock assessments)", "headers": ["Students compared", "Average change (points)", "Share improved %", "Basis", "Note"],
              "rows": [[ba["students"], ba["avgChangePct"], ba["improvedShare"], ba["basis"], ba["reason"] or ""]]}
    rc = c["reconciliation"]
    rec = {"title": "Reconciliation with source records", "headers": ["Check", "Students affected", "Result"],
           "rows": [[i["label"], i["count"], "OK" if not i["count"] else "Fix at source"] for i in rc["issues"]]}
    return [kp, br, ba_sec, rec]


@router.get("/tnp/reports/kpis")
def kpi_report(format: str = Query("json"), department: Optional[str] = None, batchYear: Optional[str] = None, collegeId: Optional[int] = None,
               current_user: dict = Depends(require_roles(*ROLES))):
    cid = resolve_college_id(current_user, collegeId)
    c = cohort(cid, department, batchYear)
    fmt = format.lower()
    if fmt == "json":
        return {"named": c["named"], "branches": c["branches"], "beforeAfter": c["beforeAfter"], "reconciliation": c["reconciliation"],
                "students": len(c["students"]), "filters": {"department": department, "batchYear": batchYear}}
    title = "CampusProof IQ - Placement KPI report"
    sub = f"Department: {department or 'All'} | Batch: {batchYear or 'All'} | Students: {len(c['students'])} | Generated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')} UTC"
    secs = sections(c)
    log_audit("KPI_REPORT_EXPORTED", college_id=cid, actor_id=current_user["id"], actor_name=current_user["name"], actor_role=current_user["role"],
              target_type="report", target_id="kpis", details={"format": fmt, "department": department, "batchYear": batchYear})
    if fmt in ("xlsx", "excel"):
        return Response(build_xlsx(title, sub, secs), media_type=XLSX_MEDIA, headers={"Content-Disposition": 'attachment; filename="Placement_KPIs.xlsx"'})
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        for s in secs:
            w.writerow([s["title"]]); w.writerow(s["headers"])
            for r in s["rows"]:
                w.writerow(["" if v is None else v for v in r])
            w.writerow([])
        return Response(("\ufeff" + buf.getvalue()).encode("utf-8"), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": 'attachment; filename="Placement_KPIs.csv"'})
    if fmt == "pdf":
        return Response(build_pdf(title, sub, secs), media_type="application/pdf", headers={"Content-Disposition": 'attachment; filename="Placement_KPIs.pdf"'})
    raise HTTPException(status_code=400, detail="format must be json, pdf, csv or xlsx.")


@router.get("/tnp/reports/reconcile")
def reconcile_report(collegeId: Optional[int] = None, current_user: dict = Depends(require_roles(*ROLES))):
    """Student placement records against the application records they should agree with, plus mock qualification counted two ways."""
    cid = resolve_college_id(current_user, collegeId)
    c = cohort(cid)
    by_attempt = {a["student_id"] for a in c["attempts"] if a.get("qualified")}
    regs = {r["student_id"] for r in query_all("SELECT student_id, qualified FROM mock_registrations WHERE college_id = $1", [cid]) if r.get("qualified")}
    mock = {"qualifiedByAttempt": len(by_attempt), "qualifiedByRegistration": len(regs), "onlyOnRegistration": len(regs - by_attempt), "onlyOnAttempt": len(by_attempt - regs)}
    return {**c["reconciliation"], "mockQualification": {**mock, "agree": mock["onlyOnRegistration"] == 0 and mock["onlyOnAttempt"] == 0}}
