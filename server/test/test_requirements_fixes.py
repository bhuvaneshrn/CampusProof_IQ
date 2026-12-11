"""Regression tests for the defects listed in the EdTech requirement assessment (ED-03/10/11/12/21/25/28)."""
import json

from test_admin_ops import app_env, headers, MAIN, UNIV, VPP_ADMIN, VPP_TNP  # noqa: F401


def _college_a_id():
    from app.db import query_one
    return query_one("SELECT college_id AS c FROM users WHERE email = $1", [VPP_ADMIN])["c"]


def test_suppressed_fairness_groups_have_no_ratio_and_are_never_flagged(app_env):
    from app.routes.roles_routes import _compute_fairness_metrics
    f = _compute_fairness_metrics(_college_a_id())
    for group in f["byGender"] + f["byCategory"] + f["byBranch"]:
        if group["suppressed"]:
            assert group["impactRatio"] is None and group["flagged"] is False
        else:
            assert group["impactRatio"] is not None


def test_deleted_student_and_mentor_disappear_from_college_views(app_env):
    from app.db import query_one
    sid = query_one("SELECT u.id FROM users u WHERE u.email = 'student01@example.test'")["id"]
    mid = query_one("SELECT u.id FROM users u WHERE u.role = 'mentor' AND u.college_id = $1 ORDER BY u.id LIMIT 1", [_college_a_id()])["id"]
    h = headers(VPP_ADMIN)
    before = app_env.get("/api/college-admin/workspace", headers=h).json()
    assert any(s.get("email") == "student01@example.test" for s in before["students"])
    assert app_env.delete(f"/api/admin/users/{sid}", headers=h).status_code == 200
    assert app_env.delete(f"/api/admin/users/{mid}", headers=headers(MAIN)).status_code == 200
    after = app_env.get("/api/college-admin/workspace", headers=h).json()
    assert not any(s.get("email") == "student01@example.test" for s in after["students"])
    assert len(after["students"]) == len(before["students"]) - 1
    assert query_one("SELECT status FROM mentors WHERE user_id = $1", [mid])["status"] == "inactive"


def test_mock_drive_rejects_an_answer_that_does_not_exist(app_env):
    h = headers(VPP_TNP)
    bad = [{"q": "Pick", "options": ["Yes", "No"], "ans": 3, "topic": "x"}]
    r = app_env.post("/api/tnp/company-mock-drives", headers=h, data={"targetRole": "Backend Developer", "companyName": "Acme",
                     "customAptitudeJson": json.dumps(bad)})
    assert r.status_code == 400 and "does not exist" in r.text
    blank = [{"q": "Pick", "options": ["Yes", ""], "ans": 0}]
    r = app_env.post("/api/tnp/company-mock-drives", headers=h, data={"targetRole": "Backend Developer", "customAptitudeJson": json.dumps(blank)})
    assert r.status_code == 400
    ok = [{"q": "Pick", "options": ["Yes", "No"], "ans": 1, "topic": "x"}]
    r = app_env.post("/api/tnp/company-mock-drives", headers=h, data={"targetRole": "Backend Developer", "aptitudeCount": 1,
                     "customAptitudeJson": json.dumps(ok)})
    assert r.status_code == 201, r.text


def test_mentor_can_clear_office_hours(app_env):
    h = headers("mentor@example.test")
    assert app_env.put("/api/mentor/profile", headers=h, json={"officeHours": "Tue 3-5 PM"}).status_code == 200
    assert app_env.get("/api/mentor/profile", headers=h).json()["mentor"]["officeHours"] == "Tue 3-5 PM"
    assert app_env.put("/api/mentor/profile", headers=h, json={"officeHours": ""}).status_code == 200
    assert app_env.get("/api/mentor/profile", headers=h).json()["mentor"]["officeHours"] in (None, "")
    app_env.put("/api/mentor/profile", headers=h, json={"bio": "kept"})
    assert app_env.get("/api/mentor/profile", headers=h).json()["mentor"]["officeHours"] in (None, "")   # absent key leaves it alone


def test_audit_verify_reports_ok_flag_the_ui_reads(app_env):
    r = app_env.get("/api/audit/verify", headers=headers(VPP_ADMIN)).json()
    assert r["ok"] is True and "entriesChecked" in r and "valid" not in r


def test_eligibility_checks_policy_readiness_and_returns_input_snapshot(app_env):
    from app.services.consistency import evaluate_student_eligibility
    student = {"id": 1, "cgpa": 8, "backlogs": 0, "branch": "CSE", "readiness_score": 50}
    policy = {"id": 7, "version": "v2.1", "min_cgpa": 6, "max_backlogs": 0, "allowed_branches_json": "[]", "min_verified_skills": 0,
              "min_mock_score": 0, "min_readiness": 65}
    out = evaluate_student_eligibility(student, {"id": 3, "jd_version": "v1.0"}, policy, [], [])
    rule = next(r for r in out["ruleResults"] if r["rule"].startswith("Readiness"))
    assert rule["passed"] is False and rule["actual"] == "50" and out["eligible"] is False
    assert out["inputSnapshot"]["policyId"] == 7 and out["inputSnapshot"]["policyVersion"] == "v2.1" and out["inputSnapshot"]["readinessScore"] == 50
    student["readiness_score"] = 80
    assert evaluate_student_eligibility(student, {"id": 3}, policy, [], [])["eligible"] is True


def test_leaderboard_offer_points_reconcile_with_displayed_offers(app_env):
    from app.db import query
    from app.routes.placement_ops_routes import annual_leaderboards
    from app.db import query_one
    user = query_one("SELECT * FROM users WHERE email = $1", [VPP_TNP])
    uid = {"id": user["id"], "role": user["role"], "collegeId": user["college_id"], "name": user["name"]}
    board = annual_leaderboards(academicYear="2026-27", collegeId=user["college_id"], current_user=uid)
    for row in board["companyDriveLeaderboard"]:
        b = row["scoreBreakdown"]
        assert b["offerPoints"] == row["offersCount"] * 100
        assert round(sum(b.values()), 1) == round(row["leaderboardScore"], 1)


def test_missing_consent_is_not_recruiter_consent(app_env):
    from app.services.access import recruiter_visible as _recruiter_visible
    assert _recruiter_visible('{"recruiterVisible": true}') is True
    assert not _recruiter_visible("{}") and not _recruiter_visible(None) and not _recruiter_visible("garbage")
    assert not _recruiter_visible('{"recruiterVisible": false}')
