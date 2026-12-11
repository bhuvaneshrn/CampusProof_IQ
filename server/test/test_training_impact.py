"""ED-08: recommendations come from measured gaps, and gains are dated, compared with a control group, and honest about small samples."""
import json
from datetime import date, timedelta

import pytest

from test_admin_ops import app_env, headers, VPP_TNP, VPP_ADMIN, SPIT_ADMIN, STUDENT  # noqa: F401
from app.services import training_impact as ti  # noqa: E402


def _students(cid):
    from app.db import query_all
    return [r["id"] for r in query_all("SELECT sp.id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status = 'active' ORDER BY sp.id", [cid])]


def _prog(cid, area="Rustlang"):
    from app.db import query_one
    mid = query_one("SELECT id FROM mentors WHERE college_id = $1 LIMIT 1", [cid])["id"]
    return query_one("INSERT INTO mentor_training_programmes (college_id, mentor_id, title, skill_area, status) VALUES ($1,$2,'Rust bootcamp',$3,'active') RETURNING id", [cid, mid, area])["id"]


def _enrol(pid, cid, sids, day):
    from app.db import query
    for s in sids:
        query("INSERT INTO mentor_programme_enrollments (college_id, programme_id, student_id, status, progress, created_at, updated_at) VALUES ($1,$2,$3,'enrolled',0,$4,$4)", [cid, pid, s, day + "T09:00:00"])


def _verified(sid, name, day, expires="2099-01-01"):
    from app.db import query
    query("DELETE FROM skills WHERE student_id = $1 AND name = $2", [sid, name])
    query("INSERT INTO skills (student_id, college_id, name, state, source, confidence, verified_by, verified_at, expires_at) VALUES ($1,1,$2,'Verified','x',90,'O',$3,$4)", [sid, name, day, expires])


@pytest.fixture()
def cohort(app_env):
    from app.db import query_one
    cid = query_one("SELECT college_id AS c FROM users WHERE email = $1", [VPP_TNP])["c"]
    from app.db import query_one
    for i in range(8):                                                           # the seed has ten; two comparable groups need more
        u = query_one("INSERT INTO users (name, email, password_hash, role, college_id, status) VALUES ($1,$2,'x','student',$3,'active') RETURNING id", [f"Extra {i}", f"extra{i}@imp.test", cid])
        query_one("INSERT INTO student_profiles (user_id, college_id) VALUES ($1,$2) RETURNING id", [u["id"], cid])
    ids = _students(cid)
    assert len(ids) >= 16
    return app_env, cid, ids


def test_gains_use_the_enrolment_date_and_a_comparison_group(cohort):
    c, cid, ids = cohort
    pid = _prog(cid)
    enrolled, others = ids[:8], ids[8:]
    _enrol(pid, cid, enrolled, "2026-02-01")
    _verified(enrolled[0], "Rustlang", "2026-03-10")        # gained after enrolling
    _verified(enrolled[1], "Rustlang", "2026-03-15")        # gained after enrolling
    _verified(enrolled[2], "Rustlang", "2026-01-05")        # already held it: cannot be a gain, and must not inflate the rate
    _verified(enrolled[3], "Rustlang", "2026-02-01")        # same day as enrolment counts as before
    _verified(others[0], "Rustlang", "2026-03-20")          # an un-enrolled student also improved
    out = c.get(f"/api/tnp/training/impact/{pid}", headers=headers(VPP_TNP)).json()
    g = out["skillGain"]
    assert g["enrolled"]["alreadyHeldAtEnrolment"] == 2 and g["enrolled"]["n"] == 6 and g["enrolled"]["gained"] == 2 and g["enrolled"]["pct"] == 33.3
    n_others = len(others)
    assert g["notEnrolled"]["n"] == n_others and g["notEnrolled"]["gained"] == 1
    assert g["differencePts"] == round(33.3 - 100 * 1 / n_others, 1) if n_others >= 5 else g["differencePts"] is None
    assert "not proof" in out["caveat"]


def test_small_groups_are_reported_as_insufficient_not_as_percentages(cohort):
    c, cid, ids = cohort
    pid = _prog(cid, "Zigzag")
    _enrol(pid, cid, ids[:3], "2026-02-01")
    _verified(ids[0], "Zigzag", "2026-04-01")
    g = c.get(f"/api/tnp/training/impact/{pid}", headers=headers(VPP_TNP)).json()["skillGain"]
    assert g["enrolled"]["pct"] is None and "insufficient" in g["enrolled"]["note"] and g["enrolled"]["gained"] == 1
    assert g["differencePts"] is None and "Not enough" in g["reading"]


def test_expired_or_dropped_do_not_count_as_gains(cohort):
    c, cid, ids = cohort
    from app.db import query
    pid = _prog(cid, "Elmish")
    _enrol(pid, cid, ids[:6], "2026-02-01")
    _verified(ids[0], "Elmish", "2026-03-01", expires="2026-04-01")           # lapsed since: not a live verification
    query("UPDATE mentor_programme_enrollments SET status = 'dropped' WHERE programme_id = $1 AND student_id = $2", [pid, ids[1]])
    out = c.get(f"/api/tnp/training/impact/{pid}", headers=headers(VPP_TNP)).json()
    assert out["enrolled"] == 5 and out["skillGain"]["enrolled"]["gained"] == 0


def test_shortlisting_before_and_after_uses_application_dates(cohort):
    c, cid, ids = cohort
    from app.db import query, query_one
    pid = _prog(cid, "Pharo")
    _enrol(pid, cid, ids[:6], "2026-02-01")
    drive = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status) VALUES ($1,'ImpCo','SDE','2026-06-01','approved') RETURNING id", [cid])["id"]
    for s in ids[:6]:
        query("DELETE FROM drive_applications WHERE student_id = $1", [s])      # drop seed applications so only the dated ones are counted
        for when, stage in (("2026-01-10", "Registered"), ("2026-03-10", "Shortlisted")):
            query("INSERT INTO drive_applications (drive_id, student_id, college_id, stage, created_at) VALUES ($1,$2,$3,$4,$5)", [drive, s, cid, stage, when + " 10:00:00"])
    sl = c.get(f"/api/tnp/training/impact/{pid}", headers=headers(VPP_TNP)).json()["shortlisting"]["enrolled"]
    assert sl["before"]["pct"] == 0.0 and sl["after"]["pct"] == 100.0 and sl["changePts"] == 100.0 and sl["before"]["n"] == 6


def test_recommendations_need_measured_demand_and_name_the_students(cohort):
    c, cid, ids = cohort
    from app.db import query
    off = headers(VPP_TNP)
    first = c.get("/api/tnp/training/recommendations", headers=off).json()
    assert isinstance(first["items"], list)
    today = date.today().isoformat()
    for i in range(6):                                                          # six recent postings that all name Kubernetes
        query("INSERT INTO job_postings (college_id, title, company, source, content_hash, body, must_skills_json, preferred_skills_json, posted_at, ingested_at) VALUES ($1,$2,'Co','manual',$3,'b',$4,'[]',$5,$5)",
              [cid, f"Role {i}", f"hash-{i}", json.dumps(["Kubernetes"]), today])
    rec = c.get("/api/tnp/training/recommendations", headers=off).json()
    k = next(x for x in rec["items"] if x["skill"] == "Kubernetes")
    assert k["demandPct"] > 0 and k["studentsLacking"] >= 1 and k["candidateStudentIds"] and "action" in k
    assert rec["postingsConsidered"] >= 6
    prog = _prog(cid, "Kubernetes")
    again = next(x for x in c.get("/api/tnp/training/recommendations", headers=off).json()["items"] if x["skill"] == "Kubernetes")
    assert again["existingProgrammes"][0]["id"] == prog and "Enrol" in again["action"]


def test_access_is_officer_only_and_tenant_scoped(cohort):
    c, cid, ids = cohort
    pid = _prog(cid)
    assert c.get(f"/api/tnp/training/impact/{pid}", headers=headers(STUDENT)).status_code == 403
    assert c.get(f"/api/tnp/training/impact/{pid}", headers=headers(SPIT_ADMIN)).status_code == 404       # another college's programme
    assert c.get("/api/tnp/training/recommendations", headers=headers(STUDENT)).status_code == 403
