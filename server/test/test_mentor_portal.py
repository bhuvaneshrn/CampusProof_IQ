"""Mentor / Assessor workspace, end to end on the seeded SQLite database: dashboard figures come from records,
every module persists, and a mentor can act only on students allocated to them."""
import importlib
import os
import secrets
import sys

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from conftest import ROOT

MENTOR = "mentor@example.test"
TNP = "placement-officer-a@example.test"


def _fresh_pg_database():
    """Opt-in: MENTOR_TEST_PG_TEMPLATE=postgresql://.../template_db runs these tests on PostgreSQL. Each test gets a new
    database cloned from the template (a database already migrated with `alembic upgrade head`, nothing else), so the
    real migrations, not schema.sql, are what is exercised. Never point it at a database holding real data."""
    template = os.getenv("MENTOR_TEST_PG_TEMPLATE", "").strip()
    if not template:
        return None, None
    import psycopg2
    base, tpl = template.rsplit("/", 1)
    name = f"mentor_test_{secrets.token_hex(4)}"
    admin = psycopg2.connect(f"{base}/postgres"); admin.autocommit = True
    admin.cursor().execute(f'CREATE DATABASE "{name}" TEMPLATE "{tpl}"')
    admin.close()

    def drop():
        conn = psycopg2.connect(f"{base}/postgres"); conn.autocommit = True
        conn.cursor().execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        conn.close()
    return f"{base}/{name}", drop


@pytest.fixture
def client(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT))
    pg_url, drop_pg = _fresh_pg_database()
    for key, value in {"APP_ENV": "development", "DATABASE_URL": pg_url or "", "REDIS_URL": "", "CELERY_BROKER_URL": "",
                       "DEMO_MODE": "false", "SEED_DEMO_DATA": "true", "AUTH_CACHE_TTL_SECONDS": "0",
                       "DEMO_ACCOUNT_PASSWORD": secrets.token_urlsafe(24), "PUBLIC_DEMO_ACCESS": "false", "MOCK_ENFORCE_START": "false",
                       "MFA_ENCRYPTION_KEY": Fernet.generate_key().decode()}.items():
        monkeypatch.setenv(key, value)
    for key in ("GROQ_RESUME_API_KEY", "GROQ_CHAT_API_KEY", "GROQ_INTERVIEW_API_KEY", "DEEPGRAM_API_KEY", "GITHUB_TOKEN"):
        monkeypatch.setenv(key, "")
    for name in list(sys.modules):
        if name == "app" or name.startswith("app."):
            monkeypatch.delitem(sys.modules, name)
    main = importlib.import_module("app.main")
    try:
        with TestClient(main.app) as c:
            yield c
    finally:
        if drop_pg:
            pool = getattr(sys.modules.get("app.db"), "_pg_pool", None)
            if pool is not None and not pool.closed:      # the app's shutdown may already have closed it
                pool.closeall()
            drop_pg()


def h(email):
    from app.auth import sign_token
    from app.db import query_one
    return {"Authorization": "Bearer " + sign_token(query_one("SELECT * FROM users WHERE email = $1", [email]), mfa_verified=True)}


def sid_of(email):
    from app.db import query_one
    return query_one("SELECT sp.id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [email])["id"]


def ok(resp, code=200):
    assert resp.status_code == code, resp.text
    return resp.json()


def test_dashboard_counts_come_from_records(client):
    d = ok(client.get("/api/mentor/dashboard", headers=h(MENTOR)))
    k = d["kpis"]
    assert k["totalAssigned"] == 4 and k["underMentorship"] == 4
    assert k["pendingAttestations"] == 1            # the seeded Express API attestation
    assert k["submissionsAwaiting"] == 2            # mentor-assigned Docker task + student01's own submitted task
    assert k["overdueTasks"] >= 1 and k["upcomingMeetings"] == 2 and k["upcomingVivas"] == 1
    assert k["pendingFollowUps"] == 1 and k["needsSupport"] >= 1
    assert k["assessmentsAwaiting"] == 3            # student01's attempt + student05's two attempts
    kinds = {a["kind"] for a in d["actionCentre"]}
    assert {"attestation", "submission", "deadline", "viva", "follow_up", "declining", "assessment"} <= kinds
    s05 = next(s for s in ok(client.get("/api/mentor/students", headers=h(MENTOR)))["students"] if s["rollNo"] == "DEMO-CSE-05")
    assert s05["declining"] and s05["needsSupport"]


def test_mentor_cannot_reach_unallocated_students(client):
    other = sid_of("student02@example.test")        # same college, not allocated to this mentor
    assert client.get(f"/api/mentor/students/{other}", headers=h(MENTOR)).status_code == 404
    r = client.post("/api/mentor/meetings", headers=h(MENTOR), json={"studentId": other, "title": "x", "scheduledAt": "2030-01-01T10:00"})
    assert r.status_code == 404
    assert client.get("/api/mentor/dashboard", headers=h(TNP)).status_code == 403


def test_task_assign_submit_review_cycle(client):
    s05 = sid_of("student05@example.test")
    created = ok(client.post("/api/mentor/tasks", headers=h(MENTOR), json={
        "studentIds": [s05], "title": "Index tuning drill", "skillName": "SQL", "dueDate": "2030-01-01", "taskType": "practice",
        "description": "Add indexes and compare EXPLAIN plans."}), 201)
    task_id = created["tasks"][0]["id"]
    ok(client.post(f"/api/student/learning-path/{task_id}/submit", headers=h("student05@example.test"),
                   json={"submissionUrl": "https://github.com/x/y", "submissionNote": "done"}))
    r = client.post(f"/api/mentor/tasks/{task_id}/review", headers=h(MENTOR), json={"decision": "revise"})
    assert r.status_code == 400                     # returning work needs feedback
    ok(client.post(f"/api/mentor/tasks/{task_id}/review", headers=h(MENTOR), json={"decision": "approve", "score": 88, "feedback": "Good"}))
    task = next(t for t in ok(client.get("/api/mentor/tasks", headers=h(MENTOR)))["tasks"] if t["id"] == task_id)
    assert task["status"] == "completed" and task["score"] == 88 and task["assignedByMe"]


def test_attestation_approval_verifies_the_skill_and_reverification_links_it(client):
    from app.db import query_one
    s05 = sid_of("student05@example.test")
    skill = query_one("SELECT id FROM skills WHERE student_id = $1 AND name = 'Spring Boot'", [s05])  # Expired
    query_one("INSERT INTO evidence_items (student_id, college_id, type, title, linked_skills_json) VALUES ($1, 1, 'Certificate', 'Spring cert', '[\"Spring Boot\"]') RETURNING id", [s05])
    ok(client.post(f"/api/student/skills/{skill['id']}/reverify", headers=h("student05@example.test")))
    req = next(r for r in ok(client.get("/api/mentor/attestations", headers=h(MENTOR)))["requests"] if r["skillId"] == skill["id"])
    assert req["evidence"] and req["skill"]["name"] == "Spring Boot"
    r = client.post(f"/api/mentor/requests/{req['id']}/decision", headers=h(MENTOR), json={"decision": "reject"})
    assert r.status_code == 400                     # rejection needs a reason
    ok(client.post(f"/api/mentor/requests/{req['id']}/decision", headers=h(MENTOR), json={
        "decision": "approve", "notes": "Walked through the code",
        "rubric": {"understanding": 4, "ownership": 5, "walkthrough": 4, "questions": 4}, "verdict": "Meets expectations"}))
    row = query_one("SELECT state, source FROM skills WHERE id = $1", [skill["id"]])
    assert row == {"state": "Verified", "source": "Mentor Attestation"}
    assert client.post(f"/api/mentor/requests/{req['id']}/decision", headers=h(MENTOR), json={"decision": "approve"}).status_code == 409


def test_legacy_confirm_and_decline_statuses_are_accepted(client):
    from app.db import query_one
    rid = query_one("SELECT id FROM mentor_requests WHERE title = 'Attest Backend Express API Contribution'")["id"]
    ok(client.post(f"/api/mentor/requests/{rid}/evaluate", headers=h(MENTOR), json={"status": "confirmed", "score": 90}))
    assert query_one("SELECT status FROM mentor_requests WHERE id = $1", [rid])["status"] == "completed"


def test_evaluations_meetings_feedback_programmes_and_history(client):
    hdr = h(MENTOR)
    attempt = ok(client.get("/api/mentor/assessments", headers=hdr))["attempts"][0]
    bad = client.post("/api/mentor/evaluations", headers=hdr, json={"sourceType": "mock_attempt", "sourceId": attempt["id"],
                                                                     "rubric": {"problem_solving": 4}, "verdict": "Meets expectations"})
    assert bad.status_code == 400                   # every criterion must be scored
    rubric = {"problem_solving": 4, "code_quality": 3, "domain_knowledge": 4, "communication": 5}
    res = ok(client.post("/api/mentor/evaluations", headers=hdr, json={"sourceType": "mock_attempt", "sourceId": attempt["id"],
                                                                        "rubric": rubric, "verdict": "Meets expectations"}))
    assert res["evaluation"]["total"] == 16 and res["evaluation"]["max"] == 20
    assert ok(client.get("/api/mentor/dashboard", headers=hdr))["kpis"]["assessmentsAwaiting"] == 2

    s06 = sid_of("student06@example.test")
    m = ok(client.post("/api/mentor/meetings", headers=hdr, json={"studentId": s06, "title": "Resume review", "scheduledAt": "2030-02-01T10:00"}), 201)["meeting"]
    assert client.put(f"/api/mentor/meetings/{m['id']}", headers=hdr, json={"status": "completed"}).status_code == 400
    ok(client.put(f"/api/mentor/meetings/{m['id']}", headers=hdr, json={"status": "completed", "notes": "Fixed resume", "followUpDate": "2030-02-08"}))
    meeting = next(x for x in ok(client.get("/api/mentor/meetings", headers=hdr))["meetings"] if x["id"] == m["id"])
    assert meeting["status"] == "completed" and meeting["follow_up_status"] == "pending"

    ok(client.post("/api/mentor/feedback", headers=hdr, json={"studentId": s06, "category": "Career", "rating": 4, "strengths": "Clear"}), 201)
    prog = ok(client.post("/api/mentor/programmes", headers=hdr, json={"title": "DSA sprint", "scheduledDate": "2030-01-01", "studentIds": [s06]}), 201)["programme"]
    learning = ok(client.get("/api/mentor/learning", headers=hdr))
    enrol = next(p for p in learning["programmes"] if p["id"] == prog["id"])["enrollments"][0]
    ok(client.put(f"/api/mentor/enrollments/{enrol['id']}", headers=hdr, json={"status": "completed"}))
    assert next(p for p in ok(client.get("/api/mentor/learning", headers=hdr))["programmes"] if p["id"] == prog["id"])["completion_rate"] == 100

    report = ok(client.get("/api/mentor/reports", headers=hdr))
    assert report["totals"]["evaluations"] == 1 and report["totals"]["feedbackGiven"] == 2
    kinds = {x["type"] for x in ok(client.get("/api/mentor/history", headers=hdr))["items"]}
    assert {"assessment_review", "meeting", "feedback"} <= kinds


def test_profile_and_allocation_updates(client):
    hdr = h(MENTOR)
    ok(client.put("/api/mentor/profile", headers=hdr, json={"bio": "Hi", "skills": ["Go", "  ", "SQL"]}))
    assert ok(client.get("/api/mentor/profile", headers=hdr))["mentor"]["skills"] == ["Go", "SQL"]
    alloc = ok(client.get("/api/mentor/allocations", headers=hdr))["allocations"][0]
    assert client.put(f"/api/mentor/allocations/{alloc['id']}", headers=hdr, json={"status": "completed"}).status_code == 403
    ok(client.put(f"/api/mentor/allocations/{alloc['id']}", headers=hdr, json={"notes": "Weekly check-ins"}))
    ok(client.put(f"/api/tnp/allocations/{alloc['id']}", headers=h(TNP), json={"status": "completed", "reason": "Goals met"}))
    d = ok(client.get("/api/mentor/dashboard", headers=hdr))["kpis"]
    assert d["totalAssigned"] == 4 and d["underMentorship"] == 3
    assert client.post("/api/mentor/feedback", headers=hdr, json={"studentId": alloc["student_id"], "comments": "x"}).status_code == 404


def test_new_mentor_account_gets_an_empty_workspace(client):
    from app.db import query_one
    query_one("INSERT INTO users (college_id, role, name, email, password_hash) VALUES (1, 'mentor', 'New Mentor', 'new-mentor@example.test', 'x') RETURNING id")
    d = ok(client.get("/api/mentor/dashboard", headers=h("new-mentor@example.test")))
    assert d["kpis"]["totalAssigned"] == 0 and d["actionCentre"] == [] and d["mentor"]["name"] == "New Mentor"


# ---------------------------------------------------------------------------------------------------------------
# allocation management
# ---------------------------------------------------------------------------------------------------------------
COORD = "coordinator@example.test"


def mentor_id(name):
    from app.db import query_one
    return query_one("SELECT id FROM mentors WHERE name = $1", [name])["id"]


def test_only_managers_see_college_wide_allocations(client):
    assert client.get("/api/tnp/mentors", headers=h(MENTOR)).status_code == 403
    data = ok(client.get("/api/tnp/mentors", headers=h(TNP)))
    assert {c["name"] for c in data["categories"]} == {"College Mentor", "Industry Mentor", "Training Mentor", "External Assessor"}
    demo = next(m for m in data["mentors"] if m["name"] == "Demo Mentor")
    assert demo["assignedStudentsCount"] == 4 and demo["linkedAccount"]["name"] == "Demo Mentor"
    coord = ok(client.get("/api/tnp/mentors", headers=h(COORD)))
    assert coord["allocations"] and all(a["branch"] == "CSE" for a in coord["allocations"])
    assert coord["unlinkedMentorAccounts"] == []


def test_multi_student_assignment_capacity_and_duplicates(client):
    s02, s03 = sid_of("student02@example.test"), sid_of("student03@example.test")
    ind = mentor_id("Demo Industry Mentor")
    ok(client.put(f"/api/tnp/mentors/{ind}", headers=h(TNP), json={"maxCapacity": 2}))   # it already has 1 active
    body = {"mentorId": ind, "studentIds": [s02, s03], "allocationType": "Project", "skillFocus": "Cloud capstone"}
    assert client.post("/api/tnp/mentors/allocate", headers=h(TNP), json=body).status_code == 409
    res = ok(client.post("/api/tnp/mentors/allocate", headers=h(TNP), json={**body, "overrideCapacity": True}), 201)
    assert len(res["allocations"]) == 2 and res["status"] == "active"
    again = ok(client.post("/api/tnp/mentors/allocate", headers=h(TNP), json={**body, "overrideCapacity": True}), 201)
    assert again["allocations"] == [] and len(again["skipped"]) == 2
    # a second, different mentor for the same student is allowed (multi-mentor per skill / project / programme)
    ok(client.post("/api/tnp/mentors/allocate", headers=h(TNP), json={"mentorId": mentor_id("Demo Training Mentor"), "studentIds": [s02],
                                                                      "allocationType": "Programme", "skillFocus": "Aptitude bootcamp"}), 201)


def test_coordinator_rules_and_recommendation_approval(client):
    s05, s03 = sid_of("student05@example.test"), sid_of("student03@example.test")   # CSE, IT
    college = mentor_id("Demo Mentor")
    res = ok(client.post("/api/tnp/mentors/allocate", headers=h(COORD), json={"mentorId": college, "studentIds": [s05],
                                                                             "allocationType": "Skill", "skillFocus": "Java"}), 201)
    assert res["status"] == "active"                                      # College Mentor, own department: direct
    res = ok(client.post("/api/tnp/mentors/allocate", headers=h(COORD), json={"mentorId": mentor_id("Demo Industry Mentor"),
                                                                             "studentIds": [s05], "allocationType": "Project", "skillFocus": "Spring app"}), 201)
    assert res["status"] == "recommended"                                 # other category: becomes a recommendation
    assert client.post("/api/tnp/mentors/allocate", headers=h(COORD), json={"mentorId": college, "studentIds": [s03]}).status_code == 403
    rec = res["allocations"][0]["id"]
    assert client.post(f"/api/tnp/allocations/{rec}/decide", headers=h(COORD), json={"decision": "approve"}).status_code == 403
    ok(client.post(f"/api/tnp/allocations/{rec}/decide", headers=h(TNP), json={"decision": "approve"}))

    ok(client.put("/api/tnp/mentor-policy", headers=h(TNP), json={"deptCoordinatorsCanAssign": False}))
    assert client.put("/api/tnp/mentor-policy", headers=h(COORD), json={"deptCoordinatorsCanAssign": True}).status_code == 403
    res = ok(client.post("/api/tnp/mentors/allocate", headers=h(COORD), json={"mentorId": college, "studentIds": [s05],
                                                                             "allocationType": "Skill", "skillFocus": "DSA"}), 201)
    assert res["status"] == "recommended"                                 # policy off: even College Mentors need approval
    assert client.post("/api/tnp/mentors/allocate", headers=h(MENTOR), json={"mentorId": college, "studentIds": [s05]}).status_code == 403


def test_reassignment_keeps_history_and_moves_scope(client):
    s06 = sid_of("student06@example.test")
    old = next(a for a in ok(client.get("/api/tnp/mentors", headers=h(TNP)))["allocations"]
               if a["student_id"] == s06 and a["mentor_name"] == "Demo Mentor")
    assert client.post(f"/api/tnp/allocations/{old['id']}/reassign", headers=h(TNP), json={"mentorId": mentor_id("Demo Industry Mentor")}).status_code == 400
    new = ok(client.post(f"/api/tnp/allocations/{old['id']}/reassign", headers=h(TNP),
                         json={"mentorId": mentor_id("Demo Industry Mentor"), "reason": "Needs industry project guidance"}), 201)["allocation"]
    assert new["reassigned_from_id"] == old["id"] and new["status"] == "active"
    rows = {a["id"]: a for a in ok(client.get("/api/tnp/mentors", headers=h(TNP)))["allocations"]}
    assert rows[old["id"]]["status"] == "reassigned" and rows[old["id"]]["end_reason"] == "Needs industry project guidance"
    assert [e["event"] for e in rows[old["id"]]["history"]][-1].startswith("Reassigned to")
    # the old mentor keeps read-only history but can no longer act for the student
    assert client.get(f"/api/mentor/students/{s06}", headers=h(MENTOR)).status_code == 200
    assert client.post("/api/mentor/feedback", headers=h(MENTOR), json={"studentId": s06, "comments": "x"}).status_code == 404


def test_mentor_change_request_reaches_tnp(client):
    from app.db import query_one
    alloc = ok(client.get("/api/mentor/allocations", headers=h(MENTOR)))["allocations"][0]
    assert client.post(f"/api/mentor/allocations/{alloc['id']}/change-request", headers=h(MENTOR), json={"kind": "Release"}).status_code == 400
    ok(client.post(f"/api/mentor/allocations/{alloc['id']}/change-request", headers=h(MENTOR), json={"kind": "Release", "reason": "Overloaded"}))
    row = next(a for a in ok(client.get("/api/tnp/mentors", headers=h(TNP)))["allocations"] if a["id"] == alloc["id"])
    assert row["change_request"] == "Release: Overloaded"
    assert query_one("SELECT COUNT(*) AS n FROM notifications WHERE title = 'Mentor requested an allocation change'")["n"] >= 1


def test_student_profile_has_every_section(client):
    s01 = sid_of("student01@example.test")
    d = ok(client.get(f"/api/mentor/students/{s01}", headers=h(MENTOR)))
    for key in ("profile", "summary", "allocations", "skills", "attestations", "attempts", "interviews", "github", "tasks", "vivas",
                "progress", "feedback", "meetings"):
        assert key in d
    assert d["profile"]["academicYear"] and d["attestations"] and d["attempts"]
    assert {c["type"] for c in d["summary"]["coMentors"]} == {"Industry Mentor"}
    assert d["summary"]["mentorCategory"] == "College Mentor" and d["summary"]["mentorshipStatus"]


S05 = "student05@example.test"
S06 = "student06@example.test"


def _task_for_student(client, email, task_id):
    return next(t for t in ok(client.get("/api/student/tasks", headers=h(email)))["tasks"] if t["id"] == task_id)


def test_task_lifecycle_keeps_every_submission_and_review(client):
    s05, s06 = sid_of(S05), sid_of(S06)
    bad = client.post("/api/mentor/tasks", headers=h(MENTOR), json={"studentIds": [s05], "title": "X", "skillName": "SQL",
                                                                     "description": "d", "dueDate": "2020-01-01"})
    assert bad.status_code == 400                   # deadline in the past
    bad = client.post("/api/mentor/tasks", headers=h(MENTOR), json={"studentIds": [s05], "title": "X", "skillName": "SQL", "description": "d",
                                                                     "dueDate": "2030-01-01", "resources": [{"title": "x", "url": "javascript:alert(1)"}]})
    assert bad.status_code == 400                   # only http(s) links
    up = ok(client.post("/api/mentor/task-resources", headers=h(MENTOR), files={"file": ("brief.txt", b"Read me first", "text/plain")}), 201)
    created = ok(client.post("/api/mentor/tasks", headers=h(MENTOR), json={
        "studentIds": [s05, s06], "title": "Query optimisation sprint", "skillName": "SQL", "taskType": "practice", "priority": "High",
        "description": "Optimise the three slow queries.", "expectedOutcomes": "Read EXPLAIN output.\nChoose indexes.",
        "startDate": "2029-12-01", "dueDate": "2030-01-01",
        "resources": [{"title": "Postgres EXPLAIN", "url": "https://www.postgresql.org/docs/current/using-explain.html"},
                      {"title": "Brief", "fileUrl": up["fileUrl"], "fileName": up["fileName"]}]}), 201)
    t05, t06 = (t["id"] for t in created["tasks"])
    lst = ok(client.get("/api/mentor/tasks", headers=h(MENTOR)))
    group = next(g for g in lst["assignments"] if t05 in g["taskIds"])
    assert group["students"] == 2 and group["counts"]["pending"] == 2

    mine = _task_for_student(client, S05, t05)
    assert mine["statusLabel"] == "Assigned" and mine["mentorName"] == "Demo Mentor" and mine["expected_outcomes"].startswith("Read")
    assert [r["kind"] for r in mine["resources"]] == ["link", "file"]
    name = up["fileUrl"].rsplit("/", 1)[1]
    assert client.get(f"/api/files/{name}/link", headers=h(S05)).status_code == 200      # student of the task
    assert client.get(f"/api/files/{name}/link", headers=h("student01@example.test")).status_code == 404

    assert client.post(f"/api/student/tasks/{t05}/submit", headers=h(S06), json={"submissionUrl": "https://x.io"}).status_code == 404
    ok(client.post(f"/api/student/tasks/{t05}/start", headers=h(S05)))
    assert client.post(f"/api/student/tasks/{t05}/start", headers=h(S05)).status_code == 409
    assert _task_for_student(client, S05, t05)["statusLabel"] == "In Progress"
    assert client.post(f"/api/student/tasks/{t05}/submit", headers=h(S05), json={}).status_code == 400
    assert client.post(f"/api/student/tasks/{t05}/submit", headers=h(S05), json={"submissionUrl": "ftp://x"}).status_code == 400
    r1 = ok(client.post(f"/api/student/tasks/{t05}/submit", headers=h(S05), data={"submissionNote": "first try"},
                        files={"file": ("plan.txt", b"EXPLAIN output", "text/plain")}))
    assert r1["attempt"] == 1
    ok(client.post(f"/api/student/tasks/{t05}/submit", headers=h(S05), json={"submissionUrl": "https://github.com/a/b", "submissionNote": "fixed typo"}))
    t = _task_for_student(client, S05, t05)
    assert t["statusLabel"] == "Submitted" and [x["status"] for x in t["submissions"]] == ["submitted", "superseded"]
    evidence = t["submissions"][1]["file_url"].rsplit("/", 1)[1]
    assert client.get(f"/api/files/{evidence}/link", headers=h(S05)).status_code == 200
    assert client.get(f"/api/files/{evidence}/link", headers=h(S06)).status_code == 404

    ok(client.post(f"/api/mentor/tasks/{t05}/start-review", headers=h(MENTOR)))
    assert _task_for_student(client, S05, t05)["statusLabel"] == "Under Review"
    assert client.post(f"/api/student/tasks/{t05}/submit", headers=h(S05), json={"submissionNote": "again"}).status_code == 409
    ok(client.post(f"/api/mentor/tasks/{t05}/review", headers=h(MENTOR), json={"decision": "revise", "corrections": "Add a composite index.", "score": 60}))
    t = _task_for_student(client, S05, t05)
    assert t["statusLabel"] == "Revision Requested" and t["canSubmit"] and t["submissions"][0]["corrections"] == "Add a composite index."
    ok(client.post(f"/api/student/tasks/{t05}/submit", headers=h(S05), json={"submissionUrl": "https://github.com/a/b", "submissionNote": "added index"}))
    mentor_view = next(x for x in ok(client.get("/api/mentor/tasks", headers=h(MENTOR)))["tasks"] if x["id"] == t05)
    assert mentor_view["stage"] == "submitted" and mentor_view["attempts"] == 3
    ok(client.post(f"/api/mentor/tasks/{t05}/review", headers=h(MENTOR), json={"decision": "approve", "score": 90, "feedback": "Well done"}))
    t = _task_for_student(client, S05, t05)
    assert t["statusLabel"] == "Completed" and t["score"] == 90 and not t["canSubmit"]
    assert [x["status"] for x in t["submissions"]] == ["approved", "revision_requested", "superseded"]
    events = [e["event"] for e in t["history"]]
    assert events == ["approved", "resubmitted", "revision_requested", "review_started", "replaced", "submitted", "started", "assigned"]
    summary = ok(client.get("/api/student/tasks", headers=h(S05)))["summary"]
    assert summary["completed"] >= 1 and summary["averageScore"] is not None
    profile = ok(client.get(f"/api/mentor/students/{s05}", headers=h(MENTOR)))
    assert profile["progress"]["tasks"]["completed"] >= 1 and any(x["id"] == t05 and x["history"] for x in profile["tasks"])

    # the mentor cannot jump the workflow; cancel / reopen are explicit
    assert client.put(f"/api/mentor/tasks/{t06}", headers=h(MENTOR), json={"status": "completed"}).status_code == 400
    ok(client.put(f"/api/mentor/tasks/{t06}", headers=h(MENTOR), json={"status": "cancelled", "reason": "Merged into another task"}))
    assert client.post(f"/api/student/tasks/{t06}/submit", headers=h(S06), json={"submissionNote": "x"}).status_code == 409
    ok(client.put(f"/api/mentor/tasks/{t06}", headers=h(MENTOR), json={"status": "reopen", "dueDate": "2030-02-01"}))
    assert _task_for_student(client, S06, t06)["statusLabel"] == "Assigned"


def test_open_task_past_its_deadline_is_overdue_until_submitted(client):
    from app.db import query
    s06 = sid_of(S06)
    created = ok(client.post("/api/mentor/tasks", headers=h(MENTOR), json={
        "studentIds": [s06], "title": "Late drill", "skillName": "SQL", "description": "d", "dueDate": "2030-01-01"}), 201)
    tid = created["tasks"][0]["id"]
    query("UPDATE learning_tasks SET due_date = '2020-01-01' WHERE id = $1", [tid])
    t = next(x for x in ok(client.get("/api/student/tasks", headers=h(S06)))["tasks"] if x["id"] == tid)
    assert t["stage"] == "overdue" and t["statusLabel"] == "Overdue" and t["canSubmit"]
    ok(client.post(f"/api/student/tasks/{tid}/submit", headers=h(S06), json={"submissionNote": "Sorry, late"}))
    t = next(x for x in ok(client.get("/api/student/tasks", headers=h(S06)))["tasks"] if x["id"] == tid)
    assert t["stage"] == "submitted" and t["lateSubmission"]


def test_legacy_submission_is_kept_when_reviewed(client):
    """A task submitted before submissions were recorded still gets its review stored as attempt 1."""
    from app.db import query_one
    s01 = sid_of("student01@example.test")
    legacy = query_one("SELECT id FROM learning_tasks WHERE student_id = $1 AND status = 'submitted' AND mentor_id IS NULL", [s01])
    ok(client.post(f"/api/mentor/tasks/{legacy['id']}/review", headers=h(MENTOR), json={"decision": "revise", "feedback": "Add tests"}))
    t = _task_for_student(client, "student01@example.test", legacy["id"])
    assert len(t["submissions"]) == 1 and t["submissions"][0]["feedback"] == "Add tests"


S01 = "student01@example.test"


def _my_request(client, email, req_id):
    return next(r for r in ok(client.get("/api/student/attestations", headers=h(email)))["requests"] if r["id"] == req_id)


def test_attestation_full_workflow_with_resubmission_practical_and_history(client):
    from app.db import query_one
    s05 = sid_of(S05)
    ev = query_one("""INSERT INTO evidence_items (student_id, college_id, type, title, source_url, linked_skills_json, status, ai_suggestion)
                      VALUES ($1, 1, 'project', 'Query optimiser notes', 'https://example.org/notes', '["PostgreSQL"]', 'Pending', 'Looks original')
                      RETURNING id""", [s05])["id"]
    bad = client.post("/api/student/attestations", headers=h(S05), json={"skillName": "PostgreSQL", "description": "too short"})
    assert bad.status_code == 400
    bad = client.post("/api/student/attestations", headers=h(S05), json={"skillName": "PostgreSQL", "description": "I tuned slow queries using indexes.",
                                                                           "evidenceIds": [1]})
    assert bad.status_code == 400                                       # not their evidence
    created = ok(client.post("/api/student/attestations", headers=h(S05), json={
        "skillName": "PostgreSQL", "description": "I tuned slow queries with composite indexes and EXPLAIN ANALYZE.", "evidenceIds": [ev]}), 201)
    rid = created["request"]["id"]
    assert client.post("/api/student/attestations", headers=h(S05), json={
        "skillName": "PostgreSQL", "description": "Duplicate request for the same skill", "evidenceIds": [ev]}).status_code == 409

    lst = ok(client.get("/api/mentor/attestations", headers=h(MENTOR)))["requests"]
    row = next(r for r in lst if r["id"] == rid)
    assert row["statusLabel"] == "Pending review" and row["evidenceCount"] == 1 and row["skillName"] == "PostgreSQL"
    d = ok(client.get(f"/api/mentor/attestations/{rid}", headers=h(MENTOR)))
    assert d["claim"]["description"].startswith("I tuned") and d["evidence"][0]["id"] == ev
    assert any("Looks original" in a["summary"] for a in d["aiAssessment"]) and d["request"]["canDecide"]
    assert d["student"]["name"] and d["history"][0]["event"] == "requested"

    # rejection and resubmission need their explanations; approval needs a proficiency level
    url = f"/api/mentor/attestations/{rid}/decision"
    assert client.post(url, headers=h(MENTOR), json={"decision": "reject"}).status_code == 400
    assert client.post(url, headers=h(MENTOR), json={"decision": "resubmit"}).status_code == 400
    assert client.post(url, headers=h(MENTOR), json={"decision": "approve"}).status_code == 400
    ok(client.post(url, headers=h(MENTOR), json={"decision": "resubmit", "corrections": "Add the EXPLAIN output before and after.",
                                                 "observations": "Notes are thin", "resubmissionDue": "2030-01-01"}))
    mine = _my_request(client, S05, rid)
    assert mine["statusLabel"] == "Resubmission requested" and mine["canResubmit"] and "EXPLAIN" in mine["corrections"]
    assert all("observations" not in e for e in mine["history"])        # internal notes stay with mentors
    assert client.post(url, headers=h(MENTOR), json={"decision": "approve", "proficiencyLevel": "Advanced"}).status_code == 409
    assert client.post(f"/api/student/attestations/{rid}/resubmit", headers=h(S05), json={}).status_code == 400
    ok(client.post(f"/api/student/attestations/{rid}/resubmit", headers=h(S05), json={"response": "Added before/after plans.",
                                                                                     "projectUrl": "https://github.com/a/b"}))
    assert _my_request(client, S05, rid)["attempt"] == 2

    # practical assessment before the final decision
    p = f"/api/mentor/attestations/{rid}/practical"
    ok(client.post(p, headers=h(MENTOR), json={"action": "schedule", "scheduledAt": "2030-01-02T10:00", "instructions": "Tune a live query"}))
    assert _my_request(client, S05, rid)["statusLabel"] == "Practical scheduled"
    assert client.post(p, headers=h(MENTOR), json={"action": "record", "rubric": {"understanding": 4}}).status_code == 400
    ok(client.post(p, headers=h(MENTOR), json={"action": "record", "observations": "Found the missing index in 5 minutes.",
                                               "rubric": {"understanding": 4, "ownership": 5, "walkthrough": 4, "questions": 4},
                                               "verdict": "Meets expectations"}))
    ok(client.post(url, headers=h(MENTOR), json={"decision": "approve", "proficiencyLevel": "Advanced", "comments": "Solid tuning skills",
                                                 "observations": "Practical confirmed the claim"}))
    req = query_one("SELECT * FROM mentor_requests WHERE id = $1", [rid])
    mentor_uid = query_one("SELECT id FROM users WHERE email = $1", [MENTOR])["id"]
    assert req["status"] == "completed" and req["decided_by"] == mentor_uid and req["decided_at"] and req["proficiency_level"] == "Advanced"
    skill = query_one("SELECT * FROM skills WHERE student_id = $1 AND name = 'PostgreSQL'", [s05])
    assert skill["state"] == "Verified" and skill["source"] == "Mentor Attestation" and skill["proficiency_level"] == "Advanced"
    events = [e["event"] for e in ok(client.get(f"/api/mentor/attestations/{rid}", headers=h(MENTOR)))["history"]]
    assert events == ["approved", "practical_recorded", "practical_scheduled", "resubmitted", "resubmission_requested", "requested"]
    assert client.post(url, headers=h(MENTOR), json={"decision": "reject", "comments": "x"}).status_code == 409
    profile = ok(client.get(f"/api/mentor/students/{s05}", headers=h(MENTOR)))
    assert any(a["id"] == rid and a["statusLabel"] == "Approved" and a["history"] for a in profile["attestations"])


def test_rejecting_an_attestation_keeps_the_reason_and_other_mentors_cannot_see_it(client):
    from app.db import query_one
    rid = query_one("SELECT id FROM mentor_requests WHERE title = 'Attest Backend Express API Contribution'")["id"]
    ok(client.post(f"/api/mentor/attestations/{rid}/decision", headers=h(MENTOR),
                   json={"decision": "reject", "comments": "Commits are not yours", "proficiencyLevel": None}))
    r = query_one("SELECT status, outcome_notes FROM mentor_requests WHERE id = $1", [rid])
    assert r == {"status": "rejected", "outcome_notes": "Commits are not yours"}
    assert client.get(f"/api/mentor/attestations/{rid}", headers=h(TNP)).status_code == 403


def test_github_project_verification_is_saved_and_shown_on_the_profile(client):
    s01 = sid_of(S01)
    url = "/api/mentor/github/verify"
    base = {"studentId": s01, "repoUrl": "https://github.com/expressjs/express"}
    assert client.post(url, headers=h(MENTOR), json={**base, "decision": "Verified"}).status_code == 400          # ownership needed
    assert client.post(url, headers=h(MENTOR), json={**base, "decision": "Rejected"}).status_code == 400          # reason needed
    assert client.post(url, headers=h(S01), json={**base, "decision": "Verified", "ownership": "Sole author"}).status_code == 403
    res = ok(client.post(url, headers=h(MENTOR), json={**base, "decision": "Verified", "ownership": "Major contributor", "qualityRating": 4,
                                                       "observations": "Clean middleware design", "comments": "Good work", "skills": ["Express.js"],
                                                       "analysis": {"fullName": "expressjs/express", "studentContributionPercent": 35}}))
    assert res["verification"]["decision"] == "Verified" and res["verification"]["contribution_pct"] == 35
    gh = next(x for x in ok(client.get("/api/mentor/github", headers=h(MENTOR)))["students"] if x["id"] == s01)
    assert gh["verification"]["status"] == "Verified" and gh["history"][0]["observations"] == "Clean middleware design"
    profile = ok(client.get(f"/api/mentor/students/{s01}", headers=h(MENTOR)))
    assert profile["github"]["verification"]["ownership"] == "Major contributor"
    from app.db import query_one
    assert query_one("SELECT state FROM skills WHERE student_id = $1 AND name = 'Express.js'", [s01])["state"] == "Verified"


# ---------------------------------------------------------------------------------------------------------------
# walkthrough / viva, assessment evaluation, interview rubric review
# ---------------------------------------------------------------------------------------------------------------
VIVA_RUBRIC_LOW = {"understanding": 2, "walkthrough": 2, "ownership": 3, "questions": 2}
VIVA_RUBRIC_HIGH = {"understanding": 5, "walkthrough": 4, "ownership": 5, "questions": 4}
QUESTIONS = [{"question": "Why a sliding window here?", "answer": "To bound memory per user.", "rating": 3}]


def _future(days=2):
    from datetime import datetime, timedelta
    return (datetime.now() + timedelta(days=days)).strftime("%Y-%m-%dT%H:%M")


def test_viva_schedule_reschedule_evaluate_and_attempt_history(client):
    from app.db import query_all, query_one
    hdr, s05 = h(MENTOR), sid_of(S05)
    src = ok(client.get(f"/api/mentor/vivas/sources/{s05}", headers=hdr))
    attempt_src = next(x for x in src["sources"] if x["type"] == "mock_attempt")
    skill = next(k for k in src["skills"] if k["state"] != "Verified")
    base = {"studentId": s05, "requestType": "walkthrough", "title": "Rate limiter walkthrough", "sourceType": "mock_attempt",
            "sourceId": attempt_src["id"], "skillId": skill["id"], "instructions": "Bring your machine-test code."}
    assert client.post("/api/mentor/vivas", headers=hdr, json={**base, "scheduledAt": "2020-01-01T10:00"}).status_code == 400
    other = sid_of("student02@example.test")
    assert client.post("/api/mentor/vivas", headers=hdr, json={**base, "studentId": other, "scheduledAt": _future()}).status_code == 404
    first = ok(client.post("/api/mentor/vivas", headers=hdr, json={**base, "scheduledAt": _future()}), 201)["session"]
    assert first["source_label"].startswith("Mock assessment attempt") and first["instructions"]

    assert client.post(f"/api/mentor/vivas/{first['id']}/reschedule", headers=hdr, json={"scheduledAt": _future(3)}).status_code == 400
    ok(client.post(f"/api/mentor/vivas/{first['id']}/reschedule", headers=hdr, json={"scheduledAt": _future(3), "reason": "Lab clash"}))
    d = ok(client.get(f"/api/mentor/vivas/{first['id']}", headers=hdr))
    assert d["session"]["reschedule_count"] == 1 and [e["event"] for e in d["events"]] == ["scheduled", "rescheduled"]
    assert d["source"]["attempt"]["id"] == attempt_src["id"] and d["session"]["attemptNo"] == 1

    body = {"questions": QUESTIONS, "rubric": VIVA_RUBRIC_LOW, "verdict": "Needs improvement", "outcome": "follow_up",
            "observations": "Could not explain eviction of old timestamps."}
    assert client.post(f"/api/mentor/vivas/{first['id']}/evaluate", headers=hdr, json=body).status_code == 400  # no recommendations
    assert client.post(f"/api/mentor/vivas/{first['id']}/evaluate", headers=hdr,
                       json={**body, "questions": [{"question": "Q?", "answer": ""}], "recommendations": "x"}).status_code == 400
    r1 = ok(client.post(f"/api/mentor/vivas/{first['id']}/evaluate", headers=hdr, json={**body, "recommendations": "Re-implement with a deque."}))
    assert r1["status"] == "follow_up" and r1["attempt"]["attempt_no"] == 1 and r1["attempt"]["trend"] == "first"
    assert client.post(f"/api/mentor/vivas/{first['id']}/evaluate", headers=hdr, json=body).status_code == 409

    second = ok(client.post("/api/mentor/vivas", headers=hdr, json={"previousRequestId": first["id"], "scheduledAt": _future(5)}), 201)["session"]
    assert second["subject_key"] == query_one("SELECT subject_key FROM mentor_requests WHERE id = $1", [first["id"]])["subject_key"]
    r2 = ok(client.post(f"/api/mentor/vivas/{second['id']}/evaluate", headers=hdr, json={
        "questions": QUESTIONS * 2, "rubric": VIVA_RUBRIC_HIGH, "verdict": "Exceeds expectations", "outcome": "passed",
        "observations": "Clear, owns the code.", "strengths": "Edge cases", "codeNotes": "Deque-based window, O(1) amortised.",
        "proficiencyLevel": "Advanced"}))
    a2 = r2["attempt"]
    assert a2["attempt_no"] == 2 and a2["trend"] == "improved" and a2["previous_score_pct"] == r1["attempt"]["score_pct"]
    assert a2["code_reviewed"] and r2["status"] == "completed"
    k = query_one("SELECT * FROM skills WHERE id = $1", [skill["id"]])
    assert k["state"] == "Verified" and k["proficiency_level"] == "Advanced"
    d2 = ok(client.get(f"/api/mentor/vivas/{second['id']}", headers=hdr))
    assert [a["attempt_no"] for a in d2["attempts"]] == [1, 2] and len(d2["sessionsForSubject"]) == 2

    third = ok(client.post("/api/mentor/vivas", headers=hdr, json={**base, "title": "Extra viva", "sourceType": "other",
                                                                   "sourceId": None, "scheduledAt": _future()}), 201)["session"]
    assert client.post(f"/api/mentor/vivas/{third['id']}/cancel", headers=hdr, json={}).status_code == 400
    ok(client.post(f"/api/mentor/vivas/{third['id']}/cancel", headers=hdr, json={"reason": "Student unwell"}))
    assert client.post(f"/api/mentor/vivas/{third['id']}/evaluate", headers=hdr, json=body).status_code == 409
    sessions = {x["id"]: x for x in ok(client.get("/api/mentor/vivas", headers=hdr))["sessions"]}
    assert sessions[third["id"]]["status"] == "cancelled" and sessions[second["id"]]["latestAttempt"]["attempt_no"] == 2

    profile = ok(client.get(f"/api/mentor/students/{s05}", headers=hdr))
    mine = [v for v in profile["vivaAttempts"] if v["request_id"] in (first["id"], second["id"])]
    assert [v["attempt_no"] for v in mine] == [1, 2] and len(profile["progress"]["vivaTrend"]) == len(profile["vivaAttempts"])
    assert len(query_all("SELECT id FROM mentor_feedback WHERE student_id = $1 AND related_type = 'viva'", [s05])) == 2


def _attempt_with_answers(s05):
    import json
    from app.db import query_one
    seeded = query_one("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id LIMIT 1", [s05])
    answers = {"aptitudeAnswers": {"0": 2, "1": 0, "2": 2, "3": 0, "4": 1}, "machineCode": "def allow_request(u, ts):\n    return True",
               "interviewAnswers": ["Pooling reuses connections.", "I fixed an off-by-one.", "Rules as data."],
               "interviewEvaluation": {"questionEvaluations": [{"id": i + 1, "score": 12, "maxMarks": 20, "feedback": f"fb{i}"} for i in range(3)],
                                       "overallFeedback": "Decent", "readinessVerdict": "Almost ready"}}
    return query_one(
        """INSERT INTO mock_attempts (mock_drive_id, student_id, college_id, target_role, aptitude_score, aptitude_total, machine_score,
               machine_total, coding_score, coding_total, interview_score, interview_total, status, weak_topics_json, reason_codes_json,
               answers_json, feedback) VALUES ($1,$2,$3,'Backend Developer',18,30,6,20,0,0,12,20,'Completed','[]','[]',$4,'Auto') RETURNING *""",
        [seeded["mock_drive_id"], s05, seeded["college_id"], json.dumps(answers)])


def test_assessment_detail_review_versions_and_machine_scores_untouched(client):
    from app.db import query_all, query_one
    hdr, s05 = h(MENTOR), sid_of(S05)
    a = _attempt_with_answers(s05)
    d = ok(client.get(f"/api/mentor/assessments/{a['id']}", headers=hdr))
    keys = [i["key"] for i in d["items"]]
    assert "aptitude:0" in keys and "machine:0" in keys and "interview:2" in keys
    apt0 = next(i for i in d["items"] if i["key"] == "aptitude:0")
    assert apt0["correct"] is True and apt0["machineMarks"] == apt0["maxMarks"] == 6
    assert next(i for i in d["items"] if i["key"] == "machine:0")["code"].startswith("def allow_request")
    assert next(i for i in d["items"] if i["key"] == "interview:1")["aiFeedback"] == "fb1"
    assert d["machine"]["pct"] == 51.4 and d["machine"]["score"] == 36 and len(d["previousAttempts"]) == 2 and d["comparison"]["machine"]["previous"] is not None
    assert d["student"]["name"] and d["drive"]["title"]

    marks = {i["key"]: {"marks": i["machineMarks"]} for i in d["items"]}
    marks["machine:0"] = {"marks": 10, "comment": "Logic is right, edge cases missing."}
    review = {"marks": marks, "rubric": {"problem_solving": 3, "code_quality": 3, "domain_knowledge": 4, "communication": 3},
              "verdict": "Meets expectations", "finalResult": "Pass with improvement plan", "strengths": "SQL", "weaknesses": "Edge cases",
              "recommendations": "Practise boundary tests.",
              "recommendedTasks": [{"title": "Boundary tests kata", "skillName": "Python", "description": "Write 10 boundary tests.",
                                    "dueDate": "2030-01-01", "assign": True}]}
    bad = dict(marks); bad.pop("aptitude:3")
    assert client.post(f"/api/mentor/assessments/{a['id']}/review", headers=hdr, json={**review, "marks": bad}).status_code == 400
    assert client.post(f"/api/mentor/assessments/{a['id']}/review", headers=hdr,
                       json={**review, "marks": {**marks, "machine:0": {"marks": 99}}}).status_code == 400
    assert client.post(f"/api/mentor/assessments/{a['id']}/review", headers=hdr, json={**review, "strengths": ""}).status_code == 400

    before = query_one("SELECT * FROM mock_attempts WHERE id = $1", [a["id"]])
    r1 = ok(client.post(f"/api/mentor/assessments/{a['id']}/review", headers=hdr, json=review))["review"]
    assert r1["version"] == 1 and r1["machine_score"] == 36 and r1["mentor_score"] == 40 and len(r1["createdTaskIds"]) == 1
    assert next(m for m in r1["marks"] if m["key"] == "machine:0")["adjusted"] is True
    assert query_one("SELECT * FROM mock_attempts WHERE id = $1", [a["id"]]) == before     # automated result untouched
    task = query_one("SELECT * FROM learning_tasks WHERE id = $1", [r1["createdTaskIds"][0]])
    assert task["student_id"] == s05 and task["mentor_id"] is not None

    ok(client.post(f"/api/mentor/assessments/{a['id']}/review", headers=hdr, json={**review, "recommendedTasks": [], "finalResult": "Pass"}))
    d2 = ok(client.get(f"/api/mentor/assessments/{a['id']}", headers=hdr))
    assert [r["version"] for r in d2["reviews"]] == [1, 2] and d2["latestReview"]["final_result"] == "Pass"
    listed = next(x for x in ok(client.get("/api/mentor/assessments", headers=hdr))["attempts"] if x["id"] == a["id"])
    assert listed["review"]["version"] == 2 and listed["trend"] in ("improved", "declined", "consistent")
    dash = ok(client.get("/api/mentor/dashboard", headers=hdr))
    assert not any(x["title"] == f"Evaluate mock assessment #{a['id']}" for x in dash["actionCentre"])

    legacy = query_one("SELECT id FROM mock_attempts WHERE student_id = $1 ORDER BY id LIMIT 1", [s05])["id"]
    old = ok(client.get(f"/api/mentor/assessments/{legacy}", headers=hdr))
    assert {i["key"] for i in old["items"]} >= {"aptitude:all", "machine:0", "interview:all"}
    assert all(i["machineMarks"] is not None for i in old["items"])
    other_attempts = query_all("SELECT id FROM mock_attempts WHERE student_id = $1", [sid_of("student02@example.test")])
    if other_attempts:
        assert client.get(f"/api/mentor/assessments/{other_attempts[0]['id']}", headers=hdr).status_code == 404


CRITERIA = ("communication", "technical_knowledge", "problem_solving", "coding_ability", "project_explanation", "confidence_presentation")


def test_interview_rubric_reports_compare_with_previous(client):
    import json
    from app.db import query_one
    hdr, s05 = h(MENTOR), sid_of(S05)
    crit = {k: {"score": 5, "comments": f"{k} ok", "strengths": "s", "improvements": "i"} for k in CRITERIA}
    base = {"studentId": s05, "sourceType": "live", "title": "Panel mock with alumni", "interviewDate": "2026-12-01",
            "criteria": crit, "strengths": "Calm", "weaknesses": "Shallow DB answers", "recommendations": "Revise indexing"}
    missing = {**crit, "coding_ability": {"score": 5}}
    assert client.post("/api/mentor/interview-reviews", headers=hdr, json={**base, "criteria": missing}).status_code == 400
    assert client.post("/api/mentor/interview-reviews", headers=hdr, json={**base, "sourceType": "interview_submission", "sourceId": 999999}).status_code == 404
    first = ok(client.post("/api/mentor/interview-reviews", headers=hdr, json=base), 201)["report"]
    assert first["overall_pct"] == 50.0 and first["readiness"] == "Needs more practice"

    college = query_one("SELECT college_id FROM student_profiles WHERE id = $1", [s05])["college_id"]
    test_id = query_one("INSERT INTO mock_interview_tests (college_id, title, target_role) VALUES ($1,'AI screen','Backend Developer') RETURNING id", [college])["id"]
    sub = query_one(
        """INSERT INTO mock_interview_submissions (test_id, student_id, college_id, questions_json, answers_json, evaluation_json, total_score,
               max_score, status) VALUES ($1,$2,$3,$4,$5,$6,64,100,'evaluated') RETURNING id""",
        [test_id, s05, college, json.dumps([{"id": 1, "question": "Explain ACID"}]), json.dumps(["Atomicity..."]),
         json.dumps({"questionEvaluations": [{"id": 1, "score": 13, "maxMarks": 20, "feedback": "ok"}], "readinessVerdict": "Almost"})])["id"]
    queue = ok(client.get("/api/mentor/interview-reviews", headers=hdr))["queue"]
    assert any(q["id"] == sub for q in queue)
    ctx = ok(client.get(f"/api/mentor/interview-reviews/context/{s05}?sourceType=interview_submission&sourceId={sub}", headers=hdr))
    assert ctx["transcript"]["questions"][0]["aiFeedback"] == "ok" and ctx["previousReport"]["id"] == first["id"]

    better = {k: {**v, "score": 8} for k, v in crit.items()}
    better["communication"]["score"] = 5
    second = ok(client.post("/api/mentor/interview-reviews", headers=hdr, json={**base, "sourceType": "interview_submission",
                                                                              "sourceId": sub, "title": "", "criteria": better}), 201)["report"]
    assert second["title"] == "AI screen" and second["readiness"] == "Nearly ready"
    assert client.post("/api/mentor/interview-reviews", headers=hdr, json={**base, "sourceType": "interview_submission", "sourceId": sub}).status_code == 409

    rep = ok(client.get(f"/api/mentor/interview-reviews/{second['id']}", headers=hdr))
    comp = {c["key"]: c for c in rep["comparison"]}
    assert comp["technical_knowledge"]["trend"] == "improved" and comp["communication"]["trend"] == "consistent"
    assert rep["overallTrend"] == "improved" and rep["previous"]["id"] == first["id"] and len(rep["history"]) == 2
    assert rep["mentor"]["name"] and rep["transcript"]["questions"][0]["answer"] == "Atomicity..."
    over = ok(client.get("/api/mentor/interview-reviews", headers=hdr))
    row = next(x for x in over["students"] if x["studentId"] == s05)
    assert row["reports"] == 2 and row["trend"] == "improved" and not any(q["id"] == sub for q in over["queue"])
    profile = ok(client.get(f"/api/mentor/students/{s05}", headers=hdr))
    assert profile["interviewReports"][0]["id"] == second["id"] and profile["interviewReports"][0]["trend"] == "improved"
    other = sid_of("student02@example.test")
    assert client.post("/api/mentor/interview-reviews", headers=hdr, json={**base, "studentId": other}).status_code == 404


# ---------------------------------------------------------------------------------------------------------------
# progress tracking, interventions, meetings & follow-ups
# ---------------------------------------------------------------------------------------------------------------
def test_progress_comparisons_come_from_recorded_history(client):
    from app.db import query, query_all, query_one
    hdr, s05 = h(MENTOR), sid_of(S05)
    start = query_one("SELECT started_at, created_at FROM mentor_allocations WHERE student_id = $1 AND status = 'active' ORDER BY id LIMIT 1", [s05])
    start_day = str(start["started_at"] or start["created_at"])[:10]
    college = query_one("SELECT college_id FROM student_profiles WHERE id = $1", [s05])["college_id"]
    query("DELETE FROM progress_snapshots WHERE student_id = $1", [s05])   # control the history this test compares against
    # an older record from before mentorship: 55% readiness, Java only claimed
    query("""INSERT INTO progress_snapshots (college_id, student_id, readiness, verified_skills, pending_skills, skills_json, source, created_at)
             VALUES ($1,$2,55,0,1,$3,'seed','2020-01-01T00:00:00Z')""", [college, s05, '{"Java": {"state": "Claimed", "proficiency": null, "confidence": 40}}'])
    query("""INSERT INTO learning_tasks (student_id, college_id, skill_name, title, description, task_type, due_date, status, assigned_at, created_at)
             VALUES ($1,$2,'SQL','Old task','x','practice','2020-02-01','completed','2020-01-05T00:00:00Z','2020-01-05T00:00:00Z')""", [s05, college])

    d = ok(client.get(f"/api/mentor/progress/{s05}", headers=hdr))
    cur = d["current"]["readiness"]
    since = d["comparisons"]["readiness"]["sinceMentorship"]
    assert since["previous"] == 55 and since["delta"] == round(cur - 55, 1)
    assert since["direction"] == ("improved" if cur > 55 else "declined" if cur < 55 else "unchanged")
    snaps = query_all("SELECT readiness FROM progress_snapshots WHERE student_id = $1 ORDER BY created_at, id", [s05])
    assert snaps[-1]["readiness"] == cur                       # the current figure is itself a stored record now
    prev = d["comparisons"]["readiness"]["previous"]
    assert prev["previous"] is None or prev["delta"] == round(cur - prev["previous"], 1)

    machine = d["comparisons"]["assessments"]["machine"]
    assert machine["count"] == 2 and machine["firstVsLatest"]["previous"] == 77.1 and machine["firstVsLatest"]["current"] == 44.3
    assert machine["firstVsLatest"]["delta"] == -32.8 and machine["firstVsLatest"]["direction"] == "declined"
    tasks = d["comparisons"]["tasks"]
    assert tasks["before"]["total"] == 1 and tasks["before"]["completionPct"] == 100.0 and tasks["after"]["total"] >= 1
    assert d["comparisons"]["mentorshipStart"][:10] == start_day
    java = next(c for c in d["comparisons"]["competencies"]["items"] if c["name"] == "Java")
    assert java["before"]["state"] == "Claimed"

    # a real change: the mentor verifies Java, then the comparison shows it as improved
    skill = query_one("SELECT id FROM skills WHERE student_id = $1 AND name = 'Java'", [s05])
    if skill:
        ok(client.post(f"/api/mentor/skills/{skill['id']}/assess", headers=hdr, json={"decision": "verify", "confidence": 85, "notes": "Live coding check"}))
        d2 = ok(client.get(f"/api/mentor/progress/{s05}", headers=hdr))
        java2 = next(c for c in d2["comparisons"]["competencies"]["items"] if c["name"] == "Java")
        assert java2["current"]["state"] == "Verified" and java2["change"] == "improved"
        assert any(v["name"] == "Java" for v in d2["current"]["verifiedSkills"])
        assert len(d2["history"]) > len(d["history"])          # the change was captured as a new snapshot

    listing = ok(client.get("/api/mentor/progress", headers=hdr))
    row = next(x for x in listing["students"] if x["id"] == s05)
    assert row["readinessSinceMentorship"]["previous"] == 55 and row["assessmentChange"]["direction"] == "declined"


def test_readiness_recalculation_keeps_the_old_score_as_history(client):
    from app.db import query, query_all, query_one
    s06 = sid_of(S06)
    query("DELETE FROM progress_snapshots WHERE student_id = $1", [s06])
    query("UPDATE student_profiles SET readiness_score = 3 WHERE id = $1", [s06])   # stale stored score
    ok(client.get(f"/api/mentor/progress/{s06}", headers=h(MENTOR)))
    rows = query_all("SELECT readiness, source FROM progress_snapshots WHERE student_id = $1 ORDER BY id", [s06])
    current = query_one("SELECT readiness_score FROM student_profiles WHERE id = $1", [s06])["readiness_score"]
    assert rows[0]["source"] == "baseline" and rows[0]["readiness"] == 3
    assert rows[1]["source"] == "readiness_update" and rows[1]["readiness"] == current


def test_intervention_records_gaps_follow_up_and_outcome(client):
    hdr, s05 = h(MENTOR), sid_of(S05)
    base = {"studentId": s05, "reason": "Falling mock scores", "learningGaps": "SQL joins; time management", "actionPlan": "Daily SQL drill",
            "followUpDate": "2030-01-10", "priority": "High", "observations": "Anxious during tests"}
    assert client.post("/api/mentor/interventions", headers=hdr, json={**base, "learningGaps": ""}).status_code == 400
    assert client.post("/api/mentor/interventions", headers=hdr, json={**base, "followUpDate": "2020-01-01"}).status_code == 400
    iv = ok(client.post("/api/mentor/interventions", headers=hdr, json=base), 201)["intervention"]
    assert iv["learning_gaps"] and iv["observations"] and iv["readiness_before"] is not None
    assert client.post("/api/mentor/interventions", headers=hdr, json=base).status_code == 409
    ok(client.put(f"/api/mentor/interventions/{iv['id']}", headers=hdr, json={"status": "In Progress", "observations": "More confident now"}))
    assert client.put(f"/api/mentor/interventions/{iv['id']}", headers=hdr, json={"status": "Completed"}).status_code == 400
    done = ok(client.put(f"/api/mentor/interventions/{iv['id']}", headers=hdr, json={"status": "Completed", "outcomeNotes": "Scores back above 60%"}))
    assert done["readinessChange"]["previous"] == iv["readiness_before"]
    assert client.put(f"/api/mentor/interventions/{iv['id']}", headers=hdr, json={"status": "In Progress"}).status_code == 409
    d = ok(client.get(f"/api/mentor/progress/{s05}", headers=hdr))
    mine = next(x for x in d["current"]["interventions"] if x["id"] == iv["id"])
    assert mine["status"] == "Completed" and mine["closed_at"] and mine["observations"] == "More confident now"
    assert [h_["status"] for h_ in mine["history"]] == ["Pending", "In Progress", "Completed"]


def test_meetings_follow_ups_history_and_privacy(client):
    from app.db import query, query_all, query_one
    hdr, s05 = h(MENTOR), sid_of(S05)
    m = ok(client.post("/api/mentor/meetings", headers=hdr, json={"studentId": s05, "title": "Exam stress check-in", "scheduledAt": "2026-12-01T10:00",
                                                               "agenda": "Review study plan"}), 201)["meeting"]
    assert client.put(f"/api/mentor/meetings/{m['id']}", headers=hdr, json={"status": "completed"}).status_code == 400
    private = "PRIVATE-NOTE family situation"
    ok(client.put(f"/api/mentor/meetings/{m['id']}", headers=hdr, json={
        "status": "completed", "notes": private, "studentConcerns": "PRIVATE-CONCERN sleep", "recommendations": "Two Pomodoro blocks a day",
        "actionItems": "Share timetable", "followUpDate": "2026-12-05"}))
    user_id = query_one("SELECT user_id FROM student_profiles WHERE id = $1", [s05])["user_id"]
    msgs = " ".join(n["message"] or "" for n in query_all("SELECT message FROM notifications WHERE user_id = $1", [user_id]))
    assert "Two Pomodoro blocks" in msgs and "PRIVATE-NOTE" not in msgs and "PRIVATE-CONCERN" not in msgs
    lst = {x["id"]: x for x in ok(client.get("/api/mentor/meetings", headers=hdr))["meetings"]}
    assert lst[m["id"]]["follow_up_status"] == "pending" and lst[m["id"]]["followUpState"] == "overdue"
    assert client.put(f"/api/mentor/meetings/{m['id']}", headers=hdr, json={"followUpDate": "2026-11-01"}).status_code == 400

    child = ok(client.post("/api/mentor/meetings", headers=hdr, json={"studentId": s05, "title": "Follow-up", "scheduledAt": "2026-12-06T10:00",
                                                                   "parentMeetingId": m["id"]}), 201)["meeting"]
    assert child["meeting_type"] == "Follow-up" and child["parent_meeting_id"] == m["id"]
    ok(client.put(f"/api/mentor/meetings/{child['id']}", headers=hdr, json={"status": "completed", "notes": "Timetable followed"}))
    parent = query_one("SELECT * FROM mentor_meetings WHERE id = $1", [m["id"]])
    assert parent["follow_up_status"] == "done" and parent["follow_up_completed_at"]

    other = ok(client.post("/api/mentor/meetings", headers=hdr, json={"studentId": s05, "title": "Resume review", "scheduledAt": "2026-12-02T10:00"}), 201)["meeting"]
    ok(client.put(f"/api/mentor/meetings/{other['id']}", headers=hdr, json={"status": "completed", "notes": "ok", "followUpDate": "2026-12-09"}))
    assert client.put(f"/api/mentor/meetings/{other['id']}", headers=hdr, json={"followUpStatus": "done"}).status_code == 400
    ok(client.put(f"/api/mentor/meetings/{other['id']}", headers=hdr, json={"followUpStatus": "done", "followUpNotes": "Resume re-uploaded"}))
    events = [e["event"] for e in {x["id"]: x for x in ok(client.get("/api/mentor/meetings", headers=hdr))["meetings"]}[other["id"]]["history"]]
    assert events[0] == "Scheduled" and "Marked completed" in events and events[-1] == "Follow-up completed"
    profile = ok(client.get(f"/api/mentor/students/{s05}", headers=hdr))
    assert {m["id"], child["id"], other["id"]} <= {x["id"] for x in profile["meetings"]}

    # nobody else can read the notes: other roles are refused, another mentor of the same student sees none of them
    for email in ("recruiter@example.test", TNP, S05):
        assert client.get("/api/mentor/meetings", headers=h(email)).status_code == 403
    query_one("INSERT INTO users (college_id, role, name, email, password_hash) VALUES (1, 'mentor', 'Co Mentor', 'co-mentor@example.test', 'x') RETURNING id")
    ok(client.get("/api/mentor/dashboard", headers=h("co-mentor@example.test")))
    co_id = query_one("SELECT id FROM mentors WHERE email = 'co-mentor@example.test'")["id"]
    query("INSERT INTO mentor_allocations (college_id, mentor_id, student_id, status, allocation_type) VALUES (1, $1, $2, 'active', 'Skill')", [co_id, s05])
    co = h("co-mentor@example.test")
    assert ok(client.get(f"/api/mentor/students/{s05}", headers=co))["meetings"] == []
    assert ok(client.get("/api/mentor/meetings", headers=co))["meetings"] == []
    assert client.put(f"/api/mentor/meetings/{m['id']}", headers=co, json={"notes": "x"}).status_code == 404
    assert private not in str(ok(client.get(f"/api/mentor/progress/{s05}", headers=co)))


def test_history_is_a_chronological_log_of_completed_activities(client):
    from app.db import query, query_one
    hdr, s05 = h(MENTOR), sid_of(S05)
    # do real work: assign + review a task, reject a skill, record feedback, hold a meeting and close its follow-up
    task_id = ok(client.post("/api/mentor/tasks", headers=hdr, json={"studentIds": [s05], "title": "History drill", "skillName": "SQL",
                                                                     "dueDate": "2030-01-01", "taskType": "practice", "description": "Write three joins."}), 201)["tasks"][0]["id"]
    ok(client.post(f"/api/student/learning-path/{task_id}/submit", headers=h(S05), json={"submissionUrl": "https://github.com/x/y", "submissionNote": "done"}))
    ok(client.post(f"/api/mentor/tasks/{task_id}/review", headers=hdr, json={"decision": "approve", "score": 91, "feedback": "Clean joins"}))
    skill = query_one("SELECT id FROM skills WHERE student_id = $1 AND name = 'Java'", [s05])
    ok(client.post(f"/api/mentor/skills/{skill['id']}/assess", headers=hdr, json={"decision": "reject", "notes": "Needs an OOP project"}))
    ok(client.post("/api/mentor/feedback", headers=hdr, json={"studentId": s05, "category": "Technical", "rating": 4, "improvements": "Practise DP"}), 201)
    m = ok(client.post("/api/mentor/meetings", headers=hdr, json={"studentId": s05, "title": "History check-in", "scheduledAt": "2026-12-01T10:00"}), 201)["meeting"]
    ok(client.put(f"/api/mentor/meetings/{m['id']}", headers=hdr, json={"status": "completed", "notes": "PRIVATE-HISTORY-NOTE", "recommendations": "Mock weekly",
                                                                       "followUpDate": "2026-12-05"}))
    ok(client.put(f"/api/mentor/meetings/{m['id']}", headers=hdr, json={"followUpStatus": "done", "followUpNotes": "Checked mocks"}))

    d = ok(client.get("/api/mentor/history", headers=hdr))
    items = d["items"]
    stamps = [x["at"].rstrip("Z")[:19] for x in items if x["at"]]
    assert stamps == sorted(stamps, reverse=True)            # newest first
    by = {(x["type"], x["title"]) for x in items}
    assert ("task_assigned", "History drill") in by and ("submission_review", "History drill (attempt 1)") in by
    assert ("verification", "Skill: Java") in by and ("meeting", "History check-in") in by and ("follow_up", "Follow-up: History check-in") in by
    review = next(x for x in items if x["type"] == "submission_review" and x["title"].startswith("History drill"))
    assert review["outcome"] == "Approved" and review["score"] == 91 and review["studentName"] and review["mentor"] == "Demo Mentor"
    assert review["link"] == {"page": "tasks", "filter": {"taskId": task_id, "status": "all"}}
    rejected = next(x for x in items if x["title"] == "Skill: Java")
    assert rejected["outcome"] == "Rejected" and "OOP project" in rejected["comments"]
    meeting = next(x for x in items if x["type"] == "meeting" and x["title"] == "History check-in")
    assert meeting["outcome"] == "Held" and "PRIVATE-HISTORY-NOTE" not in str(meeting)   # notes stay in the meeting record
    # seeded completed work is there too: viva, interview reports, attestation decisions, assessment-free feedback
    types = {x["type"] for x in items}
    assert {"viva", "feedback", "task_assigned", "meeting", "follow_up", "verification", "submission_review"} <= types

    # filters: student, type, outcome, status and date range
    only = ok(client.get(f"/api/mentor/history?type=verification&outcome=Rejected&studentId={s05}", headers=hdr))["items"]
    assert only and all(x["type"] == "verification" and x["outcome"] == "Rejected" and x["studentId"] == s05 for x in only)
    dated = ok(client.get("/api/mentor/history?from=2026-12-01&to=2026-12-01", headers=hdr))["items"]
    assert dated and all(x["at"][:10] == "2026-12-01" for x in dated)
    assert {f["value"] for f in d["facets"]["types"]} >= {"attestation", "assessment_review", "interview_review", "viva", "meeting"}
    assert any(st["id"] == s05 for st in d["facets"]["students"])

    # another mentor's history is their own: none of this mentor's activity shows up
    query_one("INSERT INTO users (college_id, role, name, email, password_hash) VALUES (1, 'mentor', 'Other Mentor', 'other-mentor@example.test', 'x') RETURNING id")
    other = ok(client.get("/api/mentor/history", headers=h("other-mentor@example.test")))
    assert other["items"] == []
    for email in ("recruiter@example.test", TNP, S05):
        assert client.get("/api/mentor/history", headers=h(email)).status_code == 403


def test_student_report_is_built_from_records_and_scoped(client):
    from app.db import query, query_one
    hdr, s05, s06 = h(MENTOR), sid_of(S05), sid_of("student06@example.test")
    listing = ok(client.get("/api/mentor/reports/students", headers=hdr))["students"]
    assert {x["id"] for x in listing} >= {s05, s06}
    r = ok(client.get(f"/api/mentor/reports/students/{s05}", headers=hdr))
    assert r["student"]["id"] == s05 and r["readiness"]["sinceMentorship"]["previous"] is not None
    assert r["readiness"]["sinceMentorship"]["delta"] == round(r["readiness"]["current"] - r["readiness"]["sinceMentorship"]["previous"], 1)
    assert len(r["assessments"]["attempts"]) == 2 and r["assessments"]["machine"]["firstVsLatest"]["direction"] == "declined"
    assert r["vivas"]["items"] and r["vivas"]["items"][0]["outcome"]
    assert r["tasks"]["summary"]["total"] >= 1 and r["mentorship"]["interventions"]
    assert any(o["source"].startswith("Meeting:") for o in r["observations"])          # this mentor's own meeting notes
    assert any(x["source"].startswith("Intervention plan") for x in r["recommendations"])
    r6 = ok(client.get(f"/api/mentor/reports/students/{s06}", headers=hdr))
    assert r6["interviewReadiness"]["latest"]["readiness"] == "Nearly ready" and r6["interviewReadiness"]["comparison"]["firstVsLatest"]["direction"] == "improved"
    assert len(r6["interviewReadiness"]["latest"]["criteria"]) == 6

    # unauthorised: unallocated students, other roles, and another mentor's private notes
    assert client.get(f"/api/mentor/reports/students/{sid_of('student02@example.test')}", headers=hdr).status_code == 404
    for email in ("recruiter@example.test", TNP, S05):
        assert client.get(f"/api/mentor/reports/students/{s05}", headers=h(email)).status_code == 403
    query_one("INSERT INTO users (college_id, role, name, email, password_hash) VALUES (1, 'mentor', 'Co Mentor', 'co-mentor2@example.test', 'x') RETURNING id")
    ok(client.get("/api/mentor/dashboard", headers=h("co-mentor2@example.test")))
    co_id = query_one("SELECT id FROM mentors WHERE email = 'co-mentor2@example.test'")["id"]
    query("INSERT INTO mentor_allocations (college_id, mentor_id, student_id, status, allocation_type) VALUES (1, $1, $2, 'active', 'Skill')", [co_id, s05])
    co = ok(client.get(f"/api/mentor/reports/students/{s05}", headers=h("co-mentor2@example.test")))
    assert co["observations"] == [] and co["mentorship"]["meetingsHeld"] == 0
    assert "Agreed a 3-week SQL" not in str(co)                                        # seeded private meeting notes
