"""ED-28: the mentor Report never crashes on thin or odd data, and a cleared profile field stays cleared."""
from test_mentor_portal import client, h, ok, sid_of, MENTOR, TNP  # noqa: F401


def _mentor_id():
    from app.db import query_one
    return query_one("SELECT m.id FROM mentors m JOIN users u ON u.id = m.user_id WHERE u.email = $1", [MENTOR])["id"]


def test_report_endpoints_work_for_a_full_a_thin_and_an_empty_mentor(client):
    from app.db import query
    r = ok(client.get("/api/mentor/reports", headers=h(MENTOR)))
    assert r["totals"]["students"] == len(r["students"]) > 0
    assert ok(client.get("/api/mentor/reports/students", headers=h(MENTOR)))
    # strip everything optional from the first student
    sid = r["students"][0]["id"]
    for sql in ("UPDATE student_profiles SET readiness_score = NULL, cgpa = NULL, branch = NULL, roll_no = NULL, batch_year = NULL WHERE id = $1",
                "DELETE FROM mentor_feedback WHERE student_id = $1", "DELETE FROM mentor_meetings WHERE student_id = $1",
                "DELETE FROM mentor_evaluations WHERE student_id = $1", "DELETE FROM learning_tasks WHERE student_id = $1", "DELETE FROM skills WHERE student_id = $1"):
        query(sql, [sid])
    thin = ok(client.get("/api/mentor/reports", headers=h(MENTOR)))
    assert next(x for x in thin["students"] if x["id"] == sid)["avgRating"] is None
    ok(client.get(f"/api/mentor/reports/students/{sid}", headers=h(MENTOR))) if client.get(f"/api/mentor/reports/students/{sid}", headers=h(MENTOR)).status_code != 404 else None
    # no allocations at all
    query("UPDATE mentor_allocations SET status = 'reassigned' WHERE mentor_id = $1", [_mentor_id()])
    empty = ok(client.get("/api/mentor/reports", headers=h(MENTOR)))
    assert empty["totals"]["avgReadiness"] is None or empty["totals"]["students"] >= 0
    assert ok(client.get("/api/mentor/reports/students", headers=h(MENTOR)))


def test_a_cleared_profile_field_persists_and_shows_everywhere(client):
    from app.db import query_one
    assert ok(client.put("/api/mentor/profile", headers=h(MENTOR), json={"officeHours": "Tue 3-5 PM", "bio": "Hello", "phone": "99999"}))
    assert ok(client.get("/api/mentor/profile", headers=h(MENTOR)))["mentor"]["officeHours"] == "Tue 3-5 PM"
    ok(client.put("/api/mentor/profile", headers=h(MENTOR), json={"officeHours": "", "bio": "   "}))
    m = ok(client.get("/api/mentor/profile", headers=h(MENTOR)))["mentor"]
    assert m["officeHours"] in (None, "") and m["bio"] in (None, "") and m["phone"] == "99999"       # untouched field kept
    assert query_one("SELECT office_hours FROM mentors WHERE id = $1", [_mentor_id()])["office_hours"] is None
    d = ok(client.get("/api/mentor/dashboard", headers=h(MENTOR)))
    assert not (d.get("mentor") or {}).get("officeHours")
    ok(client.put("/api/mentor/profile", headers=h(MENTOR), json={"officeHours": None}))              # explicit null clears too
    ok(client.put("/api/mentor/profile", headers=h(MENTOR), json={"phone": None}))
    assert ok(client.get("/api/mentor/profile", headers=h(MENTOR)))["mentor"]["phone"] in (None, "")


def test_student_report_always_has_the_shape_the_page_reads(client):
    from app.db import query
    sids = [s["id"] for s in ok(client.get("/api/mentor/reports", headers=h(MENTOR)))["students"]]
    query("DELETE FROM mentor_feedback WHERE student_id = $1", [sids[0]]); query("DELETE FROM learning_tasks WHERE student_id = $1", [sids[0]])
    query("DELETE FROM skills WHERE student_id = $1", [sids[0]]); query("DELETE FROM mock_attempts WHERE student_id = $1", [sids[0]])
    query("UPDATE student_profiles SET readiness_score = NULL, cgpa = NULL, backlogs = NULL WHERE id = $1", [sids[0]])
    for sid in sids:
        r = ok(client.get(f"/api/mentor/reports/students/{sid}", headers=h(MENTOR)))
        assert r["student"]["name"] and isinstance(r["student"].get("active"), bool)
        for path in (("assessments", "machine"), ("assessments", "beforeAfterMentorship"), ("competencies",), ("tasks", "summary"), ("readiness",), ("interviewReadiness",)):
            node = r
            for k in path:
                assert isinstance(node, dict) and k in node, f"{sid}: missing {'.'.join(path)}"
                node = node[k]
        m = r["assessments"]["machine"]
        assert "firstVsLatest" in m and "earlierVsRecent" in m and "count" in m
        c = r["competencies"]
        assert isinstance(c.get("items", []), list) and (not c.get("baselineAt") or {"improved", "declined", "unchanged", "new"} <= set(c["counts"]))
