"""Fairness monitoring with a human review step (ED-21)."""
import json
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from ..auth import require_roles, resolve_college_id
from ..db import query, query_all, query_one, transactional
from ..services import fairness
from ..services.audit import log_audit
from ..services.agents import _now

router = APIRouter()
VIEW_ROLES = ("tnp_officer", "college_admin", "main_admin")
DECIDE_ROLES = ("tnp_officer", "college_admin")
DECISIONS = {
    "no_action": "No action: the gap is explained by factors unrelated to the protected attribute",
    "action_planned": "Action planned: outreach, training or process change to close the gap",
    "data_issue": "Data issue: group labels or outcomes are recorded wrongly and will be corrected",
}


class Decision(BaseModel):
    decision: str
    note: str


def report_for(cid: int) -> Dict[str, Any]:
    students = query_all("SELECT sp.*, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted'", [cid])
    apps = query_all("SELECT student_id, stage FROM drive_applications WHERE college_id = $1", [cid])
    from ..services.university_policies import college_university_policies
    return fairness.compute(students, apps, threshold=float(college_university_policies(cid)["fairnessThresholdRatio"]))


def _view(r: Dict[str, Any]) -> Dict[str, Any]:
    return {"id": r["id"], "dimension": r["dimension"], "outcome": r["outcome"], "group": r["group_name"], "metrics": json.loads(r.get("metrics_json") or "{}"),
            "status": r["status"], "decision": r.get("decision"), "decisionNote": r.get("decision_note"), "decidedBy": r.get("decided_by_name"),
            "decidedAt": r.get("decided_at"), "createdAt": r["created_at"]}


@router.get("/tnp/fairness")
def get_fairness(current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    rep = report_for(cid)
    rows = query_all("SELECT * FROM fairness_reviews WHERE college_id = $1 ORDER BY id DESC LIMIT 200", [cid])
    open_keys = {(r["dimension"], r["outcome"], r["group_name"]) for r in rows if r["status"] == "open"}
    for f in rep["flagged"]:
        f["reviewOpen"] = (f["dimension"], f["outcome"], f["group"]) in open_keys
    return {"report": rep, "reviews": [_view(r) for r in rows], "openReviews": sum(1 for r in rows if r["status"] == "open"), "decisions": DECISIONS}


@router.post("/tnp/fairness/scan")
@transactional
def scan(current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    """Open a review for every flagged group that has none open. Nothing changes for students."""
    cid = resolve_college_id(current_user)
    rep = report_for(cid)
    open_keys = {(r["dimension"], r["outcome"], r["group_name"]) for r in query_all("SELECT dimension, outcome, group_name FROM fairness_reviews WHERE college_id = $1 AND status = 'open'", [cid])}
    opened = 0
    for f in rep["flagged"]:
        key = (f["dimension"], f["outcome"], f["group"])
        if key in open_keys:
            continue
        row = query_one("INSERT INTO fairness_reviews (college_id, dimension, outcome, group_name, metrics_json, opened_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
                        [cid, f["dimension"], f["outcome"], f["group"], json.dumps(f), current_user["id"], _now()])
        opened += 1
        log_audit("FAIRNESS_REVIEW_OPENED", college_id=cid, actor_id=current_user["id"], actor_name=current_user["name"], actor_role=current_user["role"],
                  target_type="fairness_review", target_id=str(row["id"]),
                  details={"dimension": f["dimension"], "outcome": f["outcome"], "group": f["group"], "impactRatio": f["impactRatio"], "n": f["n"]})
    return {"opened": opened, "flagged": len(rep["flagged"])}


@router.post("/tnp/fairness/reviews/{review_id}/decide")
@transactional
def decide(review_id: int, body: Decision, current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    row = query_one("SELECT * FROM fairness_reviews WHERE id = $1 AND college_id = $2", [review_id, cid])
    if not row:
        raise HTTPException(status_code=404, detail="Review not found.")
    if row["status"] != "open":
        raise HTTPException(status_code=409, detail="This review was already decided.")
    if body.decision not in DECISIONS:
        raise HTTPException(status_code=400, detail=f"decision must be one of: {', '.join(DECISIONS)}.")
    note = (body.note or "").strip()
    if len(note) < 20:
        raise HTTPException(status_code=400, detail="Write at least 20 characters explaining the decision; it is kept in the audit trail.")
    query("UPDATE fairness_reviews SET status = 'decided', decision = $1, decision_note = $2, decided_by = $3, decided_by_name = $4, decided_at = $5 WHERE id = $6",
          [body.decision, note[:1000], current_user["id"], current_user["name"], _now(), review_id])
    log_audit("FAIRNESS_REVIEW_DECIDED", college_id=cid, actor_id=current_user["id"], actor_name=current_user["name"], actor_role=current_user["role"],
              target_type="fairness_review", target_id=str(review_id),
              details={"dimension": row["dimension"], "group": row["group_name"], "decision": body.decision, "note": note[:500]})
    return {"ok": True}
