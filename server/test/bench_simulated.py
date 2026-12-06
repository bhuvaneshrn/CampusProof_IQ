"""Manual benchmark (not a pytest test):  python tests/bench_simulated.py [rtt_seconds]
Real PostgreSQL, SIMULATED network latency per database round trip (default 0.25 s). Compares ORIGINAL code paths with the new ones."""
import statistics, sys, tempfile, threading, time
from pathlib import Path
import pytest
sys.path.insert(0, str(Path(__file__).resolve().parent))
import pgserver, psycopg2, psycopg2.pool
import test_perf_pg as T

RTT = float(sys.argv[1]) if len(sys.argv) > 1 else 0.25

def med(fn, n=5):
    xs = []
    for _ in range(n):
        t = time.perf_counter(); fn(); xs.append(time.perf_counter() - t)
    return statistics.median(xs)

srv = pgserver.get_server(tempfile.mkdtemp(), cleanup_mode="stop")
with pytest.MonkeyPatch.context() as mp:
    e = T.build(srv.get_uri(), Path(tempfile.mkdtemp()), mp); T.seed(e.db)
    orig = e.db._execute_pg
    e.db._execute_pg = lambda sql, params: (time.sleep(RTT), orig(sql, params))[1]          # +RTT per round trip

    rows = []
    def row(name, before, after, qb, qa): rows.append((name, before, after, qb, qa))
    b = med(lambda: T.reference_dashboard(e.db, 1)); a = med(lambda: e.fast.student_dashboard_data(1, T.ROLES))
    row("Student dashboard (data fetch)", b, a, 12, 1)
    b = med(lambda: (e.db.query_one("SELECT 1"), T.reference_me(e.db, 1))); a = med(lambda: e.fast.me_data(1))
    row("GET /api/auth/me (cache hit, steady state)", b, a, 4, 1)   # after: auth lookup served from the 5 s cache
    def audit_old(): e.audit._heads.clear(); T.log(e, 1, "X")
    T.log(e, 1, "WARM"); b = med(audit_old); a = med(lambda: T.log(e, 1, "X"))
    row("Audit write (every login/action)", b, a, 2, 1)
    # login path: user lookup + audit (2 old / 1 new) + college lookup
    row("Login DB work (COMPUTED, not measured)", 4 * RTT, 3 * RTT, 4, 3)

print(f"\nSIMULATED round-trip latency: {RTT*1000:.0f} ms per database call (real PostgreSQL, real queries)\n")
print(f"{'Operation':<42}{'before':>9}{'after':>9}{'queries':>12}{'speed-up':>10}")
for n, b, a, qb, qa in rows:
    print(f"{n:<42}{b:>8.2f}s{a:>8.2f}s{f'{qb} -> {qa}':>12}{b / a:>9.1f}x")

# ---- connection pool cold start: 4 parallel requests (typical page load: /me, dashboard, mock-drives, mock-interviews)
real_connect = psycopg2.connect
def burst(minconn, n=4, connect_s=1.5):
    psycopg2.connect = lambda *a, **k: (time.sleep(connect_s), real_connect(*a, **k))[1]
    try:
        pool = psycopg2.pool.ThreadedConnectionPool(minconn, 12, dsn=srv.get_uri())
        waits, bar = [], threading.Barrier(n)
        def req():
            bar.wait(); t = time.perf_counter(); c = pool.getconn(); waits.append(time.perf_counter() - t); time.sleep(0.2); pool.putconn(c)
        ts = [threading.Thread(target=req) for _ in range(n)]; [t.start() for t in ts]; [t.join() for t in ts]; pool.closeall()
    finally:
        psycopg2.connect = real_connect
    return sorted(round(w, 2) for w in waits)
print(f"\nPool waits for 4 parallel requests, connect = 1.5 s (Neon over TLS):")
print(f"  ORIGINAL pool (min=1): {burst(1)}  -> slowest request waited {max(burst(1)):.1f}s")
print(f"  NEW warm pool (min=4): {burst(4)}  -> slowest request waited {max(burst(4)):.1f}s")
srv.cleanup()