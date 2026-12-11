"""At-risk outlook for placement officers (ED-18). Suggestions only: a person reviews every flag, and the review is audited.

Nothing here changes placement status, eligibility, registrations or what recruiters can see. Students are not notified
automatically, so no adverse label can reach a student or a recruiter without a human decision.
"""
import json
from datetime import datetime, timezone
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Query

from ..auth import get_tenant_row, require_roles, resolve_college_id
from ..db import query, query_all, query_one, safe_json_parse, transactional
from ..services import risk
from ..services import agents
from ..services.audit import log_audit
from ..services.evaluations import machine_overall

router = APIRouter()
RISK_ROLES = ("tnp_officer", "college_admin", "main_admin")

DECISIONS = {"confirm": "confirmed", "dismiss": "dismissed", "defer": "deferred"}
DISMISS_VALID_DAYS = 30
DEFER_VALID_DAYS = 14
REOPEN_IF_RISK_RISES_BY = 0.10


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_ts(value: Any):
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00").replace(" ", "T"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def _latest_reviews(college_id: int) -> Dict[int, dict]:
    rows = query_all("SELECT id, actor_name, details_json, created_at FROM audit_logs WHERE college_id = $1 AND action = 'RISK_FLAG_REVIEWED' ORDER BY id",
                     [college_id])
    out: Dict[int, dict] = {}
    for r in rows:
        d = safe_json_parse(r.get("details_json"), {}) or {}
        if d.get("studentId") is not None:
            out[int(d["studentId"])] = {"decision": d.get("decision"), "note": d.get("note"), "reviewer": r.get("actor_name"),
                                        "at": d.get("reviewedAt") or str(r.get("created_at")), "probabilityAtReview": d.get("probabilityAtReview"),
                                        "interventionId": d.get("interventionId")}
    return out


def _review_state(flagged: bool, prob: float, review: dict) -> str:
    """needs_review | confirmed | dismissed | deferred | reopened | not_flagged"""
    if not flagged:
        return "not_flagged"
    if not review:
        return "needs_review"
    at = _parse_ts(review.get("at"))
    age = (_now() - at).days if at else 10_000
    rose = prob - float(review.get("probabilityAtReview") or 0) >= REOPEN_IF_RISK_RISES_BY
    if review["decision"] == "confirmed":
        return "reopened" if rose else "confirmed"
    if review["decision"] == "dismissed":
        return "reopened" if (rose or age > DISMISS_VALID_DAYS) else "dismissed"
    if review["decision"] == "deferred":
        return "needs_review" if age > DEFER_VALID_DAYS else "deferred"
    return "needs_review"


def _load(college_id: int, only_student: int = None) -> List[dict]:
    where, params = "sp.college_id = $1 AND u.status <> 'deleted'", [college_id]
    if only_student is not None:
        where += " AND sp.id = $2"
        params.append(only_student)
    students = query_all(f"SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE {where} ORDER BY sp.id", params)
    skills = query_all("SELECT student_id, state FROM skills WHERE college_id = $1", [college_id])
    attempts = query_all("SELECT * FROM mock_attempts WHERE college_id = $1 ORDER BY id", [college_id])
    snaps = query_all("SELECT student_id, readiness, task_completion_pct, created_at FROM progress_snapshots WHERE college_id = $1 ORDER BY created_at, id", [college_id])
    apps = query_all("SELECT student_id, stage FROM drive_applications WHERE college_id = $1", [college_id])

    def group(rows):
        g: Dict[int, list] = {}
        for r in rows:
            g.setdefault(r["student_id"], []).append(r)
        return g
    g_sk, g_at, g_sn, g_ap = group(skills), group(attempts), group(snaps), group(apps)
    reviews = _latest_reviews(college_id)
    out = []
    for s in students:
        sid = s["id"]
        pcts = [p for p in (machine_overall(a)["pct"] for a in g_at.get(sid, [])) if p is not None]
        result = risk.score_student(s, g_sk.get(sid, []), pcts, g_sn.get(sid, []), g_ap.get(sid, []))
        placed = s.get("placement_status") == "placed"
        review = reviews.get(sid)
        out.append({
            "studentId": sid, "name": s["name"], "rollNo": s.get("roll_no"), "branch": s.get("branch"), "batchYear": s.get("batch_year"),
            "gender": s.get("gender"), "category": s.get("category"), "placed": placed,
            "verifiedSkills": sum(1 for k in g_sk.get(sid, []) if k.get("state") == "Verified"),
            **result, "review": review,
            "reviewState": "placed" if placed else _review_state(result["suggestedFlag"], result["probabilityUnplaced"], review),
        })
    return out


def _public(row: dict) -> dict:
    """Protected attributes are used only for the aggregate fairness view, never returned per student."""
    return {k: v for k, v in row.items() if k not in ("gender", "category")}


@router.get("/tnp/at-risk")
def at_risk_overview(collegeId: int = Query(None), includeReviewed: bool = Query(True), current_user: dict = Depends(require_roles(*RISK_ROLES))):
    cid = resolve_college_id(current_user, collegeId)
    rows = _load(cid)
    active = [r for r in rows if not r["placed"]]
    flagged = [r for r in active if r["suggestedFlag"]]
    listing = sorted(flagged if not includeReviewed else active, key=lambda r: -r["probabilityUnplaced"])
    if not includeReviewed:
        listing = [r for r in listing if r["reviewState"] in ("needs_review", "reopened")]
    counts: Dict[str, int] = {}
    for r in flagged:
        counts[r["reviewState"]] = counts.get(r["reviewState"], 0) + 1
    return {
        "model": {"version": risk.MODEL_VERSION, "horizonMonths": risk.HORIZON_MONTHS, "flagThreshold": risk.FLAG_THRESHOLD,
                  "type": "Transparent weighted prior (not machine-learned)",
                  "inputs": ["readiness score", "verified skills", "mock-drive results and trend", "CGPA", "backlogs", "drive participation",
                             "learning-task completion", "readiness trend"],
                  "excludedInputs": ["gender", "category", "caste/religion or any other protected attribute"],
                  "humanReview": "Every flag is a suggestion. Nothing changes for the student or recruiters until a staff member reviews it.",
                  "disclaimer": "Probability is an estimate that a student is still unplaced at the horizon; see calibration for how far to trust it."},
        "summary": {"students": len(rows), "placed": len(rows) - len(active), "flagged": len(flagged),
                    "insufficientData": sum(1 for r in active if r["band"] == "insufficient_data"), "byReviewState": counts},
        "students": [_public(r) for r in listing],
        "calibration": risk.calibration_report([{"probabilityUnplaced": r["probabilityUnplaced"], "placed": r["placed"]} for r in rows
                                                if r["band"] != "insufficient_data"]),
        "fairness": risk.fairness_report([r for r in active if r["band"] != "insufficient_data"]),
        "generatedAt": _now().replace(microsecond=0).isoformat(),
    }


@router.get("/tnp/at-risk/{student_id}")
def at_risk_detail(student_id: int, current_user: dict = Depends(require_roles(*RISK_ROLES))):
    student = get_tenant_row(current_user, "student_profiles", student_id)
    rows = _load(student["college_id"], only_student=student_id)
    if not rows:
        raise HTTPException(status_code=404, detail="Student not found.")
    history = []
    for r in query_all("SELECT actor_name, details_json, created_at FROM audit_logs WHERE college_id = $1 AND action = 'RISK_FLAG_REVIEWED' ORDER BY id DESC",
                       [student["college_id"]]):
        d = safe_json_parse(r.get("details_json"), {}) or {}
        if d.get("studentId") == student_id:
            history.append({"decision": d.get("decision"), "note": d.get("note"), "reviewer": r.get("actor_name"), "at": d.get("reviewedAt"),
                            "probabilityAtReview": d.get("probabilityAtReview"), "modelVersion": d.get("modelVersion")})
    return {"student": _public(rows[0]), "reviewHistory": history}


@router.post("/tnp/at-risk/{student_id}/review", status_code=201)
@transactional
def review_flag(student_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*RISK_ROLES))):
    student = get_tenant_row(current_user, "student_profiles", student_id)
    decision = DECISIONS.get(str(body.get("decision") or "").lower())
    if not decision:
        raise HTTPException(status_code=400, detail="decision must be confirm, dismiss or defer.")
    note = str(body.get("note") or "").strip()
    if len(note) < 10:
        raise HTTPException(status_code=400, detail="A review note of at least 10 characters is required.")
    rows = _load(student["college_id"], only_student=student_id)
    if not rows:
        raise HTTPException(status_code=404, detail="Student not found.")
    cur = rows[0]
    if cur["placed"]:
        raise HTTPException(status_code=409, detail="This student is already placed; there is nothing to flag.")
    if cur["band"] == "insufficient_data":
        raise HTTPException(status_code=409, detail="Not enough data to assess this student; collect more records instead of reviewing a flag.")
    now = _now().replace(microsecond=0).isoformat()
    intervention_id = None
    if decision == "confirmed" and body.get("createIntervention", True):
        reasons = "; ".join(cur["topReasons"]) or "Elevated placement risk"
        row = query_one(
            """INSERT INTO student_interventions (college_id, student_id, reason, status, priority, readiness_before, skills_before_count,
                   action_plan, history_json, created_by, updated_at)
               VALUES ($1,$2,$3,'Pending',$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP) RETURNING id""",
            [student["college_id"], student_id, f"At-risk outlook ({risk.HORIZON_MONTHS} months), confirmed by staff: {reasons}"[:500],
             "High" if cur["band"] == "high" else "Medium", float(student.get("readiness_score") or 0),
             cur["verifiedSkills"],
             note, json.dumps([{"at": now, "by": current_user["name"], "role": current_user["role"], "event": "Created from at-risk review",
                                "status": "Pending", "note": note}]), current_user["id"]])
        intervention_id = row["id"] if row else None
    log_audit("RISK_FLAG_REVIEWED", college_id=student["college_id"], actor_id=current_user["id"], actor_name=current_user["name"],
              actor_role=current_user["role"], target_type="student", target_id=str(student_id), student_id=student_id,
              details={"studentId": student_id, "decision": decision, "note": note, "reviewedAt": now, "interventionId": intervention_id,
                       "probabilityAtReview": cur["probabilityUnplaced"], "band": cur["band"], "confidence": cur["confidence"],
                       "modelVersion": risk.MODEL_VERSION, "horizonMonths": risk.HORIZON_MONTHS,
                       "inputs": [{"key": f["key"], "value": f["value"], "used": f["used"], "points": f["points"]} for f in cur["factors"]]})
    agents.record("profiling", "review_at_risk_flag", student["college_id"], f"A staff member {decision} the at-risk outlook. No label was applied automatically.",
                  subject_type="student", subject_id=student_id, student_id=student_id,
                  inputs={"modelVersion": risk.MODEL_VERSION, "horizonMonths": risk.HORIZON_MONTHS}, outputs={"decision": decision, "band": cur["band"], "interventionId": intervention_id},
                  confidence=cur["confidence"])
    return {"message": f"Flag {decision}." + (" An intervention was opened." if intervention_id else ""), "decision": decision,
            "interventionId": intervention_id}
