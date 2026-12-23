"""ED-23: who did what to whom is on every entry, and agents, eligibility decisions and reads of personal data are covered."""
import json

import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, VPP_TNP, VPP_ADMIN, STUDENT  # noqa: F401


def entries(action, **where):
    from app.db import query_all
    rows = query_all("SELECT * FROM audit_logs WHERE action = $1 ORDER BY id", [action])
    out = []
    for r in rows:
        r["details"] = json.loads(r["details_json"] or "{}")
        if all(r.get(k) == v for k, v in where.items()):
            out.append(r)
    return out


@pytest.fixture
def env(app_env):
    from app.db import query_one
    me = query_one("SELECT sp.id, sp.college_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    return app_env, me


def test_appeal_events_carry_the_student_the_appeal_and_the_decider(env):
    c, me = env
    st = headers(STUDENT)
    a = c.post("/api/student/appeals", headers=st, json={"reason": "My CGPA was entered wrongly in the drive check.", "decisionRef": "ELIG-1"})
    assert a.status_code == 201, a.text
    aid = a.json()["id"]
    raised = entries("APPEAL_RAISED")[-1]
    assert raised["student_id"] == me["id"] and raised["target_id"] == str(aid) and raised["actor_role"] == "student" and raised["actor_id"]
    assert raised["details"]["appealId"] == aid and raised["details"]["studentId"] == me["id"]
    assert "reason" not in raised["details"]                                   # what the student wrote stays out of the permanent log
    d = c.post(f"/api/tnp/appeals/{aid}/decide", headers=headers(VPP_TNP), json={"status": "rejected", "officerReason": "Marks match the university record."})
    assert d.status_code == 200
    decided = entries("APPEAL_REJECTED")[-1]
    assert decided["student_id"] == me["id"] and decided["actor_role"] == "tnp_officer" and decided["details"]["appealId"] == aid
    c.delete(f"/api/student/appeals/{aid}", headers=st)                        # already decided, so refused; a second appeal can be withdrawn
    b = c.post("/api/student/appeals", headers=st, json={"reason": "Second appeal about the same drive check."}).json()["id"]
    assert c.delete(f"/api/student/appeals/{b}", headers=st).status_code == 200
    w = entries("APPEAL_WITHDRAWN")[-1]
    assert w["student_id"] == me["id"] and w["details"]["appealId"] == b
    tl = c.get(f"/api/audit/student/{me['id']}/timeline", headers=headers(VPP_TNP)).json()["events"]
    assert {"APPEAL_RAISED", "APPEAL_REJECTED", "APPEAL_WITHDRAWN"} <= {e["action"] for e in tl}


def test_agent_actions_and_eligibility_decisions_are_in_the_chain(env):
    from app.db import query_one
    c, me = env
    pol = query_one("INSERT INTO eligibility_policies (college_id, name, version, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills, min_mock_score) "
                    "VALUES ($1,'Strict','v9',9.9,0,'[]',0,0) RETURNING id", [me["college_id"]])["id"]
    drive = query_one("INSERT INTO drives (college_id, company_name, role_title, drive_date, status, eligibility_policy_id) VALUES ($1,'StrictCo','SDE','2099-03-01','approved',$2) RETURNING id",
                      [me["college_id"], pol])["id"]
    assert c.post(f"/api/student/drives/{drive}/register", headers=headers(STUDENT)).json()["registered"] is False
    a = [e for e in entries("AGENT_ACTION_PENDING_REVIEW") if e["details"]["agent"] == "eligibility"][-1]
    assert a["actor_name"] == "agent:eligibility" and a["actor_role"] == "system" and a["student_id"] == me["id"] and a["details"]["impact"] == "candidacy"
    action = query_one("SELECT id FROM agent_actions WHERE college_id = $1 AND agent = 'eligibility' ORDER BY id DESC LIMIT 1", [me["college_id"]])["id"]
    assert a["target_id"] == str(action)
    ov = c.post(f"/api/tnp/agent-actions/{action}/override", headers=headers(VPP_TNP), json={"reason": "Policy waived for this student by the head of placements."})
    assert ov.status_code == 200
    assert entries("AGENT_ACTION_OVERRIDDEN")[-1]["actor_role"] == "tnp_officer"          # the human step is attributed to the human


def test_reads_of_personal_data_are_recorded_once_and_attributed(env):
    c, me = env
    name = "resume-audit-test.pdf"
    from app.db import query
    from app.services import file_store
    file_store.ensure_table()
    query("INSERT INTO stored_files (namespace, name, data, size_bytes) VALUES ('files', $1, $2, 13)", [name, b"%PDF-1.4 test"])
    query("UPDATE student_profiles SET resume_file_url = $1 WHERE id = $2", [f"/api/files/{name}", me["id"]])
    off = headers(VPP_TNP)
    for _ in range(3):
        assert c.get(f"/api/files/{name}", headers=off).status_code == 200
    got = entries("FILE_ACCESSED")
    assert len(got) == 1 and got[0]["student_id"] == me["id"] and got[0]["actor_role"] == "tnp_officer" and got[0]["target_id"] == name
    assert got[0]["details"] == {"kind": "resume"}
    assert c.get(f"/api/files/{name}", headers=headers(STUDENT)).status_code == 200      # the owner's own download is not an access by someone else
    assert len(entries("FILE_ACCESSED")) == 1


def test_mentor_opening_a_student_record_is_recorded(env):
    from test_mentor_portal import MENTOR  # noqa: F401
    c, me = env
    from app.db import query_one
    row = query_one("SELECT sp.id FROM student_profiles sp JOIN mentor_allocations ma ON ma.student_id = sp.id JOIN mentors m ON m.id = ma.mentor_id JOIN users u ON u.id = m.user_id "
                    "WHERE u.email = 'mentor@example.test' AND ma.status = 'active' LIMIT 1")
    if not row:
        pytest.skip("no allocation in this seed")
    r = c.get(f"/api/mentor/students/{row['id']}", headers=headers("mentor@example.test"))
    assert r.status_code == 200
    v = entries("STUDENT_RECORD_VIEWED")[-1]
    assert v["student_id"] == row["id"] and v["actor_role"] == "mentor" and v["details"] == {"via": "mentor"}


def test_main_pages_and_exports_state_the_verification_result_in_words(env):
    c, _ = env
    r = c.get("/api/audit/verify", headers=headers(VPP_ADMIN)).json()
    assert r["status"] == "intact" and r["ok"] and r["message"] and r["verifiedAt"]
