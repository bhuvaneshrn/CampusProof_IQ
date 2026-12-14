"""External integration management for the Main Admin console.

Three responsibilities:
  1. Credentials. A key entered in the console is encrypted with Fernet (MFA_ENCRYPTION_KEY, the app's data key)
     and stored in system_settings under 'credential:<ENV_NAME>'. It overrides the environment variable of the
     same name. Keys are write-only: no function here returns a stored value to a caller outside the backend.
  2. Events. Every live call (Groq, Deepgram, GitHub) and every console test is recorded in integration_events
     with outcome, latency and a redacted error. Status is derived from these measured events, never from the
     mere presence of configuration.
  3. Tests. A cheap, authenticated request per provider that proves the credential works without spending tokens.
"""
import json
import logging
import os
import random
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import httpx
from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from ..db import get_db_mode, is_postgres, pool_stats, query, query_all, query_one, reset_idle_connections

log = logging.getLogger("campusproof.integrations")

HEALTHY, DEGRADED, UNAVAILABLE, UNKNOWN = "healthy", "degraded", "unavailable", "unknown"
STATUS_ORDER = {HEALTHY: 0, UNKNOWN: 1, DEGRADED: 2, UNAVAILABLE: 3}

CONNECTORS = {
    "groq_resume": {"name": "Groq Resume", "kind": "groq", "secret": "GROQ_RESUME_API_KEY",
                    "modelEnv": "GROQ_RESUME_MODEL", "defaultModel": "openai/gpt-oss-120b", "slowMs": 8000,
                    "purpose": "Resume generation and student overviews"},
    "groq_chat": {"name": "Groq Chat", "kind": "groq", "secret": "GROQ_CHAT_API_KEY",
                  "modelEnv": "GROQ_CHAT_MODEL", "defaultModel": "openai/gpt-oss-20b", "slowMs": 8000,
                  "purpose": "Ed chat and voice consultant replies"},
    "groq_interview": {"name": "Groq Interview", "kind": "groq", "secret": "GROQ_INTERVIEW_API_KEY",
                       "modelEnv": "GROQ_INTERVIEW_MODEL", "defaultModel": "openai/gpt-oss-120b", "slowMs": 8000,
                       "optional": True, "purpose": "AI mock interviews (falls back to the Resume key when unset)"},
    "deepgram": {"name": "Deepgram", "kind": "deepgram", "secret": "DEEPGRAM_API_KEY", "slowMs": 5000,
                 "purpose": "Voice transcription and speech synthesis"},
    "github": {"name": "GitHub", "kind": "github", "secret": "GITHUB_TOKEN", "slowMs": 3000, "tokenOptional": True,
               "purpose": "Repository analysis and contribution verification"},
    "database": {"name": "Neon PostgreSQL", "kind": "database", "slowMs": 500,
                 "purpose": "Primary data store"},
}
SECRET_ENV_NAMES = {c["secret"] for c in CONNECTORS.values() if c.get("secret")}
SETTING_PREFIX = "credential:"
_CACHE_TTL_S = 30.0
_cache: dict = {}
_cache_lock = threading.Lock()


class CredentialError(ValueError):
    pass


# ------------------------------------------------------------------------------------------ credentials
def _cipher() -> Optional[MultiFernet]:
    """Encrypts with INTEGRATION_ENCRYPTION_KEY when set; still decrypts values saved earlier under MFA_ENCRYPTION_KEY, so adding the
    dedicated key breaks nothing. A value is re-encrypted under the new key the next time it is saved."""
    fernets = []
    for name in ("INTEGRATION_ENCRYPTION_KEY", "MFA_ENCRYPTION_KEY"):
        key = (os.getenv(name) or "").strip()
        if key:
            try:
                fernets.append(Fernet(key.encode("ascii")))
            except Exception:
                continue
    return MultiFernet(fernets) if fernets else None


def _stored_row(env_name: str) -> Optional[dict]:
    try:
        return query_one("SELECT value, updated_at FROM system_settings WHERE key = $1", [SETTING_PREFIX + env_name])
    except Exception:
        return None


def invalidate_cache() -> None:
    with _cache_lock:
        _cache.clear()


def get_secret(env_name: str) -> str:
    """The credential the backend should use: console-stored (encrypted) value first, then the environment."""
    now = time.monotonic()
    with _cache_lock:
        hit = _cache.get(env_name)
        if hit and hit[0] > now:
            return hit[1]
    value = ""
    row = _stored_row(env_name)
    if row and row.get("value"):
        cipher = _cipher()
        stored = str(row["value"])
        if cipher and stored.startswith("fernet:"):
            try:
                value = cipher.decrypt(stored[7:].encode()).decode()
            except InvalidToken:
                log.warning("Stored credential for %s cannot be decrypted with the current key; using the environment.", env_name)
    if not value:
        value = (os.getenv(env_name) or "").strip()
    with _cache_lock:
        _cache[env_name] = (now + _CACHE_TTL_S, value)
    return value


def credential_source(env_name: str) -> Optional[str]:
    row = _stored_row(env_name)
    if row and row.get("value") and _cipher():
        return "console"
    if (os.getenv(env_name) or "").strip():
        return "environment"
    return None


def credential_updated_at(env_name: str) -> Optional[str]:
    row = _stored_row(env_name)
    return str(row["updated_at"]) if row and row.get("updated_at") else None


def set_secret(env_name: str, value: str) -> None:
    if env_name not in SECRET_ENV_NAMES:
        raise CredentialError("Unknown credential.")
    value = (value or "").strip()
    if len(value) < 8 or len(value) > 512 or any(ch.isspace() for ch in value):
        raise CredentialError("The credential must be 8-512 characters with no spaces.")
    cipher = _cipher()
    if cipher is None:
        raise CredentialError("INTEGRATION_ENCRYPTION_KEY (or, for older setups, MFA_ENCRYPTION_KEY) is not configured, so credentials cannot be stored encrypted.")
    token = "fernet:" + cipher.encrypt(value.encode()).decode()
    query(
        """INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP""",
        [SETTING_PREFIX + env_name, token],
    )
    invalidate_cache()


def clear_secret(env_name: str) -> bool:
    if env_name not in SECRET_ENV_NAMES:
        raise CredentialError("Unknown credential.")
    existed = _stored_row(env_name) is not None
    query("DELETE FROM system_settings WHERE key = $1", [SETTING_PREFIX + env_name])
    invalidate_cache()
    return existed


def derive_tenant_fernet(college_id: int) -> Optional[Fernet]:
    """Derive a per-college Fernet key from the master MFA_ENCRYPTION_KEY and the college's salt."""
    import base64
    import hashlib
    import secrets

    master = (os.getenv("MFA_ENCRYPTION_KEY") or "").strip()
    if not master:
        return None
    row = query_one("SELECT key_salt FROM colleges WHERE id = $1", [int(college_id)]) or {}
    salt = row.get("key_salt")
    if not salt:
        salt = secrets.token_hex(16)
        try:
            query("UPDATE colleges SET key_salt = $1 WHERE id = $2", [salt, int(college_id)])
        except Exception:
            pass
    digest = hashlib.sha256(f"{master}:tenant:{int(college_id)}:{salt}".encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_for_tenant(college_id: int, plaintext: str) -> str:
    f = derive_tenant_fernet(college_id)
    if f is None:
        return plaintext
    return f"tenant-fernet:{int(college_id)}:" + f.encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_for_tenant(college_id: int, token: str) -> str:
    prefix = f"tenant-fernet:{int(college_id)}:"
    if not token or not token.startswith(prefix):
        return token
    f = derive_tenant_fernet(college_id)
    if f is None:
        raise CredentialError("MFA_ENCRYPTION_KEY is not configured.")
    return f.decrypt(token[len(prefix):].encode("utf-8")).decode("utf-8")


def connector_for_groq_key(api_key: str) -> str:
    """Which Groq connector a key belongs to (several features share keys through fallbacks)."""
    for cid in ("groq_chat", "groq_interview", "groq_resume"):
        if api_key and get_secret(CONNECTORS[cid]["secret"]) == api_key:
            return cid
    return "groq_resume"


# ------------------------------------------------------------------------------------------ redaction
_SECRET_PATTERNS = [
    re.compile(r"(?i)(bearer|token)\s+[A-Za-z0-9._\-]{6,}"),
    re.compile(r"\bgsk_[A-Za-z0-9]{8,}"),
    re.compile(r"\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{8,}"),
    re.compile(r"(?i)postgres(ql)?://[^\s'\"]+"),
    re.compile(r"(?i)(api[_-]?key|password|secret)[\"']?\s*[:=]\s*[\"']?[^\s,\"'}]+"),
]


def redact(text: Any, limit: int = 300) -> Optional[str]:
    if text is None:
        return None
    out = str(text)
    for env_name in SECRET_ENV_NAMES:
        secret = get_secret(env_name)
        if secret and len(secret) >= 6:
            out = out.replace(secret, "[redacted]")
    for pattern in _SECRET_PATTERNS:
        out = pattern.sub("[redacted]", out)
    return out[:limit]


# ------------------------------------------------------------------------------------------ events
_writer = ThreadPoolExecutor(max_workers=2, thread_name_prefix="integration-events")


def record_event(connector: str, source: str, ok: bool, latency_ms: Optional[float] = None, status_code: Optional[int] = None,
                 error: Any = None, detail: Optional[dict] = None) -> None:
    """Fire-and-forget: live calls run on the event loop, so the database write happens on a background thread."""
    try:
        _writer.submit(write_event, connector, source, ok, latency_ms, status_code, error, detail)
    except RuntimeError:                       # executor shut down (interpreter exit): write inline
        write_event(connector, source, ok, latency_ms, status_code, error, detail)


def flush_events(timeout: float = 5.0) -> None:
    """Wait for queued event writes (used by tests and before reading fresh status)."""
    _writer.submit(lambda: None).result(timeout=timeout)


def write_event(connector: str, source: str, ok: bool, latency_ms: Optional[float] = None, status_code: Optional[int] = None,
                error: Any = None, detail: Optional[dict] = None) -> None:
    """Never raises: monitoring must not break the feature it observes."""
    try:
        query(
            """INSERT INTO integration_events (connector, source, ok, latency_ms, status_code, error, detail_json)
               VALUES ($1,$2,$3,$4,$5,$6,$7)""",
            [connector, source, bool(ok), None if latency_ms is None else int(round(latency_ms)), status_code,
             None if ok else redact(error), json.dumps(detail or {}, default=str)],
        )
        if random.random() < 0.01:
            cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S")
            query("DELETE FROM integration_events WHERE created_at < $1", [cutoff])
    except Exception as err:
        log.warning("Could not record integration event for %s: %s", connector, type(err).__name__)


def _parse_ts(value) -> Optional[datetime]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _event_out(row: dict) -> dict:
    return {"id": row["id"], "source": row["source"], "ok": bool(row["ok"]), "latencyMs": row.get("latency_ms"),
            "statusCode": row.get("status_code"), "error": row.get("error"),
            "detail": json.loads(row.get("detail_json") or "{}"), "at": str(row["created_at"])}


def recent_events(connector: str, limit: int = 25, failures_only: bool = False) -> list:
    sql = "SELECT * FROM integration_events WHERE connector = $1" + (" AND ok = FALSE" if failures_only else "") + " ORDER BY id DESC LIMIT $2"
    return [_event_out(r) for r in query_all(sql, [connector, limit])]


def _is_configured(cid: str) -> bool:
    meta = CONNECTORS[cid]
    if meta["kind"] == "database" or meta.get("tokenOptional"):
        return True
    return bool(get_secret(meta["secret"]))


def derive_status(cid: str, events: list, now: Optional[datetime] = None) -> tuple:
    """(status, reason) from measured events, newest first. Configuration alone never yields 'healthy'."""
    meta = CONNECTORS[cid]
    now = now or datetime.now(timezone.utc)
    if not _is_configured(cid):
        if meta.get("optional"):
            return UNKNOWN, "Not configured; this feature falls back to another Groq key."
        return UNAVAILABLE, "Not configured: no credential is set."
    day = [e for e in events if (_parse_ts(e["at"]) or now) >= now - timedelta(hours=24)]
    if not day:
        return UNKNOWN, "No requests or tests in the last 24 hours. Run Test Connection to verify."
    latest = day[0]
    if not latest["ok"]:
        hour_ok = any(e["ok"] for e in day if (_parse_ts(e["at"]) or now) >= now - timedelta(hours=1))
        if hour_ok:
            return DEGRADED, f"Latest request failed: {latest.get('error') or 'error'}"
        return UNAVAILABLE, f"Latest request failed: {latest.get('error') or 'error'}"
    if latest["detail"].get("modelAvailable") is False:
        return DEGRADED, f"Connected, but the configured model '{latest['detail'].get('model')}' is not offered by this account."
    last10 = day[:10]
    failure_ratio = sum(1 for e in last10 if not e["ok"]) / len(last10)
    if failure_ratio >= 0.3:
        return DEGRADED, f"{round(failure_ratio * 100)}% of the last {len(last10)} requests failed."
    if latest.get("latencyMs") is not None and latest["latencyMs"] > meta["slowMs"]:
        return DEGRADED, f"Slow response: {latest['latencyMs']} ms (threshold {meta['slowMs']} ms)."
    return HEALTHY, "Latest request succeeded."


def usage(cid: str) -> dict:
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=24)).strftime("%Y-%m-%d %H:%M:%S")
    row = query_one(
        """SELECT COUNT(*) AS total, SUM(CASE WHEN ok THEN 1 ELSE 0 END) AS ok_count, AVG(latency_ms) AS avg_latency
           FROM integration_events WHERE connector = $1 AND source = 'live' AND created_at >= $2""",
        [cid, cutoff],
    ) or {}
    total = int(row.get("total") or 0)
    ok_count = int(row.get("ok_count") or 0)
    return {"requests24h": total, "failures24h": total - ok_count,
            "avgLatencyMs24h": round(float(row["avg_latency"])) if row.get("avg_latency") is not None else None}


def connector_summary(cid: str, live_db_check: bool = True) -> dict:
    meta = CONNECTORS[cid]
    if meta["kind"] == "database" and live_db_check:
        test_connector(cid, source="check")
    events = recent_events(cid, 50)
    status, reason = derive_status(cid, events)
    last_ok = next((e for e in events if e["ok"]), None)
    if last_ok is None:
        row = query_one("SELECT * FROM integration_events WHERE connector = $1 AND ok = TRUE ORDER BY id DESC LIMIT 1", [cid])
        last_ok = _event_out(row) if row else None
    latest_test = next((e for e in events if e["source"] in ("test", "reconnect", "check")), None)
    out = {
        "id": cid, "name": meta["name"], "purpose": meta["purpose"], "status": status, "statusReason": reason,
        "configured": _is_configured(cid), "lastSuccessAt": last_ok["at"] if last_ok else None,
        "lastLatencyMs": events[0]["latencyMs"] if events else None, "lastCheckedAt": events[0]["at"] if events else None,
        "usage": usage(cid), "rateLimit": (latest_test or {}).get("detail", {}).get("rateLimit"),
        "recentErrors": [e for e in events if not e["ok"]][:5],
        "supportsCredential": bool(meta.get("secret")),
    }
    if meta.get("secret"):
        out["credential"] = {"envName": meta["secret"], "source": credential_source(meta["secret"]),
                             "updatedAt": credential_updated_at(meta["secret"]), "optional": bool(meta.get("optional") or meta.get("tokenOptional"))}
    if meta["kind"] == "groq":
        out["model"] = configured_model(cid)
    if meta["kind"] == "database":
        out["engine"] = get_db_mode()
        out["pool"] = pool_stats()
    return out


def configured_model(cid: str) -> str:
    meta = CONNECTORS[cid]
    if cid == "groq_interview":
        return (os.getenv("GROQ_INTERVIEW_MODEL") or os.getenv("GROQ_RESUME_MODEL") or meta["defaultModel"]).strip()
    return (os.getenv(meta["modelEnv"]) or meta["defaultModel"]).strip()


# ------------------------------------------------------------------------------------------ live tests
def _rate_limit_headers(headers, names) -> Optional[dict]:
    found = {label: headers.get(h) for label, h in names.items() if headers.get(h) is not None}
    return found or None


def test_connector(cid: str, source: str = "test") -> dict:
    """Make one real, cheap request to the provider and record the outcome."""
    if cid not in CONNECTORS:
        raise KeyError(cid)
    meta = CONNECTORS[cid]
    if meta["kind"] == "database":
        return _test_database(cid, source)
    secret = get_secret(meta["secret"]) if meta.get("secret") else ""
    if not secret and not meta.get("tokenOptional"):
        result = {"ok": False, "statusCode": None, "latencyMs": None, "error": "No credential configured.", "detail": {}}
        write_event(cid, source, False, None, None, result["error"])
        return result
    started = time.perf_counter()
    status_code, detail, ok, error = None, {}, False, None
    try:
        with httpx.Client(timeout=10.0) as client:
            if meta["kind"] == "groq":
                resp = client.get("https://api.groq.com/openai/v1/models", headers={"Authorization": f"Bearer {secret}"})
                status_code = resp.status_code
                ok = resp.is_success
                if ok:
                    model = configured_model(cid)
                    ids = {m.get("id") for m in (resp.json().get("data") or [])}
                    detail = {"model": model, "modelAvailable": model in ids, "modelsOffered": len(ids)}
                detail["rateLimit"] = _rate_limit_headers(resp.headers, {
                    "requestLimit": "x-ratelimit-limit-requests", "requestsRemaining": "x-ratelimit-remaining-requests",
                    "tokenLimit": "x-ratelimit-limit-tokens", "tokensRemaining": "x-ratelimit-remaining-tokens"})
            elif meta["kind"] == "deepgram":
                resp = client.get("https://api.deepgram.com/v1/projects", headers={"Authorization": f"Token {secret}"})
                status_code = resp.status_code
                ok = resp.is_success
                if ok:
                    detail = {"projects": len(resp.json().get("projects") or [])}
            elif meta["kind"] == "github":
                headers = {"Accept": "application/vnd.github+json", "User-Agent": "CampusProof-IQ-Platform"}
                if secret:
                    headers["Authorization"] = f"Bearer {secret}"
                resp = client.get("https://api.github.com/rate_limit", headers=headers)
                status_code = resp.status_code
                ok = resp.is_success
                if ok:
                    core = (resp.json().get("resources") or {}).get("core") or {}
                    detail = {"authenticated": bool(secret), "rateLimit": {
                        "requestLimit": core.get("limit"), "requestsRemaining": core.get("remaining"),
                        "resetsAt": datetime.fromtimestamp(core["reset"], timezone.utc).isoformat() if core.get("reset") else None}}
            if not ok:
                error = f"HTTP {status_code}: {resp.text[:200]}"
    except Exception as err:
        error = f"{type(err).__name__}: {err}"
    latency = (time.perf_counter() - started) * 1000
    write_event(cid, source, ok, latency, status_code, error, detail)
    return {"ok": ok, "statusCode": status_code, "latencyMs": round(latency), "error": redact(error) if error else None, "detail": detail}


def _test_database(cid: str, source: str) -> dict:
    started = time.perf_counter()
    ok, error, detail = True, None, {"engine": get_db_mode()}
    try:
        query("SELECT 1")
        if is_postgres():
            row = query_one("SELECT version_num FROM alembic_version LIMIT 1")
            detail["migration"] = (row or {}).get("version_num")
    except Exception as err:
        ok, error = False, f"{type(err).__name__}: {err}"
    latency = (time.perf_counter() - started) * 1000
    if source != "check" or not ok:
        write_event(cid, source, ok, latency, None, error, detail)
    else:
        _record_db_check_throttled(latency, detail)
    return {"ok": ok, "statusCode": None, "latencyMs": round(latency), "error": redact(error) if error else None, "detail": detail}


_last_db_check = {"at": 0.0}


def _record_db_check_throttled(latency: float, detail: dict) -> None:
    """Passive page-load checks are recorded at most once a minute so they don't flood the event table."""
    now = time.monotonic()
    if now - _last_db_check["at"] >= 60:
        _last_db_check["at"] = now
        write_event("database", "check", True, latency, None, None, detail)


def reconnect_connector(cid: str) -> dict:
    """Recovery: re-read credentials (picking up rotated keys), reset pooled DB connections, then test for real."""
    invalidate_cache()
    closed = reset_idle_connections() if CONNECTORS[cid]["kind"] == "database" else 0
    result = test_connector(cid, source="reconnect")
    result["idleConnectionsReset"] = closed
    return result


# ------------------------------------------------------------------------------------------ live-call helpers
class Timer:
    def __init__(self):
        self.started = time.perf_counter()

    @property
    def ms(self) -> float:
        return (time.perf_counter() - self.started) * 1000
