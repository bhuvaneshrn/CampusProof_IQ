"""End-to-end tests for the Main Admin operations work, run against the real app on a seeded SQLite database.
External providers (Groq, Deepgram, GitHub) are replaced with an httpx MockTransport: no network access."""
import time
import importlib
import io
import json
import os
import secrets
import sys

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from conftest import ROOT

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
PDF = b"%PDF-1.4\n%test evidence\n"


@pytest.fixture
def app_env(monkeypatch, tmp_path):
    monkeypatch.syspath_prepend(str(ROOT))
    for key, value in {"APP_ENV": "development", "DATABASE_URL": "", "REDIS_URL": "", "CELERY_BROKER_URL": "",
                       "DEMO_MODE": "false", "SEED_DEMO_DATA": "true", "AUTH_CACHE_TTL_SECONDS": "0",
                       "DEMO_ACCOUNT_PASSWORD": secrets.token_urlsafe(24),
                       "PUBLIC_DEMO_ACCESS": "false", "MOCK_ENFORCE_START": "false",
                       "MFA_ENCRYPTION_KEY": Fernet.generate_key().decode()}.items():
        monkeypatch.setenv(key, value)
    # Blank (not deleted): load_dotenv() in app.main must not pull real keys from server/.env into the tests.
    for key in ("GROQ_RESUME_API_KEY", "GROQ_CHAT_API_KEY", "GROQ_INTERVIEW_API_KEY", "DEEPGRAM_API_KEY", "GITHUB_TOKEN",
                "GROQ_RESUME_MODEL", "GROQ_CHAT_MODEL", "GROQ_INTERVIEW_MODEL"):
        monkeypatch.setenv(key, "")
    for name in list(sys.modules):
        if name == "app" or name.startswith("app."):
            monkeypatch.delitem(sys.modules, name)
    main = importlib.import_module("app.main")
    with TestClient(main.app) as client:
        yield client


def headers(email):
    from app.auth import sign_token
    from app.db import query_one
    user = query_one("SELECT * FROM users WHERE email = $1", [email])
    return {"Authorization": "Bearer " + sign_token(user, mfa_verified=True)}


MAIN = "main-admin@example.test"
UNIV = "university-admin@example.test"
VPP_ADMIN = "college-admin-a@example.test"
SPIT_ADMIN = "college-admin-b@example.test"
VPP_TNP = "placement-officer-a@example.test"
RECRUITER = "recruiter@example.test"
STUDENT = "student01@example.test"


def other_student_email():
    from app.db import query_one
    return query_one("SELECT email FROM users WHERE role = 'student' AND email <> $1 ORDER BY id LIMIT 1", [STUDENT])["email"]


def test_registration_validation_and_atomic_retry(app_env, monkeypatch):
    from app.db import query_one
    from app.routes import auth_routes

    college = query_one("SELECT id FROM colleges ORDER BY id LIMIT 1")
    data = {"name": "First Student", "email": "signup@example.test", "password": "registration-test-password",
            "collegeId": str(college["id"])}
    assert app_env.post("/api/auth/register", data={**data, "collegeId": "invalid"}).status_code == 400
    assert app_env.post("/api/auth/register", data={**data, "cgpa": "nan"}).status_code == 400
    assert app_env.post("/api/auth/register", data={**data, "password": "é" * 37}).status_code == 400

    real_query = auth_routes.query_one

    def fail_profile(sql, params=None):
        if "INSERT INTO student_profiles" in sql:
            raise RuntimeError("profile insert failed")
        return real_query(sql, params)

    with monkeypatch.context() as failure:
        failure.setattr(auth_routes, "query_one", fail_profile)
        with pytest.raises(RuntimeError, match="profile insert failed"):
            app_env.post("/api/auth/register", data=data, files={"resume": ("resume.pdf", PDF, "application/pdf")})

    assert query_one("SELECT id FROM users WHERE email = $1", [data["email"]]) is None
    assert query_one("SELECT COUNT(*) AS n FROM stored_files")["n"] == 0        # the failed registration left no orphaned upload
    assert app_env.post("/api/auth/register", data=data).status_code == 201
    assert app_env.post("/api/auth/register", data=data).status_code == 409


def test_database_fallback_reports_unready_and_rejects_registration(app_env, monkeypatch):
    from app import main
    from app.routes import auth_routes

    monkeypatch.setattr(main, "get_db_mode", lambda: "sqlite-fallback")
    monkeypatch.setattr(auth_routes, "get_db_mode", lambda: "sqlite-fallback")
    assert app_env.get("/api/health").status_code == 200
    assert app_env.get("/api/ready").status_code == 503
    assert app_env.post("/api/auth/register", data={"name": "Test", "email": "test@example.test",
                        "password": "test-password", "collegeId": "1"}).status_code == 503


def test_recruiter_propagates_placement_and_shortlist_timing(app_env):
    from datetime import datetime, timedelta, timezone

    from app.db import query, query_one

    recruiter = query_one("SELECT id FROM users WHERE email = $1", [RECRUITER])
    application = query_one("SELECT id, college_id, drive_id, student_id FROM drive_applications ORDER BY id LIMIT 1")
    query("UPDATE drives SET recruiter_id = $1 WHERE id = $2", [recruiter["id"], application["drive_id"]])
    query("UPDATE drive_applications SET stage = 'Registered', created_at = $1 WHERE id = $2",
          [(datetime.now(timezone.utc) - timedelta(days=2)).isoformat(), application["id"]])
    endpoint = f"/api/recruiter/interviews/{application['id']}/feedback"
    assert app_env.post(endpoint, json={"stage": "Shortlisted"}, headers=headers(RECRUITER)).status_code == 200
    assert app_env.post(endpoint, json={"stage": "Offered", "offerPackageLpa": 12}, headers=headers(RECRUITER)).status_code == 200
    student = query_one("SELECT placement_status, placed_package_lpa FROM student_profiles WHERE id = $1",
                        [application["student_id"]])
    assert student["placement_status"] == "placed"
    assert student["placed_package_lpa"] == 12
    workspace = app_env.get("/api/university/workspace", headers=headers(UNIV)).json()
    college = next(row for row in workspace["colleges"] if row["college"]["id"] == application["college_id"])
    assert college["kpis"]["timeToShortlistDays"] == 2.0
    assert college["kpis"]["recruiterEngagementScore"] > 0


def test_demo_seed_requires_an_explicit_password(app_env, monkeypatch):
    from app import seed

    monkeypatch.setattr(seed, "init_db", lambda: None)
    monkeypatch.setattr(seed, "query_one", lambda _sql, _params=None: {"cnt": 0})
    monkeypatch.delenv("DEMO_ACCOUNT_PASSWORD", raising=False)

    with pytest.raises(RuntimeError, match="DEMO_ACCOUNT_PASSWORD"):
        seed.seed_if_empty()


def test_public_demo_accounts_require_explicit_opt_in(app_env, monkeypatch):
    monkeypatch.delenv("PUBLIC_DEMO_ACCESS", raising=False)
    hidden = app_env.get("/api/auth/colleges")
    assert hidden.status_code == 200
    assert hidden.json()["demoAccountsEnabled"] is False
    assert hidden.json()["demoAccounts"] == []
    assert hidden.json()["demoAccountPassword"] is None

    monkeypatch.setenv("PUBLIC_DEMO_ACCESS", "true")
    visible = app_env.get("/api/auth/colleges")
    assert visible.status_code == 200
    assert visible.json()["demoAccountsEnabled"] is True
    assert len(visible.json()["demoAccounts"]) == 27
    assert visible.json()["demoAccountPassword"] == os.environ["DEMO_ACCOUNT_PASSWORD"]
    assert visible.headers["cache-control"] == "no-store"


def mock_providers(monkeypatch, good_key="gsk_validtestkey123"):
    from app.services import integrations

    def handler(request: httpx.Request):
        auth = request.headers.get("authorization", "")
        if request.url.host == "api.groq.com":
            if auth == f"Bearer {good_key}":
                return httpx.Response(200, json={"data": [{"id": "openai/gpt-oss-120b"}, {"id": "openai/gpt-oss-20b"}]},
                                      headers={"x-ratelimit-remaining-requests": "99"})
            return httpx.Response(401, text=f'{{"error": "Invalid API Key {auth}"}}')       # echoes the key, like some APIs do
        if request.url.host == "api.github.com":
            return httpx.Response(200, json={"resources": {"core": {"limit": 60, "remaining": 59, "reset": 1900000000}}})
        return httpx.Response(404)

    real_client = httpx.Client
    monkeypatch.setattr(integrations.httpx, "Client", lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))


# ------------------------------------------------------------------------------------------ access control
@pytest.mark.parametrize("path", ["/api/main-admin/health", "/api/main-admin/connectors", "/api/main-admin/audit",
                                  "/api/main-admin/audit/integrity", "/api/main-admin/security", "/api/main-admin/branding",
                                  "/api/main-admin/github/monitor", "/api/support/assignees"])
def test_main_admin_endpoints_reject_every_other_role(app_env, path):
    for email in (UNIV, VPP_ADMIN, VPP_TNP, RECRUITER, STUDENT):
        assert app_env.get(path, headers=headers(email)).status_code == 403, (path, email)
    assert app_env.get(path).status_code == 401


def test_main_workspace_has_no_placeholder_health_values(app_env):
    body = app_env.get("/api/main-admin/workspace", headers=headers(MAIN)).json()
    assert "systemHealth" not in body and "securityEvents" not in body
    assert "openTicketCount" in body


# ------------------------------------------------------------------------------------------ health
def test_health_is_measured_and_recorded(app_env):
    app_env.get("/api/auth/colleges")                               # some traffic for the API component
    body = app_env.get("/api/main-admin/health", headers=headers(MAIN)).json()
    comps = {c["key"]: c for c in body["components"]}
    assert set(comps) == {"api", "database", "redis", "worker", "audit"}
    assert all(c["status"] in ("healthy", "degraded", "unavailable", "unknown") for c in comps.values())
    assert comps["database"]["status"] == "degraded" and "SQLite" in comps["database"]["reason"]   # in-memory DB is never "healthy"
    assert comps["database"]["latencyMs"] is not None
    assert comps["redis"]["status"] == "unknown"                    # not configured in development
    assert comps["api"]["traffic"]["requests"] >= 1
    history = app_env.get("/api/main-admin/health/history", headers=headers(MAIN)).json()
    assert len(history["snapshots"]) == 1 and history["availability"]["database"]["checks"] == 1
    # An auto-refreshing dashboard re-runs the checks live, but history keeps at most one snapshot a minute.
    time.sleep(0.05)                                                # Windows clocks tick every ~15 ms: two fast calls can share a timestamp
    again = app_env.get("/api/main-admin/health", headers=headers(MAIN)).json()
    assert again["checkedAt"] != body["checkedAt"]
    history = app_env.get("/api/main-admin/health/history", headers=headers(MAIN)).json()
    assert len(history["snapshots"]) == 1


def test_server_errors_appear_in_recent_error_log(app_env, monkeypatch):
    from app import observability
    observability._remember("/api/x", "GET", 500, 12.0, "req-1", "RuntimeError")
    body = app_env.get("/api/main-admin/health", headers=headers(MAIN)).json()
    assert body["recentErrors"][0]["requestId"] == "req-1" and body["recentErrors"][0]["exceptionType"] == "RuntimeError"


# ------------------------------------------------------------------------------------------ connectors
def test_unconfigured_connectors_are_not_reported_healthy(app_env):
    connectors = {c["id"]: c for c in app_env.get("/api/main-admin/connectors", headers=headers(MAIN)).json()["connectors"]}
    assert set(connectors) >= {"groq_resume", "groq_chat", "deepgram", "database", "github"}
    assert connectors["groq_resume"]["status"] == "unavailable" and not connectors["groq_resume"]["configured"]
    assert connectors["deepgram"]["status"] == "unavailable"
    assert connectors["github"]["status"] == "unknown"              # works without a token, but never tested yet
    assert connectors["database"]["lastSuccessAt"]                  # live check on page load
    assert connectors["groq_resume"]["model"] == "openai/gpt-oss-120b"


def test_credential_is_stored_encrypted_never_returned_and_audited(app_env, monkeypatch):
    mock_providers(monkeypatch)
    key = "gsk_validtestkey123"
    resp = app_env.put("/api/main-admin/connectors/groq_resume/credential", headers=headers(MAIN), json={"value": key})
    assert resp.status_code == 200, resp.text
    assert key not in resp.text
    body = resp.json()
    assert body["result"]["ok"] and body["connector"]["status"] == "healthy"
    assert body["connector"]["credential"]["source"] == "console"
    assert body["connector"]["rateLimit"] == {"requestsRemaining": "99"}

    from app.db import query_one
    stored = query_one("SELECT value FROM system_settings WHERE key = 'credential:GROQ_RESUME_API_KEY'")["value"]
    assert stored.startswith("fernet:") and key not in stored
    from app.services.integrations import get_secret
    assert get_secret("GROQ_RESUME_API_KEY") == key                 # the backend can use it
    listing = app_env.get("/api/main-admin/connectors", headers=headers(MAIN)).text
    assert key not in listing
    audit = app_env.get("/api/main-admin/audit?action=INTEGRATION_CREDENTIAL_UPDATED", headers=headers(MAIN)).json()
    assert audit["total"] == 1 and key not in json.dumps(audit)

    removed = app_env.delete("/api/main-admin/connectors/groq_resume/credential", headers=headers(MAIN)).json()
    assert removed["connector"]["credential"]["source"] is None


def test_failed_test_is_unavailable_and_error_is_redacted(app_env, monkeypatch):
    mock_providers(monkeypatch)
    bad = "gsk_wrongkey999999"
    body = app_env.put("/api/main-admin/connectors/groq_chat/credential", headers=headers(MAIN), json={"value": bad}).json()
    assert body["result"]["ok"] is False and body["connector"]["status"] == "unavailable"
    events = app_env.get("/api/main-admin/connectors/groq_chat/events", headers=headers(MAIN)).text
    assert "401" in events and bad not in events and "[redacted]" in events


def test_credential_validation_and_reconnect(app_env, monkeypatch):
    mock_providers(monkeypatch)
    assert app_env.put("/api/main-admin/connectors/groq_chat/credential", headers=headers(MAIN), json={"value": "short"}).status_code == 400
    assert app_env.put("/api/main-admin/connectors/database/credential", headers=headers(MAIN), json={"value": "x" * 20}).status_code == 400
    assert app_env.post("/api/main-admin/connectors/nope/test", headers=headers(MAIN)).status_code == 404
    gh = app_env.post("/api/main-admin/connectors/github/reconnect", headers=headers(MAIN)).json()
    assert gh["result"]["ok"] and gh["connector"]["status"] == "healthy"
    db = app_env.post("/api/main-admin/connectors/database/reconnect", headers=headers(MAIN)).json()
    assert db["result"]["ok"]


def test_live_call_outcomes_drive_connector_status(app_env, monkeypatch):
    from app.services import integrations
    integrations.write_event("deepgram", "live", True, 100, 200)
    integrations.write_event("deepgram", "live", False, 90, 500, "HTTP 500: upstream")
    monkeypatch.setenv("DEEPGRAM_API_KEY", "dg_testkey_1234")
    integrations.invalidate_cache()
    summary = integrations.connector_summary("deepgram", live_db_check=False)
    assert summary["status"] == "degraded"                       # latest failed, but there was a success this hour
    assert summary["usage"]["requests24h"] == 2 and summary["usage"]["failures24h"] == 1
    assert summary["recentErrors"][0]["error"] == "HTTP 500: upstream"
    integrations.invalidate_cache()


def test_github_monitor_reports_verification_sync(app_env):
    body = app_env.get("/api/main-admin/github/monitor", headers=headers(MAIN)).json()
    sync = body["verificationSync"]
    assert sync["repositoryEvidence"] == sync["analysed"] + sync["analysisFailed"] + sync["notAnalysed"]
    assert body["connector"]["id"] == "github"


# ------------------------------------------------------------------------------------------ support tickets
def test_ticket_lifecycle_with_internal_notes_and_audit(app_env):
    student, main = headers(STUDENT), headers(MAIN)
    created = app_env.post("/api/support/tickets", headers=student, json={
        "subject": "Cannot open my certificate", "description": "The uploaded certificate gives an error.", "category": "Data"})
    assert created.status_code == 201, created.text
    tid = created.json()["id"]

    # the admin can open the actual ticket details
    detail = app_env.get(f"/api/support/tickets/{tid}", headers=main).json()
    assert detail["subject"] == "Cannot open my certificate" and detail["submittedBy"]["role"] == "student"
    assert detail["college"]["code"] and detail["status"] == "open" and detail["canManage"]

    app_env.post(f"/api/support/tickets/{tid}/messages", headers=main, json={"body": "Probably the missing-file bug.", "internal": True})
    app_env.post(f"/api/support/tickets/{tid}/messages", headers=main, json={"body": "Please re-upload the file."})
    upd = app_env.patch(f"/api/support/tickets/{tid}", headers=main, json={"status": "waiting_for_response", "priority": "High"})
    assert upd.status_code == 200 and upd.json()["priority"] == "High"

    seen = app_env.get(f"/api/support/tickets/{tid}", headers=student).json()
    assert [m["body"] for m in seen["messages"]] == ["Please re-upload the file."]       # internal note hidden
    assert "history" not in seen and not seen["canManage"]

    app_env.post(f"/api/support/tickets/{tid}/messages", headers=student, json={"body": "Done, re-uploaded."})
    assert app_env.get(f"/api/support/tickets/{tid}", headers=main).json()["status"] == "open"   # reply reopens

    from app.db import query_one
    admin_id = query_one("SELECT id FROM users WHERE email = $1", [MAIN])["id"]
    student_id = query_one("SELECT id FROM users WHERE email = $1", [STUDENT])["id"]
    assert app_env.patch(f"/api/support/tickets/{tid}", headers=main, json={"assignedTo": student_id}).status_code == 400
    assigned = app_env.patch(f"/api/support/tickets/{tid}", headers=main, json={"assignedTo": admin_id}).json()
    assert assigned["assignedTo"]["id"] == admin_id
    resolved = app_env.patch(f"/api/support/tickets/{tid}", headers=main, json={"status": "resolved"}).json()
    assert resolved["resolvedAt"]
    closed = app_env.patch(f"/api/support/tickets/{tid}", headers=main, json={"status": "closed"}).json()
    assert closed["closedAt"]
    assert app_env.post(f"/api/support/tickets/{tid}/messages", headers=student, json={"body": "one more"}).status_code == 409

    actions = [h["action"] for h in closed["history"]]
    assert actions[0] == "SUPPORT_TICKET_CREATED" and "SUPPORT_TICKET_NOTE_ADDED" in actions
    assert "SUPPORT_TICKET_ASSIGNED" in actions and "SUPPORT_TICKET_RESOLVED" in actions and actions[-1] == "SUPPORT_TICKET_CLOSED"


def test_ticket_access_boundaries(app_env):
    tid = app_env.post("/api/support/tickets", headers=headers(STUDENT), json={
        "subject": "Private issue", "description": "Something only I should see."}).json()["id"]
    other = headers(other_student_email())
    assert app_env.get(f"/api/support/tickets/{tid}", headers=other).status_code == 404
    assert all(t["id"] != tid for t in app_env.get("/api/support/tickets", headers=other).json()["tickets"])
    for email in (STUDENT, VPP_ADMIN, RECRUITER):
        assert app_env.patch(f"/api/support/tickets/{tid}", headers=headers(email), json={"status": "closed"}).status_code == 403
    assert app_env.post(f"/api/support/tickets/{tid}/messages", headers=headers(STUDENT),
                        json={"body": "x", "internal": True}).status_code == 403
    assert app_env.post("/api/support/tickets", headers=headers(STUDENT), json={"subject": "x", "description": "short"}).status_code == 400
    listed = app_env.get("/api/support/tickets", headers=headers(MAIN)).json()
    assert any(t["id"] == tid for t in listed["tickets"]) and listed["counts"]["open"] >= 1


def test_seeded_ticket_opens(app_env):
    """The ticket that existed before this work (no description column value) must open, not fail."""
    tickets = app_env.get("/api/support/tickets", headers=headers(MAIN)).json()["tickets"]
    assert tickets
    for t in tickets:
        assert app_env.get(f"/api/support/tickets/{t['id']}", headers=headers(MAIN)).status_code == 200


# ------------------------------------------------------------------------------------------ evidence storage
def upload_evidence(client, content=PDF, filename="certificate.pdf"):
    return client.post("/api/student/evidence", headers=headers(STUDENT),
                       data={"type": "certificate", "title": "AWS Certificate", "linkedSkills": "AWS"},
                       files={"file": (filename, io.BytesIO(content), "application/pdf")})


def test_uploaded_evidence_can_be_opened_by_reviewers(app_env):
    resp = upload_evidence(app_env)
    assert resp.status_code == 201, resp.text
    from app.db import query_one
    ev = query_one("SELECT id, file_url FROM evidence_items WHERE title = 'AWS Certificate' ORDER BY id DESC LIMIT 1")
    assert ev["file_url"].startswith("/api/files/")
    name = ev["file_url"].rsplit("/", 1)[1]
    for email in (VPP_TNP, VPP_ADMIN, MAIN, STUDENT):
        link = app_env.get(f"/api/files/{name}/link", headers=headers(email))
        assert link.status_code == 200, (email, link.text)
        assert app_env.get(link.json()["url"]).content == PDF
    assert app_env.get(f"/api/files/{name}/link", headers=headers(SPIT_ADMIN)).status_code == 404     # other college

    workspace = app_env.get("/api/tnp/workspace", headers=headers(VPP_TNP)).json()
    assert next(e for e in workspace["evidence"] if e["id"] == ev["id"])["fileAvailable"] is True


def test_missing_file_is_reported_and_cannot_be_verified(app_env):
    upload_evidence(app_env)
    from app.db import query_one
    ev = query_one("SELECT id, file_url FROM evidence_items WHERE title = 'AWS Certificate' ORDER BY id DESC LIMIT 1")
    name = ev["file_url"].rsplit("/", 1)[1]
    from app.services import file_store
    assert file_store.delete(name)
    assert app_env.get(f"/api/files/{name}/link", headers=headers(VPP_TNP)).status_code == 410
    verify = app_env.post(f"/api/tnp/evidence/{ev['id']}/decide", headers=headers(VPP_TNP), json={"decision": "Verified"})
    assert verify.status_code == 409
    assert query_one("SELECT status FROM evidence_items WHERE id = $1", [ev["id"]])["status"] != "Verified"
    assert app_env.post(f"/api/tnp/evidence/{ev['id']}/decide", headers=headers(VPP_TNP), json={"decision": "Needs Info"}).status_code == 200
    assert app_env.post(f"/api/tnp/evidence/{ev['id']}/decide", headers=headers(VPP_TNP), json={"decision": "Approved!!"}).status_code == 400
    assert app_env.post(f"/api/tnp/evidence/{ev['id']}/decide", headers=headers("placement-officer-b@example.test"), json={"decision": "Rejected"}).status_code == 404


def test_upload_content_must_match_extension(app_env):
    assert upload_evidence(app_env, content=b"<html><script>alert(1)</script>", filename="cert.pdf").status_code == 415
    assert upload_evidence(app_env, content=b"MZ\x90\x00", filename="tool.exe").status_code == 415


# ------------------------------------------------------------------------------------------ tenant isolation
def test_university_admin_sees_only_own_university_aggregates(app_env):
    from app.db import query, query_one
    uni2 = query_one("INSERT INTO universities (name, code) VALUES ('Other University', 'OTHU') RETURNING id")["id"]
    query("INSERT INTO colleges (university_id, name, code) VALUES ($1, 'Other College', 'OTHC')", [uni2])
    body = app_env.get("/api/university/workspace", headers=headers(UNIV))
    assert body.status_code == 200, body.text
    data = body.json()
    assert "OTHC" not in [c["college"]["code"] for c in data["colleges"]]
    assert all(u["role"] != "student" for u in data["users"])                     # no individual student records
    assert all("details_json" not in a and "actor_name" not in a for a in data["auditSummary"])
    assert app_env.get(f"/api/university/workspace?universityId={uni2}", headers=headers(UNIV)).status_code == 403
    assert app_env.put(f"/api/university/policies?universityId={uni2}", headers=headers(UNIV), json={"x": 1}).status_code == 403
    main_view = app_env.get(f"/api/university/workspace?universityId={uni2}", headers=headers(MAIN)).json()
    assert [c["college"]["code"] for c in main_view["colleges"]] == ["OTHC"]


def test_university_college_overview_scopes_mock_activity_and_cohorts(app_env):
    from app.db import query, query_one

    college = query_one("SELECT id FROM colleges ORDER BY id LIMIT 1")["id"]
    student = query_one("SELECT id, batch_year FROM student_profiles WHERE college_id = $1 LIMIT 1", [college])
    interview = query_one(
        "INSERT INTO mock_interview_tests (college_id, title, scheduled_at) VALUES ($1, $2, $3) RETURNING id",
        [college, "AI mock cohort check", "2027-01-20 10:00 AM"],
    )["id"]
    query("INSERT INTO mock_interview_registrations (test_id, student_id, registered_at) VALUES ($1, $2, $3)",
          [interview, student["id"], "2027-01-12"])
    query(
        "INSERT INTO mock_interview_submissions (test_id, student_id, college_id, status, resume_text) "
        "VALUES ($1, $2, $3, 'evaluated', 'Private test resume')",
        [interview, student["id"], college],
    )
    other_university = query_one("INSERT INTO universities (name, code) VALUES ('Other University', 'OTHER') RETURNING id")["id"]
    other_college = query_one("INSERT INTO colleges (university_id, name, code) VALUES ($1, 'Other College', 'OUT') RETURNING id",
                              [other_university])["id"]

    endpoint = f"/api/university/colleges/{college}/overview"
    response = app_env.get(endpoint, headers=headers(UNIV))
    assert response.status_code == 200, response.text
    overview = response.json()
    assert any(row["batch_year"] == student["batch_year"] for row in overview["cohorts"])
    assert any(event["kind"] == "drive" for event in overview["mockEvents"])
    result = next(event for event in overview["mockEvents"] if event["title"] == "AI mock cohort check")
    assert result["academic_year"] == "2026-27"
    assert result["registered"] == result["completed"] == 1
    assert "Private test resume" not in response.text
    assert app_env.get(endpoint, headers=headers(VPP_ADMIN)).status_code == 403
    assert app_env.get(f"/api/university/colleges/{other_college}/overview", headers=headers(UNIV)).status_code == 404


def test_college_scoped_roles_cannot_reach_other_colleges(app_env):
    from app.db import query_one
    spit = query_one("SELECT id FROM colleges WHERE code = 'EXAMPLE-B'")["id"]
    assert app_env.get(f"/api/college-admin/workspace?collegeId={spit}", headers=headers(VPP_ADMIN)).status_code == 403
    assert app_env.get(f"/api/tnp/workspace?collegeId={spit}", headers=headers(VPP_TNP)).status_code == 403
    assert app_env.get(f"/api/colleges/{spit}/branding", headers=headers(VPP_ADMIN)).status_code == 404
    assert app_env.put(f"/api/colleges/{spit}/branding", headers=headers(VPP_ADMIN), json={"primaryColor": "#000000"}).status_code == 403


def test_security_overview_is_computed_from_data(app_env):
    body = app_env.get("/api/main-admin/security", headers=headers(MAIN)).json()
    assert set(body["tenantIntegrity"]["rowsWithoutCollege"]) >= {"student_profiles", "evidence_items"}
    assert body["mfa"]["enforced"] is False and body["mfa"]["privilegedAccounts"] >= 1   # MFA is off; say so, don't imply otherwise
    assert "privilegedWithoutMfa" not in body
    app_env.get("/api/main-admin/health", headers=headers(STUDENT))                  # a 403
    again = app_env.get("/api/main-admin/security", headers=headers(MAIN)).json()
    assert any("/api/main-admin/health" in r["route"] for r in again["accessDenials"]["byRoute"])


# ------------------------------------------------------------------------------------------ branding
def test_college_admin_manages_own_branding_and_changes_are_audited(app_env):
    from app.db import query_one
    vpp = query_one("SELECT id FROM colleges WHERE code = 'EXAMPLE-A'")["id"]
    admin = headers(VPP_ADMIN)
    ok = app_env.put(f"/api/colleges/{vpp}/branding", headers=admin, json={"primaryColor": "#123abc", "name": "Example College A Renamed"})
    assert ok.status_code == 200 and ok.json()["primaryColor"] == "#123ABC" and ok.json()["name"] == "Example College A Renamed"
    assert app_env.put(f"/api/colleges/{vpp}/branding", headers=admin, json={"accentColor": "red"}).status_code == 400
    assert app_env.post(f"/api/colleges/{vpp}/branding/logo", headers=admin,
                        files={"logo": ("logo.png", io.BytesIO(b"GIF89a fake"), "image/png")}).status_code == 415
    logo = app_env.post(f"/api/colleges/{vpp}/branding/logo", headers=admin, files={"logo": ("logo.png", io.BytesIO(PNG), "image/png")})
    assert logo.status_code == 200, logo.text
    served = app_env.get(logo.json()["logoUrl"])
    assert served.status_code == 200 and served.headers["content-type"] == "image/png" and served.content == PNG
    seen_by_student = app_env.get(f"/api/colleges/{vpp}/branding", headers=headers(STUDENT)).json()
    assert seen_by_student["primaryColor"] == "#123ABC" and seen_by_student["logoUrl"]
    audit = app_env.get("/api/main-admin/audit?q=branding", headers=headers(MAIN)).json()
    actions = {e["action"] for e in audit["entries"]}
    assert {"BRANDING_UPDATED", "BRANDING_LOGO_UPDATED"} <= actions
    change = next(e for e in audit["entries"] if e["action"] == "BRANDING_UPDATED")
    assert change["details"]["primaryColor"] == {"from": "#F05A28", "to": "#123ABC"}
    overview = app_env.get("/api/main-admin/branding", headers=headers(MAIN)).json()
    assert next(c for c in overview["colleges"] if c["collegeId"] == vpp)["lastChange"]


# ------------------------------------------------------------------------------------------ audit
def test_audit_search_filters_and_integrity(app_env):
    app_env.post("/api/support/tickets", headers=headers(STUDENT), json={"subject": "Audit me", "description": "Searchable ticket entry."})
    main = headers(MAIN)
    support = app_env.get("/api/main-admin/audit?category=support", headers=main).json()
    assert support["total"] >= 1 and all(e["action"].startswith("SUPPORT_TICKET_") for e in support["entries"])
    assert app_env.get("/api/main-admin/audit?collegeId=0&limit=5", headers=main).json()["entries"]
    assert app_env.get("/api/main-admin/audit?dateFrom=not-a-date", headers=main).status_code == 400
    assert app_env.get("/api/main-admin/audit?category=bogus", headers=main).status_code == 400
    integrity = app_env.get("/api/main-admin/audit/integrity", headers=main).json()
    assert integrity["overall"] == "intact" and integrity["chains"]
    assert all(c["tamperStatus"] == "intact" for c in integrity["chains"])
    second = app_env.get("/api/main-admin/audit/integrity", headers=main).json()
    assert all(c["anchor"]["matches"] is True for c in second["chains"] if c["anchor"]["anchoredSeq"])


def test_admin_configuration_changes_are_audited(app_env):
    app_env.post("/api/college-admin/departments", headers=headers(VPP_ADMIN), json={"name": "AI & DS", "code": "AIDS"})
    created = app_env.post("/api/main-admin/colleges", headers=headers(MAIN), json={"name": "New Tenant College", "code": "NTC"})
    assert created.status_code == 201
    assert app_env.post("/api/main-admin/colleges", headers=headers(MAIN), json={"name": "Dup", "code": "NTC"}).status_code == 409
    actions = {e["action"] for e in app_env.get("/api/main-admin/audit?category=configuration&limit=200", headers=headers(MAIN)).json()["entries"]}
    assert {"DEPARTMENT_CREATED", "COLLEGE_CREATED"} <= actions


# ------------------------------------------------------------------------------------------ data consistency
def test_ai_overview_uses_recorded_values_even_when_llm_disagrees(app_env, monkeypatch):
    import asyncio
    from app.services import ai

    student = {"branch": "CSE", "cgpa": 8.1, "backlogs": 0, "placement_status": "unplaced", "readiness_score": 73}
    skills = [{"name": "Python", "state": "Verified", "confidence": 90, "source": "evidence", "taxonomy_code": "PY"},
              {"name": "SQL", "state": "Evidence-linked", "confidence": 60, "source": "evidence", "taxonomy_code": "SQL"}]
    mocks = [{"target_role": "Backend", "aptitude_score": 12, "aptitude_total": 20, "machine_score": 16, "machine_total": 30,
              "interview_score": 20, "interview_total": 30, "weak_topics_json": "[]"}]

    async def fake_llm(*args, **kwargs):
        return json.dumps({"executiveSummary": "Strong.", "overallReadinessPct": 99, "strengths": [], "riskFactors": [],
                           "recommendedIntervention": "x", "skillBreakdown": [{"skill": "SQL", "percentage": 95}],
                           "skillRationales": [{"skill": "SQL", "rationale": "Linked to a project."}]})

    monkeypatch.setattr(ai, "get_secret", lambda name: "gsk_fake" if name == "GROQ_RESUME_API_KEY" else "")
    monkeypatch.setattr(ai, "call_groq", fake_llm)
    out = asyncio.run(ai.generate_student_overview_with_groq(student=student, user={"name": "R"}, skills=skills, evidence=[],
                                                              mock_attempts=mocks, drive_apps=[]))
    assert out["provider"] == "groq-api"
    assert out["overallReadinessPct"] == 73                                      # not the LLM's 99
    breakdown = {b["skill"]: b for b in out["skillBreakdown"]}
    assert breakdown["SQL"]["percentage"] == 60 and breakdown["SQL"]["rationale"] == "Linked to a project."
    assert breakdown["SQL"]["verificationLevel"].startswith("evidence-linked") and breakdown["Python"]["verificationLevel"] == "officer-verified"
    assert out["mockScores"][0]["machine"] == [16, 30]
    assert out["officerVerifiedSkills"] == 1 and out["evidenceLinkedSkills"] == 1

    monkeypatch.setattr(ai, "get_secret", lambda name: "")
    fallback = asyncio.run(ai.generate_student_overview_with_groq(student=student, user={"name": "R"}, skills=skills, evidence=[],
                                                                   mock_attempts=mocks, drive_apps=[]))
    assert fallback["overallReadinessPct"] == 73 and {b["skill"]: b["percentage"] for b in fallback["skillBreakdown"]} == {"Python": 90, "SQL": 60}


def test_kpis_are_measured_not_constants(app_env):
    data = app_env.get("/api/university/workspace", headers=headers(UNIV)).json()
    for c in data["colleges"]:
        k = c["kpis"]
        assert k["timeToShortlistDays"] is None
        assert k["recruiterEngagementScore"] == {"EXAMPLE-A": 33.3, "EXAMPLE-B": None}[c["college"]["code"]]
        assert k["skillGapClosureRate"] != 72.4


# ------------------------------------------------------------------------------------------ account management
def test_deleting_a_student_deactivates_and_anonymises_but_keeps_records(app_env):
    from app.db import query_one
    student = query_one("SELECT u.id, sp.id AS profile_id FROM users u JOIN student_profiles sp ON sp.user_id = u.id WHERE u.email = $1", [STUDENT])
    evidence_before = query_one("SELECT COUNT(*) AS cnt FROM evidence_items WHERE student_id = $1", [student["profile_id"]])["cnt"]
    token = headers(STUDENT)
    resp = app_env.delete(f"/api/admin/users/{student['id']}", headers=headers(VPP_ADMIN))
    assert resp.status_code == 200, resp.text
    row = query_one("SELECT status, email, name, password_hash FROM users WHERE id = $1", [student["id"]])
    assert row["status"] == "deleted" and STUDENT not in row["email"] and row["password_hash"] == "!"
    assert query_one("SELECT COUNT(*) AS cnt FROM evidence_items WHERE student_id = $1", [student["profile_id"]])["cnt"] == evidence_before
    assert app_env.get("/api/auth/me", headers=token).status_code in (401, 403)          # old session is dead
    assert app_env.post("/api/auth/login", json={"email": STUDENT, "password": "invalid-test-password"}).status_code == 401
    users = app_env.get("/api/main-admin/workspace", headers=headers(MAIN)).json()["users"]
    assert all(u["id"] != student["id"] for u in users)
    assert app_env.delete(f"/api/admin/users/{student['id']}", headers=headers(MAIN)).status_code == 404


def test_account_management_stays_inside_the_callers_tenant(app_env):
    from app.db import query, query_one
    uni2 = query_one("INSERT INTO universities (name, code) VALUES ('Second University', 'SECU') RETURNING id")["id"]
    other_college = query_one("INSERT INTO colleges (university_id, name, code) VALUES ($1, 'Far College', 'FARC') RETURNING id", [uni2])["id"]
    outsider = query_one(
        "INSERT INTO users (college_id, university_id, role, name, email, password_hash, status) VALUES ($1,$2,'tnp_officer','Demo Outsider','far@example.test','!','active') RETURNING id",
        [other_college, uni2])["id"]
    univ = headers(UNIV)
    assert app_env.delete(f"/api/admin/users/{outsider}", headers=univ).status_code == 404
    create = {"name": "New Mentor", "email": "newmentor@example.test", "password": secrets.token_urlsafe(24), "role": "mentor", "collegeId": other_college}
    assert app_env.post("/api/admin/users", headers=univ, json=create).status_code == 403
    assert app_env.post("/api/admin/users", headers=headers(MAIN), json={**create, "collegeId": None}).status_code == 400   # college role needs a college
    made = app_env.post("/api/admin/users", headers=headers(MAIN), json=create)
    assert made.status_code == 201, made.text
    assert query_one("SELECT university_id FROM users WHERE email = 'newmentor@example.test'")["university_id"] == uni2
    assert app_env.post("/api/admin/users", headers=headers(MAIN), json={**create, "email": "rejected@example.test", "role": "superuser"}).status_code == 400


def test_root_answers_head_probes_as_well_as_get(app_env):
    assert app_env.get("/").status_code == 200
    assert app_env.head("/").status_code == 200


def test_uploaded_files_are_stored_in_the_database_not_on_disk(app_env):
    from app.db import query_one
    from app.services import file_store
    name = file_store.put(PDF, ".pdf")
    assert len(name) == 36 and file_store.exists(name) and file_store.get(name) == PDF and file_store.size(name) == len(PDF)
    assert query_one("SELECT size_bytes FROM stored_files WHERE name = $1", [name])["size_bytes"] == len(PDF)
    assert not file_store.exists("0" * 32 + ".pdf") and file_store.get("0" * 32 + ".pdf") is None
    assert file_store.delete(name) and not file_store.exists(name) and file_store.get(name) is None
    assert not file_store.delete(name)


def test_evidence_upload_survives_without_any_file_on_disk(app_env, tmp_path, monkeypatch):
    """Render wipes the disk on deploy: with the legacy folder empty the file must still open."""
    from app.services import file_store
    monkeypatch.setattr(file_store, "LEGACY_DIRS", {"files": tmp_path / "none", "branding": tmp_path / "none" / "branding"})
    assert upload_evidence(app_env).status_code == 201
    from app.db import query_one
    ev = query_one("SELECT file_url FROM evidence_items WHERE title = 'AWS Certificate' ORDER BY id DESC LIMIT 1")
    link = app_env.get(f"/api/files{ev['file_url'][len('/api/files'):]}/link", headers=headers(VPP_TNP))
    assert link.status_code == 200 and app_env.get(link.json()["url"]).content == PDF


def test_lost_file_needs_info_then_student_replaces_then_approve(app_env):
    """The live flow: file gone -> reviewer asks for info -> student re-uploads on the same item -> reviewer approves."""
    from app.db import query_one
    from app.services import file_store
    upload_evidence(app_env)
    ev = query_one("SELECT id, file_url FROM evidence_items WHERE title = 'AWS Certificate' ORDER BY id DESC LIMIT 1")
    file_store.delete(ev["file_url"].rsplit("/", 1)[1])                                   # the lost file
    assert app_env.post(f"/api/tnp/evidence/{ev['id']}/decide", headers=headers(VPP_TNP), json={"decision": "Verified"}).status_code == 409
    assert app_env.post(f"/api/tnp/evidence/{ev['id']}/decide", headers=headers(VPP_TNP), json={"decision": "Needs Info", "note": "re-upload"}).status_code == 200
    rep = app_env.post(f"/api/student/evidence/{ev['id']}/replace", headers=headers(STUDENT), data={"changeNote": "new copy"},
                       files={"file": ("certificate.pdf", PDF, "application/pdf")})
    assert rep.status_code in (200, 201), rep.text
    workspace = app_env.get("/api/tnp/workspace", headers=headers(VPP_TNP)).json()
    assert next(e for e in workspace["evidence"] if e["id"] == ev["id"])["fileAvailable"] is True
    assert app_env.post(f"/api/tnp/evidence/{ev['id']}/decide", headers=headers(VPP_TNP), json={"decision": "Verified"}).status_code == 200


def test_verified_item_with_lost_file_cannot_be_replaced_by_student(app_env):
    from app.db import query_one, query
    from app.services import file_store
    upload_evidence(app_env)
    ev = query_one("SELECT id, file_url FROM evidence_items WHERE title = 'AWS Certificate' ORDER BY id DESC LIMIT 1")
    query("UPDATE evidence_items SET status = 'Verified' WHERE id = $1", [ev["id"]])
    file_store.delete(ev["file_url"].rsplit("/", 1)[1])
    rep = app_env.post(f"/api/student/evidence/{ev['id']}/replace", headers=headers(STUDENT), data={"changeNote": "x"},
                       files={"file": ("certificate.pdf", PDF, "application/pdf")})
    assert rep.status_code == 409


def test_resubmitting_without_a_new_file_is_rejected_when_the_old_file_is_lost(app_env):
    """Otherwise the item returns to Pending still pointing at the dead file and the reviewer gets the same 409 again."""
    from app.db import query_one
    from app.services import file_store
    upload_evidence(app_env)
    ev = query_one("SELECT id, file_url FROM evidence_items WHERE title = 'AWS Certificate' ORDER BY id DESC LIMIT 1")
    file_store.delete(ev["file_url"].rsplit("/", 1)[1])
    app_env.post(f"/api/tnp/evidence/{ev['id']}/decide", headers=headers(VPP_TNP), json={"decision": "Needs Info", "note": "re-upload"})
    bare = app_env.post(f"/api/student/evidence/{ev['id']}/replace", headers=headers(STUDENT), files={"changeNote": (None, "fixed it"), "description": (None, "x"), "sourceUrl": (None, "")})
    assert bare.status_code == 400 and "no longer stored" in bare.text
    assert query_one("SELECT status FROM evidence_items WHERE id = $1", [ev["id"]])["status"] == "Needs Info"
    linked = app_env.post(f"/api/student/evidence/{ev['id']}/replace", headers=headers(STUDENT),
                          files={"changeNote": (None, "added a link"), "sourceUrl": (None, "https://drive.google.com/file/d/abc")})
    assert linked.status_code in (200, 201), linked.text
