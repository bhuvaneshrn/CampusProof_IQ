"""Authenticated file access. Replaces `app.mount("/uploads", StaticFiles(...))`, which served every
resume/certificate to anyone on the internet and let uploaded .html run on the app's origin.
Mount at prefix /api  ->  GET /api/files/{name}  and  GET /api/files/{name}/link"""
import json
import re
import time
from pathlib import Path
from typing import Optional

import jwt
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse

from .. import auth
from ..db import query_one

router = APIRouter()
UPLOAD_DIR = Path(__file__).resolve().parent.parent.parent / "uploads"
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$")
MEDIA = {".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
         ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8"}
LINK_TTL_S = 600
TENANT_STAFF = ("college_admin", "tnp_officer", "dept_coordinator", "mentor")


def _valid_name(name: str) -> str:
    if not NAME_RE.match(name) or ".." in name:
        raise HTTPException(status_code=404, detail="Not found.")
    return name


def find_owner(name: str) -> Optional[dict]:
    for url in (f"/api/files/{name}", f"/uploads/{name}"):          # new + legacy stored URLs
        ev = query_one("SELECT student_id, college_id, status, nda_declared FROM evidence_items WHERE file_url = $1", [url])
        if ev:
            sp = query_one("SELECT user_id, college_id, consent_json FROM student_profiles WHERE id = $1", [ev["student_id"]])
            if sp:
                return {"kind": "evidence", "college_id": ev["college_id"], "user_id": sp["user_id"], "status": ev.get("status"),
                        "nda": bool(ev.get("nda_declared")), "consent_json": sp.get("consent_json")}
        sp = query_one("SELECT user_id, college_id, consent_json FROM student_profiles WHERE resume_file_url = $1", [url])
        if sp:
            return {"kind": "resume", "college_id": sp["college_id"], "user_id": sp["user_id"], "status": None, "nda": False,
                    "consent_json": sp.get("consent_json")}
    return None


def _recruiter_visible(consent_json) -> bool:
    try:
        return json.loads(consent_json or "{}").get("recruiterVisible") is True   # explicit opt-in only
    except Exception:
        return False


def can_read(user: dict, owner: dict) -> bool:
    role = user.get("role")
    if role == "main_admin":
        return True
    if role == "student":
        return owner["user_id"] == user["id"]
    if role in TENANT_STAFF:
        return user.get("collegeId") is not None and owner["college_id"] == user["collegeId"]
    if role == "recruiter":
        return (owner["kind"] == "evidence" and owner["status"] == "Verified" and not owner["nda"]
                and owner["college_id"] == user.get("collegeId") and _recruiter_visible(owner["consent_json"]))
    if role == "university_admin":
        c = query_one("SELECT university_id FROM colleges WHERE id = $1", [owner["college_id"]])
        return bool(c) and c.get("university_id") == user.get("universityId")
    return False


@router.get("/files/{name}/link")
def file_link(name: str, request: Request):
    """Frontend calls this with its bearer token, then uses the returned short-lived URL in <a>/<img>."""
    user = auth.get_current_user(request)
    name = _valid_name(name)
    owner = find_owner(name)
    if not owner or not can_read(user, owner):
        raise HTTPException(status_code=404, detail="Not found.")
    token = jwt.encode({"typ": "file", "file": name, "uid": user["id"], "exp": int(time.time()) + LINK_TTL_S},
                       auth.JWT_SECRET, algorithm="HS256")
    return {"url": f"/api/files/{name}?t={token}", "expiresInSeconds": LINK_TTL_S}


@router.get("/files/{name}")
def get_file(name: str, request: Request, t: Optional[str] = None):
    name = _valid_name(name)
    if t:
        try:
            claims = jwt.decode(t, auth.JWT_SECRET, algorithms=["HS256"])
        except Exception:
            raise HTTPException(status_code=401, detail="Invalid or expired link")
        if claims.get("typ") != "file" or claims.get("file") != name:
            raise HTTPException(status_code=401, detail="Invalid or expired link")
        user = auth.load_active_user(claims.get("uid"))
    else:
        user = auth.get_current_user(request)
    owner = find_owner(name)
    if not owner or not can_read(user, owner):
        raise HTTPException(status_code=404, detail="Not found.")
    path = (UPLOAD_DIR / name).resolve()
    if UPLOAD_DIR.resolve() not in path.parents or not path.is_file():
        raise HTTPException(status_code=404, detail="Not found.")
    return FileResponse(str(path), media_type=MEDIA.get(path.suffix.lower(), "application/octet-stream"),
                        headers={"Content-Disposition": f'attachment; filename="{name}"', "X-Content-Type-Options": "nosniff",
                                 "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store"})