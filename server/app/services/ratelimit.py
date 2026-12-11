"""Request rate limits (ED-25). Fixed one-minute windows, per signed-in user or per address for anonymous callers.

Buckets (limits per minute, all configurable):
  public  - unauthenticated sign-up, credential verification, unsubscribe, telemetry   RATE_LIMIT_PUBLIC_PER_MIN  (default 30)
  ai      - anything under /api/ai/ (each call spends provider quota)                  RATE_LIMIT_AI_PER_MIN      (default 20)
  api     - every other signed-in request                                              RATE_LIMIT_USER_PER_MIN    (default 600)
Sign-in already has its own failed-attempt lockout; this does not replace it.

Counts live in Redis when REDIS_URL is set (shared by every worker) and in process memory otherwise (per worker, so the real
ceiling is limit x workers: the response says which store is in use). Off by default outside production; RATE_LIMIT_ENABLED=true/false overrides.
The address comes from the socket unless TRUST_PROXY=true, in which case the first X-Forwarded-For entry is used. Only set that
behind a proxy you control, or anyone can pick their own address.
"""
import os
import threading
import time
from typing import Any, Dict, Optional, Tuple

import jwt

from ..redis_store import redis_client

_lock = threading.Lock()
_counts: Dict[Tuple[str, int], int] = {}

PUBLIC_PREFIXES = ("/api/auth/register", "/api/public/", "/api/inbound/unsubscribe", "/api/telemetry/", "/api/auth/colleges")


def _int(name: str, default: int) -> int:
    try:
        return max(1, int(os.getenv(name, "") or default))
    except ValueError:
        return default


def enabled() -> bool:
    flag = (os.getenv("RATE_LIMIT_ENABLED") or "").strip().lower()
    if flag in ("true", "false"):
        return flag == "true"
    return (os.getenv("APP_ENV") or "").strip().lower() == "production"


def limits() -> Dict[str, int]:
    return {"public": _int("RATE_LIMIT_PUBLIC_PER_MIN", 30), "ai": _int("RATE_LIMIT_AI_PER_MIN", 20), "api": _int("RATE_LIMIT_USER_PER_MIN", 600)}


def client_address(headers, peer: Optional[str]) -> str:
    if (os.getenv("TRUST_PROXY") or "").strip().lower() == "true":
        fwd = (headers.get("x-forwarded-for") or "").split(",")[0].strip()
        if fwd:
            return fwd
    return peer or "unknown"


def identify(headers, peer: Optional[str], secret: str) -> Tuple[str, str]:
    """(kind, key): the signed-in user id when the token verifies, otherwise the address. The token is only read, never trusted for access."""
    auth = headers.get("authorization") or ""
    if auth.startswith("Bearer "):
        try:
            return "user", str(jwt.decode(auth[7:], secret, algorithms=["HS256"]).get("id"))
        except Exception:
            pass
    return "ip", client_address(headers, peer)


def bucket_for(path: str, kind: str) -> str:
    if path.startswith("/api/ai/"):
        return "ai"
    if kind == "ip" or path.startswith(PUBLIC_PREFIXES):
        return "public"
    return "api"


def hit(bucket: str, key: str, limit: int, now: Optional[float] = None) -> Tuple[bool, int, int]:
    """Count one request. Returns (allowed, used, seconds until the window resets)."""
    now = now if now is not None else time.time()
    window = int(now // 60)
    reset = 60 - int(now % 60)
    name = f"{bucket}:{key}"
    client = redis_client()
    if client is not None:
        try:
            rk = f"campusproof:rl:{name}:{window}"
            used = int(client.incr(rk))
            if used == 1:
                client.expire(rk, 70)
            return used <= limit, used, reset
        except Exception:                                    # Redis down: fall back to this process rather than failing open or closed
            pass
    with _lock:
        for k in [k for k in _counts if k[1] < window]:
            del _counts[k]
        _counts[(name, window)] = used = _counts.get((name, window), 0) + 1
    return used <= limit, used, reset


def store() -> str:
    return "redis (shared by all workers)" if redis_client() is not None else "process memory (per worker)"


def reset_for_tests() -> None:
    with _lock:
        _counts.clear()
