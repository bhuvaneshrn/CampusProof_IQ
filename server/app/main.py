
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

UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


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

from .db import get_db_mode, init_db, query, query_one

from .routes import (
    admin_routes,
    ai_routes,
    allocation_routes,
    dept_routes,
    audit_routes,
    auth_routes,
    branding_routes,
    browser_checks_routes,
    files_routes,
    mentor_routes,
    mentor_records_routes,
    placement_ops_routes,
    roles_routes,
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

    if os.getenv("CELERY_BROKER_URL") and not (redis_client() and os.getenv("CELERY_RESULT_BACKEND")):
        raise RuntimeError("Queued analysis requires REDIS_URL and CELERY_RESULT_BACKEND.")
    if PROD:
        cipher()
        if redis_client() is None:
            raise RuntimeError("REDIS_URL is required in production.")
    log.info("API started", extra={"fields": {"database_mode": get_db_mode()}})
    snapshot_task = _start_health_snapshots()
    yield
    if snapshot_task:
        snapshot_task.cancel()
    log.info("API stopping")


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

@app.middleware("http")
async def security_headers(request: Request, call_next):

    response = await call_next(request)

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

    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": str(exc.detail)
        },
        headers=exc.headers,
    )


# --------------------------------------------------
# HEALTH CHECK
# --------------------------------------------------

@app.get("/")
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
app.include_router(browser_checks_routes.router, prefix="/api")
app.include_router(mentor_routes.router, prefix="/api")
app.include_router(mentor_records_routes.router, prefix="/api")
app.include_router(allocation_routes.router, prefix="/api")
app.include_router(dept_routes.router, prefix="/api")
