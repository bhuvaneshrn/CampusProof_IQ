"""The one place a drive application changes stage (ED-26). Records the change with who and when, and keeps the student's placement
record consistent with their offers, so every screen and export reads the same facts.

Offered or Joined  -> the student is placed, with the offer package (else the drive's package).
Back out of an offer (Rejected or Withdrawn) with no other live offer -> the placement this drive created is withdrawn.
"""
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import HTTPException

from ..db import query, query_all, query_one
from .kpis import OFFER_STAGES

STAGES = ("Registered", "Shortlisted", "Interviewing", "Offered", "Joined", "Rejected", "Withdrawn")
PIPELINE = ("Registered", "Shortlisted", "Interviewing", "Offered", "Joined")
CLOSED = ("Rejected", "Withdrawn")
RECRUITER_MAY_SET = ("Shortlisted", "Interviewing", "Offered", "Rejected")
REASON_MIN = 10
# What the student sees as the state of their offer, kept in step with the stage so no screen contradicts another.
OFFER_STATUS = {"Registered": "none", "Shortlisted": "none", "Interviewing": "none", "Offered": "offered", "Joined": "accepted"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def record_change(app: Dict[str, Any], from_stage: Optional[str], to_stage: str, actor: Optional[dict]) -> None:
    if from_stage == to_stage:
        return
    query("INSERT INTO application_stage_events (college_id, application_id, student_id, drive_id, from_stage, to_stage, actor_id, actor_role, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
          [app.get("college_id"), app["id"], app.get("student_id"), app.get("drive_id"), from_stage, to_stage, (actor or {}).get("id"), (actor or {}).get("role"), _now()])


def apply_stage(app_before: Dict[str, Any], new_stage: Optional[str], actor: Optional[dict], offer_package: Optional[float] = None) -> Dict[str, Any]:
    """Call after drive_applications has been updated. `app_before` is the row as it was before the update."""
    if not new_stage:
        return {"changed": False}
    old = app_before.get("stage")
    record_change(app_before, old, new_stage, actor)
    if old != new_stage:
        sync_offer_status(app_before["id"], old, new_stage)
    placed = withdrawn = False
    drive = query_one("SELECT company_name, package_lpa FROM drives WHERE id = $1", [app_before.get("drive_id")]) or {}
    if new_stage in OFFER_STAGES:
        row = query_one("SELECT offer_package_lpa FROM drive_applications WHERE id = $1", [app_before["id"]]) or {}
        pkg = offer_package if offer_package else (row.get("offer_package_lpa") or drive.get("package_lpa") or 0)
        query("UPDATE student_profiles SET placement_status = 'placed', placed_company = $1, placed_package_lpa = $2 WHERE id = $3",
              [drive.get("company_name"), float(pkg or 0), app_before["student_id"]])
        placed = True
    elif old in OFFER_STAGES and new_stage in ("Rejected", "Withdrawn"):
        others = query_all("SELECT id FROM drive_applications WHERE student_id = $1 AND id <> $2 AND stage IN ('Offered','Joined')", [app_before["student_id"], app_before["id"]])
        sp = query_one("SELECT placed_company FROM student_profiles WHERE id = $1", [app_before["student_id"]]) or {}
        if not others and sp.get("placed_company") == drive.get("company_name"):
            query("UPDATE student_profiles SET placement_status = 'unplaced', placed_company = NULL, placed_package_lpa = 0 WHERE id = $1", [app_before["student_id"]])
            withdrawn = True
    return {"changed": old != new_stage, "from": old, "to": new_stage, "placed": placed, "placementWithdrawn": withdrawn}


def allowed_next(stage: Optional[str], role: str = "tnp_officer") -> Dict[str, Any]:
    """Stages an application may move to from `stage`. `forward` need no reason; `correction` (going back, reopening, leaving Joined) need one."""
    cur = stage or "Registered"
    if cur in CLOSED:
        forward, correction = [], ["Registered", "Shortlisted", "Interviewing"]            # reopening a closed application is a recorded correction
    else:
        i = PIPELINE.index(cur) if cur in PIPELINE else 0
        later = [x for x in PIPELINE[i + 1:] if x != "Joined" or cur == "Offered"]       # Joined is reached only from an offer
        forward = later + [x for x in CLOSED]
        correction = list(PIPELINE[:i]) + (["Withdrawn"] if cur == "Joined" else [])
        if cur == "Joined":
            forward = []
    if role == "recruiter":
        forward = [x for x in forward if x in RECRUITER_MAY_SET]
        correction = []
    return {"forward": forward, "correction": correction}


def check_transition(old: Optional[str], new: str, role: str, reason: Optional[str], rejection_reason: Optional[str] = None,
                     package_known: bool = True) -> Optional[str]:
    """Raises 4xx when the move is not allowed or lacks what it needs. Returns the correction reason when one was required."""
    if new not in STAGES:
        raise HTTPException(status_code=400, detail=f"stage must be one of: {', '.join(STAGES)}.")
    cur = old or "Registered"
    if new == cur:
        return None
    ok = allowed_next(cur, role)
    if new not in ok["forward"] and new not in ok["correction"]:
        if role == "recruiter" and new not in RECRUITER_MAY_SET:
            raise HTTPException(status_code=403, detail=f"A recruiter cannot set an application to {new}. The placement officer does that.")
        raise HTTPException(status_code=409, detail=f"An application cannot move from {cur} to {new}." + (f" From {cur} it can go to: {', '.join(ok['forward'] + ok['correction']) or 'nothing'}." if ok["forward"] or ok["correction"] else ""))
    note = (reason or "").strip()
    if new in ok["correction"] and len(note) < REASON_MIN:
        raise HTTPException(status_code=400, detail=f"Moving {cur} → {new} corrects an earlier step. Give the reason (at least {REASON_MIN} characters).")
    if new == "Rejected" and len((rejection_reason or reason or "").strip()) < 5:
        raise HTTPException(status_code=400, detail="Say why the student is not continuing (rejectionReason), so they are told accurately.")
    if new in OFFER_STAGES and not package_known:
        raise HTTPException(status_code=400, detail="Enter the offer package (LPA). The drive has none recorded and a placement without a package would distort every report.")
    return note or None


def sync_offer_status(app_id: int, old: Optional[str], new: str) -> None:
    """Keep offer_status consistent with the stage after a change."""
    if new in OFFER_STATUS:
        status = OFFER_STATUS[new]
    elif new in CLOSED and old in OFFER_STAGES:
        status = "declined" if new == "Withdrawn" else "rescinded"
    else:
        return
    query("UPDATE drive_applications SET offer_status = $1 WHERE id = $2", [status, app_id])
