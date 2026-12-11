"""ED-22: repository-specific walkthrough support, live-modification and coherence records, and no adverse decision on an AI signal alone."""
import json
import re
from pathlib import Path

import pytest

from app.services import integrity as ig
from test_mentor_portal import client, h, ok, sid_of, MENTOR, TNP, QUESTIONS, VIVA_RUBRIC_LOW, _future  # noqa: F401

S05 = "student05@example.test"
ANALYSIS = {"live": True, "analysisFailed": False, "contributionVerified": True, "ownerUsername": "someoneelse", "studentUsername": "stu5",
            "totalMembers": 4, "studentContributionPercent": 12, "languages": [{"name": "Python", "percentage": 80}, {"name": "SQL", "percentage": 20}],
            "mappedSkills": ["Python"], "fullName": "team/api", "defaultBranch": "main"}


def by_key(res):
    return {c["key"]: c for c in res["checks"]}


# ---------- pure logic ----------

def test_missing_or_failed_analysis_says_unknown_never_a_concern():
    for a in (None, {"analysisFailed": True, "live": False, "unverifiedReason": "GitHub API 404"}):
        r = ig.coherence(a, {}, "Python")
        assert [c["status"] for c in r["checks"]] == ["unknown"] and r["advisoryOnly"]


def test_checks_separate_supports_concern_and_cannot_tell():
    c = by_key(ig.coherence(ANALYSIS, {}, "Python"))
    assert c["contributor"]["status"] == "supports"
    assert c["share"]["status"] == "concern" and "12%" in c["share"]["detail"]
    assert c["skill"]["status"] == "supports" and c["history"]["status"] == "unknown"
    other = by_key(ig.coherence({**ANALYSIS, "contributionVerified": False}, {}, "Kubernetes"))
    assert other["contributor"]["status"] == "concern"
    assert other["skill"]["status"] == "unknown"        # a missing language is not evidence against a non-language skill


def test_plan_is_about_this_repository_and_has_a_live_task():
    p = ig.walkthrough_plan(ANALYSIS, "Python", None)
    assert p["repository"] == "team/api" and p["primaryLanguage"] == "Python"
    assert any("team/api" in q for q in p["questions"]) and any("4 contributors" in q for q in p["questions"]) and any("Python" in q for q in p["questions"])
    assert "validation" in p["liveModification"]["task"] and p["advisoryOnly"]


def test_adverse_basis_refuses_ai_and_automated_signals():
    for bad in ("ai_detection", "ai_signal", "plagiarism_score", "gptzero", "made-up"):
        with pytest.raises(ValueError):
            ig.check_basis(bad)
    assert ig.check_basis("student_could_not_explain") == "student_could_not_explain" and ig.check_basis(None) == "mentor_review"
    with pytest.raises(ValueError):
        ig.check_integrity_input({"outcome": "done"}, None)


def test_no_service_changes_a_skill_or_evidence_adversely():
    """Adverse state changes exist only in the mentor and officer routes, where a person decides. No service module (AI, GitHub, risk, scoring) writes them."""
    bad = re.compile(r"UPDATE\s+skills\s+SET\s+state\s*=\s*'(Claimed|Expired)'|UPDATE\s+evidence_items\s+SET\s+status\s*=\s*'(Rejected|Needs Info)'", re.I)
    # skill_lifecycle is the exception: expire_due is a calendar fact (a verification lapsing on its stated date), and apply_evidence_decision is only called from the reviewer's route.
    hits = [p.name for p in (Path(__file__).parent.parent / "app" / "services").glob("*.py") if p.name != "skill_lifecycle.py" and bad.search(p.read_text(encoding="utf-8"))]
    assert hits == [], hits


# ---------- routes ----------

def put_analysis(student, consent=True):
    from app.db import query, query_one
    query("UPDATE student_profiles SET consent_json = $1 WHERE id = $2", [json.dumps({"githubReadOnly": consent, "recruiterVisible": False, "aiProfiling": False, "dpdpAccepted": True}), student])
    return query_one("""INSERT INTO evidence_items (student_id, college_id, type, title, source_url, linked_skills_json, status, github_analysis_json)
                        VALUES ($1, 1, 'github_repo', 'API repo', 'https://github.com/team/api', '["Python"]', 'Pending', $2) RETURNING id""", [student, json.dumps(ANALYSIS)])["id"]


def test_brief_is_scoped_consented_audited_and_changes_nothing(client):
    from app.db import query_all, query_one
    s05 = sid_of(S05)
    ev = put_analysis(s05)
    before = query_all("SELECT id, state FROM skills WHERE student_id = $1 ORDER BY id", [s05])
    b = ok(client.get(f"/api/mentor/integrity/brief?studentId={s05}&skill=Python", headers=h(MENTOR)))
    assert b["githubConsent"] and b["evidenceId"] == ev and by_key(b["coherence"])["share"]["status"] == "concern"
    assert b["plan"]["liveModification"]["task"] and "student_could_not_explain" in b["adverseBases"]
    assert query_all("SELECT id, state FROM skills WHERE student_id = $1 ORDER BY id", [s05]) == before
    assert query_one("SELECT status FROM evidence_items WHERE id = $1", [ev])["status"] == "Pending"
    assert query_one("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'MENTOR_INTEGRITY_BRIEF_VIEWED'")["n"] == 1
    assert client.get(f"/api/mentor/integrity/brief?studentId={sid_of('student02@example.test')}", headers=h(MENTOR)).status_code == 404
    assert client.get(f"/api/mentor/integrity/brief?studentId={s05}", headers=h(S05)).status_code == 403
    put_analysis(s05, consent=False)
    off = ok(client.get(f"/api/mentor/integrity/brief?studentId={s05}&evidenceId={ev}", headers=h(MENTOR)))
    assert off["githubConsent"] is False and by_key(off["coherence"])["analysis"]["status"] == "unknown"


def test_attestation_rejection_needs_a_human_basis_and_records_it(client):
    from app.db import query_one
    rid = query_one("SELECT id FROM mentor_requests WHERE title = 'Attest Backend Express API Contribution'")["id"]
    url = f"/api/mentor/attestations/{rid}/decision"
    r = client.post(url, headers=h(MENTOR), json={"decision": "reject", "comments": "Detector says AI wrote it", "basis": "ai_detection"})
    assert r.status_code == 400 and "AI or automated" in r.text
    assert query_one("SELECT status FROM mentor_requests WHERE id = $1", [rid])["status"] == "pending"
    ok(client.post(url, headers=h(MENTOR), json={"decision": "reject", "comments": "Student could not show the commits.", "basis": "student_could_not_explain"}))
    ev = query_one("SELECT snapshot_json FROM attestation_events WHERE request_id = $1 AND event = 'rejected'", [rid])
    assert json.loads(ev["snapshot_json"])["decisionBasis"] == "student_could_not_explain"


def _viva(client, s05):
    from app.db import query_one
    skill = query_one("SELECT id FROM skills WHERE student_id = $1 AND state <> 'Verified' ORDER BY id LIMIT 1", [s05])["id"]
    return ok(client.post("/api/mentor/vivas", headers=h(MENTOR), json={"studentId": s05, "requestType": "walkthrough", "title": "API walkthrough",
              "sourceType": "other", "skillId": skill, "scheduledAt": _future()}), 201)["session"]["id"]


def test_walkthrough_stores_live_modification_coherence_and_basis(client):
    from app.db import query_one
    s05 = sid_of(S05)
    vid = _viva(client, s05)
    url = f"/api/mentor/vivas/{vid}/evaluate"
    base = {"questions": QUESTIONS, "rubric": VIVA_RUBRIC_LOW, "verdict": "Not yet competent", "outcome": "not_competent",
            "observations": "Could not open the file they said they wrote.", "recommendations": "Rebuild the module and bring it back."}
    assert client.post(url, headers=h(MENTOR), json={**base, "basis": "ai_detection"}).status_code == 400
    assert client.post(url, headers=h(MENTOR), json={**base, "basis": "mentor_review", "liveModification": {"outcome": "bogus"}}).status_code == 400
    r = ok(client.post(url, headers=h(MENTOR), json={**base, "basis": "student_could_not_explain",
           "liveModification": {"task": "Add validation", "outcome": "not_completed", "notes": "Searched for the file for ten minutes"},
           "coherence": {"assessment": "incoherent", "notes": "Could not describe the data flow"}}))
    a = r["attempt"]
    assert a["liveModification"]["outcome"] == "not_completed" and a["coherence"]["assessment"] == "incoherent" and a["decision_basis"] == "student_could_not_explain"
    assert query_one("SELECT decision_basis FROM viva_evaluations WHERE request_id = $1", [vid])["decision_basis"] == "student_could_not_explain"
    aud = query_one("SELECT details_json FROM audit_logs WHERE action = 'MENTOR_VIVA_EVALUATED' ORDER BY id DESC LIMIT 1")
    assert json.loads(aud["details_json"])["decisionBasis"] == "student_could_not_explain"


def test_passing_walkthrough_needs_no_basis_and_still_verifies(client):
    from app.db import query_one
    s05 = sid_of(S05)
    vid = _viva(client, s05)
    r = ok(client.post(f"/api/mentor/vivas/{vid}/evaluate", headers=h(MENTOR), json={"questions": QUESTIONS, "rubric": {"understanding": 5, "walkthrough": 4, "ownership": 5, "questions": 4},
           "verdict": "Exceeds expectations", "outcome": "passed", "observations": "Navigated the code like its author.",
           "liveModification": {"outcome": "completed", "notes": "Added the check in six minutes"}, "coherence": {"assessment": "coherent"}}))
    assert r["status"] == "completed" and r["attempt"]["decision_basis"] is None
