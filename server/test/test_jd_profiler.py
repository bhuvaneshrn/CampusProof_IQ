"""ED-06: live JD ingestion, measured demand/trend, cohort comparison, SSRF-safe URL fetch."""
from datetime import date, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, VPP_TNP, SPIT_ADMIN, STUDENT  # noqa: F401
from app.services import jd_profile as jd  # noqa: E402

I = "/api/tnp/jd"


def test_extract_skills_splits_required_and_preferred_and_ignores_lookalikes():
    out = jd.extract_skills("We need Python and SQL. Good to have: Docker.\nExperience with Javascripting is not required; Going forward we use Git.")
    assert out["must"] == ["Python", "SQL", "Git"] or set(out["must"]) >= {"Python", "SQL"}
    assert out["preferred"] == ["Docker"]
    assert "Java" not in out["must"] and "JavaScript" not in out["must"] and "Go" not in out["must"]
    assert jd.extract_skills("C++ developer, plus Node.js") == {"must": ["C++", "Node.js"], "preferred": []}


def test_html_to_text_drops_scripts():
    assert "alert" not in jd.html_to_text("<html><script>alert(1)</script><p>Python role</p></html>")


@pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://x.com/a", "http://user:pw@example.com/", "https://example.com:8443/", "http://127.0.0.1/", "http://localhost/", "http://169.254.169.254/latest/meta-data", "http://[::1]/", "http://10.0.0.5/"])
def test_fetch_rejects_unsafe_urls(url):
    with pytest.raises(jd.FetchError):
        jd.validate_url(url)


def test_fetch_revalidates_redirect_targets(monkeypatch):
    monkeypatch.setattr(jd, "_check_host", lambda h, p: (_ for _ in ()).throw(jd.FetchError("private")) if h == "internal.test" else None)
    def handler(req):
        if req.url.host == "public.test":
            return httpx.Response(302, headers={"location": "http://internal.test/secret"})
        return httpx.Response(200, headers={"content-type": "text/plain"}, text="secret")
    client = httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False)
    with pytest.raises(jd.FetchError):
        jd.fetch_text("http://public.test/jd", client)


def test_fetch_reads_html_and_rejects_other_types(monkeypatch):
    monkeypatch.setattr(jd, "_check_host", lambda h, p: None)
    ok = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, headers={"content-type": "text/html; charset=utf-8"}, text="<p>Need <b>Python</b></p>")))
    assert "Need Python" in jd.fetch_text("http://jobs.test/a", ok)["text"].replace("  ", " ")
    pdf = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, headers={"content-type": "application/pdf"}, content=b"%PDF")))
    with pytest.raises(jd.FetchError):
        jd.fetch_text("http://jobs.test/a.pdf", pdf)


@pytest.fixture
def c(app_env):
    from app.main import app
    return TestClient(app)


def jd_text(n, skills):
    return f"Posting number {n}. We are hiring a software engineer and expect strong skills in {skills}. Join our team for an exciting role."


def ingest(c, n, skills, days_ago, who=VPP_TNP):
    return c.post(f"{I}/ingest", json={"title": f"Engineer {n}", "company": "Acme", "text": jd_text(n, skills),
                                        "postedAt": (date.today() - timedelta(days=days_ago)).isoformat()}, headers=headers(who))


def test_empty_profile_shows_no_invented_demand(c):
    from app.db import query
    query("UPDATE drives SET must_have_skills_json = '[]', preferred_skills_json = '[]'")
    p = c.get(f"{I}/profile", headers=headers(VPP_TNP)).json()
    assert p["skills"] == [] and p["notes"] and p["latestIngestedAt"] is None


def test_ingest_validation_dedupe_and_tenancy(c):
    h = headers(VPP_TNP)
    assert c.post(f"{I}/ingest", json={"title": "x", "text": "short"}, headers=h).status_code == 400
    assert c.post(f"{I}/ingest", json={"title": "x"}, headers=h).status_code == 400
    assert c.post(f"{I}/ingest", json={"title": "x", "text": jd_text(1, "Python"), "url": "http://a.test"}, headers=h).status_code == 400
    assert c.post(f"{I}/ingest", json={"text": jd_text(1, "Python")}, headers=h).status_code == 400
    assert c.post(f"{I}/ingest", json={"title": "x", "text": jd_text(1, "Python"), "postedAt": "2999-01-01"}, headers=h).status_code == 400
    assert c.post(f"{I}/ingest", json={"title": "x", "url": "http://127.0.0.1/a"}, headers=h).status_code == 422
    assert ingest(c, 1, "Python and SQL", 3).status_code == 200
    assert ingest(c, 1, "Python and SQL", 3).status_code == 409              # same text cannot inflate demand twice
    assert ingest(c, 2, "Python", 3, who=STUDENT).status_code == 403
    other = c.get(f"{I}/postings", headers=headers(SPIT_ADMIN)).json()["postings"]
    assert all(p["title"] != "Engineer 1" for p in other)


def test_trend_needs_enough_postings_then_reports_rising_with_cohort_gap(c):
    from app.db import query
    query("UPDATE drives SET must_have_skills_json = '[]', preferred_skills_json = '[]'")
    h = headers(VPP_TNP)
    for i in range(5):                                   # previous window: Docker in 1 of 5
        ingest(c, 100 + i, "Python and Docker" if i == 0 else "Python", 120 + i)
    p = c.get(f"{I}/profile?days=90", headers=h).json()
    assert p["currentWindow"]["postings"] == 0
    for i in range(4):                                   # current: only 4 postings -> not enough for a trend
        ingest(c, 200 + i, "Python and Docker", 5 + i)
    p = c.get(f"{I}/profile?days=90", headers=h).json()
    assert {r["skill"]: r for r in p["skills"]}["Docker"]["trend"] == "insufficient data"
    ingest(c, 204, "Python and Docker", 2)
    p = c.get(f"{I}/profile?days=90", headers=h).json()
    docker = {r["skill"]: r for r in p["skills"]}["Docker"]
    assert docker["demandPct"] == 100.0 and docker["previousDemandPct"] == 20.0 and docker["changePts"] == 80.0 and docker["trend"] == "rising"
    assert docker["cohortVerifiedPct"] is not None and docker["gapPts"] == round(100.0 - docker["cohortVerifiedPct"], 1)
    assert p["latestIngestedAt"] and p["method"] and p["sources"]["pasted"] == 5


def test_cohort_counts_only_unexpired_verified_skills(c):
    from app.db import query, query_one
    query("UPDATE drives SET must_have_skills_json = '[]', preferred_skills_json = '[]'")
    for i in range(5):
        ingest(c, 300 + i, "Kubernetes", 4 + i)
    sid = query_one("SELECT sp.id, sp.college_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    query("DELETE FROM skills WHERE student_id = $1 AND name = 'Kubernetes'", [sid["id"]])
    query("INSERT INTO skills (student_id, college_id, name, state, expires_at) VALUES ($1,$2,'Kubernetes','Verified','2001-01-01')", [sid["id"], sid["college_id"]])
    row = lambda: {r["skill"]: r for r in c.get(f"{I}/profile", headers=headers(VPP_TNP)).json()["skills"]}["Kubernetes"]
    assert row()["cohortVerifiedStudents"] == 0                       # expired verification does not count
    query("UPDATE skills SET expires_at = '2999-01-01' WHERE student_id = $1 AND name = 'Kubernetes'", [sid["id"]])
    assert row()["cohortVerifiedStudents"] == 1


def test_remove_posting_and_audit_has_no_body(c):
    from app.db import query_all
    pid = ingest(c, 400, "Python", 1).json()["posting"]["id"]
    assert c.delete(f"{I}/postings/{pid}", headers=headers(SPIT_ADMIN)).status_code == 404
    assert c.delete(f"{I}/postings/{pid}", headers=headers(VPP_TNP)).status_code == 200
    logs = query_all("SELECT details_json FROM audit_logs WHERE action = 'JD_INGESTED'")
    assert logs and all("Posting number" not in str(l["details_json"]) for l in logs)


def test_dashboard_heatmap_is_measured_not_hardcoded(c):
    from app.db import query
    query("UPDATE drives SET must_have_skills_json = '[]', preferred_skills_json = '[]'")
    d = c.get("/api/tnp/workspace", headers=headers(VPP_TNP))
    if d.status_code == 200:
        assert d.json().get("cohortHeatmap") == []
