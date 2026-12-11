"""Portable verified-skill credentials and standards taxonomy (ED-04).

Students request a credential for one of their own Verified, unexpired skills. The college's key signs an Open Badges 3.0
credential; anyone can verify it, and the college can revoke it. Verification never fetches a URL taken from the
submitted document (no SSRF): revocation is read from this platform's own database, or reported as "not checked".
The audit chain records credential ids and counts, never the student's email.
"""
import json
import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response

from ..auth import require_roles, resolve_college_id
from ..db import query, query_all, query_one, transactional
from ..services import credentials as cred
from ..services.audit import log_audit

router = APIRouter()
VIEW_ROLES = ("tnp_officer", "college_admin", "main_admin")
DECIDE_ROLES = ("tnp_officer", "college_admin")
MAX_VERIFY_BYTES = 64 * 1024


def _base(request: Request) -> str:
    return (os.getenv("PUBLIC_BASE_URL") or str(request.base_url)).rstrip("/")


def _audit(action: str, user: dict, cid: int, target: Any, details: dict, student_id: Optional[int] = None):
    log_audit(action, college_id=cid, actor_id=user.get("id"), actor_name=user.get("name", "System"), actor_role=user.get("role", "system"),
              target_type="credential", target_id=str(target), details=details, student_id=student_id)


def _signing_guard():
    try:
        cred.college_key(1)
    except cred.SigningUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))


def _live_status(row: Dict[str, Any]) -> str:
    if row["status"] == "revoked":
        return "revoked"
    until = cred.parse_expiry(row.get("valid_until"))
    if until and until < datetime.now(timezone.utc):
        return "expired"
    return "valid"


def _summary(row: Dict[str, Any]) -> Dict[str, Any]:
    doc = json.loads(row["document_json"])
    return {"id": row["credential_id"], "skillId": row["skill_id"], "skillName": doc["credentialSubject"]["achievement"]["name"],
            "status": _live_status(row), "issuedAt": row["issued_at"], "validUntil": row["valid_until"],
            "revokedAt": row.get("revoked_at"), "revokedReason": row.get("revoked_reason"), "issuer": row["issuer_did"],
            "esco": [a["targetUrl"] for a in doc["credentialSubject"]["achievement"].get("alignment", [])]}


def _student(user: dict) -> Dict[str, Any]:
    st = query_one("SELECT id, college_id FROM student_profiles WHERE user_id = $1", [user["id"]])
    if not st:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    return st


# ---------------------------------------------------------------- student
@router.get("/student/credentials")
def my_credentials(current_user: dict = Depends(require_roles("student"))):
    st = _student(current_user)
    rows = query_all("SELECT * FROM credentials WHERE student_id = $1 ORDER BY id DESC", [st["id"]])
    skills = query_all("SELECT id, name, state, expires_at FROM skills WHERE student_id = $1 ORDER BY name", [st["id"]])
    have = {r["skill_id"] for r in rows if _live_status(r) == "valid"}
    eligible = []
    for s in skills:
        exp = cred.parse_expiry(s.get("expires_at"))
        ok = s["state"] == "Verified" and not (exp and exp < datetime.now(timezone.utc))
        eligible.append({"skillId": s["id"], "name": s["name"], "state": s["state"], "expiresAt": s.get("expires_at"),
                         "canIssue": ok and s["id"] not in have, "alreadyIssued": s["id"] in have,
                         "reason": None if ok else ("Verification has expired." if s["state"] == "Verified" else "Only verified skills can become credentials."),
                         "mappings": cred.mappings_for(s["name"], st["college_id"])})
    return {"credentials": [_summary(r) for r in rows], "skills": eligible}


@router.post("/student/credentials")
@transactional
def issue_credential(body: Dict[str, Any], request: Request, current_user: dict = Depends(require_roles("student"))):
    _signing_guard()
    st = _student(current_user)
    cid = int(st["college_id"])
    try:
        skill_id = int(body.get("skillId"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="skillId is required.")
    skill = query_one("SELECT * FROM skills WHERE id = $1 AND student_id = $2", [skill_id, st["id"]])
    if not skill:
        raise HTTPException(status_code=404, detail="That skill is not on your profile.")
    if skill["state"] == "Expired":
        raise HTTPException(status_code=409, detail="This skill's verification has expired. Submit fresh evidence first.")
    if skill["state"] != "Verified":
        raise HTTPException(status_code=409, detail="Only a Verified skill can be issued as a credential.")
    now = datetime.now(timezone.utc)
    expiry = cred.parse_expiry(skill.get("expires_at"))
    if expiry and expiry < now:
        raise HTTPException(status_code=409, detail="This skill's verification has expired. Submit fresh evidence first.")
    for r in query_all("SELECT status, valid_until FROM credentials WHERE student_id = $1 AND skill_id = $2", [st["id"], skill_id]):
        if _live_status(r) == "valid":
            raise HTTPException(status_code=409, detail="A valid credential for this skill already exists.")
    used = query_one("SELECT COALESCE(MAX(status_index), -1) AS m FROM credentials WHERE college_id = $1", [cid])
    index = int(used["m"]) + 1
    if index >= cred.STATUS_LIST_SIZE:
        raise HTTPException(status_code=507, detail="This college's credential register is full.")
    college = query_one("SELECT name FROM colleges WHERE id = $1", [cid]) or {}
    cid_str = str(uuid.uuid4())
    until = min(expiry, now + timedelta(days=365)) if expiry else now + timedelta(days=365)
    doc = cred.build_credential(
        base=_base(request), college_id=cid, college_name=college.get("name") or "College", credential_id=cid_str, status_index=index,
        skill=skill, student_hash=cred.hash_identity(current_user.get("email", ""), cid_str), student_name=current_user.get("name", ""),
        mappings=cred.mappings_for(skill["name"], cid), issued=now, valid_until=until)
    query("""INSERT INTO credentials (college_id, student_id, skill_id, credential_id, status_index, status, issuer_did, issued_at, valid_until, document_json)
             VALUES ($1,$2,$3,$4,$5,'valid',$6,$7,$8,$9)""",
          [cid, st["id"], skill_id, cid_str, index, doc["issuer"]["id"], doc["validFrom"], doc.get("validUntil"), json.dumps(doc)])
    _audit("CREDENTIAL_ISSUED", current_user, cid, cid_str, {"skillId": skill_id, "skillName": skill["name"], "statusIndex": index,
                                                           "validUntil": doc.get("validUntil")}, st["id"])
    return {"id": cid_str, "credential": doc}


@router.get("/student/credentials/{credential_id}/download")
def download_credential(credential_id: str, current_user: dict = Depends(require_roles("student"))):
    st = _student(current_user)
    row = query_one("SELECT * FROM credentials WHERE credential_id = $1 AND student_id = $2", [credential_id, st["id"]])
    if not row:
        raise HTTPException(status_code=404, detail="Credential not found.")
    return Response(row["document_json"], media_type="application/ld+json",
                    headers={"Content-Disposition": f'attachment; filename="credential-{credential_id}.json"'})


# ---------------------------------------------------------------- officer
@router.get("/tnp/credentials")
def officer_credentials(current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    rows = query_all("""SELECT c.*, u.name AS student_name FROM credentials c JOIN student_profiles sp ON sp.id = c.student_id
                        JOIN users u ON u.id = sp.user_id WHERE c.college_id = $1 ORDER BY c.id DESC LIMIT 500""", [cid])
    out = [{**_summary(r), "studentName": r["student_name"], "studentId": r["student_id"]} for r in rows]
    return {"credentials": out, "counts": {s: sum(1 for c in out if c["status"] == s) for s in ("valid", "revoked", "expired")}}


def _revoke(row: Dict[str, Any], reason: str, user: dict, cid: int):
    query("UPDATE credentials SET status = 'revoked', revoked_at = $1, revoked_reason = $2, revoked_by = $3 WHERE id = $4",
          [cred._utc(), reason, user.get("id"), row["id"]])
    _audit("CREDENTIAL_REVOKED", user, cid, row["credential_id"], {"reason": reason, "statusIndex": row["status_index"]}, row["student_id"])


@router.post("/tnp/credentials/{credential_id}/revoke")
@transactional
def revoke_credential(credential_id: str, body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    reason = str(body.get("reason") or "").strip()
    if len(reason) < 5:
        raise HTTPException(status_code=400, detail="A reason of at least 5 characters is required.")
    row = query_one("SELECT * FROM credentials WHERE credential_id = $1 AND college_id = $2", [credential_id, cid])
    if not row:
        raise HTTPException(status_code=404, detail="Credential not found.")
    if row["status"] == "revoked":
        raise HTTPException(status_code=409, detail="Already revoked.")
    _revoke(row, reason[:300], current_user, cid)
    return {"ok": True}


@router.post("/tnp/credentials/reconcile")
@transactional
def reconcile(current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    """Revoke credentials whose skill is no longer Verified (evidence withdrawn, skill deleted)."""
    cid = resolve_college_id(current_user)
    revoked = 0
    for row in query_all("SELECT * FROM credentials WHERE college_id = $1 AND status = 'valid'", [cid]):
        skill = query_one("SELECT state FROM skills WHERE id = $1", [row["skill_id"]]) if row["skill_id"] else None
        if not skill or skill["state"] != "Verified":
            _revoke(row, "The underlying skill is no longer verified.", current_user, cid)
            revoked += 1
    return {"revoked": revoked}


@router.get("/tnp/taxonomy/coverage")
def coverage(current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    rows = query_all("SELECT name, COUNT(*) AS n FROM skills WHERE college_id = $1 GROUP BY name", [cid])
    merged: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        key = cred.skill_key(r["name"])
        m = merged.setdefault(key, {"skill": r["name"], "students": 0})
        m["students"] += int(r["n"])
    items = []
    for key, m in merged.items():
        maps = cred.mappings_for(key, cid)
        items.append({**m, "key": key, "mappings": maps, "mapped": any(x["standard"] == "esco" for x in maps)})
    items.sort(key=lambda i: (i["mapped"], -i["students"], i["skill"].lower()))
    mapped = sum(1 for i in items if i["mapped"])
    return {"total": len(items), "mapped": mapped, "unmapped": len(items) - mapped,
            "percent": round(100 * mapped / len(items), 1) if items else 0.0, "skills": items,
            "source": cred._load_map()["source"], "mapVersion": cred._load_map()["version"],
            "note": "Unmapped skills stay unmapped until an officer supplies a standard code and a source. Nothing is guessed."}


@router.post("/tnp/taxonomy/mappings")
@transactional
def add_mapping(body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    key = cred.skill_key(str(body.get("skill") or ""))
    if not key:
        raise HTTPException(status_code=400, detail="skill is required.")
    std = str(body.get("standard") or "").lower()
    code, label = str(body.get("code") or "").strip(), str(body.get("label") or "").strip()
    rel, note = str(body.get("relation") or "close").lower(), str(body.get("sourceNote") or "").strip()
    err = cred.validate_mapping(std, code, label, rel, note)
    if err:
        raise HTTPException(status_code=400, detail=err)
    if query_one("SELECT id FROM taxonomy_mappings WHERE college_id = $1 AND skill_key = $2 AND standard = $3 AND code = $4", [cid, key, std, code]):
        raise HTTPException(status_code=409, detail="That mapping already exists.")
    query("""INSERT INTO taxonomy_mappings (college_id, skill_key, standard, code, label, relation, source_note, created_by, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)""", [cid, key, std, code, label[:200], rel, note[:300], current_user.get("id"), cred._utc()])
    _audit("TAXONOMY_MAPPING_ADDED", current_user, cid, key, {"standard": std, "code": code, "relation": rel})
    return {"ok": True}


# ---------------------------------------------------------------- public
@router.get("/public/credentials/status/{college_id}")
def status_list(college_id: int, request: Request):
    _signing_guard()
    if not query_one("SELECT id FROM colleges WHERE id = $1", [college_id]):
        raise HTTPException(status_code=404, detail="Unknown college.")
    revoked = [int(r["status_index"]) for r in query_all("SELECT status_index FROM credentials WHERE college_id = $1 AND status = 'revoked'", [college_id])]
    return JSONResponse(cred.build_status_list(_base(request), college_id, revoked), media_type="application/vc+ld+json")


def _check(doc: Dict[str, Any], request: Request) -> Dict[str, Any]:
    sig_ok, sig_msg = cred.verify_document(doc)
    result: Dict[str, Any] = {"signature": {"valid": sig_ok, "message": sig_msg}, "status": "invalid", "checks": []}
    if not sig_ok:
        return result
    until = cred.parse_expiry(doc.get("validUntil"))
    row = query_one("SELECT * FROM credentials WHERE credential_id = $1", [str(doc.get("id", "")).rsplit("/", 1)[-1]])
    entry = doc.get("credentialStatus") or {}
    if row:
        status = _live_status(row)
        result["checks"].append("Found in this platform's register.")
    else:
        status = "valid"
        result["checks"].append("Signature is valid, but this credential is not in this platform's register; revocation could not be checked.")
        result["revocationChecked"] = False
    if status == "valid" and until and until < datetime.now(timezone.utc):
        status = "expired"
    if entry and not row:
        result["checks"].append("Revocation not checked: the status list is hosted elsewhere and this service does not fetch external URLs.")
    result.update({"status": status, "issuer": (doc.get("issuer") or {}).get("name"), "issuerDid": (doc.get("issuer") or {}).get("id"),
                   "skill": (doc.get("credentialSubject", {}).get("achievement") or {}).get("name"),
                   "validFrom": doc.get("validFrom"), "validUntil": doc.get("validUntil")})
    if row:
        result["revokedAt"], result["revokedReason"] = row.get("revoked_at"), row.get("revoked_reason")
        result["revocationChecked"] = True
    return result


@router.get("/public/credentials/{credential_id}")
def public_credential(credential_id: str, request: Request):
    row = query_one("SELECT * FROM credentials WHERE credential_id = $1", [credential_id])
    if not row:
        raise HTTPException(status_code=404, detail="Credential not found.")
    doc = json.loads(row["document_json"])
    return JSONResponse({"credential": doc, "verification": _check(doc, request)}, media_type="application/json")


@router.post("/public/credentials/verify")
async def verify(request: Request):
    raw = await request.body()
    if len(raw) > MAX_VERIFY_BYTES:
        raise HTTPException(status_code=413, detail="Document too large.")
    try:
        doc = json.loads(raw)
    except ValueError:
        raise HTTPException(status_code=400, detail="Body must be a JSON credential.")
    if not isinstance(doc, dict):
        raise HTTPException(status_code=400, detail="Body must be a JSON credential.")
    doc = doc.get("credential") if isinstance(doc.get("credential"), dict) else doc
    return _check(doc, request)
