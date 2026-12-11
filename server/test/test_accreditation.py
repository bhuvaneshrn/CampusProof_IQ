"""ED-27: NAAC 5.2.1/5.2.2 and NIRF graduation-outcome figures built from source records, with honest gaps and an evidence trail."""
import io
import zipfile

import pytest

from test_admin_ops import app_env, headers, VPP_TNP, VPP_ADMIN, STUDENT, RECRUITER, SPIT_ADMIN, MAIN  # noqa: F401


@pytest.fixture()
def env(app_env):
    from app.db import query, query_one
    cid = query_one("SELECT college_id AS c FROM users WHERE email = $1", [VPP_TNP])["c"]
    ids = [r["id"] for r in __import__("app.db", fromlist=["query_all"]).query_all("SELECT id FROM student_profiles WHERE college_id = $1 ORDER BY id", [cid])]
    # a known cohort: 4 students in batch 2024 (2 placed with packages 10 and 20, 1 placed without package/offer), the rest left alone
    for i in ids:
        query("UPDATE student_profiles SET batch_year = '2099', placement_status = 'unplaced', placed_package_lpa = 0, placed_company = NULL WHERE id = $1", [i])
    assert len(ids) >= 4, "fixture needs at least four students"
    a, b, c3, d = ids[:4]
    for i in (a, b, c3, d):
        query("UPDATE student_profiles SET batch_year = '2024' WHERE id = $1", [i])
    query("UPDATE student_profiles SET placement_status = 'placed', placed_package_lpa = 10, placed_company = 'A' WHERE id = $1", [a])
    query("UPDATE student_profiles SET placement_status = 'placed', placed_package_lpa = 20, placed_company = 'B' WHERE id = $1", [b])
    query("UPDATE student_profiles SET placement_status = 'placed', placed_company = 'C' WHERE id = $1", [c3])
    return app_env, cid, (a, b, c3, d)


def y2024(c):
    r = c.get("/api/tnp/accreditation?years=5", headers=headers(VPP_TNP)).json()
    return r, next(y for y in r["years"] if y["year"] == 2024)


def test_placement_and_salary_figures_match_the_source_records(env):
    c, cid, _ = env
    r, y = y2024(c)
    assert (y["outgoing"], y["placed"], y["placementPct"]) == (4, 3, 75.0)
    assert y["medianSalaryRupees"] == 1500000 and y["maxSalaryRupees"] == 2000000          # median of 10 and 20 LPA, in rupees per annum
    assert y["packagesRecorded"] == 2 and y["placedWithoutPackage"] == 1                  # the third placed student is counted but left out of the median
    assert y["placedWithoutOffer"] == 3                                                   # no Offered/Joined application backs any of them
    assert sum(b["outgoing"] for b in y["branches"]) == y["outgoing"] and sum(b["placed"] for b in y["branches"]) == y["placed"]


def test_gaps_are_reported_not_hidden(env):
    c, cid, _ = env
    r, _y = y2024(c)
    keys = {i["key"] for i in r["dataIssues"]}
    assert {"placedWithoutOffer", "placedWithoutPackage", "noHigherStudiesRecorded"} <= keys and r["ready"] is False
    assert all(i["action"] for i in r["dataIssues"])


def test_higher_studies_count_only_when_verified_with_proof(env):
    c, cid, (a, b, c3, d) = env
    off = headers(VPP_TNP)
    r = c.post("/api/tnp/higher-studies", headers=off, json={"studentId": d, "programme": "M.Tech CSE", "institution": "IIT Madras", "admissionYear": "2024"})
    assert r.status_code == 200, r.text
    hid = r.json()["id"]
    assert y2024(c)[1]["higherStudies"] == 0                                              # pending does not count
    assert c.post(f"/api/tnp/higher-studies/{hid}/review", headers=off, json={"decision": "verified", "note": "Checked the admission letter."}).status_code == 400   # no proof
    assert c.post(f"/api/tnp/higher-studies/{hid}/proof", headers=off, json={"proofUrl": "not a link"}).status_code == 400
    assert c.post(f"/api/tnp/higher-studies/{hid}/proof", headers=off, json={"proofUrl": "https://example.org/letter.pdf"}).status_code == 200
    assert c.post(f"/api/tnp/higher-studies/{hid}/review", headers=off, json={"decision": "verified", "note": "short"}).status_code == 400
    assert c.post(f"/api/tnp/higher-studies/{hid}/review", headers=off, json={"decision": "verified", "note": "Checked the admission letter."}).status_code == 200
    r, y = y2024(c)
    assert (y["higherStudies"], y["progressionPct"], y["placedOrProgressed"]) == (1, 25.0, 4)
    assert r["higherStudiesList"][0]["institution"] == "IIT Madras"
    assert "noHigherStudiesRecorded" not in {i["key"] for i in r["dataIssues"]}


def test_higher_studies_is_tenant_and_role_scoped_and_audited(env):
    from app.db import query_all, query_one
    c, cid, (a, *_r) = env
    off = headers(VPP_TNP)
    assert c.post("/api/tnp/higher-studies", headers=headers(STUDENT), json={"studentId": a, "programme": "MBA", "institution": "X Univ"}).status_code == 403
    assert c.post("/api/tnp/higher-studies", headers=headers(SPIT_ADMIN), json={"studentId": a, "programme": "MBA", "institution": "X Univ"}).status_code in (403, 404)
    assert c.post("/api/tnp/higher-studies", headers=off, json={"studentId": a, "programme": "MBA", "institution": "X Univ", "proofUrl": "ftp://x"}).status_code == 400
    assert c.post("/api/tnp/higher-studies", headers=off, json={"studentId": a, "programme": "M", "institution": "X Univ"}).status_code == 400
    assert c.post("/api/tnp/higher-studies", headers=off, json={"studentId": a, "programme": "MBA", "institution": "X Univ"}).status_code == 200
    assert c.get("/api/tnp/higher-studies", headers=headers(SPIT_ADMIN)).json()["items"] == [] or all(i["studentId"] != a for i in c.get("/api/tnp/higher-studies", headers=headers(SPIT_ADMIN)).json()["items"])
    assert any(r["action"] == "HIGHER_STUDIES_RECORDED" for r in query_all("SELECT action FROM audit_logs"))


def test_exports_are_real_and_audited(env):
    from app.db import query_all
    c, cid, _ = env
    off = headers(VPP_TNP)
    x = c.get("/api/tnp/accreditation?format=xlsx", headers=off)
    assert x.status_code == 200
    names = zipfile.ZipFile(io.BytesIO(x.content)).namelist()
    assert any(n.startswith("xl/worksheets/") for n in names)
    assert c.get("/api/tnp/accreditation?format=pdf", headers=off).content[:4] == b"%PDF"
    assert "NAAC 5.2.1 Placement" in c.get("/api/tnp/accreditation?format=csv", headers=off).text
    assert c.get("/api/reports/naac-pdf", headers=off).content[:4] == b"%PDF"
    assert c.get("/api/tnp/accreditation?format=docx", headers=off).status_code == 400
    assert any(r["action"] == "ACCREDITATION_REPORT_EXPORTED" for r in query_all("SELECT action FROM audit_logs"))


def test_students_without_a_batch_year_are_flagged_not_dropped_silently(env):
    from app.db import query
    c, cid, (a, *_r) = env
    query("UPDATE student_profiles SET batch_year = '' WHERE id = $1", [a])
    r, y = y2024(c)
    assert y["outgoing"] == 3 and next(i for i in r["dataIssues"] if i["key"] == "noBatchYear")["count"] >= 1
