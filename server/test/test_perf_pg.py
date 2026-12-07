"""Real-PostgreSQL tests (skipped automatically if the `pgserver` package is not installed: pip install pgserver)."""
import importlib.util, json, logging, os, re, shutil, sys, threading, time, types
from datetime import datetime
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from conftest import ROOT
from alembic import command
from alembic.config import Config

psycopg2 = pytest.importorskip("psycopg2")



@pytest.fixture(scope="session")
def pg_uri(tmp_path_factory):
    disposable_url = os.getenv("CAMPUSPROOF_TEST_PG_URL")
    if disposable_url:
        yield disposable_url
        return
    pgserver = pytest.importorskip("pgserver")
    srv = pgserver.get_server(str(tmp_path_factory.mktemp("pgdata")), cleanup_mode="stop")
    yield srv.get_uri()
    srv.cleanup()


def build(pg_uri, tmp_path, monkeypatch, init=True, database_url=None, **overrides):
    c = psycopg2.connect(pg_uri); c.autocommit = True
    c.cursor().execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); c.close()
    pkg_dir = tmp_path / "app"; (pkg_dir / "services").mkdir(parents=True)
    for rel in ("perf.py", "db.py", "fastpaths.py", "auth.py", "services/audit.py"):
        shutil.copy(ROOT / "app" / rel, pkg_dir / rel)
    shutil.copy(ROOT / "app" / "schema.sql", pkg_dir / "schema.sql")
    base = {"DATABASE_URL": database_url or pg_uri, "DB_POOL_MIN": "4", "DB_POOL_MAX": "8", "DB_ACQUIRE_TIMEOUT": "10",
            "JWT_SECRET": "x" * 40, "AUTH_CACHE_TTL_SECONDS": "0"}
    base.update(overrides)
    monkeypatch.delenv("APP_ENV", raising=False)
    for k, v in base.items(): monkeypatch.setenv(k, v)
    for k in list(sys.modules):
        if k == "app" or k.startswith("app."): del sys.modules[k]
    pkg = types.ModuleType("app"); pkg.__path__ = [str(pkg_dir)]; sys.modules["app"] = pkg
    svc = types.ModuleType("app.services"); svc.__path__ = [str(pkg_dir / "services")]; sys.modules["app.services"] = svc
    def load(name, rel):
        spec = importlib.util.spec_from_file_location(name, pkg_dir / rel); m = importlib.util.module_from_spec(spec)
        sys.modules[name] = m; spec.loader.exec_module(m); return m
    perf = load("app.perf", "perf.py"); pkg.perf = perf
    db = load("app.db", "db.py"); pkg.db = db
    fast = load("app.fastpaths", "fastpaths.py")
    audit = load("app.services.audit", "services/audit.py")
    audit.FAILURE_LOG = tmp_path / "audit_failures.log"
    e = SimpleNamespace(perf=perf, db=db, fast=fast, audit=audit, uri=pg_uri)
    if init:
        monkeypatch.setenv("MIGRATION_DATABASE_URL", pg_uri)
        command.upgrade(Config(str(ROOT / "alembic.ini")), "head")
        db.init_db()
    return e

@pytest.fixture
def env(pg_uri, tmp_path, monkeypatch):
    e = build(pg_uri, tmp_path, monkeypatch); yield e
    try: e.db._pg_pool.closeall()
    except Exception: pass

@pytest.fixture
def make_env(pg_uri, tmp_path, monkeypatch):
    made = []
    def f(**kw):
        e = build(pg_uri, tmp_path, monkeypatch, **kw); made.append(e); return e
    yield f
    for e in made:
        try: e.db._pg_pool.closeall()
        except Exception: pass


def assert_clean(e):
    assert len(e.db._pg_pool._used) == 0, "connections leaked"
    assert e.db._pg_sem._value == e.db._pool_max, "semaphore permits leaked"


# ----------------------------------------------------------------------------------------- pool
def test_pool_opens_warm_and_schema_created(env):
    assert len(env.db._pg_pool._pool) == 4 and env.db.pool_stats()["inUse"] == 0 and env.db.get_db_mode() == "neon-postgres"
    assert env.db.query_one("SELECT COUNT(*) AS n FROM universities")["n"] == 0

def test_no_leaks_under_concurrency_with_errors(env):
    env.db.query("INSERT INTO universities (name, code) VALUES ('u', 'dup')")
    errs, lock = [], threading.Lock()
    def worker():
        for j in range(15):
            try:
                if j % 5 == 0: env.db.query("SELECT * FROM nonexistent_table")
                elif j % 5 == 1: env.db.query("INSERT INTO universities (name, code) VALUES ('x', 'dup')")
                else: env.db.query_one("SELECT $1::int AS n, pg_sleep(0.002)", [j])
            except Exception as ex:
                with lock: errs.append(type(ex).__name__)
    ts = [threading.Thread(target=worker) for _ in range(40)]; [t.start() for t in ts]; [t.join() for t in ts]
    assert set(errs) == {"UndefinedTable", "UniqueViolation"} and len(errs) == 40 * 6
    assert_clean(env)
    c = psycopg2.connect(env.uri); cur = c.cursor()
    cur.execute("SELECT count(*) FROM pg_stat_activity WHERE application_name = 'campusproof-api'")
    assert cur.fetchone()[0] <= 8; c.close()                    # never more than DB_POOL_MAX connections

def test_failed_queries_return_their_connection(make_env):
    e = make_env(DB_POOL_MIN="1", DB_POOL_MAX="2", DB_ACQUIRE_TIMEOUT="2")
    for _ in range(30):                                          # original code could not return some of these safely
        with pytest.raises(Exception): e.db.query("SELEKT 1")
    assert e.db.query_one("SELECT 1 AS one")["one"] == 1; assert_clean(e)

def test_recovers_when_every_pooled_connection_is_killed(env, caplog):
    for _ in range(3): env.db.query("SELECT 1")
    admin = psycopg2.connect(env.uri); admin.autocommit = True
    admin.cursor().execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'campusproof-api'"); admin.close()
    time.sleep(0.3)
    with caplog.at_level(logging.WARNING, logger="campusproof.db"):
        assert env.db.query_one("SELECT 42 AS answer")["answer"] == 42       # Neon suspend/restart simulation
    assert "retrying" in caplog.text; assert_clean(env)
    assert env.db.query_one("SELECT 43 AS answer")["answer"] == 43

def test_busy_pool_times_out_cleanly_not_with_poolerror(make_env):
    e = make_env(DB_POOL_MIN="1", DB_POOL_MAX="2", DB_ACQUIRE_TIMEOUT="0.5")
    held = [e.db._acquire(), e.db._acquire()]
    t0 = time.perf_counter()
    with pytest.raises(e.db.DatabaseBusy): e.db.query("SELECT 1")
    assert 0.4 < time.perf_counter() - t0 < 2.0
    for conn, _ in held: e.db._release(conn, False)
    assert e.db.query_one("SELECT 1 AS one")["one"] == 1; assert_clean(e)

def test_literal_percent_with_params_survives(env):
    assert env.db.query_one("SELECT 'a%b' AS x, $1::int AS n", [7]) == {"x": "a%b", "n": 7}

def test_production_never_falls_back_to_sqlite(make_env, monkeypatch):
    e = make_env(init=False, database_url="postgresql://nobody@127.0.0.1:1/none", DB_CONNECT_TIMEOUT="1")
    monkeypatch.setenv("APP_ENV", "production")
    with pytest.raises(RuntimeError, match="forbids the SQLite fallback"): e.db.init_db()
    monkeypatch.setenv("DATABASE_URL", "")
    with pytest.raises(RuntimeError, match="DATABASE_URL is required"): e.db.init_db()

def test_dev_still_falls_back_to_sqlite(make_env):
    e = make_env(init=False, database_url="postgresql://nobody@127.0.0.1:1/none", DB_CONNECT_TIMEOUT="1")
    e.db.init_db(); assert e.db.get_db_mode() == "sqlite-fallback" and not e.db.is_postgres()


# ----------------------------------------------------------------------------------------- monitoring
def test_timings_recorded_and_parameters_never_logged(env, caplog):
    env.perf.SLOW_SQL_MS = 0                                       # force slow-query logging
    secret = "SECRET-TOKEN-abc123"
    with caplog.at_level(logging.INFO, logger="campusproof.perf"):
        env.db.query_one("SELECT $1::text AS t", [secret])
    s = env.perf.summary()["db"]
    assert s["queriesTotal"] >= 1 and s["sqlP50Ms"] is not None and s["poolWaitP50Ms"] is not None
    assert "db_slow_sql" in caplog.text and secret not in caplog.text and "SELECT %s::text" in caplog.text


# ----------------------------------------------------------------------------------------- consolidated queries
def norm(x):
    if isinstance(x, dict): return {k: norm(v) for k, v in x.items()}
    if isinstance(x, list): return [norm(v) for v in x]
    if isinstance(x, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?", x): return datetime.fromisoformat(x).isoformat()
    return x

ROLES = {"Backend Developer": {"mustHave": ["SQL"], "preferred": []}}

def seed(db):
    q = db.query
    q("INSERT INTO universities (id, name, code) VALUES (1, 'MTU', 'MTU')")
    q("INSERT INTO colleges (id, university_id, name, code, city, branding_json) VALUES (1, 1, 'C1', 'C1', 'Mumbai', '{\"c\":1}'), (2, 1, 'C2', 'C2', 'Pune', '{}')")
    for uid, col, role, nm in [(1, 1, "student", "Rahul"), (2, 1, "student", "Other"), (3, 2, "student", "FarAway"), (4, 1, "student", "NoData")]:
        q("INSERT INTO users (id, college_id, university_id, department, role, name, email, password_hash, mfa_enabled) VALUES ($1,$2,1,'CSE',$3,$4,$5,'HASH',FALSE)", [uid, col, role, nm, f"u{uid}@x.io"])
    q("INSERT INTO student_profiles (id, user_id, college_id, roll_no, branch, cgpa, backlogs, target_roles_json, generated_resume_json) VALUES (10,1,1,'R1','CSE',8.6,0,'[\"Backend Developer\",\"Full Stack\"]','{\"summary\":\"hi\"}')")
    q("INSERT INTO student_profiles (id, user_id, college_id, roll_no, branch) VALUES (11,2,1,'R2','IT'), (12,3,2,'R3','CSE'), (13,4,1,'R4','CSE')")
    for sid, col, name, st in [(10, 1, "SQL", "Verified"), (10, 1, "Docker", "Claimed"), (10, 1, "SQL2", "Expired"), (11, 1, "Hidden", "Verified"), (12, 2, "Other", "Verified")]:
        q("INSERT INTO skills (student_id, college_id, name, state, confidence) VALUES ($1,$2,$3,$4,77)", [sid, col, name, st])
    q("INSERT INTO learning_tasks (student_id, college_id, skill_name, title, status, due_date) VALUES (10,1,'SQL','t1','completed','2026-12-01'), (10,1,'Docker','t2','pending','2026-12-22'), (11,1,'x','not mine','pending','2026-01-01')")
    q("INSERT INTO evidence_items (student_id, college_id, type, title, linked_skills_json, github_analysis_json, nda_declared) VALUES (10,1,'github_repo','E1','[\"SQL\"]','{\"live\":true,\"x\":[1,2]}',FALSE), (10,1,'certificate','E2','[]','{}',TRUE), (11,1,'resume','not mine','[]','{}',FALSE)")
    q("INSERT INTO eligibility_policies (id, college_id, name, version) VALUES (1,1,'P','v2.1')")
    q("INSERT INTO drives (id, college_id, company_name, role_title, drive_date, status, must_have_skills_json, eligibility_policy_id) VALUES (1,1,'A','R','2026-12-12','approved','[\"SQL\"]',1), (2,1,'B','R','2026-12-16','approved','[]',NULL), (3,1,'Pending','R','2026-12-01','pending_tnp','[]',NULL), (4,2,'OtherCollege','R','2026-12-02','approved','[]',NULL)")
    q("INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, stage) VALUES (1,10,1,TRUE,'[{\"rule\":\"x\",\"passed\":true}]','Interviewing'), (2,10,1,FALSE,'[]','Registered'), (1,11,1,TRUE,'[]','Offered')")
    q("INSERT INTO appeals (student_id, college_id, drive_id, reason, status) VALUES (10,1,2,'r','open'), (10,1,2,'r2','accepted'), (11,1,2,'not mine','open')")
    q("INSERT INTO mock_drives (id, college_id, title, target_role, aptitude_questions_json) VALUES (1,1,'M1','Backend','[{\"q\":\"?\",\"ans\":1}]'), (2,1,'M2','Full Stack','[]'), (3,2,'OtherCollege','x','[]')")
    q("INSERT INTO mock_registrations (mock_drive_id, student_id, college_id) VALUES (1,10,1), (2,11,1)")
    q("INSERT INTO mock_attempts (mock_drive_id, student_id, college_id, target_role, weak_topics_json, reason_codes_json) VALUES (1,10,1,'Backend','[\"SQL\"]','[\"A\"]'), (1,11,1,'Backend','[]','[]')")
    for i in range(25): q("INSERT INTO notifications (user_id, college_id, title, message, is_read) VALUES (1,1,$1,'m',FALSE)", [f"n{i}"])
    q("INSERT INTO notifications (user_id, college_id, title, message) VALUES (2,1,'not mine','m')")

def reference_dashboard(db, user_id):
    """VERBATIM logic of the ORIGINAL student_dashboard() (13 sequential queries)."""
    user = db.query_one("SELECT * FROM users WHERE id = $1", [user_id])
    student = db.query_one("SELECT * FROM student_profiles WHERE user_id = $1", [user_id])
    if not student: raise HTTPException(status_code=404, detail="Student profile not found.")
    college = db.query_one("SELECT * FROM colleges WHERE id = $1", [student["college_id"]])
    sp = db.safe_json_parse
    skills = db.query_all("SELECT * FROM skills WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    tasks = db.query_all("SELECT * FROM learning_tasks WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    evidence = db.query_all("SELECT * FROM evidence_items WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    drives = db.query_all("""SELECT d.*, p.min_cgpa, p.max_backlogs, p.allowed_branches_json, p.min_verified_skills, p.version AS policy_version
           FROM drives d LEFT JOIN eligibility_policies p ON p.id = d.eligibility_policy_id
           WHERE d.college_id = $1 AND d.status = 'approved' ORDER BY d.drive_date ASC""", [student["college_id"]])
    applications = db.query_all("""SELECT da.*, d.company_name, d.role_title, d.drive_date, d.room, d.package_lpa
           FROM drive_applications da JOIN drives d ON d.id = da.drive_id WHERE da.student_id = $1 ORDER BY da.id DESC""", [student["id"]])
    appeals = db.query_all("SELECT * FROM appeals WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    mock_attempts = db.query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    mock_drives = db.query_all("SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC", [student["college_id"]])
    mock_regs = db.query_all("SELECT mock_drive_id FROM mock_registrations WHERE student_id = $1", [student["id"]])
    reg_set = {r["mock_drive_id"] for r in mock_regs}
    verified_count = sum(1 for s in skills if s.get("state") == "Verified")
    expired_skills = [s for s in skills if s.get("state") == "Expired"]
    target_roles = sp(student.get("target_roles_json"), ["Backend Developer"])
    pending_task = next((t for t in tasks if t.get("status") == "pending"), None)
    next_deadline = (pending_task or {}).get("due_date") or (drives[0].get("drive_date") if drives else None) or "2026-12-18"
    return {
        "user": {"id": user["id"], "name": user["name"], "email": user["email"], "department": user.get("department")},
        "college": college,
        "profile": {**student, "targetRoles": target_roles, "generatedResume": sp(student.get("generated_resume_json"), None), "consent": sp(student.get("consent_json"), {})},
        "summary": {"verifiedSkillsCount": verified_count, "totalSkillsCount": len(skills), "openGapsCount": sum(1 for t in tasks if t.get("status") != "completed"),
                    "pendingAppealsCount": sum(1 for a in appeals if a.get("status") == "open"), "expiringSkillsCount": len(expired_skills), "nextDeadline": next_deadline},
        "skills": skills, "tasks": tasks,
        "evidence": [{**e, "linkedSkills": sp(e.get("linked_skills_json"), []), "githubAnalysis": sp(e.get("github_analysis_json"), None)} for e in evidence],
        "drives": [{**d, "mustHaveSkills": sp(d.get("must_have_skills_json"), []), "preferredSkills": sp(d.get("preferred_skills_json"), [])} for d in drives],
        "recentInterviews": [a for a in applications if a.get("stage") in ("Interviewing", "Shortlisted", "Offered", "Joined")],
        "applications": [{**a, "ruleResults": sp(a.get("rule_results_json"), [])} for a in applications],
        "appeals": appeals,
        "mockAttempts": [{**m, "weakTopics": sp(m.get("weak_topics_json"), []), "reasonCodes": sp(m.get("reason_codes_json"), [])} for m in mock_attempts],
        "mockDrivesCount": len(mock_drives),
        "mockDrives": [{"id": d["id"], "title": d["title"], "target_role": d["target_role"], "roundsCount": d.get("rounds_count") or 3,
                        "roundsConfig": sp(d.get("rounds_config_json"), ["Aptitude", "Machine Test", "Interview"]), "scheduledDate": d.get("scheduled_date") or "2026-12-20",
                        "isRegistered": d["id"] in reg_set} for d in mock_drives],
        "roleCatalog": ROLES}

def reference_me(db, user_id):
    user = db.query_one("SELECT id, name, email, role, college_id, university_id, department, status, mfa_enabled, phone, created_at FROM users WHERE id = $1", [user_id])
    college = db.query_one("SELECT id, name, code, city, tier FROM colleges WHERE id = $1", [user["college_id"]]) if user.get("college_id") else None
    notifications = db.query_all("SELECT * FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 20", [user_id])
    return {"user": {**user, "collegeId": user.get("college_id"), "universityId": user.get("university_id"), "mfaEnabled": bool(user.get("mfa_enabled")), "college": college}, "notifications": notifications}

def counted(e, fn, *a):
    st = e.perf.RequestStats(); tok = e.perf._current.set(st)
    try: out = fn(*a)
    finally: e.perf._current.reset(tok)
    return out, st.queries

@pytest.mark.parametrize("uid", [1, 2, 3, 4])
def test_dashboard_identical_to_original_in_one_round_trip(env, uid):
    seed(env.db)
    ref, ref_q = counted(env, reference_dashboard, env.db, uid)
    fast, fast_q = counted(env, env.fast.student_dashboard_data, uid, ROLES)
    legacy = env.fast.build_dashboard(env.fast._legacy_dashboard_parts(uid), ROLES)
    assert norm(jsonable_encoder(fast)) == norm(jsonable_encoder(ref)), "fast path differs from the original response"
    assert norm(jsonable_encoder(legacy)) == norm(jsonable_encoder(ref)), "SQLite-style path differs from the original response"
    assert fast_q == 1 and ref_q >= 12, (ref_q, fast_q)
    print(f"\nuser {uid}: original {ref_q} queries -> fast path {fast_q} query")

def test_dashboard_is_tenant_scoped_and_hides_question_banks(env):
    seed(env.db)
    d = env.fast.student_dashboard_data(1, ROLES)
    assert {m["title"] for m in d["mockDrives"]} == {"M1", "M2"}                          # not the other college's drive
    assert all(e["title"] in ("E1", "E2") for e in d["evidence"]) and all(t["title"] != "not mine" for t in d["tasks"])
    assert "aptitude_questions_json" not in json.dumps(d) and '"ans"' not in json.dumps(d)
    assert "password_hash" not in json.dumps(d) and "HASH" not in json.dumps(d)

def test_dashboard_missing_profile_is_404(env):
    seed(env.db); env.db.query("INSERT INTO users (id, college_id, role, name, email, password_hash) VALUES (99, 1, 'student', 'X', 'x@x.io', 'h')")
    with pytest.raises(HTTPException) as e: env.fast.student_dashboard_data(99, ROLES)
    assert e.value.status_code == 404 and e.value.detail == "Student profile not found."

@pytest.mark.parametrize("uid", [1, 2, 3])
def test_me_identical_to_original_in_one_round_trip(env, uid):
    seed(env.db)
    ref, ref_q = counted(env, reference_me, env.db, uid); fast, fast_q = counted(env, env.fast.me_data, uid)
    assert norm(jsonable_encoder(fast)) == norm(jsonable_encoder(ref)) and fast_q == 1 and ref_q == 3
    assert len(fast["notifications"]) == (20 if uid == 1 else min(20, len(ref["notifications"])))
    assert "password_hash" not in json.dumps(fast)


# ----------------------------------------------------------------------------------------- Patch 4 on REAL Postgres
def log(e, college, action="X", **kw): return e.audit.log_audit(action, college_id=college, actor_id=1, actor_name="A", actor_role="tnp_officer", **kw)

def test_audit_triggers_chain_and_tamper_detection_on_real_postgres(env):
    for i in range(12): log(env, 1, f"A{i}", details={"i": i})
    with pytest.raises(Exception, match="append-only"): env.db.query("UPDATE audit_logs SET action = 'HACK'")
    with pytest.raises(Exception, match="append-only"): env.db.query("DELETE FROM audit_logs")
    r = env.audit.verify_chain(1); assert r["ok"] and r["entriesChecked"] == 12
    env.db.query("DROP TRIGGER audit_logs_no_change ON audit_logs")                    # attacker with DB-owner rights
    env.db.query("UPDATE audit_logs SET details_json = '{\"i\":999}' WHERE seq = 5")
    r = env.audit.verify_chain(1); assert (r["ok"], r["firstBadSeq"], r["reason"]) == (False, 5, "hash_mismatch")
    with pytest.raises(env.audit.AuditError, match="append-only"):
        env.audit.ensure_audit_schema(force=True)

def test_audit_concurrent_writers_on_real_postgres(env):
    errs = []
    def w(k):
        try:
            for i in range(10): log(env, 1, f"T{k}-{i}")
        except Exception as ex: errs.append(ex)
    ts = [threading.Thread(target=w, args=(k,)) for k in range(6)]; [t.start() for t in ts]; [t.join() for t in ts]
    assert not errs
    assert [r["seq"] for r in env.db.query_all("SELECT seq FROM audit_logs WHERE chain_key = 1 ORDER BY seq")] == list(range(1, 61))
    assert env.audit.verify_chain(1)["ok"]; assert_clean(env)

def test_audit_write_costs_one_round_trip_after_warmup(env):
    log(env, 1, "WARM")
    _, q = counted(env, log, env, 1, "NEXT")
    assert q == 1                                                                         # was 2 (SELECT head + INSERT)
    assert env.audit.verify_chain(1)["ok"]