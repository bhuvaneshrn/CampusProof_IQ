# #####################################################################################
# DO NOT COPY THIS FILE OVER student_routes.py / auth_routes.py.
# Run from the server folder:   python tools/apply_perf.py        (backs up, validates, refuses damaged files)
# #####################################################################################
"""Replacement functions: student_dashboard (student_routes.py); get_me, get_colleges (auth_routes.py)."""
from fastapi import APIRouter, Depends

from ..auth import get_current_user, require_roles

router = APIRouter()
_COLLEGES_CACHE = {"at": 0.0, "data": None}


@router.get("/dashboard")
def student_dashboard(current_user: dict = Depends(require_roles("student"))):
    from ..fastpaths import student_dashboard_data
    return student_dashboard_data(current_user["id"], ROLE_REQUIREMENTS)


@router.get("/me")
def get_me(current_user: dict = Depends(get_current_user)):
    from ..fastpaths import me_data
    return me_data(current_user["id"])


@router.get("/colleges")
def get_colleges():
    """Public, rarely-changing list: cached in-process for 30 s and by the browser for 60 s."""
    import time
    from fastapi.responses import JSONResponse
    now = time.monotonic()
    if _COLLEGES_CACHE["data"] is None or now - _COLLEGES_CACHE["at"] > 30:
        _COLLEGES_CACHE["data"] = {
            "colleges": query_all("SELECT id, name, code, city, tier, status FROM colleges ORDER BY id ASC"),
            "departments": query_all("SELECT id, college_id, name, code FROM departments ORDER BY id ASC"),
        }
        _COLLEGES_CACHE["at"] = now
    return JSONResponse(content=_COLLEGES_CACHE["data"], headers={"Cache-Control": "public, max-age=60"})