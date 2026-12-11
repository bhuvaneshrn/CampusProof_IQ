"""ED-04: standards taxonomy and portable, signed, revocable skill credentials."""
import json

import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, VPP_TNP, SPIT_ADMIN, STUDENT  # noqa: F401
from app.services import credentials as cred  # noqa: E402

KEY = "k" * 48


@pytest.fixture
def env(app_env, monkeypatch):
    monkeypatch.setenv("CREDENTIAL_SIGNING_KEY", KEY)
    monkeypatch.setenv("PUBLIC_BASE_URL", "https://campus.example.test")
    from app.main import app
    from app.db import query, query_one
    sid = query_one("SELECT sp.id, sp.college_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    query("DELETE FROM skills WHERE student_id = $1", [sid["id"]])
    query("INSERT INTO skills (student_id, college_id, name, state, expires_at) VALUES ($1,$2,'Python','Verified','2999-01-01')", [sid["id"], sid["college_id"]])
    query("INSERT INTO skills (student_id, college_id, name, state) VALUES ($1,$2,'React','Claimed')", [sid["id"], sid["college_id"]])
    query("INSERT INTO skills (student_id, college_id, name, state, expires_at) VALUES ($1,$2,'Java','Verified','2001-01-01')", [sid["id"], sid["college_id"]])
    c = TestClient(app)
    ids = {r["name"]: r["id"] for r in __import__("app.db", fromlist=["query_all"]).query_all("SELECT id, name FROM skills WHERE student_id = $1", [sid["id"]])}
    return c, ids


def test_base58_and_did_roundtrip_and_jcs_order_independence():
    assert cred.b58decode(cred.b58encode(b"\0\0hello")) == b"\0\0hello"
    assert cred.jcs({"b": 1, "a": [2, {"d": 1, "c": 2}]}) == b'{"a":[2,{"c":2,"d":1}],"b":1}'


def test_signing_fails_closed_without_key(env, monkeypatch):
    c, ids = env
    monkeypatch.delenv("CREDENTIAL_SIGNING_KEY")
    r = c.post("/api/student/credentials", json={"skillId": ids["Python"]}, headers=headers(STUDENT))
    assert r.status_code == 503
    assert c.get("/api/public/credentials/status/1").status_code == 503


def test_only_verified_unexpired_own_skills_can_be_issued(env):
    c, ids = env
    h = headers(STUDENT)
    assert c.post("/api/student/credentials", json={"skillId": ids["React"]}, headers=h).status_code == 409
    assert "expired" in c.post("/api/student/credentials", json={"skillId": ids["Java"]}, headers=h).json()["error"]
    assert c.post("/api/student/credentials", json={"skillId": 999999}, headers=h).status_code == 404
    assert c.post("/api/student/credentials", json={}, headers=h).status_code == 400
    assert c.post("/api/student/credentials", json={"skillId": ids["Python"]}, headers=h).status_code == 200
    assert c.post("/api/student/credentials", json={"skillId": ids["Python"]}, headers=h).status_code == 409   # no duplicate valid credential


def test_issue_verify_tamper_and_revoke(env):
    c, ids = env
    h = headers(STUDENT)
    out = c.post("/api/student/credentials", json={"skillId": ids["Python"]}, headers=h).json()
    doc = out["credential"]
    assert doc["type"] == ["VerifiableCredential", "OpenBadgeCredential"]
    assert doc["credentialSubject"]["achievement"]["alignment"][0]["targetUrl"].startswith("http://data.europa.eu/esco/skill/")
    assert "@" not in json.dumps(doc["credentialSubject"]["identifier"])           # no raw email in the credential
    ok = c.post("/api/public/credentials/verify", json=doc).json()
    assert ok["signature"]["valid"] and ok["status"] == "valid" and ok["revocationChecked"]
    forged = json.loads(json.dumps(doc))
    forged["credentialSubject"]["achievement"]["name"] = "Quantum Physics"
    bad = c.post("/api/public/credentials/verify", json=forged).json()
    assert bad["status"] == "invalid" and not bad["signature"]["valid"]
    # another college cannot revoke it; the officer of the issuing college can
    assert c.post(f"/api/tnp/credentials/{out['id']}/revoke", json={"reason": "not mine to revoke"}, headers=headers(SPIT_ADMIN)).status_code == 404
    assert c.post(f"/api/tnp/credentials/{out['id']}/revoke", json={"reason": "no"}, headers=headers(VPP_TNP)).status_code == 400
    assert c.post(f"/api/tnp/credentials/{out['id']}/revoke", json={"reason": "Evidence was withdrawn"}, headers=headers(VPP_TNP)).status_code == 200
    after = c.post("/api/public/credentials/verify", json=doc).json()
    assert after["status"] == "revoked" and after["signature"]["valid"]
    # the published status list now has the bit set, and is itself validly signed
    sl = c.get("/api/public/credentials/status/1").json()
    assert cred.verify_document(sl)[0]
    assert cred.bit_is_set(sl["credentialSubject"]["encodedList"], int(doc["credentialStatus"]["statusListIndex"]))
    # a revoked credential can be re-issued (new id, new index)
    again = c.post("/api/student/credentials", json={"skillId": ids["Python"]}, headers=h)
    assert again.status_code == 200 and again.json()["id"] != out["id"]


def test_student_sees_only_own_and_download(env):
    c, ids = env
    h = headers(STUDENT)
    cid = c.post("/api/student/credentials", json={"skillId": ids["Python"]}, headers=h).json()["id"]
    assert c.get(f"/api/student/credentials/{cid}/download", headers=h).status_code == 200
    listing = c.get("/api/student/credentials", headers=h).json()
    py = next(s for s in listing["skills"] if s["name"] == "Python")
    assert py["alreadyIssued"] and not py["canIssue"]
    assert next(s for s in listing["skills"] if s["name"] == "React")["canIssue"] is False
    assert c.get("/api/student/credentials", headers=headers(VPP_TNP)).status_code == 403
    assert len(c.get("/api/tnp/credentials", headers=headers(VPP_TNP)).json()["credentials"]) == 1
    assert c.get("/api/tnp/credentials", headers=headers(SPIT_ADMIN)).json()["credentials"] == []


def test_verify_never_fetches_external_status_urls_and_rejects_oversize(env):
    c, ids = env
    doc = c.post("/api/student/credentials", json={"skillId": ids["Python"]}, headers=headers(STUDENT)).json()["credential"]
    foreign = json.loads(json.dumps(doc))
    foreign["id"] = "https://elsewhere.invalid/x"
    assert not c.post("/api/public/credentials/verify", json=foreign).json()["signature"]["valid"]     # altered => invalid, no fetch
    assert c.post("/api/public/credentials/verify", content=b"x" * 70000).status_code == 413
    assert c.post("/api/public/credentials/verify", content=b"not json").status_code == 400


def test_reconcile_revokes_when_skill_no_longer_verified(env):
    c, ids = env
    from app.db import query
    c.post("/api/student/credentials", json={"skillId": ids["Python"]}, headers=headers(STUDENT))
    query("UPDATE skills SET state = 'Claimed' WHERE id = $1", [ids["Python"]])
    assert c.post("/api/tnp/credentials/reconcile", headers=headers(VPP_TNP)).json()["revoked"] == 1


def test_taxonomy_coverage_and_officer_mappings_are_validated(env):
    c, ids = env
    h = headers(VPP_TNP)
    cov = c.get("/api/tnp/taxonomy/coverage", headers=h).json()
    by = {s["key"]: s for s in cov["skills"]}
    assert by["python"]["mapped"] and not by["react"]["mapped"]
    assert cov["unmapped"] >= 1 and cov["mapped"] + cov["unmapped"] == cov["total"]
    post = lambda **kw: c.post("/api/tnp/taxonomy/mappings", json={"skill": "React", "standard": "onet", "code": "15-1254.00", "label": "Web Developers",
                                                                   "relation": "close", "sourceNote": "O*NET-SOC 2019", **kw}, headers=h)
    assert post(code="bogus").status_code == 400
    assert post(sourceNote="").status_code == 400
    assert post(standard="esco", code="http://x").status_code == 400
    assert post().status_code == 200 and post().status_code == 409
    assert any(m["standard"] == "onet" for m in c.get("/api/tnp/taxonomy/coverage", headers=h).json()["skills"][0]["mappings"] + [m for s in c.get("/api/tnp/taxonomy/coverage", headers=h).json()["skills"] if s["key"] == "react" for m in s["mappings"]])
    assert c.post("/api/tnp/taxonomy/mappings", json={}, headers=headers(STUDENT)).status_code == 403


def test_builtin_map_uris_are_well_formed_and_aliases_resolve():
    data = json.loads(cred.MAP_PATH.read_text(encoding="utf-8"))
    assert all(v["uri"].startswith("http://data.europa.eu/esco/skill/") and v["relation"] in cred.RELATIONS for v in data["skills"].values())
    assert cred.skill_key("PostgreSQL ") == cred.skill_key("postgres") == "postgresql"
