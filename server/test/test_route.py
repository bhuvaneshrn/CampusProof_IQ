import asyncio, importlib.util, json, re, sys, types
import pytest
from fastapi import HTTPException
from conftest import ROOT, FAKE, add_user, load_auth

T, UPDATES, INSERTS, AUDITS, SQLS = {}, [], [], [], []
def run(c): return asyncio.run(c) if asyncio.iscoroutine(c) else c   # live handlers are sync (def) after the perf conversion

def fake_query_one(sql, params=None):
    s = " ".join(sql.split()); SQLS.append(s); params = params or []
    m = re.match(r"SELECT \* FROM (\w+) WHERE id = \$1$", s)
    if m: return T.get((m.group(1), params[0]))
    if s.startswith("SELECT id, name, email, role, college_id") : return T.get(("userfull", params[0]))
    if s.startswith("SELECT id, role, college_id FROM users"): return T.get(("users", params[0]))
    if s.startswith("SELECT recruiter_id FROM drives"): return T.get(("drives", params[0]))
    if "FROM recruiter_shortlists WHERE recruiter_id" in s: return T.get("dup")
    if s.startswith("INSERT INTO recruiter_shortlists"): INSERTS.append(params); return {"id": 99, "student_id": params[1]}
    if "FROM student_profiles WHERE user_id" in s: return T.get("profile")
    if s.startswith("SELECT consent_json FROM student_profiles WHERE id"): return T.get(("student_profiles", params[0]))
    if "FROM skills WHERE id = $1 AND student_id" in s: return T.get(("skill", params[0]))
    if s.startswith("SELECT status FROM appeals WHERE id"): return {"status": "accepted"}   # the conditional UPDATE took effect
    if "FROM appeals WHERE id = $1 AND student_id" in s: return T.get(("appeal", params[0]))
    if "FROM evidence_items WHERE id = $1 AND student_id" in s: return T.get(("ev", params[0]))
    return None
def fake_query_all(sql, params=None):
    s = " ".join(sql.split()); SQLS.append(s)
    if "linked_skills_json FROM evidence_items" in s: return T.get("evlist", [])
    return []
def fake_query(sql, params=None): UPDATES.append((" ".join(sql.split()), list(params or [])))

@pytest.fixture
def mods(auth):
    T.clear(); UPDATES.clear(); INSERTS.clear(); AUDITS.clear(); SQLS.clear()
    db = sys.modules["app.db"]
    db.query_one, db.query_all, db.query = fake_query_one, fake_query_all, fake_query
    db.safe_json_parse = lambda v, d=None: (v if isinstance(v, (list, dict)) else (json.loads(v) if v else d))
    auth.query_one = fake_query_one
    svc = types.ModuleType("app.services"); svc.__path__ = [str(ROOT / "app" / "services")]; sys.modules["app.services"] = svc
    db.get_db_mode = lambda: "test"
    db.is_postgres = lambda: False
    ai = types.ModuleType("app.services.ai"); sys.modules["app.services.ai"] = ai
    for f in ("evaluate_mock_interview_answers", "generate_mock_interview_from_resume", "generate_resume_with_groq",
              "extract_text_from_resume_bytes", "score_resume_with_ats", "generate_mock_drive_questions_from_pdf", "build_candidate_resume_pdf"): setattr(ai, f, lambda *a, **k: None)
    gh = types.ModuleType("app.services.github"); gh.analyze_github_repository = gh.analyze_github_profile = lambda *a, **k: None; sys.modules["app.services.github"] = gh
    audit = types.ModuleType("app.services.audit"); audit.log_audit = lambda a, **kw: AUDITS.append((a, kw)); sys.modules["app.services.audit"] = audit
    spec = importlib.util.spec_from_file_location("app.services.learning_tasks", ROOT / "app" / "services" / "learning_tasks.py")
    lt = importlib.util.module_from_spec(spec); sys.modules["app.services.learning_tasks"] = lt; spec.loader.exec_module(lt)  # real module, fake db
    svc.learning_tasks = lt
    spec = importlib.util.spec_from_file_location("app.services.attestations", ROOT / "app" / "services" / "attestations.py")
    at = importlib.util.module_from_spec(spec); sys.modules["app.services.attestations"] = at; spec.loader.exec_module(at)
    svc.attestations = at
    spec = importlib.util.spec_from_file_location("app.services.evaluations", ROOT / "app" / "services" / "evaluations.py")
    evm = importlib.util.module_from_spec(spec); sys.modules["app.services.evaluations"] = evm; spec.loader.exec_module(evm)
    svc.evaluations = evm
    spec = importlib.util.spec_from_file_location("app.services.progress", ROOT / "app" / "services" / "progress.py")
    pgm = importlib.util.module_from_spec(spec); sys.modules["app.services.progress"] = pgm; spec.loader.exec_module(pgm)
    svc.progress = pgm
    spec = importlib.util.spec_from_file_location("app.services.access", ROOT / "app" / "services" / "access.py")
    acc = importlib.util.module_from_spec(spec); sys.modules["app.services.access"] = acc; spec.loader.exec_module(acc)
    spec = importlib.util.spec_from_file_location("app.services.explain", ROOT / "app" / "services" / "explain.py")
    exm = importlib.util.module_from_spec(spec); sys.modules["app.services.explain"] = exm; spec.loader.exec_module(exm)  # pure module
    svc.explain = exm
    spec = importlib.util.spec_from_file_location("app.services.agents", ROOT / "app" / "services" / "agents.py")
    agm = importlib.util.module_from_spec(spec); sys.modules["app.services.agents"] = agm; spec.loader.exec_module(agm)  # real module, fake db
    spec = importlib.util.spec_from_file_location("app.services.question_bank", ROOT / "app" / "services" / "question_bank.py")
    qbm = importlib.util.module_from_spec(spec); sys.modules["app.services.question_bank"] = qbm; spec.loader.exec_module(qbm)  # pure module
    spec = importlib.util.spec_from_file_location("app.services.consistency", ROOT / "app" / "services" / "consistency.py")
    con = importlib.util.module_from_spec(spec); sys.modules["app.services.consistency"] = con; spec.loader.exec_module(con)  # real module, fake db
    svc.access = acc
    spec = importlib.util.spec_from_file_location("app.services.kpis", ROOT / "app" / "services" / "kpis.py")
    kpm = importlib.util.module_from_spec(spec); sys.modules["app.services.kpis"] = kpm; spec.loader.exec_module(kpm)  # pure module
    spec = importlib.util.spec_from_file_location("app.services.stage", ROOT / "app" / "services" / "stage.py")
    stg = importlib.util.module_from_spec(spec); sys.modules["app.services.stage"] = stg; spec.loader.exec_module(stg)  # real module, fake db
    spec = importlib.util.spec_from_file_location("app.services.student_portal", ROOT / "app" / "services" / "student_portal.py")
    spm = importlib.util.module_from_spec(spec); sys.modules["app.services.student_portal"] = spm; spec.loader.exec_module(spm)  # real module, fake db
    svc.student_portal = spm
    spec = importlib.util.spec_from_file_location("app.services.appeal_flow", ROOT / "app" / "services" / "appeal_flow.py")
    apf = importlib.util.module_from_spec(spec); sys.modules["app.services.appeal_flow"] = apf; spec.loader.exec_module(apf)  # real module, fake db
    svc.appeal_flow = apf
    routes = types.ModuleType("app.routes"); routes.__path__ = [str(ROOT / "app" / "routes")]; sys.modules["app.routes"] = routes
    out = []
    for n in ("roles_routes", "student_routes"):
        spec = importlib.util.spec_from_file_location(f"app.routes.{n}", ROOT / "app" / "routes" / f"{n}.py")
        m = importlib.util.module_from_spec(spec); sys.modules[f"app.routes.{n}"] = m; spec.loader.exec_module(m); out.append(m)
    return out

def U(uid, role, college): return {"id": uid, "role": role, "collegeId": college, "name": f"U{uid}", "universityId": 1}
def code(exc): return exc.value.status_code


# ---------------- roles_routes fixes
def test_recruiter_status_cannot_touch_admins_or_other_colleges(mods):
    r, _ = mods; tnp = U(1, "tnp_officer", 1)
    T[("users", 50)] = {"id": 50, "role": "main_admin", "college_id": None}
    T[("users", 51)] = {"id": 51, "role": "recruiter", "college_id": 2}
    T[("users", 52)] = {"id": 52, "role": "recruiter", "college_id": 1}
    for target in (50, 51, 999):
        with pytest.raises(HTTPException) as e: run(r.update_recruiter_status(target, {"status": "disabled"}, tnp))
        assert code(e) == 404
    with pytest.raises(HTTPException) as e: run(r.update_recruiter_status(52, {"status": "superuser"}, tnp))
    assert code(e) == 400
    assert not UPDATES
    run(r.update_recruiter_status(52, {"status": "disabled"}, tnp))
    assert UPDATES[0][1] == ["disabled", 52] and AUDITS[-1][0] == "RECRUITER_STATUS_CHANGED"

def test_approve_drive_tenant_and_state(mods):
    r, _ = mods; tnp = U(1, "tnp_officer", 1)
    T[("drives", 1)] = {"id": 1, "college_id": 2, "status": "pending_tnp"}
    T[("drives", 2)] = {"id": 2, "college_id": 1, "status": "approved"}
    T[("drives", 3)] = {"id": 3, "college_id": 1, "status": "pending_tnp", "company_name": "X", "role_title": "Y"}
    with pytest.raises(HTTPException) as e: run(r.approve_drive(1, tnp))
    assert code(e) == 404
    with pytest.raises(HTTPException) as e: run(r.approve_drive(2, tnp))
    assert code(e) == 409
    run(r.approve_drive(3, tnp)); assert "status = 'approved'" in UPDATES[0][0] and AUDITS[-1][0] == "DRIVE_APPROVED"

def test_ai_approval_rules(mods):
    r, _ = mods; tnp = U(1, "tnp_officer", 1)
    T[("ai_approvals", 1)] = {"id": 1, "college_id": 1, "status": "pending", "suggestion_type": "x"}
    T[("ai_approvals", 2)] = {"id": 2, "college_id": 1, "status": "approved"}
    T[("ai_approvals", 3)] = {"id": 3, "college_id": 2, "status": "pending"}
    for body, cid, c in [({"decision": "hacked"}, 1, 400), ({"decision": "rejected"}, 1, 400), ({"decision": "overridden"}, 1, 400),
                         ({"decision": "approved"}, 2, 409), ({"decision": "approved"}, 3, 404)]:
        with pytest.raises(HTTPException) as e: run(r.decide_ai_approval(cid, body, tnp))
        assert code(e) == c, (body, cid)
    run(r.decide_ai_approval(1, {"decision": "rejected", "reason": "weak evidence"}, tnp))
    assert UPDATES[-1][1][:3] == ["rejected", "weak evidence", 1] and AUDITS[-1][0] == "AI_SUGGESTION_REJECTED"

def test_appeal_needs_reason_status_and_open_state(mods):
    r, _ = mods; tnp = U(1, "tnp_officer", 1)
    T[("appeals", 1)] = {"id": 1, "college_id": 1, "status": "open", "student_id": 9}; T[("appeals", 2)] = {"id": 2, "college_id": 1, "status": "accepted"}
    for aid, body, c in [(1, {"status": "accepted"}, 400), (1, {"status": "maybe", "officerReason": "x"}, 400), (2, {"status": "rejected", "officerReason": "x"}, 409)]:
        with pytest.raises(HTTPException) as e: run(r.decide_appeal(aid, body, tnp))
        assert code(e) == c
    run(r.decide_appeal(1, {"status": "accepted", "officerReason": "docs valid"}, tnp)); assert AUDITS[-1][0] == "APPEAL_ACCEPTED"

def test_mentor_evaluate_does_not_complete_or_wipe_notes(mods):
    r, _ = mods; mentor = U(5, "mentor", 1)
    T[("mentor_requests", 1)] = {"id": 1, "college_id": 1, "student_id": 9, "mentor_id": 5}   # addressed to this mentor
    for bad in (150, -1, "abc"):
        with pytest.raises(HTTPException) as e: run(r.evaluate_mentor_request(1, {"score": bad}, mentor))
        assert code(e) == 400
    run(r.evaluate_mentor_request(1, {"scheduledAt": "2026-12-10 4PM", "rubricNotes": ""}, mentor))
    status, score, notes, sched = UPDATES[-1][1][:4]
    assert status is None and score is None and notes is None and sched == "2026-12-10 4PM"   # old code set status=completed, notes=''
    T[("mentor_requests", 2)] = {"id": 2, "college_id": 2}
    with pytest.raises(HTTPException) as e: run(r.evaluate_mentor_request(2, {"score": 50}, mentor))
    assert code(e) == 404

def test_interview_feedback_ownership_and_validation(mods):
    r, _ = mods; rec = U(7, "recruiter", 1)
    T[("drive_applications", 1)] = {"id": 1, "college_id": 1, "drive_id": 10, "student_id": 5}
    T[("drive_applications", 2)] = {"id": 2, "college_id": 1, "drive_id": 11}
    T[("drive_applications", 3)] = {"id": 3, "college_id": 2, "drive_id": 12}
    T[("student_profiles", 5)] = {"id": 5, "college_id": 1, "consent_json": '{"recruiterVisible": true}'}
    T[("drives", 10)] = {"recruiter_id": 7, "company_name": "Example"}; T[("drives", 11)] = {"recruiter_id": 8}; T[("drives", 12)] = {"recruiter_id": 7}
    for aid in (2, 3):
        with pytest.raises(HTTPException) as e: run(r.record_interview_feedback(aid, {"stage": "Offered"}, rec))
        assert code(e) == 404
    with pytest.raises(HTTPException) as e: run(r.record_interview_feedback(1, {"stage": "Hired-lol"}, rec))
    assert code(e) == 400
    with pytest.raises(HTTPException) as e: run(r.record_interview_feedback(1, {"offerPackageLpa": 9999}, rec))
    assert code(e) == 400
    run(r.record_interview_feedback(1, {"stage": "Offered", "offerPackageLpa": 12.5}, rec)); assert AUDITS[-1][0] == "INTERVIEW_OUTCOME_RECORDED"

def test_shortlist_requires_same_college_consent_and_own_drive(mods):
    r, _ = mods; rec = U(7, "recruiter", 1)
    yes, no = json.dumps({"recruiterVisible": True}), json.dumps({"recruiterVisible": False})
    T[("student_profiles", 1)] = {"id": 1, "college_id": 1, "consent_json": yes}
    T[("student_profiles", 2)] = {"id": 2, "college_id": 1, "consent_json": no}
    T[("student_profiles", 3)] = {"id": 3, "college_id": 2, "consent_json": yes}
    T[("student_profiles", 4)] = {"id": 4, "college_id": 1, "consent_json": "{}"}
    T[("drives", 20)] = {"id": 20, "college_id": 1, "recruiter_id": 8}; T[("drives", 21)] = {"id": 21, "college_id": 1, "recruiter_id": 7}
    for body, c in [({"studentId": 3}, 404), ({"studentId": 2}, 403), ({"studentId": 4}, 403), ({}, 400), ({"studentId": 1, "driveId": 20}, 404)]:
        with pytest.raises(HTTPException) as e: run(r.add_shortlist(body, rec))
        assert code(e) == c, body
    assert not INSERTS
    run(r.add_shortlist({"studentId": 1, "driveId": 21}, rec)); assert INSERTS and AUDITS[-1][0] == "RECRUITER_SHORTLISTED"
    T["dup"] = {"id": 5}; n = len(INSERTS)
    assert run(r.add_shortlist({"studentId": 1, "driveId": 21}, rec)) == {"id": 5} and len(INSERTS) == n   # duplicate not re-inserted


# ---------------- student_routes fixes
# test_privacy_export_never_selects_password_or_foreign_audit_rows moved to test_privacy_lifecycle.py (the export now lives in services/privacy.py and runs against a real database)

def test_mock_drive_answer_key_stripped(mods):
    _, s = mods
    d = {"id": 1, "title": "t", "aptitude_questions_json": json.dumps([{"q": "?", "options": ["a", "b"], "ans": 1, "topic": "SQL"}])}
    out = s.public_mock_drive(d, {"isRegistered": True})
    assert "aptitude_questions_json" not in out and out["aptitudeQuestions"] == [{"q": "?", "options": ["a", "b"], "topic": "SQL"}]
    assert '"ans"' not in json.dumps(out)

def test_student_cannot_forge_scan_status(mods):
    _, s = mods; stu = U(100, "student", 1)
    T["profile"] = {"id": 1, "college_id": 1}; T[("ev", 5)] = {"id": 5}
    with pytest.raises(HTTPException) as e: run(s.update_project_nda(5, {"securityScanStatus": "Passed"}, stu))
    assert code(e) == 400
    run(s.update_project_nda(5, {"ndaDeclared": True, "securityScanStatus": "Passed"}, stu))
    assert "security_scan_status" not in UPDATES[-1][0] and AUDITS[-1][0] == "EVIDENCE_NDA_DECLARATION_CHANGED"
    with pytest.raises(HTTPException) as e: run(s.update_project_nda(999, {"ndaDeclared": True}, stu))
    assert code(e) == 404

def test_reverify_requires_evidence_and_valid_state(mods):
    _, s = mods; stu = U(100, "student", 1); T["profile"] = {"id": 1, "college_id": 1}
    T[("skill", 1)] = {"id": 1, "name": "Docker", "state": "Claimed"}; T[("skill", 2)] = {"id": 2, "name": "SQL", "state": "Verified"}
    with pytest.raises(HTTPException) as e: run(s.reverify_skill(1, stu))
    assert code(e) == 400                                            # no evidence: old code upgraded it anyway
    with pytest.raises(HTTPException) as e: run(s.reverify_skill(2, stu))
    assert code(e) == 409
    with pytest.raises(HTTPException) as e: run(s.reverify_skill(77, stu))
    assert code(e) == 404
    T["evlist"] = [{"linked_skills_json": json.dumps(["docker"])}]
    run(s.reverify_skill(1, stu)); assert any("Evidence-linked" in q for q, _ in UPDATES) and AUDITS[-1][0] == "SKILL_REVERIFICATION_REQUESTED"

def test_appeal_withdraw_only_while_open_and_never_hard_deletes(mods):
    _, s = mods; stu = U(100, "student", 1); T["profile"] = {"id": 1, "college_id": 1}
    T[("appeal", 1)] = {"id": 1, "status": "open"}; T[("appeal", 2)] = {"id": 2, "status": "accepted"}
    with pytest.raises(HTTPException) as e: run(s.delete_appeal(2, stu))
    assert code(e) == 409
    run(s.delete_appeal(1, stu))
    assert "withdrawn" in UPDATES[-1][0] and not any(q.startswith("DELETE") for q, _ in UPDATES)


def test_get_mock_drives_hides_answer_key_end_to_end(mods):
    _, s = mods; stu = U(100, "student", 1)
    T["profile"] = {"id": 1, "college_id": 1}
    row = {"id": 5, "title": "t", "rounds_count": 3, "aptitude_questions_json": json.dumps([{"q": "?", "options": ["a", "b"], "ans": 1, "topic": "SQL"}]),
           "machine_questions_json": "[]", "interview_questions_json": "[]"}
    s.query_all = lambda sql, params=None: [row] if "FROM mock_drives" in sql else []
    out = run(s.get_mock_drives(stu))
    blob = json.dumps(out)
    assert '"ans"' not in blob and "aptitude_questions_json" not in blob and out["mockDrives"][0]["aptitudeQuestions"][0]["q"] == "?"

def test_submit_mock_drive_rejects_other_colleges_drive(mods):
    _, s = mods; stu = U(100, "student", 1); T["profile"] = {"id": 1, "college_id": 1}
    with pytest.raises(HTTPException) as e: run(s.submit_mock_drive(5, {}, stu))                 # drive 5 not in college 1 -> lookup returns None
    assert code(e) == 404 and any("AND college_id = $2" in q for q in SQLS if "FROM mock_drives" in q)