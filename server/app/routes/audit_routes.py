"""Audit endpoints. Mount with:  app.include_router(audit_routes.router, prefix="/api")"""
import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from ..auth import get_tenant_row, require_roles, resolve_college_id
from ..db import query_all
from ..services.audit import PLATFORM_CHAIN, verify_chain

router = APIRouter()


@router.get("/audit/verify")
def audit_verify(collegeId: Optional[int] = Query(None),
                       current_user: dict = Depends(require_roles("tnp_officer", "college_admin", "university_admin", "main_admin"))):
    """Re-computes the whole hash chain. collegeId=0 verifies the platform chain (main_admin only)."""
    if collegeId == 0:
        if current_user["role"] != "main_admin":
            raise HTTPException(status_code=403, detail="Only the main admin can verify the platform chain.")
        return verify_chain(PLATFORM_CHAIN)
    return verify_chain(resolve_college_id(current_user, collegeId))


@router.get("/audit/student/{student_id}/timeline")
def student_timeline(student_id: int, limit: int = Query(200, ge=1, le=1000),
                           current_user: dict = Depends(require_roles("tnp_officer", "college_admin", "main_admin", "mentor", "dept_coordinator"))):
    """Placement Flight Recorder: every recorded event about one student, oldest first."""
    student = get_tenant_row(current_user, "student_profiles", student_id)       # same college or 404
    if current_user["role"] in ("mentor", "dept_coordinator"):
        from ..services.access import require_student_access
        require_student_access(current_user, student)                           # allocated students / own department only
    rows = query_all(
        "SELECT seq, ts, action, actor_role, actor_name, target_type, target_id, details_json, policy_version, entry_hash "
        "FROM audit_logs WHERE college_id = $1 AND (student_id = $2 OR (target_type = 'student' AND target_id = $3)) "
        "ORDER BY id ASC LIMIT $4", [student["college_id"], student["id"], str(student["id"]), limit])
    for r in rows:
        try:
            r["details"] = json.loads(r.pop("details_json") or "{}")
        except Exception:
            r["details"] = {}
    return {"studentId": student["id"], "events": rows}