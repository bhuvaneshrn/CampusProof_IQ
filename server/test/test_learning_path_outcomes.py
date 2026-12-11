"""ED-07: a mock result builds the student's path automatically, and the outcome view separates a finished task from a verified skill."""
import json

import pytest

from test_admin_ops import app_env, headers, STUDENT, VPP_TNP  # noqa: F401
from test_mock_drive_flow import env, my_drive, pool  # noqa: F401  (fixture and helpers)
from fastapi.testclient import TestClient


def _submit_weak(c, make):
    did = make(40)                                     # no machine/coding answers, so the weak topics are recorded
    r = c.post(f"/api/student/mock-drives/{did}/submit", headers=headers(STUDENT), json={})
    assert r.status_code in (200, 201), r.text
    return r.json()


def _tasks(sid):
    from app.db import query_all
    return query_all("SELECT * FROM learning_tasks WHERE student_id = $1 AND origin_type = 'mock_attempt' ORDER BY id", [sid])


def test_a_weak_mock_attempt_creates_origin_linked_tasks_once(env):
    c, st, make = env
    from app.db import query
    query("DELETE FROM learning_tasks WHERE student_id = $1", [st["id"]])
    r = _submit_weak(c, make)
    assert r["weakTopics"] and r["learningPath"] and len(r["learningPath"]) <= 3
    rows = _tasks(st["id"])
    assert len(rows) == len(r["learningPath"])
    for t in rows:
        assert t["origin_id"] == r["attempt"]["id"] and t["origin_topic"] in r["weakTopics"] and t["status"] == "pending" and t["due_date"] > "2020"
        assert "does not verify it" in t["description"]
    again = _submit_weak(c, make)                      # same weak areas: open tasks are not duplicated
    assert len(_tasks(st["id"])) == len(rows) and again["learningPath"] == []
    from app.db import query_all
    assert any("learning path" in n["title"].lower() for n in query_all("SELECT title FROM notifications WHERE user_id = (SELECT user_id FROM student_profiles WHERE id = $1)", [st["id"]]))


def test_finishing_a_task_is_not_the_same_as_improving_the_skill(env):
    c, st, make = env
    from app.db import query, query_one
    query("DELETE FROM learning_tasks WHERE student_id = $1", [st["id"]])
    query("DELETE FROM skills WHERE student_id = $1 AND name IN ('SQL', 'Data Structures', 'OS', 'DSA')", [st["id"]])
    r = _submit_weak(c, make)
    skills = {t["skill_name"]: t for t in _tasks(st["id"])}
    assert skills
    name = "SQL" if "SQL" in skills else next(iter(skills))
    other = next((k for k in skills if k != name), None)
    out = c.get("/api/student/learning-path/outcomes", headers=headers(STUDENT)).json()
    assert out["summary"]["tasks"] == len(skills) and all(i["result"] == "in_progress" and i["skillBefore"] == "None" for i in out["items"])
    # task finished, nothing verified: activity only
    for t in skills.values():
        query("UPDATE learning_tasks SET status = 'completed', completed_at = '2026-12-01' WHERE id = $1", [t["id"]])
    out = c.get("/api/student/learning-path/outcomes", headers=headers(STUDENT)).json()
    assert out["summary"]["tasksDone"] == len(skills) and out["summary"]["verifiedImprovements"] == 0 and out["summary"]["doneButNotVerified"] == len(skills)
    # a reviewer verifies evidence for one skill
    ev = query_one("INSERT INTO evidence_items (student_id, college_id, type, title, linked_skills_json, status) VALUES ($1,$2,'certificate','Proof',$3,'Pending') RETURNING id",
                   [st["id"], st["college_id"], json.dumps([name])])["id"]
    assert c.post(f"/api/tnp/evidence/{ev}/decide", headers=headers(VPP_TNP), json={"decision": "Verified", "note": "Reviewed the work."}).status_code == 200
    out = c.get("/api/student/learning-path/outcomes", headers=headers(STUDENT)).json()
    by = {i["skill"]: i for i in out["items"]}
    assert by[name]["result"] == "verified_improvement" and by[name]["skillBefore"] == "None" and by[name]["skillNow"] == "Verified" and by[name]["confidenceNow"] >= 90
    if other:
        assert by[other]["result"] == "done_not_verified"
    assert out["summary"]["verifiedImprovements"] == 1


def test_a_later_mock_attempt_is_compared_only_when_it_exists(env):
    c, st, make = env
    from app.db import query
    query("DELETE FROM learning_tasks WHERE student_id = $1", [st["id"]])
    _submit_weak(c, make)
    assert all(i["mockAfter"] is None and i["mockChange"] is None for i in c.get("/api/student/learning-path/outcomes", headers=headers(STUDENT)).json()["items"])
    _submit_weak(c, make)
    items = c.get("/api/student/learning-path/outcomes", headers=headers(STUDENT)).json()["items"]
    assert all(i["mockAfter"] is not None and i["mockBefore"] is not None for i in items)


def test_the_gap_generator_needs_a_real_target_role(env):
    c, st, make = env
    from app.db import query
    query("UPDATE student_profiles SET target_roles_json = '[]' WHERE id = $1", [st["id"]])
    assert c.post("/api/student/learning-path/generate", headers=headers(STUDENT), json={}).status_code == 400            # no invented "Backend Developer"
    assert c.post("/api/student/learning-path/generate", headers=headers(STUDENT), json={"targetRole": "Astronaut"}).status_code == 400
    query("DELETE FROM learning_tasks WHERE student_id = $1", [st["id"]])
    r = c.post("/api/student/learning-path/generate", headers=headers(STUDENT), json={"targetRole": "Backend Developer"})
    assert r.status_code == 200 and r.json()["created"]
    from datetime import date
    assert all(t["due_date"] > date.today().isoformat() and t["origin_type"] == "gap" for t in r.json()["created"])        # a due date relative to today, not a fixed one
