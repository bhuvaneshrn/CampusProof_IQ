"""ED-17: every agent step is logged; candidacy-affecting steps stay provisional until an officer confirms or overrides."""
import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, VPP_TNP, SPIT_ADMIN, STUDENT  # noqa: F401

A = "/api/tnp/agent-actions"


@pytest.fixture
def env(app_env):
    from app.main import app
    from app.db import query_one
    me = query_one("SELECT sp.id, sp.college_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    pol = query_one("INSERT INTO eligibility_policies (college_id, name, version, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills, min_mock_score) "
                    "VALUES ($1,'Strict','v9',9.9,0,'[]',0,0) RETURNING id", [me["college_id"]])["id"]
    strict = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status, eligibility_policy_id) VALUES ($1,'StrictCo','SDE','2099-03-01','approved',$2) RETURNING id", [me["college_id"], pol])["id"]
    open_ = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status) VALUES ($1,'OpenCo','SDE','2099-03-02','approved') RETURNING id", [me["college_id"]])["id"]
    return TestClient(app), me, strict, open_


def pending(c, **kw):
    return c.get(A + "?status=pending_review", headers=headers(VPP_TNP)).json()


def test_adverse_eligibility_is_provisional_and_dedupes_while_open(env):
    c, me, strict, _ = env
    st = headers(STUDENT)
    assert c.post(f"/api/student/drives/{strict}/register", headers=st).json()["registered"] is False
    c.post(f"/api/student/drives/{strict}/register", headers=st)              # trying again must not pile up review items
    items = [a for a in pending(c)["actions"] if a["agent"] == "eligibility"]
    assert len(items) == 1 and items[0]["impact"] == "candidacy" and items[0]["outputs"]["failedRules"] and items[0]["studentId"] == me["id"]


def test_favourable_eligibility_is_logged_but_needs_no_review(env):
    c, me, _, open_ = env
    assert c.post(f"/api/student/drives/{open_}/register", headers=headers(STUDENT)).json()["registered"] is True
    a = next(x for x in c.get(A + "?agent=eligibility", headers=headers(VPP_TNP)).json()["actions"] if x["subjectId"] == str(open_))
    assert a["status"] == "applied" and a["outputs"]["eligible"] is True


def test_override_registers_the_student_with_a_reason_and_is_audited(env):
    c, me, strict, _ = env
    from app.db import query_all, query_one
    c.post(f"/api/student/drives/{strict}/register", headers=headers(STUDENT))
    aid = pending(c)["actions"][0]["id"]
    t = headers(VPP_TNP)
    assert c.post(f"{A}/{aid}/override", json={"reason": "short"}, headers=t).status_code == 400
    assert c.post(f"{A}/{aid}/override", json={"reason": "Backlog was cleared; marksheet verified"}, headers=headers(STUDENT)).status_code == 403
    assert c.post(f"{A}/{aid}/override", json={"reason": "Backlog was cleared; marksheet verified"}, headers=headers(SPIT_ADMIN)).status_code == 404
    assert c.post(f"{A}/{aid}/override", json={"reason": "Backlog was cleared; marksheet verified"}, headers=t).status_code == 200
    app = query_one("SELECT eligible, stage, interview_feedback FROM drive_applications WHERE drive_id = $1 AND student_id = $2", [strict, me["id"]])
    assert app["stage"] == "Registered" and "overridden" in app["interview_feedback"]
    done = next(a for a in c.get(A, headers=t).json()["actions"] if a["id"] == aid)
    assert done["status"] == "overridden" and done["decidedBy"] and done["decisionNote"].startswith("Backlog")
    assert any(r["action"] == "AGENT_ACTION_OVERRIDDEN" for r in query_all("SELECT action FROM audit_logs"))
    assert c.post(f"{A}/{aid}/override", json={"reason": "Backlog was cleared; marksheet verified"}, headers=t).status_code == 409   # one decision only


def test_confirming_upholds_the_result_without_registering(env):
    c, me, strict, _ = env
    from app.db import query_one
    c.post(f"/api/student/drives/{strict}/register", headers=headers(STUDENT))
    aid = pending(c)["actions"][0]["id"]
    assert c.post(f"{A}/{aid}/approve", json={"note": "Policy applies"}, headers=headers(VPP_TNP)).status_code == 200
    assert query_one("SELECT id FROM drive_applications WHERE drive_id = $1 AND student_id = $2", [strict, me["id"]]) is None
    assert c.post(f"{A}/{aid}/approve", json={}, headers=headers(VPP_TNP)).status_code == 409
    c.post(f"/api/student/drives/{strict}/register", headers=headers(STUDENT))      # a fresh attempt after review is a new item
    assert len(pending(c)["actions"]) == 1


def test_scheduling_proposals_are_pending_until_the_proposal_is_decided(env):
    c, *_ = env
    t = headers(VPP_TNP)
    body = "Hello,\nWe will visit campus on 15 March 2099 for a placement drive. Role: Software Engineer. Package 9 LPA. Venue: Seminar Hall.\nRegards,\nHR Acme Corp"
    r = c.post("/api/tnp/email-proposals", json={"subject": "Campus drive at your college", "from": "HR <hr@acme-corp.example>", "body": body}, headers=t)
    assert r.status_code == 201, r.text
    pid = r.json()["proposal"]["id"]
    sched = [a for a in pending(c)["actions"] if a["agent"] == "scheduling"]
    assert len(sched) == 1 and sched[0]["impact"] == "candidacy"
    assert c.post(f"{A}/{sched[0]['id']}/approve", json={}, headers=t).status_code == 409        # must be decided on the proposal itself
    assert c.post(f"/api/tnp/email-proposals/{pid}/reject", json={"reason": "Not this season"}, headers=t).status_code == 200
    assert not [a for a in pending(c)["actions"] if a["agent"] == "scheduling"]
    assert next(a for a in c.get(A + "?agent=scheduling", headers=t).json()["actions"])["status"] == "rejected"
    assert any(a["agent"] == "ingestion" and a["action"] == "parse_company_email" for a in c.get(A, headers=t).json()["actions"])


def test_ingestion_gap_and_profiling_agents_are_logged(env):
    c, me, *_ = env
    t = headers(VPP_TNP)
    c.post("/api/tnp/jd/ingest", json={"title": "Dev", "text": "We need strong Python and SQL skills for building services. " * 3}, headers=t)
    c.post("/api/student/learning-path/generate", json={"targetRole": "Backend Developer"}, headers=headers(STUDENT))
    c.post(f"/api/tnp/at-risk/{me['id']}/review", json={"decision": "dismissed", "note": "Placed offer in hand soon"}, headers=t)
    log = c.get(A, headers=t).json()
    seen = {(a["agent"], a["action"]) for a in log["actions"]}
    assert {("ingestion", "ingest_job_description"), ("gap", "generate_learning_tasks")} <= seen
    assert set(log["byAgent"]) == {"ingestion", "profiling", "gap", "eligibility", "scheduling"}
    assert all("@" not in str(a["inputs"]) + str(a["outputs"]) for a in log["actions"])           # no addresses in the ledger


def test_log_is_tenant_scoped_and_filters_validated(env):
    c, me, strict, _ = env
    c.post(f"/api/student/drives/{strict}/register", headers=headers(STUDENT))
    assert c.get(A + "?status=nonsense", headers=headers(VPP_TNP)).status_code == 400
    assert c.get(A, headers=headers(STUDENT)).status_code == 403
    assert all(a["studentId"] != me["id"] for a in c.get(A, headers=headers(SPIT_ADMIN)).json()["actions"])
