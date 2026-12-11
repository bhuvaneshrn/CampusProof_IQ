"""ED-02: consent withdrawal actually removes GitHub-derived data, ownership of a declared account can be proven, the server's token is
checked for write access, and an unsupported file gets an explanation."""
import asyncio
import io
import json

import pytest

from test_student_portal import client, h, ok, RAHUL, sid_of  # noqa: F401
from test_mentor_portal import MENTOR  # noqa: F401


def _consent(client, **kw):
    return client.put("/api/student/privacy", headers=h(RAHUL), json=kw)


def _seed_analysis(sid):
    from app.db import query, query_one
    query("UPDATE student_profiles SET consent_json = $1, github_username = 'rahulgh' WHERE id = $2", [json.dumps({"githubReadOnly": True, "aiProfiling": True}), sid])
    ev = query_one("INSERT INTO evidence_items (student_id, college_id, type, title, source_url, status, github_analysis_json) VALUES ($1,1,'github_repo','Repo','https://github.com/a/b','Pending',$2) RETURNING id",
                   [sid, json.dumps({"fullName": "a/b", "studentContributionPercent": 80, "mappedSkills": ["Python"]})])["id"]
    query("DELETE FROM skills WHERE student_id = $1 AND name IN ('InferredOnly', 'HumanChecked')", [sid])
    query("INSERT INTO skills (student_id, college_id, name, state, source, confidence) VALUES ($1,1,'InferredOnly','Evidence-linked','AI-inferred (GitHub analysis)',74)", [sid])
    query("INSERT INTO skills (student_id, college_id, name, state, source, confidence) VALUES ($1,1,'HumanChecked','Verified','AI-inferred (GitHub analysis)',90)", [sid])
    return ev


def test_withdrawing_github_consent_removes_what_was_read(client):
    from app.db import query_one
    sid = sid_of(RAHUL)
    ev = _seed_analysis(sid)
    r = _consent(client, githubReadOnly=False)
    assert r.status_code == 200, r.text
    row = query_one("SELECT github_analysis_json, ai_suggestion FROM evidence_items WHERE id = $1", [ev])
    assert json.loads(row["github_analysis_json"]) == {} and "withdrew consent" in row["ai_suggestion"]
    assert query_one("SELECT id FROM skills WHERE student_id = $1 AND name = 'InferredOnly'", [sid]) is None        # only the profiler vouched for it
    assert query_one("SELECT state FROM skills WHERE student_id = $1 AND name = 'HumanChecked'", [sid])["state"] == "Verified"   # a person decided this one
    assert query_one("SELECT id FROM evidence_items WHERE id = $1", [ev]) is not None                              # the evidence itself and its history stay
    # and no other role can read it any more
    d = client.get(f"/api/mentor/students/{sid}", headers=h(MENTOR))
    assert "studentContributionPercent" not in d.text
    assert client.post("/api/student/github/profile", headers=h(RAHUL), json={"username": "rahulgh"}).status_code == 403


def test_ownership_needs_the_code_in_the_bio_and_is_dropped_when_the_username_changes(client, monkeypatch):
    from app.db import query, query_one
    from app.services import github
    sid = sid_of(RAHUL)
    _seed_analysis(sid)
    assert client.post("/api/student/github/ownership/confirm", headers=h(RAHUL)).status_code == 400                # no code issued yet
    start = ok(client.post("/api/student/github/ownership/start", headers=h(RAHUL)))
    assert start["code"].startswith("campusproof-") and "rahulgh" in start["instructions"]
    state = {"bio": "I like Rust"}

    async def fake(client_, url):
        return {"login": "rahulgh", "bio": state["bio"], "public_repos": 0} if url.endswith("/users/rahulgh") else []
    monkeypatch.setattr(github, "_gh_fetch", fake)
    assert client.post("/api/student/github/ownership/confirm", headers=h(RAHUL)).status_code == 422                # someone else's profile: no code there
    state["bio"] = f"I like Rust {start['code'].upper()}"
    assert ok(client.post("/api/student/github/ownership/confirm", headers=h(RAHUL)))["verified"] is True
    row = query_one("SELECT github_verified_username, github_verify_code FROM student_profiles WHERE id = $1", [sid])
    assert row["github_verified_username"] == "rahulgh" and row["github_verify_code"] is None
    from app.routes import student_routes as sr
    assert sr.github_owner_verified(query_one("SELECT * FROM student_profiles WHERE id = $1", [sid]))
    ok(client.put("/api/student/profile", headers=h(RAHUL), json={"githubUsername": "someone-else"}))              # claiming another account
    assert not sr.github_owner_verified(query_one("SELECT * FROM student_profiles WHERE id = $1", [sid]))


def test_expired_codes_are_refused(client):
    from app.db import query
    sid = sid_of(RAHUL)
    _seed_analysis(sid)
    ok(client.post("/api/student/github/ownership/start", headers=h(RAHUL)))
    query("UPDATE student_profiles SET github_verify_issued_at = '2020-01-01T00:00:00+00:00' WHERE id = $1", [sid])
    assert client.post("/api/student/github/ownership/confirm", headers=h(RAHUL)).status_code == 410


# ---------- token scopes ----------

def test_token_scope_classification():
    from app.services import github as g
    assert g.classify_token_scopes(None, False)["level"] == "none"
    assert g.classify_token_scopes(None, True)["level"] == "fine_grained_or_none"
    assert g.classify_token_scopes("", True)["level"] == "read_only"
    assert g.classify_token_scopes("read:user, user:email", True)["level"] == "read_only"
    w = g.classify_token_scopes("repo, read:user, delete_repo", True)
    assert w["level"] == "write_capable" and w["writeCapable"] == ["delete_repo", "repo"]


def test_scope_report_uses_the_live_header_and_survives_an_outage(monkeypatch):
    from app.services import github as g
    monkeypatch.setattr(g, "get_secret", lambda k: "tok")

    async def hdr():
        return "public_repo"
    assert asyncio.run(g.token_scope_report(hdr))["level"] == "write_capable"

    async def down():
        raise ConnectionError("x")
    assert asyncio.run(g.token_scope_report(down))["level"] == "unknown"


def test_scope_endpoint_is_main_admin_only(client, monkeypatch):
    from app.services import github as g
    monkeypatch.setattr(g, "get_secret", lambda k: "")
    assert client.get("/api/main-admin/security/github-token", headers=h(RAHUL)).status_code == 403


# ---------- unsupported files ----------

def test_an_unsupported_or_disguised_file_is_explained_and_nothing_is_saved(client):
    from app.db import query_all
    sid = sid_of(RAHUL)
    before = len(query_all("SELECT id FROM evidence_items WHERE student_id = $1", [sid]))
    r = client.post("/api/student/evidence", headers=h(RAHUL), data={"type": "certificate", "title": "Cert"}, files={"file": ("virus.exe", io.BytesIO(b"MZ\x90"), "application/octet-stream")})
    assert r.status_code == 415 and ".pdf" in r.text and "Nothing was saved" in r.text
    r = client.post("/api/student/evidence", headers=h(RAHUL), data={"type": "certificate", "title": "Cert"}, files={"file": ("fake.pdf", io.BytesIO(b"just text, not a pdf"), "application/pdf")})
    assert r.status_code == 415 and "not a real PDF" in r.text and "Nothing was saved" in r.text
    assert len(query_all("SELECT id FROM evidence_items WHERE student_id = $1", [sid])) == before
