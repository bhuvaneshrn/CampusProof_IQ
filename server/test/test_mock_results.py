"""Mock drive Results: officer and coordinator views over the real attempt records, scoped exports, student history isolation."""
import io
import json
import zipfile

from test_dept_portal import CSE, IT, TNP, CSE_STUDENTS, IT_STUDENTS, OTHER_COLLEGE  # noqa: F401
from test_mentor_portal import client, h, ok, sid_of  # noqa: F401


def _attempt(email, drive_id, apt, interview=0, created="2026-12-10 10:00:00"):
    from app.db import query_one
    st = query_one("SELECT id, college_id FROM student_profiles WHERE id = $1", [sid_of(email)])
    return query_one(
        """INSERT INTO mock_attempts (mock_drive_id, student_id, college_id, target_role, aptitude_score, aptitude_total, machine_score, machine_total,
           coding_score, coding_total, interview_score, interview_total, status, qualified, academic_year, answers_json, created_at)
           VALUES ($1,$2,$3,'Backend Developer',$4,30,0,0,0,0,$5,20,'Completed',$6,'2026-27',$7,$8) RETURNING id""",
        [drive_id, st["id"], st["college_id"], apt, interview, apt >= 18,
         json.dumps({"interviewEvaluation": {"readinessVerdict": "Nearly ready", "overallFeedback": "Good structure", "strengths": ["clarity"]}}), created])["id"]


def _drive(college_id=1, title="Results drive"):
    from app.db import query_one
    return query_one("INSERT INTO mock_drives (college_id, title, target_role) VALUES ($1,$2,'Backend Developer') RETURNING id", [college_id, title])["id"]


def test_officer_sees_all_departments_and_stats_match_rows(client):
    did = _drive()
    _attempt(CSE_STUDENTS[0], did, 27, 15)
    _attempt(IT_STUDENTS[0], did, 12, 5)
    res = ok(client.get("/api/tnp/mock-results", headers=h(TNP)))
    mine = [r for r in res["rows"] if r["driveId"] == did]
    assert {r["department"] for r in mine} == {"CSE", "IT"}
    assert res["stats"]["attempts"] == res["total"] and res["stats"]["highestPct"] == max(r["pct"] for r in res["rows"])
    assert {g["name"] for g in res["stats"]["byDepartment"]} >= {"CSE", "IT"}
    top = next(r for r in mine if r["department"] == "CSE")
    assert top["score"] == 42 and top["max"] == 50 and top["pct"] == 84.0 and top["rounds"]["interview"]["score"] == 15


def test_coordinator_is_limited_to_own_department_and_cannot_widen_it(client):
    did = _drive()
    cse_id, it_id = _attempt(CSE_STUDENTS[0], did, 20), _attempt(IT_STUDENTS[0], did, 20)
    rows = ok(client.get("/api/tnp/mock-results", headers=h(CSE)))["rows"]
    assert rows and {r["department"] for r in rows} == {"CSE"}
    assert client.get("/api/tnp/mock-results?department=IT", headers=h(CSE)).status_code == 403
    assert client.get(f"/api/tnp/mock-results/{it_id}", headers=h(CSE)).status_code == 404
    assert client.get(f"/api/tnp/mock-results/{cse_id}", headers=h(CSE)).status_code == 200
    assert client.get(f"/api/tnp/mock-results/{cse_id}", headers=h(OTHER_COLLEGE)).status_code == 404
    assert ok(client.get("/api/tnp/mock-results/options", headers=h(CSE)))["lockedDepartment"] == "CSE"
    # an export asking for 'all' still only contains the coordinator's own department
    csv = client.get("/api/tnp/mock-results/export?kind=all&format=csv", headers=h(CSE)).content.decode("utf-8-sig")
    assert ",IT," not in csv and ",CSE," in csv


def test_filters_combine_and_paginate(client):
    did, other = _drive(title="Alpha drive"), _drive(title="Beta drive")
    for i, e in enumerate(CSE_STUDENTS):
        _attempt(e, did, 10 + i, created=f"2026-12-0{i + 1} 09:00:00")
    _attempt(CSE_STUDENTS[0], other, 25)
    q = lambda s: ok(client.get("/api/tnp/mock-results?" + s, headers=h(TNP)))
    assert q(f"driveId={did}")["total"] == 4
    assert q(f"driveId={did}&department=CSE&dateFrom=2026-12-02&dateTo=2026-12-03")["total"] == 2
    name = q(f"driveId={did}&sort=name&dir=asc")["rows"][0]["studentName"]
    found = q(f"driveId={did}&search={name.upper()}")["rows"]
    assert found and all(name.lower() in r["studentName"].lower() for r in found) and len(found) < 4
    assert q(f"driveId={did}&search=zzz-no-such-student")["total"] == 0
    page = q(f"driveId={did}&pageSize=3&page=2&sort=score&dir=desc")
    assert page["total"] == 4 and len(page["rows"]) == 1 and page["pages"] == 2
    assert client.get("/api/tnp/mock-results?dateFrom=2026-12-09&dateTo=2026-12-01", headers=h(TNP)).status_code == 400
    assert client.get("/api/tnp/mock-results?studentYear=XX", headers=h(TNP)).status_code == 400


def test_exports_in_every_format_respect_filters(client):
    did = _drive(title="Export drive")
    _attempt(CSE_STUDENTS[0], did, 24, 10)
    _attempt(IT_STUDENTS[0], did, 9, 2)
    base = f"/api/tnp/mock-results/export?driveId={did}"
    csv = client.get(base + "&kind=filtered&format=csv", headers=h(TNP))
    assert csv.status_code == 200 and "text/csv" in csv.headers["content-type"]
    text = csv.content.decode("utf-8-sig")
    assert text.count("Export drive") == 2 and "Roll No" in text.splitlines()[0]
    only_cse = client.get(base + "&department=CSE&kind=filtered&format=csv", headers=h(TNP)).content.decode("utf-8-sig")
    assert only_cse.count("Export drive") == 1
    for kind in ("filtered", "department", "year", "consolidated"):
        x = client.get(f"{base}&kind={kind}&format=xlsx", headers=h(TNP))
        assert x.status_code == 200 and zipfile.is_zipfile(io.BytesIO(x.content)), kind
        p = client.get(f"{base}&kind={kind}&format=pdf", headers=h(TNP))
        assert p.status_code == 200 and p.content.startswith(b"%PDF"), kind
    sid = sid_of(CSE_STUDENTS[0])
    ind = client.get(f"/api/tnp/mock-results/export?kind=student&studentId={sid}&format=pdf", headers=h(TNP))
    assert ind.status_code == 200 and ind.content.startswith(b"%PDF")
    assert client.get("/api/tnp/mock-results/export?kind=student&format=pdf", headers=h(TNP)).status_code == 400
    assert client.get("/api/tnp/mock-results/export?kind=bogus", headers=h(TNP)).status_code == 400


def test_exports_reflect_the_latest_saved_score(client):
    from app.db import query
    did = _drive(title="Fresh drive")
    aid = _attempt(CSE_STUDENTS[0], did, 10)
    before = client.get(f"/api/tnp/mock-results/export?driveId={did}&kind=filtered&format=csv", headers=h(TNP)).content.decode("utf-8-sig")
    query("UPDATE mock_attempts SET aptitude_score = 29 WHERE id = $1", [aid])
    after = client.get(f"/api/tnp/mock-results/export?driveId={did}&kind=filtered&format=csv", headers=h(TNP)).content.decode("utf-8-sig")
    assert before != after and "29" in after


def test_student_history_is_own_only_and_matches_staff_view(client):
    did = _drive(title="History drive")
    mine, theirs = _attempt(CSE_STUDENTS[0], did, 22, 12), _attempt(CSE_STUDENTS[1], did, 14)
    hist = ok(client.get("/api/student/mock-history", headers=h(CSE_STUDENTS[0])))
    ids = {i["id"] for i in hist["items"] if i["id"]}
    assert mine in ids and theirs not in ids
    own = ok(client.get(f"/api/student/mock-history/{mine}", headers=h(CSE_STUDENTS[0])))
    staff = ok(client.get(f"/api/tnp/mock-results/{mine}", headers=h(TNP)))
    assert own["score"] == staff["score"] and own["sections"] == staff["sections"]
    assert own["interview"]["verdict"] == "Nearly ready"
    assert client.get(f"/api/student/mock-history/{theirs}", headers=h(CSE_STUDENTS[0])).status_code == 404
    assert client.get("/api/tnp/mock-results", headers=h(CSE_STUDENTS[0])).status_code == 403
    assert client.get("/api/student/mock-history", headers=h(TNP)).status_code == 403


def test_detail_uses_the_drive_linked_ai_interview_submission(client):
    from app.db import query_one
    did = _drive(title="AI round drive")
    aid = _attempt(CSE_STUDENTS[0], did, 20, 14)
    sid = sid_of(CSE_STUDENTS[0])
    test = query_one("INSERT INTO mock_interview_tests (college_id, title, mock_drive_id) VALUES (1,'AI Interview — AI round drive',$1) RETURNING id", [did])["id"]
    query_one("""INSERT INTO mock_interview_submissions (test_id, student_id, college_id, questions_json, evaluation_json, total_score, status, provider)
                 VALUES ($1,$2,1,$3,$4,72,'evaluated','deterministic-evaluator') RETURNING id""",
              [test, sid, json.dumps([{"question": "Explain your project"}]),
               json.dumps({"readinessVerdict": "Interview Ready", "overallFeedback": "Solid", "questionEvaluations": [{"id": 1, "score": 15, "maxMarks": 20, "feedback": "Clear"}]})])
    iv = ok(client.get(f"/api/tnp/mock-results/{aid}", headers=h(TNP)))["interview"]
    assert iv["verdict"] == "Interview Ready" and iv["submissionScore"] == 72 and iv["score"] == 14
    assert iv["questions"] == [{"question": "Explain your project", "score": 15, "max": 20, "feedback": "Clear"}]
