"""ED-16: approved-recruiter candidate search - access, consent filtering, verified-skill matching, reason codes, audit."""
import json

import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, RECRUITER, VPP_TNP, STUDENT  # noqa: F401

S = "/api/recruiter/search"


@pytest.fixture
def env(app_env):
    from app.main import app
    from app.db import query, query_all, query_one
    c = TestClient(app)
    me = query_one("SELECT sp.id, sp.college_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    # isolate: nobody consents except the student we set up
    for r in query_all("SELECT id FROM student_profiles"):
        query("UPDATE student_profiles SET consent_json = $1 WHERE id = $2", [json.dumps({"recruiterVisible": False}), r["id"]])
    query("DELETE FROM skills WHERE student_id = $1", [me["id"]])
    for name, state, exp in (("Python", "Verified", "2999-01-01"), ("SQL", "Verified", "2001-01-01"), ("Docker", "Evidence-linked", None), ("Go", "Claimed", None), ("Java", "Observed", None)):
        query("INSERT INTO skills (student_id, college_id, name, state, expires_at, verified_by, verified_at) VALUES ($1,$2,$3,$4,$5,'Officer A','2026-11-01')", [me["id"], me["college_id"], name, state, exp])
    query("UPDATE student_profiles SET consent_json = $1, cgpa = 8.2, backlogs = 0 WHERE id = $2", [json.dumps({"recruiterVisible": True}), me["id"]])
    return c, me


def codes(r):
    return {x["code"] if "skill" not in x else f"{x['code']}:{x['skill']}" for x in r["reasons"]}


def test_only_recruiters_search_and_criteria_are_validated(env):
    c, _ = env
    assert c.get(S + "?skills=Python", headers=headers(STUDENT)).status_code == 403
    assert c.get(S + "?skills=Python").status_code == 401
    h = headers(RECRUITER)
    assert c.get(S, headers=h).status_code == 400
    assert c.get(S + "?skills=" + ",".join(f"S{i}" for i in range(9)), headers=h).status_code == 400
    assert c.get(S + "?skills=Python&require=maybe", headers=h).status_code == 400


def test_disabled_recruiter_is_locked_out(env):
    c, _ = env
    from app.db import query
    h = headers(RECRUITER)
    assert c.get(S + "?skills=Python", headers=h).status_code == 200
    query("UPDATE users SET status = 'disabled' WHERE email = $1", [RECRUITER])
    assert c.get(S + "?skills=Python", headers=h).status_code == 403


def test_verified_skill_matches_with_reason_codes_and_minimal_fields(env):
    c, me = env
    r = c.get(S + "?skills=Python", headers=headers(RECRUITER)).json()
    assert r["total"] == 1
    cand = r["candidates"][0]
    assert "SKILL_VERIFIED:Python" in codes(cand) and "CONSENT_GRANTED" in codes(cand)
    assert "Officer A" in next(x["detail"] for x in cand["reasons"] if x["code"] == "SKILL_VERIFIED")
    assert not ({"email", "phone", "resume_text", "consent_json"} & set(cand))


def test_only_verified_unexpired_skills_count_by_default(env):
    c, _ = env
    h = headers(RECRUITER)
    for sk in ("SQL", "Docker", "Go", "Java", "Rust"):        # expired / evidence-only / claimed / AI-inferred / absent
        assert c.get(S + f"?skills={sk}", headers=h).json()["total"] == 0, sk
    assert c.get(S + "?skills=Python,SQL", headers=h).json()["total"] == 0          # mode=all needs both verified
    both = c.get(S + "?skills=Python,SQL&mode=any", headers=h).json()["candidates"][0]
    assert "SKILL_EXPIRED:SQL" in codes(both) and "SKILL_VERIFIED:Python" in codes(both)


def test_require_any_includes_weaker_evidence_but_labels_it(env):
    c, _ = env
    r = c.get(S + "?skills=Docker,Go,Java&require=any", headers=headers(RECRUITER)).json()["candidates"][0]
    assert {"SKILL_EVIDENCE_LINKED:Docker", "SKILL_SELF_DECLARED:Go", "SKILL_AI_INFERRED:Java"} <= codes(r)
    assert r["verifiedMatches"] == 0


def test_consent_withdrawn_or_missing_removes_the_student_everywhere(env):
    c, me = env
    from app.db import query
    h = headers(RECRUITER)
    for consent in ('{"recruiterVisible": false}', "{}", '{"recruiterVisible": "true"}', "null"):
        query("UPDATE student_profiles SET consent_json = $1 WHERE id = $2", [consent, me["id"]])
        assert c.get(S + "?skills=Python", headers=h).json()["total"] == 0, consent
        assert all(x["id"] != me["id"] for x in c.get("/api/recruiter/workspace", headers=h).json()["candidates"])


def test_filters_and_ranking(env):
    c, me = env
    h = headers(RECRUITER)
    assert c.get(S + "?skills=Python&minCgpa=9", headers=h).json()["total"] == 0
    assert c.get(S + "?skills=Python&minCgpa=8", headers=h).json()["total"] == 1
    assert c.get(S + "?skills=Python&branch=Nonexistent", headers=h).json()["total"] == 0
    from app.db import query
    query("UPDATE student_profiles SET backlogs = 2 WHERE id = $1", [me["id"]])
    assert c.get(S + "?skills=Python&maxBacklogs=0", headers=h).json()["total"] == 0


def test_other_college_students_are_never_returned(env):
    c, me = env
    from app.db import query, query_one
    other = query_one("SELECT sp.id FROM student_profiles sp WHERE sp.college_id <> $1 LIMIT 1", [me["college_id"]])
    query("UPDATE student_profiles SET consent_json = $1 WHERE id = $2", [json.dumps({"recruiterVisible": True}), other["id"]])
    query("INSERT INTO skills (student_id, college_id, name, state) VALUES ($1, (SELECT college_id FROM student_profiles WHERE id = $1), 'Python', 'Verified')", [other["id"]])
    ids = {x["studentId"] for x in c.get(S + "?skills=Python", headers=headers(RECRUITER)).json()["candidates"]}
    assert other["id"] not in ids and me["id"] in ids


def test_search_is_audited_with_ids_only(env):
    c, me = env
    from app.db import query_all
    c.get(S + "?skills=Python", headers=headers(RECRUITER))
    row = query_all("SELECT details_json FROM audit_logs WHERE action = 'RECRUITER_SEARCH'")[-1]
    d = json.loads(row["details_json"])
    assert d["studentIds"] == [me["id"]] and d["skills"] == ["Python"] and "name" not in row["details_json"].lower().replace("actor_name", "")


def test_workspace_shows_recruiter_only_their_own_shortlist_and_consented_applications(env):
    c, me = env
    from app.db import query, query_all
    other = query_all("SELECT id FROM student_profiles WHERE college_id = $1 AND id <> $2 LIMIT 1", [me["college_id"], me["id"]])[0]
    query("INSERT INTO recruiter_shortlists (recruiter_id, student_id, college_id, status) VALUES (999, $1, $2, 'shortlisted')", [me["id"], me["college_id"]])
    query("INSERT INTO recruiter_shortlists (recruiter_id, student_id, college_id, status) VALUES ((SELECT id FROM users WHERE email = $3), $1, $2, 'shortlisted')", [other["id"], me["college_id"], RECRUITER])
    w = c.get("/api/recruiter/workspace", headers=headers(RECRUITER)).json()
    assert all(r["student_id"] == me["id"] and r["recruiter_id"] != 999 for r in w["shortlist"])   # not the other recruiter's, not the non-consenting student's
    assert all(iv["student_id"] == me["id"] for iv in w["interviews"])
    assert {r["recruiter_id"] for r in c.get("/api/recruiter/workspace", headers=headers(VPP_TNP)).json()["shortlist"]} >= {999}   # officers still see all


def test_search_result_flags_an_uploaded_resume_without_exposing_it(env):
    c, me = env
    from app.db import query
    query("UPDATE student_profiles SET resume_file_url = '/api/files/x.pdf' WHERE id = $1", [me["id"]])
    r = c.get(f"{S}?skills=Python", headers=headers(RECRUITER)).json()["candidates"][0]
    assert r["hasResume"] is True and "/api/files" not in json.dumps(r) and "email" not in r
    query("UPDATE student_profiles SET resume_file_url = NULL WHERE id = $1", [me["id"]])
    assert c.get(f"{S}?skills=Python", headers=headers(RECRUITER)).json()["candidates"][0]["hasResume"] is False


def test_register_stores_division_and_twelfth_marks_and_login_replays_saved_github_analysis(env):
    c, _ = env
    from app.db import query, query_one
    college = query_one("SELECT id FROM colleges ORDER BY id LIMIT 1")
    data = {"name": "Aarav Mehta", "email": "aarav.demo@example.test", "password": "registration-test-password", "collegeId": str(college["id"]),
            "division": "A", "twelfthPct": "78", "batchYear": "2026"}
    assert c.post("/api/auth/register", data={**data, "email": "bad@example.test", "twelfthPct": "180"}).status_code == 400
    assert c.post("/api/auth/register", data=data).status_code == 201
    sp = query_one("SELECT sp.id, sp.division, sp.twelfth_pct, sp.batch_year FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [data["email"]])
    assert sp["division"] == "A" and float(sp["twelfth_pct"]) == 78.0 and str(sp["batch_year"]) == "2026"
    assert c.post("/api/auth/login", json={"email": data["email"], "password": data["password"]}).json()["githubAnalysis"] is None
    query("INSERT INTO evidence_items (student_id, college_id, type, title, source_url, status, github_analysis_json) VALUES ($1, (SELECT college_id FROM student_profiles WHERE id = $1), 'github_repo', 't', 'https://github.com/expressjs/express', 'Pending', $2)",
          [sp["id"], json.dumps({"fullName": "expressjs/express", "totalMembers": 3})])
    assert c.post("/api/auth/login", json={"email": data["email"], "password": data["password"]}).json()["githubAnalysis"]["fullName"] == "expressjs/express"
