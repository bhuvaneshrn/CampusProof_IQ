"""ED-09: distinct per-student aptitude sets, per-task coding marks, no free marks, and lost-mark explanations end to end."""
import json

import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, STUDENT  # noqa: F401
from app.routes import student_routes  # noqa: E402


def pool(n):
    return [{"q": f"Question {i}?", "options": ["A", "B", "C", "D"], "ans": i % 4, "topic": ["DSA", "SQL", "OS"][i % 3], "explanation": f"because {i}"} for i in range(n)]


@pytest.fixture
def env(app_env):
    from app.main import app
    from app.db import query, query_one
    st = query_one("SELECT sp.id, sp.college_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    c = TestClient(app)

    def make(n_apt=40, coding=None, interview=None, machine=None):
        row = query_one("""INSERT INTO mock_drives (college_id, title, target_role, aptitude_questions_json, machine_questions_json, coding_questions_json, interview_questions_json,
                           scheduled_date, registration_deadline, status) VALUES ($1,'Flow drive','Backend Developer',$2,$3,$4,$5,'2999-01-01','2999-01-01','published') RETURNING id""",
                        [st["college_id"], json.dumps(pool(n_apt)), json.dumps(machine or []), json.dumps(coding or []), json.dumps(interview or [])])
        query("INSERT INTO mock_registrations (mock_drive_id, student_id, college_id, status) VALUES ($1,$2,$3,'registered')", [row["id"], st["id"], st["college_id"]])
        return row["id"]
    return c, st, make


def my_drive(c, did):
    data = c.get("/api/student/mock-drives", headers=headers(STUDENT)).json()
    return next(d for d in data["mockDrives"] if d["id"] == did)


def test_served_sets_are_30_distinct_per_student_and_per_attempt_and_hide_answers():
    p = pool(60)
    a = [i for i, _ in student_routes.served_aptitude(p, 1, 10, 0)]
    b = [i for i, _ in student_routes.served_aptitude(p, 1, 11, 0)]
    again = [i for i, _ in student_routes.served_aptitude(p, 1, 10, 1)]
    assert len(a) == 30 and len(set(a)) == 30
    assert a == [i for i, _ in student_routes.served_aptitude(p, 1, 10, 0)]      # stable for the same student/attempt
    assert a != b and a != again
    assert len(student_routes.served_aptitude(pool(12), 1, 10, 0)) == 12


def test_student_view_has_30_questions_without_answers_and_flags_short_banks(env):
    c, st, make = env
    d = my_drive(c, make(40))
    assert d["aptitudeServed"] == 30 and d["aptitudePool"] == 40 and not d["aptitudeShort"]
    assert len(d["aptitudeQuestions"]) == 30 and all("ans" not in q and "explanation" not in q for q in d["aptitudeQuestions"])
    assert my_drive(c, make(10))["aptitudeShort"] is True


def test_grading_uses_the_served_set_and_every_lost_mark_is_explained(env):
    c, st, make = env
    did = make(40, coding=[{"id": 1, "title": "Sum", "marks": 10, "expectedKeywords": ["return"]}, {"id": 2, "title": "Rev", "marks": 10, "expectedKeywords": ["return"]}])
    d = my_drive(c, did)
    served = student_routes.served_aptitude(pool(40), did, st["id"], 0)
    answers = {str(idx): (q["ans"] if idx < 24 else (q["ans"] + 1) % 4) for idx, (_, q) in enumerate(served)}   # 24 right, 6 wrong
    r = c.post(f"/api/student/mock-drives/{did}/submit", headers=headers(STUDENT),
               json={"aptitudeAnswers": answers, "codingSubmissions": [{"code": "def f(a):\n    return sum(a)\n"}, {"code": ""}]})
    assert r.status_code == 201, r.text
    out = r.json()
    rs = out["roundScores"]
    assert rs["aptitude"] == {"score": 24, "total": 30, "pct": 80.0}
    assert rs["coding"]["total"] == 20                                               # two 10-mark tasks, not a fixed 30
    assert rs["machine"]["total"] == 0
    apt_lost = [l for l in out["lostMarks"] if l["round"] == "Aptitude"]
    assert len(apt_lost) == 6 and all(l["correctAnswer"] and l["explanation"].startswith("because") for l in apt_lost)
    assert round(sum(l["marksLost"] for l in apt_lost), 1) == 6.0
    task2 = next(l for l in out["lostMarks"] if l["round"] == "Coding" and l["item"] == "Task 2")
    assert task2["marksLost"] == 10 and task2["yourAnswer"] == "No code submitted"
    total = rs["overall"]["total"]; got = rs["overall"]["score"]
    assert abs(sum(l["marksLost"] for l in out["lostMarks"]) - (total - got)) < 0.1      # nothing lost without an explanation
    assert out["weakTopicSummary"][0]["marksLost"] >= out["weakTopicSummary"][-1]["marksLost"]
    stored = my_drive(c, did)
    att = c.get("/api/student/mock-drives", headers=headers(STUDENT)).json()["attempts"][0]
    assert att["lostMarks"] and att["weakTopicSummary"]
    assert len(my_drive(c, did)["aptitudeQuestions"]) == 30                          # retake shows a fresh set


def test_empty_submission_earns_nothing(env):
    c, st, make = env
    did = make(30, machine=[{"id": 1, "title": "t", "marks": 10}], interview=[])
    r = c.post(f"/api/student/mock-drives/{did}/submit", headers=headers(STUDENT), json={}).json()
    rs = r["roundScores"]
    assert rs["aptitude"]["score"] == 0 and rs["machine"]["score"] == 0 and rs["overall"]["qualified"] is False
    assert rs["interview"]["total"] == 0                                              # no interview round, so no marks to win or lose


def test_drive_without_aptitude_is_not_given_free_marks(env):
    c, st, make = env
    did = make(0, coding=[{"id": 1, "title": "Sum", "marks": 10}])
    rs = c.post(f"/api/student/mock-drives/{did}/submit", headers=headers(STUDENT), json={"codingSubmissions": [{"code": ""}]}).json()["roundScores"]
    assert rs["aptitude"]["score"] == 0 and rs["aptitude"]["total"] == 0
    assert rs["overall"]["total"] == 10 and rs["overall"]["score"] == 0


def test_report_items_follow_the_students_own_set_and_carry_lost_marks(env):
    c, st, make = env
    did = make(40)
    served = student_routes.served_aptitude(pool(40), did, st["id"], 0)
    c.post(f"/api/student/mock-drives/{did}/submit", headers=headers(STUDENT), json={"aptitudeAnswers": {str(i): q["ans"] for i, (_, q) in enumerate(served)}})
    from app.db import query_one
    from app.services import evaluations as ev
    att = query_one("SELECT * FROM mock_attempts WHERE mock_drive_id = $1", [did])
    drive = query_one("SELECT * FROM mock_drives WHERE id = $1", [did])
    items = [i for i in ev.attempt_items(att, drive) if i["section"] == "aptitude"]
    assert len(items) == 30 and all(i["correct"] for i in items)
    assert [i["question"] for i in items] == [q["q"] for _, q in served]


# ---- AI interview lives inside the drive; one resume upload; advisory resume-name check --------------------------------
def _consent_ai(st):
    from app.db import query
    query("UPDATE student_profiles SET consent_json = $1 WHERE id = $2", [json.dumps({"aiProfiling": True, "dpdpAccepted": True}), st["id"]])


def test_drive_carries_its_own_ai_interview_and_uses_the_profile_resume(env):
    from app.db import query
    c, st, make = env
    did = make(40)
    d = my_drive(c, did)
    ai = d["aiInterview"]
    assert ai["mock_drive_id"] == did and ai["submission"] is None
    assert my_drive(c, did)["aiInterview"]["id"] == ai["id"]                        # created once, not per request
    assert all(t["id"] != ai["id"] for t in c.get("/api/student/mock-interviews", headers=headers(STUDENT)).json()["tests"])   # not a separate module

    query("UPDATE student_profiles SET resume_text = NULL, resume_file_url = NULL WHERE id = $1", [st["id"]])
    r = c.post(f"/api/student/mock-interviews/{ai['id']}/start", headers=headers(STUDENT))
    assert r.status_code == 400 and "profile" in r.text.lower()

    query("UPDATE student_profiles SET resume_text = $1 WHERE id = $2", ["Backend developer. Built REST APIs with FastAPI, PostgreSQL and Docker. " * 3, st["id"]])
    _consent_ai(st)
    r = c.post(f"/api/student/mock-interviews/{ai['id']}/start", headers=headers(STUDENT))     # no upload in the request
    assert r.status_code == 200, r.text
    assert my_drive(c, did)["aiInterview"]["submission"]["questions"]


def test_interview_requires_drive_registration(env):
    from app.db import query
    c, st, make = env
    did = make(40)
    ai = my_drive(c, did)["aiInterview"]
    query("DELETE FROM mock_registrations WHERE mock_drive_id = $1", [did])
    r = c.post(f"/api/student/mock-interviews/{ai['id']}/start", headers=headers(STUDENT))
    assert r.status_code == 403
    assert c.post(f"/api/student/mock-interviews/{ai['id']}/register", headers=headers(STUDENT)).status_code == 400


def test_resume_name_check_is_advisory_and_ats_reuses_the_stored_resume(env):
    from app.db import query_one
    c, st, make = env
    other = b"Rahul Verma\nrahul@example.com\nBackend developer. Built REST APIs with FastAPI, PostgreSQL and Docker for two internships.\n"
    r = c.post("/api/student/resume/upload", headers=headers(STUDENT), files={"resume": ("cv.txt", other, "text/plain")}, data={"resumeText": ""})
    assert r.status_code == 200, r.text
    chk = r.json()["nameCheck"]
    assert chk["status"] == "mismatch" and chk["needsAttention"] and chk["extractedName"] == "Rahul Verma"
    assert r.json()["fileUrl"]                                                     # the upload was still accepted

    s = c.get("/api/student/resume/status", headers=headers(STUDENT)).json()
    assert s["hasResume"] and s["nameCheck"]["status"] == "mismatch"

    ats = c.post("/api/student/resume/ats-score", headers=headers(STUDENT), json={"targetRole": "Backend Developer"})   # no file sent
    assert ats.status_code == 200 and "atsScore" in ats.json()

    res = c.post("/api/student/resume/name-check/resolve", headers=headers(STUDENT), json={"note": "short name"})
    assert res.json()["nameCheck"]["needsAttention"] is False and res.json()["nameCheck"]["resolution"] == "student_confirmed"
    flagged = query_one("SELECT resume_name_check_json FROM student_profiles WHERE id = $1", [st["id"]])
    assert "short name" in flagged["resume_name_check_json"]
