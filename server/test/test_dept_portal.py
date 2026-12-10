"""Department Coordinator portal, end to end on the seeded SQLite database: figures come from records and agree across
views, every workflow persists, and a coordinator can read, change or export only their own department.

Seed: college A has coordinators for CSE (coordinator@) and IT (coordinator-it@); college B has a CSE coordinator
(coordinator-b@). CSE students in college A: 01, 02, 05, 09. IT: 03, 06, 10.
"""
import io
import zipfile

from test_mentor_portal import client, h, ok, sid_of  # noqa: F401  (fixture + helpers)

CSE = "coordinator@example.test"
IT = "coordinator-it@example.test"
OTHER_COLLEGE = "coordinator-b@example.test"
TNP = "placement-officer-a@example.test"
CSE_STUDENTS = ["student01@example.test", "student02@example.test", "student05@example.test", "student09@example.test"]
IT_STUDENTS = ["student03@example.test", "student06@example.test", "student10@example.test"]

DEPT_GETS = ["/api/dept/overview", "/api/dept/students", "/api/dept/support", "/api/dept/interventions", "/api/dept/skills",
             "/api/dept/drives", "/api/dept/drive-analytics", "/api/dept/leaderboards", "/api/dept/batches", "/api/dept/mentors",
             "/api/dept/reports"]


def _ids(client, who):
    return {s["id"] for s in ok(client.get("/api/dept/students", headers=h(who)))["students"]}


# ------------------------------------------------------------------------------------------------------------------
# isolation
# ------------------------------------------------------------------------------------------------------------------
def test_each_coordinator_sees_only_their_department(client):
    cse, it = _ids(client, CSE), _ids(client, IT)
    assert cse == {sid_of(e) for e in CSE_STUDENTS}
    assert it == {sid_of(e) for e in IT_STUDENTS}
    assert not cse & it
    for path in DEPT_GETS:
        assert client.get(path, headers=h(CSE)).status_code == 200, path
        # naming another department is refused, not silently replaced
        assert client.get(f"{path}?department=IT", headers=h(CSE)).status_code == 403, path
        assert client.get(f"{path}?department=CSE", headers=h(IT)).status_code == 403, path
        # students and recruiters have no access at all
        assert client.get(path, headers=h("student01@example.test")).status_code == 403, path
    # another college's id is refused
    assert client.get("/api/dept/overview?collegeId=2", headers=h(CSE)).status_code in (403, 404)


def test_cross_department_records_answer_404(client):
    it_student = sid_of("student03@example.test")
    cse_student = sid_of("student05@example.test")
    assert client.get(f"/api/dept/students/{it_student}/profile", headers=h(CSE)).status_code == 404
    assert client.get(f"/api/dept/students/{cse_student}/profile", headers=h(IT)).status_code == 404
    assert client.get(f"/api/dept/students/{cse_student}/profile", headers=h(OTHER_COLLEGE)).status_code == 404
    assert client.put(f"/api/dept/students/{it_student}/batch", headers=h(CSE), json={"batchYear": "2027", "reason": "x"}).status_code == 404
    assert client.post("/api/tnp/interventions", headers=h(CSE), json={"studentId": it_student, "reason": "x"}).status_code == 404
    assert client.get(f"/api/dept/reports/student_history?format=json&studentId={it_student}", headers=h(CSE)).status_code == 404
    # college B coordinator cannot open college A drives
    assert client.get("/api/dept/drives/company/1", headers=h(OTHER_COLLEGE)).status_code == 404


def test_drive_rows_and_exports_contain_only_own_department(client):
    it_names = {"Demo Student 03", "Demo Student 06", "Demo Student 10"}
    for item in ok(client.get("/api/dept/drives", headers=h(CSE)))["drives"]:
        det = ok(client.get(f"/api/dept/drives/{item['kind']}/{item['id']}", headers=h(CSE)))
        assert {r["name"] for r in det["students"]}.isdisjoint(it_names)
        assert len(det["students"]) == 4
    rep = ok(client.get("/api/dept/reports/students?format=json", headers=h(CSE)))
    names = {r[1] for r in rep["sections"][0]["rows"]}
    assert names == {"Demo Student 01", "Demo Student 02", "Demo Student 05", "Demo Student 09"}
    xlsx = client.get("/api/dept/reports/students?format=xlsx", headers=h(CSE))
    assert xlsx.status_code == 200 and xlsx.headers["content-type"].startswith("application/vnd.openxmlformats")
    z = zipfile.ZipFile(io.BytesIO(xlsx.content))
    sheet = z.read("xl/worksheets/sheet1.xml").decode()
    assert "Demo Student 05" in sheet and not any(n in sheet for n in it_names)
    assert "xl/workbook.xml" in z.namelist()
    pdf = client.get("/api/dept/reports/summary?format=pdf", headers=h(IT))
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")


def test_shared_tnp_endpoints_are_scoped_for_coordinators(client):
    from app.db import query
    it_student = sid_of("student03@example.test")
    query("INSERT INTO mentor_requests (student_id, college_id, request_type, title, status) VALUES ($1, 1, 'attestation', 'IT only', 'pending')",
          [it_student])
    pending = ok(client.get("/api/tnp/mentors", headers=h(CSE)))["pendingAttestations"]
    assert all(p["student_id"] != it_student for p in pending)
    assert any(p["student_id"] == it_student for p in ok(client.get("/api/tnp/mentors", headers=h(TNP)))["pendingAttestations"])
    # hierarchy counts are departmental for a coordinator
    query("INSERT INTO drive_applications (drive_id, student_id, college_id, stage) VALUES (1, $1, 1, 'Registered')", [it_student])
    def regs(who):
        tree = ok(client.get("/api/tnp/drives/hierarchy", headers=h(who)))["hierarchy"]
        return sum(d["registeredCount"] for cats in tree.values() for months in cats.values() for ds in months.values()
                   for d in ds if d["kind"] == "company_drive" and d["id"] == 1)
    assert regs(TNP) == regs(CSE) + 1  # the IT registration is not counted for the CSE coordinator
    assert ok(client.get("/api/tnp/mock-drives/1/report", headers=h(CSE)))["metrics"]["totalCohort"] == 4


# ------------------------------------------------------------------------------------------------------------------
# consistency (DC-007)
# ------------------------------------------------------------------------------------------------------------------
def test_readiness_is_the_same_in_every_view(client):
    students = ok(client.get("/api/dept/students", headers=h(CSE)))["students"]
    ov = ok(client.get("/api/dept/overview", headers=h(CSE)))
    assert ov["kpis"]["avgReadiness"] == round(sum(s["readiness"] for s in students) / len(students), 1)
    assert ov["kpis"]["totalStudents"] == len(students)
    assert ov["kpis"]["flagged"] == sum(1 for s in students if s["needsSupport"]) == len(ok(client.get("/api/dept/support", headers=h(CSE)))["students"])
    tnp = {s["id"]: s["readiness_score"] for s in ok(client.get("/api/tnp/workspace", headers=h(TNP)))["students"]}
    legacy = {s["id"]: s["readiness"] for s in ok(client.get("/api/dept/workspace", headers=h(CSE)))["students"]}
    for s in students:
        prof = ok(client.get(f"/api/dept/students/{s['id']}/profile", headers=h(CSE)))
        assert prof["student"]["readiness"] == s["readiness"] == tnp[s["id"]] == legacy[s["id"]]
    from app.db import query_one
    sid = students[0]["id"]
    assert query_one("SELECT readiness_score FROM student_profiles WHERE id = $1", [sid])["readiness_score"] == students[0]["readiness"]


def test_mock_percentage_counts_only_rounds_that_ran():
    from app.services.consistency import _attempt_pct
    attempt = {"aptitude_score": 24, "aptitude_total": 30, "machine_score": 16, "machine_total": 20, "interview_score": 15,
               "interview_total": 20, "coding_score": 0, "coding_total": 30, "coding_submissions_json": "[]", "round_scores_json": "{}"}
    assert _attempt_pct(attempt) == round(55 * 100 / 70, 1)        # the default coding_total of 30 no longer deflates it


def test_ai_inferred_skills_are_never_counted_as_verified(client):
    from app.db import query
    sid = sid_of("student05@example.test")
    query("INSERT INTO skills (student_id, college_id, name, state, source, confidence) VALUES ($1, 1, 'Python', 'Claimed', 'AI Profiler inference', 92)", [sid])
    sk = ok(client.get("/api/dept/skills", headers=h(CSE)))
    row = next(m for m in sk["matrix"] if m["studentId"] == sid)
    cell = row["cells"]["Python"]
    assert cell["category"] == "ai_inferred" and cell["verifiedScore"] is None and cell["unverifiedConfidence"] == 92
    py = next(d for d in sk["distribution"] if d["skill"] == "Python")
    assert py["aiInferred"] >= 1
    verified_python = sum(1 for m in sk["matrix"] if m["cells"].get("Python", {}).get("category") == "verified")
    assert py["verified"] == verified_python


# ------------------------------------------------------------------------------------------------------------------
# DC-001 interventions
# ------------------------------------------------------------------------------------------------------------------
def test_intervention_workflow_persists_end_to_end(client):
    from app.db import query_one
    sid = sid_of("student09@example.test")
    hdr = h(CSE)
    support = ok(client.get("/api/dept/support", headers=hdr))["students"]
    flagged = next(s for s in support if s["id"] == sid)
    assert flagged["flags"] and flagged["recommendations"]
    assert all(r["basis"] for r in flagged["recommendations"])
    college_mentor = query_one("SELECT id FROM mentors WHERE email = 'mentor@example.test'")["id"]

    iv = ok(client.post("/api/tnp/interventions", headers=hdr, json={
        "studentId": sid, "reason": "Weak technical skills", "category": "Technical", "priority": "High",
        "objectives": "Verify Node.js and SQL", "actionPlan": "Weekly lab + attestation", "expectedOutcomes": "2 more verified skills",
        "followUpDate": "2030-01-10", "mentorId": college_mentor, "allocateMentor": True, "flags": flagged["flags"]}), 201)["intervention"]
    assert iv["mentor_id"] == college_mentor and iv["objectives"] == "Verify Node.js and SQL"
    assert query_one("SELECT id FROM mentor_allocations WHERE mentor_id = $1 AND student_id = $2 AND status = 'active'", [college_mentor, sid])

    # completing without remarks is refused
    assert client.put(f"/api/tnp/interventions/{iv['id']}", headers=hdr, json={"status": "Completed"}).status_code == 400
    ok(client.put(f"/api/tnp/interventions/{iv['id']}", headers=hdr, json={"status": "In Progress", "progressNote": "Started lab"}))
    fu = ok(client.post(f"/api/tnp/interventions/{iv['id']}/followups", headers=hdr,
                        json={"scheduledDate": "2030-01-20", "agenda": "Review SQL task"}), 201)["followUp"]
    assert client.put(f"/api/tnp/intervention-followups/{fu['id']}", headers=hdr, json={"status": "completed"}).status_code == 400
    ok(client.put(f"/api/tnp/intervention-followups/{fu['id']}", headers=hdr, json={"status": "completed", "notes": "Task submitted"}))
    ok(client.put(f"/api/tnp/interventions/{iv['id']}", headers=hdr, json={"status": "Completed", "outcomeNotes": "Objectives met"}))

    # the IT coordinator can neither see nor change it
    assert all(i["id"] != iv["id"] for i in ok(client.get("/api/dept/interventions", headers=h(IT)))["interventions"])
    assert client.put(f"/api/tnp/interventions/{iv['id']}", headers=h(IT), json={"status": "Pending", "reopen": True}).status_code == 404
    assert client.post(f"/api/tnp/interventions/{iv['id']}/followups", headers=h(IT), json={"scheduledDate": "2030-02-01"}).status_code == 404
    assert client.put(f"/api/tnp/intervention-followups/{fu['id']}", headers=h(IT), json={"status": "missed", "notes": "x"}).status_code == 404

    # a fresh read (as after a refresh or a new login) returns everything recorded
    got = next(i for i in ok(client.get("/api/dept/interventions", headers=hdr))["interventions"] if i["id"] == iv["id"])
    assert got["status"] == "Completed" and got["closed_at"] and got["outcome_notes"] == "Objectives met"
    events = [e["event"] for e in got["history"]]
    for e in ("Created", "Mentor assigned", "Status changed", "Follow-up scheduled", "Follow-up completed"):
        assert e in events, events
    assert {f["status"] for f in got["followUps"]} >= {"completed", "scheduled"}
    assert got["readiness_after"] is not None and got["readinessDelta"] == round(got["currentReadiness"] - got["readiness_before"], 1)
    assert client.put(f"/api/tnp/interventions/{iv['id']}", headers=hdr, json={"status": "Pending"}).status_code == 409


def test_coordinator_cannot_directly_assign_a_mentor_outside_their_rules(client):
    from app.db import query_one
    sid = sid_of("student02@example.test")
    industry = query_one("SELECT id FROM mentors WHERE mentor_type = 'Industry Mentor' AND college_id = 1")["id"]
    # naming an unallocated mentor without asking to allocate is refused for a coordinator
    assert client.post("/api/tnp/interventions", headers=h(CSE), json={"studentId": sid, "reason": "x", "mentorId": industry}).status_code == 403
    res = ok(client.post("/api/tnp/interventions", headers=h(CSE), json={"studentId": sid, "reason": "Low participation",
                                                                        "mentorId": industry, "allocateMentor": True}), 201)
    assert res["intervention"]["mentor_id"] is None and "recommendation" in res["message"]
    assert query_one("SELECT status FROM mentor_allocations WHERE mentor_id = $1 AND student_id = $2 ORDER BY id DESC LIMIT 1",
                     [industry, sid])["status"] == "recommended"


# ------------------------------------------------------------------------------------------------------------------
# DC-005 batches
# ------------------------------------------------------------------------------------------------------------------
def test_batch_correction_is_validated_audited_and_reflected_everywhere(client):
    sid = sid_of("student05@example.test")
    hdr = h(CSE)
    batches = ok(client.get("/api/dept/batches", headers=hdr))
    assert {b["graduationYear"] for b in batches["batches"] if b["registered"]} == {2026, 2027}
    assert client.put(f"/api/dept/students/{sid}/batch", headers=hdr, json={"batchYear": "2031", "reason": "typo"}).status_code == 400
    assert client.put(f"/api/dept/students/{sid}/batch", headers=hdr, json={"batchYear": "2027"}).status_code == 400   # reason required
    ok(client.put(f"/api/dept/students/{sid}/batch", headers=hdr, json={"batchYear": "2027", "reason": "Year-back student"}))
    assert next(s for s in ok(client.get("/api/dept/students", headers=hdr))["students"] if s["id"] == sid)["batchYear"] == "2027"
    dist = {b["batch"]: b["students"] for b in ok(client.get("/api/dept/overview", headers=hdr))["batchDistribution"]}
    assert dist == {"2026": 3, "2027": 1}
    assert {s["id"] for s in ok(client.get("/api/dept/students?batch=2027", headers=hdr))["students"]} == {sid}
    hist = ok(client.get("/api/dept/batches", headers=hdr))["history"]
    assert hist and hist[0]["details"]["from"] == "2026" and hist[0]["details"]["to"] == "2027"
    assert ok(client.get(f"/api/dept/students/{sid}/profile", headers=hdr))["batchHistory"]
    rep = ok(client.get("/api/dept/reports/students?format=json&batch=2027", headers=hdr))
    assert [r[1] for r in rep["sections"][0]["rows"]] == ["Demo Student 05"]


# ------------------------------------------------------------------------------------------------------------------
# DC-003 drives & DC-004 reports
# ------------------------------------------------------------------------------------------------------------------
def test_drive_counts_match_records(client):
    from app.db import query
    sid = sid_of("student05@example.test")
    query("""INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, stage, attendance, assessment_qualified, offer_package_lpa)
             VALUES (1, $1, 1, TRUE, 'Offered', 'present', TRUE, 9.5)""", [sid])
    det = ok(client.get("/api/dept/drives/company/1", headers=h(CSE)))
    row = next(r for r in det["students"] if r["studentId"] == sid)
    assert row["stage"] == "Offered" and row["offerPackageLpa"] == 9.5
    c = det["drive"]["counts"]
    assert c["registered"] == sum(1 for r in det["students"] if r["registered"])
    assert c["selected"] == sum(1 for r in det["students"] if r["stage"] in ("Offered", "Joined"))
    an = ok(client.get("/api/dept/drive-analytics", headers=h(CSE)))
    assert an["companyTotals"]["selected"] >= 1
    assert sum(b["students"] for b in an["batches"]) == 4


def test_every_report_exports_in_every_format(client):
    cat = ok(client.get("/api/dept/reports", headers=h(CSE)))
    drive = next(d for d in cat["drives"] if d["kind"] == "company")
    for r in cat["reports"]:
        q = f"&driveKind={drive['kind']}&driveId={drive['id']}" if r["id"] == "drive" else ""
        assert ok(client.get(f"/api/dept/reports/{r['id']}?format=json{q}", headers=h(CSE)))["sections"], r["id"]
        assert client.get(f"/api/dept/reports/{r['id']}?format=pdf{q}", headers=h(CSE)).content.startswith(b"%PDF"), r["id"]
        assert zipfile.is_zipfile(io.BytesIO(client.get(f"/api/dept/reports/{r['id']}?format=xlsx{q}", headers=h(CSE)).content)), r["id"]
    assert client.get("/api/dept/reports/drive?format=json", headers=h(CSE)).status_code == 400
    assert client.get("/api/dept/reports/summary?format=docx", headers=h(CSE)).status_code == 400
    assert client.get("/api/dept/reports/summary?format=json&dateFrom=12-01-2026", headers=h(CSE)).status_code == 400


def test_department_leaderboard_is_scoped_and_reranked(client):
    lb = ok(client.get("/api/dept/leaderboards?academicYear=2026-27", headers=h(CSE)))
    cse = _ids(client, CSE)
    for board in (lb["mockDriveLeaderboard"], lb["companyDriveLeaderboard"]):
        assert all(r["studentId"] in cse for r in board)
        assert [r["rank"] for r in board] == list(range(1, len(board) + 1))
