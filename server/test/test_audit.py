"""Audit trail tests against a REAL SQLite database (same SQL the app sends, $n placeholders translated like db.py)."""
import contextlib, importlib.util, json, re, sqlite3, sys, threading, types
import pytest
from datetime import datetime, timezone
from fastapi import FastAPI
from fastapi.testclient import TestClient
from conftest import ROOT

DDL = [
 "CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, college_id INTEGER, university_id INTEGER, actor_id INTEGER, actor_name TEXT, actor_role TEXT, action TEXT NOT NULL, target_type TEXT, target_id TEXT, details_json TEXT DEFAULT '{}', policy_version TEXT, prev_hash TEXT, entry_hash TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
 "CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT, college_id INTEGER, university_id INTEGER, department TEXT, email TEXT, name TEXT, status TEXT, session_version INTEGER DEFAULT 0, mfa_enabled BOOLEAN DEFAULT FALSE)",
 "CREATE TABLE colleges (id INTEGER PRIMARY KEY, university_id INTEGER)",
 "CREATE TABLE student_profiles (id INTEGER PRIMARY KEY, college_id INTEGER, user_id INTEGER)",
]

def build_env(monkeypatch, tmp_path):
    monkeypatch.setenv("JWT_SECRET", "x" * 40); monkeypatch.setenv("AUTH_CACHE_TTL_SECONDS", "0"); monkeypatch.delenv("APP_ENV", raising=False); monkeypatch.delenv("AUDIT_STRICT", raising=False)
    for k in list(sys.modules):
        if k == "app" or k.startswith("app."): del sys.modules[k]
    conn = sqlite3.connect(":memory:", check_same_thread=False); conn.row_factory = sqlite3.Row
    lock = threading.RLock()
    def run(sql, params):
        ph = [int(m.group(1)) for m in re.finditer(r"\$(\d+)", sql)]
        sq, p = re.sub(r"\$\d+", "?", sql), [params[i - 1] for i in ph]
        with lock:
            cur = conn.cursor(); cur.execute(sq, p); conn.commit()
            return [dict(r) for r in cur.fetchall()] if cur.description else []
    db = types.ModuleType("app.db")
    db.query = lambda sql, params=None: run(sql, list(params or []))
    db.query_all = db.query
    db.query_one = lambda sql, params=None: (run(sql, list(params or [])) or [None])[0]
    db.get_db_mode = lambda: "sqlite-test"
    db.transaction = contextlib.nullcontext; db.in_transaction = lambda: False; db.after_commit = lambda fn: fn(); db.transactional = lambda fn: fn; db.set_rls_college_id = lambda college_id: None
    pkg = types.ModuleType("app"); pkg.__path__ = [str(ROOT / "app")]; sys.modules["app"] = pkg; sys.modules["app.db"] = db
    for name, path, parent in (("app.services", None, None), ("app.routes", None, None)):
        m = types.ModuleType(name); m.__path__ = [str(ROOT / "app" / name.split(".")[1])]; sys.modules[name] = m
    def load(name, rel):
        spec = importlib.util.spec_from_file_location(name, ROOT / rel); m = importlib.util.module_from_spec(spec)
        sys.modules[name] = m; spec.loader.exec_module(m); return m
    auth = load("app.auth", "app/auth.py")
    audit = load("app.services.audit", "app/services/audit.py")
    audit.FAILURE_LOG = tmp_path / "_audit_failures_test.log"
    routes = load("app.routes.audit_routes", "app/routes/audit_routes.py")
    for d in DDL: db.query(d)
    return types.SimpleNamespace(db=db, auth=auth, audit=audit, routes=routes, conn=conn)

@pytest.fixture
def env(monkeypatch, tmp_path):
    e = build_env(monkeypatch, tmp_path)
    yield e
    e.conn.close()

def log(e, college, action="X", **kw): return e.audit.log_audit(action, college_id=college, actor_id=1, actor_name="A", actor_role="tnp_officer", **kw)


def test_chain_builds_and_verifies_from_table_alone(env):
    for i in range(5): log(env, 1, f"A{i}", target_type="student", target_id=i, details={"n": i, "z": [1, 2]})
    r = env.audit.verify_chain(1)
    assert r["ok"] and r["entriesChecked"] == 5 and r["headSeq"] == 5 and len(r["headHash"]) == 64 and r["legacyUnverifiedRows"] == 0
    rows = env.db.query_all("SELECT seq, prev_hash, entry_hash, ts FROM audit_logs WHERE chain_key = $1 ORDER BY seq", [1])
    assert rows[0]["prev_hash"] == "GENESIS" and all(rows[i]["prev_hash"] == rows[i - 1]["entry_hash"] for i in range(1, 5)) and all(r["ts"] for r in rows)

def test_chains_are_per_college_and_platform(env):
    log(env, 1); log(env, 1); log(env, 2); log(env, None, "PLATFORM")
    assert [env.audit.verify_chain(k)["entriesChecked"] for k in (1, 2, 0)] == [2, 1, 1]

def test_triggers_make_table_append_only(env):
    log(env, 1)
    with pytest.raises(Exception, match="append-only"): env.db.query("UPDATE audit_logs SET action = 'HACK'")
    with pytest.raises(Exception, match="append-only"): env.db.query("DELETE FROM audit_logs")
    assert env.audit.verify_chain(1)["ok"]

def attacker(env):            # someone with DB-owner rights removes the triggers first
    env.db.query("DROP TRIGGER audit_logs_no_update"); env.db.query("DROP TRIGGER audit_logs_no_delete")

def test_detects_edited_row_deleted_row_and_reordering(env):
    for i in range(6): log(env, 1, f"A{i}", details={"i": i})
    attacker(env)
    env.db.query("UPDATE audit_logs SET details_json = '{\"i\":99}' WHERE seq = 3")
    r = env.audit.verify_chain(1); assert (r["ok"], r["firstBadSeq"], r["reason"]) == (False, 3, "hash_mismatch")
    env.db.query("UPDATE audit_logs SET details_json = '{\"i\":2}' WHERE seq = 3"); assert env.audit.verify_chain(1)["ok"]   # restored
    env.db.query("DELETE FROM audit_logs WHERE seq = 4")
    r = env.audit.verify_chain(1); assert (r["ok"], r["firstBadSeq"], r["reason"]) == (False, 5, "seq_gap")

def test_detects_changed_actor_and_action_not_only_details(env):
    log(env, 1, "APPROVE"); log(env, 1, "NEXT"); attacker(env)
    env.db.query("UPDATE audit_logs SET actor_name = 'Someone Else' WHERE seq = 1")
    assert env.audit.verify_chain(1)["firstBadSeq"] == 1
    env.db.query("UPDATE audit_logs SET actor_name = 'A', action = 'REJECT' WHERE seq = 1")
    assert env.audit.verify_chain(1)["firstBadSeq"] == 1

def test_tampering_one_college_does_not_break_another(env):
    log(env, 1); log(env, 2); attacker(env)
    env.db.query("UPDATE audit_logs SET action = 'HACK' WHERE chain_key = 1")
    assert not env.audit.verify_chain(1)["ok"] and env.audit.verify_chain(2)["ok"]

def test_concurrent_writers_never_fork_or_duplicate(env):
    errs = []
    def worker(k):
        try:
            for i in range(10): log(env, 1, f"T{k}-{i}")
        except Exception as e: errs.append(e)
    ts = [threading.Thread(target=worker, args=(k,)) for k in range(8)]
    [t.start() for t in ts]; [t.join() for t in ts]
    assert not errs
    seqs = [r["seq"] for r in env.db.query_all("SELECT seq FROM audit_logs WHERE chain_key = 1 ORDER BY seq")]
    assert seqs == list(range(1, 81))
    assert env.audit.verify_chain(1)["ok"]

def test_unique_index_blocks_forks_directly(env):
    log(env, 1)
    with pytest.raises(Exception, match="UNIQUE"):
        env.db.query("INSERT INTO audit_logs (action, chain_key, seq) VALUES ('FORK', 1, 1)")

def test_legacy_rows_are_reported_not_trusted(env):
    env.db.query("INSERT INTO audit_logs (college_id, action, entry_hash) VALUES (1, 'OLD', 'abc')")     # pre-patch row: no seq
    env.audit._schema_ready = False; log(env, 1)
    r = env.audit.verify_chain(1); assert r["ok"] and r["entriesChecked"] == 1 and r["legacyUnverifiedRows"] == 1

def test_failures_are_never_silent(env, monkeypatch):
    real = env.audit.query
    def boom(sql, params=None):
        if sql.startswith("INSERT INTO audit_logs"): raise RuntimeError("db down")
        return real(sql, params)
    monkeypatch.setattr(env.audit, "query", boom)
    assert log(env, 1, "LOST") is None and env.audit.FAILURE_LOG.exists() and "LOST" in env.audit.FAILURE_LOG.read_text()   # non-strict
    monkeypatch.setenv("AUDIT_STRICT", "true")
    with pytest.raises(env.audit.AuditError): log(env, 1, "LOST2")

def test_conflict_retry_gives_up_loudly(env, monkeypatch):
    real = env.audit.query
    def always_conflict(sql, params=None):
        if sql.startswith("INSERT INTO audit_logs"): raise sqlite3.IntegrityError("UNIQUE constraint failed")
        return real(sql, params)
    monkeypatch.setattr(env.audit, "query", always_conflict); monkeypatch.setenv("AUDIT_STRICT", "true")
    with pytest.raises(env.audit.AuditError): log(env, 1)


# ---- endpoints
def seed_users(env):
    q = env.db.query
    q("INSERT INTO colleges VALUES (1, 1), (2, 1)")
    for uid, role, col in [(1, "tnp_officer", 1), (2, "tnp_officer", 2), (3, "main_admin", None), (4, "student", 1), (5, "recruiter", 1)]:
        q("INSERT INTO users (id, role, college_id, university_id, department, email, name, status) VALUES ($1,$2,$3,1,'CSE',$4,$5,'active')", [uid, role, col, f"u{uid}@x.io", f"U{uid}"])
    q("INSERT INTO student_profiles VALUES (10, 1, 4)"); q("INSERT INTO student_profiles VALUES (11, 2, 99)")

def client(env):
    seed_users(env); app = FastAPI(); app.include_router(env.routes.router, prefix="/api"); return TestClient(app)
def H(env, uid):
    u = env.db.query_one("SELECT * FROM users WHERE id = $1", [uid]); return {"Authorization": "Bearer " + env.auth.sign_token(u)}

def test_verify_endpoint_scoping(env):
    c = client(env); log(env, 1); log(env, 2); log(env, None)
    assert c.get("/api/audit/verify", headers=H(env, 1)).json()["entriesChecked"] == 1
    assert c.get("/api/audit/verify?collegeId=2", headers=H(env, 1)).status_code == 403            # other college
    assert c.get("/api/audit/verify?collegeId=2", headers=H(env, 3)).json()["chainKey"] == 2        # main admin may name one
    assert c.get("/api/audit/verify?collegeId=0", headers=H(env, 3)).json()["chainKey"] == 0
    assert c.get("/api/audit/verify?collegeId=0", headers=H(env, 1)).status_code == 403
    assert c.get("/api/audit/verify", headers=H(env, 5)).status_code == 403                         # recruiter
    assert c.get("/api/audit/verify").status_code == 401

def test_student_timeline_flight_recorder(env):
    c = client(env)
    log(env, 1, "EVIDENCE_SUBMITTED", student_id=10, target_type="evidence", target_id=7, details={"title": "repo"})
    log(env, 1, "STUDENT_PROFILE_UPDATED", target_type="student", target_id=10)           # legacy-style call (no student_id)
    log(env, 1, "SOMEONE_ELSE", student_id=12, target_type="evidence", target_id=10)        # target_id collides with student id 10!
    log(env, 2, "OTHER_COLLEGE", student_id=10)
    ev = c.get("/api/audit/student/10/timeline", headers=H(env, 1)).json()["events"]
    assert [e["action"] for e in ev] == ["EVIDENCE_SUBMITTED", "STUDENT_PROFILE_UPDATED"]      # no id-collision leak, no cross-college
    assert ev[0]["details"] == {"title": "repo"} and "details_json" not in ev[0] and len(ev[0]["entry_hash"]) == 64
    assert c.get("/api/audit/student/11/timeline", headers=H(env, 1)).status_code == 404       # other college's student
    assert c.get("/api/audit/student/10/timeline", headers=H(env, 2)).status_code == 404
    assert c.get("/api/audit/student/10/timeline", headers=H(env, 5)).status_code == 403


def test_other_worker_process_wins_the_race_then_we_retry_and_chain_stays_valid(env):
    """Simulates a SECOND SERVER PROCESS: it appends seq 2 behind our back while our in-memory head still says seq 1."""
    log(env, 1, "BASE")                                                          # seq 1, our cache now says head=1
    head = env.db.query_one("SELECT entry_hash FROM audit_logs WHERE chain_key = 1 AND seq = 1")
    other_ts = datetime.now(timezone.utc).isoformat(timespec="microseconds")       # the other process stamps "now" too
    h2 = env.audit.compute_hash(1, 2, head["entry_hash"], other_ts, 1, 1, 9, "Other", "tnp_officer", "OTHER_PROCESS", "system", "", "{}", None, None)
    env.db.query("INSERT INTO audit_logs (college_id, university_id, actor_id, actor_name, actor_role, action, target_type, target_id, details_json, prev_hash, entry_hash, chain_key, seq, ts, hash_version) VALUES (1,1,9,'Other','tnp_officer','OTHER_PROCESS','system','','{}',$1,$2,1,2,$3,1)", [head["entry_hash"], h2, other_ts])
    assert log(env, 1, "MINE") is not None                                       # conflicts on seq 2, re-reads head, lands on seq 3
    assert [r["action"] for r in env.db.query_all("SELECT action FROM audit_logs WHERE chain_key = 1 ORDER BY seq")] == ["BASE", "OTHER_PROCESS", "MINE"]
    assert env.audit.verify_chain(1)["ok"]


def test_no_audit_entry_is_ever_dropped_under_heavy_contention(env):
    errs = []
    def w(k):
        try:
            for i in range(25): log(env, 1, f"T{k}-{i}")
        except Exception as e: errs.append(e)
    ts = [threading.Thread(target=w, args=(k,)) for k in range(12)]; [t.start() for t in ts]; [t.join() for t in ts]
    assert not errs and not env.audit.FAILURE_LOG.exists()
    assert [r["seq"] for r in env.db.query_all("SELECT seq FROM audit_logs WHERE chain_key = 1 ORDER BY seq")] == list(range(1, 301))
    assert env.audit.verify_chain(1)["ok"]

def test_backdated_entry_with_recomputed_hash_is_detected(env):
    """A forger who recomputes the hash can still not hide a back-dated timestamp."""
    log(env, 1, "BASE")
    head = env.db.query_one("SELECT entry_hash FROM audit_logs WHERE chain_key = 1 AND seq = 1")
    old_ts = "2020-01-01T00:00:00.000000+00:00"
    h2 = env.audit.compute_hash(1, 2, head["entry_hash"], old_ts, 1, 1, 9, "Forger", "tnp_officer", "BACKDATED", "system", "", "{}", None, None)
    env.db.query("INSERT INTO audit_logs (college_id, university_id, actor_id, actor_name, actor_role, action, target_type, target_id, details_json, prev_hash, entry_hash, chain_key, seq, ts, hash_version) VALUES (1,1,9,'Forger','tnp_officer','BACKDATED','system','','{}',$1,$2,1,2,$3,1)", [head["entry_hash"], h2, old_ts])
    result = env.audit.verify_chain(1)
    assert not result["ok"] and result["reason"] == "timestamp_out_of_order" and result["firstBadSeq"] == 2


def test_result_is_stated_in_words_and_legacy_rows_are_not_called_tampering(env):
    for i in range(3): log(env, 1, f"A{i}")
    env.db.query("INSERT INTO audit_logs (college_id, action) VALUES (1, 'OLD_PRE_HASH_ROW')")      # written before hashing existed: no seq
    r = env.audit.verify_chain(1)
    assert r["ok"] and r["status"] == "intact" and "3 protected entries" in r["message"] and r["verifiedAt"]
    assert r["legacyUnverifiedRows"] == 1 and "not a sign of tampering" in r["legacyNote"]
    attacker(env)
    env.db.query("UPDATE audit_logs SET action = 'FORGED' WHERE seq = 2")
    bad = env.audit.verify_chain(1)
    assert bad["status"] == "tamper_detected" and "entry 2" in bad["message"] and "hash" in bad["message"]


def test_access_log_records_a_read_once_per_window_per_person_and_target(env):
    me, other = {"id": 7, "name": "Mentor", "role": "mentor"}, {"id": 8, "name": "Officer", "role": "tnp_officer"}
    for _ in range(3): env.audit.log_access(me, "STUDENT_RECORD_VIEWED", 1, "student", 10, student_id=10)
    env.audit.log_access(me, "STUDENT_RECORD_VIEWED", 1, "student", 11, student_id=11)
    env.audit.log_access(other, "STUDENT_RECORD_VIEWED", 1, "student", 10, student_id=10)
    rows = env.db.query_all("SELECT actor_id, target_id FROM audit_logs WHERE action = 'STUDENT_RECORD_VIEWED' ORDER BY seq")
    assert [(r["actor_id"], r["target_id"]) for r in rows] == [(7, "10"), (7, "11"), (8, "10")]
    assert env.audit.verify_chain(1)["ok"]
    env.audit.log_access(me, "STUDENT_RECORD_VIEWED", 1, "student", 10, student_id=10, dedupe_minutes=0)
    assert env.db.query_one("SELECT COUNT(*) AS n FROM audit_logs WHERE actor_id = 7 AND target_id = '10'")["n"] == 2
