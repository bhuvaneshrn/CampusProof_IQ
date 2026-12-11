"""ED-12: an appeal's audit names the appeal, the contested decision, the policy version and the inputs; accepting it leaves a consistent registration."""
import json

import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, VPP_TNP, SPIT_ADMIN, STUDENT  # noqa: F401


@pytest.fixture
def env(app_env):
    from app.main import app
    from app.db import query_one
    me = query_one("SELECT sp.id, sp.college_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    pol = query_one("INSERT INTO eligibility_policies (college_id, name, version, version_no, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills, min_mock_score) "
                    "VALUES ($1,'Strict','v3',3,9.9,0,'[]',0,0) RETURNING id", [me["college_id"]])["id"]
    mk = lambda co, day, p=None, **kw: query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status, eligibility_policy_id) VALUES ($1,$2,'SDE',$3,'approved',$4) RETURNING id",
                                                [me["college_id"], co, day, p])["id"]
    return TestClient(app), me, mk("StrictCo", "2099-03-01", pol), mk("StrictToo", "2099-03-02", pol), pol


def _appeal(c, drive, text="The CGPA used for this check was out of date."):
    r = c.post("/api/student/appeals", headers=headers(STUDENT), json={"driveId": drive, "reason": text})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _last(action):
    from app.db import query_one
    return json.loads(query_one("SELECT details_json FROM audit_logs WHERE action = $1 ORDER BY id DESC LIMIT 1", [action])["details_json"])


def test_raising_an_appeal_records_the_decision_policy_and_inputs(env):
    c, me, d, _, pol = env
    c.post(f"/api/student/drives/{d}/register", headers=headers(STUDENT))                  # the adverse decision being contested
    aid = _appeal(c, d)
    det = _last("APPEAL_RAISED")
    ctx = det["decision"]
    assert det["appealId"] == aid and det["studentId"] == me["id"] and det["driveId"] == d
    assert ctx["policyId"] == pol and ctx["policyVersion"] == "v3" and ctx["decisionEligible"] is False and ctx["failedRules"]
    assert ctx["snapshotRecorded"] and ctx["inputSnapshot"]["policyId"] == pol and "cgpa" in ctx["inputSnapshot"]


def test_accepting_an_eligibility_appeal_registers_the_student_and_settles_the_review_item(env):
    c, me, d, _, _ = env
    st, off = headers(STUDENT), headers(VPP_TNP)
    assert c.post(f"/api/student/drives/{d}/register", headers=st).json()["registered"] is False
    aid = _appeal(c, d)
    r = c.post(f"/api/tnp/appeals/{aid}/decide", headers=off, json={"status": "accepted", "officerReason": "Records were corrected, so the student qualifies."})
    assert r.status_code == 200 and r.json()["registration"]["registered"] is True
    from app.db import query_one
    app_row = query_one("SELECT stage, eligible FROM drive_applications WHERE drive_id = $1 AND student_id = $2", [d, me["id"]])
    assert app_row["stage"] == "Registered"
    assert query_one("SELECT COUNT(*) AS n FROM agent_actions WHERE agent = 'eligibility' AND subject_id = $1 AND student_id = $2 AND status = 'pending_review'", [str(d), me["id"]])["n"] == 0
    det = _last("APPEAL_ACCEPTED")
    assert det["decision"]["policyVersion"] == "v3" and det["ruleSnapshot"]["policyId"] and det["registration"]["registered"] is True and det["appealId"] == aid
    assert _last("DRIVE_REGISTERED_BY_APPEAL")["appealId"] == aid
    assert c.post(f"/api/tnp/appeals/{aid}/decide", headers=off, json={"status": "rejected", "officerReason": "second thoughts"}).status_code == 409


def test_rejecting_an_appeal_does_not_register(env):
    c, me, d, _, _ = env
    c.post(f"/api/student/drives/{d}/register", headers=headers(STUDENT))
    aid = _appeal(c, d)
    r = c.post(f"/api/tnp/appeals/{aid}/decide", headers=headers(VPP_TNP), json={"status": "rejected", "officerReason": "The record is correct as it stands."})
    assert r.status_code == 200 and r.json()["registration"] is None
    from app.db import query_one
    assert query_one("SELECT id FROM drive_applications WHERE drive_id = $1 AND student_id = $2", [d, me["id"]]) is None
    assert _last("APPEAL_REJECTED")["decision"]["policyVersion"] == "v3"


def test_override_branch_closes_the_open_appeal_so_the_states_agree(env):
    c, me, _, d2, _ = env
    st, off = headers(STUDENT), headers(VPP_TNP)
    c.post(f"/api/student/drives/{d2}/register", headers=st)
    aid = _appeal(c, d2)
    item = next(a for a in c.get("/api/tnp/agent-actions?status=pending_review", headers=off).json()["actions"] if a["subjectId"] == str(d2))
    assert c.post(f"/api/tnp/agent-actions/{item['id']}/override", headers=off, json={"reason": "Exception approved by the head of placements."}).status_code == 200
    from app.db import query_one
    ap = query_one("SELECT status, officer_reason FROM appeals WHERE id = $1", [aid])
    assert ap["status"] == "accepted" and "override" in ap["officer_reason"]
    assert query_one("SELECT stage FROM drive_applications WHERE drive_id = $1 AND student_id = $2", [d2, me["id"]])["stage"] == "Registered"
    assert _last("APPEAL_ACCEPTED")["via"] == "eligibility_override"


def test_accepting_after_registration_closed_is_honest_about_not_registering(env):
    c, me, _, _, _ = env
    from app.db import query_one
    old = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status) VALUES ($1,'GoneCo','SDE','2020-01-01','approved') RETURNING id", [me["college_id"]])["id"]
    aid = _appeal(c, old)
    r = c.post(f"/api/tnp/appeals/{aid}/decide", headers=headers(VPP_TNP), json={"status": "accepted", "officerReason": "Fair point about the earlier mistake."}).json()
    assert r["registration"]["registered"] is False and "closed" in r["registration"]["note"]
    assert query_one("SELECT id FROM drive_applications WHERE drive_id = $1 AND student_id = $2", [old, me["id"]]) is None


def test_other_colleges_cannot_decide_it(env):
    c, _, d, _, _ = env
    aid = _appeal(c, d)
    assert c.post(f"/api/tnp/appeals/{aid}/decide", headers=headers(SPIT_ADMIN), json={"status": "accepted", "officerReason": "not mine to decide"}).status_code in (403, 404)
