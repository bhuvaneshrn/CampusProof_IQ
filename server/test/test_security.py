import asyncio, io, sys, types, importlib.util, json, time
import pytest
from fastapi import HTTPException, UploadFile
from conftest import ROOT, FAKE, add_user, load_auth


def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    m = importlib.util.module_from_spec(spec); sys.modules[name] = m; spec.loader.exec_module(m); return m


@pytest.fixture
def sec(auth):
    return load("app.security", "app/security.py")


# ------------------------------------------------------------------ MFA
def test_totp_matches_rfc6238_vector(sec):
    assert sec.totp_at("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59) == "287082"

def test_old_bug_any_six_chars_now_rejected(sec, monkeypatch):
    monkeypatch.delenv("DEMO_MODE", raising=False)
    secret = sec.new_totp_secret(); u = {"mfa_secret": secret}
    for bad in ["abcdef", "000000", "zzzzzz", "123456", "", "12345"]:
        assert sec.check_mfa(u, bad) == "bad"
    now = 1_700_000_000
    assert sec.check_mfa(u, sec.totp_at(secret, now), now=now) == "ok"
    assert sec.check_mfa(u, sec.totp_at(secret, now + 30), now=now) == "ok"      # +-1 step drift
    assert sec.check_mfa(u, sec.totp_at(secret, now + 300), now=now) == "bad"    # stale code

def test_not_enrolled_is_not_a_free_pass(sec, monkeypatch):
    monkeypatch.delenv("DEMO_MODE", raising=False)
    assert sec.check_mfa({"mfa_secret": None}, "123456") == "not_enrolled"

def test_demo_mode_needs_explicit_code_and_never_in_production(sec, monkeypatch):
    monkeypatch.setenv("DEMO_MODE", "true"); monkeypatch.delenv("DEMO_MFA_CODE", raising=False)
    assert sec.check_mfa({}, "123456") == "bad"                                   # no code configured => closed
    monkeypatch.setenv("DEMO_MFA_CODE", "424242")
    assert sec.check_mfa({}, "424242") == "ok" and sec.check_mfa({}, "abcdef") == "bad"
    monkeypatch.setenv("APP_ENV", "production")
    assert sec.demo_mode() is False and sec.check_mfa({}, "424242") == "not_enrolled"


# ------------------------------------------------------------------ throttle
def test_login_throttle_blocks_then_expires_and_resets(sec):
    t = [1000.0]; th = sec.LoginThrottle(3, 60, clock=lambda: t[0])
    for _ in range(3): th.check("k"); th.fail("k")
    with pytest.raises(HTTPException) as e: th.check("k")
    assert e.value.status_code == 429
    th.check("other")                                   # other key unaffected
    t[0] += 61; th.check("k")                           # window expired
    th.fail("k"); th.reset("k"); th.check("k")


# ------------------------------------------------------------------ uploads
def up(name, data): return UploadFile(file=io.BytesIO(data), filename=name)
def run(c): return asyncio.run(c)

def test_upload_rules(sec, tmp_path):
    raw, ext = run(sec.read_validated_upload(up("cv.pdf", b"%PDF-1.4 hello"))); assert ext == ".pdf"
    for name, data, code in [("x.html", b"<script>1</script>", 415), ("x.svg", b"<svg/>", 415), ("fake.pdf", b"<html>", 415),
                             ("a.txt", b"ab\x00cd", 415), ("e.pdf", b"", 400), ("big.pdf", b"%PDF-" + b"0" * (sec.MAX_UPLOAD_BYTES + 5), 413)]:
        with pytest.raises(HTTPException) as e: run(sec.read_validated_upload(up(name, data)))
        assert e.value.status_code == code, name

def test_pdf_safe_neutralises_reportlab_markup(sec):
    out = sec.pdf_safe('<img src="file:///etc/passwd"/> C++ & <b>x</b>')
    assert "<" not in out and "&lt;img" in out and "&amp;" in out


# ------------------------------------------------------------------ authenticated files
@pytest.fixture
def files(auth, tmp_path, monkeypatch):
    app_pkg = sys.modules["app"]; routes = types.ModuleType("app.routes"); routes.__path__ = [str(ROOT / "app" / "routes")]
    sys.modules["app.routes"] = routes
    sys.modules["app.db"].query_all = lambda *a, **k: []
    dbm = sys.modules["app.db"]; dbm.query = lambda *a, **k: []; dbm.is_postgres = lambda: False; dbm.query_one = lambda *a, **k: None   # file_store: nothing in the database, legacy folder only
    svc = types.ModuleType("app.services"); svc.__path__ = [str(ROOT / "app" / "services")]; sys.modules["app.services"] = svc
    load("app.services.access", "app/services/access.py")
    audit_stub = types.ModuleType("app.services.audit"); audit_stub.log_access = lambda *a, **k: None; sys.modules["app.services.audit"] = audit_stub
    fr = load("app.routes.files_routes", "app/routes/files_routes.py")
    (tmp_path / "abc123.pdf").write_bytes(b"%PDF-1.4 data"); (tmp_path / "nda.pdf").write_bytes(b"%PDF-1.4 secret")
    monkeypatch.setattr(sys.modules["app.services.file_store"], "LEGACY_DIRS", {"files": tmp_path, "branding": tmp_path / "branding"})
    ev = {"/api/files/abc123.pdf": {"student_id": 1, "college_id": 1, "status": "Verified", "nda_declared": False},
          "/uploads/nda.pdf": {"student_id": 1, "college_id": 1, "status": "Verified", "nda_declared": True}}
    profiles = {1: {"user_id": 100, "college_id": 1, "consent_json": json.dumps({"recruiterVisible": True})}}
    def q(sql, params=None):
        s = " ".join(sql.split())
        if "FROM evidence_items WHERE file_url" in s: return ev.get(params[0])
        if "FROM student_profiles WHERE id" in s: return profiles.get(params[0])
        if "FROM student_profiles WHERE resume_file_url" in s: return None
        if "FROM colleges" in s: return FAKE["colleges"].get(params[0])
        return None
    monkeypatch.setattr(fr, "query_one", q)
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    app = FastAPI(); app.include_router(fr.router, prefix="/api")
    add_user(100, "student", 1); add_user(101, "student", 1); add_user(200, "tnp_officer", 1); add_user(201, "tnp_officer", 2)
    add_user(300, "recruiter", 1); add_user(301, "recruiter", 2); add_user(400, "university_admin", None, 1); add_user(401, "university_admin", None, 2)
    return fr, TestClient(app), profiles

def H(auth, uid): return {"Authorization": "Bearer " + auth.sign_token(FAKE["users"][uid])}

def test_files_unauthenticated_and_cross_tenant_blocked(auth, files):
    fr, c, _ = files
    assert c.get("/api/files/abc123.pdf").status_code == 401
    assert c.get("/api/files/abc123.pdf", headers=H(auth, 100)).status_code == 200      # owner
    assert c.get("/api/files/abc123.pdf", headers=H(auth, 101)).status_code == 404      # other student
    assert c.get("/api/files/abc123.pdf", headers=H(auth, 200)).status_code == 200      # same-college T&P
    assert c.get("/api/files/abc123.pdf", headers=H(auth, 201)).status_code == 404      # other college T&P
    assert c.get("/api/files/abc123.pdf", headers=H(auth, 400)).status_code == 200      # univ admin own university
    assert c.get("/api/files/abc123.pdf", headers=H(auth, 401)).status_code == 404

def test_files_response_headers_prevent_script_execution(auth, files):
    _, c, _ = files
    r = c.get("/api/files/abc123.pdf", headers=H(auth, 100))
    assert r.headers["x-content-type-options"] == "nosniff" and "attachment" in r.headers["content-disposition"]
    assert "sandbox" in r.headers["content-security-policy"]

def test_recruiter_needs_verified_non_nda_consented(auth, files):
    fr, c, profiles = files
    assert c.get("/api/files/abc123.pdf", headers=H(auth, 300)).status_code == 200
    assert c.get("/api/files/abc123.pdf", headers=H(auth, 301)).status_code == 404      # other college
    assert c.get("/api/files/nda.pdf", headers=H(auth, 300)).status_code == 404         # NDA-protected (legacy URL form)
    profiles[1]["consent_json"] = json.dumps({"recruiterVisible": False})
    assert c.get("/api/files/abc123.pdf", headers=H(auth, 300)).status_code == 404      # consent withdrawn
    profiles[1]["consent_json"] = "{}"
    assert c.get("/api/files/abc123.pdf", headers=H(auth, 300)).status_code == 404      # missing consent != consent

def test_signed_link_flow_and_token_confusion(auth, files):
    _, c, _ = files
    url = c.get("/api/files/abc123.pdf/link", headers=H(auth, 100)).json()["url"]
    assert c.get(url).status_code == 200                                               # no header needed
    assert c.get("/api/files/nda.pdf/link", headers=H(auth, 101)).status_code == 404   # cannot mint link w/o access
    other = url.replace("abc123.pdf", "nda.pdf")
    assert c.get(other).status_code == 401                                              # link bound to its file
    access = auth.sign_token(FAKE["users"][100])
    assert c.get(f"/api/files/abc123.pdf?t={access}").status_code == 401                # access token is not a file link

def test_path_traversal_rejected(auth, files):
    _, c, _ = files
    for n in ["..%2Fsecret", "a..b.pdf", ".hidden"]:
        assert c.get(f"/api/files/{n}", headers=H(auth, 100)).status_code in (404, 422)


# ------------------------------------------------------------------ github
GH_EVENTS = []


@pytest.fixture
def gh(auth):
    # github.py records an integration event per analysis; capture them instead of writing to a database.
    import os
    GH_EVENTS.clear()
    services = types.ModuleType("app.services"); services.__path__ = [str(ROOT / "app" / "services")]
    sys.modules["app.services"] = services
    integ = types.ModuleType("app.services.integrations")
    integ.get_secret = lambda name: (os.getenv(name) or "").strip()
    integ.record_event = lambda *a, **k: GH_EVENTS.append(a)
    integ.Timer = type("Timer", (), {"ms": 1.0})
    sys.modules["app.services.integrations"] = integ
    return load("app.services.github", "app/services/github.py")

def fake_fetch(gh, monkeypatch, fail=None, contributors=()):
    async def f(client, url):
        if fail: raise RuntimeError(fail)
        if url.endswith("/languages"): return {"Python": 8000, "SQL": 2000}
        if "/contributors" in url: return [{"login": l, "contributions": n} for l, n in contributors]
        if "/commits" in url: return [{"author": {"login": l}, "commit": {"author": {"name": l}}} for l, n in contributors for _ in range(n)]
        return {"full_name": "o/r", "html_url": "https://github.com/o/r", "default_branch": "main", "owner": {"login": "o"}, "topics": ["api"], "stargazers_count": 5}
    monkeypatch.setattr(gh, "_gh_fetch", f)

def test_api_failure_never_fabricates_evidence(gh, monkeypatch):
    fake_fetch(gh, monkeypatch, fail="GitHub API 403: rate limit")
    r = asyncio.run(gh.analyze_github_repository("o/r", "student1"))
    assert r["analysisFailed"] and not r["live"] and r["mappedSkills"] == [] and r["suggestedSkills"] == []
    assert r["nameWiseCommits"] == [] and r["studentContributionPercent"] is None and r["stars"] is None
    assert "Teammate" not in json.dumps(r) and "rate limit" in r["unverifiedReason"]

def test_non_contributor_gets_no_credit_and_no_auto_skills(gh, monkeypatch):
    fake_fetch(gh, monkeypatch, contributors=[("alice", 30), ("bob", 10)])
    r = asyncio.run(gh.analyze_github_repository("o/r", "mallory"))
    assert r["live"] and not r["contributionVerified"] and r["studentContributionPercent"] is None
    assert r["mappedSkills"] == [] and "Python" in r["suggestedSkills"]

def test_blank_username_not_defaulted_to_repo_owner(gh, monkeypatch):
    fake_fetch(gh, monkeypatch, contributors=[("o", 50)])
    r = asyncio.run(gh.analyze_github_repository("o/r", ""))
    assert not r["contributionVerified"] and r["mappedSkills"] == []

def test_real_contributor_verified_with_share_but_identity_still_self_declared(gh, monkeypatch):
    fake_fetch(gh, monkeypatch, contributors=[("alice", 30), ("Bob", 10)])
    r = asyncio.run(gh.analyze_github_repository("o/r", "bob"))
    assert r["contributionVerified"] and r["studentContributionPercent"] == 25
    assert "Python" in r["mappedSkills"] and r["identityProof"] == "self-declared" and r["verified"] is False

def test_repo_url_parsing_is_strict(gh):
    p = gh.parse_github_repo_url
    assert p("https://github.com/a/b.git") == {"owner": "a", "repo": "b"} and p("a/b") == {"owner": "a", "repo": "b"}
    assert p("https://github.com/a/b/tree/main") == {"owner": "a", "repo": "b"}
    for bad in ["https://github.com/foo?x/bar", "https://evil.com/github.com/a/b", "a/..", "../x", "a/b/c", "", None]:
        assert p(bad) is None, bad