"""ED-25: rate limits, key separation, rollout readiness and account-lifecycle safety."""
import pytest

from app.services import keysep, ratelimit
from test_admin_ops import app_env, headers, MAIN, UNIV, VPP_ADMIN, SPIT_ADMIN, VPP_TNP, STUDENT, RECRUITER  # noqa: F401


# ---------- rate limit (pure) ----------

def test_window_counts_and_resets():
    ratelimit.reset_for_tests()
    res = [ratelimit.hit("api", "u1", 3, now=1200.0)[0] for _ in range(5)]
    assert res == [True, True, True, False, False]
    assert ratelimit.hit("api", "u2", 3, now=1200.0)[0] is True                       # another caller is unaffected
    ok, used, reset = ratelimit.hit("api", "u1", 3, now=1260.5)                          # next minute
    assert ok and used == 1 and 0 < reset <= 60


def test_buckets_and_address_trust(monkeypatch):
    assert ratelimit.bucket_for("/api/ai/chat", "user") == "ai"
    assert ratelimit.bucket_for("/api/auth/register", "user") == "public"
    assert ratelimit.bucket_for("/api/tnp/workspace", "ip") == "public"
    assert ratelimit.bucket_for("/api/tnp/workspace", "user") == "api"
    h = {"x-forwarded-for": "9.9.9.9, 1.1.1.1"}
    monkeypatch.delenv("TRUST_PROXY", raising=False)
    assert ratelimit.client_address(h, "5.5.5.5") == "5.5.5.5"                           # a spoofable header is ignored by default
    monkeypatch.setenv("TRUST_PROXY", "true")
    assert ratelimit.client_address(h, "5.5.5.5") == "9.9.9.9"


def test_enabled_defaults(monkeypatch):
    monkeypatch.delenv("RATE_LIMIT_ENABLED", raising=False)
    monkeypatch.setenv("APP_ENV", "development"); assert not ratelimit.enabled()
    monkeypatch.setenv("APP_ENV", "production"); assert ratelimit.enabled()
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false"); assert not ratelimit.enabled()


# ---------- key separation ----------

def test_key_report_flags_reuse_and_never_prints_a_key(monkeypatch):
    for k in ("JWT_SECRET", "MFA_ENCRYPTION_KEY", "INTEGRATION_ENCRYPTION_KEY", "CREDENTIAL_SIGNING_KEY", "INBOUND_MAIL_SECRET"):
        monkeypatch.delenv(k, raising=False)
    shared = "k" * 44
    monkeypatch.setenv("JWT_SECRET", shared); monkeypatch.setenv("CREDENTIAL_SIGNING_KEY", shared); monkeypatch.setenv("MFA_ENCRYPTION_KEY", "m" * 44)
    r = keysep.report()
    assert not r["separated"] and any("same value" in f["title"] for f in r["findings"])
    assert any("MFA key" in f["title"] for f in r["findings"])
    assert shared not in str(r) and ("m" * 44) not in str(r)
    monkeypatch.setenv("CREDENTIAL_SIGNING_KEY", "c" * 44); monkeypatch.setenv("INTEGRATION_ENCRYPTION_KEY", "i" * 44)
    assert keysep.report()["separated"]


def test_integrations_still_read_values_saved_under_the_old_key(monkeypatch):
    from cryptography.fernet import Fernet
    old, new = Fernet.generate_key().decode(), Fernet.generate_key().decode()
    monkeypatch.setenv("MFA_ENCRYPTION_KEY", old); monkeypatch.delenv("INTEGRATION_ENCRYPTION_KEY", raising=False)
    from app.services import integrations
    token = integrations._cipher().encrypt(b"secret-value")
    monkeypatch.setenv("INTEGRATION_ENCRYPTION_KEY", new)
    c = integrations._cipher()
    assert c.decrypt(token) == b"secret-value"                                           # old value still readable
    assert Fernet(new.encode()).decrypt(c.encrypt(b"x")) == b"x"                         # new values use the dedicated key


# ---------- routes ----------

def test_middleware_returns_429_with_retry_after_and_does_not_hit_other_users(app_env, monkeypatch):
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "true"); monkeypatch.setenv("RATE_LIMIT_USER_PER_MIN", "3")
    ratelimit.reset_for_tests()
    import app.services.ratelimit as rl
    rl.reset_for_tests()
    c, h = app_env, headers(VPP_TNP)
    codes = [c.get("/api/tnp/higher-studies", headers=h).status_code for _ in range(5)]
    assert codes[:3] == [200, 200, 200] and codes[3:] == [429, 429]
    r = c.get("/api/tnp/higher-studies", headers=h)
    assert r.headers["retry-after"].isdigit() and "error" in r.json()
    assert c.get("/api/tnp/higher-studies", headers=headers(VPP_ADMIN)).status_code == 200


def test_key_and_rollout_endpoints_are_scoped(app_env):
    c = app_env
    assert c.get("/api/main-admin/security/keys", headers=headers(VPP_ADMIN)).status_code == 403
    k = c.get("/api/main-admin/security/keys", headers=headers(MAIN)).json()
    assert "findings" in k and "rateLimits" in k
    assert c.get("/api/main-admin/rollout", headers=headers(UNIV)).status_code == 403
    full = c.get("/api/main-admin/rollout", headers=headers(MAIN)).json()
    mine = c.get("/api/university/rollout", headers=headers(UNIV)).json()
    assert "keys" not in mine and 0 < len(mine["colleges"]) <= len(full["colleges"])
    assert c.get("/api/university/rollout", headers=headers(VPP_ADMIN)).status_code == 403
    one = full["colleges"][0]
    assert one["stage"] in ("not_started", "configuring", "pilot_ready", "rollout_ready") and one["checks"]


def _uid(email):
    from app.db import query_one
    return query_one("SELECT id FROM users WHERE email = $1", [email])["id"]


def test_account_updates_cannot_escalate_or_strand_a_college(app_env):
    from app.db import query_one
    c = app_env
    adm, tnp = headers(VPP_ADMIN), headers(VPP_TNP)
    aid, tid, sid = _uid(VPP_ADMIN), _uid(VPP_TNP), _uid(STUDENT)
    put = lambda h, uid, body: c.put(f"/api/admin/users/{uid}", headers=h, json=body)
    assert put(adm, aid, {"status": "inactive"}).status_code == 400                  # not your own account
    assert put(adm, aid, {"role": "tnp_officer"}).status_code == 400
    assert put(tnp, aid, {"department": "X"}).status_code == 403                     # an officer cannot touch a College Admin
    assert put(adm, sid, {"role": "college_admin"}).status_code == 403               # students are never promoted
    assert put(adm, tid, {"role": "mentor"}).status_code == 403
    assert put(tnp, tid, {"role": "college_admin"}).status_code == 403
    assert put(adm, tid, {"role": "dept_coordinator", "name": "A"}).status_code == 400
    assert put(headers(SPIT_ADMIN), tid, {"status": "inactive"}).status_code == 403  # another college
    # last college admin: demoting it is refused even by the main admin
    n = query_one("SELECT COUNT(*) AS n FROM users WHERE college_id = (SELECT college_id FROM users WHERE id = $1) AND role = 'college_admin' AND status = 'active'", [aid])["n"]
    if n == 1:
        assert put(headers(MAIN), aid, {"status": "inactive"}).status_code == 409
        assert put(headers(MAIN), aid, {"role": "tnp_officer"}).status_code == 409
    assert put(adm, tid, {"department": "Placement cell"}).status_code == 200


def test_deactivating_a_mentor_ends_allocations_and_reactivating_restores_the_mentor(app_env):
    from app.db import query, query_one
    c = app_env
    m = query_one("SELECT u.id AS uid, m.id AS mid, u.college_id AS cid FROM mentors m JOIN users u ON u.id = m.user_id WHERE u.status = 'active' LIMIT 1")
    if not m:
        pytest.skip("fixture has no mentor")
    sp = query_one("SELECT id FROM student_profiles WHERE college_id = $1 LIMIT 1", [m["cid"]])["id"]
    query("DELETE FROM mentor_allocations WHERE student_id = $1", [sp])
    query("INSERT INTO mentor_allocations (college_id, mentor_id, student_id, status) VALUES ($1,$2,$3,'active')", [m["cid"], m["mid"], sp])
    admin = query_one("SELECT email FROM users WHERE college_id = $1 AND role = 'college_admin' AND status = 'active' LIMIT 1", [m["cid"]])["email"]
    assert c.put(f"/api/admin/users/{m['uid']}", headers=headers(admin), json={"status": "inactive"}).status_code == 200
    assert query_one("SELECT status FROM mentors WHERE id = $1", [m["mid"]])["status"] == "inactive"
    assert query_one("SELECT status FROM mentor_allocations WHERE mentor_id = $1 AND student_id = $2", [m["mid"], sp])["status"] == "reassigned"
    assert c.put(f"/api/admin/users/{m['uid']}", headers=headers(admin), json={"status": "active"}).status_code == 200
    assert query_one("SELECT status FROM mentors WHERE id = $1", [m["mid"]])["status"] == "active"
