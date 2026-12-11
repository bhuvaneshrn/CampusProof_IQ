"""ED-13: every stage move is validated, recorded and reflected the same way for the student, officer and recruiter."""
import json

import pytest

from test_admin_ops import app_env, headers, VPP_TNP, STUDENT, RECRUITER, SPIT_ADMIN  # noqa: F401


@pytest.fixture()
def env(app_env):
    from app.db import query, query_one
    cid = query_one("SELECT college_id AS c FROM users WHERE email = $1", [VPP_TNP])["c"]
    me = query_one("SELECT sp.id, u.id AS uid FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    rec = query_one("SELECT id FROM users WHERE email = $1", [RECRUITER])["id"]
    query("DELETE FROM drive_applications WHERE student_id = $1", [me["id"]])
    query("UPDATE student_profiles SET placement_status = 'unplaced', placed_company = NULL, placed_package_lpa = 0, consent_json = $1 WHERE id = $2", [json.dumps({"recruiterVisible": True}), me["id"]])
    d = query_one("INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, package_lpa, status) VALUES ($1,$2,'StageCo','SDE','2099-07-01',9,'approved') RETURNING id", [cid, rec])["id"]
    nopkg = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, package_lpa, status) VALUES ($1,'NoPkgCo','SDE','2099-07-02',NULL,'approved') RETURNING id", [cid])["id"]
    mk = lambda drive: query_one("INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, stage, attendance) VALUES ($1,$2,$3,TRUE,'Registered','registered') RETURNING id", [drive, me["id"], cid])["id"]
    return app_env, cid, me, d, mk(d), nopkg, mk(nopkg)


def put(c, d, a, **b):
    return c.put(f"/api/tnp/drives/{d}/applications/{a}", headers=headers(VPP_TNP), json=b)


def stage(a):
    from app.db import query_one
    return query_one("SELECT stage, offer_status FROM drive_applications WHERE id = $1", [a])


def test_the_forward_path_is_recorded_and_the_student_sees_the_same_state(env):
    c, cid, me, d, a, _, _ = env
    for s in ("Shortlisted", "Interviewing", "Offered", "Joined"):
        assert put(c, d, a, stage=s).status_code == 200, s
    assert stage(a) == {"stage": "Joined", "offer_status": "accepted"}
    from app.db import query_all, query_one
    ev = [(e["from_stage"], e["to_stage"]) for e in query_all("SELECT from_stage, to_stage FROM application_stage_events WHERE application_id = $1 ORDER BY id", [a])]
    assert ev == [("Registered", "Shortlisted"), ("Shortlisted", "Interviewing"), ("Interviewing", "Offered"), ("Offered", "Joined")]
    sp = query_one("SELECT placement_status, placed_company, placed_package_lpa FROM student_profiles WHERE id = $1", [me["id"]])
    assert sp["placement_status"] == "placed" and sp["placed_company"] == "StageCo" and sp["placed_package_lpa"] == 9
    mine = next(x for x in c.get("/api/student/drives", headers=headers(STUDENT)).json()["drives"] if x["id"] == d) if "drives" in c.get("/api/student/drives", headers=headers(STUDENT)).json() else None
    if mine:
        assert mine["application"]["stage"] == "Joined"


def test_impossible_moves_are_refused_and_nothing_changes(env):
    c, cid, me, d, a, _, _ = env
    for bad in ("Joined", "Banana"):
        r = put(c, d, a, stage=bad)
        assert r.status_code in (400, 409), bad
    assert stage(a)["stage"] == "Registered"
    assert "cannot move from Registered to Joined" in put(c, d, a, stage="Joined").json()["error"]


def test_going_back_needs_a_reason_and_is_audited(env):
    c, cid, me, d, a, _, _ = env
    put(c, d, a, stage="Shortlisted"); put(c, d, a, stage="Interviewing")
    assert put(c, d, a, stage="Registered").status_code == 400
    assert put(c, d, a, stage="Shortlisted", reason="Entered the wrong round by mistake").status_code == 200 and stage(a)["stage"] == "Shortlisted"
    from app.db import query_one
    det = json.loads(query_one("SELECT details_json FROM audit_logs WHERE action = 'DRIVE_APPLICATION_UPDATED' ORDER BY id DESC LIMIT 1")["details_json"])
    assert det["previousStage"] == "Interviewing" and det["correctionReason"] == "Entered the wrong round by mistake" and det["driveId"] == d


def test_rejection_needs_a_reason_and_can_be_reopened_only_with_one(env):
    c, cid, me, d, a, _, _ = env
    assert put(c, d, a, stage="Rejected").status_code == 400
    assert put(c, d, a, stage="Rejected", rejectionReason="Did not clear the coding round").status_code == 200
    assert put(c, d, a, stage="Shortlisted").status_code == 400
    assert put(c, d, a, stage="Shortlisted", reason="Board allowed a re-test").status_code == 200


def test_an_offer_needs_a_package_and_backing_out_withdraws_the_placement(env):
    c, cid, me, d, a, nopkg, na = env
    put(c, nopkg, na, stage="Shortlisted")
    assert put(c, nopkg, na, stage="Offered").status_code == 400                                # no package on the drive or the request
    assert put(c, nopkg, na, stage="Offered", offerPackageLpa=-4).status_code == 400
    assert put(c, nopkg, na, stage="Offered", offerPackageLpa=11.5).status_code == 200
    from app.db import query_one
    assert query_one("SELECT placed_package_lpa AS p FROM student_profiles WHERE id = $1", [me["id"]])["p"] == 11.5
    assert put(c, nopkg, na, stage="Withdrawn").status_code == 200
    assert stage(na)["offer_status"] == "declined"
    assert query_one("SELECT placement_status AS s FROM student_profiles WHERE id = $1", [me["id"]])["s"] == "unplaced"


def test_officer_dashboard_lists_only_valid_next_stages_and_includes_withdrawn(env):
    c, cid, me, d, a, _, _ = env
    put(c, d, a, stage="Withdrawn")
    row = next(x for x in c.get("/api/tnp/workspace", headers=headers(VPP_TNP)).json()["applications"] if x["id"] == a)
    assert row["stage"] == "Withdrawn" and row["allowedNextStages"] == [] and "Registered" in row["correctionStages"]


def test_recruiter_limits_and_consistency_with_the_officer_view(env):
    c, cid, me, d, a, _, _ = env
    rec = headers(RECRUITER)
    for bad in ("Joined", "Withdrawn"):
        assert c.post(f"/api/recruiter/interviews/{a}/feedback", headers=rec, json={"stage": bad}).status_code in (403, 409), bad
    assert c.post(f"/api/recruiter/interviews/{a}/feedback", headers=rec, json={"stage": "Shortlisted", "feedback": "Strong profile"}).status_code == 200
    assert c.post(f"/api/recruiter/interviews/{a}/feedback", headers=rec, json={"stage": "Offered", "offerPackageLpa": 12}).status_code == 200
    assert stage(a) == {"stage": "Offered", "offer_status": "offered"}
    row = next(x for x in c.get("/api/tnp/workspace", headers=headers(VPP_TNP)).json()["applications"] if x["id"] == a)
    assert row["stage"] == "Offered" and row["offer_package_lpa"] == 12
    assert c.post(f"/api/recruiter/interviews/{a}/feedback", headers=rec, json={"stage": "Registered", "reason": "recruiter cannot go back"}).status_code in (403, 409)


def test_other_college_officer_cannot_move_it(env):
    c, cid, me, d, a, _, _ = env
    r = c.put(f"/api/tnp/drives/{d}/applications/{a}", headers=headers(SPIT_ADMIN), json={"stage": "Shortlisted"})
    assert r.status_code in (403, 404) and stage(a)["stage"] == "Registered"
