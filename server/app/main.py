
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

UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


# --------------------------------------------------
# APPLICATION IMPORTS
# --------------------------------------------------

from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from .observability import configure_logging, observe_request, registry
from .redis_store import redis_client
from .mfa import cipher

configure_logging()
log = logging.getLogger("campusproof.api")

from .db import get_db_mode, init_db, query_one

from .routes import (
    ai_routes,
    audit_routes,
    auth_routes,
    files_routes,
    roles_routes,
    student_routes,
)
from .seed import seed_if_empty
from .services.audit import ensure_audit_schema


migration_config = Config(str(BASE_DIR / "alembic.ini"))
migration_head = ScriptDirectory.from_config(migration_config).get_current_head()


def check_database():
    if get_db_mode() == "neon-postgres":
        if not query_one("SELECT 1 FROM alembic_version WHERE version_num = $1", [migration_head]):
            raise RuntimeError("Apply Alembic migrations before starting the API.")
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
    yield
    log.info("API stopping")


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


@app.get("/api/ready", include_in_schema=False)
def readiness():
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
