"""ED-24: a second university with its own colleges, an automated cross-tenant leak crawl over every GET route and every role,
a route/role matrix built from the running app, and a login check for every seeded role."""
import os
import re

import bcrypt
import pytest

from test_admin_ops import app_env, headers, MAIN, UNIV, VPP_ADMIN, SPIT_ADMIN, VPP_TNP, STUDENT, RECRUITER  # noqa: F401

MENTOR, COORD = "mentor@example.test", "coordinator@example.test"
B_MARK, A_MARK = "ZZLEAKB", "AALEAKA"


def _user(role, college, univ, name, email, dept=None):
    from app.db import query_one
    pw = bcrypt.hashpw(b"pw-for-tests-only", bcrypt.gensalt(rounds=4)).decode()
    return query_one("INSERT INTO users (college_id, university_id, department, role, name, email, password_hash, status, mfa_enabled) "
                     "VALUES ($1,$2,$3,$4,$5,$6,$7,'active',FALSE) RETURNING id", [college, univ, dept, role, name, email, pw])["id"]


@pytest.fixture
def world(app_env, monkeypatch):
    """Seeded University A (two colleges) plus University B with one college, people and records that carry a marker."""
    monkeypatch.setenv("CREDENTIAL_SIGNING_KEY", "k" * 48)
    from app.db import query, query_one
    ub = query_one("INSERT INTO universities (name, code, location, policies_json) VALUES ($1,'NSU','Elsewhere','{}') RETURNING id", [f"{B_MARK} University"])["id"]
    cb = query_one("INSERT INTO colleges (university_id, name, code, city, tier, branding_json, policies_json, status) VALUES ($1,$2,'NSC','Elsewhere','Tier-1','{}','{}','active') RETURNING id",
                   [ub, f"{B_MARK} College"])["id"]
    ids = {"universityB": ub, "collegeB": cb}
    emails = {"admin": f"{B_MARK.lower()}-admin@b.test", "tnp": f"{B_MARK.lower()}-tnp@b.test", "student": f"{B_MARK.lower()}-student@b.test",
              "mentor": f"{B_MARK.lower()}-mentor@b.test", "coord": f"{B_MARK.lower()}-coord@b.test", "univ": f"{B_MARK.lower()}-univ@b.test"}
    _user("college_admin", cb, ub, f"{B_MARK} Admin", emails["admin"])
    _user("tnp_officer", cb, ub, f"{B_MARK} Officer", emails["tnp"])
    _user("mentor", cb, ub, f"{B_MARK} Mentor", emails["mentor"], "CSE")
    _user("dept_coordinator", cb, ub, f"{B_MARK} Coordinator", emails["coord"], "CSE")
    _user("university_admin", None, ub, f"{B_MARK} UnivAdmin", emails["univ"])
    suid = _user("student", cb, ub, f"{B_MARK} Student", emails["student"], "CSE")
    sid = query_one("INSERT INTO student_profiles (user_id, college_id, roll_no, branch, cgpa, consent_json, gender, category) VALUES ($1,$2,$3,'CSE',9.1,$4,'F','Gen') RETURNING id",
                    [suid, cb, f"{B_MARK}001", '{"recruiterVisible":true,"githubReadOnly":true,"aiProfiling":true,"dpdpAccepted":true}'])["id"]
    ids["studentB"] = sid
    ids["driveB"] = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status) VALUES ($1,$2,'SDE','2099-01-01','approved') RETURNING id", [cb, f"{B_MARK}CO"])["id"]
    ids["evidenceB"] = query_one("INSERT INTO evidence_items (student_id, college_id, type, title, status) VALUES ($1,$2,'project',$3,'Verified') RETURNING id", [sid, cb, f"{B_MARK} evidence"])["id"]
    ids["skillB"] = query_one("INSERT INTO skills (student_id, college_id, name, state, confidence) VALUES ($1,$2,$3,'Verified',90) RETURNING id", [sid, cb, f"{B_MARK}Skill"])["id"]
    ids["appealB"] = query_one("INSERT INTO appeals (student_id, college_id, reason, status, decision_ref) VALUES ($1,$2,$3,'open','X') RETURNING id", [sid, cb, f"{B_MARK} appeal"])["id"]
    ids["taskB"] = query_one("INSERT INTO learning_tasks (student_id, college_id, title, skill_name, status) VALUES ($1,$2,$3,'Python','pending') RETURNING id", [sid, cb, f"{B_MARK} task"])["id"]
    # a marker in University A too, so B's people can be checked the other way round
    a_college = query_one("SELECT college_id AS c FROM users WHERE email = $1", [VPP_ADMIN])["c"]
    query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status) VALUES ($1,$2,'SDE','2099-01-01','approved') RETURNING id", [a_college, f"{A_MARK}CO"])
    query("UPDATE student_profiles SET resume_text = $1 WHERE college_id = $2", [f"{A_MARK} resume", a_college])
    ids["collegeA"] = a_college
    return ids, emails


SKIP = ("/api/auth/colleges", "/api/ai/", "/metrics", "/api/files", "/api/health", "/api/ready", "/docs", "/openapi", "/api/telemetry", "/api/main-admin/integrations", "/api/browser-checks")
PARAM = {"student_id": "studentB", "college_id": "collegeB", "drive_id": "driveB", "evidence_id": "evidenceB", "ev_id": "evidenceB",
         "skill_id": "skillB", "appeal_id": "appealB", "task_id": "taskB"}


def get_routes(app):
    from app.services.authz import _flatten
    for prefix, r in _flatten(app.routes):
        if "GET" in r.methods:
            full = prefix + r.path
            if not any(full.startswith(s) for s in SKIP):
                yield full


def crawl(client, who, ids, markers):
    """GET every route as `who`, with path parameters pointing at the other tenant's records. Returns (leaks, server_errors)."""
    from app.main import app
    leaks, errors = [], []
    for path in get_routes(app):
        url = re.sub(r"\{(\w+?)(?::\w+)?\}", lambda m: str(ids.get(PARAM.get(m.group(1), ""), 1)) if m.group(1) in PARAM else "1", path)
        r = client.get(url, headers=who)
        if r.status_code >= 500:
            errors.append((url, r.status_code))
        elif r.status_code == 200 and any(m in r.text for m in markers):
            leaks.append(url)
    return leaks, errors


def test_no_role_in_university_a_can_read_anything_from_university_b(world, app_env):
    ids, _ = world
    as_a = {"college admin": VPP_ADMIN, "placement officer": VPP_TNP, "student": STUDENT, "mentor": MENTOR, "coordinator": COORD, "recruiter": RECRUITER,
            "other college admin": SPIT_ADMIN}
    bad = {}
    for label, email in as_a.items():
        leaks, errors = crawl(app_env, headers(email), ids, [B_MARK])
        if leaks:
            bad[label] = leaks
        assert not errors, (label, errors)
    assert not bad, bad


def test_university_a_admin_cannot_see_university_b_and_main_admin_can(world, app_env):
    ids, _ = world
    leaks, errors = crawl(app_env, headers(UNIV), ids, [B_MARK])
    assert not leaks and not errors, (leaks, errors)
    r = app_env.get(f"/api/college-admin/workspace?collegeId={ids['collegeB']}", headers=headers(UNIV))
    assert r.status_code in (403, 404)
    assert B_MARK in app_env.get(f"/api/college-admin/workspace?collegeId={ids['collegeB']}", headers=headers(MAIN)).text   # platform operator can, by design


def test_people_in_university_b_see_none_of_university_a(world, app_env):
    from app.auth import sign_token
    from app.db import query_one
    ids, emails = world
    for who in ("admin", "tnp", "student", "mentor", "coord", "univ"):
        u = query_one("SELECT * FROM users WHERE email = $1", [emails[who]])
        leaks, errors = crawl(app_env, {"Authorization": "Bearer " + sign_token(u, mfa_verified=True)}, {"studentB": 1, "collegeB": ids["collegeA"], "driveB": 1}, [A_MARK, "Demo Placement Officer A"])
        assert not leaks and not errors, (who, leaks, errors)


def test_writes_across_tenants_are_refused(world, app_env):
    ids, _ = world
    h = headers(VPP_TNP)
    assert app_env.post(f"/api/tnp/appeals/{ids['appealB']}/decide", headers=h, json={"status": "accepted", "officerReason": "trying"}).status_code in (403, 404)
    assert app_env.post(f"/api/tnp/drives/{ids['driveB']}/approve", headers=h).status_code in (403, 404)
    assert app_env.put(f"/api/colleges/{ids['collegeB']}/branding", headers=headers(VPP_ADMIN), json={"name": "Hijacked College"}).status_code in (403, 404)
    assert app_env.get(f"/api/audit/verify?collegeId={ids['collegeB']}", headers=headers(VPP_ADMIN)).status_code == 403
    assert app_env.get(f"/api/audit/student/{ids['studentB']}/timeline", headers=headers(VPP_TNP)).status_code == 404
    from app.db import query_one
    assert query_one("SELECT status FROM appeals WHERE id = $1", [ids["appealB"]])["status"] == "open"


# ---------------- matrix ----------------

PUBLIC_OK = {"/", "/api/auth/colleges", "/api/auth/login", "/api/auth/register", "/api/colleges/{college_id}/branding/logo", "/api/files/{name}",
             "/api/files/{name}/link", "/api/health", "/api/inbound/company-mail", "/api/inbound/mail-events", "/api/inbound/unsubscribe/{token}",
             "/api/public/credentials/status/{college_id}", "/api/public/credentials/verify", "/api/public/credentials/{credential_id}", "/api/ready",
             "/metrics", "/api/telemetry/errors", "/api/telemetry/visit"}
LOGIN_ONLY_OK = {"/api/ai/chat", "/api/ai/chat/history", "/api/ai/consultant/voice", "/api/ai/github/analyze", "/api/ai/github/jobs/{job_id}", "/api/ai/resume/ats-score",
                 "/api/auth/change-password", "/api/auth/me", "/api/auth/notifications/{notif_id}/read", "/api/colleges/{college_id}/branding",
                 "/api/support/tickets", "/api/support/tickets/{ticket_id}", "/api/support/tickets/{ticket_id}/messages"}


def test_every_route_is_public_login_only_or_role_limited_and_the_first_two_lists_are_closed(app_env):
    from app.main import app
    from app.services import authz
    m = authz.matrix(app)
    assert {r["path"] for r in m["public"]} == PUBLIC_OK, "a public endpoint was added or removed: decide it on purpose and update this list"
    assert {r["path"] for r in m["authenticatedOnly"]} == LOGIN_ONLY_OK, "a login-only endpoint was added: say which roles may use it"
    role_routes = [r for r in authz.route_access(app) if r["access"] == "role"]
    assert len(role_routes) > 250 and all(set(r["roles"]) <= set(authz.ROLES) and r["roles"] for r in role_routes)


def test_matrix_keeps_each_role_to_its_own_area(app_env):
    from app.main import app
    from app.services import authz
    rows = {(r["method"], r["path"]): r["roles"] for r in authz.route_access(app) if r["access"] == "role"}
    def who(path, method="GET"):
        return set(rows[(method, path)])
    assert who("/api/main-admin/audit") == {"main_admin"}
    assert who("/api/recruiter/search") == {"recruiter"}
    assert "recruiter" not in who("/api/college-admin/workspace") and "student" not in who("/api/college-admin/workspace")
    assert "student" not in who("/api/tnp/workspace") and "recruiter" not in who("/api/tnp/workspace")
    for path in [p for (m, p) in rows if p.startswith("/api/student/") and m == "GET"]:
        assert rows[("GET", path)] and set(rows[("GET", path)]) <= {"student", "main_admin"}, path
    for (m, p), roles in rows.items():
        if p.startswith("/api/tnp/privacy") or p.startswith("/api/tnp/credentials") or p.startswith("/api/tnp/fairness") or p.startswith("/api/tnp/agent-actions"):
            assert "student" not in roles and "recruiter" not in roles and "mentor" not in roles, (m, p, roles)


def test_matrix_endpoint_is_for_platform_roles_only(app_env):
    assert app_env.get("/api/main-admin/authz-matrix", headers=headers(MAIN)).json()["routeCount"] > 250
    for email in (VPP_ADMIN, VPP_TNP, STUDENT, RECRUITER, MENTOR, COORD):
        assert app_env.get("/api/main-admin/authz-matrix", headers=headers(email)).status_code == 403


def test_every_seeded_role_can_sign_in_with_the_demo_password(app_env):
    pw = os.environ["DEMO_ACCOUNT_PASSWORD"]
    for email in (VPP_ADMIN, VPP_TNP, STUDENT, MENTOR, COORD, RECRUITER, "coordinator-it@example.test", "coordinator-b@example.test"):
        r = app_env.post("/api/auth/login", json={"email": email, "password": pw})
        assert r.status_code == 200, (email, r.text)
        assert r.json().get("token")


def test_public_college_directory_shows_only_what_sign_up_needs(world, app_env):
    ids, _ = world
    r = app_env.get("/api/auth/colleges").json()
    assert all(set(c) == {"id", "name", "code", "city"} for c in r["colleges"])         # no tier, no status
    assert any(c["id"] == ids["collegeB"] for c in r["colleges"])                          # listed by default: sign-up needs it
    from app.db import query
    query("UPDATE colleges SET status = 'suspended' WHERE id = $1", [ids["collegeB"]])
    from app.redis_store import cache_set
    cache_set("colleges:v2", None, 1)
    r2 = app_env.get("/api/auth/colleges").json()
    assert all(c["id"] != ids["collegeB"] for c in r2["colleges"]) and all(d["college_id"] != ids["collegeB"] for d in r2["departments"])


def test_hidden_directory_means_sign_up_needs_the_college_code_not_a_guessable_id(world, app_env, monkeypatch):
    ids, _ = world
    monkeypatch.setenv("PUBLIC_COLLEGE_DIRECTORY", "false")
    r = app_env.get("/api/auth/colleges").json()
    assert r["colleges"] == [] and r["departments"] == []
    base = {"name": "Walk In", "email": "walkin@x.test", "password": "longenough1"}
    assert app_env.post("/api/auth/register", data={**base, "collegeId": str(ids["collegeB"])}).status_code == 400   # id alone no longer works
    assert app_env.post("/api/auth/register", data={**base, "collegeCode": "NOPE"}).status_code == 404
    ok = app_env.post("/api/auth/register", data={**base, "collegeCode": "nsc"})
    assert ok.status_code in (200, 201), ok.text
    from app.db import query_one
    assert query_one("SELECT college_id FROM users WHERE email = 'walkin@x.test'")["college_id"] == ids["collegeB"]


# ---------------- data integrity and the silo option ----------------

def test_tenancy_check_finds_a_row_that_points_across_colleges(world, app_env):
    ids, _ = world
    r = app_env.get("/api/main-admin/tenancy/check", headers=headers(MAIN)).json()
    assert r["ok"] and r["problems"] == [] and r["checks"] >= 20 and r["silo"]["violations"] == []
    from app.db import query, query_one
    mine = query_one("SELECT id, college_id FROM student_profiles WHERE college_id = $1 LIMIT 1", [ids["collegeA"]])
    query("UPDATE evidence_items SET college_id = $1 WHERE id = $2", [ids["collegeB"], ids["evidenceB"]])      # B's evidence now claims college B...
    query("UPDATE evidence_items SET student_id = $1 WHERE id = $2", [mine["id"], ids["evidenceB"]])           # ...but belongs to A's student
    r = app_env.get("/api/main-admin/tenancy/check", headers=headers(MAIN)).json()
    assert not r["ok"] and {"table": "evidence_items", "column": "student_id", "parent": "student_profiles", "rows": 1} in r["problems"]
    assert not any("error" in p for p in r["problems"])             # every check ran: no table or column was missing
    for email in (VPP_ADMIN, UNIV, VPP_TNP):
        assert app_env.get("/api/main-admin/tenancy/check", headers=headers(email)).status_code == 403


def test_silo_refuses_other_tenants_and_new_colleges(world, app_env, monkeypatch):
    ids, _ = world
    from app.services import tenancy
    assert tenancy.silo_violations() == []                                    # not configured: nothing is a violation
    monkeypatch.setenv("TENANCY_SILO_UNIVERSITY_CODE", "NSU")
    assert any("outside the silo university NSU" in v for v in tenancy.silo_violations())      # the seeded colleges are University A's
    monkeypatch.setenv("TENANCY_SILO_COLLEGE_CODE", "NSC")
    assert all("is not the silo college NSC" in v for v in tenancy.silo_violations() if "silo college" in v)
    r = app_env.post("/api/main-admin/colleges", headers=headers(MAIN), json={"name": "Another College", "code": "ANC", "universityId": ids["universityB"]})
    assert r.status_code == 409 and "limited to college NSC" in r.text
    monkeypatch.delenv("TENANCY_SILO_COLLEGE_CODE")
    monkeypatch.delenv("TENANCY_SILO_UNIVERSITY_CODE")
    ok = app_env.post("/api/main-admin/colleges", headers=headers(MAIN), json={"name": "Another College", "code": "ANC", "universityId": ids["universityB"]})
    assert ok.status_code == 201, ok.text
