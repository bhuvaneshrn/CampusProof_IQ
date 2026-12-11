"""Training recommendations from measured gaps, and the measured effect of programmes (ED-08)."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from ..auth import require_roles, resolve_college_id
from ..services import training_impact as ti

router = APIRouter()
VIEW = ("tnp_officer", "college_admin", "main_admin")


@router.get("/tnp/training/recommendations")
def recommendations(days: int = Query(90, ge=7, le=365), collegeId: Optional[int] = None, current_user: dict = Depends(require_roles(*VIEW))):
    return ti.recommendations(resolve_college_id(current_user, collegeId), days)


@router.get("/tnp/training/impact")
def impacts(collegeId: Optional[int] = None, current_user: dict = Depends(require_roles(*VIEW))):
    return {"programmes": ti.all_impacts(resolve_college_id(current_user, collegeId)), "minimumGroup": ti.MIN_N}


@router.get("/tnp/training/impact/{programme_id}")
def impact(programme_id: int, collegeId: Optional[int] = None, current_user: dict = Depends(require_roles(*VIEW))):
    out = ti.impact(resolve_college_id(current_user, collegeId), programme_id)
    if not out:
        raise HTTPException(status_code=404, detail="Programme not found.")
    return out
