"""Browser compatibility: automated cross-browser test runs and what real users' browsers report.

Two sources feed the Main Admin "Browser Compatibility" page:
  * Automated runs. The Playwright suite (client/e2e) runs the same checks in Chrome, Edge, Firefox and WebKit (Safari's
    engine) on desktop, phone and tablet sizes, and uploads its results here (or a Main Admin imports the results file).
  * Real users. The portal reports which browser it runs in (one visit count per page load, aggregated per day) and any
    JavaScript errors it hits. These endpoints accept anonymous calls (errors on the sign-in page matter too), are rate
    limited per client, and store no personal data: messages are scrubbed of emails, tokens and URLs' query strings, and
    only the role and college of a signed-in user are kept.

Mount at prefix /api.
"""
import hashlib
import json
import re
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request

from ..auth import get_current_user, require_roles
from ..db import query, query_all, query_one, safe_json_parse
from ..services.audit import log_audit

router = APIRouter()
MAIN_ADMIN = require_roles("main_admin")

# The QA checklist each automated run covers. A test's area is the top-level describe() title in client/e2e.
AREAS = [
    "Login and authentication",
    "Dashboard loading",
    "Navigation and menus",
    "Forms and buttons",
    "Charts and reports",
    "File uploads and downloads",
    "Responsive layouts",
    "Browser console errors",
    "College branding",
]
# The browsers and screen sizes the platform supports; one Playwright project each (client/playwright.config.ts).
TARGETS = [
    {"project": "chrome", "label": "Google Chrome", "browser": "Chrome", "device": "desktop"},
    {"project": "edge", "label": "Microsoft Edge", "browser": "Edge", "device": "desktop"},
    {"project": "firefox", "label": "Mozilla Firefox", "browser": "Firefox", "device": "desktop"},
    {"project": "safari", "label": "Safari (WebKit)", "browser": "Safari", "device": "desktop"},
    {"project": "android-phone", "label": "Chrome on Android phone", "browser": "Chrome", "device": "mobile"},
    {"project": "iphone", "label": "Safari on iPhone", "browser": "Safari", "device": "mobile"},
    {"project": "ipad", "label": "Safari on iPad", "browser": "Safari", "device": "tablet"},
]
TARGET_BY_PROJECT = {t["project"]: t for t in TARGETS}
STATUSES = {"passed", "failed", "timedOut", "skipped", "interrupted", "flaky"}
FAILED = {"failed", "timedOut", "interrupted"}
DEVICES = {"desktop", "mobile", "tablet"}
ERROR_KINDS = {"error", "unhandledrejection", "console"}

MAX_RESULTS = 3000
MAX_ERROR_ROWS = 5000
KEEP_RUNS = 200
ERROR_RETENTION_DAYS = 90
VISIT_RETENTION_DAYS = 180


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds")


def _text(value: Any, limit: int) -> str:
    return str(value if value is not None else "").replace("\x00", "")[:limit]


# ------------------------------------------------------------------------------------------ privacy
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(\.[\w-]+)+")
_JWT = re.compile(r"\beyJ[\w-]+\.[\w-]+\.[\w-]+")
_LONG_TOKEN = re.compile(r"\b[A-Za-z0-9_-]{32,}\b")
_QUERY = re.compile(r"(https?://[^\s?#'\"]+|/[^\s?#'\"]*)\?[^\s#'\"]*")
_DIGITS = re.compile(r"\d+")


def scrub(text: str) -> str:
    """Remove what could identify a person or grant access from a browser error message."""
    text = _JWT.sub("[token]", text)
    text = _EMAIL.sub("[email]", text)
    text = _QUERY.sub(lambda m: m.group(1) + "?[query]", text)
    return _LONG_TOKEN.sub("[id]", text)


def _page(path: Any) -> str:
    """Only the path of the page, never its query string or fragment."""
    path = _text(path, 300).split("?")[0].split("#")[0]
    return scrub(path) if path.startswith("/") else ""


_LINE_COL = re.compile(r"(:\d+(?::\d+)?)$")


def _source(value: Any) -> str:
    """Script location as path:line:col, without the origin or query string."""
    src = _text(value, 300)
    m = _LINE_COL.search(src)
    position = m.group(1) if m else ""
    src = src[: m.start()] if m else src
    return re.sub(r"^https?://[^/]+", "", scrub(src)) + position


def fingerprint(kind: str, message: str, source: str) -> str:
    # Numbers (ids, line counts, timings) vary between occurrences of the same error; group them together.
    # The script's query string (cache busting) and line numbers change between builds; the file name does not.
    script = _LINE_COL.sub("", source).split("?")[0]
    basis = f"{kind}|{_DIGITS.sub('N', message)}|{script}"
    return hashlib.sha1(basis.encode()).hexdigest()


# ------------------------------------------------------------------------------------------ user agents
def parse_user_agent(ua: str, device_hint: Optional[str] = None) -> Dict[str, str]:
    """Browser family, major version, OS and device type from a User-Agent string. Order matters: Edge and Opera
    contain "Chrome", Chrome contains "Safari", and iOS browsers all run on WebKit but name themselves differently."""
    ua = ua or ""
    browser, version = "Other", ""
    for name, pattern in (
        ("Edge", r"Edg(?:e|A|iOS)?/(\d+)"),
        ("Opera", r"OPR/(\d+)"),
        ("Samsung Internet", r"SamsungBrowser/(\d+)"),
        ("Firefox", r"(?:Firefox|FxiOS)/(\d+)"),
        ("Chrome", r"(?:Chrome|CriOS)/(\d+)"),
        ("Safari", r"Version/(\d+)[\d.]* (?:Mobile/\w+ )?Safari/"),
    ):
        m = re.search(pattern, ua)
        if m:
            browser, version = name, m.group(1)
            break
    if browser == "Other" and "Safari/" in ua and "Mac OS X" in ua:
        browser = "Safari"
    if "Windows" in ua:
        os_name = "Windows"
    elif "iPhone" in ua or "iPad" in ua or "iPod" in ua:
        os_name = "iOS"
    elif "Android" in ua:
        os_name = "Android"
    elif "Mac OS X" in ua:
        os_name = "macOS"
    elif "CrOS" in ua:
        os_name = "ChromeOS"
    elif "Linux" in ua:
        os_name = "Linux"
    else:
        os_name = "Other"
    if "iPad" in ua or ("Android" in ua and "Mobile" not in ua):
        device = "tablet"
    elif "Mobi" in ua or "iPhone" in ua:
        device = "mobile"
    else:
        device = "desktop"
    # iPadOS Safari reports itself as desktop macOS; the page detects the touch screen and says so.
    if device_hint in DEVICES and device == "desktop":
        device = device_hint
        if device == "tablet" and os_name == "macOS":
            os_name = "iPadOS"
    return {"browser": browser, "version": version, "os": os_name, "device": device}


# ------------------------------------------------------------------------------------------ rate limiting
class _RateLimiter:
    """Sliding-window limit per client, in process. Telemetry is best effort, so a restart forgetting counts is fine."""

    def __init__(self, limit: int, window: float):
        self.limit, self.window = limit, window
        self.hits: Dict[str, deque] = defaultdict(deque)
        self.lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self.lock:
            q = self.hits[key]
            while q and now - q[0] > self.window:
                q.popleft()
            if len(q) >= self.limit:
                return False
            q.append(now)
            if len(self.hits) > 10000:  # drop idle clients so the table cannot grow without bound
                for k in [k for k, v in self.hits.items() if not v or now - v[-1] > self.window][:5000]:
                    del self.hits[k]
            return True


_visit_limit = _RateLimiter(30, 60)
_error_limit = _RateLimiter(20, 60)


def _client_key(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _optional_user(request: Request) -> Optional[dict]:
    if not request.headers.get("authorization"):
        return None
    try:
        return get_current_user(request)
    except HTTPException:
        return None


# ------------------------------------------------------------------------------------------ telemetry (any visitor)
@router.post("/telemetry/visit", status_code=204)
def record_visit(body: Dict[str, Any], request: Request):
    if not _visit_limit.allow(_client_key(request)):
        return None
    info = parse_user_agent(request.headers.get("user-agent", ""), body.get("device"))
    query(
        """INSERT INTO client_browser_daily (day, browser, major, os, device, visits) VALUES ($1, $2, $3, $4, $5, 1)
           ON CONFLICT (day, browser, major, os, device) DO UPDATE SET visits = client_browser_daily.visits + 1""",
        [_now().date().isoformat(), info["browser"], info["version"], info["os"], info["device"]],
    )
    return None


_error_rows = {"count": 0, "checked": 0.0}


def _error_table_full() -> bool:
    if time.monotonic() - _error_rows["checked"] > 60:
        _error_rows["count"] = int((query_one("SELECT COUNT(*) AS n FROM client_errors") or {}).get("n") or 0)
        _error_rows["checked"] = time.monotonic()
    return _error_rows["count"] >= MAX_ERROR_ROWS


@router.post("/telemetry/errors", status_code=204)
def record_errors(body: Dict[str, Any], request: Request):
    if not _error_limit.allow(_client_key(request)):
        return None
    errors = body.get("errors")
    if not isinstance(errors, list):
        raise HTTPException(status_code=400, detail="errors must be a list.")
    user = _optional_user(request)
    info = parse_user_agent(request.headers.get("user-agent", ""), body.get("device"))
    now = _iso(_now())
    full = _error_table_full()
    for item in errors[:10]:
        if not isinstance(item, dict):
            continue
        kind = item.get("kind") if item.get("kind") in ERROR_KINDS else "error"
        message = scrub(_text(item.get("message"), 500)).strip()
        if not message:
            continue
        source = _source(item.get("source"))
        fp = fingerprint(kind, message, source)
        params = [fp, info["browser"], kind, message, source, _page(item.get("page")), info["version"], info["os"],
                  info["device"], (user or {}).get("role"), (user or {}).get("collegeId"), now]
        if full and not query_one("SELECT 1 FROM client_errors WHERE fingerprint = $1 AND browser = $2", [fp, info["browser"]]):
            continue  # at capacity: keep counting known errors, accept no new ones until old ones expire
        query(
            """INSERT INTO client_errors (fingerprint, browser, kind, message, source, page, browser_version, os, device,
                                          role, college_id, occurrences, first_seen, last_seen)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12, $12)
               ON CONFLICT (fingerprint, browser) DO UPDATE SET
                 occurrences = client_errors.occurrences + 1, last_seen = excluded.last_seen,
                 browser_version = excluded.browser_version, os = excluded.os, device = excluded.device,
                 page = excluded.page, resolved_at = NULL""",
            params,
        )
    return None


# ------------------------------------------------------------------------------------------ automated runs
def _clean_result(raw: Any) -> Optional[dict]:
    if not isinstance(raw, dict):
        return None
    status = raw.get("status")
    if status not in STATUSES:
        return None
    project = _text(raw.get("project"), 60)
    target = TARGET_BY_PROJECT.get(project, {})
    console = raw.get("consoleErrors") if isinstance(raw.get("consoleErrors"), list) else []
    return {
        "project": project,
        "browser": _text(raw.get("browser") or target.get("browser") or project, 60),
        "browserVersion": _text(raw.get("browserVersion"), 40),
        "device": raw.get("device") if raw.get("device") in DEVICES else target.get("device", "desktop"),
        "area": _text(raw.get("area"), 80) or "Other",
        "title": _text(raw.get("title"), 300),
        "status": status,
        "durationMs": _ms(raw.get("durationMs")),
        "error": scrub(_text(raw.get("error"), 2000)),
        "consoleErrors": [scrub(_text(c, 500)) for c in console[:20]],
    }


def _ms(value: Any) -> int:
    try:
        return max(0, min(int(float(value)), 24 * 3600 * 1000))
    except (TypeError, ValueError):
        return 0


def _summary(results: List[dict]) -> dict:
    counts = {"passed": 0, "failed": 0, "skipped": 0, "flaky": 0}
    for r in results:
        key = "failed" if r["status"] in FAILED else r["status"]
        counts[key] += 1
    return {"total": len(results), **counts}


def build_matrix(results: List[dict]) -> List[dict]:
    """One row per browser target, one cell per QA area: passed, failed, partial (some failed), or not run."""
    rows: Dict[str, dict] = {}
    order = [t["project"] for t in TARGETS]
    for r in results:
        target = TARGET_BY_PROJECT.get(r["project"], {"label": r["project"] or r["browser"], "browser": r["browser"], "device": r["device"]})
        row = rows.setdefault(r["project"], {"project": r["project"], "label": target["label"], "browser": target["browser"],
                                             "device": target["device"], "browserVersion": r["browserVersion"], "cells": {}})
        row["browserVersion"] = row["browserVersion"] or r["browserVersion"]
        cell = row["cells"].setdefault(r["area"], {"passed": 0, "failed": 0, "skipped": 0, "flaky": 0, "tests": []})
        key = "failed" if r["status"] in FAILED else r["status"]
        cell[key] += 1
        cell["tests"].append({"title": r["title"], "status": r["status"], "durationMs": r["durationMs"], "error": r["error"],
                              "consoleErrors": r["consoleErrors"]})
    for row in rows.values():
        for cell in row["cells"].values():
            ran = cell["passed"] + cell["failed"] + cell["flaky"]
            cell["status"] = ("not-run" if not ran else "failed" if cell["failed"] and not (cell["passed"] or cell["flaky"])
                              else "partial" if cell["failed"] else "flaky" if cell["flaky"] else "passed")
    return sorted(rows.values(), key=lambda r: order.index(r["project"]) if r["project"] in order else len(order))


def _run_out(row: dict, with_matrix: bool = False) -> dict:
    summary = safe_json_parse(row.get("summary_json"), {}) or {}
    out = {"id": row["id"], "source": row["source"], "commit": row.get("commit_sha"), "startedAt": row.get("started_at"),
           "finishedAt": row.get("finished_at"), "uploadedBy": row.get("uploaded_by_name"), **summary}
    if with_matrix:
        results = safe_json_parse(row.get("results_json"), []) or []
        out["matrix"] = build_matrix(results)
        out["projects"] = sorted({r["project"] for r in results})
    return out


@router.post("/main-admin/browser-checks/runs")
def upload_run(body: Dict[str, Any], current_user: dict = Depends(MAIN_ADMIN)):
    raw = body.get("results")
    if not isinstance(raw, list) or not raw:
        raise HTTPException(status_code=400, detail="results must be a non-empty list of test results.")
    if len(raw) > MAX_RESULTS:
        raise HTTPException(status_code=413, detail=f"A run may contain at most {MAX_RESULTS} results.")
    results = [r for r in (_clean_result(x) for x in raw) if r]
    if not results:
        raise HTTPException(status_code=400, detail="No valid test results: each needs a project, area, title and status.")
    summary = _summary(results)
    row = query(
        """INSERT INTO browser_check_runs (source, commit_sha, started_at, finished_at, summary_json, results_json,
                                           uploaded_by, uploaded_by_name, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id""",
        [_text(body.get("source") or "playwright", 40), _text(body.get("commit"), 64) or None, _text(body.get("startedAt"), 40) or None,
         _text(body.get("finishedAt"), 40) or _iso(_now()), json.dumps(summary), json.dumps(results), current_user["id"],
         current_user["name"], _iso(_now())],
    )
    run_id = row[0]["id"]
    query("DELETE FROM browser_check_runs WHERE id NOT IN (SELECT id FROM browser_check_runs ORDER BY id DESC LIMIT $1)", [KEEP_RUNS])
    log_audit("BROWSER_CHECK_RUN_UPLOADED", college_id=None, university_id=current_user.get("universityId"), actor_id=current_user["id"],
              actor_name=current_user["name"], actor_role=current_user["role"], target_type="browser_check_run", target_id=str(run_id),
              details={**summary, "commit": body.get("commit"), "skippedInvalid": len(raw) - len(results)})
    return {"id": run_id, **summary, "skippedInvalid": len(raw) - len(results)}


@router.get("/main-admin/browser-checks/runs/{run_id}")
def get_run(run_id: int, current_user: dict = Depends(MAIN_ADMIN)):
    row = query_one("SELECT * FROM browser_check_runs WHERE id = $1", [run_id])
    if not row:
        raise HTTPException(status_code=404, detail="Run not found.")
    return _run_out(row, with_matrix=True)


def _prune() -> None:
    now = _now()
    query("DELETE FROM client_errors WHERE last_seen < $1", [_iso(now - timedelta(days=ERROR_RETENTION_DAYS))])
    query("DELETE FROM client_browser_daily WHERE day < $1", [(now - timedelta(days=VISIT_RETENTION_DAYS)).date().isoformat()])


@router.get("/main-admin/browser-checks")
def overview(days: int = 30, current_user: dict = Depends(MAIN_ADMIN)):
    days = max(1, min(int(days), VISIT_RETENTION_DAYS))
    _prune()
    since_day = (_now() - timedelta(days=days - 1)).date().isoformat()
    since = _iso(_now() - timedelta(days=days))

    latest = query_one("SELECT * FROM browser_check_runs ORDER BY id DESC LIMIT 1")
    runs = query_all("SELECT id, source, commit_sha, started_at, finished_at, summary_json, uploaded_by_name FROM browser_check_runs "
                     "ORDER BY id DESC LIMIT 20")

    visits = query_all("SELECT browser, major, os, device, SUM(visits) AS visits FROM client_browser_daily WHERE day >= $1 "
                       "GROUP BY browser, major, os, device", [since_day])
    total = sum(int(v["visits"]) for v in visits)
    by_browser: Dict[str, dict] = {}
    for v in visits:
        b = by_browser.setdefault(v["browser"], {"browser": v["browser"], "visits": 0, "versions": defaultdict(int),
                                                 "devices": defaultdict(int), "os": defaultdict(int)})
        n = int(v["visits"])
        b["visits"] += n
        b["versions"][v["major"] or "?"] += n
        b["devices"][v["device"]] += n
        b["os"][v["os"]] += n

    errors = query_all(
        "SELECT * FROM client_errors WHERE last_seen >= $1 ORDER BY (CASE WHEN resolved_at IS NULL THEN 0 ELSE 1 END), last_seen DESC LIMIT 100",
        [since])
    error_counts: Dict[str, int] = defaultdict(int)
    for e in errors:
        if not e.get("resolved_at"):
            error_counts[e["browser"]] += int(e["occurrences"])
    browsers = []
    for b in sorted(by_browser.values(), key=lambda x: -x["visits"]):
        browsers.append({
            "browser": b["browser"], "visits": b["visits"], "share": round(100 * b["visits"] / total, 1) if total else 0,
            "versions": sorted(({"version": k, "visits": n} for k, n in b["versions"].items()), key=lambda x: -x["visits"])[:5],
            "devices": dict(b["devices"]), "os": dict(b["os"]), "openErrors": error_counts.get(b["browser"], 0),
        })

    return {
        "areas": AREAS,
        "targets": TARGETS,
        "latestRun": _run_out(latest, with_matrix=True) if latest else None,
        "runs": [_run_out(r) for r in runs],
        "realUsers": {"days": days, "totalVisits": total, "browsers": browsers},
        "errors": [{
            "id": e["id"], "kind": e["kind"], "message": e["message"], "source": e["source"], "page": e["page"],
            "browser": e["browser"], "browserVersion": e["browser_version"], "os": e["os"], "device": e["device"],
            "role": e["role"], "collegeId": e["college_id"], "occurrences": int(e["occurrences"]), "firstSeen": e["first_seen"],
            "lastSeen": e["last_seen"], "resolvedAt": e.get("resolved_at"),
        } for e in errors],
    }


@router.post("/main-admin/browser-checks/errors/{error_id}/resolve")
def resolve_error(error_id: int, current_user: dict = Depends(MAIN_ADMIN)):
    """Marks a reported error as fixed. It reopens by itself if any browser reports it again."""
    row = query_one("SELECT id, message, browser FROM client_errors WHERE id = $1", [error_id])
    if not row:
        raise HTTPException(status_code=404, detail="Error report not found.")
    query("UPDATE client_errors SET resolved_at = $1 WHERE id = $2", [_iso(_now()), error_id])
    log_audit("BROWSER_ERROR_RESOLVED", college_id=None, university_id=current_user.get("universityId"), actor_id=current_user["id"],
              actor_name=current_user["name"], actor_role=current_user["role"], target_type="client_error", target_id=str(error_id),
              details={"browser": row["browser"], "message": row["message"][:200]})
    return {"ok": True}
