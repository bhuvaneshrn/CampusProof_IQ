"""GET /api/perf/summary (main_admin only). Mount: app.include_router(perf_routes.router, prefix="/api")"""
from fastapi import APIRouter, Depends

from .. import perf
from ..auth import require_roles
from ..db import pool_stats

router = APIRouter()


@router.get("/perf/summary")
def perf_summary(current_user: dict = Depends(require_roles("main_admin"))):
    return {**perf.summary(), "pool": pool_stats()}