"""Structured performance measurement. No imports from the rest of the app (avoids cycles).
Never records: parameters, tokens, passwords, query strings, user ids. Only normalised route paths and timings."""
import contextvars
import json
import logging
import os
import re
import threading
import time
from collections import deque, defaultdict
from typing import Optional

log = logging.getLogger("campusproof.perf")
SLOW_SQL_MS = float(os.getenv("PERF_SLOW_SQL_MS") or 250)
SLOW_POOL_MS = float(os.getenv("PERF_SLOW_POOL_MS") or 100)
SLOW_REQUEST_MS = float(os.getenv("PERF_SLOW_REQUEST_MS") or 1000)
LOG_ALL_REQUESTS = (os.getenv("PERF_LOG_ALL") or "").lower() == "true"


class RequestStats:
    __slots__ = ("lock", "db_ms", "pool_ms", "queries")

    def __init__(self):
        self.lock, self.db_ms, self.pool_ms, self.queries = threading.Lock(), 0.0, 0.0, 0

    def add(self, pool_ms: float, sql_ms: float):
        with self.lock:
            self.pool_ms += pool_ms; self.db_ms += sql_ms; self.queries += 1


_current: contextvars.ContextVar = contextvars.ContextVar("cp_request_stats", default=None)
_lock = threading.Lock()
_pool_waits = deque(maxlen=2000)
_sql_times = deque(maxlen=2000)
_requests = deque(maxlen=2000)       # (route_key, status, ms, db_ms, queries)
_totals = {"queries": 0}


def _emit(evt: str, **fields):
    log.info(json.dumps({"evt": evt, **fields}, separators=(",", ":")))


def fingerprint(sql: str) -> str:
    return " ".join(sql.split())[:90]          # SQL text only (placeholders, never values)


def record_db(pool_ms: float, sql_ms: float, sql: str = ""):
    with _lock:
        _pool_waits.append(pool_ms); _sql_times.append(sql_ms); _totals["queries"] += 1
    st = _current.get()
    if st is not None:
        st.add(pool_ms, sql_ms)
    if pool_ms >= SLOW_POOL_MS:
        _emit("db_pool_wait", ms=round(pool_ms, 1))
    if sql_ms >= SLOW_SQL_MS:
        _emit("db_slow_sql", ms=round(sql_ms, 1), sql=fingerprint(sql))


_ID = re.compile(r"/\d+(?=/|$)")
_FILE = re.compile(r"/files/[^/]+")


def route_key(method: str, path: str) -> str:
    return f"{method} {_FILE.sub('/files/{name}', _ID.sub('/{id}', path))}"      # path only: no query string / tokens


def record_request(method: str, path: str, status: int, ms: float, st: Optional[RequestStats]):
    key = route_key(method, path)
    db_ms, q = (st.db_ms, st.queries) if st else (0.0, 0)
    with _lock:
        _requests.append((key, status, ms, db_ms, q))
    if LOG_ALL_REQUESTS or ms >= SLOW_REQUEST_MS or status >= 500:
        _emit("http", route=key, status=status, ms=round(ms, 1), db_ms=round(db_ms, 1), db_queries=q,
              pool_wait_ms=round(st.pool_ms, 1) if st else 0)


async def perf_middleware(request, call_next):
    st = RequestStats(); token = _current.set(st); t0 = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        record_request(request.method, request.url.path, 500, (time.perf_counter() - t0) * 1000, st)
        raise
    finally:
        _current.reset(token)
    ms = (time.perf_counter() - t0) * 1000
    record_request(request.method, request.url.path, response.status_code, ms, st)
    response.headers["Server-Timing"] = f"app;dur={ms:.1f}, db;dur={st.db_ms:.1f}"
    response.headers["X-DB-Queries"] = str(st.queries)
    return response


def _pct(sorted_vals, p):
    return round(sorted_vals[min(len(sorted_vals) - 1, int(len(sorted_vals) * p))], 1) if sorted_vals else None


def summary() -> dict:
    with _lock:
        reqs, waits, sqls, total = list(_requests), sorted(_pool_waits), sorted(_sql_times), _totals["queries"]
    by = defaultdict(list)
    for key, status, ms, db_ms, q in reqs:
        by[key].append((ms, db_ms, q, status))
    routes = {}
    for key, rows in by.items():
        ms = sorted(r[0] for r in rows)
        routes[key] = {"count": len(rows), "p50Ms": _pct(ms, 0.5), "p95Ms": _pct(ms, 0.95), "maxMs": round(ms[-1], 1),
                       "avgDbMs": round(sum(r[1] for r in rows) / len(rows), 1), "avgQueries": round(sum(r[2] for r in rows) / len(rows), 1),
                       "errors5xx": sum(1 for r in rows if r[3] >= 500)}
    return {"db": {"queriesTotal": total, "poolWaitP50Ms": _pct(waits, 0.5), "poolWaitP95Ms": _pct(waits, 0.95), "poolWaitMaxMs": _pct(waits, 0.999),
                   "sqlP50Ms": _pct(sqls, 0.5), "sqlP95Ms": _pct(sqls, 0.95)}, "routes": routes}


def reset():
    with _lock:
        _pool_waits.clear(); _sql_times.clear(); _requests.clear(); _totals["queries"] = 0