"""Security primitives: real TOTP MFA, login throttling, upload validation, PDF text escaping.
Pure stdlib + FastAPI; no DB access so it is unit-testable."""
import base64, hashlib, hmac, os, re, secrets, struct, time, uuid
from collections import defaultdict, deque
from pathlib import Path
from typing import Callable, Deque, Dict, Optional, Tuple
from urllib.parse import quote
from xml.sax.saxutils import escape

from fastapi import HTTPException, UploadFile


# ---------------------------------------------------------------- TOTP (RFC 6238)
def new_totp_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def totp_at(secret_b32: str, for_time: float, step: int = 30, digits: int = 6) -> str:
    key = base64.b32decode(secret_b32.upper() + "=" * (-len(secret_b32) % 8))
    counter = struct.pack(">Q", int(for_time // step))
    h = hmac.new(key, counter, hashlib.sha1).digest()
    o = h[-1] & 0x0F
    code = (struct.unpack(">I", h[o:o + 4])[0] & 0x7FFFFFFF) % (10 ** digits)
    return str(code).zfill(digits)


def verify_totp(secret_b32: str, code: str, now: Optional[float] = None, window: int = 1) -> bool:
    code = (code or "").strip()
    if not re.fullmatch(r"\d{6}", code):
        return False
    now = time.time() if now is None else now
    return any(hmac.compare_digest(totp_at(secret_b32, now + d * 30), code) for d in range(-window, window + 1))


def provisioning_uri(secret_b32: str, email: str, issuer: str = "CampusProof IQ") -> str:
    return f"otpauth://totp/{quote(issuer)}:{quote(email)}?secret={secret_b32}&issuer={quote(issuer)}&digits=6&period=30"


def demo_mode() -> bool:
    return (os.getenv("DEMO_MODE") or "").lower() == "true" and (os.getenv("APP_ENV") or "development").lower() != "production"


def check_mfa(user: dict, code: Optional[str], now: Optional[float] = None) -> str:
    """Returns 'ok' | 'bad' | 'not_enrolled'. Replaces `code != "123456" and len(code) != 6`,
    which accepted ANY 6-character string."""
    code = (code or "").strip()
    if demo_mode():
        expected = os.getenv("DEMO_MFA_CODE") or ""
        return "ok" if expected and hmac.compare_digest(code, expected) else "bad"
    secret = user.get("mfa_secret")
    if not secret:
        return "not_enrolled"
    return "ok" if verify_totp(secret, code, now) else "bad"


# ---------------------------------------------------------------- login throttle
class LoginThrottle:
    """Process-local sliding window. Use Redis/DB if you run more than one worker."""

    def __init__(self, max_failures: int = 5, window_s: int = 900, clock: Callable[[], float] = time.time):
        self.max, self.window, self.clock = max_failures, window_s, clock
        self._fails: Dict[str, Deque[float]] = defaultdict(deque)

    def _prune(self, key: str) -> Deque[float]:
        q, cutoff = self._fails[key], self.clock() - self.window
        while q and q[0] < cutoff:
            q.popleft()
        return q

    def check(self, key: str) -> None:
        if len(self._prune(key)) >= self.max:
            raise HTTPException(status_code=429, detail="Too many failed attempts. Try again later.")

    def fail(self, key: str) -> None:
        self._prune(key).append(self.clock())

    def reset(self, key: str) -> None:
        self._fails.pop(key, None)


class SharedLoginThrottle(LoginThrottle):
    def _redis(self, key):
        from .redis_store import redis_client
        return redis_client(), "campusproof:login:" + hashlib.sha256(key.encode()).hexdigest()

    def check(self, key):
        from redis import RedisError
        client, name = self._redis(key)
        if client is None:
            return super().check(key)
        try:
            failures = int(client.get(name) or 0)
        except RedisError:
            raise HTTPException(503, "Authentication is temporarily unavailable.")
        if failures >= self.max:
            raise HTTPException(429, "Too many failed attempts. Try again later.")

    def fail(self, key):
        from redis import RedisError
        client, name = self._redis(key)
        if client is None:
            return super().fail(key)
        try:
            client.eval(
                "local count = redis.call('INCR', KEYS[1]); "
                "if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end; return count",
                1, name, self.window,
            )
        except RedisError:
            raise HTTPException(503, "Authentication is temporarily unavailable.")

    def reset(self, key):
        from redis import RedisError
        client, name = self._redis(key)
        if client is None:
            return super().reset(key)
        try:
            client.delete(name)
        except RedisError:
            raise HTTPException(503, "Authentication is temporarily unavailable.")


login_throttle = SharedLoginThrottle()


# ---------------------------------------------------------------- uploads
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_BYTES") or 5 * 1024 * 1024)
MAGIC = {".pdf": (b"%PDF-",), ".png": (b"\x89PNG\r\n\x1a\n",), ".jpg": (b"\xff\xd8\xff",), ".jpeg": (b"\xff\xd8\xff",), ".txt": None, ".md": None}
# Evidence also accepts office documents and WebP images (the student form offers them); each is checked by signature.
EVIDENCE_MAGIC = {".webp": (b"RIFF",), ".docx": (b"PK\x03\x04",), ".doc": (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",)}
MAGIC.update(EVIDENCE_MAGIC)
RESUME_TYPES = (".pdf", ".txt", ".md")
EVIDENCE_TYPES = (".pdf", ".png", ".jpg", ".jpeg", ".webp", ".doc", ".docx", ".txt", ".md")


async def read_validated_upload(file: UploadFile, allowed: Optional[Tuple[str, ...]] = None) -> Tuple[bytes, str]:
    ext = Path(file.filename or "").suffix.lower()
    if ext not in MAGIC or (allowed and ext not in allowed):
        shown = ", ".join(allowed or tuple(MAGIC))
        raise HTTPException(status_code=415, detail=f"We can't accept {('a ' + ext + ' file') if ext else 'a file with no extension'} here. Upload one of: {shown}. Nothing was saved.")
    raw = await file.read(MAX_UPLOAD_BYTES + 1)
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"File exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit.")
    sigs = MAGIC[ext]
    if sigs and not any(raw.startswith(s) for s in sigs):
        raise HTTPException(status_code=415, detail=f"This file is named {ext} but its contents are not a real {ext[1:].upper()} file (it may be renamed or damaged). Export it again in that format and re-upload. Nothing was saved.")
    if sigs is None and b"\x00" in raw[:2048]:
        raise HTTPException(status_code=415, detail="Binary content is not allowed in text uploads.")
    return raw, ext


def store_upload(raw: bytes, ext: str, upload_dir: Path) -> str:
    """Random, non-guessable server-chosen name. Returns the stored file name (not a public URL)."""
    upload_dir.mkdir(parents=True, exist_ok=True)
    name = f"{uuid.uuid4().hex}{ext}"
    (upload_dir / name).write_bytes(raw)
    return name


# ---------------------------------------------------------------- reportlab
def pdf_safe(value) -> str:
    """ReportLab Paragraph parses XML-like markup (<img>, <a>, <font>). Escape every user/LLM string."""
    return escape(str(value if value is not None else ""))