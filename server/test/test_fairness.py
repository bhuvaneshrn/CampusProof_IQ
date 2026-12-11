"""ED-21: denominator, reference group, suppression, significance, offer tier and the human review workflow."""
import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, VPP_TNP, VPP_ADMIN, SPIT_ADMIN, STUDENT  # noqa: F401
from app.services import fairness


def stu(i, gender, applied=True, selected=False, placed=False, pkg=0):
    return ({"id": i, "gender": gender, "category": "Gen", "branch": "CSE", "placement_status": "placed" if placed else "unplaced",
             "placed_package_lpa": pkg},
            ([{"student_id": i, "stage": "Shortlisted" if selected else "Registered"}] if applied else []))


def build(spec):
    students, apps = [], []
    for s, a in spec:
        students.append(s)
        apps += a
    return students, apps


def grp(rep, key, name):
    return next(g for g in rep[key] if g["group"] == name)


def test_denominator_is_applicants_not_everyone_enrolled():
    spec = [stu(i, "F", selected=i < 3) for i in range(10)] + [stu(100 + i, "F", applied=False) for i in range(40)]
    rep = fairness.compute(*build(spec), minimum=5)
    f = grp(rep, "byGender", "F")
    assert f["total"] == 10 and f["selectionRate"] == 30.0          # 3/10, not 3/50
    assert rep["poolSize"] == 10 and rep["notInPool"] == 40


def test_placed_student_is_counted_even_without_an_application():
    rep = fairness.compute(*build([stu(1, "F", applied=False, placed=True, pkg=5)] + [stu(i, "F") for i in range(2, 6)]), minimum=5)
    assert grp(rep, "byGender", "F")["total"] == 5 and grp(rep, "byGender", "F")["shortlisted"] == 1


def test_small_group_is_suppressed_with_no_ratio_and_never_the_reference():
    spec = [stu(i, "M", selected=i < 6) for i in range(10)] + [stu(50 + i, "F", selected=True) for i in range(3)]
    rep = fairness.compute(*build(spec), minimum=5)
    f = grp(rep, "byGender", "F")
    assert f["suppressed"] and f["impactRatio"] is None and not f["flagged"]
    assert grp(rep, "byGender", "M")["referenceGroup"] == "M"        # F is 100% selected but suppressed, so it cannot be the reference


def test_no_selections_anywhere_gives_no_ratio_instead_of_a_perfect_one():
    rep = fairness.compute(*build([stu(i, "M") for i in range(6)] + [stu(20 + i, "F") for i in range(6)]), minimum=5)
    for g in rep["byGender"]:
        assert g["impactRatio"] is None and not g["flagged"]
    assert not rep["disparityWarning"]


def test_flags_below_four_fifths_and_reports_significance():
    spec = [stu(i, "M", selected=i < 8) for i in range(10)] + [stu(50 + i, "F", selected=i < 2) for i in range(10)]
    rep = fairness.compute(*build(spec), minimum=5)
    f = grp(rep, "byGender", "F")
    assert f["impactRatio"] == 0.25 and f["flagged"] and f["significant"] and f["referenceGroup"] == "M"
    assert rep["disparityWarning"] and any(x["group"] == "F" and x["dimension"] == "gender" for x in rep["flagged"])
    assert grp(rep, "byGender", "M")["impactRatio"] == 1.0


def test_small_gap_below_threshold_is_flagged_but_labelled_possibly_chance():
    spec = [stu(i, "M", selected=i < 3) for i in range(5)] + [stu(50 + i, "F", selected=i < 1) for i in range(5)]
    f = grp(fairness.compute(*build(spec), minimum=5), "byGender", "F")
    assert f["flagged"] and not f["significant"] and "chance" in f["note"]


def test_fisher_exact_matches_known_value_and_unrecorded_is_never_the_reference():
    assert abs(fairness.fisher_p(8, 2, 2, 8) - 0.0230) < 0.001
    spec = [stu(i, "", selected=True) for i in range(8)] + [stu(50 + i, "F", selected=i < 3) for i in range(8)]
    rep = fairness.compute(*build(spec), minimum=5)
    assert grp(rep, "byGender", "F")["referenceGroup"] == "F"
    assert grp(rep, "byGender", "Not recorded")["impactRatio"] is None


def test_offer_tier_uses_median_package_among_placed_only():
    spec = [stu(i, "M", placed=True, selected=True, pkg=20) for i in range(6)] + [stu(50 + i, "F", placed=True, selected=True, pkg=4) for i in range(6)]
    rep = fairness.compute(*build(spec), minimum=5)
    t = rep["byOfferTier"]
    assert t["placedStudents"] == 12 and t["medianPackageLpa"] == 12.0
    f = next(g for g in t["byGender"] if g["group"] == "F")
    assert f["selectionRate"] == 0.0 and f["flagged"]
    assert any(x["outcome"] == "offer_tier" and x["group"] == "F" for x in rep["flagged"])


# ---------------- review workflow ----------------

@pytest.fixture
def env(app_env):
    from app.main import app
    from app.db import query, query_all, query_one
    cid = query_one("SELECT college_id AS c FROM users WHERE email = $1", [VPP_ADMIN])["c"]
    ids = [r["id"] for r in query_all("SELECT sp.id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted' ORDER BY sp.id", [cid])]
    query("UPDATE student_profiles SET gender = 'Zed' WHERE college_id = $1", [cid])
    drive = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status) VALUES ($1,'FairCo','SDE','2099-04-01','approved') RETURNING id", [cid])["id"]
    half = len(ids) // 2
    query("DELETE FROM drive_applications WHERE college_id = $1", [cid])
    for n, sid in enumerate(ids):
        query("UPDATE student_profiles SET gender = $1, placement_status = 'unplaced' WHERE id = $2", ["Yan" if n < half else "Xed", sid])
        # first half: nearly all selected; second half: almost none
        sel = (n < half and n < half - 0) or (n >= half and n == half)
        query("INSERT INTO drive_applications (drive_id, student_id, college_id, stage) VALUES ($1,$2,$3,$4)", [drive, sid, cid, "Shortlisted" if sel else "Registered"])
    return TestClient(app), cid


def test_scan_opens_one_review_per_flagged_group_and_is_idempotent(env):
    c, cid = env
    h = headers(VPP_TNP)
    rep = c.get("/api/tnp/fairness", headers=h).json()["report"]
    assert any(f["group"] == "Xed" for f in rep["flagged"]), rep["flagged"]
    first = c.post("/api/tnp/fairness/scan", headers=h).json()
    assert first["opened"] >= 1
    assert c.post("/api/tnp/fairness/scan", headers=h).json()["opened"] == 0
    data = c.get("/api/tnp/fairness", headers=h).json()
    assert data["openReviews"] == first["opened"] and all(f["reviewOpen"] for f in data["report"]["flagged"])


def test_review_needs_valid_decision_and_a_written_reason_and_is_audited(env):
    from app.db import query_all
    c, cid = env
    h = headers(VPP_TNP)
    c.post("/api/tnp/fairness/scan", headers=h)
    rid = c.get("/api/tnp/fairness", headers=h).json()["reviews"][0]["id"]
    url = f"/api/tnp/fairness/reviews/{rid}/decide"
    assert c.post(url, headers=h, json={"decision": "ignore", "note": "x" * 30}).status_code == 400
    assert c.post(url, headers=h, json={"decision": "no_action", "note": "too short"}).status_code == 400
    ok = c.post(url, headers=h, json={"decision": "action_planned", "note": "Targeted outreach and a mock drive for this group."})
    assert ok.status_code == 200
    assert c.post(url, headers=h, json={"decision": "no_action", "note": "y" * 30}).status_code == 409
    actions = {r["action"] for r in query_all("SELECT action FROM audit_logs WHERE college_id = $1", [cid])}
    assert {"FAIRNESS_REVIEW_OPENED", "FAIRNESS_REVIEW_DECIDED"} <= actions
    # a later scan opens a fresh review because the gap is still there
    assert c.post("/api/tnp/fairness/scan", headers=h).json()["opened"] >= 1


def test_roles_and_tenants_are_enforced(env):
    c, cid = env
    h = headers(VPP_TNP)
    c.post("/api/tnp/fairness/scan", headers=h)
    rid = c.get("/api/tnp/fairness", headers=h).json()["reviews"][0]["id"]
    assert c.get("/api/tnp/fairness", headers=headers(STUDENT)).status_code == 403
    assert c.post("/api/tnp/fairness/scan", headers=headers(STUDENT)).status_code == 403
    assert c.post(f"/api/tnp/fairness/reviews/{rid}/decide", headers=headers(SPIT_ADMIN), json={"decision": "no_action", "note": "z" * 30}).status_code == 404
    assert c.get("/api/tnp/fairness", headers=headers(SPIT_ADMIN)).json()["reviews"] == []
    assert c.get("/api/tnp/workspace", headers=h).json()["fairness"]["byGender"]
