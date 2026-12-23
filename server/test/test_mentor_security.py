"""Evidence access, role-based permissions and the audit trail of the Mentor / Assessor Portal, end to end on the
seeded SQLite database. Every rule is checked against the backend, never the UI."""
import json

import pytest

from test_mentor_portal import client, h, ok, sid_of  # noqa: F401  (client is a fixture)

MENTOR = "mentor@example.test"
TNP = "placement-officer-a@example.test"
COORD = "coordinator@example.test"
RECRUITER = "recruiter@example.test"
S05 = "student05@example.test"


@pytest.fixture
def uploads(client, tmp_path, monkeypatch):
    """Files live in a temporary upload folder for the test, never in the real uploads directory."""
    import sys
    fs = sys.modules["app.services.file_store"]
    monkeypatch.setattr(fs, "LEGACY_DIRS", {"files": tmp_path, "branding": tmp_path / "branding"})     # legacy on-disk files are still served
    return tmp_path


def _evidence(student_id, title, file_url=None, skills=("Java",), status="Pending"):
    from app.db import query_one
    return query_one("""INSERT INTO evidence_items (student_id, college_id, type, title, file_url, linked_skills_json, status)
                        VALUES ($1, 1, 'certificate', $2, $3, $4, $5) RETURNING id""",
                     [student_id, title, file_url, json.dumps(list(skills)), status])["id"]


def _new_mentor(client, email, mentor_type="College Mentor", allocate_to=None):
    from app.db import query, query_one
    query_one("INSERT INTO users (college_id, role, name, email, password_hash, department) VALUES (1, 'mentor', $1, $2, 'x', 'CSE') RETURNING id",
              [email.split("@")[0].title(), email])
    ok(client.get("/api/mentor/dashboard", headers=h(email)))          # creates the mentors row
    mid = query_one("SELECT id FROM mentors WHERE email = $1", [email])["id"]
    query("UPDATE mentors SET mentor_type = $1 WHERE id = $2", [mentor_type, mid])
    for sid in allocate_to or []:
        query("INSERT INTO mentor_allocations (college_id, mentor_id, student_id, status, allocation_type) VALUES (1, $1, $2, 'active', 'General')", [mid, sid])
    return h(email)


# ------------------------------------------------------------------------------------------------------------------
# 16. evidence management
# ------------------------------------------------------------------------------------------------------------------
def test_evidence_list_preview_download_and_missing_files(client, uploads):
    hdr, s05 = h(MENTOR), sid_of(S05)
    (uploads / "cert-ok.pdf").write_bytes(b"%PDF-1.4 certificate")
    present = _evidence(s05, "Java certificate", "/api/files/cert-ok.pdf")
    missing = _evidence(s05, "Lost scan", "/api/files/gone-9.pdf")
    other = _evidence(sid_of("student02@example.test"), "Not my student", "/api/files/cert-ok.pdf")

    d = ok(client.get("/api/mentor/evidence", headers=hdr))
    by = {e["id"]: e for e in d["evidence"]}
    assert other not in by                                              # only allocated students' evidence
    e = by[present]
    assert e["fileAvailable"] and e["previewable"] and e["fileKind"] == "pdf" and e["submittedAt"] and e["status"] == "Pending"
    assert e["studentId"] == s05 and e["studentName"] and e["competencies"][0]["name"] == "Java" and e["competencies"][0]["skillId"]
    m = by[missing]
    assert m["hasFile"] and m["fileAvailable"] is False and not m["previewable"] and "re-upload" in m["fileProblem"]
    assert d["counts"]["missingFiles"] >= 1

    # the file itself: signed link then download for an allocated student; 410 for a missing file; 404 outside scope
    link = ok(client.get("/api/files/cert-ok.pdf/link", headers=hdr))["url"]
    body = client.get(link)
    assert body.status_code == 200 and body.content.startswith(b"%PDF")
    assert client.get("/api/files/gone-9.pdf/link", headers=hdr).status_code in (404, 410)
    assert client.get(f"/api/mentor/evidence/{other}", headers=hdr).status_code == 404

    # deciding records who reviewed it, when, and the previous and new status
    assert client.post(f"/api/mentor/evidence/{missing}/decide", headers=hdr, json={"decision": "Verified"}).status_code == 409   # file gone
    ok(client.post(f"/api/mentor/evidence/{present}/decide", headers=hdr, json={"decision": "Verified", "note": "Issuer checked"}))
    e = ok(client.get(f"/api/mentor/evidence/{present}", headers=hdr))["evidence"]
    assert e["status"] == "Verified" and e["verifiedBy"] == "Demo Mentor" and e["decidedAt"]
    assert e["history"][-1]["by"] == "Demo Mentor" and e["history"][-1]["from"] == "Pending" and e["history"][-1]["to"] == "Verified"
    assert e["competencies"][0]["state"] == "Verified"
    # an unallocated student's evidence cannot be decided through the shared T&P endpoint either
    assert client.post(f"/api/tnp/evidence/{other}/decide", headers=hdr, json={"decision": "Verified"}).status_code == 404


def test_file_access_follows_allocation_and_department(client, uploads):
    from app.db import query
    (uploads / "s02.pdf").write_bytes(b"%PDF-1.4 x")
    s02 = sid_of("student02@example.test")
    _evidence(s02, "Other student's file", "/api/files/s02.pdf")
    assert client.get("/api/files/s02.pdf/link", headers=h(MENTOR)).status_code == 404       # not allocated to this mentor
    assert client.get("/api/files/s02.pdf/link", headers=h(TNP)).status_code == 200          # T&P: college-wide
    query("UPDATE student_profiles SET branch = 'ECE' WHERE id = $1", [s02])
    assert client.get("/api/files/s02.pdf/link", headers=h(COORD)).status_code == 404        # coordinator of CSE
    query("UPDATE student_profiles SET branch = 'CSE' WHERE id = $1", [s02])
    assert client.get("/api/files/s02.pdf/link", headers=h(COORD)).status_code == 200


# ------------------------------------------------------------------------------------------------------------------
# 17. role-based permissions
# ------------------------------------------------------------------------------------------------------------------
def test_external_assessor_evaluates_but_does_not_run_mentorship(client):
    s05 = sid_of(S05)
    ea = _new_mentor(client, "assessor@example.test", "External Assessor", [s05])
    caps = ok(client.get("/api/mentor/profile", headers=ea))["mentor"]["capabilities"]
    assert "evaluation" in caps and "verification" in caps and "mentorship" not in caps
    assert client.post("/api/mentor/tasks", headers=ea, json={"studentIds": [s05], "title": "x", "skillName": "SQL", "description": "x",
                                                            "dueDate": "2030-01-01"}).status_code == 403
    assert client.post("/api/mentor/meetings", headers=ea, json={"studentId": s05, "title": "x", "scheduledAt": "2030-01-01T10:00"}).status_code == 403
    assert client.post("/api/mentor/interventions", headers=ea, json={"studentId": s05, "reason": "x", "learningGaps": "x", "actionPlan": "x",
                                                                    "followUpDate": "2030-01-01"}).status_code == 403
    assert client.post("/api/mentor/programmes", headers=ea, json={"title": "x", "scheduledDate": "2030-01-01"}).status_code == 403
    alloc = ok(client.get("/api/mentor/allocations", headers=ea))["allocations"][0]
    assert client.put(f"/api/mentor/allocations/{alloc['id']}", headers=ea, json={"followUpDate": "2030-01-01"}).status_code == 403
    # but can evaluate and verify for the student allocated to them
    from app.db import query_one
    skill = query_one("SELECT id FROM skills WHERE student_id = $1 AND name = 'Java'", [s05])
    ok(client.post(f"/api/mentor/skills/{skill['id']}/assess", headers=ea, json={"decision": "reject", "notes": "Needs a project"}))
    ok(client.post("/api/mentor/feedback", headers=ea, json={"studentId": s05, "category": "Technical", "comments": "Clear answers"}), 201)


def test_mentors_cannot_reach_unallocated_records_through_shared_endpoints(client):
    s02, s05 = sid_of("student02@example.test"), sid_of(S05)
    hdr = h(MENTOR)
    assert client.get(f"/api/audit/student/{s02}/timeline", headers=hdr).status_code == 404
    assert client.get(f"/api/audit/student/{s05}/timeline", headers=hdr).status_code == 200
    ws = ok(client.get("/api/mentor/workspace", headers=hdr))
    assert s02 not in {x["id"] for x in ws["students"]} and s05 in {x["id"] for x in ws["students"]}
    assert all(r["student_id"] != s02 for r in ws["requests"])
    for path in ("/api/tnp/interventions", "/api/tnp/analytics"):
        assert client.get(path, headers=hdr).status_code == 403
    # another mentor's task is reviewed by that mentor; another mentor's intervention is theirs to update
    co = _new_mentor(client, "co-sec@example.test", "Industry Mentor", [s05])
    task = ok(client.post("/api/mentor/tasks", headers=co, json={"studentIds": [s05], "title": "Co task", "skillName": "SQL",
                                                               "description": "x", "dueDate": "2030-01-01"}), 201)["tasks"][0]
    ok(client.post(f"/api/student/learning-path/{task['id']}/submit", headers=h(S05), json={"submissionUrl": "https://github.com/x/y"}))
    assert client.post(f"/api/mentor/tasks/{task['id']}/review", headers=hdr, json={"decision": "approve"}).status_code == 403
    iv = ok(client.get("/api/mentor/progress", headers=hdr))["interventions"][0]                 # the seeded one belongs to Demo Mentor
    assert client.put(f"/api/mentor/interventions/{iv['id']}", headers=co, json={"status": "In Progress", "outcomeNotes": "x"}).status_code == 403


def test_coordinator_department_scope_and_officer_college_scope(client):
    from app.db import query
    s05, s02 = sid_of(S05), sid_of("student02@example.test")
    query("UPDATE student_profiles SET branch = 'ECE' WHERE id = $1", [s02])
    coord = h(COORD)
    ivs = ok(client.get("/api/tnp/interventions", headers=coord))["interventions"]
    assert all(i["branch"] == "CSE" for i in ivs)
    assert all("observations" not in i for i in ivs)                                            # mentor-private notes stay in the portal
    assert client.post("/api/tnp/interventions", headers=coord, json={"studentId": s02, "reason": "x"}).status_code == 404
    assert client.get(f"/api/audit/student/{s02}/timeline", headers=coord).status_code == 404
    assert ok(client.get("/api/tnp/analytics?department=ALL", headers=coord))                   # forced to CSE, not refused
    query("UPDATE users SET department = NULL WHERE email = $1", [COORD])
    assert client.get("/api/dept/workspace", headers=h(COORD)).status_code == 403              # no silent fallback department
    # T&P keeps college-wide allocation capability
    assert ok(client.get("/api/tnp/mentors", headers=h(TNP)))["allocations"]
    assert client.get(f"/api/audit/student/{s02}/timeline", headers=h(TNP)).status_code == 200


def test_recruiters_and_students_do_not_see_internal_records(client):
    from app.db import query
    s05 = sid_of(S05)
    query("UPDATE student_profiles SET consent_json = $1 WHERE id = $2", [json.dumps({"recruiterVisible": True}), s05])
    _evidence(s05, "Unverified upload", None, status="Pending")
    for path in ("/api/mentor/progress", "/api/mentor/meetings", "/api/mentor/history", f"/api/mentor/reports/students/{s05}",
                 "/api/mentor/evidence", "/api/mentor/audit-trail", "/api/tnp/interventions"):
        assert client.get(path, headers=h(RECRUITER)).status_code == 403, path
        assert client.get(path, headers=h(S05)).status_code == 403, path


# ------------------------------------------------------------------------------------------------------------------
# 18. audit trail
# ------------------------------------------------------------------------------------------------------------------
def test_audit_trail_records_who_when_and_previous_values(client):
    from app.db import query_all
    hdr, s05 = h(MENTOR), sid_of(S05)
    task = ok(client.post("/api/mentor/tasks", headers=hdr, json={"studentIds": [s05], "title": "Audit drill", "skillName": "SQL",
                                                                "description": "x", "dueDate": "2030-01-01"}), 201)["tasks"][0]
    ok(client.put(f"/api/mentor/tasks/{task['id']}", headers=hdr, json={"dueDate": "2030-02-01", "priority": "High"}))
    ok(client.put(f"/api/mentor/tasks/{task['id']}", headers=hdr, json={"status": "cancelled", "reason": "Merged"}))
    ok(client.put(f"/api/mentor/tasks/{task['id']}", headers=hdr, json={"status": "reopen", "dueDate": "2030-03-01"}))
    m = ok(client.post("/api/mentor/meetings", headers=hdr, json={"studentId": s05, "title": "Audit meet", "scheduledAt": "2026-12-01T10:00"}), 201)["meeting"]
    ok(client.put(f"/api/mentor/meetings/{m['id']}", headers=hdr, json={"status": "completed", "notes": "SECRET-AUDIT-NOTE", "recommendations": "Mock weekly"}))

    trail = ok(client.get(f"/api/mentor/audit-trail?targetType=learning_task&targetId={task['id']}", headers=hdr))["entries"]
    actions = [e["action"] for e in trail]
    assert {"MENTOR_TASK_ASSIGNED", "MENTOR_TASK_UPDATED", "MENTOR_TASK_CANCELLED", "MENTOR_TASK_REOPENED"} <= set(actions)
    upd = next(e for e in trail if e["action"] == "MENTOR_TASK_UPDATED")
    assert upd["actor"] == "Demo Mentor" and upd["at"] and upd["studentId"] == s05
    assert upd["changes"]["due_date"] == {"from": "2030-01-01", "to": "2030-02-01"} and upd["changes"]["priority"]["to"] == "High"
    assert next(e for e in trail if e["action"] == "MENTOR_TASK_CANCELLED")["changes"]["status"] == {"from": "pending", "to": "cancelled"}

    meet = ok(client.get(f"/api/mentor/audit-trail?targetType=mentor_meeting&targetId={m['id']}", headers=hdr))["entries"]
    done = next(e for e in meet if e["action"] == "MENTOR_MEETING_COMPLETED")
    assert done["changes"]["status"] == {"from": "scheduled", "to": "completed"} and done["changes"]["notes"] == {"changed": True, "private": True}
    raw = " ".join(r["details_json"] for r in query_all("SELECT details_json FROM audit_logs WHERE target_type = 'mentor_meeting'"))
    assert "SECRET-AUDIT-NOTE" not in raw                                   # private notes are never copied into the audit log

    # a co-mentor of the same student sees task history but not this mentor's meeting entries
    co = _new_mentor(client, "co-audit@example.test", "Industry Mentor", [s05])
    co_trail = ok(client.get(f"/api/mentor/audit-trail?studentId={s05}", headers=co))["entries"]
    assert any(e["targetType"] == "learning_task" for e in co_trail) and not any(e["targetType"] == "mentor_meeting" for e in co_trail)
    assert client.get(f"/api/mentor/audit-trail?studentId={sid_of('student02@example.test')}", headers=hdr).status_code == 404

    # entries are attached to the student, so the student timeline shows them too
    tl = ok(client.get(f"/api/audit/student/{s05}/timeline", headers=hdr))["events"]
    assert any(e["action"] == "MENTOR_TASK_REOPENED" for e in tl)


def test_evaluation_decisions_keep_history(client):
    """Assessment reviews are versioned and each audit entry records the previous version; nothing is overwritten."""
    from test_mentor_portal import _attempt_with_answers
    from app.db import query_all
    hdr, s05 = h(MENTOR), sid_of(S05)
    a = _attempt_with_answers(s05)
    d = ok(client.get(f"/api/mentor/assessments/{a['id']}", headers=hdr))
    review = {"marks": {i["key"]: {"marks": i["machineMarks"]} for i in d["items"]},
              "rubric": {"problem_solving": 2, "code_quality": 2, "domain_knowledge": 2, "communication": 2},
              "verdict": "Needs improvement", "finalResult": "Fail", "strengths": "SQL", "weaknesses": "Edge cases",
              "recommendations": "Practise boundary tests.", "recommendedTasks": []}
    ok(client.post(f"/api/mentor/assessments/{a['id']}/review", headers=hdr, json=review))
    ok(client.post(f"/api/mentor/assessments/{a['id']}/review", headers=hdr, json={**review, "finalResult": "Pass with improvement plan"}))
    trail = ok(client.get(f"/api/mentor/audit-trail?targetType=mock_attempt&targetId={a['id']}", headers=hdr))["entries"]
    assert len([e for e in trail if e["action"] == "MENTOR_ASSESSMENT_EVALUATED"]) == 2 and all(e["actor"] == "Demo Mentor" for e in trail)
    rows = query_all("SELECT details_json FROM audit_logs WHERE action = 'MENTOR_ASSESSMENT_EVALUATED' AND target_id = $1 ORDER BY id",
                     [str(a["id"])])
    first, latest = (json.loads(r["details_json"]) for r in rows)
    assert first["version"] == 1 and latest["version"] == 2
    assert latest["previous"]["version"] == 1 and latest["previous"]["final_result"] == "Fail"
    assert [r["version"] for r in ok(client.get(f"/api/mentor/assessments/{a['id']}", headers=hdr))["reviews"]] == [1, 2]


# ------------------------------------------------------------------------------------------------------------------
# 19. transactional updates: related writes are saved together or not at all, and the audit chain stays valid
# ------------------------------------------------------------------------------------------------------------------
def test_a_failed_review_leaves_no_partial_changes_and_the_audit_chain_intact(client, monkeypatch):
    import sys
    from app.db import query_all, query_one
    from app.services.audit import verify_chain
    mr = sys.modules["app.routes.mentor_routes"]
    hdr, s05 = h(MENTOR), sid_of(S05)
    task = ok(client.post("/api/mentor/tasks", headers=hdr, json={"studentIds": [s05], "title": "Atomic drill", "skillName": "SQL",
                                                                "description": "x", "dueDate": "2030-01-01"}), 201)["tasks"][0]
    ok(client.post(f"/api/student/learning-path/{task['id']}/submit", headers=h(S05), json={"submissionUrl": "https://github.com/x/atomic"}))
    before_task = query_one("SELECT * FROM learning_tasks WHERE id = $1", [task["id"]])
    before_subs = query_all("SELECT * FROM learning_task_submissions WHERE task_id = $1 ORDER BY id", [task["id"]])
    before_events = query_one("SELECT COUNT(*) AS n FROM audit_logs", [])["n"]

    def broken_notify(*a, **k):                     # fails after the task, submission and event rows were written
        raise RuntimeError("notification store unavailable")
    monkeypatch.setattr(mr, "_notify", broken_notify)
    with pytest.raises(RuntimeError):
        client.post(f"/api/mentor/tasks/{task['id']}/review", headers=hdr, json={"decision": "approve", "feedback": "Good", "score": 80})
    assert query_one("SELECT * FROM learning_tasks WHERE id = $1", [task["id"]]) == before_task
    assert query_all("SELECT * FROM learning_task_submissions WHERE task_id = $1 ORDER BY id", [task["id"]]) == before_subs
    assert query_one("SELECT COUNT(*) AS n FROM audit_logs", [])["n"] == before_events      # no audit entry for what did not happen

    monkeypatch.undo()
    ok(client.post(f"/api/mentor/tasks/{task['id']}/review", headers=hdr, json={"decision": "approve", "feedback": "Good", "score": 80}))
    assert query_one("SELECT status, score FROM learning_tasks WHERE id = $1", [task["id"]]) == {"status": "completed", "score": 80}
    assert query_one("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'MENTOR_TASK_APPROVED' AND target_id = $1", [str(task["id"])])["n"] == 1
    chain = verify_chain(1)
    assert chain["ok"], chain
