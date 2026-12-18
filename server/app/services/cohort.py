"""Shared year / department cohort scoping for T&P analytics.

One place decides which students a request may look at, so every analytics page (cohort heatmap, mock results, skill
gaps, readiness, training impact) filters the same way and a department coordinator can never widen their own scope:
the coordinator's department is taken from their account and a different one in the request is refused.

Student year follows the platform's existing convention (also used by notification segments and mock results): in
academic year 2026-27 the 2026 batch is BE, 2027 is TE, 2028 is SE and 2029 is FE.
"""
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException

from ..auth import resolve_college_id
from ..db import query_all
from .access import coordinator_department, same_text

YEARS = ("FE", "SE", "TE", "BE")
_OFFSET = {"BE": 0, "TE": 1, "SE": 2, "FE": 3}


def current_ay_start(today: Optional[datetime] = None) -> int:
    now = today or datetime.now(timezone.utc)
    return now.year if now.month >= 6 else now.year - 1


def batch_for_year(year: str, ay_start: Optional[int] = None) -> str:
    return str((ay_start or current_ay_start()) + _OFFSET[year])


def year_of(batch: Any, ay_start: Optional[int] = None) -> Optional[str]:
    try:
        gap = int(str(batch)[:4]) - (ay_start or current_ay_start())
    except (TypeError, ValueError):
        return None
    return {v: k for k, v in _OFFSET.items()}.get(gap)


class Scope:
    def __init__(self, user: dict, college_id: int, department: Optional[str], year: Optional[str], batch: Optional[str], locked: bool):
        self.user, self.college_id, self.department, self.year, self.batch, self.locked = user, college_id, department, year, batch, locked
        self.ay_start = current_ay_start()

    def describe(self) -> str:
        parts = [f"Department: {self.department or 'All'}", f"Year: {self.year or 'All'}"] + ([f"Batch: {self.batch}"] if self.batch else [])
        return " | ".join(parts)


def resolve(user: dict, department: Optional[str] = None, year: Optional[str] = None, batch: Optional[str] = None,
            college_id: Optional[Any] = None, institution: bool = False) -> Scope:
    """`institution=True` drops the year / batch / department filters (overall view). A coordinator's overall view is
    still their own department."""
    cid = resolve_college_id(user, college_id)
    dept = (department or "").strip() or None
    year = (year or "").strip().upper() or None
    batch = (batch or "").strip() or None
    if year and year not in YEARS:
        raise HTTPException(status_code=400, detail=f"year must be one of {', '.join(YEARS)}.")
    locked = user.get("role") == "dept_coordinator"
    if locked:
        own = coordinator_department(user)
        if dept and not same_text(dept, own):
            raise HTTPException(status_code=403, detail="You can only view data of your own department.")
        dept = own
    if institution:
        dept, year, batch = (dept if locked else None), None, None
    return Scope(user, cid, dept, year, batch, locked)


def students(scope: Scope, ignore_department: bool = False, ignore_year: bool = False) -> List[dict]:
    """Students in scope with their derived year. Deleted accounts are excluded."""
    sql = """SELECT sp.id, sp.user_id, u.name, sp.roll_no, sp.branch, sp.batch_year, sp.division
             FROM student_profiles sp JOIN users u ON u.id = sp.user_id
             WHERE sp.college_id = $1 AND u.status <> 'deleted'"""
    params: List[Any] = [scope.college_id]
    dept = None if (ignore_department and not scope.locked) else scope.department
    if dept:
        params.append(dept.lower())
        sql += f" AND LOWER(sp.branch) = ${len(params)}"
    out = []
    for r in query_all(sql + " ORDER BY u.name", params):
        yr = year_of(r.get("batch_year"), scope.ay_start)
        if not ignore_year:
            if scope.year and yr != scope.year:
                continue
            if scope.batch and str(r.get("batch_year")) != scope.batch:
                continue
        out.append({**r, "studentYear": yr})
    return out


def options(user: dict, college_id: Optional[Any] = None) -> Dict[str, Any]:
    """What the shared filter bar offers: only values that exist in the caller's own scope."""
    scope = resolve(user, college_id=college_id)
    rows = students(scope, ignore_year=True)
    years = []
    for y in YEARS:
        b = batch_for_year(y, scope.ay_start)
        years.append({"id": y, "batch": b, "students": sum(1 for r in rows if r["studentYear"] == y)})
    return {
        "departments": sorted({r["branch"] for r in rows if r.get("branch")}), "years": years,
        "batches": sorted({str(r["batch_year"]) for r in rows if r.get("batch_year")}),
        "lockedDepartment": scope.department if scope.locked else None, "academicYearStart": scope.ay_start,
        "totalStudents": len(rows),
    }
