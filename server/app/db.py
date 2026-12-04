import json
import os
import re
import sqlite3
import threading
from pathlib import Path
from typing import Any, List, Optional, Tuple

import psycopg2
import psycopg2.extras
import psycopg2.pool
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")
load_dotenv()

_pg_pool: Optional[psycopg2.pool.ThreadedConnectionPool] = None
_pg_dsn: Optional[str] = None
_sqlite_conn: Optional[sqlite3.Connection] = None
_db_lock = threading.Lock()
_db_mode = "sqlite-demo"


def get_db_mode() -> str:
    return _db_mode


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
    out_sql = re.sub(r"\$\d+", "%s", sql)
    return out_sql, out_params


def init_db():
    global _pg_pool, _pg_dsn, _sqlite_conn, _db_mode
    if _pg_pool is not None or _sqlite_conn is not None:
        return

    with _db_lock:
        if _pg_pool is not None or _sqlite_conn is not None:
            return

        database_url = (os.getenv("DATABASE_URL") or "").strip()
        if database_url:
            try:
                print("[DB] Connecting to Neon / External PostgreSQL...")
                pool_obj = psycopg2.pool.ThreadedConnectionPool(1, 12, dsn=database_url, connect_timeout=8)
                conn = pool_obj.getconn()
                try:
                    conn.autocommit = True
                    with conn.cursor() as cur:
                        cur.execute("SELECT 1")
                finally:
                    pool_obj.putconn(conn)
                _pg_pool = pool_obj
                _pg_dsn = database_url
                _db_mode = "neon-postgres"
                print("[DB] Connected to PostgreSQL successfully.")
            except Exception as err:
                print(f"[DB] Could not reach Neon PostgreSQL ({err}). Falling back to built-in SQLite.")
                _init_sqlite("sqlite-fallback")
        else:
            print("[DB] No DATABASE_URL found. Starting built-in SQLite database...")
            _init_sqlite("sqlite-demo")

        schema_path = Path(__file__).resolve().parent / "schema.sql"
        schema_sql = schema_path.read_text(encoding="utf-8")
        if _pg_pool is not None:
            conn = _pg_pool.getconn()
            try:
                conn.autocommit = True
                with conn.cursor() as cur:
                    cur.execute(schema_sql)
            finally:
                _pg_pool.putconn(conn)
        else:
            statements = [s.strip() for s in schema_sql.split(";") if s.strip()]
            for stmt in statements:
                query(stmt)

        mock_migrations = [
            "ALTER TABLE mock_drives ADD COLUMN rounds_count INTEGER DEFAULT 3",
            'ALTER TABLE mock_drives ADD COLUMN rounds_config_json TEXT DEFAULT \'["Aptitude","Machine Test","Interview"]\'',
            "ALTER TABLE mock_drives ADD COLUMN scheduled_date TEXT DEFAULT '2026-12-20'",
            "ALTER TABLE mock_drives ADD COLUMN description TEXT DEFAULT ''",
        ]
        try:
            query("SELECT rounds_count FROM mock_drives LIMIT 1")
        except Exception:
            for m in mock_migrations:
                try:
                    query(m)
                except Exception:
                    pass


def _init_sqlite(mode: str):
    global _sqlite_conn, _db_mode
    _sqlite_conn = sqlite3.connect(":memory:", check_same_thread=False)
    _sqlite_conn.row_factory = sqlite3.Row
    _sqlite_conn.execute("PRAGMA foreign_keys = ON")
    _db_mode = mode


def _execute_pg(pg_sql: str, pg_params: List[Any]) -> List[dict]:
    assert _pg_pool is not None
    conn = _pg_pool.getconn()
    returned_broken = False
    try:
        if conn.closed:
            _pg_pool.putconn(conn, close=True)
            conn = _pg_pool.getconn()
            if conn.closed:
                _pg_pool.putconn(conn, close=True)
                returned_broken = True
                raise psycopg2.OperationalError("Closed pooled connection")
        conn.autocommit = True
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            cur.execute(pg_sql, pg_params)
            return [dict(r) for r in cur.fetchall()] if cur.description else []
    except (psycopg2.InterfaceError, psycopg2.OperationalError):
        if not returned_broken:
            try:
                _pg_pool.putconn(conn, close=True)
            except Exception:
                pass
            returned_broken = True
        fresh = psycopg2.connect(_pg_pool.dsn if hasattr(_pg_pool, "dsn") else _pg_dsn, connect_timeout=10)
        try:
            fresh.autocommit = True
            with fresh.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                cur.execute(pg_sql, pg_params)
                return [dict(r) for r in cur.fetchall()] if cur.description else []
        finally:
            fresh.close()
    finally:
        if not returned_broken:
            try:
                _pg_pool.putconn(conn)
            except Exception:
                pass


def query(sql: str, params: Optional[List[Any]] = None) -> List[dict]:
    init_db()
    param_tuple = tuple(params or [])

    if _pg_pool is not None:
        pg_sql, pg_params = _convert_pg_placeholders(sql, param_tuple)
        return _execute_pg(pg_sql, pg_params)

    with _db_lock:
        assert _sqlite_conn is not None
        sq_sql, sq_params = _translate_pg_to_sqlite(sql, param_tuple)
        cur = _sqlite_conn.cursor()
        cur.execute(sq_sql, sq_params)
        _sqlite_conn.commit()
        if cur.description:
            return [dict(r) for r in cur.fetchall()]
        return []


def query_one(sql: str, params: Optional[List[Any]] = None) -> Optional[dict]:
    rows = query(sql, params)
    return rows[0] if rows else None


def query_all(sql: str, params: Optional[List[Any]] = None) -> List[dict]:
    return query(sql, params)
