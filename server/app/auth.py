import os
from datetime import datetime, timedelta, timezone
from typing import Callable, Optional

import jwt
from fastapi import Depends, HTTPException, Request

from .db import query_one

JWT_SECRET = os.getenv("JWT_SECRET") or "campusproof_iq_super_secret_jwt_key_change_in_prod"

PRIVILEGED_ROLES = [
    "main_admin",
    "university_admin",
    "college_admin",
    "tnp_officer",
]


def sign_token(user: dict) -> str:
    payload = {
        "id": user["id"],
        "role": user["role"],
        "collegeId": user.get("college_id"),
        "universityId": user.get("university_id"),
        "department": user.get("department"),
        "email": user["email"],
        "name": user["name"],
        "exp": datetime.now(timezone.utc) + timedelta(hours=24),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def decode_token(request: Request) -> dict:
    auth_header = request.headers.get("authorization") or ""
    if not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required")
    token = auth_header[7:]
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired token")


def get_current_user(request: Request) -> dict:
    return decode_token(request)


def require_roles(*roles: str) -> Callable:
    def dependency(user: dict = Depends(get_current_user)) -> dict:
        if roles and user.get("role") not in roles:
            raise HTTPException(
                status_code=403,
                detail=f"Access denied for role '{user.get('role')}'. Required: {', '.join(roles)}",
            )
        db_user = query_one("SELECT status FROM users WHERE id = $1", [user["id"]])
        if not db_user or db_user.get("status") != "active":
            raise HTTPException(status_code=403, detail="Account is disabled or no longer active")
        return user

    return dependency
