"""ED-11: policies are versioned and configurable, reasons are explicit, and a stored decision can be reproduced."""
import json

import pytest

from test_admin_ops import app_env, headers, VPP_TNP, VPP_ADMIN, SPIT_ADMIN, STUDENT  # noqa: F401

P = "/api/tnp/policies"


def _make(c, **kw):
    body = {"name": "Core", "minCgpa": 6.0, "maxBacklogs": 2, "minVerifiedSkills": 0, "minMockScore": 0, "minReadiness": 40, "allowedBranches": []}
    body.update(kw)
    r = c.post(P, headers=headers(VPP_TNP), json=body)
    assert r.status_code == 201, r.text
    return r.json()


def test_policy_saves_every_rule_including_readiness_and_zero_values(app_env):
    p = _make(app_env, minCgpa=0, maxBacklogs=0, minReadiness=55)
    assert p["min_cgpa"] == 0 and p["max_backlogs"] == 0 and p["min_readiness"] == 55 and p["company_name"] == "Core" and p["versionLabel"] == "v1"
    assert p["rules"]["minReadiness"] == 55
    got = {x["id"]: x for x in app_env.get(P, headers=headers(VPP_TNP)).json()["items"]}
    assert got[p["id"]]["min_readiness"] == 55                         # the officer list no longer shows a blank readiness


def test_college_admin_form_route_now_works_and_versions(app_env):
    r = app_env.post("/api/college-admin/policies", headers=headers(VPP_ADMIN), json={"companyName": "Std", "minCgpa": 7, "maxBacklogs": 0, "minReadiness": 60})
    assert r.status_code == 201 and r.json()["min_readiness"] == 60
    r2 = app_env.post("/api/college-admin/policies", headers=headers(VPP_ADMIN), json={"id": r.json()["id"], "companyName": "Std", "minCgpa": 7.5, "changeNote": "Raised after review"})
    assert r2.status_code == 201 and r2.json()["versionNo"] == 2 and r2.json()["min_readiness"] == 60   # unchanged fields carry over


def test_values_are_validated(app_env):
    for bad in ({"minCgpa": 11}, {"minReadiness": 150}, {"maxBacklogs": -1}, {"minCgpa": "abc"}, {"allowedBranches": "CSE"}, {"name": ""}):
        assert app_env.post(P, headers=headers(VPP_TNP), json={"name": "X", **bad}).status_code == 400, bad


def test_revision_keeps_the_old_version_and_requires_a_reason(app_env):
    p = _make(app_env)
    h = headers(VPP_TNP)
    assert app_env.post(f"{P}/{p['id']}/revise", headers=h, json={"minCgpa": 8}).status_code == 400          # no reason
    r = app_env.post(f"{P}/{p['id']}/revise", headers=h, json={"minCgpa": 8, "changeNote": "Company raised the bar"})
    assert r.status_code == 201
    v2 = r.json()
    assert v2["versionNo"] == 2 and v2["version"] == "v2" and v2["min_cgpa"] == 8 and v2["policyKey"] == p["policyKey"] and v2["max_backlogs"] == 2
    hist = app_env.get(f"{P}/{p['id']}/history", headers=h).json()["items"]
    assert [x["versionNo"] for x in hist] == [1, 2] and hist[0]["status"] == "superseded" and hist[0]["min_cgpa"] == 6.0   # v1 is intact
    again = app_env.post(f"{P}/{p['id']}/revise", headers=h, json={"minCgpa": 9, "changeNote": "Again from the old one"})
    assert again.status_code == 409 and "v2" in again.json()["error"]
    from app.db import query_one
    a = query_one("SELECT details_json FROM audit_logs WHERE action = 'ELIGIBILITY_POLICY_REVISED' ORDER BY id DESC LIMIT 1")
    d = json.loads(a["details_json"])
    assert d["before"]["minCgpa"] == 6.0 and d["after"]["minCgpa"] == 8 and d["changed"] == ["minCgpa"] and d["reason"] == "Company raised the bar"


def test_other_colleges_cannot_see_or_revise_a_policy(app_env):
    p = _make(app_env)
    assert app_env.post(f"{P}/{p['id']}/revise", headers=headers(SPIT_ADMIN), json={"minCgpa": 1, "changeNote": "not yours"}).status_code == 404
    assert app_env.get(f"{P}/{p['id']}/history", headers=headers(SPIT_ADMIN)).status_code == 404


def test_preview_shows_who_flips_without_saving(app_env):
    p = _make(app_env, minCgpa=0, minReadiness=0)
    h = headers(VPP_TNP)
    out = app_env.post(f"{P}/preview", headers=h, json={"policyId": p["id"], "minCgpa": 9.9}).json()
    assert out["eligibleAfter"] <= out["eligibleNow"] and out["students"] >= 10
    assert out["becomeIneligible"] and all(f["failedRules"] for f in out["becomeIneligible"]) and not out["becomeEligible"]
    assert len(app_env.get(f"{P}/{p['id']}/history", headers=h).json()["items"]) == 1                      # nothing saved


def _drive(cid, pid, name="PolCo"):
    from app.db import query_one
    return query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status, eligibility_policy_id) VALUES ($1,$2,'SDE','2099-05-01','approved',$3) RETURNING id", [cid, name, pid])["id"]


def test_a_new_version_changes_the_outcome_only_for_drives_that_adopt_it(app_env):
    from app.db import query_one
    me = query_one("SELECT sp.id, sp.college_id, sp.cgpa FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    p1 = _make(app_env, minCgpa=0, minReadiness=0, maxBacklogs=50)
    d = _drive(me["college_id"], p1["id"])
    st, off = headers(STUDENT), headers(VPP_TNP)
    first = app_env.post(f"/api/student/drives/{d}/register", headers=st).json()
    assert first["registered"] is True and first["policyVersion"] == "v1"
    v2 = app_env.post(f"{P}/{p1['id']}/revise", headers=off, json={"minCgpa": 9.99, "changeNote": "Tighten for next round"}).json()
    assert query_one("SELECT eligibility_policy_id AS p FROM drives WHERE id = $1", [d])["p"] == p1["id"]       # the drive stays on v1
    moved = app_env.post(f"{P.replace('policies','drives')}/{d}/adopt-policy", headers=off, json={"reason": "Use the tighter rules"}).json()
    assert moved["changed"] is True and moved["policy"]["id"] == v2["id"]
    assert any(x["studentId"] == me["id"] for x in moved["registeredButNowFailing"])                           # flagged, not silently removed
    assert query_one("SELECT stage FROM drive_applications WHERE drive_id = $1 AND student_id = $2", [d, me["id"]])["stage"] == "Registered"
    a = query_one("SELECT details_json FROM audit_logs WHERE action = 'DRIVE_POLICY_VERSION_CHANGED' ORDER BY id DESC LIMIT 1")
    assert json.loads(a["details_json"])["to"]["version"] == "v2"


def test_new_drive_with_an_old_policy_id_starts_on_the_current_version(app_env):
    p1 = _make(app_env)
    v2 = app_env.post(f"{P}/{p1['id']}/revise", headers=headers(VPP_TNP), json={"minCgpa": 7, "changeNote": "Update before drive"}).json()
    r = app_env.post("/api/tnp/drives", headers=headers(VPP_TNP), json={"companyName": "VerCo", "roleTitle": "SDE", "driveDate": "2099-06-01", "room": "R9", "policyId": p1["id"], "mustHaveSkills": []})
    assert r.status_code == 201 and r.json()["eligibility_policy_id"] == v2["id"]
    assert app_env.post("/api/tnp/drives", headers=headers(VPP_TNP), json={"companyName": "X", "roleTitle": "SDE", "driveDate": "2099-06-02", "room": "R8", "policyId": 99999}).status_code == 404


def test_a_stored_decision_replays_to_the_same_result_and_tampering_is_caught(app_env):
    from app.db import query_one, query
    me = query_one("SELECT sp.id, sp.college_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    p1 = _make(app_env, minCgpa=0, minReadiness=0, maxBacklogs=50)
    d = _drive(me["college_id"], p1["id"], "ReplayCo")
    app_env.post(f"/api/student/drives/{d}/register", headers=headers(STUDENT))
    off = headers(VPP_TNP)
    rows = app_env.get(f"/api/tnp/eligibility/decisions?driveId={d}", headers=off).json()["items"]
    assert rows and rows[0]["hasSnapshot"] and rows[0]["policyId"] == p1["id"]
    rep = app_env.get(f"/api/tnp/eligibility/decisions/{rows[0]['id']}/replay", headers=off).json()
    assert rep["reproducible"] is True and rep["inputSnapshot"]["policyId"] == p1["id"] and rep["replayedEligible"] is True
    app_env.post(f"{P}/{p1['id']}/revise", headers=off, json={"minCgpa": 9.99, "changeNote": "Much stricter"})   # a new version does not disturb the old decision
    assert app_env.get(f"/api/tnp/eligibility/decisions/{rows[0]['id']}/replay", headers=off).json()["reproducible"] is True
    query("UPDATE eligibility_policies SET min_cgpa = 9.99 WHERE id = $1", [p1["id"]])                              # someone edits the stored rules in place
    assert app_env.get(f"/api/tnp/eligibility/decisions/{rows[0]['id']}/replay", headers=off).json()["reproducible"] is False
    assert app_env.get(f"/api/tnp/eligibility/decisions/{rows[0]['id']}/replay", headers=headers(SPIT_ADMIN)).status_code == 404
