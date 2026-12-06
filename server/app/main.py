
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

logging.basicConfig(
    level=logging.INFO,
    format="%(message)s"
)

PROD = (
    os.getenv("APP_ENV") or "development"
).strip().lower() == "production"

UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


# --------------------------------------------------
# APPLICATION IMPORTS
# --------------------------------------------------

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .db import get_db_mode, init_db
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

    # Initialize append-only audit schema.
    ensure_audit_schema()

    print(
        f"[CampusProof IQ] Python FastAPI server running "
        f"on http://localhost:{os.getenv('PORT', '5000')} "
        f"(DB mode: {get_db_mode()})"
    )

    yield

    print("[CampusProof IQ] Application shutting down.")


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

@app.get("/api/health")
def health():

    return {
        "ok": True,
        "platform": "CampusProof IQ",
    }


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


# --------------------------------------------------
# PRODUCTION FRONTEND SERVING
# --------------------------------------------------

CLIENT_DIST = BASE_DIR.parent / "client" / "dist"

if CLIENT_DIST.exists():

    assets_dir = CLIENT_DIST / "assets"

    if assets_dir.exists():

        app.mount(
            "/assets",
            StaticFiles(directory=str(assets_dir)),
            name="assets"
        )

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):

        if (
            full_path.startswith("api/")
            or full_path.startswith("uploads/")
        ):
            raise HTTPException(
                status_code=404,
                detail="Not Found"
            )

        candidate = CLIENT_DIST / full_path

        if full_path and candidate.is_file():
            return FileResponse(str(candidate))

        return FileResponse(
            str(CLIENT_DIST / "index.html")
        )
