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
from ..db import query_all, query_one
from ..services.access import can_view_student

router = APIRouter()
UPLOAD_DIR = Path(__file__).resolve().parent.parent.parent / "uploads"
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$")
MEDIA = {".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
         ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".doc": "application/msword",
         ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
LINK_TTL_S = 600
TENANT_STAFF = ("college_admin", "tnp_officer", "dept_coordinator", "mentor")


def file_url_for(name: str) -> str:
    """The URL stored for an uploaded file. It is served only through the authenticated endpoints below."""
    return f"/api/files/{name}"


def stored_name(file_url: Optional[str]) -> Optional[str]:
    """File name from a stored URL (current /api/files/... or legacy /uploads/...)."""
    if not file_url:
        return None
    for prefix in ("/api/files/", "/uploads/"):
        if file_url.startswith(prefix):
            name = file_url[len(prefix):]
            return name if NAME_RE.match(name) and ".." not in name else None
    return None


def file_available(file_url: Optional[str]) -> Optional[bool]:
    """True/False for an uploaded file; None when the record has no uploaded file (e.g. a link-only evidence item)."""
    if not file_url:
        return None
    name = stored_name(file_url)
    if not name:
        return False
    path = (UPLOAD_DIR / name).resolve()
    return UPLOAD_DIR.resolve() in path.parents and path.is_file()


def _valid_name(name: str) -> str:
    if not NAME_RE.match(name) or ".." in name:
        raise HTTPException(status_code=404, detail="Not found.")
    return name


def find_owner(name: str) -> Optional[dict]:
    for url in (f"/api/files/{name}", f"/uploads/{name}"):          # new + legacy stored URLs
        sp = query_one("SELECT id, user_id, college_id, consent_json FROM student_profiles WHERE resume_file_url = $1", [url])
        if sp:
            return {"kind": "resume", "college_id": sp["college_id"], "user_id": sp["user_id"], "student_id": sp["id"], "status": None, "nda": False,
                    "consent_json": sp.get("consent_json")}
        ev = query_one("SELECT student_id, college_id, status, nda_declared FROM evidence_items WHERE file_url = $1", [url])
        if ev:
            sp = query_one("SELECT user_id, college_id, consent_json FROM student_profiles WHERE id = $1", [ev["student_id"]])
            if sp:
                return {"kind": "evidence", "college_id": ev["college_id"], "user_id": sp["user_id"], "student_id": ev["student_id"], "status": ev.get("status"),
                        "nda": bool(ev.get("nda_declared")), "consent_json": sp.get("consent_json")}
        mis = query_one("SELECT student_id, college_id FROM mock_interview_submissions WHERE resume_file_url = $1", [url])
        if mis:
            sp = query_one("SELECT user_id, college_id, consent_json FROM student_profiles WHERE id = $1", [mis["student_id"]])
            if sp:
                return {"kind": "resume", "college_id": mis["college_id"], "user_id": sp["user_id"], "student_id": mis["student_id"], "status": None, "nda": False,
                        "consent_json": sp.get("consent_json")}
        sub = query_one("SELECT student_id, college_id FROM learning_task_submissions WHERE file_url = $1", [url])
        if sub:
            sp = query_one("SELECT user_id, college_id, consent_json FROM student_profiles WHERE id = $1", [sub["student_id"]])
            if sp:
                return {"kind": "task_submission", "college_id": sub["college_id"], "user_id": sp["user_id"], "student_id": sub["student_id"], "status": None,
                        "nda": False, "consent_json": sp.get("consent_json")}
        # A mentor's reference file is shared by every student the task was assigned to.
        res = query_one("SELECT college_id FROM learning_tasks WHERE resources_json LIKE $1 LIMIT 1", [f'%"{url}"%'])
        if res:
            return {"kind": "task_resource", "college_id": res["college_id"], "user_id": None, "student_id": None, "url": url, "status": None,
                    "nda": False, "consent_json": None}
        ap = query_one("SELECT student_id, college_id FROM appeals WHERE supporting_evidence_url = $1", [url])
        if ap:
            sp = query_one("SELECT user_id, college_id, consent_json FROM student_profiles WHERE id = $1", [ap["student_id"]])
            if sp:
                return {"kind": "evidence", "college_id": ap["college_id"], "user_id": sp["user_id"], "student_id": ap["student_id"], "status": "Pending", "nda": False,
                        "consent_json": sp.get("consent_json")}
    return None


def _task_resource_visible(user: dict, url: str) -> bool:
    """A mentor's reference file: its uploader, and staff who can see a student the task was assigned to."""
    tasks = query_all("SELECT student_id, assigned_by FROM learning_tasks WHERE resources_json LIKE $1", [f'%"{url}"%'])
    if any(t.get("assigned_by") == user["id"] for t in tasks):
        return True
    return any(can_view_student(user, query_one("SELECT * FROM student_profiles WHERE id = $1", [t["student_id"]])) for t in tasks)


def _recruiter_visible(consent_json) -> bool:
    try:
        return json.loads(consent_json or "{}").get("recruiterVisible") is True    # missing consent is not consent
    except Exception:
        return False


def can_read(user: dict, owner: dict) -> bool:
    role = user.get("role")
    if role == "main_admin":
        return True
    if role == "student":
        if owner["kind"] == "task_resource":
            return query_one(
                """SELECT 1 AS ok FROM learning_tasks lt JOIN student_profiles sp ON sp.id = lt.student_id
                   WHERE lt.resources_json LIKE $1 AND sp.user_id = $2 LIMIT 1""", [f'%"{owner["url"]}"%', user["id"]]) is not None
        return owner["user_id"] == user["id"]
    if role in TENANT_STAFF:
        if user.get("collegeId") is None or owner["college_id"] != user["collegeId"]:
            return False
        if role in ("college_admin", "tnp_officer"):
            return True
        if owner["kind"] == "task_resource":
            return _task_resource_visible(user, owner["url"])
        # mentors: only students allocated to them; coordinators: only their department's students
        return can_view_student(user, query_one("SELECT * FROM student_profiles WHERE id = $1", [owner.get("student_id")]))
    if role == "recruiter":
        if owner["college_id"] != user.get("collegeId") or not _recruiter_visible(owner["consent_json"]):
            return False
        if owner["kind"] == "resume":
            return True
        return owner["kind"] == "evidence" and owner["status"] == "Verified" and not owner["nda"]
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
    if not file_available(file_url_for(name)):
        # Only reached by users allowed to see the record, so saying the file is gone leaks nothing.
        raise HTTPException(status_code=410, detail="The uploaded file is no longer stored on the server. Ask the student to re-upload it.")
    token = jwt.encode({"typ": "file", "file": name, "uid": user["id"], "exp": int(time.time()) + LINK_TTL_S},
                       auth.JWT_SECRET, algorithm="HS256")
    return {"url": f"/api/files/{name}?t={token}", "expiresInSeconds": LINK_TTL_S}


@router.get("/files/{name}")
def get_file(name: str, request: Request, t: Optional[str] = None, inline: Optional[int] = 0):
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
    if owner.get("user_id") != user["id"]:      # the student opening their own file is not an access by someone else
        from ..services.audit import log_access
        log_access(user, "FILE_ACCESSED", owner.get("college_id"), "file", name, student_id=owner.get("student_id"), details={"kind": owner.get("kind")})
    disp = "inline" if inline else "attachment"
    return FileResponse(str(path), media_type=MEDIA.get(path.suffix.lower(), "application/octet-stream"),
                        headers={"Content-Disposition": f'{disp}; filename="{name}"', "X-Content-Type-Options": "nosniff",
                                 "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store"})