
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv

# --------------------------------------------------
# ENVIRONMENT CONFIGURATION
# --------------------------------------------------

BASE_DIR = Path(__file__).resolve().parent.parent

load_dotenv(BASE_DIR / ".env")
load_dotenv()

PROD = (
    os.getenv("APP_ENV") or "development"
).strip().lower() == "production"
PUBLIC_DEMO_ACCESS = (os.getenv("PUBLIC_DEMO_ACCESS") or "").strip().lower() == "true"
SEED_DEMO_DATA = (os.getenv("SEED_DEMO_DATA") or "").strip().lower() == "true"

if PROD and PUBLIC_DEMO_ACCESS:
    raise RuntimeError("PUBLIC_DEMO_ACCESS cannot be enabled when APP_ENV=production.")
if PUBLIC_DEMO_ACCESS and not SEED_DEMO_DATA:
    raise RuntimeError("PUBLIC_DEMO_ACCESS requires SEED_DEMO_DATA=true.")
if PUBLIC_DEMO_ACCESS and len((os.getenv("DEMO_ACCOUNT_PASSWORD") or "").strip()) < 16:
    raise RuntimeError("PUBLIC_DEMO_ACCESS requires a DEMO_ACCOUNT_PASSWORD of at least 16 characters.")


# --------------------------------------------------
# APPLICATION IMPORTS
# --------------------------------------------------

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from .observability import configure_logging, observe_request, registry
from .redis_store import redis_client
from .mfa import cipher

configure_logging()
log = logging.getLogger("campusproof.api")

from .db import get_db_mode, init_db, query, query_one, set_rls_college_id

from .routes import (
    admin_routes,
    ai_routes,
    allocation_routes,
    dept_routes,
    risk_routes,
    mail_proposal_routes,
    invitation_routes,
    credential_routes,
    jd_routes,
    question_bank_routes,
    recruiter_search_routes,
    agent_routes,
    fairness_routes,
    report_routes,
    accreditation_routes,
    policy_routes,
    training_routes,
    privacy_routes,
    audit_routes,
    auth_routes,
    branding_routes,
    browser_checks_routes,
    files_routes,
    mentor_routes,
    mentor_records_routes,
    mock_results_routes,
    placement_ops_routes,
    roles_routes,
    skill_heatmap_routes,
    student_portal_routes,
    student_routes,
    support_routes,
)
from .migration_head import find_head
from .seed import seed_if_empty
from .services.audit import ensure_audit_schema


migration_head = find_head()


def check_database():
    if get_db_mode() == "neon-postgres":
        try:
            rows = query("SELECT version_num FROM alembic_version")
        except Exception:
            rows = []
        applied = sorted(row["version_num"] for row in rows)
        if applied != [migration_head]:
            raise RuntimeError(
                f"Database is at Alembic revision {', '.join(applied) or 'none'}, but this code needs {migration_head}. "
                "Run `python -m alembic -c server/alembic.ini upgrade head` against the same DATABASE_URL, then restart."
            )
    else:
        query_one("SELECT 1")
    from .services import tenancy
    bad = tenancy.silo_violations()
    if bad:
        raise RuntimeError("TENANCY_SILO is set but this database holds other tenants' data: " + "; ".join(bad[:5]))


# --------------------------------------------------
# APPLICATION LIFESPAN
# --------------------------------------------------

@asynccontextmanager
async def lifespan(app: FastAPI):

    # Initialize database and optional demo data.
    if (
        (os.getenv("SEED_DEMO_DATA") or "").strip().lower() == "true"
        and not PROD
    ):
        seed_if_empty()
    else:
        init_db()

    check_database()

    # Initialize append-only audit schema.
    ensure_audit_schema()

    # Uploaded files are stored in PostgreSQL (CREATE TABLE IF NOT EXISTS, so no Alembic revision is needed).
    from .services import file_store
    file_store.ensure_table()

    if os.getenv("CELERY_BROKER_URL") and not (redis_client() and os.getenv("CELERY_RESULT_BACKEND")):
        raise RuntimeError("Queued analysis requires REDIS_URL and CELERY_RESULT_BACKEND.")
    if PROD:
        cipher()
        if redis_client() is None:
            raise RuntimeError("REDIS_URL is required in production.")
    log.info("API started", extra={"fields": {"database_mode": get_db_mode()}})
    snapshot_task = _start_health_snapshots()
    jd_scan_task = _start_jd_scanner()
    yield
    if snapshot_task:
        snapshot_task.cancel()
    if jd_scan_task:
        jd_scan_task.cancel()
    log.info("API stopping")


def _start_jd_scanner():
    if (os.getenv("JD_AUTO_SCAN_ENABLED") or "true").strip().lower() != "true":
        return None
    import asyncio
    from .services.jd_scanner import scan_all_active_jds

    async def _loop():
        while True:
            await asyncio.sleep(21600)  # every 6 hours
            try:
                await asyncio.to_thread(scan_all_active_jds)
            except Exception as err:
                log.warning("Scheduled JD scan skipped: %s", err)

    return asyncio.create_task(_loop())


def _start_health_snapshots():
    """Optional scheduled health checks for uptime history. Off by default: on Neon a periodic query
    keeps the compute awake (see DB_KEEPALIVE_SECONDS in db.py for the same trade-off)."""
    import asyncio
    from functools import partial
    from .services.health import run_checks

    try:
        interval = int(os.getenv("HEALTH_SNAPSHOT_SECONDS") or 0)
    except ValueError:
        interval = 0
    if interval <= 0:
        return None

    async def loop():
        while True:
            await asyncio.sleep(max(60, interval))
            try:
                await asyncio.to_thread(partial(run_checks, migration_head))
            except Exception as error:
                log.warning("Scheduled health check failed (%s)", type(error).__name__)

    return asyncio.create_task(loop())


# --------------------------------------------------
# FASTAPI APPLICATION
# --------------------------------------------------

app = FastAPI(
    title="CampusProof IQ API (Python)",
    lifespan=lifespan,
    docs_url=None if PROD else "/docs",
    redoc_url=None,
    openapi_url=None if PROD else "/openapi.json",
)


# --------------------------------------------------
# CORS CONFIGURATION
# --------------------------------------------------

ORIGINS = [
    origin.strip()
    for origin in (
        os.getenv("CORS_ORIGINS")
        or "http://localhost:5173,http://localhost:3000,http://localhost:5000"
    ).split(",")
    if origin.strip()
]

app.middleware("http")(observe_request)


async def rate_limit(request: Request, call_next):
    from .services import ratelimit, skill_lifecycle
    if request.url.path.startswith("/api/") and skill_lifecycle.due():       # lapsed verifications become Expired without anyone opening a page first
        from starlette.concurrency import run_in_threadpool
        await run_in_threadpool(skill_lifecycle.maybe_sweep)
    if not ratelimit.enabled() or request.method == "OPTIONS" or not request.url.path.startswith("/api/"):
        return await call_next(request)
    from .auth import JWT_SECRET
    kind, key = ratelimit.identify(request.headers, request.client.host if request.client else None, JWT_SECRET)
    bucket = ratelimit.bucket_for(request.url.path, kind)
    limit = ratelimit.limits()[bucket]
    allowed, used, reset = ratelimit.hit(bucket, key, limit)
    if not allowed:
        return JSONResponse(status_code=429, content={"error": "Too many requests. Please wait and try again.", "retryAfterSeconds": reset},
                            headers={"Retry-After": str(reset), "X-RateLimit-Limit": str(limit), "X-RateLimit-Remaining": "0"})
    response = await call_next(request)
    response.headers["X-RateLimit-Limit"] = str(limit)
    response.headers["X-RateLimit-Remaining"] = str(max(0, limit - used))
    return response


app.middleware("http")(rate_limit)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --------------------------------------------------
# SECURITY HEADERS
# --------------------------------------------------

_TENANT_RATE_BUCKETS: dict = {}
_TENANT_LIMIT_CACHE: dict = {}


@app.middleware("http")
async def security_headers(request: Request, call_next):
    set_rls_college_id(None)
    # Per-tenant rate limit check when Bearer token carries a collegeId
    auth_hdr = request.headers.get("authorization") or ""
    if auth_hdr.lower().startswith("bearer ") and request.url.path.startswith("/api/"):
        try:
            import jwt as _jwt
            from .auth import JWT_SECRET
            claims = _jwt.decode(auth_hdr.split(" ", 1)[1].strip(), JWT_SECRET, algorithms=["HS256"], options={"verify_exp": False})
            cid = claims.get("collegeId")
            if cid is not None:
                cid_int = int(cid)
                now = time.time()
                cached_lim = _TENANT_LIMIT_CACHE.get(cid_int)
                if not cached_lim or cached_lim[0] < now:
                    row = query_one("SELECT rate_limit_per_min FROM colleges WHERE id = $1", [cid_int]) or {}
                    lim = int(row.get("rate_limit_per_min") or 120)
                    _TENANT_LIMIT_CACHE[cid_int] = (now + 30.0, lim)
                else:
                    lim = cached_lim[1]
                bucket = [t for t in _TENANT_RATE_BUCKETS.get(cid_int, []) if now - t < 60.0]
                if len(bucket) >= lim:
                    return JSONResponse(status_code=429, content={"detail": f"College rate limit exceeded ({lim}/min)."})
                bucket.append(now)
                _TENANT_RATE_BUCKETS[cid_int] = bucket
        except Exception:
            pass
    try:
        response = await call_next(request)
    finally:
        set_rls_college_id(None)

    response.headers.setdefault(
        "X-Content-Type-Options",
        "nosniff"
    )

    response.headers.setdefault(
        "X-Frame-Options",
        "DENY"
    )

    response.headers.setdefault(
        "Referrer-Policy",
        "no-referrer"
    )

    return response


# --------------------------------------------------
# EXCEPTION HANDLERS
# --------------------------------------------------

@app.exception_handler(HTTPException)
async def http_exception_handler(
    request: Request,
    exc: HTTPException
):

    if isinstance(exc.detail, dict):       # structured detail (e.g. conflicts + alternatives): keep it, and keep `error` a plain string
        content = {"error": str(exc.detail.get("message") or exc.detail), "detail": exc.detail}
    else:
        content = {"error": str(exc.detail)}
    return JSONResponse(status_code=exc.status_code, content=content, headers=exc.headers)


# --------------------------------------------------
# HEALTH CHECK
# --------------------------------------------------

@app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)   # HEAD: port probes and health checks
def root():
    return {
        "status": "running",
        "application": "CampusProof IQ API",
        "health": "/api/health",
        "docs": "/docs"
    }
@app.get("/api/health", include_in_schema=True)
def health():
    return {
        "ok": True,
        "platform": "CampusProof IQ"
    }

@app.get("/api/ready", include_in_schema=False)
def readiness():
    if get_db_mode() == "sqlite-fallback":
        return JSONResponse({"ok": False}, status_code=503)
    try:
        check_database()
        client = redis_client()
        if client is not None:
            client.ping()
    except Exception:
        return JSONResponse({"ok": False}, status_code=503)
    return {"ok": True}


@app.get("/metrics", include_in_schema=False)
def metrics():
    return Response(generate_latest(registry), headers={"Content-Type": CONTENT_TYPE_LATEST})


# --------------------------------------------------
# API ROUTERS
# --------------------------------------------------

app.include_router(
    auth_routes.router,
    prefix="/api/auth"
)

app.include_router(
    student_routes.router,
    prefix="/api/student"
)

app.include_router(student_portal_routes.router, prefix="/api/student")
app.include_router(privacy_routes.student_router, prefix="/api/student")
app.include_router(privacy_routes.router, prefix="/api")

app.include_router(
    ai_routes.router,
    prefix="/api/ai"
)

app.include_router(
    files_routes.router,
    prefix="/api"
)

app.include_router(
    audit_routes.router,
    prefix="/api"
)

app.include_router(
    roles_routes.router,
    prefix="/api"
)

app.include_router(admin_routes.router, prefix="/api")
app.include_router(support_routes.router, prefix="/api")
app.include_router(branding_routes.router, prefix="/api")
app.include_router(placement_ops_routes.router, prefix="/api")
app.include_router(mock_results_routes.router, prefix="/api")
app.include_router(skill_heatmap_routes.router, prefix="/api")
app.include_router(mock_results_routes.student_router, prefix="/api/student")
app.include_router(browser_checks_routes.router, prefix="/api")
app.include_router(mentor_routes.router, prefix="/api")
app.include_router(mentor_records_routes.router, prefix="/api")
app.include_router(allocation_routes.router, prefix="/api")
app.include_router(dept_routes.router, prefix="/api")
app.include_router(risk_routes.router, prefix="/api")
app.include_router(mail_proposal_routes.router, prefix="/api")
app.include_router(invitation_routes.router, prefix="/api")
app.include_router(credential_routes.router, prefix="/api")
app.include_router(jd_routes.router, prefix="/api")
app.include_router(question_bank_routes.router, prefix="/api")
app.include_router(recruiter_search_routes.router, prefix="/api")
app.include_router(agent_routes.router, prefix="/api")
app.include_router(fairness_routes.router, prefix="/api")
app.include_router(report_routes.router, prefix="/api")
app.include_router(accreditation_routes.router, prefix="/api")
app.include_router(policy_routes.router, prefix="/api")
app.include_router(training_routes.router, prefix="/api")
