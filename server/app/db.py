"""Database layer (drop-in replacement for server/app/db.py; public API unchanged:
get_db_mode, safe_json_parse, init_db, query, query_one, query_all  + new: is_postgres, pool_stats, DatabaseBusy,
transaction, in_transaction, after_commit).

Why it changed (measured, see PATCH_NOTES_5):
  * psycopg2's ThreadedConnectionPool.getconn() opens NEW connections while holding the pool lock, one at a time.
    With minconn=1 every parallel burst paid a full Neon connect per extra request, stacked (your 1.9/4.8/7.9/9.8 s waits).
    -> the pool is now opened warm (DB_POOL_MIN, default 4) and, optionally, kept warm.
  * getconn() RAISES when the pool is exhausted instead of waiting. A bounded semaphore now makes callers wait (with a timeout)
    and the timeout becomes a clean 503 (DatabaseBusy), never a PoolError 500.
  * Every acquired connection is returned in a finally block exactly once; broken ones are closed and replaced.
  * Retries (max 3) only for real connection-level failures, purging dead idle connections first (previous code retried
    any OperationalError, e.g. deadlocks/timeouts, and only once).
  * TCP keepalives so dead idle connections are noticed; optional DB_KEEPALIVE_SECONDS pinger (OFF by default: it prevents Neon
    scale-to-zero and burns compute hours).
  * Production never silently falls back to an in-memory SQLite database.
  * Timings (pool wait, SQL time) are recorded via perf.py. Parameters are never logged.
"""
import contextvars
import json
import logging
import os
import re
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Callable, Iterator, List, Optional, Tuple

import psycopg2
import psycopg2.extras
import psycopg2.pool
from dotenv import load_dotenv

from . import perf

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")
load_dotenv()

log = logging.getLogger("campusproof.db")

_pg_pool: Optional[psycopg2.pool.ThreadedConnectionPool] = None
_pg_dsn: Optional[str] = None
_pg_sem: Optional[threading.BoundedSemaphore] = None
_pool_max = 12
_acquire_timeout = 15.0
_sqlite_conn: Optional[sqlite3.Connection] = None
_db_lock = threading.RLock()
_init_lock = threading.RLock()
_db_mode = "sqlite-demo"
_keepalive_started = False
_tx = threading.local()          # the transaction open on this thread, if any: {"conn": pg connection or None, "after": [...]}
_rls_college_id: contextvars.ContextVar[Optional[int]] = contextvars.ContextVar("_rls_college_id", default=None)


def set_rls_college_id(college_id: Optional[int]) -> None:
    """Set the per-request PostgreSQL RLS tenant context (app.college_id)."""
    _rls_college_id.set(int(college_id) if college_id is not None else None)


def get_rls_college_id() -> Optional[int]:
    return _rls_college_id.get()

_CONN_ERRORS = ("server closed the connection", "terminating connection", "ssl syscall", "connection already closed",
                "could not receive data", "connection not open", "ssl connection has been closed", "eof detected",
                "could not send data", "connection reset", "broken pipe")


class DatabaseBusy(RuntimeError):
    """All pooled connections stayed busy for DB_ACQUIRE_TIMEOUT seconds. Map to HTTP 503."""


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name) or default)
    except ValueError:
        return default


def get_db_mode() -> str:
    return _db_mode


def is_postgres() -> bool:
    return _pg_pool is not None


def pool_stats() -> dict:
    if _pg_pool is None:
        return {"mode": _db_mode}
    try:
        used, idle = len(_pg_pool._used), len(_pg_pool._pool)
    except Exception:
        used = idle = None
    return {"mode": _db_mode, "max": _pool_max, "inUse": used, "idle": idle}


def safe_json_parse(val: Any, fallback: Any = None) -> Any:
    if val is None:
        return fallback
    if isinstance(val, (dict, list)):
        return val
    try:
        return json.loads(val)
    except Exception:
        return fallback


def _translate_pg_to_sqlite(sql: str, params: Tuple[Any, ...]) -> Tuple[str, List[Any]]:
    out_sql = sql.replace("SERIAL PRIMARY KEY", "INTEGER PRIMARY KEY AUTOINCREMENT")
    out_sql = out_sql.replace("BOOLEAN DEFAULT FALSE", "INTEGER DEFAULT 0")
    out_sql = out_sql.replace("BOOLEAN DEFAULT TRUE", "INTEGER DEFAULT 1")
    out_sql = re.sub(r"\bTRUE\b", "1", out_sql)
    out_sql = re.sub(r"\bFALSE\b", "0", out_sql)
    placeholders = [int(m.group(1)) for m in re.finditer(r"\$(\d+)", out_sql)]
    out_params: List[Any] = []
    for idx in placeholders:
        v = params[idx - 1]
        if isinstance(v, bool):
            v = 1 if v else 0
        out_params.append(v)
    out_sql = re.sub(r"\$\d+", "?", out_sql)
    return out_sql, out_params


def _convert_pg_placeholders(sql: str, params: Tuple[Any, ...]) -> Tuple[str, List[Any]]:
    placeholders = [int(m.group(1)) for m in re.finditer(r"\$(\d+)", sql)]
    if not placeholders:
        return sql, list(params)
    out_params = [params[idx - 1] for idx in placeholders]
    out_sql = re.sub(r"\$\d+", "%s", sql.replace("%", "%%"))       # literal % (LIKE '%x%') must survive psycopg2 formatting
    return out_sql, out_params


# ------------------------------------------------------------------------------------------ pool
def _acquire() -> Tuple[Any, float]:
    t0 = time.perf_counter()
    if not _pg_sem.acquire(timeout=_acquire_timeout):
        raise DatabaseBusy(f"No database connection became free within {_acquire_timeout:.0f}s")
    try:
        conn = _pg_pool.getconn()
    except Exception:
        _pg_sem.release()
        raise
    return conn, (time.perf_counter() - t0) * 1000


def _release(conn, broken: bool) -> None:
    try:
        _pg_pool.putconn(conn, close=bool(broken or conn.closed))
    except Exception:                                   # pool already closed etc. - never mask the real result
        try:
            conn.close()
        except Exception:
            pass
    finally:
        _pg_sem.release()


def _is_connection_failure(err: Exception, conn) -> bool:
    if isinstance(err, psycopg2.InterfaceError) or conn.closed:
        return True
    return isinstance(err, psycopg2.OperationalError) and any(t in str(err).lower() for t in _CONN_ERRORS)


def _purge_idle() -> None:
    """After a connection failure (e.g. Neon suspended the compute) every idle pooled connection is probably dead: drop them all."""
    try:
        with _pg_pool._lock:
            idle = list(_pg_pool._pool)
            _pg_pool._pool.clear()
    except Exception:
        return
    for c in idle:
        try:
            c.close()
        except Exception:
            pass


def _execute_pg(sql: str, params: List[Any]) -> List[dict]:
    rls_cid = _rls_college_id.get()
    state = getattr(_tx, "state", None)
    if state is not None:             # inside transaction(): its connection, no retry (a retry would split the transaction)
        t1 = time.perf_counter()
        with state["conn"].cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            if rls_cid is not None:
                cur.execute("SET LOCAL ROLE campusproof_rls")
                cur.execute("SELECT set_config('app.college_id', %s, true)", [str(rls_cid)])
            cur.execute(sql, params or None)
            rows = [dict(r) for r in cur.fetchall()] if cur.description else []
        perf.record_db(0.0, (time.perf_counter() - t1) * 1000, sql)
        return rows
    attempts = 0
    while True:
        conn, wait_ms = _acquire()
        broken = False
        t1 = time.perf_counter()
        try:
            conn.autocommit = True
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                if rls_cid is not None:
                    cur.execute("SET ROLE campusproof_rls")
                    cur.execute("SELECT set_config('app.college_id', %s, false)", [str(rls_cid)])
                cur.execute(sql, params or None)
                rows = [dict(r) for r in cur.fetchall()] if cur.description else []
                if rls_cid is not None:
                    cur.execute("SELECT set_config('app.college_id', '0', false)")
                    cur.execute("RESET ROLE")
            perf.record_db(wait_ms, (time.perf_counter() - t1) * 1000, sql)
            return rows
        except Exception as err:
            if rls_cid is not None and not conn.closed:
                try:
                    with conn.cursor() as cur_reset:
                        cur_reset.execute("SELECT set_config('app.college_id', '0', false)")
                        cur_reset.execute("RESET ROLE")
                except Exception:
                    broken = True
            if _is_connection_failure(err, conn) and attempts < 3:
                broken, attempts = True, attempts + 1
                if attempts == 1:
                    _purge_idle()
                log.warning("db connection failure, retrying on a fresh connection (%s, attempt %d)", type(err).__name__, attempts)
                continue                                 # finally closes the dead connection first
            broken = broken or bool(conn.closed)
            raise
        finally:
            _release(conn, broken)


def reset_idle_connections() -> int:
    """Recovery action for the admin console: drop every idle pooled connection so the next query opens a fresh one.
    Connections currently in use are left alone. Returns how many idle connections were closed (0 for SQLite)."""
    if _pg_pool is None:
        return 0
    try:
        count = len(_pg_pool._pool)
    except Exception:
        count = 0
    _purge_idle()
    return count


def _keepalive_loop(interval: int) -> None:
    while True:
        time.sleep(interval)
        try:
            query("SELECT 1")
        except Exception as err:
            log.warning("db keepalive ping failed: %s", err)


def init_db():
    global _pg_pool, _pg_dsn, _pg_sem, _pool_max, _acquire_timeout, _sqlite_conn, _db_mode, _keepalive_started
    if _pg_pool is not None or _sqlite_conn is not None:
        return
    with _init_lock:
        if _pg_pool is not None or _sqlite_conn is not None:
            return
        production = (os.getenv("APP_ENV") or "").strip().lower() == "production"
        database_url = (os.getenv("DATABASE_URL") or "").strip()
        if database_url:
            try:
                pmin, pmax = max(1, _env_int("DB_POOL_MIN", 4)), max(2, _env_int("DB_POOL_MAX", 12))
                pmin = min(pmin, pmax)
                log.info("[DB] Connecting to PostgreSQL (opening %d warm connections)...", pmin)
                t0 = time.perf_counter()
                pool_obj = psycopg2.pool.ThreadedConnectionPool(
                    pmin, pmax, dsn=database_url, connect_timeout=_env_int("DB_CONNECT_TIMEOUT", 10),
                    keepalives=1, keepalives_idle=30, keepalives_interval=10, keepalives_count=3,
                    application_name="campusproof-api")
                _pg_dsn, _pool_max = database_url, pmax
                _acquire_timeout = float(os.getenv("DB_ACQUIRE_TIMEOUT") or 15)
                _pg_sem = threading.BoundedSemaphore(pmax)
                _pg_pool = pool_obj
                _execute_pg("SELECT 1", [])
                _db_mode = "neon-postgres"
                log.info("[DB] PostgreSQL ready in %.2fs (pool %d..%d)", time.perf_counter() - t0, pmin, pmax)
            except Exception as err:
                _pg_pool = None
                if production:
                    raise RuntimeError(f"Could not reach PostgreSQL and APP_ENV=production forbids the SQLite fallback: {err}")
                log.warning("[DB] Could not reach PostgreSQL (%s). Falling back to built-in SQLite (NON-PERSISTENT).", err)
                _init_sqlite("sqlite-fallback")
        else:
            if production:
                raise RuntimeError("DATABASE_URL is required when APP_ENV=production.")
            log.warning("[DB] No DATABASE_URL found. Starting built-in SQLite database (NON-PERSISTENT).")
            _init_sqlite("sqlite-demo")

        if _sqlite_conn is not None:
            schema_sql = (Path(__file__).resolve().parent / "schema.sql").read_text(encoding="utf-8")
            for statement in schema_sql.split(";"):
                if statement.strip():
                    query(statement)

        interval = _env_int("DB_KEEPALIVE_SECONDS", 0)
        if interval > 0 and _pg_pool is not None and not _keepalive_started:
            _keepalive_started = True
            threading.Thread(target=_keepalive_loop, args=(interval,), daemon=True, name="db-keepalive").start()


def _init_sqlite(mode: str):
    global _sqlite_conn, _db_mode
    _sqlite_conn = sqlite3.connect(":memory:", check_same_thread=False, isolation_level=None)
    _sqlite_conn.row_factory = sqlite3.Row
    _sqlite_conn.execute("PRAGMA foreign_keys = ON")
    _db_mode = mode


def query(sql: str, params: Optional[List[Any]] = None) -> List[dict]:
    if _pg_pool is None and _sqlite_conn is None:
        init_db()
    param_tuple = tuple(params or [])

    if _pg_pool is not None:
        pg_sql, pg_params = _convert_pg_placeholders(sql, param_tuple)
        return _execute_pg(pg_sql, pg_params)

    with _db_lock:
        assert _sqlite_conn is not None
        sq_sql, sq_params = _translate_pg_to_sqlite(sql, param_tuple)
        t0 = time.perf_counter()
        cur = _sqlite_conn.cursor()
        in_tx = getattr(_tx, "state", None) is not None
        try:
            cur.execute(sq_sql, sq_params)
            rows = [dict(r) for r in cur.fetchall()] if cur.description else []
            if not in_tx:
                _sqlite_conn.commit()
        except Exception:
            if not in_tx:
                _sqlite_conn.rollback()
            raise
        finally:
            cur.close()
        perf.record_db(0.0, (time.perf_counter() - t0) * 1000, sql)
        return rows


def query_one(sql: str, params: Optional[List[Any]] = None) -> Optional[dict]:
    rows = query(sql, params)
    return rows[0] if rows else None


def query_all(sql: str, params: Optional[List[Any]] = None) -> List[dict]:
    return query(sql, params)

# ------------------------------------------------------------------------------------------ transactions
def in_transaction() -> bool:
    return getattr(_tx, "state", None) is not None


def after_commit(fn: Callable[[], Any]) -> None:
    """Run fn once the open transaction commits (dropped if it rolls back); immediately when no transaction is open."""
    state = getattr(_tx, "state", None)
    if state is None:
        fn()
    else:
        state["after"].append(fn)


@contextmanager
def transaction() -> Iterator[None]:
    """Make the queries in the block one unit: all are committed together, or none if the block raises.

    Works on PostgreSQL (one pooled connection is held for the block) and on the SQLite fallback (the database lock is
    held for the block, so the block must be short). A nested transaction() joins the outer one. Work that must only
    happen when the data is really saved (audit-chain entries) is registered with after_commit().
    """
    if getattr(_tx, "state", None) is not None:
        yield
        return
    if _pg_pool is None and _sqlite_conn is None:
        init_db()
    state: dict = {"conn": None, "after": []}
    if _pg_pool is not None:
        conn, _wait = _acquire()
        broken = False
        try:
            conn.autocommit = False
            state["conn"] = conn
            _tx.state = state
            try:
                yield
                conn.commit()
            except BaseException:
                try:
                    conn.rollback()
                except Exception:
                    broken = True
                raise
        finally:
            _tx.state = None
            broken = broken or bool(conn.closed)
            if not broken:
                try:
                    conn.autocommit = True
                except Exception:
                    broken = True
            _release(conn, broken)
    else:
        with _db_lock:
            assert _sqlite_conn is not None
            _sqlite_conn.execute("BEGIN")
            _tx.state = state
            try:
                yield
                _sqlite_conn.execute("COMMIT")
            except BaseException:
                _sqlite_conn.execute("ROLLBACK")
                raise
            finally:
                _tx.state = None
    for fn in state["after"]:
        try:
            fn()
        except Exception as err:                       # the data is committed; a failed follow-up must not turn it into an error
            log.error("after-commit step failed: %s", err)


def transactional(fn: Callable) -> Callable:
    """Decorator for a synchronous route: its writes (and the audit entries it logs) are saved together or not at all."""
    import functools

    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        with transaction():
            return fn(*args, **kwargs)
    return wrapper
