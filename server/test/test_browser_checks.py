"""Browser compatibility endpoints, against the real app on a seeded SQLite database."""
from test_admin_ops import MAIN, STUDENT, VPP_ADMIN, app_env, headers  # noqa: F401  (app_env is a fixture)

CHROME_WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"
EDGE_WIN = CHROME_WIN + " Edg/141.0.0.0"
FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0"
SAFARI_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15"
SAFARI_IPHONE = ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
                 "Version/18.4 Mobile/15E148 Safari/604.1")
CHROME_IOS = ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
              "CriOS/141.0.0.0 Mobile/15E148 Safari/604.1")
ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"


def test_user_agent_parsing(app_env):
    from app.routes.browser_checks_routes import parse_user_agent as p
    assert p(CHROME_WIN) == {"browser": "Chrome", "version": "141", "os": "Windows", "device": "desktop"}
    assert p(EDGE_WIN)["browser"] == "Edge"
    assert p(FIREFOX)["browser"] == "Firefox"
    assert p(SAFARI_MAC) == {"browser": "Safari", "version": "18", "os": "macOS", "device": "desktop"}
    assert p(SAFARI_IPHONE) == {"browser": "Safari", "version": "18", "os": "iOS", "device": "mobile"}
    assert p(CHROME_IOS)["browser"] == "Chrome" and p(CHROME_IOS)["device"] == "mobile"
    assert p(ANDROID_TABLET)["device"] == "tablet"
    # iPadOS Safari presents a desktop Mac UA; the page's touch hint corrects it.
    assert p(SAFARI_MAC, "tablet") == {"browser": "Safari", "version": "18", "os": "iPadOS", "device": "tablet"}
    # A hint cannot turn a phone into a desktop.
    assert p(SAFARI_IPHONE, "desktop")["device"] == "mobile"


def test_scrub_removes_personal_data(app_env):
    from app.routes.browser_checks_routes import scrub
    out = scrub("Failed for student01@example.test at https://x.io/api/files/a.pdf?sig=abc&exp=1 "
                "token eyJhbGciOiJIUzI1NiJ9.eyJpZCI6MX0.c2lnbmF0dXJl key 0123456789abcdef0123456789abcdef0")
    assert "student01" not in out and "sig=abc" not in out and "eyJ" not in out and "0123456789abcdef" not in out
    assert "https://x.io/api/files/a.pdf?[query]" in out


def test_visits_aggregate_by_browser_and_device(app_env):
    for ua in (CHROME_WIN, CHROME_WIN, EDGE_WIN, SAFARI_IPHONE):
        assert app_env.post("/api/telemetry/visit", json={}, headers={"User-Agent": ua}).status_code == 204
    data = app_env.get("/api/main-admin/browser-checks", headers=headers(MAIN)).json()
    by = {b["browser"]: b for b in data["realUsers"]["browsers"]}
    assert data["realUsers"]["totalVisits"] == 4
    assert by["Chrome"]["visits"] == 2 and by["Chrome"]["share"] == 50.0
    assert by["Safari"]["devices"] == {"mobile": 1}
    assert by["Edge"]["versions"] == [{"version": "141", "visits": 1}]


def test_errors_are_grouped_scrubbed_attributed_and_reopen(app_env):
    student = headers(STUDENT)
    for line in (10, 11):  # same error, different line numbers: one group
        app_env.post("/api/telemetry/errors", headers={**student, "User-Agent": FIREFOX}, json={"errors": [{
            "kind": "error", "message": "TypeError: x is undefined for user student01@example.test",
            "source": f"http://localhost:5173/_next/static/chunks/app.js?v=9:{line}:4", "page": "/portal?token=abc#x"}]})
    data = app_env.get("/api/main-admin/browser-checks", headers=headers(MAIN)).json()
    [err] = data["errors"]
    assert err["occurrences"] == 2 and err["browser"] == "Firefox"
    assert "student01" not in err["message"] and "[email]" in err["message"]
    assert err["source"] == "/_next/static/chunks/app.js?[query]:10:4"
    assert err["page"] == "/portal"
    assert err["role"] == "student" and err["collegeId"] is not None

    assert app_env.post(f"/api/main-admin/browser-checks/errors/{err['id']}/resolve", headers=headers(MAIN)).status_code == 200
    resolved = app_env.get("/api/main-admin/browser-checks", headers=headers(MAIN)).json()["errors"][0]
    assert resolved["resolvedAt"]
    app_env.post("/api/telemetry/errors", headers={"User-Agent": FIREFOX}, json={"errors": [{
        "kind": "error", "message": "TypeError: x is undefined for user someone@else.io", "source": "/_next/static/chunks/app.js:99:1"}]})
    reopened = app_env.get("/api/main-admin/browser-checks", headers=headers(MAIN)).json()["errors"][0]
    assert reopened["resolvedAt"] is None and reopened["occurrences"] == 3


def test_anonymous_error_reports_are_accepted_but_bounded(app_env):
    many = [{"message": f"boom {i}", "kind": "console"} for i in range(50)]
    assert app_env.post("/api/telemetry/errors", json={"errors": many}).status_code == 204
    data = app_env.get("/api/main-admin/browser-checks", headers=headers(MAIN)).json()
    assert len(data["errors"]) == 1  # numbers are normalised: "boom N", one group
    assert data["errors"][0]["occurrences"] == 10  # at most 10 per request
    assert app_env.post("/api/telemetry/errors", json={"errors": "nope"}).status_code == 400


def _result(project, area, status, title="t", **extra):
    return {"project": project, "area": area, "title": title, "status": status, "durationMs": 1234.5, **extra}


def test_run_upload_builds_browser_by_area_matrix(app_env):
    run = {"commit": "abc1234", "results": [
        _result("chrome", "Login and authentication", "passed", browserVersion="141.0"),
        _result("chrome", "Charts and reports", "passed"),
        _result("firefox", "Login and authentication", "passed"),
        _result("firefox", "Charts and reports", "failed", title="chart", error="expected svg, token eyJa.eyJb.sig"),
        _result("firefox", "Charts and reports", "passed", title="chart 2"),
        _result("safari", "Responsive layouts", "failed", consoleErrors=["ReferenceError: foo"]),
        _result("iphone", "Responsive layouts", "flaky"),
        _result("edge", "Dashboard loading", "skipped"),
        {"project": "chrome", "area": "x", "title": "bad", "status": "exploded"},
    ]}
    assert app_env.post("/api/main-admin/browser-checks/runs", json=run, headers=headers(VPP_ADMIN)).status_code == 403
    resp = app_env.post("/api/main-admin/browser-checks/runs", json=run, headers=headers(MAIN))
    assert resp.status_code == 200, resp.text
    assert {"total": 8, "passed": 4, "failed": 2, "flaky": 1, "skipped": 1, "skippedInvalid": 1}.items() <= resp.json().items()

    latest = app_env.get("/api/main-admin/browser-checks", headers=headers(MAIN)).json()["latestRun"]
    assert latest["commit"] == "abc1234" and latest["uploadedBy"]
    rows = {r["project"]: r for r in latest["matrix"]}
    assert [r["project"] for r in latest["matrix"]] == ["chrome", "edge", "firefox", "safari", "iphone"]  # supported-target order
    assert rows["chrome"]["label"] == "Google Chrome" and rows["chrome"]["browserVersion"] == "141.0"
    assert rows["firefox"]["cells"]["Charts and reports"]["status"] == "partial"
    assert rows["safari"]["cells"]["Responsive layouts"]["status"] == "failed"
    assert rows["safari"]["cells"]["Responsive layouts"]["tests"][0]["consoleErrors"] == ["ReferenceError: foo"]
    assert rows["iphone"]["cells"]["Responsive layouts"]["status"] == "flaky"
    assert rows["edge"]["cells"]["Dashboard loading"]["status"] == "not-run"
    assert "eyJ" not in rows["firefox"]["cells"]["Charts and reports"]["tests"][0]["error"]

    detail = app_env.get(f"/api/main-admin/browser-checks/runs/{latest['id']}", headers=headers(MAIN)).json()
    assert detail["matrix"] == latest["matrix"]
    audit = app_env.get("/api/main-admin/audit?action=BROWSER_CHECK_RUN_UPLOADED", headers=headers(MAIN))
    assert audit.status_code == 200 and "BROWSER_CHECK_RUN_UPLOADED" in audit.text


def test_run_upload_rejects_bad_payloads(app_env):
    h = headers(MAIN)
    assert app_env.post("/api/main-admin/browser-checks/runs", json={"results": []}, headers=h).status_code == 400
    assert app_env.post("/api/main-admin/browser-checks/runs", json={"results": [{"status": "nope"}]}, headers=h).status_code == 400
    too_many = {"results": [_result("chrome", "a", "passed")] * 3001}
    assert app_env.post("/api/main-admin/browser-checks/runs", json=too_many, headers=h).status_code == 413


def test_overview_is_main_admin_only(app_env):
    assert app_env.get("/api/main-admin/browser-checks", headers=headers(VPP_ADMIN)).status_code == 403
    assert app_env.get("/api/main-admin/browser-checks").status_code == 401
