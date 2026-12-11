"""ED-03: skills move between states only by the allowed routes, confidence and expiry follow the state, and every surface says the same thing."""
import json
from datetime import date, timedelta

import pytest

from test_mentor_portal import client, h, ok, sid_of, MENTOR, TNP  # noqa: F401

S5 = "student05@example.test"


def _skill(sid, name, state="Claimed", **kw):
    from app.db import query, query_one
    query("DELETE FROM skills WHERE student_id = $1 AND name = $2", [sid, name])
    cols = {"state": state, "source": "Self-declared", "confidence": 40, "explanation": "Claimed by student. Attach proof to verify.", **kw}
    keys = list(cols)
    return query_one(f"INSERT INTO skills (student_id, college_id, name, {', '.join(keys)}) VALUES ($1, 1, $2, {', '.join('$' + str(i + 3) for i in range(len(keys)))}) RETURNING *",
                     [sid, name] + [cols[k] for k in keys])


def _evidence(sid, title, skills, status="Pending", suggestion="Submitted by student; awaiting T&P / Mentor verification."):
    from app.db import query_one
    return query_one("INSERT INTO evidence_items (student_id, college_id, type, title, linked_skills_json, status, ai_suggestion) VALUES ($1,1,'certificate',$2,$3,$4,$5) RETURNING id",
                     [sid, title, json.dumps(skills), status, suggestion])["id"]


def _row(sid, name):
    from app.db import query_one
    return query_one("SELECT * FROM skills WHERE student_id = $1 AND name = $2", [sid, name])


def test_verification_sets_state_confidence_expiry_and_a_consistent_message(client):
    from app.db import query_one
    sid = sid_of(S5)
    _skill(sid, "Zig", "Evidence-linked", explanation="Evidence submitted; awaiting officer or mentor verification.")
    ev = _evidence(sid, "Zig certificate", ["Zig"])
    ok(client.post(f"/api/tnp/evidence/{ev}/decide", headers=h(TNP), json={"decision": "Verified", "note": "Checked the original."}))
    sk = _row(sid, "Zig")
    assert (sk["state"], sk["confidence"]) == ("Verified", 90) and sk["verified_by"] and sk["verified_at"]
    months = (date.fromisoformat(str(sk["expires_at"])[:10]) - date.today()).days
    assert 360 <= months <= 372                                                 # validity comes from the date of verification, not a fixed calendar date
    assert "awaiting" not in (sk["explanation"] or "").lower() and "Verified by" in sk["explanation"]
    assert "awaiting" not in query_one("SELECT ai_suggestion FROM evidence_items WHERE id = $1", [ev])["ai_suggestion"].lower()
    # the student's own skill views carry the same wording
    mine = json.dumps(ok(client.get("/api/student/skills/analysis", headers=h(S5))))
    assert "Zig" in mine and "Evidence submitted; awaiting officer or mentor verification." not in mine


def test_validity_is_configurable(client, monkeypatch):
    monkeypatch.setenv("SKILL_VALIDITY_MONTHS", "6")
    sid = sid_of(S5)
    _skill(sid, "Nim", "Evidence-linked")
    ok(client.post(f"/api/tnp/evidence/{_evidence(sid, 'Nim cert', ['Nim'])}/decide", headers=h(TNP), json={"decision": "Verified"}))
    days = (date.fromisoformat(str(_row(sid, "Nim")["expires_at"])[:10]) - date.today()).days
    assert 170 <= days <= 190


def test_rejected_evidence_sends_the_skill_back_to_claimed_unless_other_proof_remains(client):
    sid = sid_of(S5)
    _skill(sid, "Lua", "Evidence-linked")
    only = _evidence(sid, "Lua notes", ["Lua"])
    ok(client.post(f"/api/tnp/evidence/{only}/decide", headers=h(TNP), json={"decision": "Rejected", "note": "Not related."}))
    sk = _row(sid, "Lua")
    assert (sk["state"], sk["confidence"]) == ("Claimed", 40) and sk["expires_at"] is None and sk["verified_by"] is None and "rejected" in sk["explanation"].lower()
    # two pieces of proof: rejecting one later must not undo the other
    _skill(sid, "Elixir", "Evidence-linked")
    a, b = _evidence(sid, "Elixir A", ["Elixir"]), _evidence(sid, "Elixir B", ["Elixir"])
    ok(client.post(f"/api/tnp/evidence/{a}/decide", headers=h(TNP), json={"decision": "Verified"}))
    ok(client.post(f"/api/tnp/evidence/{b}/decide", headers=h(TNP), json={"decision": "Verified"}))
    ok(client.post(f"/api/tnp/evidence/{a}/decide", headers=h(TNP), json={"decision": "Rejected", "note": "Wrong file uploaded."}))
    assert _row(sid, "Elixir")["state"] == "Verified"
    ok(client.post(f"/api/tnp/evidence/{b}/decide", headers=h(TNP), json={"decision": "Needs Info", "note": "Unreadable scan."}))
    assert _row(sid, "Elixir")["state"] == "Claimed"                            # the last proof went, so the verification goes


def test_nothing_reaches_verified_without_proof(client):
    sid = sid_of(S5)
    sk = _skill(sid, "Haskell", "Claimed")
    assert client.post("/api/student/skills", headers=h(S5), json={"name": "Erlang", "state": "Verified", "confidence": 100}).status_code == 201
    new = _row(sid, "Erlang")
    assert (new["state"], new["confidence"]) == ("Claimed", 40)                 # a student cannot choose their own state
    from app.db import query_one
    req = query_one("INSERT INTO mentor_requests (student_id, college_id, request_type, title, status, skill_id, skill_name, practical_status) VALUES ($1,1,'attestation','Haskell attestation','pending',$2,'Haskell','none') RETURNING id", [sid, sk["id"]])["id"]
    r = client.post(f"/api/mentor/requests/{req}/decision", headers=h(MENTOR), json={"decision": "approve", "proficiencyLevel": "Intermediate"})
    assert r.status_code == 422 and "no proof" in r.text.lower()
    assert _row(sid, "Haskell")["state"] == "Claimed"
    ok(client.post(f"/api/mentor/requests/{req}/decision", headers=h(MENTOR), json={"decision": "approve", "proficiencyLevel": "Intermediate", "observations": "Wrote a parser live in front of me."}))
    assert _row(sid, "Haskell")["state"] == "Verified"


def test_a_lapsed_verification_expires_and_the_student_is_told_once(client):
    from app.db import query_all
    from app.services import skill_lifecycle as sl
    sid = sid_of(S5)
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    _skill(sid, "Scala", "Verified", expires_at=yesterday, confidence=90, verified_by="X", verified_at="2025-01-01")
    _skill(sid, "Rust", "Verified", expires_at=(date.today() + timedelta(days=10)).isoformat(), confidence=90, verified_by="X", verified_at="2026-01-01")
    _skill(sid, "Go", "Verified", expires_at=(date.today() + timedelta(days=200)).isoformat(), confidence=90, verified_by="X", verified_at="2026-01-01")
    assert sl.expire_due() >= 1 and sl.expire_due() == 0                        # second sweep finds nothing new
    assert _row(sid, "Scala")["state"] == "Expired" and "expired on" in _row(sid, "Scala")["explanation"]
    assert _row(sid, "Rust")["state"] == "Verified" and _row(sid, "Go")["state"] == "Verified"
    assert sl.warn_expiring() >= 1 and sl.warn_expiring() == 0                  # one reminder, not one per sweep
    titles = [n["title"] for n in ok(client.get("/api/student/notifications", headers=h(S5)))["items"]]
    assert titles.count("Skill expired: Scala") == 1 and "Skill expiring soon: Rust" in titles and not any("Go" == t.split(": ")[-1] for t in titles if "expir" in t)


def test_expired_skills_can_be_reverified_but_only_with_live_evidence(client):
    sid = sid_of(S5)
    sk = _skill(sid, "Swift", "Expired", expires_at="2020-01-01", explanation="Verification expired on 2020-01-01.")
    assert client.post(f"/api/student/skills/{sk['id']}/reverify", headers=h(S5)).status_code == 400            # nothing attached
    _evidence(sid, "Swift old cert", ["Swift"], status="Rejected")
    assert client.post(f"/api/student/skills/{sk['id']}/reverify", headers=h(S5)).status_code == 400            # rejected proof does not count
    ev = _evidence(sid, "Swift new cert", ["Swift"])
    ok(client.post(f"/api/student/skills/{sk['id']}/reverify", headers=h(S5)))
    assert _row(sid, "Swift")["state"] == "Evidence-linked"
    ok(client.post(f"/api/tnp/evidence/{ev}/decide", headers=h(TNP), json={"decision": "Verified"}))
    sw = _row(sid, "Swift")
    assert sw["state"] == "Verified" and str(sw["expires_at"])[:10] > date.today().isoformat() and "Verified by" in sw["explanation"]
