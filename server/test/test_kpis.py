"""ED-26: one definition of each KPI, measured time-to-shortlist and recruiter engagement, real Excel, consistent placement records."""
import io
import json
import zipfile
from datetime import date

import pytest

from app.services import kpis as K
from test_admin_ops import app_env, headers, VPP_TNP, VPP_ADMIN, STUDENT, RECRUITER, SPIT_ADMIN, MAIN  # noqa: F401


def S(i, branch="CSE", status="unplaced", pkg=0):
    return {"id": i, "branch": branch, "placement_status": status, "placed_package_lpa": pkg, "readiness_score": 60}


def A(i, sid, stage, created="2026-01-01T00:00:00", offer=0):
    return {"id": i, "student_id": sid, "stage": stage, "created_at": created, "offer_package_lpa": offer}


def E(app, to, at, role="tnp_officer"):
    return {"application_id": app, "to_stage": to, "at": at, "actor_role": role}


def val(named, key):
    return next(n for n in named if n["key"] == key)


# ---------- pure ----------

def test_ratios_have_numerators_and_denominators_and_none_is_never_zero():
    students = [S(1, status="placed", pkg=10), S(2), S(3), S(4)]
    skills = [{"state": "Verified", "expires_at": "2099-01-01"}, {"state": "Verified", "expires_at": "2000-01-01"}, {"state": "Claimed"}]
    apps = [A(1, 1, "Offered"), A(2, 2, "Shortlisted"), A(3, 3, "Registered")]
    n = K.named(students, skills, apps, {"total": 4, "done": 1}, [], today=date(2026, 6, 1))
    assert (val(n, "placementRate")["value"], val(n, "placementRate")["numerator"], val(n, "placementRate")["denominator"]) == (25.0, 1, 4)
    assert val(n, "verifiedSkillCoverage")["value"] == 33.3                      # the expired verification does not count
    assert val(n, "skillGapClosureRate")["value"] == 25.0
    assert val(n, "shortlistToOfferRatio")["value"] == 50.0 and val(n, "shortlistToOfferRatio")["denominator"] == 2
    for key in ("timeToShortlistDays", "recruiterEngagementScore"):
        assert val(n, key)["value"] is None and val(n, key)["insufficientData"] and val(n, key)["reason"]
    empty = K.named([], [], [], {}, [])
    assert all(x["value"] is None for x in empty) and all(x["reason"] for x in empty)


def test_time_to_shortlist_is_the_median_over_recorded_shortlists():
    apps = [A(1, 1, "Shortlisted", "2026-01-01T00:00:00+00:00"), A(2, 2, "Shortlisted", "2026-01-01T00:00:00+00:00"), A(3, 3, "Shortlisted", "2026-01-01T00:00:00+00:00")]
    ev = [E(1, "Shortlisted", "2026-01-03T00:00:00+00:00"), E(2, "Shortlisted", "2026-01-05T00:00:00+00:00"), E(3, "Shortlisted", "2026-01-11T00:00:00+00:00"),
          E(3, "Shortlisted", "2026-02-20T00:00:00+00:00")]                   # a second shortlist event for the same application is ignored
    t = val(K.named([S(1), S(2), S(3)], [], apps, {}, ev), "timeToShortlistDays")
    assert t["value"] == 4.0 and t["numerator"] == 3


def test_recruiter_engagement_counts_only_recruiter_decisions_inside_the_window(monkeypatch):
    monkeypatch.setenv("RECRUITER_RESPONSE_DAYS", "7")
    apps = [A(i, i, "Interviewing") for i in (1, 2, 3, 4)]
    ev = [E(1, "Shortlisted", "2026-03-01T00:00:00+00:00"), E(1, "Interviewing", "2026-03-04T00:00:00+00:00", "recruiter"),   # answered in 3 days
          E(2, "Shortlisted", "2026-03-01T00:00:00+00:00"), E(2, "Interviewing", "2026-03-20T00:00:00+00:00", "recruiter"),   # too late
          E(3, "Shortlisted", "2026-03-01T00:00:00+00:00"), E(3, "Interviewing", "2026-03-02T00:00:00+00:00", "tnp_officer"),  # officer, not recruiter
          E(4, "Shortlisted", "2026-03-01T00:00:00+00:00")]                                                                     # never answered
    g = val(K.named([S(i) for i in (1, 2, 3, 4)], [], apps, {}, ev), "recruiterEngagementScore")
    assert (g["value"], g["numerator"], g["denominator"]) == (25.0, 1, 4)


def test_branch_packages_use_one_rule_and_median_is_not_the_mean():
    students = [S(1, status="placed", pkg=4), S(2, status="placed", pkg=6), S(3, status="placed", pkg=0), S(4, "IT")]
    apps = [A(1, 3, "Joined", offer=30)]
    cse = next(b for b in K.by_branch(students, apps) if b["branch"] == "CSE")
    assert cse["packagesRecorded"] == 3 and cse["medianPackageLpa"] == 6.0 and cse["avgPackageLpa"] == 13.33 and (cse["minPackageLpa"], cse["maxPackageLpa"]) == (4, 30)
    it = next(b for b in K.by_branch(students, apps) if b["branch"] == "IT")
    assert it["avgPackageLpa"] is None and it["placementRate"] == 0.0


def test_reconciliation_names_each_disagreement():
    students = [S(1, status="placed", pkg=8), S(2), S(3, status="placed", pkg=0), S(4, status="placed", pkg=5)]
    apps = [A(1, 1, "Offered", offer=8), A(2, 2, "Joined", offer=6), A(3, 4, "Offered", offer=9)]
    r = {i["key"]: i for i in K.reconcile(students, apps)["issues"]}
    assert r["placedWithoutOffer"]["studentIds"] == [3] and r["offerWithoutPlaced"]["studentIds"] == [2]
    assert r["placedWithoutPackage"]["studentIds"] == [3] and r["packageMismatch"]["studentIds"] == [4]
    assert K.reconcile([S(1, status="placed", pkg=8)], [A(1, 1, "Offered", offer=8)])["clean"]


def test_before_after_orders_by_time_and_needs_two_attempts():
    def att(i, sid, when, score):
        return {"id": i, "student_id": sid, "created_at": when, "aptitude_score": score, "aptitude_total": 100}
    got = K.before_after([att(1, 1, "2026-02-01", 40), att(2, 1, "2026-03-01", 70), att(3, 2, "2026-03-01", 90), att(4, 2, "2026-01-01", 50), att(5, 3, "2026-01-01", 80)])
    # student 1: 40 -> 70 (+30); student 2 is ordered by when the attempts happened, not by id: 50 (Jan) -> 90 (Mar) (+40); student 3 has one attempt
    assert got["students"] == 2 and got["avgChangePct"] == 35.0 and got["improvedShare"] == 100.0
    assert K.before_after([att(1, 1, "2026-02-01", 40)])["avgChangePct"] is None


# ---------- through the application ----------

def apps_of(college):
    from app.db import query_all
    return query_all("SELECT * FROM drive_applications WHERE college_id = $1 ORDER BY id", [college])


@pytest.fixture
def env(app_env):
    from app.db import query, query_one
    cid = query_one("SELECT college_id AS c FROM users WHERE email = $1", [VPP_TNP])["c"]
    me = query_one("SELECT sp.id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])["id"]
    rec = query_one("SELECT id FROM users WHERE email = $1", [RECRUITER])["id"]
    query("DELETE FROM drive_applications WHERE student_id = $1", [me])
    query("UPDATE student_profiles SET placement_status = 'unplaced', placed_company = NULL, placed_package_lpa = 0 WHERE id = $1", [me])
    drive = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status, package_lpa, recruiter_id) VALUES ($1,'KpiCo','SDE','2099-05-01','approved',9.5,$2) RETURNING id", [cid, rec])["id"]
    app = query_one("INSERT INTO drive_applications (drive_id, student_id, college_id, stage) VALUES ($1,$2,$3,'Registered') RETURNING id", [drive, me, cid])["id"]
    return app_env, cid, me, drive, app


def test_both_stage_routes_record_history_and_keep_the_placement_record_consistent(env):
    from app.db import query_all, query_one
    c, cid, me, drive, app = env
    off, rec = headers(VPP_TNP), headers(RECRUITER)
    ok = c.post(f"/api/recruiter/interviews/{app}/feedback", headers=rec, json={"stage": "Shortlisted"})
    assert ok.status_code == 200, ok.text
    ok = c.post(f"/api/recruiter/interviews/{app}/feedback", headers=rec, json={"stage": "Offered", "offerPackageLpa": 12})        # the route that used to leave the student unplaced
    assert ok.status_code == 200
    sp = query_one("SELECT placement_status, placed_company, placed_package_lpa FROM student_profiles WHERE id = $1", [me])
    assert sp == {"placement_status": "placed", "placed_company": "KpiCo", "placed_package_lpa": 12.0}
    ev = query_all("SELECT from_stage, to_stage, actor_role FROM application_stage_events WHERE application_id = $1 ORDER BY id", [app])
    assert [(e["from_stage"], e["to_stage"], e["actor_role"]) for e in ev] == [("Registered", "Shortlisted", "recruiter"), ("Shortlisted", "Offered", "recruiter")]
    c.put(f"/api/tnp/drives/{drive}/applications/{app}", headers=off, json={"stage": "Offered", "offerPackageLpa": 12})            # same stage again: no new event
    assert len(query_all("SELECT id FROM application_stage_events WHERE application_id = $1", [app])) == 2
    assert c.put(f"/api/tnp/drives/{drive}/applications/{app}", headers=off, json={"stage": "Withdrawn"}).status_code == 200
    sp = query_one("SELECT placement_status, placed_package_lpa FROM student_profiles WHERE id = $1", [me])
    assert sp["placement_status"] == "unplaced" and sp["placed_package_lpa"] == 0                                                 # backing out of the offer undoes the placement it created
    assert c.get("/api/tnp/reports/reconcile", headers=off).json()["issues"][0]["count"] >= 0


def test_dashboard_and_report_show_the_same_numbers_and_measured_kpis(env):
    c, cid, me, drive, app = env
    off = headers(VPP_TNP)
    c.post(f"/api/recruiter/interviews/{app}/feedback", headers=headers(RECRUITER), json={"stage": "Shortlisted"})
    c.post(f"/api/recruiter/interviews/{app}/feedback", headers=headers(RECRUITER), json={"stage": "Interviewing"})
    dash = c.get("/api/tnp/workspace", headers=off).json()
    rep = c.get("/api/tnp/reports/kpis", headers=off).json()
    d = {n["key"]: n["value"] for n in dash["namedKpis"]}
    r = {n["key"]: n["value"] for n in rep["named"]}
    assert d == r and set(d) == {"placementRate", "verifiedSkillCoverage", "skillGapClosureRate", "shortlistToOfferRatio", "timeToShortlistDays", "recruiterEngagementScore"}
    assert r["timeToShortlistDays"] is not None and r["recruiterEngagementScore"] is not None
    assert dash["kpis"]["timeToShortlistDays"] == r["timeToShortlistDays"] and dash["kpis"]["placementRate"] == r["placementRate"]
    assert set(rep["branches"][0]) >= {"avgPackageLpa", "medianPackageLpa", "minPackageLpa", "maxPackageLpa", "packagesRecorded"}


def test_excel_is_a_real_workbook_and_csv_is_csv(env):
    c, cid, me, drive, app = env
    off = headers(VPP_TNP)
    for url in (f"/api/tnp/reports/drive/{drive}/export?format=xlsx", "/api/tnp/reports/consolidated?scope=annual&format=excel", "/api/tnp/reports/kpis?format=xlsx"):
        r = c.get(url, headers=off)
        assert r.status_code == 200 and "spreadsheetml" in r.headers["content-type"], url
        z = zipfile.ZipFile(io.BytesIO(r.content))
        assert "xl/workbook.xml" in z.namelist() and any(n.startswith("xl/worksheets/") for n in z.namelist())
    r = c.get(f"/api/tnp/reports/drive/{drive}/export?format=csv", headers=off)
    assert r.headers["content-type"].startswith("text/csv") and r.content.startswith(b"\xef\xbb\xbf")
    k = zipfile.ZipFile(io.BytesIO(c.get("/api/tnp/reports/kpis?format=xlsx", headers=off).content))
    sheets = k.read("xl/workbook.xml").decode()
    for name in ("Key performance indicators", "Branch outcomes", "Before and after", "Reconciliation"):
        assert name[:20] in sheets, name
    assert c.get("/api/tnp/reports/kpis?format=pdf", headers=off).content[:4] == b"%PDF"
    assert c.get("/api/tnp/reports/kpis?format=docx", headers=off).status_code == 400


def test_filters_narrow_the_cohort_and_the_report_is_for_staff_of_that_college_only(env):
    c, cid, me, drive, app = env
    off = headers(VPP_TNP)
    all_ = c.get("/api/tnp/reports/kpis", headers=off).json()
    cse = c.get("/api/tnp/reports/kpis?department=CSE", headers=off).json()
    nobody = c.get("/api/tnp/reports/kpis?department=NOPE", headers=off).json()
    assert 0 < cse["students"] <= all_["students"] and nobody["students"] == 0
    assert all(n["value"] is None for n in nobody["named"])                       # an empty cohort reports 'no data', not zeros
    for email in (STUDENT, RECRUITER):
        assert c.get("/api/tnp/reports/kpis", headers=headers(email)).status_code == 403
    assert c.get(f"/api/tnp/reports/kpis?collegeId={cid}", headers=headers(SPIT_ADMIN)).status_code == 403


def test_reconcile_finds_a_planted_mismatch_and_mock_qualification_agreement(env):
    from app.db import query
    c, cid, me, drive, app = env
    query("UPDATE student_profiles SET placement_status = 'placed', placed_company = 'Ghost', placed_package_lpa = 0 WHERE id = $1", [me])
    r = c.get("/api/tnp/reports/reconcile", headers=headers(VPP_TNP)).json()
    got = {i["key"]: i for i in r["issues"]}
    assert me in got["placedWithoutOffer"]["studentIds"] and me in got["placedWithoutPackage"]["studentIds"] and not r["clean"]
    assert set(r["mockQualification"]) == {"qualifiedByAttempt", "qualifiedByRegistration", "onlyOnRegistration", "onlyOnAttempt", "agree"}
