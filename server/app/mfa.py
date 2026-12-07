import json
import os
import time
from hmac import compare_digest

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException

from .db import query_one
from .security import check_mfa, demo_mode, new_totp_secret, provisioning_uri, totp_at


def cipher():
    key = os.getenv("MFA_ENCRYPTION_KEY")
    if not key:
        raise HTTPException(503, "Authenticator enrollment is unavailable.")
    return Fernet(key.encode("ascii"))


def matched_step(secret, code):
    code = (code or "").strip()
    if len(code) != 6 or not code.isascii() or not code.isdigit():
        return None
    current = int(time.time()) // 30
    for step in (current, current - 1, current + 1):
        if compare_digest(totp_at(secret, step * 30), code):
            return step


def encrypt_secret(secret):
    return "fernet:" + cipher().encrypt(secret.encode()).decode()


def consume_login_code(user, code):
    if demo_mode():
        return check_mfa(user, code)
    stored = user.get("mfa_secret")
    if not stored:
        return "not_enrolled"
    secret = cipher().decrypt(stored[7:].encode()).decode() if stored.startswith("fernet:") else stored
    step = matched_step(secret, code)
    if step is None:
        return "bad"
    accepted = query_one(
        """UPDATE users SET mfa_last_step = $1
           WHERE id = $2 AND mfa_secret = $3 AND session_version = $4
             AND (mfa_last_step IS NULL OR mfa_last_step < $1)
           RETURNING id""",
        [step, user["id"], stored, user["session_version"]],
    )
    return "ok" if accepted else "bad"


def begin_enrollment(user):
    secret = new_totp_secret()
    state = json.dumps([user["id"], user["session_version"], secret]).encode()
    return {
        "secret": secret,
        "provisioningUri": provisioning_uri(secret, user["email"]),
        "enrollmentToken": cipher().encrypt(state).decode(),
    }


def verify_enrollment(user, token, code):
    try:
        user_id, version, secret = json.loads(cipher().decrypt(token.encode(), ttl=600))
    except InvalidToken:
        raise HTTPException(400, "Authenticator setup expired. Start again.")
    if (user_id, version) != (user["id"], user["session_version"]):
        raise HTTPException(400, "Authenticator setup expired. Start again.")
    return secret, matched_step(secret, code)
