"""ED-19: scores reconcile to their factors and every recommendation carries a plain-language explanation with confidence."""
import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, VPP_TNP, STUDENT  # noqa: F401
from app.services import explain  # noqa: E402


def test_problems_flags_each_missing_part():
    good = explain.explanation("This is why it was suggested.", [explain.factor("A", 1)], explain.confidence(0.8), "rule")
    assert explain.problems(good) == []
    assert explain.problems(None)
    assert any("why" in p for p in explain.problems({**good, "why": "short"}))
    assert any("factors" in p for p in explain.problems({**good, "factors": []}))
    assert any("confidence" in p for p in explain.problems({**good, "confidence": {"value": 0.8}}))
    assert any("basis" in p for p in explain.problems({**good, "basis": "vibes"}))
    assert explain.confidence(0.9)["label"] == "high" and explain.confidence(0.6)["label"] == "medium" and explain.confidence(0.1)["label"] == "low"


@pytest.fixture
def c(app_env):
    from app.main import app
    return TestClient(app)


def test_readiness_reconciles_to_its_components_for_every_student(app_env):
    from app.db import query_all
    from app.services.consistency import readiness_breakdown
    for st in query_all("SELECT * FROM student_profiles"):
        sk = query_all("SELECT * FROM skills WHERE student_id = $1", [st["id"]])
        ev = query_all("SELECT * FROM evidence_items WHERE student_id = $1", [st["id"]])
        at = query_all("SELECT * FROM mock_attempts WHERE student_id = $1", [st["id"]])
        b = readiness_breakdown(st, sk, ev, at)
        assert b["reconciliation"]["reconciles"], (st["id"], b["reconciliation"])
        assert abs(sum(c["points"] for c in b["components"]) - b["score"]) <= 0.5 + 0.05 * len(b["components"])
        assert explain.problems(b["explanation"]) == []


def test_student_overview_skills_and_actions_are_explained(c):
    h = headers(STUDENT)
    ov = c.get("/api/student/overview", headers=h)
    assert ov.status_code == 200, ov.text
    assert explain.problems(ov.json()["readiness"]["explanation"]) == []
    for na in ov.json().get("nextActions") or ov.json().get("next") or []:
        assert explain.problems(na["explanation"]) == [], na
    sk = c.get("/api/student/skills/analysis", headers=h)
    assert sk.status_code == 200, sk.text
    body = sk.json()
    assert body["inventory"], "seeded student should have skills"
    for i in body["inventory"]:
        assert explain.problems(i["why"]) == [], i["name"]
    for r in body["recommendations"]:
        assert explain.problems(r["explanation"]) == [], r


def test_learning_tasks_and_department_recommendations_are_explained(c, app_env):
    h = headers(STUDENT)
    from app.db import query
    query("DELETE FROM learning_tasks")
    r = c.post("/api/student/learning-path/generate", json={"targetRole": "Backend Developer"}, headers=h).json()
    assert r["created"], "expected at least one gap task"
    for t in r["created"]:
        assert explain.problems(t["explanation"]) == []
    from app.services import department
    recs = department.recommendations({"flags": [{"code": "academic"}, {"code": "low_participation"}], "gaps": {"missingSkills": ["Go"], "weakEvidenceSkills": ["SQL"], "targetRole": "Backend Developer"},
                                       "latestAssessmentPct": 40, "cgpa": 5.1, "backlogs": 2, "projectsTotal": 0, "attemptsCount": 1, "absences": 0,
                                       "eligibleDrivesCount": 2, "mentors": [], "placementStatus": "unplaced", "driveApplications": 0},
                                      [{"weak_topics_json": '["SQL"]'}])
    assert len(recs) >= 4 and all(explain.problems(x["explanation"]) == [] for x in recs)


def test_mentor_recommendations_carry_match_confidence():
    from app.services import department
    s = {"gaps": {"missingSkills": ["Go", "SQL"], "weakEvidenceSkills": []}, "mentors": []}
    out = department.mentor_recommendations(s, [{"id": 1, "name": "M", "skills_json": '["go"]', "department": "CSE", "max_capacity": 5, "mentor_type": "College Mentor"}], {}, "CSE", True)
    assert out and explain.problems(out[0]["explanation"]) == [] and out[0]["explanation"]["confidence"]["value"] == 0.5
    assert out[0]["explanation"]["confidence"]["kind"] == "match"
