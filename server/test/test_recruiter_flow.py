"""ED-28: requirement -> approval -> shortlist -> interview -> offer, with the matching role views, notifications, audit and consent."""
import json

import pytest

from test_admin_ops import app_env, headers, VPP_TNP, VPP_ADMIN, STUDENT, RECRUITER, SPIT_ADMIN  # noqa: F401


@pytest.fixture()
def env(app_env):
    from app.db import query, query_one
    cid = query_one("SELECT college_id AS c FROM users WHERE email = $1", [VPP_TNP])["c"]
    me = query_one("SELECT sp.id, u.id AS uid FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    query("DELETE FROM drive_applications WHERE student_id = $1", [me["id"]])
    query("UPDATE student_profiles SET placement_status = 'unplaced', placed_company = NULL, placed_package_lpa = 0, consent_json = $1 WHERE id = $2",
          [json.dumps({"recruiterVisible": True}), me["id"]])
    return app_env, cid, me


BODY = {"companyName": "FlowCo", "roleTitle": "SDE", "driveDate": "2099-06-01", "packageLpa": 14, "mustHaveSkills": ["Python"]}


def notes(uid):
    from app.db import query_all
    return [n["title"] for n in query_all("SELECT title FROM notifications WHERE user_id = $1 ORDER BY id", [uid])]


def test_requirement_needs_real_values_and_reaches_the_officer(env):
    from app.db import query_one
    c, cid, me = env
    rec = headers(RECRUITER)
    for bad in ({**BODY, "companyName": ""}, {**BODY, "roleTitle": None}, {**BODY, "driveDate": ""}, {**BODY, "driveDate": "tomorrow"}, {**BODY, "packageLpa": "lots"},
                {**BODY, "packageLpa": 9999}, {**BODY, "mustHaveSkills": "Python"}):
        assert c.post("/api/recruiter/requirements", headers=rec, json=bad).status_code == 400, bad
    r = c.post("/api/recruiter/requirements", headers=rec, json=BODY)
    assert r.status_code == 201, r.text
    d = r.json()["drive"]
    assert (d["company_name"], d["role_title"], d["status"]) == ("FlowCo", "SDE", "pending_tnp")
    officer = query_one("SELECT id FROM users WHERE email = $1", [VPP_TNP])["id"]
    assert any("FlowCo" in t for t in notes(officer))


def test_approve_and_decline_tell_the_recruiter_and_are_audited(env):
    from app.db import query_all, query_one
    c, cid, me = env
    rec, off = headers(RECRUITER), headers(VPP_TNP)
    rid = query_one("SELECT id FROM users WHERE email = $1", [RECRUITER])["id"]
    d1 = c.post("/api/recruiter/requirements", headers=rec, json=BODY).json()["drive"]["id"]
    d2 = c.post("/api/recruiter/requirements", headers=rec, json={**BODY, "companyName": "NopeCo"}).json()["drive"]["id"]
    assert c.post(f"/api/tnp/drives/{d1}/approve", headers=rec).status_code == 403          # a recruiter cannot approve their own
    assert c.post(f"/api/tnp/drives/{d1}/approve", headers=off).status_code == 200
    assert c.post(f"/api/tnp/drives/{d1}/approve", headers=off).status_code == 409
    assert c.post(f"/api/tnp/drives/{d2}/reject", headers=off, json={"reason": "no"}).status_code == 400
    assert c.post(f"/api/tnp/drives/{d2}/reject", headers=headers(SPIT_ADMIN), json={"reason": "Not our college."}).status_code in (403, 404)
    assert c.post(f"/api/tnp/drives/{d2}/reject", headers=off, json={"reason": "Package below our floor."}).status_code == 200
    assert query_one("SELECT status FROM drives WHERE id = $1", [d2])["status"] == "rejected"
    assert c.post(f"/api/tnp/drives/{d2}/approve", headers=off).status_code == 409
    t = notes(rid)
    assert any("approved" in x and "FlowCo" in x for x in t) and any("declined" in x and "NopeCo" in x for x in t)
    actions = {r["action"] for r in query_all("SELECT action FROM audit_logs")}
    assert {"DRIVE_REQUIREMENT_SUBMITTED", "DRIVE_APPROVED", "DRIVE_REJECTED"} <= actions


def test_shortlist_to_offer_matches_every_role_view_with_notification_and_audit(env):
    from app.db import query, query_all, query_one
    c, cid, me = env
    rec, off, stu = headers(RECRUITER), headers(VPP_TNP), headers(STUDENT)
    rid = query_one("SELECT id FROM users WHERE email = $1", [RECRUITER])["id"]
    drive = c.post("/api/recruiter/requirements", headers=rec, json=BODY).json()["drive"]["id"]
    c.post(f"/api/tnp/drives/{drive}/approve", headers=off)
    app = query_one("INSERT INTO drive_applications (drive_id, student_id, college_id, stage) VALUES ($1,$2,$3,'Registered') RETURNING id", [drive, me["id"], cid])["id"]
    assert c.post("/api/recruiter/shortlist", headers=rec, json={"studentId": me["id"], "driveId": drive}).status_code == 201
    assert c.post(f"/api/recruiter/interviews/{app}/feedback", headers=rec, json={"stage": "Interviewing", "feedback": "x" * 2001}).status_code == 400
    assert c.post(f"/api/recruiter/interviews/{app}/feedback", headers=rec, json={"stage": "Interviewing", "feedback": "Strong fundamentals."}).status_code == 200
    assert c.post(f"/api/recruiter/interviews/{app}/feedback", headers=rec, json={"stage": "Interviewing"}).status_code == 200      # same stage again: no second notice
    assert c.post(f"/api/recruiter/interviews/{app}/feedback", headers=rec, json={"stage": "Offered", "offerPackageLpa": 15, "offerStatus": "Extended"}).status_code == 200
    # the recruiter, the officer and the student all see the same stage and package
    ws = c.get("/api/recruiter/workspace", headers=rec).json()
    iv = next(x for x in ws["interviews"] if x["id"] == app)
    assert (iv["stage"], iv["offer_package_lpa"]) == ("Offered", 15.0) and iv["interview_feedback"] == "Strong fundamentals."
    sp = query_one("SELECT placement_status, placed_company, placed_package_lpa FROM student_profiles WHERE id = $1", [me["id"]])
    assert sp == {"placement_status": "placed", "placed_company": "FlowCo", "placed_package_lpa": 15.0}
    t = notes(me["uid"])
    assert sum("Interviewing" in x or "FlowCo" in x for x in t) == 2 or sum("FlowCo" in x for x in t) == 2        # one per real change, none for the repeat
    msgs = [n["message"] for n in query_all("SELECT message FROM notifications WHERE user_id = $1", [me["uid"]])]
    assert any("Offered" in m and "15" in m for m in msgs)
    assert [r["to_stage"] for r in query_all("SELECT to_stage FROM application_stage_events WHERE application_id = $1 ORDER BY id", [app])] == ["Interviewing", "Offered"]
    assert "INTERVIEW_OUTCOME_RECORDED" in {r["action"] for r in query_all("SELECT action FROM audit_logs")}


def test_withdrawn_consent_stops_recruiter_updates_and_hides_the_student(env):
    from app.db import query, query_one
    c, cid, me = env
    rec, off = headers(RECRUITER), headers(VPP_TNP)
    drive = c.post("/api/recruiter/requirements", headers=rec, json=BODY).json()["drive"]["id"]
    c.post(f"/api/tnp/drives/{drive}/approve", headers=off)
    app = query_one("INSERT INTO drive_applications (drive_id, student_id, college_id, stage) VALUES ($1,$2,$3,'Shortlisted') RETURNING id", [drive, me["id"], cid])["id"]
    assert any(x["id"] == app for x in c.get("/api/recruiter/workspace", headers=rec).json()["interviews"])
    query("UPDATE student_profiles SET consent_json = $1 WHERE id = $2", [json.dumps({"recruiterVisible": False}), me["id"]])
    assert not any(x["id"] == app for x in c.get("/api/recruiter/workspace", headers=rec).json()["interviews"])
    assert c.post(f"/api/recruiter/interviews/{app}/feedback", headers=rec, json={"stage": "Offered"}).status_code == 403
    assert c.post("/api/recruiter/shortlist", headers=rec, json={"studentId": me["id"]}).status_code == 403
    assert c.post(f"/api/recruiter/interviews/{app}/feedback", headers=off, json={"stage": "Interviewing"}).status_code == 200      # the college's officer is unaffected
    assert query_one("SELECT stage FROM drive_applications WHERE id = $1", [app])["stage"] == "Interviewing"


def test_a_recruiter_never_sees_another_recruiters_requirements(env):
    from app.db import query, query_one
    c, cid, me = env
    other = query_one("SELECT id FROM users WHERE college_id = $1 AND role = 'recruiter' AND email <> $2 LIMIT 1", [cid, RECRUITER])
    other_id = other["id"] if other else None
    secret = query_one("INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, status) VALUES ($1,$2,'RivalCo','Secret','2099-01-01','pending_tnp') RETURNING id", [cid, other_id or 0])["id"]
    mine = c.post("/api/recruiter/requirements", headers=headers(RECRUITER), json=BODY).json()["drive"]["id"]
    ids = {d["id"] for d in c.get("/api/recruiter/workspace", headers=headers(RECRUITER)).json()["drives"]}
    assert mine in ids and secret not in ids
    assert secret in {d["id"] for d in c.get("/api/recruiter/workspace", headers=headers(VPP_TNP)).json()["drives"]}      # officers still see all
