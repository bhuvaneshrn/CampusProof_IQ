"""ED-10: officer question bank - strict validation, persistence, review of drafted questions before publication."""
import json

import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, VPP_TNP, SPIT_ADMIN, STUDENT  # noqa: F401
from app.services import question_bank as qb  # noqa: E402

C = "/api/tnp/company-mock-drives"
GOOD = {"q": "2+2?", "options": ["3", "4"], "ans": 1, "topic": "Math"}


@pytest.fixture
def c(app_env):
    from app.main import app
    return TestClient(app)


def create(c, **extra):
    data = {"targetRole": "Backend Developer", "companyName": "Acme", "scheduledDate": "2999-01-01", "aptitudeCount": "0", "machineCount": "0",
            "codingCount": "0", "interviewCount": "0", "paragraphCount": "0", **extra}
    return c.post(C, data=data, headers=headers(VPP_TNP))


def test_validators_reject_bad_answers_tasks_and_blank_interview():
    for bad in ({**GOOD, "ans": 3}, {**GOOD, "options": ["3"]}, {**GOOD, "options": ["3", "3"]}, {**GOOD, "q": " "}, {**GOOD, "ans": None}):
        with pytest.raises(ValueError):
            qb.validate_question("aptitude", bad, 1)
    with pytest.raises(ValueError, match="D does not exist"):
        qb.validate_question("aptitude", {**GOOD, "ans": 3}, 1)
    with pytest.raises(ValueError):
        qb.validate_question("coding", {"title": "t", "prompt": ""}, 1)
    with pytest.raises(ValueError):
        qb.validate_question("coding", {"title": "t", "prompt": "p", "marks": 0}, 1)
    with pytest.raises(ValueError):
        qb.validate_question("coding", {"title": "t", "prompt": "p", "testCases": [{"input": "1"}]}, 1)
    with pytest.raises(ValueError):
        qb.validate_question("interview", "  ", 1)
    assert qb.validate_question("interview", "Tell me about a project", 1)["question"] == "Tell me about a project"
    assert qb.validate_question("coding", {"title": "t", "prompt": "p"}, 1)["marks"] == 10


def test_custom_questions_are_rejected_at_creation_when_invalid(c):
    assert create(c, customAptitudeJson=json.dumps([{**GOOD, "ans": 3}])).status_code == 400
    assert create(c, customCodingJson=json.dumps([{"title": "x"}])).status_code == 400
    assert create(c, customInterviewJson=json.dumps(["ok", ""])).status_code == 400


def test_officer_written_bank_publishes_immediately_and_is_persisted(c):
    r = create(c, customAptitudeJson=json.dumps([GOOD]), customCodingJson=json.dumps([{"title": "Sum", "prompt": "Add", "marks": 10}]))
    assert r.status_code == 201, r.text
    d = r.json()["mockDrive"]
    assert d["status"] == "published" and r.json()["review"]["unreviewed"] == 0
    bank = c.get(f"/api/tnp/mock-drives/{d['id']}/questions", headers=headers(VPP_TNP)).json()["banks"]
    assert bank["aptitude"][0]["ans"] == 1 and bank["aptitude"][0]["origin"] == "officer" and bank["coding"][0]["marks"] == 10


def test_drafted_questions_are_held_until_reviewed_then_publish(c):
    r = create(c, aptitudeCount="3", codingCount="2", interviewCount="2")
    assert r.status_code == 201, r.text
    d, rev = r.json()["mockDrive"], r.json()["review"]
    if rev["generated"] == 0:
        pytest.skip("no drafted questions were produced in this environment")
    assert d["status"] == "draft" and d["approval_status"] == "pending_review" and rev["unreviewed"] == rev["generated"]
    st = headers(STUDENT)
    assert all(m["id"] != d["id"] for m in c.get("/api/student/mock-drives", headers=st).json()["mockDrives"])
    assert c.post(f"/api/student/mock-drives/{d['id']}/submit", json={}, headers=st).status_code in (404, 409)
    pub = c.post(f"/api/tnp/mock-drives/{d['id']}/publish", headers=headers(VPP_TNP))
    assert pub.status_code == 409
    assert c.post(f"/api/tnp/mock-drives/{d['id']}/confirm", json={"decision": "approved"}, headers=headers(VPP_TNP)).status_code == 409
    for sec, n in rev["bySection"].items():
        if n:
            assert c.post(f"/api/tnp/mock-drives/{d['id']}/review", json={"section": sec}, headers=headers(VPP_TNP)).json()["approved"] == n
    assert c.post(f"/api/tnp/mock-drives/{d['id']}/publish", headers=headers(VPP_TNP)).status_code == 200
    seen = next(m for m in c.get("/api/student/mock-drives", headers=st).json()["mockDrives"] if m["id"] == d["id"])
    assert all("ans" not in q and "origin" not in q for q in seen["aptitudeQuestions"])
    assert all("testCases" not in q and "reviewedBy" not in q for q in seen["codingQuestions"])
    assert c.post(f"/api/tnp/mock-drives/{d['id']}/publish", headers=headers(VPP_TNP)).status_code == 409   # already live


def test_editing_a_section_marks_changes_as_officer_reviewed_and_is_tenant_scoped(c):
    d = create(c, customAptitudeJson=json.dumps([GOOD])).json()["mockDrive"]
    base = f"/api/tnp/mock-drives/{d['id']}/questions"
    new = [GOOD, {"q": "3+3?", "options": ["6", "7", "8"], "ans": 0, "topic": "Math"}]
    assert c.put(f"{base}/aptitude", json={"questions": [{**GOOD, "ans": 5}]}, headers=headers(VPP_TNP)).status_code == 400
    assert c.put(f"{base}/nonsense", json={"questions": []}, headers=headers(VPP_TNP)).status_code == 404
    out = c.put(f"{base}/aptitude", json={"questions": new}, headers=headers(VPP_TNP)).json()
    assert len(out["questions"]) == 2 and out["questions"][1]["reviewedBy"] and out["questions"][1]["origin"] == "officer"
    assert len(c.get(base, headers=headers(VPP_TNP)).json()["banks"]["aptitude"]) == 2                      # persisted
    assert c.get(base, headers=headers(SPIT_ADMIN)).status_code == 404
    assert c.put(f"{base}/aptitude", json={"questions": new}, headers=headers(STUDENT)).status_code == 403
    assert c.post(f"/api/tnp/mock-drives/{d['id']}/review", json={"section": "aptitude", "indexes": [9]}, headers=headers(VPP_TNP)).status_code == 400


def test_publish_needs_questions(c):
    from app.db import query_one
    d = create(c).json()["mockDrive"]
    from app.db import query
    query("UPDATE mock_drives SET status = 'draft', approval_status = 'pending_review' WHERE id = $1", [d["id"]])
    assert c.post(f"/api/tnp/mock-drives/{d['id']}/publish", headers=headers(VPP_TNP)).status_code == 409
