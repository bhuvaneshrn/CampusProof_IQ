"""ED-20: notice, consent proof, under-18 safeguards, access, erasure with cooling-off, breach register."""
import json
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, VPP_ADMIN, VPP_TNP, SPIT_ADMIN, STUDENT, RECRUITER, MAIN  # noqa: F401

P = "/api/student/privacy"


@pytest.fixture
def env(app_env):
    from app.main import app
    from app.db import query, query_one
    me = query_one("SELECT sp.id, sp.college_id, sp.user_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    query("UPDATE student_profiles SET consent_json = $1, date_of_birth = NULL, guardian_json = '{}' WHERE id = $2", [json.dumps({"recruiterVisible": False}), me["id"]])
    return TestClient(app), me


def test_notice_lists_purposes_retention_and_rights(env):
    c, _ = env
    n = c.get(P + "/notice", headers=headers(STUDENT)).json()
    keys = {p["key"] for p in n["notice"]["purposes"]}
    assert {"profile", "githubReadOnly", "aiProfiling", "recruiterVisible", "audit"} <= keys
    assert all(p["retention"] and p["basis"] and p["sharedWith"] for p in n["notice"]["purposes"])
    assert len(n["notice"]["rights"]) >= 5 and "not been legally reviewed" in n["notice"]["legalReviewNote"]


def test_consent_is_validated_recorded_and_defaults_are_off(env):
    c, me = env
    h = headers(STUDENT)
    assert c.put(P, json={"isAdmin": True}, headers=h).status_code == 400          # unknown keys are refused, not stored
    assert c.put(P, json={"recruiterVisible": "yes"}, headers=h).status_code == 400
    assert c.put(P, json={"recruiterVisible": True}, headers=h).status_code == 403  # age unknown: ask for date of birth first
    assert c.put(P + "/age", json={"dateOfBirth": "2000-01-01"}, headers=h).status_code == 200
    assert c.put(P, json={"recruiterVisible": True, "aiProfiling": True}, headers=h).status_code == 200
    assert c.put(P, json={"recruiterVisible": False}, headers=h).status_code == 200
    hist = c.get(P + "/notice", headers=h).json()["consentHistory"]
    assert [(e["purpose"], e["granted"]) for e in hist][:3] == [("recruiterVisible", 0), ("aiProfiling", 1), ("recruiterVisible", 1)] or \
           [(e["purpose"], bool(e["granted"])) for e in hist][:3] == [("recruiterVisible", False), ("aiProfiling", True), ("recruiterVisible", True)]
    assert all(e["notice_version"] for e in hist)


def test_new_students_start_with_every_optional_purpose_off(env):
    from app.db import query_one, query
    row = query_one("INSERT INTO users (college_id, role, name, email, password_hash) VALUES (1,'student','Fresh','fresh@example.test','x') RETURNING id")
    sp = query_one("INSERT INTO student_profiles (user_id, college_id) VALUES ($1,1) RETURNING consent_json", [row["id"]])
    c = json.loads(sp["consent_json"])
    assert c["recruiterVisible"] is False and c["aiProfiling"] is False and c["githubReadOnly"] is False and c["dpdpAccepted"] is False


def test_optional_purposes_are_enforced_not_just_stored(env):
    c, _ = env
    h = headers(STUDENT)
    r = c.post("/api/student/resume/generate", json={}, headers=h)
    assert r.status_code == 403 and "Privacy & Consent" in r.json()["error"]
    assert c.post("/api/student/github/profile", json={"username": "octocat"}, headers=h).status_code == 403


def test_minor_cannot_enable_optional_purposes_until_guardian_verified(env):
    c, me = env
    h, t = headers(STUDENT), headers(VPP_TNP)
    c.put(P + "/age", json={"dateOfBirth": "2000-01-01"}, headers=h)
    c.put(P, json={"recruiterVisible": True, "aiProfiling": True}, headers=h)
    minor = (date.today() - timedelta(days=365 * 16 + 40)).isoformat()
    out = c.put(P + "/age", json={"dateOfBirth": minor}, headers=h).json()
    assert out["isMinor"] and not out["optionalPurposesAllowed"]
    notice = c.get(P + "/notice", headers=h).json()
    assert not any(notice["consent"].values())                                      # switching to under-18 withdrew them
    assert c.put(P, json={"recruiterVisible": True}, headers=h).status_code == 403
    assert c.post(P + "/guardian", json={"guardianName": "A Parent", "relationship": "Mother", "guardianContact": "9999999999"}, headers=h).status_code == 201
    assert c.put(P, json={"recruiterVisible": True}, headers=h).status_code == 403  # pending is not verified
    assert c.get("/api/tnp/privacy/guardians", headers=t).json()["pending"][0]["studentId"] == me["id"]
    assert c.get("/api/tnp/privacy/guardians", headers=headers(SPIT_ADMIN)).json()["pending"] == []
    assert c.post(f"/api/tnp/privacy/guardians/{me['id']}/verify", json={"method": "short"}, headers=t).status_code == 400
    assert c.post(f"/api/tnp/privacy/guardians/{me['id']}/verify", json={"method": "Signed form checked, called guardian back"}, headers=h).status_code == 403
    assert c.post(f"/api/tnp/privacy/guardians/{me['id']}/verify", json={"method": "Signed form checked, called guardian back"}, headers=t).status_code == 200
    assert c.put(P, json={"recruiterVisible": True}, headers=h).status_code == 200
    from app.db import query_all
    assert not any("dateOfBirth" in r["details_json"] or minor in r["details_json"] for r in query_all("SELECT details_json FROM audit_logs"))


def test_adult_cannot_request_guardian_consent(env):
    c, _ = env
    c.put(P + "/age", json={"dateOfBirth": "1999-05-05"}, headers=headers(STUDENT))
    assert c.post(P + "/guardian", json={"guardianName": "x", "relationship": "y", "guardianContact": "z"}, headers=headers(STUDENT)).status_code == 409
    assert c.put(P + "/age", json={"dateOfBirth": "not a date"}, headers=headers(STUDENT)).status_code == 400


def test_export_covers_the_students_own_records(env):
    c, me = env
    out = c.get(P + "/export", headers=headers(STUDENT)).json()
    for k in ("student", "skills", "evidence", "mockAttempts", "driveApplications", "appeals", "consentHistory", "privacyRequests", "notifications", "auditLogs", "credentials"):
        assert k in out, k
    assert "password_hash" not in json.dumps(out) and c.get(P + "/export").status_code == 401


def test_erasure_has_a_cooling_off_then_removes_personal_data_and_login(env):
    c, me = env
    from app.db import query, query_one
    h, t = headers(STUDENT), headers(VPP_TNP)
    query("UPDATE student_profiles SET resume_text = 'my secret resume', phone = '123', github_username = 'octo' WHERE id = $1", [me["id"]])
    query("INSERT INTO evidence_items (student_id, college_id, type, title, source_url, status) VALUES ($1,$2,'project','My private thing','http://x.example','Pending')", [me["id"], me["college_id"]])
    r = c.post(P + "/requests", json={"type": "erasure"}, headers=h)
    assert r.status_code == 201 and r.json()["executableAfter"]
    assert c.post(P + "/requests", json={"type": "erasure"}, headers=h).status_code == 409
    rid = r.json()["id"]
    assert c.post(f"/api/tnp/privacy/requests/{rid}/resolve", json={"action": "execute"}, headers=t).status_code == 409     # still cooling off
    query("UPDATE privacy_requests SET executable_after = '2000-01-01T00:00:00+00:00' WHERE id = $1", [rid])
    assert c.post(f"/api/tnp/privacy/requests/{rid}/resolve", json={"action": "execute"}, headers=headers(SPIT_ADMIN)).status_code == 404
    assert c.post(f"/api/tnp/privacy/requests/{rid}/resolve", json={"action": "execute"}, headers=t).status_code == 200
    sp = query_one("SELECT * FROM student_profiles WHERE id = $1", [me["id"]])
    u = query_one("SELECT * FROM users WHERE id = $1", [me["user_id"]])
    assert sp["resume_text"] is None and sp["phone"] is None and sp["github_username"] is None and u["name"] == "Erased student" and u["status"] == "deleted"
    assert "@erased.invalid" in u["email"] and query_one("SELECT title, source_url FROM evidence_items WHERE student_id = $1", [me["id"]]) == {"title": "Erased", "source_url": None}
    assert c.get(P + "/export", headers=h).status_code in (401, 403)                 # the account is closed
    assert c.post(f"/api/tnp/privacy/requests/{rid}/resolve", json={"action": "execute"}, headers=t).status_code == 409


def test_student_can_cancel_and_officer_must_explain_refusals(env):
    c, me = env
    h, t = headers(STUDENT), headers(VPP_TNP)
    rid = c.post(P + "/requests", json={"type": "erasure"}, headers=h).json()["id"]
    assert c.post(f"{P}/requests/{rid}/cancel", headers=h).status_code == 200
    assert c.post(f"{P}/requests/{rid}/cancel", headers=h).status_code == 409
    rid = c.post(P + "/requests", json={"type": "erasure"}, headers=h).json()["id"]
    assert c.post(f"/api/tnp/privacy/requests/{rid}/resolve", json={"action": "refuse"}, headers=t).status_code == 400
    assert c.post(f"/api/tnp/privacy/requests/{rid}/resolve", json={"action": "refuse", "note": "Open disciplinary inquiry; records must be kept."}, headers=t).status_code == 200
    gid = c.post(P + "/requests", json={"type": "grievance", "details": "My CGPA is shown wrongly."}, headers=h).json()["id"]
    assert c.post(P + "/requests", json={"type": "grievance"}, headers=h).status_code in (400, 409)
    lst = c.get("/api/tnp/privacy/requests", headers=t).json()["requests"]
    assert next(r for r in lst if r["id"] == gid)["due_at"]
    assert c.post(f"/api/tnp/privacy/requests/{gid}/resolve", json={"action": "execute"}, headers=t).status_code == 409


def test_breach_register_enforces_notification_steps(env):
    c, me = env
    a = headers(VPP_ADMIN)
    bad = c.post("/api/tnp/privacy/breaches", json={"title": "x"}, headers=a)
    assert bad.status_code == 400
    r = c.post("/api/tnp/privacy/breaches", json={"title": "Mailbox export exposed", "description": "A spreadsheet of student contacts was shared publicly for two hours.",
                                                   "dataCategories": ["contact details"], "affectedAll": True}, headers=a)
    assert r.status_code == 201, r.text
    b = r.json()
    assert b["affectedCount"] >= 1 and b["boardDeadline"] and b["status"] == "reported"
    step = lambda s, **kw: c.post(f"/api/tnp/privacy/breaches/{b['id']}/advance", json={"step": s, "note": "Done as described in the incident log.", **kw}, headers=a)
    assert step("closed").status_code == 409                                         # cannot close before notifying
    assert step("contained").status_code == 200 and step("board_notified").status_code == 200
    assert step("principals_notified", message="short").status_code == 400
    ok = step("principals_notified", message="A file with your contact details was exposed for two hours. Change any shared passwords.")
    assert ok.status_code == 200
    from app.db import query_all
    assert any(n["title"] == "Notice of a personal data breach" for n in query_all("SELECT title FROM notifications WHERE user_id = $1", [me["user_id"]]))
    assert step("closed").status_code == 200 and step("closed").status_code == 409
    assert c.post("/api/tnp/privacy/breaches", json={}, headers=headers(VPP_TNP)).status_code == 403          # reporting is for administrators
    assert c.get("/api/tnp/privacy/breaches", headers=headers(SPIT_ADMIN)).json()["breaches"] == []


def test_export_never_includes_other_peoples_audit_rows_or_credentials_secrets(env):
    c, me = env
    from app.db import query
    query("INSERT INTO audit_logs (college_id, actor_id, actor_name, actor_role, action, target_type, target_id, details_json) VALUES ($1, 999, 'Other', 'student', 'X_OTHER', 'student', '999', '{}')", [me["college_id"]])
    out = c.get(P + "/export", headers=headers(STUDENT)).json()
    assert all(a["action"] != "X_OTHER" for a in out["auditLogs"])
    assert "password_hash" not in json.dumps(out) and "mfa_secret" not in json.dumps(out)
