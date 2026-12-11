"""ED-05: each target company's gap is built from the student's own proven skills and the company's current published requirements."""
import json
from datetime import date, timedelta

import pytest

from test_mentor_portal import client, h, ok, sid_of  # noqa: F401

A, B = "student01@example.test", "student05@example.test"


def _drive(company, must, college=1, pref=(), when=None, status="approved", policy=None):
    from app.db import query_one
    return query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status, must_have_skills_json, preferred_skills_json, jd_version, eligibility_policy_id) VALUES ($1,$2,'SDE',$3,$4,$5,$6,'v3.0',$7) RETURNING id",
                     [college, company, when or (date.today() + timedelta(days=20)).isoformat(), status, json.dumps(list(must)), json.dumps(list(pref)), policy])["id"]


def _skill(sid, name, state, expires=None, by="Officer"):
    from app.db import query
    query("DELETE FROM skills WHERE student_id = $1 AND name = $2", [sid, name])
    query("INSERT INTO skills (student_id, college_id, name, state, source, confidence, verified_by, expires_at) VALUES ($1,1,$2,$3,'x',80,$4,$5)", [sid, name, state, by, expires])


def _gap(client, who, company):
    return next(i for i in ok(client.get("/api/student/target-companies", headers=h(who)))["items"] if i["company"].lower() == company.lower())


def test_gap_uses_only_this_students_own_proven_skills(client):
    sa, sb = sid_of(A), sid_of(B)
    for s in (sa, sb):
        for n in ("Rustz", "Gleam", "Odin", "Vlang", "Crystal"):
            from app.db import query
            query("DELETE FROM skills WHERE student_id = $1 AND name = $2", [s, n])
    _drive("GapCo", ["Rustz", "Gleam", "Odin", "Vlang", "Crystal"], pref=["Zigz"])
    _skill(sa, "Rustz", "Verified", expires="2099-01-01")
    _skill(sa, "Gleam", "Evidence-linked")
    _skill(sa, "Odin", "Claimed")
    _skill(sa, "Vlang", "Verified", expires="2020-01-01")            # lapsed, but not yet swept
    _skill(sb, "Crystal", "Verified", expires="2099-01-01")           # someone else's proof must never count for A
    for who in (A, B):
        ok(client.post("/api/student/target-companies", headers=h(who), json={"companyName": "gapco"}), 201)
    ga, gb = _gap(client, A, "gapco"), _gap(client, B, "gapco")
    by = {m["skill"]: m["status"] for m in ga["mustHave"]}
    assert by == {"Rustz": "met", "Gleam": "awaiting_verification", "Odin": "claimed_only", "Vlang": "expired", "Crystal": "missing"}
    assert (ga["mustHaveMet"], ga["mustHaveTotal"], ga["readyPct"]) == (1, 5, 20) and set(ga["gaps"]) == {"Gleam", "Odin", "Vlang", "Crystal"}
    assert {m["skill"]: m["status"] for m in gb["mustHave"]}["Crystal"] == "met" and {m["skill"]: m["status"] for m in gb["mustHave"]}["Rustz"] == "missing"
    assert ga["basis"]["studentId"] == sa and gb["basis"]["studentId"] == sb
    assert ga["requirementVersion"]["jdVersion"] == "v3.0" and ga["role"] == "SDE"


def test_the_gap_follows_the_current_requirements_and_the_eligibility_check_agrees(client):
    sa = sid_of(A)
    _skill(sa, "Nixx", "Verified", expires="2099-01-01")
    d = _drive("ChangeCo", ["Nixx"])
    ok(client.post("/api/student/target-companies", headers=h(A), json={"companyName": "ChangeCo"}), 201)
    assert _gap(client, A, "ChangeCo")["gaps"] == []
    from app.db import query
    query("UPDATE drives SET must_have_skills_json = $1, jd_version = 'v4.0' WHERE id = $2", [json.dumps(["Nixx", "Pony"]), d])        # the company changes its requirements
    g = _gap(client, A, "ChangeCo")
    assert g["gaps"] == ["Pony"] and g["requirementVersion"]["jdVersion"] == "v4.0"
    drive = next(x for x in ok(client.get("/api/student/placements", headers=h(A)))["drives"] if x["id"] == d)
    must_rules = {r["rule"]: r["passed"] for r in drive["rules"] if r["rule"].startswith("Must-Have")}
    assert must_rules == {"Must-Have: Nixx (Verified)": True, "Must-Have: Pony (Verified)": False}      # one profile, one answer in both places


def test_no_current_requirements_means_no_gap_not_an_invented_one(client):
    ok(client.post("/api/student/target-companies", headers=h(A), json={"companyName": "GhostCorp"}), 201)
    g = _gap(client, A, "GhostCorp")
    assert g["hasRequirements"] is False and "No current requirements" in g["reason"] and g["mustHave"] == [] and "gaps" not in g
    _drive("GhostCorp", ["X1"], when=(date.today() - timedelta(days=5)).isoformat())                  # already held
    _drive("GhostCorp", ["X2"], status="pending_tnp")                                                  # not approved
    _drive("GhostCorp", ["X3"], college=2)                                                             # another college's drive
    assert _gap(client, A, "GhostCorp")["hasRequirements"] is False


def test_list_management_is_validated_private_and_capped(client):
    for bad in ("", "x", "y" * 200):
        assert client.post("/api/student/target-companies", headers=h(A), json={"companyName": bad}).status_code == 400
    ok(client.post("/api/student/target-companies", headers=h(A), json={"companyName": "Dupe Inc"}), 201)
    assert client.post("/api/student/target-companies", headers=h(A), json={"companyName": "  dupe   INC "}).status_code == 409
    tid = _gap(client, A, "Dupe Inc")["id"]
    assert client.delete(f"/api/student/target-companies/{tid}", headers=h(B)).status_code == 404       # not theirs
    assert all(i["company"] != "Dupe Inc" for i in ok(client.get("/api/student/target-companies", headers=h(B)))["items"])
    for i in range(12):
        r = client.post("/api/student/target-companies", headers=h(A), json={"companyName": f"Cap Co {i}"})
        if r.status_code == 409:
            break
    assert r.status_code == 409 and "up to 10" in r.text
    ok(client.delete(f"/api/student/target-companies/{tid}", headers=h(A)))
