"""Timed mock drive: scheduled-start gate, round order, server clocks, camera plan."""
import json
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from test_admin_ops import app_env, headers, STUDENT  # noqa: F401
from test_mock_drive_flow import pool  # noqa: F401


def coding(n=2):
    return [{"id": i + 1, "title": f"Problem {i + 1}", "prompt": "p", "marks": 10,
             "testCases": [{"input": "1", "expected": "1"}, {"input": "2", "expected": "2", "hidden": True}]} for i in range(n)]


@pytest.fixture
def flow(app_env, monkeypatch):
    from app.main import app
    from app.db import query, query_one
    monkeypatch.setenv("MOCK_ENFORCE_START", "true")
    st = query_one("SELECT sp.id, sp.college_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE u.email = $1", [STUDENT])
    c = TestClient(app)

    def make(date="2020-01-01", time="10:00 AM", n_coding=2):
        row = query_one("""INSERT INTO mock_drives (college_id, title, target_role, aptitude_questions_json, coding_questions_json,
                           scheduled_date, scheduled_time, registration_deadline, status)
                           VALUES ($1,'Timed drive','Backend Developer',$2,$3,$4,$5,'2999-01-01','published') RETURNING id""",
                        [st["college_id"], json.dumps(pool(40)), json.dumps(coding(n_coding)), date, time])
        query("INSERT INTO mock_registrations (mock_drive_id, student_id, college_id, status) VALUES ($1,$2,$3,'registered')", [row["id"], st["id"], st["college_id"]])
        return row["id"]
    return c, st, make


def url(did, tail):
    return f"/api/student/mock-drives/{did}/{tail}"


def test_plan_is_aptitude_two_machine_tests_then_interview_with_camera_only_on_the_interview(flow):
    c, _, make = flow
    state = c.get(url(make(), "flow"), headers=headers(STUDENT)).json()
    rounds = state["rounds"]
    assert [r["key"] for r in rounds] == ["aptitude", "machine_1", "machine_2", "interview"]
    assert [r["limitSeconds"] for r in rounds] == [1800, 1500, 1500, 1500]
    assert [r["camera"] for r in rounds] == [False, False, False, True]
    assert [r["status"] for r in rounds] == ["available", "locked", "locked", "locked"]


def test_nobody_can_start_before_the_scheduled_time(flow):
    c, _, make = flow
    did = make(date="2999-01-01")
    state = c.get(url(did, "flow"), headers=headers(STUDENT)).json()
    assert state["started"] is False and state["secondsToStart"] > 0
    r = c.post(url(did, "rounds/aptitude/start"), headers=headers(STUDENT))
    assert r.status_code == 409 and "not started" in r.json()["error"]
    assert c.post(url(did, "submit"), headers=headers(STUDENT), json={}).status_code == 409


def test_start_time_opens_at_the_scheduled_clock_time_in_india(flow):
    c, _, make = flow
    from app.services import mock_flow
    now = datetime.now(timezone(timedelta(minutes=330)))
    later = (now + timedelta(minutes=90)).strftime("%I:%M %p")
    did = make(date=now.strftime("%Y-%m-%d"), time=later)
    if (now + timedelta(minutes=90)).date() == now.date():       # skip only if the test runs just before midnight
        assert c.get(url(did, "flow"), headers=headers(STUDENT)).json()["started"] is False
    assert mock_flow._parse_time("2:30 PM") == (14, 30) and mock_flow._parse_time("14:05") == (14, 5) and mock_flow._parse_time("soon") == (10, 0)


def test_rounds_run_in_order_and_cannot_be_reopened(flow):
    c, _, make = flow
    did = make()
    h = headers(STUDENT)
    assert c.post(url(did, "rounds/machine_1/start"), headers=h).status_code == 409          # aptitude not done
    started = c.post(url(did, "rounds/aptitude/start"), headers=h).json()
    apt = started["rounds"][0]
    assert apt["status"] == "running" and 1790 <= apt["remainingSeconds"] <= 1800
    assert c.post(url(did, "rounds/machine_1/start"), headers=h).status_code == 409          # still running
    assert c.post(url(did, "rounds/aptitude/start"), headers=h).json()["rounds"][0]["status"] == "running"   # idempotent refresh
    done = c.post(url(did, "rounds/aptitude/finish"), headers=h).json()
    assert [r["status"] for r in done["rounds"]] == ["done", "available", "locked", "locked"]
    assert c.post(url(did, "rounds/aptitude/start"), headers=h).status_code == 409           # no reopening
    assert c.post(url(did, "rounds/machine_1/start"), headers=h).json()["rounds"][1]["status"] == "running"
    assert c.post(url(did, "rounds/machine_2/start"), headers=h).status_code == 409


def test_an_expired_clock_counts_as_done_and_unlocks_the_next_round(flow):
    c, st, make = flow
    from app.db import query
    did = make()
    h = headers(STUDENT)
    c.post(url(did, "rounds/aptitude/start"), headers=h)
    old = (datetime.now(timezone.utc) - timedelta(minutes=31)).isoformat()
    query("UPDATE mock_round_sessions SET started_at = $1 WHERE mock_drive_id = $2", [old, did])
    state = c.get(url(did, "flow"), headers=h).json()
    assert [r["status"] for r in state["rounds"]][:2] == ["done", "available"]


def test_machine_run_needs_an_open_machine_round(flow):
    c, _, make = flow
    did = make()
    h = headers(STUDENT)
    r = c.post(url(did, "coding/0/run"), headers=h, json={"code": "print(1)", "language": "python"})
    assert r.status_code == 409 and "not open" in r.json()["error"]
    assert c.post(url(did, "coding/5/run"), headers=h, json={"code": "x"}).status_code == 404


def test_drive_list_carries_the_start_gate(flow):
    c, _, make = flow
    did = make(date="2999-01-01", time="9:30 AM")
    d = next(x for x in c.get("/api/student/mock-drives", headers=headers(STUDENT)).json()["mockDrives"] if x["id"] == did)
    assert d["schedule"]["started"] is False and d["schedule"]["startsAt"].startswith("2999-01-01T04:00")   # 09:30 IST


TNP = "placement-officer-a@example.test"


def test_officer_can_resume_an_auto_submitted_student_from_the_interrupted_round(flow):
    c, st, make = flow
    did = make()
    hs, ht = headers(STUDENT), headers(TNP)
    c.post(url(did, "rounds/aptitude/start"), headers=hs)
    c.post(url(did, "rounds/aptitude/finish"), headers=hs, json={"answers": {"apt": {"0": 1, "1": 2}}})
    c.post(url(did, "rounds/machine_1/start"), headers=hs)
    # a stray ESC / fullscreen exit auto-submits the attempt in the middle of the first machine test
    r = c.post(url(did, "submit"), headers=hs, json={"aptitudeAnswers": {"0": 1}, "proctoringFlagged": True, "proctoringStatus": "RED_FLAGGED", "escCount": 2})
    assert r.status_code == 201

    report = c.get(f"/api/tnp/mock-drives/{did}/report", headers=ht).json()
    assert [(x["studentId"], x["resumeFrom"], x["keeps"]) for x in report["interrupted"]] == [(st["id"], "Machine test 1", ["Aptitude"])]

    done = c.post(f"/api/tnp/mock-drives/{did}/students/{st['id']}/resume", headers=ht, json={"reason": "pressed Esc by mistake"})
    assert done.status_code == 200 and done.json()["resumeFrom"] == "Machine test 1" and done.json()["keptRounds"] == ["aptitude"]

    flow_state = c.get(url(did, "flow"), headers=hs).json()
    assert [r["status"] for r in flow_state["rounds"]] == ["done", "available", "locked", "locked"]     # not back at the start
    assert flow_state["saved"]["aptitude"] == {"apt": {"0": 1, "1": 2}}                              # aptitude answers kept
    assert c.post(url(did, "rounds/machine_1/start"), headers=hs).json()["rounds"][1]["status"] == "running"   # fresh clock for the interrupted round

    assert c.get(f"/api/tnp/mock-drives/{did}/report", headers=ht).json()["interrupted"] == []
    assert c.post(f"/api/tnp/mock-drives/{did}/students/{st['id']}/resume", headers=ht, json={}).status_code == 409     # nothing left to resume


def test_resume_needs_a_proctoring_auto_submit_and_an_officer(flow):
    c, st, make = flow
    did = make()
    hs, ht = headers(STUDENT), headers(TNP)
    assert c.post(f"/api/tnp/mock-drives/{did}/students/{st['id']}/resume", headers=ht, json={}).status_code == 409       # never attempted
    c.post(url(did, "rounds/aptitude/start"), headers=hs)
    c.post(url(did, "submit"), headers=hs, json={})                                                                      # a normal submit is not resumable
    assert c.post(f"/api/tnp/mock-drives/{did}/students/{st['id']}/resume", headers=ht, json={}).status_code == 409
    assert c.post(f"/api/tnp/mock-drives/{did}/students/{st['id']}/resume", headers=hs, json={}).status_code == 403     # a student cannot resume themselves


def test_a_flagged_attempt_in_the_first_round_restarts_from_the_beginning(flow):
    c, st, make = flow
    did = make()
    hs, ht = headers(STUDENT), headers(TNP)
    c.post(url(did, "rounds/aptitude/start"), headers=hs)
    c.post(url(did, "submit"), headers=hs, json={"proctoringFlagged": True, "proctoringStatus": "COPY"})
    done = c.post(f"/api/tnp/mock-drives/{did}/students/{st['id']}/resume", headers=ht, json={}).json()
    assert done["resumeFrom"] == "Aptitude" and done["keptRounds"] == []
