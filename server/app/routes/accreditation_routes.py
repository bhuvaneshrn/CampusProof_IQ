"""NAAC / NIRF accreditation figures and the higher-studies records behind them (ED-27)."""
import csv
import io
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from ..auth import require_roles, resolve_college_id
from ..db import query, query_all, query_one
from ..services import accreditation as A
from ..services.audit import log_audit
from ..services.reporting import XLSX_MEDIA, build_pdf, build_xlsx

router = APIRouter()
VIEW = ("tnp_officer", "college_admin", "university_admin", "main_admin")
EDIT = ("tnp_officer", "college_admin")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _text(v: Any, field: str, lo: int, hi: int) -> str:
    t = str(v or "").strip()
    if len(t) < lo or len(t) > hi:
        raise HTTPException(status_code=400, detail=f"{field} must be {lo}-{hi} characters.")
    return t


def _audit(action: str, user: dict, cid: int, hid: Any, student_id: Optional[int], details: Dict[str, Any]) -> None:
    log_audit(action, college_id=cid, actor_id=user["id"], actor_name=user["name"], actor_role=user["role"],
              target_type="higher_studies", target_id=str(hid), student_id=student_id, details=details)


def render(r: Dict[str, Any]) -> Dict[str, str]:
    return {"title": "CampusProof IQ - NAAC / NIRF placement and progression",
            "subtitle": f"{(r['college'] or {}).get('name', '')} | Years: {', '.join(str(y) for y in r['shownYears']) or 'none'} | Generated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')} UTC"}


@router.get("/tnp/accreditation")
def accreditation(format: str = Query("json"), years: int = Query(3, ge=1, le=5), collegeId: Optional[int] = None,
                  current_user: dict = Depends(require_roles(*VIEW))):
    cid = resolve_college_id(current_user, collegeId)
    r = A.build(cid, years)
    fmt = format.lower()
    if fmt == "json":
        return {**r, "sections": A.sections(r)}
    head, secs = render(r), A.sections(r)
    log_audit("ACCREDITATION_REPORT_EXPORTED", college_id=cid, actor_id=current_user["id"], actor_name=current_user["name"], actor_role=current_user["role"],
              target_type="report", target_id="accreditation", details={"format": fmt, "years": r["shownYears"], "openIssues": len(r["dataIssues"])})
    if fmt in ("xlsx", "excel"):
        return Response(build_xlsx(head["title"], head["subtitle"], secs), media_type=XLSX_MEDIA, headers={"Content-Disposition": 'attachment; filename="NAAC_NIRF_Report.xlsx"'})
    if fmt == "pdf":
        return Response(build_pdf(head["title"], head["subtitle"], secs), media_type="application/pdf", headers={"Content-Disposition": 'attachment; filename="NAAC_NIRF_Report.pdf"'})
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        for s in secs:
            w.writerow([s["title"]]); w.writerow(s["headers"])
            for row in s["rows"]:
                w.writerow(["" if v is None else v for v in row])
            w.writerow([])
        return Response(("\ufeff" + buf.getvalue()).encode("utf-8"), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": 'attachment; filename="NAAC_NIRF_Report.csv"'})
    raise HTTPException(status_code=400, detail="format must be json, pdf, csv or xlsx.")


@router.get("/tnp/higher-studies")
def list_higher_studies(status: Optional[str] = None, collegeId: Optional[int] = None, current_user: dict = Depends(require_roles(*VIEW))):
    cid = resolve_college_id(current_user, collegeId)
    rows = query_all("SELECT h.*, u.name AS student_name, sp.roll_no, sp.branch, sp.batch_year FROM higher_studies h JOIN student_profiles sp ON sp.id = h.student_id "
                     "JOIN users u ON u.id = sp.user_id WHERE h.college_id = $1 ORDER BY h.id DESC", [cid])
    if status:
        rows = [x for x in rows if x["status"] == status]
    return {"items": [{"id": x["id"], "studentId": x["student_id"], "studentName": x["student_name"], "rollNo": x["roll_no"], "branch": x["branch"], "batchYear": x["batch_year"],
                       "programme": x["programme"], "institution": x["institution"], "admissionYear": x["admission_year"], "proofUrl": x["proof_url"], "status": x["status"],
                       "recordedAt": x["recorded_at"], "reviewedAt": x["reviewed_at"], "reviewNote": x["review_note"]} for x in rows]}


@router.post("/tnp/higher-studies")
def record_higher_studies(body: dict, collegeId: Optional[int] = None, current_user: dict = Depends(require_roles(*EDIT))):
    cid = resolve_college_id(current_user, collegeId)
    sp = query_one("SELECT id FROM student_profiles WHERE id = $1 AND college_id = $2", [body.get("studentId"), cid])
    if not sp:
        raise HTTPException(status_code=404, detail="Student not found.")
    programme, institution = _text(body.get("programme"), "programme", 2, 160), _text(body.get("institution"), "institution", 2, 200)
    year = str(body.get("admissionYear") or "").strip() or None
    if year and not (year.isdigit() and len(year) == 4):
        raise HTTPException(status_code=400, detail="admissionYear must be a four-digit year.")
    proof = str(body.get("proofUrl") or "").strip() or None
    if proof and not proof.lower().startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="proofUrl must be an http(s) link.")
    row = query_one("INSERT INTO higher_studies (college_id, student_id, programme, institution, admission_year, proof_url, status, recorded_by, recorded_at) "
                    "VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8) RETURNING id", [cid, sp["id"], programme, institution, year, proof, current_user["id"], _now()])
    _audit("HIGHER_STUDIES_RECORDED", current_user, cid, row["id"], sp["id"], {"hasProof": bool(proof)})
    return {"id": row["id"], "status": "pending"}


@router.post("/tnp/higher-studies/{hid}/review")
def review_higher_studies(hid: int, body: dict, current_user: dict = Depends(require_roles(*EDIT))):
    cid = resolve_college_id(current_user, None)
    h = query_one("SELECT * FROM higher_studies WHERE id = $1 AND college_id = $2", [hid, cid])
    if not h:
        raise HTTPException(status_code=404, detail="Entry not found.")
    decision = str(body.get("decision") or "")
    if decision not in ("verified", "rejected"):
        raise HTTPException(status_code=400, detail="decision must be verified or rejected.")
    note = _text(body.get("note"), "note", 10, 500)
    if decision == "verified" and not h.get("proof_url"):
        raise HTTPException(status_code=400, detail="An entry cannot be verified without a proof link. Add the proof first.")
    query("UPDATE higher_studies SET status = $1, reviewed_by = $2, reviewed_at = $3, review_note = $4 WHERE id = $5", [decision, current_user["id"], _now(), note, hid])
    _audit("HIGHER_STUDIES_" + decision.upper(), current_user, cid, hid, h["student_id"], {"decision": decision})
    return {"id": hid, "status": decision}


@router.post("/tnp/higher-studies/{hid}/proof")
def add_proof(hid: int, body: dict, current_user: dict = Depends(require_roles(*EDIT))):
    cid = resolve_college_id(current_user, None)
    h = query_one("SELECT * FROM higher_studies WHERE id = $1 AND college_id = $2", [hid, cid])
    if not h:
        raise HTTPException(status_code=404, detail="Entry not found.")
    proof = str(body.get("proofUrl") or "").strip()
    if not proof.lower().startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="proofUrl must be an http(s) link.")
    query("UPDATE higher_studies SET proof_url = $1, status = 'pending' WHERE id = $2", [proof, hid])
    _audit("HIGHER_STUDIES_PROOF_ADDED", current_user, cid, hid, h["student_id"], {})
    return {"id": hid, "status": "pending"}
