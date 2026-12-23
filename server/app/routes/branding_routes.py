"""College branding: name, logo and colours.

College Admin edits only their own college (resolve_college_id); Main Admin can edit any college and sees an overview.
Logos are validated by content signature and size, stored on the persistent upload volume, and served publicly
(they are brand assets, shown before sign-in data loads) with strict content headers. Every change is audited with
old and new values. Mount at prefix /api."""
import json
import re
from pathlib import Path
from typing import Any, Dict, Optional

from anyio import from_thread
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response

from ..auth import get_current_user, require_roles, resolve_college_id
from ..db import query, query_all, query_one, safe_json_parse
from ..security import read_validated_upload, store_upload
from ..services import file_store
from ..services.audit import log_audit

router = APIRouter()
HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")
MAX_LOGO_BYTES = 1024 * 1024
DEFAULTS = {"primaryColor": "#F05A28", "accentColor": "#1F7A4D"}
LOGO_MEDIA = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}


def _college(college_id: int) -> dict:
    college = query_one("SELECT id, name, code, university_id, branding_json FROM colleges WHERE id = $1", [college_id])
    if not college:
        raise HTTPException(status_code=404, detail="College not found.")
    return college


def branding_out(college: dict) -> dict:
    stored = safe_json_parse(college.get("branding_json"), {}) or {}
    logo = stored.get("logoFile")
    return {
        "collegeId": college["id"], "code": college.get("code"), "name": college.get("name"),
        "primaryColor": stored.get("primaryColor") if HEX.match(str(stored.get("primaryColor") or "")) else DEFAULTS["primaryColor"],
        "accentColor": stored.get("accentColor") if HEX.match(str(stored.get("accentColor") or "")) else DEFAULTS["accentColor"],
        "logoUrl": f"/api/colleges/{college['id']}/branding/logo?v={stored.get('logoVersion', 0)}" if logo else None,
        "updatedAt": stored.get("updatedAt"),
    }


def _can_view(user: dict, college: dict) -> bool:
    role = user.get("role")
    if role == "main_admin":
        return True
    if role == "university_admin":
        return college.get("university_id") == user.get("universityId")
    return user.get("collegeId") == college["id"]


def _save(college: dict, stored: dict) -> None:
    from datetime import datetime, timezone
    stored["updatedAt"] = datetime.now(timezone.utc).isoformat()
    query("UPDATE colleges SET branding_json = $1 WHERE id = $2", [json.dumps(stored), college["id"]])


def _audit(user: dict, college_id: int, action: str, details: dict) -> None:
    log_audit(action, college_id=college_id, university_id=user.get("universityId"), actor_id=user["id"], actor_name=user["name"],
              actor_role=user["role"], target_type="college_branding", target_id=str(college_id), details=details)


@router.get("/colleges/{college_id}/branding")
def get_branding(college_id: int, current_user: dict = Depends(get_current_user)):
    college = _college(college_id)
    if not _can_view(current_user, college):
        raise HTTPException(status_code=404, detail="College not found.")
    return branding_out(college)


@router.put("/colleges/{college_id}/branding")
def update_branding(college_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "main_admin"))):
    college = _college(resolve_college_id(current_user, college_id))
    stored = safe_json_parse(college.get("branding_json"), {}) or {}
    before = branding_out(college)
    changes = {}
    if "name" in body:
        name = str(body.get("name") or "").strip()
        if not 3 <= len(name) <= 150:
            raise HTTPException(status_code=400, detail="College name must be 3-150 characters.")
        if name != college["name"]:
            query("UPDATE colleges SET name = $1 WHERE id = $2", [name, college["id"]])
            changes["name"] = {"from": college["name"], "to": name}
            college["name"] = name
    for key in ("primaryColor", "accentColor"):
        if key in body:
            value = str(body.get(key) or "").strip()
            if not HEX.match(value):
                raise HTTPException(status_code=400, detail=f"{key} must be a hex colour such as #F05A28.")
            if value.upper() != str(before[key]).upper():
                stored[key] = value.upper()
                changes[key] = {"from": before[key], "to": value.upper()}
    if not changes:
        return branding_out(college)
    _save(college, stored)
    college["branding_json"] = json.dumps(stored)
    _audit(current_user, college["id"], "BRANDING_UPDATED", changes)
    return branding_out(college)


@router.post("/colleges/{college_id}/branding/logo")
def upload_logo(college_id: int, logo: UploadFile = File(...), current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "main_admin"))):
    college = _college(resolve_college_id(current_user, college_id))
    raw, ext = from_thread.run(read_validated_upload, logo, (".png", ".jpg", ".jpeg"))
    if len(raw) > MAX_LOGO_BYTES:
        raise HTTPException(status_code=413, detail="Logo must be 1 MB or smaller.")
    stored = safe_json_parse(college.get("branding_json"), {}) or {}
    old_file = stored.get("logoFile")
    stored["logoFile"] = store_upload(raw, ext, file_store.BRANDING)
    stored["logoVersion"] = int(stored.get("logoVersion") or 0) + 1
    _save(college, stored)
    if old_file:
        _remove(old_file)
    college["branding_json"] = json.dumps(stored)
    _audit(current_user, college["id"], "BRANDING_LOGO_UPDATED",
           {"previousLogo": bool(old_file), "bytes": len(raw), "type": ext.lstrip(".")})
    return branding_out(college)


@router.delete("/colleges/{college_id}/branding/logo")
def remove_logo(college_id: int, current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "main_admin"))):
    college = _college(resolve_college_id(current_user, college_id))
    stored = safe_json_parse(college.get("branding_json"), {}) or {}
    old_file = stored.pop("logoFile", None)
    if old_file:
        _save(college, stored)
        _remove(old_file)
        _audit(current_user, college["id"], "BRANDING_LOGO_REMOVED", {})
    college["branding_json"] = json.dumps(stored)
    return branding_out(college)


def _remove(name: str) -> None:
    try:
        file_store.delete(name, file_store.BRANDING)
    except Exception:
        pass


@router.get("/colleges/{college_id}/branding/logo")
def get_logo(college_id: int, v: Optional[int] = None):
    """Public: <img> tags cannot send a bearer token, and a college logo is not private data."""
    college = query_one("SELECT branding_json FROM colleges WHERE id = $1", [college_id])
    name = (safe_json_parse((college or {}).get("branding_json"), {}) or {}).get("logoFile")
    if not name or not re.match(r"^[0-9a-f]{32}\.(png|jpg|jpeg)$", name):
        raise HTTPException(status_code=404, detail="Not found.")
    data = file_store.get(name, file_store.BRANDING)
    if data is None:
        raise HTTPException(status_code=404, detail="Not found.")
    return Response(content=data, media_type=LOGO_MEDIA[Path(name).suffix.lower()],
                        headers={"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
                                 "Cache-Control": "public, max-age=300"})


@router.get("/main-admin/branding")
def branding_overview(current_user: dict = Depends(require_roles("main_admin"))):
    colleges = query_all("SELECT id, name, code, university_id, branding_json FROM colleges ORDER BY id")
    last_changes = {}
    for row in query_all("SELECT college_id, action, actor_name, ts, created_at FROM audit_logs WHERE action LIKE 'BRANDING_%' ORDER BY id DESC LIMIT 200"):
        last_changes.setdefault(row["college_id"], {"action": row["action"], "actorName": row["actor_name"],
                                                    "at": row.get("ts") or str(row["created_at"])})
    return {"colleges": [{**branding_out(c), "lastChange": last_changes.get(c["id"])} for c in colleges]}
