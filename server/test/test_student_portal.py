"""Student workspace, end to end on the seeded SQLite database: every page's data comes from the student's own records,
workflows persist, scores come only from machine evaluation, and a student can never read or change another student's data."""
import io
import json
import zipfile
from datetime import datetime, timedelta, timezone

import pytest

from test_mentor_portal import TNP, client, h, ok, sid_of  # noqa: F401  (fixture + helpers)

RAHUL = "student01@example.test"
OTHER = "student02@example.test"
GETS = ["/api/student/overview", "/api/student/evidence", "/api/student/appeals", "/api/student/skills/analysis", "/api/student/mentorship",
        "/api/student/evaluations", "/api/student/assessments", "/api/student/interventions", "/api/student/notifications",
        "/api/student/placements", "/api/student/progress", "/api/student/profile/completion", "/api/student/coding/config",
        "/api/student/coding/assessments", "/api/student/mock-drives", "/api/student/dashboard"]


def test_every_student_page_loads(client):
    for path in GETS:
        ok(client.get(path, headers=h(RAHUL)))



def _upload(client, who, title="Python certificate", content=b"%PDF-1.4 test certificate", name="cert.pdf", skills="Python", **extra):
    data = {"type": "certificate", "title": title, "linkedSkills": skills, **extra}
    return client.post("/api/student/evidence", headers=h(who), data=data, files={"file": (name, io.BytesIO(content), "application/pdf")})


def _fetch_file(client, who, file_url):
    name = file_url.rsplit("/", 1)[1]
    link = client.get(f"/api/files/{name}/link", headers=h(who))
    if link.status_code != 200:
        return link
    return client.get(link.json()["url"])


# ------------------------------------------------------------------------------------------------------------------
# consistency between views
# ------------------------------------------------------------------------------------------------------------------
def test_readiness_and_gaps_agree_across_views(client):
    ov = ok(client.get("/api/student/overview", headers=h(RAHUL)))
    dash = ok(client.get("/api/student/dashboard", headers=h(RAHUL)))
    sk = ok(client.get("/api/student/skills/analysis", headers=h(RAHUL)))
    assert ov["readiness"]["score"] == dash["summary"]["readinessScore"]
    assert round(sum(c["points"] for c in ov["readiness"]["components"])) == ov["readiness"]["score"]
    assert ov["gaps"]["openGapsCount"] == dash["summary"]["openGapsCount"] == sk["gaps"]["openGapsCount"]
    gaps = sk["gaps"]
    assert gaps["openGapsCount"] == sum(1 for i in gaps["items"] if i["isGap"]) == gaps["missingSkillsCount"] + gaps["weakEvidenceSkillsCount"]
    # every required skill is counted once and every gap explains itself
    assert len({i["skill"].lower() for i in gaps["items"]}) == len(gaps["items"]) == gaps["requiredCount"]
    assert all(i["reason"] for i in gaps["items"])
    # AI/system confidence is never presented as verified proficiency
    for item in sk["inventory"]:
        if item["state"] != "Verified":
            assert item["verifiedProficiency"] is None and item["verifiedScore"] is None


def test_github_account_and_repository_are_separate(client):
    from app.db import query
    sid = sid_of(OTHER)
    query("UPDATE student_profiles SET github_username = NULL, github_connected = FALSE WHERE id = $1", [sid])
    query("DELETE FROM evidence_items WHERE student_id = $1 AND type = 'github_profile'", [sid])
    query("""INSERT INTO evidence_items (student_id, college_id, type, title, source_url, status) VALUES
             ($1, 1, 'github_repo', 'My repo', 'https://github.com/example/repo', 'Verified')""", [sid])
    gh = ok(client.get("/api/student/overview", headers=h(OTHER)))["projects"]["github"]
    assert gh["accountConnected"] is False and gh["repoLinked"] is True and gh["verifiedRepoCount"] >= 1


# ------------------------------------------------------------------------------------------------------------------
# evidence: stored file retrievable, corrections keep versions, appeals
# ------------------------------------------------------------------------------------------------------------------
def test_evidence_upload_is_retrievable_and_private(client):
    res = ok(_upload(client, RAHUL, description="AWS-issued"), 201)
    assert res["fileAvailable"] is True and res["fileName"] == "cert.pdf"
    got = _fetch_file(client, RAHUL, res["fileUrl"])
    assert got.status_code == 200 and got.content.startswith(b"%PDF")
    # another student cannot get a link or the file, even knowing its name
    assert _fetch_file(client, OTHER, res["fileUrl"]).status_code == 404
    items = ok(client.get("/api/student/evidence", headers=h(RAHUL)))["items"]
    mine = next(i for i in items if i["id"] == res["id"])
    assert mine["statusKey"] == "pending" and mine["fileAvailable"] is True and mine["description"] == "AWS-issued"
    assert res["id"] not in {i["id"] for i in ok(client.get("/api/student/evidence", headers=h(OTHER)))["items"]}


def test_rejected_upload_saves_nothing(client):
    before = len(ok(client.get("/api/student/evidence", headers=h(RAHUL)))["items"])
    bad = _upload(client, RAHUL, content=b"not a pdf at all", name="fake.pdf")
    assert bad.status_code == 415
    assert _upload(client, RAHUL, name="x.exe").status_code == 415
    assert len(ok(client.get("/api/student/evidence", headers=h(RAHUL)))["items"]) == before


def test_evidence_correction_keeps_history_and_appeal_flow(client):
    from app.db import query
    res = ok(_upload(client, RAHUL), 201)
    query("UPDATE evidence_items SET status = 'Needs Info', verifier_note = 'Blurry scan', verified_by = 'Demo Mentor' WHERE id = $1", [res["id"]])
    url = f"/api/student/evidence/{res['id']}/replace"
    files = {"file": ("cert2.pdf", io.BytesIO(b"%PDF-1.4 clearer scan"), "application/pdf")}
    assert client.post(url, headers=h(RAHUL), data={}, files=files).status_code == 400          # must say what changed
    files = {"file": ("cert2.pdf", io.BytesIO(b"%PDF-1.4 clearer scan"), "application/pdf")}
    out = ok(client.post(url, headers=h(RAHUL), data={"changeNote": "Uploaded a clear scan"}, files=files))
    assert out["version"] == 2
    item = next(i for i in ok(client.get("/api/student/evidence", headers=h(RAHUL)))["items"] if i["id"] == res["id"])
    assert item["status"] == "Pending" and item["version"] == 2 and item["fileName"] == "cert2.pdf"
    assert item["versions"][0]["reviewerNote"] == "Blurry scan" and item["versions"][0]["fileAvailable"] is True
    assert _fetch_file(client, RAHUL, item["fileUrl"]).content == b"%PDF-1.4 clearer scan"
    # another student cannot replace or appeal it
    assert client.post(url, headers=h(OTHER), json={"title": "x"}).status_code == 404
    # appeal only after a rejection; one open appeal at a time
    assert client.post(f"/api/student/evidence/{res['id']}/appeal", headers=h(RAHUL), json={"reason": "This is a valid certificate."}).status_code == 409
    query("UPDATE evidence_items SET status = 'Rejected', verifier_note = 'Not issued to you' WHERE id = $1", [res["id"]])
    assert client.post(f"/api/student/evidence/{res['id']}/appeal", headers=h(OTHER), json={"reason": "This is a valid certificate."}).status_code == 404
    ap = ok(client.post(f"/api/student/evidence/{res['id']}/appeal", headers=h(RAHUL),
                        json={"reason": "The certificate carries my registration number.", "supportingUrl": "https://verify.example/1"}), 201)
    assert client.post(f"/api/student/evidence/{res['id']}/appeal", headers=h(RAHUL), json={"reason": "Again with more detail here."}).status_code == 409
    # T&P upholds it: the evidence goes back to review (not verified) and the student is told
    ok(client.post(f"/api/tnp/appeals/{ap['appeal']['id']}/decide", headers=h("placement-officer-a@example.test"),
                   json={"status": "accepted", "officerReason": "Registration number matches."}))
    item = next(i for i in ok(client.get("/api/student/evidence", headers=h(RAHUL)))["items"] if i["id"] == res["id"])
    assert item["status"] == "Pending" and item["appeals"][0]["status"] == "accepted"
    assert any("Appeal accepted" in n["title"] for n in ok(client.get("/api/student/notifications", headers=h(RAHUL)))["items"])


# ------------------------------------------------------------------------------------------------------------------
# coding assessments: machine score only
# ------------------------------------------------------------------------------------------------------------------
@pytest.fixture
def fake_runner(monkeypatch):
    """Stands in for the sandbox: runs the program with the local Python, only in tests."""
    import subprocess, sys as _sys
    from app.services import code_runner as cr
    monkeypatch.setenv("CODE_RUNNER_URL", "http://sandbox.test")

    def execute(language, code, stdin="", client=None):
        assert language == "python"
        p = subprocess.run([_sys.executable, "-c", code], input=stdin, capture_output=True, text=True, timeout=10)
        return {"ok": p.returncode == 0, "stdout": p.stdout, "stderr": p.stderr, "exitCode": p.returncode, "phase": "run", "timedOut": False}
    monkeypatch.setattr(cr, "execute", execute)
    return cr


def test_coding_assessment_without_sandbox_has_concepts_only(client, monkeypatch):
    monkeypatch.delenv("CODE_RUNNER_URL", raising=False)
    out = ok(client.post("/api/student/coding/assessments", headers=h(RAHUL), json={"language": "python", "codingCount": 2, "conceptCount": 3}), 201)
    a = out["assessment"]
    assert not a["questions"]["coding"] and len(a["questions"]["concepts"]) == 3
    assert "not configured" in out["message"]
    assert all("answer" not in q for q in a["questions"]["concepts"])          # answer key hidden until completed


def test_coding_assessment_is_scored_by_execution(client, fake_runner):
    from app.services import coding_assessments as ca
    a = ok(client.post("/api/student/coding/assessments", headers=h(RAHUL),
                       json={"language": "python", "topic": "Hashing", "difficulty": "Medium", "codingCount": 1, "conceptCount": 2}), 201)["assessment"]
    aid = a["id"]
    assert a["status"] == "pending" and a["source"] == "question_bank"
    prob = a["questions"]["coding"][0]
    assert prob["hiddenTestCount"] >= 1 and all("hidden" not in e for e in prob["examples"])
    stored = json.loads(__import__("app.db", fromlist=["query_one"]).query_one("SELECT questions_json FROM coding_assessments WHERE id = $1", [aid])["questions_json"])
    bank = next(p for p in ca.BANK if p["title"] == prob["title"])
    # draft persists (refresh-safe)
    ok(client.put(f"/api/student/coding/assessments/{aid}/draft", headers=h(RAHUL), json={"code": {prob["id"]: "print('draft')"}}))
    again = ok(client.get(f"/api/student/coding/assessments/{aid}", headers=h(RAHUL)))
    assert again["status"] == "in_progress" and again["drafts"]["code"][prob["id"]] == "print('draft')"
    # run on examples only, not scored
    run = ok(client.post(f"/api/student/coding/assessments/{aid}/run", headers=h(RAHUL), json={"questionId": prob["id"], "code": bank["reference"]}))
    assert run["tests"] and all(t["passed"] for t in run["tests"]) and all(not t["hidden"] for t in run["tests"])
    # submit: correct code + one right and one wrong concept answer
    concepts = stored["concepts"]
    answers = {concepts[0]["id"]: concepts[0]["answer"], concepts[1]["id"]: (concepts[1]["answer"] + 1) % len(concepts[1]["options"])}
    done = ok(client.post(f"/api/student/coding/assessments/{aid}/submit", headers=h(RAHUL), json={"code": {prob["id"]: bank["reference"]}, "answers": answers}))
    expected = prob["marks"] + concepts[0]["marks"]
    assert done["status"] == "completed" and done["score"] == expected and done["max"] == prob["marks"] + 2 * ca.CONCEPT_MARKS
    assert done["pct"] == round(expected * 100 / done["max"], 1)
    assert done["aiFeedback"] and done["aiFeedback"]["provider"] == "rules"
    # hidden test inputs stay hidden after completion; answer key is revealed
    hidden = [t for t in done["results"]["coding"][0]["tests"] if t["hidden"]]
    assert hidden and all("input" not in t for t in hidden)
    assert all("answer" in q for q in done["questions"]["concepts"])
    # locked after submission; other students cannot read it
    assert client.put(f"/api/student/coding/assessments/{aid}/draft", headers=h(RAHUL), json={"code": {}}).status_code == 409
    assert client.get(f"/api/student/coding/assessments/{aid}", headers=h(OTHER)).status_code == 404
    hist = ok(client.get("/api/student/assessments", headers=h(RAHUL)))["coding"]
    assert hist[0]["id"] == aid and hist[0]["pct"] == done["pct"]


def test_ai_feedback_never_changes_the_machine_score(client, fake_runner, monkeypatch):
    from app.services import coding_assessments as ca

    async def boastful(*a, **k):
        return {"summary": "Perfect: 100%, every component fully correct.", "strengths": [], "weaknesses": [], "recommendations": [], "provider": "groq"}
    monkeypatch.setattr(ca, "ai_feedback", boastful)
    a = ok(client.post("/api/student/coding/assessments", headers=h(RAHUL), json={"language": "python", "codingCount": 1, "conceptCount": 0}), 201)["assessment"]
    prob = a["questions"]["coding"][0]
    done = ok(client.post(f"/api/student/coding/assessments/{a['id']}/submit", headers=h(RAHUL), json={"code": {prob["id"]: "print(0)"}}))
    passed = done["results"]["coding"][0]["passed"]
    assert done["score"] == round(prob["marks"] / prob["testCount"] * passed, 2) and done["pct"] < 100
    assert "100%" in done["aiFeedback"]["summary"]              # shown, but the stored machine score is unchanged


def test_submitted_assessment_waits_when_sandbox_is_down(client, fake_runner, monkeypatch):
    a = ok(client.post("/api/student/coding/assessments", headers=h(RAHUL), json={"language": "python", "codingCount": 1, "conceptCount": 0}), 201)["assessment"]

    def down(*a, **k):
        raise fake_runner.RunnerUnavailable("sandbox offline")
    monkeypatch.setattr(fake_runner, "execute", down)
    r = client.post(f"/api/student/coding/assessments/{a['id']}/submit", headers=h(RAHUL), json={"code": {a["questions"]["coding"][0]["id"]: "print(1)"}})
    assert r.status_code == 503
    row = ok(client.get(f"/api/student/coding/assessments/{a['id']}", headers=h(RAHUL)))
    assert row["status"] == "submitted" and row["score"] is None and row["evaluationError"]


# ------------------------------------------------------------------------------------------------------------------
# mock drives & company drives
# ------------------------------------------------------------------------------------------------------------------
def test_mock_eligibility_uses_current_month_before_previous(client):
    from app.db import query, query_one
    from app.services.consistency import current_month_labels
    cur, prev = current_month_labels()
    sid = sid_of(OTHER)
    pol = query_one("INSERT INTO eligibility_policies (college_id, name, version, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills, min_mock_score) "
                    "VALUES (1, 'Mock gate', 'v1', 0, 9, '[]', 0, 60) RETURNING id")["id"]
    md = query_one("INSERT INTO mock_drives (college_id, title, target_role, eligibility_policy_id, scheduled_date, registration_deadline) "
                   "VALUES (1, 'Gated mock', 'Backend Developer', $1, '2099-01-10', '2099-01-09') RETURNING id", [pol])["id"]
    query("DELETE FROM mock_attempts WHERE student_id = $1", [sid])
    ins = "INSERT INTO mock_attempts (student_id, college_id, aptitude_score, aptitude_total, machine_score, machine_total, interview_score, interview_total, coding_total, month_label) VALUES ($1,1,$2,30,$3,20,$4,20,0,$5)"
    query(ins, [sid, 30, 20, 20, prev])                         # previous month: 100%
    drive = lambda: next(d for d in ok(client.get("/api/student/mock-drives", headers=h(OTHER)))["mockDrives"] if d["id"] == md)
    d = drive()
    assert d["eligible"] is True and d["mockBasis"]["sourceMonth"].startswith("previous")
    query(ins, [sid, 3, 2, 2, cur])                             # current month: 10% -> must be used even though last month was better
    d = drive()
    assert d["eligible"] is False and d["mockBasis"]["sourceMonth"].startswith("current") and d["mockBasis"]["percentage"] == 10.0
    assert client.post(f"/api/student/mock-drives/{md}/register", headers=h(OTHER)).status_code == 403
    hist = [x for x in ok(client.get("/api/student/mock-drives", headers=h(OTHER)))["decisions"] if x["driveId"] == md]
    assert [x["eligible"] for x in hist[:2]] == [False, True]   # both decisions kept, newest first


def test_mock_drive_register_attend_result_flow(client):
    from app.db import query_one
    md = query_one("INSERT INTO mock_drives (college_id, title, target_role, scheduled_date, registration_deadline, aptitude_questions_json) "
                   "VALUES (1, 'Flow mock', 'Backend Developer', '2099-02-10', '2099-02-09', $1) RETURNING id",
                   [json.dumps([{"q": "2+2?", "options": ["3", "4"], "ans": 1, "topic": "Math"}])])["id"]
    assert client.post(f"/api/student/mock-drives/{md}/submit", headers=h(RAHUL), json={}).status_code == 409   # register first
    ok(client.post(f"/api/student/mock-drives/{md}/register", headers=h(RAHUL)))
    assert client.post(f"/api/student/mock-drives/{md}/register", headers=h(RAHUL)).status_code == 409         # no duplicates
    d = next(x for x in ok(client.get("/api/student/mock-drives", headers=h(RAHUL)))["mockDrives"] if x["id"] == md)
    assert d["isRegistered"] and d["registration"]["attendance"] == "registered" and "answers" not in json.dumps(d["aptitudeQuestions"])
    ok(client.post(f"/api/student/mock-drives/{md}/submit", headers=h(RAHUL), json={"aptitudeAnswers": {"0": 1}}), 201)
    d = next(x for x in ok(client.get("/api/student/mock-drives", headers=h(RAHUL)))["mockDrives"] if x["id"] == md)
    assert d["registration"]["attendance"] == "present" and len(d["myAttempts"]) == 1
    hist = ok(client.get("/api/student/assessments", headers=h(RAHUL)))["mockAttempts"]
    assert len(hist) == 2 and hist[0]["attemptNo"] == 2 and hist[0]["comparison"]["previousPct"] == hist[1]["pct"]
    titles = [n["title"] for n in ok(client.get("/api/student/notifications", headers=h(RAHUL)))["items"]]
    assert any(t.startswith("Registered: Flow mock") for t in titles) and any(t.startswith("Mock drive result: Flow mock") for t in titles)


@pytest.mark.parametrize("kind", ["college", "company", "interview"])
def test_mock_registration_window_and_roster(client, monkeypatch, kind):
    from app.db import query
    from app.routes import placement_ops_routes

    async def generate_questions(**_kwargs):
        return {}

    monkeypatch.setattr(placement_ops_routes, "generate_mock_drive_questions_from_pdf", generate_questions)
    now = datetime.now(timezone.utc)
    opens = (now + timedelta(hours=1)).isoformat()
    closes = (now + timedelta(hours=2)).isoformat()
    body = {"title": "Timed mock", "targetRole": "Backend Developer", "scheduledDate": "2099-02-10",
            "registrationStartsAt": opens, "registrationEndsAt": closes}
    if kind == "interview":
        url, result_key = "/api/tnp/mock-interviews", "test"
    elif kind == "college":
        url, result_key = "/api/college-admin/mock-drives", "mockDrive"
    else:
        url, result_key = "/api/tnp/company-mock-drives", "mockDrive"

    def create(fields):
        payload = {"data": fields} if kind == "company" else {"json": fields}
        return client.post(url, headers=h(TNP), **payload)

    assert create({**body, "registrationEndsAt": opens}).status_code == 400
    created = ok(create(body), 201)
    event = created[result_key]
    assert event["registration_starts_at"] == opens and event["registration_ends_at"] == closes

    interview = kind == "interview"
    collection = "mock-interviews" if interview else "mock-drives"
    table = "mock_interview_tests" if interview else "mock_drives"
    roster_kind = "interview" if interview else "drive"
    event_id = event["id"]
    student_url = f"/api/student/{collection}"
    register_url = f"{student_url}/{event_id}/register"
    roster_url = f"/api/tnp/mock-rosters/{roster_kind}/{event_id}"

    def student_event():
        response = ok(client.get(student_url, headers=h(RAHUL)))
        return next(row for row in response["tests" if interview else "mockDrives"] if row["id"] == event_id)

    assert student_event()["registrationStatus"] == "upcoming"
    assert client.post(register_url, headers=h(RAHUL)).status_code == 409
    if interview:
        assert client.post(f"{student_url}/{event_id}/start", headers=h(RAHUL)).status_code == 403

    query(f"UPDATE {table} SET registration_starts_at = $1 WHERE id = $2",
          [(now - timedelta(hours=2)).isoformat(), event_id])
    assert student_event()["registrationStatus"] == "open"
    assert ok(client.post(register_url, headers=h(RAHUL)))["registered"]
    assert student_event()["isRegistered"]
    assert client.get(roster_url, headers=h(RAHUL)).status_code == 403

    query(f"UPDATE {table} SET registration_ends_at = $1 WHERE id = $2",
          [(now - timedelta(hours=1)).isoformat(), event_id])
    assert student_event()["registrationStatus"] == "closed"
    assert student_event()["isRegistered"]
    assert client.post(register_url, headers=h(OTHER)).status_code == 409
    assert [row["email"] for row in ok(client.get(roster_url, headers=h(TNP)))["students"]] == [RAHUL]
    workbook = client.get(f"{roster_url}?format=xlsx", headers=h(TNP))
    assert workbook.status_code == 200 and workbook.headers["content-disposition"].endswith('.xlsx"')
    with zipfile.ZipFile(io.BytesIO(workbook.content)) as archive:
        assert RAHUL.encode() in archive.read("xl/worksheets/sheet1.xml")


def test_company_drive_registration_requires_eligibility(client):
    from app.db import query_one
    pol = query_one("INSERT INTO eligibility_policies (college_id, name, version, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills, min_mock_score) "
                    "VALUES (1, 'Strict', 'v9', 9.9, 0, '[]', 0, 0) RETURNING id")["id"]
    strict = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status, eligibility_policy_id) "
                       "VALUES (1, 'StrictCo', 'SDE', '2099-03-01', 'approved', $1) RETURNING id", [pol])["id"]
    open_ = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status) VALUES (1, 'OpenCo', 'SDE', '2099-03-02', 'approved') RETURNING id")["id"]
    r = ok(client.post(f"/api/student/drives/{strict}/register", headers=h(RAHUL)))
    assert r["registered"] is False and not r["eligible"] and any(not x["passed"] for x in r["ruleResults"])
    r = ok(client.post(f"/api/student/drives/{open_}/register", headers=h(RAHUL)))
    assert r["registered"] is True
    pl = ok(client.get("/api/student/placements", headers=h(RAHUL)))
    by = {d["id"]: d for d in pl["drives"]}
    assert by[strict]["application"] is None and by[open_]["application"]["stage"] == "Registered"
    # the officer moves it on; the student sees the stage and is notified
    app_id = by[open_]["application"]["id"]
    ok(client.put(f"/api/tnp/drives/{open_}/applications/{app_id}", headers=h("placement-officer-a@example.test"),
                  json={"stage": "Shortlisted", "roundResults": {"Aptitude": "Cleared"}}))
    d = next(x for x in ok(client.get("/api/student/placements", headers=h(RAHUL)))["drives"] if x["id"] == open_)
    assert d["application"]["stage"] == "Shortlisted"
    assert any("Recruitment update: OpenCo" in n["title"] for n in ok(client.get("/api/student/notifications", headers=h(RAHUL)))["items"])
    # another college's drive is not reachable
    other_college = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status) VALUES (2, 'B-Co', 'SDE', '2099-03-03', 'approved') RETURNING id")["id"]
    assert client.post(f"/api/student/drives/{other_college}/register", headers=h(RAHUL)).status_code == 404


# ------------------------------------------------------------------------------------------------------------------
# profile, resume, notifications
# ------------------------------------------------------------------------------------------------------------------
def test_profile_validation(client):
    for bad in ({"cgpa": 11}, {"cgpa": "abc"}, {"twelfthPct": 120}, {"backlogs": -1}, {"email": "not-an-email"}, {"phone": "12"},
                {"batchYear": "26"}, {"githubUsername": "bad name!"}):
        assert client.put("/api/student/profile", headers=h(RAHUL), json=bad).status_code == 400, bad
    ok(client.put("/api/student/profile", headers=h(RAHUL), json={"cgpa": 8.7, "phone": "+91 98765 43210"}))
    comp = ok(client.get("/api/student/profile/completion", headers=h(RAHUL)))
    assert "Phone number" not in comp["missing"]


def test_resume_pdf_has_no_placeholders_or_unverified_claims(client):
    from app.db import query
    query("UPDATE student_profiles SET cgpa = NULL, branch = NULL WHERE id = $1", [sid_of(RAHUL)])
    gen = ok(client.post("/api/student/resume/generate", headers=h(RAHUL), json={}))["resume"]
    verified = {r["name"] for r in __import__("app.db", fromlist=["query_all"]).query_all(
        "SELECT name FROM skills WHERE student_id = $1 AND state = 'Verified'", [sid_of(RAHUL)])}
    assert {s.split(" (")[0] for s in gen["verifiedSkills"]} == verified
    assert all("not yet verified" in s or "self-declared" in s or "AI-inferred" in s for s in gen["additionalSkills"])
    pdf = client.get("/api/student/resume/pdf", headers=h(RAHUL))
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    from pypdf import PdfReader
    text = "".join(p.extract_text() for p in PdfReader(io.BytesIO(pdf.content)).pages)
    assert "None" not in text and "null" not in text


def test_notifications_are_private_and_mark_read(client):
    from app.db import query, query_one
    other_uid = query_one("SELECT id FROM users WHERE email = $1", [OTHER])["id"]
    nid = query_one("INSERT INTO notifications (user_id, college_id, title, message) VALUES ($1, 1, 'Private', 'x') RETURNING id", [other_uid])["id"]
    assert client.post(f"/api/student/notifications/{nid}/read", headers=h(RAHUL)).status_code == 404
    assert nid not in {n["id"] for n in ok(client.get("/api/student/notifications", headers=h(RAHUL)))["items"]}
    ok(client.post("/api/student/notifications/read-all", headers=h(RAHUL)))
    assert ok(client.get("/api/student/notifications", headers=h(RAHUL)))["unread"] == 0
    assert query_one("SELECT is_read FROM notifications WHERE id = $1", [nid])["is_read"] in (False, 0)


# ------------------------------------------------------------------------------------------------------------------
# privacy: other students' records and mentor-private notes never reach a student
# ------------------------------------------------------------------------------------------------------------------
def test_student_endpoints_ignore_injected_ids_and_hide_private_notes(client):
    from app.db import query
    other = sid_of(OTHER)
    for path in GETS:
        mine = client.get(path, headers=h(RAHUL)).text
        injected = client.get(f"{path}?studentId={other}&student_id={other}", headers=h(RAHUL)).text
        assert injected == mine or path in ("/api/student/overview", "/api/student/dashboard", "/api/student/notifications", "/api/student/placements"), path
    # other roles cannot use the student API
    for who in ("mentor@example.test", "placement-officer-a@example.test"):
        assert client.get("/api/student/overview", headers=h(who)).status_code == 403
    # mentor-private meeting notes / concerns never appear
    query("UPDATE mentor_meetings SET notes = 'PRIVATE-NOTE-XYZ', student_concerns = 'PRIVATE-CONCERN-XYZ' WHERE student_id = $1", [sid_of(RAHUL)])
    body = client.get("/api/student/mentorship", headers=h(RAHUL)).text
    assert "PRIVATE-NOTE-XYZ" not in body and "PRIVATE-CONCERN-XYZ" not in body
    for t in ("learning_tasks", "evidence_items", "skills"):
        assert client.get(f"/api/student/{'tasks' if t == 'learning_tasks' else 'evidence'}", headers=h(RAHUL)).status_code == 200
