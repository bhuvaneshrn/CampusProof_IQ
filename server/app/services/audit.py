"""Tamper-evident audit trail (drop-in replacement for server/app/services/audit.py).

What changed vs. the old version
  * One hash chain PER COLLEGE (chain_key = college_id, 0 = platform events), each with a gap-free `seq`.
  * The timestamp that goes into the hash is now STORED (`ts`), and the hash covers every stored field,
    so the chain can be re-verified from the table alone (before, it could not).
  * UNIQUE(chain_key, seq) makes concurrent writers fail-and-retry instead of silently forking the chain.
  * Failures are never silent: retried, written to audit_failures.log, and re-raised when AUDIT_STRICT=true
    (default in production).
  * audit_logs becomes append-only via DB triggers (UPDATE/DELETE raise).
  * `student_id` column so a per-student "Flight Recorder" timeline is a simple indexed query.
Public signature of log_audit() is backwards compatible (new optional arg: student_id).

Limits (be honest in the demo): the chain is tamper-EVIDENT, not tamper-proof. Someone with DB-owner rights
can drop the triggers and rewrite rows AND recompute hashes. Deleting the newest rows is only detectable if
the head hash was recorded elsewhere - verify_chain() returns headSeq/headHash so you can export/anchor it.
"""
import hashlib
import json
import logging
import os
import random
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

from ..db import get_db_mode, query, query_all, query_one

log = logging.getLogger("campusproof.audit")

HASH_VERSION = 1
GENESIS = "GENESIS"
PLATFORM_CHAIN = 0
MAX_RETRIES = 40                  # only cross-PROCESS conflicts retry now (in-process writers are serialised by a per-chain lock)
FAILURE_LOG = Path(__file__).resolve().parent.parent.parent / "audit_failures.log"

_schema_ready = False
_schema_lock = threading.Lock()
_heads: dict = {}                 # chain_key -> (seq, entry_hash): optimistic cache, validated by the UNIQUE(chain_key, seq) index
_heads_lock = threading.Lock()
_chain_locks: dict = {}
_chain_locks_guard = threading.Lock()


def _chain_lock(chain_key: int) -> threading.Lock:
    with _chain_locks_guard:
        return _chain_locks.setdefault(chain_key, threading.Lock())


class AuditError(RuntimeError):
    pass


def _strict() -> bool:
    default = "true" if (os.getenv("APP_ENV") or "").strip().lower() == "production" else "false"
    return (os.getenv("AUDIT_STRICT") or default).strip().lower() == "true"


def _canon(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)


def _i(v):
    return None if v is None else int(v)


def _s(v):
    return None if v is None else str(v)


def compute_hash(chain_key, seq, prev_hash, ts, college_id, university_id, actor_id, actor_name, actor_role, action,
                 target_type, target_id, details_json, policy_version, student_id) -> str:
    payload = _canon({
        "v": HASH_VERSION, "chain": _i(chain_key), "seq": _i(seq), "prev": _s(prev_hash), "ts": _s(ts),
        "college": _i(college_id), "university": _i(university_id), "actorId": _i(actor_id), "actorName": _s(actor_name),
        "actorRole": _s(actor_role), "action": _s(action), "targetType": _s(target_type), "targetId": _s(target_id),
        "details": _s(details_json), "policyVersion": _s(policy_version), "studentId": _i(student_id),
    })
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


# ------------------------------------------------------------------ schema / immutability
def _is_postgres() -> bool:
    mode = (get_db_mode() or "").lower()
    return "postgres" in mode or mode.startswith("neon")


def _try(sql: str, tolerate=("already exists", "duplicate column")):
    try:
        query(sql)
    except Exception as err:
        if not any(t in str(err).lower() for t in tolerate):
            raise


def ensure_audit_schema(force: bool = False) -> None:
    """Idempotent. Called lazily by log_audit and may be called from main.py after init_db()."""
    global _schema_ready
    if _schema_ready and not force:
        return
    with _schema_lock:
        if _schema_ready and not force:
            return
        if _is_postgres():
            trigger = query_one(
                """SELECT 1 FROM pg_trigger WHERE tgrelid = 'audit_logs'::regclass
                   AND tgname = 'audit_logs_no_change' AND tgenabled IN ('O', 'A')"""
            )
            if not trigger:
                raise AuditError("The PostgreSQL append-only audit trigger is missing or disabled.")
        else:
            for col in ("chain_key INTEGER", "seq INTEGER", "ts TEXT", "student_id INTEGER", "hash_version INTEGER"):
                _try(f"ALTER TABLE audit_logs ADD COLUMN {col}")
            _try("CREATE UNIQUE INDEX IF NOT EXISTS audit_chain_seq_uq ON audit_logs (chain_key, seq)")
            _try("CREATE INDEX IF NOT EXISTS audit_student_idx ON audit_logs (college_id, student_id)")
            _try("CREATE TRIGGER IF NOT EXISTS audit_logs_no_update BEFORE UPDATE ON audit_logs "
                 "BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END")
            _try("CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete BEFORE DELETE ON audit_logs "
                 "BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END")
        _schema_ready = True


# ------------------------------------------------------------------ write path
def _is_conflict(err: Exception) -> bool:
    text = str(err).lower()
    return type(err).__name__ in ("UniqueViolation", "IntegrityError") or "unique constraint" in text or "duplicate key" in text


def _record_failure(action: str, err: Exception) -> None:
    log.error("AUDIT WRITE FAILED action=%s err=%s", action, err)
    try:
        with open(FAILURE_LOG, "a", encoding="utf-8") as fh:
            fh.write(json.dumps({"at": datetime.now(timezone.utc).isoformat(), "action": action, "error": str(err)}) + "\n")
    except Exception:
        pass


def log_audit(
    action: str,
    college_id: Optional[int] = None,
    university_id: Optional[int] = 1,
    actor_id: Optional[int] = None,
    actor_name: str = "System",
    actor_role: str = "system",
    target_type: str = "system",
    target_id: Any = "",
    details: Optional[dict] = None,
    policy_version: Optional[str] = None,
    student_id: Optional[int] = None,
) -> Optional[str]:
    """Append one entry to the college's chain. Returns the entry hash (None if non-strict and failed).

    Inside db.transaction() the entry is written once the transaction commits, and not at all if it rolls back: the chain
    head is cached, so an entry written and then rolled back would break the chain (and record an action that never happened)."""
    from .. import db as _db
    if getattr(_db, "in_transaction", lambda: False)():
        _db.after_commit(lambda: log_audit(action, college_id, university_id, actor_id, actor_name, actor_role, target_type,
                                           target_id, details, policy_version, student_id))
        return None
    last_err: Optional[Exception] = None
    try:
        ensure_audit_schema()
        chain_key = int(college_id) if college_id else PLATFORM_CHAIN
        details_json = _canon(details or {})
        for attempt in range(MAX_RETRIES):
            try:
                with _chain_lock(chain_key):                 # a hash chain is one-writer-at-a-time; queue instead of colliding
                    with _heads_lock:
                        cached = _heads.get(chain_key)
                    if cached:                                # optimistic: skips the SELECT (1 DB round trip per audit write)
                        seq, prev = cached[0] + 1, cached[1]
                    else:
                        head = query_one("SELECT seq, entry_hash FROM audit_logs WHERE chain_key = $1 ORDER BY seq DESC LIMIT 1", [chain_key])
                        seq = (int(head["seq"]) if head else 0) + 1
                        prev = head["entry_hash"] if head else GENESIS
                    ts = datetime.now(timezone.utc).isoformat(timespec="microseconds")
                    entry_hash = compute_hash(chain_key, seq, prev, ts, college_id, university_id, actor_id, actor_name, actor_role,
                                              action, target_type, str(target_id), details_json, policy_version, student_id)
                    query(
                        """INSERT INTO audit_logs
                           (college_id, university_id, actor_id, actor_name, actor_role, action, target_type, target_id,
                            details_json, policy_version, prev_hash, entry_hash, chain_key, seq, ts, student_id, hash_version)
                           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)""",
                        [college_id, university_id, actor_id, actor_name, actor_role, action, target_type, str(target_id),
                         details_json, policy_version, prev, entry_hash, chain_key, seq, ts, student_id, HASH_VERSION],
                    )
                    with _heads_lock:
                        _heads[chain_key] = (seq, entry_hash)
                    return entry_hash
            except Exception as err:
                last_err = err
                with _heads_lock:
                    _heads.pop(chain_key, None)                 # stale/unknown head: re-read from the database on retry
                if _is_conflict(err):                           # another worker PROCESS took this seq: re-read head and retry
                    time.sleep(random.uniform(0, min(0.2, 0.005 * (attempt + 1))))
                    continue
                break
    except Exception as err:
        last_err = err
    _record_failure(action, last_err or RuntimeError("unknown"))
    if _strict():
        raise AuditError(f"Audit write failed for {action}: {last_err}")
    return None


# ------------------------------------------------------------------ verification
TS_SKEW_SECONDS = 5          # writers in different processes may stamp a few ms out of order; anything beyond is suspicious
TS_FUTURE_SECONDS = 300


def _parse_ts(value) -> Optional[datetime]:
    try:
        parsed = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _timestamp_problem(value, prev: Optional[datetime]) -> Optional[str]:
    ts = _parse_ts(value)
    if ts is None:
        return "timestamp_invalid"
    if ts > datetime.now(timezone.utc) + timedelta(seconds=TS_FUTURE_SECONDS):
        return "timestamp_in_future"
    if prev is not None and ts < prev - timedelta(seconds=TS_SKEW_SECONDS):
        return "timestamp_out_of_order"
    return None


def verify_chain(chain_key: int, batch: int = 1000) -> dict:
    ensure_audit_schema()
    chain_key = int(chain_key)
    expected_seq, prev_hash, checked = 1, GENESIS, 0
    result = {"chainKey": chain_key, "ok": True, "entriesChecked": 0, "headSeq": None, "headHash": None,
              "firstBadSeq": None, "reason": None}
    last_seq = 0
    prev_ts = None
    while True:
        rows = query_all(
            "SELECT * FROM audit_logs WHERE chain_key = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3", [chain_key, last_seq, batch])
        if not rows:
            break
        for r in rows:
            seq = int(r["seq"])
            problem = None
            if seq != expected_seq:
                problem = "seq_gap"
            elif r["prev_hash"] != prev_hash:
                problem = "prev_hash_mismatch"
            else:
                h = compute_hash(r["chain_key"], seq, r["prev_hash"], r["ts"], r["college_id"], r["university_id"], r["actor_id"],
                                 r["actor_name"], r["actor_role"], r["action"], r["target_type"], r["target_id"], r["details_json"],
                                 r["policy_version"], r.get("student_id"))
                if h != r["entry_hash"]:
                    problem = "hash_mismatch"
            if not problem:
                problem = _timestamp_problem(r.get("ts"), prev_ts)
                prev_ts = _parse_ts(r.get("ts")) or prev_ts
            if problem:
                result.update(ok=False, firstBadSeq=seq, reason=problem, entriesChecked=checked)
                return _with_legacy(result, chain_key)
            prev_hash, expected_seq, checked, last_seq = r["entry_hash"], seq + 1, checked + 1, seq
    result.update(entriesChecked=checked, headSeq=(expected_seq - 1) or None, headHash=prev_hash if checked else None)
    return _with_legacy(result, chain_key)


def _with_legacy(result: dict, chain_key: int) -> dict:
    sql = ("SELECT COUNT(*) AS cnt FROM audit_logs WHERE seq IS NULL AND college_id IS NULL" if chain_key == PLATFORM_CHAIN
           else "SELECT COUNT(*) AS cnt FROM audit_logs WHERE seq IS NULL AND college_id = $1")
    row = query_one(sql, [] if chain_key == PLATFORM_CHAIN else [chain_key])
    result["legacyUnverifiedRows"] = int((row or {}).get("cnt") or 0)      # pre-patch rows: cannot be verified
    return result