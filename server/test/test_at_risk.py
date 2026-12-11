"""ED-18: six-month at-risk outlook - explainable, confidence-aware, human-reviewed, never automatic."""
from datetime import datetime, timezone

from test_admin_ops import app_env, headers, MAIN, VPP_ADMIN, VPP_TNP, STUDENT  # noqa: F401
from app.services import risk  # noqa: E402  (pure module; safe to import at collection time)

NOW = datetime(2026, 12, 11, tzinfo=timezone.utc)


def _weak():
    return risk.score_student({"readiness_score": 20, "cgpa": 5.5, "backlogs": 3, "batch_year": "2027"},
                              [], [25, 20, 15], [{"readiness": 40, "task_completion_pct": 10}, {"readiness": 20, "task_completion_pct": 10}], [], NOW)


def _strong():
    return risk.score_student({"readiness_score": 90, "cgpa": 8.8, "backlogs": 0, "batch_year": "2027"},
                              [{"state": "Verified"}] * 4, [70, 80, 85], [{"readiness": 70, "task_completion_pct": 90}, {"readiness": 90, "task_completion_pct": 95}],
                              [{"stage": "Shortlisted"}, {"stage": "Registered"}], NOW)


def test_weak_profile_is_flagged_and_strong_profile_is_not_and_reasons_are_explained():
    weak, strong = _weak(), _strong()
    assert weak["suggestedFlag"] and weak["band"] in ("elevated", "high") and weak["probabilityUnplaced"] > 0.8
    assert not strong["suggestedFlag"] and strong["band"] == "low" and strong["probabilityUnplaced"] < 0.15
    assert weak["horizonMonths"] == 6 and weak["horizonEnds"] == "2027-06-11"
    assert weak["topReasons"] and all(f["source"] and f["value"] for f in weak["factors"])
    assert round(sum(f["points"] for f in weak["factors"] if f["used"]), 2) > 0


def test_missing_data_lowers_confidence_and_is_never_labelled_at_risk():
    sparse = risk.score_student({"readiness_score": None, "cgpa": 0, "backlogs": None, "batch_year": "2027"}, [], [], [], [], NOW)
    assert sparse["confidence"] < risk.MIN_CONFIDENCE_TO_LABEL
    assert sparse["band"] == "insufficient_data" and sparse["suggestedFlag"] is False
    assert any(not f["used"] for f in sparse["factors"])


def test_protected_attributes_do_not_change_the_score():
    base = {"readiness_score": 40, "cgpa": 6.0, "backlogs": 1, "batch_year": "2027"}
    a = risk.score_student({**base, "gender": "Female", "category": "SC"}, [], [40], [], [], NOW)
    b = risk.score_student({**base, "gender": "Male", "category": "General"}, [], [40], [], [], NOW)
    assert a["probabilityUnplaced"] == b["probabilityUnplaced"]


def test_calibration_admits_when_data_is_too_thin():
    thin = risk.calibration_report([{"probabilityUnplaced": 0.8, "placed": False}] * 3)
    assert thin["status"] == "uncalibrated" and "uncalibrated prior" in thin["note"]
    rows = [{"probabilityUnplaced": 0.1, "placed": True}] * 20 + [{"probabilityUnplaced": 0.8, "placed": False}] * 20
    checked = risk.calibration_report(rows)
    assert checked["status"] == "checked" and checked["bands"]["low"]["observedUnplaced"] == 0.0 and checked["bands"]["high"]["observedUnplaced"] == 1.0


def test_fairness_report_suppresses_small_groups():
    rep = risk.fairness_report([{"gender": "F", "category": "A", "branch": "X", "suggestedFlag": True}] * 2 +
                               [{"gender": "M", "category": "A", "branch": "X", "suggestedFlag": False}] * 6)
    f = {g["group"]: g for g in rep["gender"]["groups"]}
    assert f["F"]["suppressed"] and f["F"]["flagRate"] is None and not f["M"]["suppressed"]


def test_overview_is_staff_only_hides_protected_fields_and_review_is_audited(app_env):
    from app.db import query_one
    assert app_env.get("/api/tnp/at-risk", headers=headers(STUDENT)).status_code == 403
    assert app_env.get("/api/tnp/at-risk").status_code == 401
    h = headers(VPP_TNP)
    ov = app_env.get("/api/tnp/at-risk", headers=h)
    assert ov.status_code == 200, ov.text
    body = ov.json()
    assert body["model"]["excludedInputs"] and body["calibration"]["status"] in ("checked", "uncalibrated")
    assert all("gender" not in s and "category" not in s for s in body["students"])
    cand = next((s for s in body["students"] if s["suggestedFlag"] and s["reviewState"] == "needs_review"), None)
    if cand is None:   # force one: make a seeded student clearly weak so the workflow itself is exercised
        from app.db import query
        sid = body["students"][0]["studentId"]
        query("UPDATE student_profiles SET readiness_score = 5, cgpa = 5, backlogs = 3 WHERE id = $1", [sid])
        cand = next(s for s in app_env.get("/api/tnp/at-risk", headers=h).json()["students"] if s["studentId"] == sid)
    sid = cand["studentId"]
    before = query_one("SELECT placement_status FROM student_profiles WHERE id = $1", [sid])["placement_status"]
    note_too_short = app_env.post(f"/api/tnp/at-risk/{sid}/review", headers=h, json={"decision": "dismiss", "note": "no"})
    assert note_too_short.status_code == 400
    assert app_env.post(f"/api/tnp/at-risk/{sid}/review", headers=h, json={"decision": "maybe", "note": "long enough note"}).status_code == 400
    ok = app_env.post(f"/api/tnp/at-risk/{sid}/review", headers=h, json={"decision": "confirm", "note": "Spoke with mentor; real concern."})
    assert ok.status_code == 201 and ok.json()["interventionId"]
    after = {s["studentId"]: s for s in app_env.get("/api/tnp/at-risk", headers=h).json()["students"]}
    assert after[sid]["reviewState"] == "confirmed" and after[sid]["review"]["reviewer"]
    assert query_one("SELECT placement_status FROM student_profiles WHERE id = $1", [sid])["placement_status"] == before   # no automatic effect
    audit = query_one("SELECT details_json FROM audit_logs WHERE action = 'RISK_FLAG_REVIEWED' ORDER BY id DESC LIMIT 1")
    assert "inputs" in audit["details_json"] and "modelVersion" in audit["details_json"]
    detail = app_env.get(f"/api/tnp/at-risk/{sid}", headers=h).json()
    assert detail["reviewHistory"][0]["decision"] == "confirmed"
    # another college's officer cannot read or review this student
    assert app_env.get(f"/api/tnp/at-risk/{sid}", headers=headers("college-admin-b@example.test")).status_code == 404
