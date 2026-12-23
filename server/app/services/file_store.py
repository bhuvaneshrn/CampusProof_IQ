"""Uploaded files live in PostgreSQL (table stored_files), not on the server's disk.

Render's disk is wiped on every deploy/restart, so files kept there disappear while their database rows stay. Uploads are
capped at MAX_UPLOAD_BYTES (5 MB by default), so a BYTEA column is adequate and keeps files in the same backup as the data.

Files are addressed by (namespace, name). "files" holds resumes/evidence/task files, "branding" holds college logos.
Files that exist only on disk from before this change are still served (read-only) from the legacy directory.
"""
import logging
import threading
import time
import uuid
from pathlib import Path
from typing import Optional, Set, Tuple

from .. import db

log = logging.getLogger("campusproof.files")

FILES = "files"
BRANDING = "branding"
LEGACY_DIR = Path(__file__).resolve().parent.parent.parent / "uploads"       # pre-database storage, read-only fallback
LEGACY_DIRS = {FILES: LEGACY_DIR, BRANDING: LEGACY_DIR / "branding"}

_SNAPSHOT_MAX_AGE_S = 5.0          # a miss re-reads the list of names at most this often
_lock = threading.Lock()
_ready = False
_known: Set[Tuple[str, str]] = set()
_loaded_at = 0.0

SCHEMA = """CREATE TABLE IF NOT EXISTS stored_files (
    namespace TEXT NOT NULL,
    name TEXT NOT NULL,
    data BYTEA NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_at TEXT,
    PRIMARY KEY (namespace, name)
)"""
GRANT_RLS = """DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'campusproof_rls') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON stored_files TO campusproof_rls;
    END IF;
END $$"""


def ensure_table() -> None:
    """Create the table if needed. Called at startup (outside any tenant role) and again lazily by the first use."""
    global _ready
    if _ready:
        return
    with _lock:
        if _ready:
            return
        db.query(SCHEMA)
        if db.is_postgres():
            try:
                db.query(GRANT_RLS)
            except Exception:
                log.warning("could not grant stored_files to campusproof_rls", exc_info=True)
        _ready = True


def _legacy_path(namespace: str, name: str) -> Optional[Path]:
    base = LEGACY_DIRS.get(namespace)
    if base is None:
        return None
    path = (base / name).resolve()
    return path if base.resolve() in path.parents and path.is_file() else None


def put(raw: bytes, ext: str, namespace: str = FILES) -> str:
    """Store the bytes under a random, non-guessable name and return that name (not a URL)."""
    ensure_table()
    name = f"{uuid.uuid4().hex}{ext}"
    db.query("INSERT INTO stored_files (namespace, name, data, size_bytes, created_at) VALUES ($1, $2, $3, $4, $5)",
          [namespace, name, raw, len(raw), time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())])
    with _lock:
        _known.add((namespace, name))
    return name


def _refresh() -> None:
    global _loaded_at
    ensure_table()
    rows = db.query_all("SELECT namespace, name FROM stored_files")
    with _lock:
        _known.clear()
        _known.update((r["namespace"], r["name"]) for r in rows)
        _loaded_at = time.monotonic()


def exists(name: str, namespace: str = FILES) -> bool:
    """Cheap enough to call once per row of a list: names are cached, and a miss re-reads them at most every few seconds."""
    key = (namespace, name)
    if key in _known:
        return True
    if _legacy_path(namespace, name):
        return True
    if time.monotonic() - _loaded_at > _SNAPSHOT_MAX_AGE_S:
        _refresh()
        return key in _known
    return False


def get(name: str, namespace: str = FILES) -> Optional[bytes]:
    ensure_table()
    row = db.query_one("SELECT data FROM stored_files WHERE namespace = $1 AND name = $2", [namespace, name])
    if row:
        data = row["data"]
        return bytes(data) if data is not None else None
    legacy = _legacy_path(namespace, name)
    return legacy.read_bytes() if legacy else None


def size(name: str, namespace: str = FILES) -> Optional[int]:
    """Stored size in bytes, read back from the database (used to confirm a write landed intact)."""
    ensure_table()
    row = db.query_one("SELECT LENGTH(data) AS n FROM stored_files WHERE namespace = $1 AND name = $2", [namespace, name])
    return int(row["n"]) if row else None


def delete(name: str, namespace: str = FILES) -> bool:
    """Remove the file from the database and from the legacy directory. True if anything was removed."""
    ensure_table()
    removed = db.query_one("DELETE FROM stored_files WHERE namespace = $1 AND name = $2 RETURNING name", [namespace, name]) is not None
    with _lock:
        _known.discard((namespace, name))
    legacy = _legacy_path(namespace, name)
    if legacy:
        try:
            legacy.unlink()
            removed = True
        except OSError:
            pass
    return removed
