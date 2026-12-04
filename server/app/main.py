import os
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .db import get_db_mode
from .routes import ai_routes, auth_routes, roles_routes, student_routes
from .seed import seed_if_empty

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")
load_dotenv()

UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    seed_if_empty()
    print(f"[CampusProof IQ] Python FastAPI server running on http://localhost:{os.getenv('PORT', '5000')} (DB mode: {get_db_mode()})")
    yield


app = FastAPI(title="CampusProof IQ API (Python)", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    return JSONResponse(status_code=exc.status_code, content={"error": str(exc.detail)})


app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")


@app.get("/api/health")
async def health():
    return {
        "ok": True,
        "platform": "CampusProof IQ",
        "backend": "python-fastapi",
        "dbMode": get_db_mode(),
        "apis": {
            "groqResume": bool((os.getenv("GROQ_RESUME_API_KEY") or "").strip()),
            "groqChat": bool((os.getenv("GROQ_CHAT_API_KEY") or "").strip()),
            "groqInterview": bool((os.getenv("GROQ_INTERVIEW_API_KEY") or "").strip()),
            "deepgram": bool((os.getenv("DEEPGRAM_API_KEY") or "").strip()),
            "githubToken": bool((os.getenv("GITHUB_TOKEN") or "").strip()),
        },
    }


app.include_router(auth_routes.router, prefix="/api/auth")
app.include_router(student_routes.router, prefix="/api/student")
app.include_router(ai_routes.router, prefix="/api/ai")
app.include_router(roles_routes.router, prefix="/api")

# Serve built client in production if present
CLIENT_DIST = BASE_DIR.parent / "client" / "dist"
if CLIENT_DIST.exists():
    assets_dir = CLIENT_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path.startswith("uploads/"):
            raise HTTPException(status_code=404, detail="Not Found")
        candidate = CLIENT_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(CLIENT_DIST / "index.html"))
