"""Authentication + tenant-scoping helpers (drop-in replacement for server/app/auth.py).

Changes vs. previous version
  1. No hardcoded JWT fallback secret. Production refuses to start without a strong JWT_SECRET.
  2. Role / college / status are re-read from the DB on every request, so a stale token
     can no longer keep a demoted role or an old tenant for up to 24h.
  3. New helpers every route must use instead of `current_user.get("collegeId") or <query param> or 1`:
        resolve_college_id()  - single source of truth for "which college is this request about"
        get_tenant_row()      - fetch a row by id and prove it belongs to the caller's tenant
Existing public names (sign_token, decode_token, get_current_user, require_roles,
PRIVILEGED_ROLES) and the claim keys returned to routes are unchanged.
"""
import logging
import os
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Optional

import jwt
from fastapi import Depends, HTTPException, Request

from .db import query_one, set_rls_college_id

log = logging.getLogger("campusproof.auth")

APP_ENV = (os.getenv("APP_ENV") or "development").strip().lower()
_LEGACY_DEFAULT_SECRET = "campusproof_iq_super_secret_jwt_key_change_in_prod"

PRIVILEGED_ROLES = ["main_admin", "university_admin", "college_admin", "tnp_officer"]
PLATFORM_ROLES = ("main_admin", "university_admin")
COLLEGE_SCOPED_ROLES = ("college_admin", "tnp_officer", "dept_coordinator", "mentor", "recruiter", "student")

# Tables that carry a college_id column and may be fetched through get_tenant_row().
# Allow-list (not user input) so the table name can be interpolated safely.
TENANT_TABLES = frozenset(
    {
        "evidence_items", "ai_approvals", "appeals", "drives", "drive_applications",
        "mentor_requests", "mock_drives", "mock_interview_tests", "mock_interview_submissions",
        "learning_tasks", "student_profiles", "recruiter_shortlists", "skills",
        "mentors", "mentor_allocations", "mentor_training_programmes", "student_interventions",
        "departments", "academic_years", "academic_batches", "eligibility_policies",
        "mentor_meetings", "mentor_feedback", "mentor_evaluations", "mentor_programme_enrollments", "mock_attempts", "interview_reviews",
        "learning_task_submissions", "intervention_followups",
    }
)


def _load_secret() -> str:
    secret = (os.getenv("JWT_SECRET") or "").strip()
    if secret and secret != _LEGACY_DEFAULT_SECRET and len(secret) >= 32:
        return secret
    if APP_ENV == "production":
        raise RuntimeError("JWT_SECRET must be set to a unique value of at least 32 characters when APP_ENV=production.")
    log.warning("JWT_SECRET missing/weak: using a random per-process secret (dev only; tokens reset on restart).")
    return secrets.token_urlsafe(48)


JWT_SECRET = _load_secret()


def sign_token(user: dict, *, mfa_verified: bool = False) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "id": user["id"],
        "role": user["role"],
        "collegeId": user.get("college_id"),
        "universityId": user.get("university_id"),
        "department": user.get("department"),
        "email": user["email"],
        "name": user["name"],
        "iat": now,
        "sv": user.get("session_version") or 0,
        "mfa": mfa_verified,
        "exp": now + timedelta(hours=24),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def decode_token(request: Request) -> dict:
    auth_header = request.headers.get("authorization") or ""
    if not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required")
    try:
        return jwt.decode(auth_header[7:], JWT_SECRET, algorithms=["HS256"])
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired token")


_USER_CACHE: dict = {}
_USER_CACHE_LOCK = threading.Lock()
_USER_CACHE_MAX = 5000


def invalidate_user(user_id: Any = None) -> None:
    """Drop one user (or everyone) from the auth cache. Call after disabling/changing a user in this process."""
    with _USER_CACHE_LOCK:
        if user_id is None:
            _USER_CACHE.clear()
        else:
            _USER_CACHE.pop(user_id, None)


def _auth_cache_ttl() -> float:
    if os.getenv("REDIS_URL") or APP_ENV == "production":
        return 0.0
    try:
        return max(0.0, float(os.getenv("AUTH_CACHE_TTL_SECONDS") or 5))
    except ValueError:
        return 5.0


def load_active_user(user_id: Any) -> dict:
    """Authorization data comes from the database, never from token claims.
    PERFORMANCE/SECURITY TRADE-OFF: results are cached per process for AUTH_CACHE_TTL_SECONDS (default 5; 0 = always hit the DB).
    A disabled user or changed role therefore takes effect within that window (immediately in the process that made the change
    if it calls invalidate_user(); up to the TTL in other worker processes). Disabled users are never cached."""
    ttl, now = _auth_cache_ttl(), time.monotonic()
    if ttl > 0:
        with _USER_CACHE_LOCK:
            hit = _USER_CACHE.get(user_id)
            if hit and hit[0] > now:
                return dict(hit[1])
    row = query_one(
        "SELECT id, role, college_id, university_id, department, email, name, status, session_version, mfa_enabled FROM users WHERE id = $1",
        [user_id],
    )
    if not row or row.get("status") != "active":
        invalidate_user(user_id)
        raise HTTPException(status_code=403, detail="Account is disabled or no longer active")
    user = {
        "id": row["id"],
        "role": row["role"],
        "collegeId": row.get("college_id"),
        "universityId": row.get("university_id"),
        "department": row.get("department"),
        "email": row["email"],
        "name": row["name"],
        "_session_version": row.get("session_version") or 0,
        "_mfa_enabled": bool(row.get("mfa_enabled")),
    }
    if ttl > 0:
        with _USER_CACHE_LOCK:
            if len(_USER_CACHE) >= _USER_CACHE_MAX:
                _USER_CACHE.clear()
            _USER_CACHE[user_id] = (now + ttl, user)
    return dict(user)


def get_current_user(request: Request) -> dict:
    """Token proves identity only."""
    claims = decode_token(request)
    user = load_active_user(claims.get("id"))
    if claims.get("sv", 0) != user["_session_version"]:
        raise HTTPException(status_code=401, detail="Session expired. Sign in again.")
    clean = {key: value for key, value in user.items() if not key.startswith("_")}
    if clean.get("role") in COLLEGE_SCOPED_ROLES and clean.get("collegeId") is not None:
        set_rls_college_id(int(clean["collegeId"]))
    else:
        set_rls_college_id(None)
    return clean


def require_roles(*roles: str) -> Callable:
    def dependency(user: dict = Depends(get_current_user)) -> dict:
        if roles and user.get("role") not in roles:
            raise HTTPException(
                status_code=403,
                detail=f"Access denied for role '{user.get('role')}'. Required: {', '.join(roles)}",
            )
        return user

    dependency.allowed_roles = tuple(roles)       # read by services.authz to build the route/role matrix
    return dependency


def _to_int(value: Any, field: str) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"{field} must be an integer.")


def resolve_college_id(user: dict, requested: Optional[Any] = None) -> int:
    """The ONLY way a route should decide which college a request operates on.

    College-scoped roles: always their own college; asking for another one is a 403.
    main_admin: any existing college, but must say which (no silent default to college 1).
    university_admin: only colleges inside their own university.
    """
    role = user.get("role")
    own = user.get("collegeId")

    if role in COLLEGE_SCOPED_ROLES:
        if own is None:
            raise HTTPException(status_code=403, detail="Account is not attached to a college.")
        if requested is not None and requested != "" and _to_int(requested, "collegeId") != int(own):
            raise HTTPException(status_code=403, detail="Cross-tenant access denied.")
        return int(own)

    if role in PLATFORM_ROLES:
        if requested is None or requested == "":
            raise HTTPException(status_code=400, detail="collegeId is required for platform-level roles.")
        cid = _to_int(requested, "collegeId")
        college = query_one("SELECT id, university_id FROM colleges WHERE id = $1", [cid])
        if not college:
            raise HTTPException(status_code=404, detail="College not found.")
        if role == "university_admin" and college.get("university_id") != user.get("universityId"):
            raise HTTPException(status_code=403, detail="Cross-tenant access denied.")
        return cid

    raise HTTPException(status_code=403, detail="Access denied.")


def get_tenant_row(user: dict, table: str, row_id: Any) -> dict:
    """Fetch one row by id and prove it is inside the caller's tenant.

    Returns 404 (not 403) for other tenants' rows so ids cannot be enumerated.
    Use before every UPDATE/DELETE that previously filtered by id only.
    """
    if table not in TENANT_TABLES:
        raise ValueError(f"Table '{table}' is not tenant-scoped / not allow-listed.")
    row = query_one(f"SELECT * FROM {table} WHERE id = $1", [_to_int(row_id, "id")])
    if not row:
        raise HTTPException(status_code=404, detail="Not found.")
    role = user.get("role")
    if role in COLLEGE_SCOPED_ROLES:
        if user.get("collegeId") is None or row.get("college_id") != user.get("collegeId"):
            raise HTTPException(status_code=404, detail="Not found.")
    elif role == "university_admin":
        college = query_one("SELECT university_id FROM colleges WHERE id = $1", [row.get("college_id")])
        if not college or college.get("university_id") != user.get("universityId"):
            raise HTTPException(status_code=404, detail="Not found.")
    elif role != "main_admin":
        raise HTTPException(status_code=403, detail="Access denied.")
    return row