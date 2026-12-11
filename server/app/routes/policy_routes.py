"""Versioned eligibility policies, their effects, and reproducible decisions (ED-11)."""
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends

from ..auth import require_roles, resolve_college_id
from ..services import policies as pol

router = APIRouter()
OFFICERS = ("tnp_officer", "college_admin", "main_admin")


@router.get("/tnp/policies")
def list_policies(includeSuperseded: bool = True, collegeId: Optional[int] = None, current_user: dict = Depends(require_roles(*OFFICERS))):
    return {"items": pol.list_for(resolve_college_id(current_user, collegeId), includeSuperseded)}


@router.get("/tnp/policies/{policy_id}/history")
def policy_history(policy_id: int, collegeId: Optional[int] = None, current_user: dict = Depends(require_roles(*OFFICERS))):
    return {"items": pol.history(policy_id, resolve_college_id(current_user, collegeId))}


@router.post("/tnp/policies/{policy_id}/revise", status_code=201)
def revise_policy(policy_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("tnp_officer", "college_admin", "university_admin", "main_admin"))):
    return pol.revise(policy_id, resolve_college_id(current_user, body.get("collegeId")), current_user, body)


@router.post("/tnp/policies/preview")
def preview_policy(body: Dict[str, Any], current_user: dict = Depends(require_roles(*OFFICERS))):
    return pol.preview(resolve_college_id(current_user, body.get("collegeId")), body)


@router.post("/tnp/drives/{drive_id}/adopt-policy")
def adopt_policy(drive_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("tnp_officer", "college_admin", "main_admin"))):
    return pol.adopt_latest(drive_id, resolve_college_id(current_user, body.get("collegeId")), current_user, body.get("reason") or "")


@router.get("/tnp/eligibility/decisions")
def list_decisions(studentId: Optional[int] = None, driveId: Optional[int] = None, collegeId: Optional[int] = None, current_user: dict = Depends(require_roles(*OFFICERS))):
    return {"items": pol.decisions(resolve_college_id(current_user, collegeId), studentId, driveId)}


@router.get("/tnp/eligibility/decisions/{decision_id}/replay")
def replay_decision(decision_id: int, collegeId: Optional[int] = None, current_user: dict = Depends(require_roles(*OFFICERS))):
    return pol.replay(decision_id, resolve_college_id(current_user, collegeId))
