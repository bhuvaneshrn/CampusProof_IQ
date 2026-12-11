"""Is a college ready to go live, and how far is a university's rollout? (ED-25). Read-only; counts and names of what is missing.

Stages: not_started -> configuring -> pilot_ready (every required step done) -> rollout_ready (pilot_ready plus mentor and
department coverage). The checks are the same for every college so a university can compare them.
"""
import json
from typing import Any, Dict, List

from ..db import query_all, query_one
from . import keysep
from .audit import verify_chain


def _n(sql: str, params: List[Any]) -> int:
    return int((query_one(sql, params) or {}).get("n") or 0)


def college_readiness(college_id: int) -> Dict[str, Any]:
    c = query_one("SELECT * FROM colleges WHERE id = $1", [college_id]) or {}
    checks: List[Dict[str, Any]] = []

    def add(key, label, ok, detail, action, required=True):
        checks.append({"key": key, "label": label, "ok": bool(ok), "detail": detail, "action": None if ok else action, "required": required})

    users = {r["role"]: r["n"] for r in query_all("SELECT role, COUNT(*) AS n FROM users WHERE college_id = $1 AND status = 'active' GROUP BY role", [college_id])}
    add("admin", "A college administrator can sign in", users.get("college_admin", 0) >= 1, f"{users.get('college_admin', 0)} active", "Create a College Admin account.")
    add("officer", "A placement officer can sign in", users.get("tnp_officer", 0) >= 1, f"{users.get('tnp_officer', 0)} active", "Create a Placement Officer account.")
    branding = json.loads(c.get("branding_json") or "{}") if c.get("branding_json") else {}
    add("branding", "College branding is set", bool(branding), "Colours or logo saved" if branding else "Default branding", "Set colours and logo in College Settings.", required=False)
    depts = query_all("SELECT id, code, coordinator_user_id, status FROM departments WHERE college_id = $1", [college_id])
    live = [d for d in depts if (d.get("status") or "active") == "active"]
    add("departments", "Departments are defined", len(live) >= 1, f"{len(live)} active", "Add the departments that take part in placements.")
    covered = [d for d in live if d.get("coordinator_user_id") or users.get("dept_coordinator", 0)]
    add("coordinators", "Every department has a coordinator", bool(live) and len(covered) == len(live), f"{len(covered)} of {len(live)}", "Assign a coordinator to each department.", required=False)
    add("year", "An academic year is open", _n("SELECT COUNT(*) AS n FROM academic_years WHERE college_id = $1 AND status = 'active'", [college_id]) >= 1, "", "Open an academic year.")
    add("batches", "Batches exist for the placing cohort", _n("SELECT COUNT(*) AS n FROM academic_batches WHERE college_id = $1 AND status = 'active'", [college_id]) >= 1, "", "Create batches for each department.")
    students = _n("SELECT COUNT(*) AS n FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status = 'active'", [college_id])
    add("students", "Students are loaded", students >= 1, f"{students} active", "Add or import students.")
    add("policy", "An eligibility policy is published", _n("SELECT COUNT(*) AS n FROM eligibility_policies WHERE college_id = $1", [college_id]) >= 1, "", "Publish at least one eligibility policy.")
    mentors = _n("SELECT COUNT(*) AS n FROM mentors WHERE college_id = $1 AND status = 'active'", [college_id])
    allocated = _n("SELECT COUNT(DISTINCT student_id) AS n FROM mentor_allocations WHERE college_id = $1 AND status = 'active'", [college_id])
    add("mentors", "Mentors are active", mentors >= 1, f"{mentors} active", "Onboard mentors.", required=False)
    pct = round(allocated * 100 / students) if students else 0
    add("coverage", "At least 80% of students have a mentor", students > 0 and pct >= 80, f"{pct}% ({allocated} of {students})", "Allocate mentors to the remaining students.", required=False)
    chain = verify_chain(college_id)
    add("audit", "The audit trail verifies", chain["ok"], chain["message"], "Investigate the failed audit check before go-live.")
    add("signing", "Credential signing key is configured", bool(__import__("os").getenv("CREDENTIAL_SIGNING_KEY")), "Platform setting", "Set CREDENTIAL_SIGNING_KEY.", required=False)

    req = [x for x in checks if x["required"]]
    done_req = sum(1 for x in req if x["ok"])
    optional_ok = all(x["ok"] for x in checks if not x["required"] and x["key"] in ("coordinators", "mentors", "coverage"))
    if done_req == len(req):
        stage = "rollout_ready" if optional_ok else "pilot_ready"
    else:
        stage = "not_started" if done_req <= 1 else "configuring"
    return {"collegeId": college_id, "college": c.get("name"), "code": c.get("code"), "status": c.get("status"), "stage": stage,
            "requiredDone": done_req, "requiredTotal": len(req), "checks": checks,
            "nextSteps": [x["action"] for x in checks if x["required"] and not x["ok"]][:5]}


def university_rollout(university_id: int = None) -> Dict[str, Any]:
    rows = query_all("SELECT id FROM colleges" + (" WHERE university_id = $1" if university_id else "") + " ORDER BY id", [university_id] if university_id else [])
    colleges = [college_readiness(r["id"]) for r in rows]
    stages = ["not_started", "configuring", "pilot_ready", "rollout_ready"]
    return {"colleges": colleges, "byStage": {s: sum(1 for c in colleges if c["stage"] == s) for s in stages}, "keys": keysep.report()}
