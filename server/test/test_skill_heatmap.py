"""Cohort skill heatmap: category classification, evidence-only proficiency, demand kept separate, role scoping, drill-down, export."""
import io
import json
import zipfile
from datetime import datetime, timedelta, timezone

from test_dept_portal import CSE, IT, TNP, CSE_STUDENTS, IT_STUDENTS, OTHER_COLLEGE  # noqa: F401
from test_mentor_portal import client, h, ok, sid_of  # noqa: F401
from app.services import skill_analytics as sa


def test_classification_matches_whole_names_only():
    assert sa.classify("Python") == "languages" and sa.classify("C++") == "languages" and sa.classify("C") == "languages"
    assert sa.classify("React") == "web" and sa.classify("PostgreSQL") == "database" and sa.classify("AWS") == "cloud"
    assert sa.classify("Machine Learning") == "ai_ml" and sa.classify("Data Structures") == "dsa" and sa.classify("Git") == "software_eng"
    assert sa.classify("Basket weaving") is None and sa.classify("") is None
    assert sa.classify("Reactive streams") != "web"                       # 'react' must not match inside another word
    assert "communication" in sa.categories_in_text("Strong written communication and teamwork")
    assert sa.categories_in_text("We like to go to market with a plan") == set()      # ambiguous short words do not count as demand


def _verify(email, name, level="Advanced"):
    from app.db import query
    sid = sid_of(email)
    query("DELETE FROM skills WHERE student_id = $1 AND name = $2", [sid, name])
    query("INSERT INTO skills (student_id, college_id, name, state, proficiency_level, confidence) VALUES ($1,1,$2,'Verified',$3,80)", [sid, name, level])


def _posting(i, skills, body="", days_ago=5):
    from app.db import query
    day = (datetime.now(timezone.utc) - timedelta(days=days_ago)).date().isoformat()
    query("""INSERT INTO job_postings (college_id, title, source, content_hash, body, must_skills_json, preferred_skills_json, posted_at, ingested_at)
             VALUES (1,$1,'pasted',$2,$3,$4,'[]',$5,$6)""", [f"Role {i}", f"hash-{i}-{days_ago}-{skills}", body, json.dumps(skills), day, day + "T00:00:00"])


def test_proficiency_comes_from_evidence_and_demand_is_separate(client):
    base = ok(client.get("/api/tnp/skill-heatmap", headers=h(TNP)))
    assert [c["key"] for c in base["categories"]] == sa.KEYS
    nodata = next(c for c in base["categories"] if c["key"] == "cloud")
    assert nodata["demand"]["demandPct"] is None or isinstance(nodata["demand"]["demandPct"], float)
    from app.db import query
    query("DELETE FROM skills WHERE LOWER(name) IN ('docker','kubernetes','aws','azure','gcp')")
    _verify(CSE_STUDENTS[0], "Docker", "Advanced")           # 80
    _verify(CSE_STUDENTS[1], "Kubernetes", "Beginner")       # 40
    for i in range(6):
        _posting(i, ["Docker", "AWS"] if i < 4 else ["Python"], "Great communication needed" if i == 0 else "")
    d = ok(client.get("/api/tnp/skill-heatmap?department=CSE", headers=h(TNP)))
    cloud = next(c for c in d["categories"] if c["key"] == "cloud")
    assert cloud["withData"] == 2 and cloud["avgScore"] == 60.0 and cloud["status"] == "developing"
    assert cloud["demand"]["demandPct"] >= 60 and cloud["demand"]["postings"] >= 4         # 4 of 6 new postings (others may exist)
    assert cloud["readyPct"] is not None and cloud["gapPts"] is not None and "High demand" in cloud["demand"]["tags"]
    ind = d["industry"]
    assert ind["currentPostings"] >= 6 and ind["latestIngestedAt"] and ind["sources"] and "method" in ind
    assert next(c for c in d["categories"] if c["key"] == "communication")["demand"]["demandPct"] > 0       # detected from job text
    assert d["scope"]["department"] == "CSE" and {g["group"] for g in d["byDepartment"]} >= {"CSE", "IT"}


def test_no_postings_means_no_demand_not_invented_demand(client):
    from app.db import query
    query("DELETE FROM job_postings WHERE college_id = 1")
    query("UPDATE drives SET status = 'rejected' WHERE college_id = 1")
    d = ok(client.get("/api/tnp/skill-heatmap", headers=h(TNP)))
    assert all(c["demand"]["demandPct"] is None and c["gapPts"] is None and c["demand"]["tags"] == [] for c in d["categories"])
    assert d["industry"]["notes"] and d["industry"]["currentPostings"] == 0


def test_coordinator_is_locked_to_their_department_in_every_view(client):
    _verify(IT_STUDENTS[0], "Docker", "Expert")
    assert client.get("/api/tnp/skill-heatmap?department=IT", headers=h(CSE)).status_code == 403
    for q in ("", "?view=institution", "?year=BE"):
        d = ok(client.get("/api/tnp/skill-heatmap" + q, headers=h(CSE)))
        assert d["scope"]["department"] == "CSE" and d["scope"]["locked"] and [g["group"] for g in d["byDepartment"]] == ["CSE"]
    assert ok(client.get("/api/tnp/cohort/filters", headers=h(CSE)))["lockedDepartment"] == "CSE"
    assert ok(client.get("/api/tnp/cohort/filters", headers=h(CSE)))["departments"] == ["CSE"]
    inst = ok(client.get("/api/tnp/skill-heatmap?view=institution", headers=h(TNP)))
    assert inst["scope"]["department"] is None and inst["scope"]["students"] >= ok(client.get("/api/tnp/skill-heatmap?department=CSE", headers=h(TNP)))["scope"]["students"]
    drill = ok(client.get("/api/tnp/skill-heatmap/category/cloud", headers=h(CSE)))
    assert {s["department"] for s in drill["students"]} == {"CSE"}
    assert client.get("/api/tnp/skill-heatmap/category/cloud?department=IT", headers=h(CSE)).status_code == 403
    assert client.get("/api/tnp/skill-heatmap", headers=h(CSE_STUDENTS[0])).status_code == 403
    assert client.get("/api/tnp/skill-heatmap/category/nope", headers=h(TNP)).status_code == 404


def test_year_and_department_filters_combine_and_drill_down(client):
    from app.services import cohort
    _verify(CSE_STUDENTS[0], "Docker", "Advanced")
    f = ok(client.get("/api/tnp/cohort/filters", headers=h(TNP)))
    assert [y["id"] for y in f["years"]] == list(cohort.YEARS) and {"CSE", "IT"} <= set(f["departments"])
    yr = next(y for y in f["years"] if y["students"])
    both = ok(client.get(f"/api/tnp/skill-heatmap?department=CSE&year={yr['id']}", headers=h(TNP)))["scope"]["students"]
    only_dept = ok(client.get("/api/tnp/skill-heatmap?department=CSE", headers=h(TNP)))["scope"]["students"]
    assert both <= only_dept and client.get("/api/tnp/skill-heatmap?year=XX", headers=h(TNP)).status_code == 400
    drill = ok(client.get("/api/tnp/skill-heatmap/category/cloud?department=CSE&pageSize=2", headers=h(TNP)))
    assert drill["students"][0]["score"] is not None and len(drill["students"]) <= 2
    scored = [s["score"] for s in drill["students"] if s["score"] is not None]
    assert scored == sorted(scored)                                           # weakest first, no-evidence students last
    assert any(s["skill"] == "Docker" and s["verifiedStudents"] >= 1 for s in drill["skills"])


def test_export_formats(client):
    for fmt, magic in (("xlsx", b"PK"), ("pdf", b"%PDF"), ("csv", b"\xef\xbb\xbf")):
        r = client.get(f"/api/tnp/skill-heatmap/export?format={fmt}&department=CSE", headers=h(TNP))
        assert r.status_code == 200 and r.content.startswith(magic), fmt
    assert zipfile.is_zipfile(io.BytesIO(client.get("/api/tnp/skill-heatmap/export?format=xlsx", headers=h(CSE)).content))
    assert client.get("/api/tnp/skill-heatmap/export?format=doc", headers=h(TNP)).status_code == 400
    assert client.get("/api/tnp/skill-heatmap/export?department=IT", headers=h(CSE)).status_code == 403
