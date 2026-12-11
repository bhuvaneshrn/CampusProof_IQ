"""Versioned, configurable eligibility policies (ED-11).

A policy is never edited in place. Revising it adds a new row in the same lineage (policy_key) and marks the old row superseded,
so a decision that cites a policy row can always be re-evaluated against the rules that applied at the time.

Rules a policy can set: minimum CGPA, maximum backlogs, allowed branches (empty = every branch), minimum officer-verified skills,
minimum mock-drive score and minimum readiness score. A value of 0 for the last two switches that rule off.
"""
import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException

from ..db import query, query_all, query_one, safe_json_parse
from . import consistency
from .audit import log_audit

NOTE_MIN = 5
FLIP_LIMIT = 50


def _num(body: Dict[str, Any], key: str, default, lo: float, hi: float, whole: bool = False, label: Optional[str] = None):
    raw = body.get(key)
    if raw is None or raw == "":
        return default
    try:
        v = float(raw)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"{label or key} must be a number.")
    if not (lo <= v <= hi):
        raise HTTPException(status_code=400, detail=f"{label or key} must be between {lo:g} and {hi:g}.")
    return int(v) if whole else v


def clean(body: Dict[str, Any], base: Optional[dict] = None) -> Dict[str, Any]:
    """Validated rule values; anything not supplied keeps the value of the policy being revised, or the documented default."""
    b = base or {}
    branches = body.get("allowedBranches", None)
    if branches is None:
        branches = safe_json_parse(b.get("allowed_branches_json"), []) if b else []
    if not isinstance(branches, list) or not all(isinstance(x, str) and x.strip() for x in branches):
        raise HTTPException(status_code=400, detail="allowedBranches must be a list of branch codes (empty means every branch).")
    return {
        "min_cgpa": _num(body, "minCgpa", b.get("min_cgpa", 6.5) if b else 6.5, 0, 10, label="Minimum CGPA"),
        "max_backlogs": _num(body, "maxBacklogs", b.get("max_backlogs", 0) if b else 0, 0, 50, True, "Maximum backlogs"),
        "min_verified_skills": _num(body, "minVerifiedSkills", b.get("min_verified_skills", 2) if b else 2, 0, 50, True, "Minimum verified skills"),
        "min_mock_score": _num(body, "minMockScore", b.get("min_mock_score", 0) if b else 0, 0, 100, True, "Minimum mock score"),
        "min_readiness": _num(body, "minReadiness", b.get("min_readiness", 0) if b else 0, 0, 100, True, "Minimum readiness"),
        "allowed_branches": [x.strip() for x in branches],
    }


def view(row: Optional[dict]) -> Optional[Dict[str, Any]]:
    """API shape. The snake_case keys the older screens read are kept so they do not render blanks."""
    if not row:
        return None
    n = int(row.get("version_no") or 1)
    branches = safe_json_parse(row.get("allowed_branches_json"), []) or []
    return {
        **row, "company_name": row.get("name"), "min_readiness": int(row.get("min_readiness") or 0), "allowedBranches": branches,
        "policyKey": row.get("policy_key") or row["id"], "versionNo": n, "versionLabel": row.get("version") or f"v{n}",
        "status": row.get("status") or "active", "isCurrent": (row.get("status") or "active") == "active",
        "rules": {"minCgpa": row.get("min_cgpa"), "maxBacklogs": row.get("max_backlogs"), "allowedBranches": branches,
                  "minVerifiedSkills": row.get("min_verified_skills"), "minMockScore": row.get("min_mock_score"), "minReadiness": int(row.get("min_readiness") or 0)},
    }


def _own(row: Optional[dict], college_id: int) -> dict:
    if not row or (row.get("college_id") != college_id and not row.get("is_university_policy")):
        raise HTTPException(status_code=404, detail="Policy not found.")
    return row


def get(policy_id: int, college_id: int) -> dict:
    return _own(query_one("SELECT * FROM eligibility_policies WHERE id = $1", [policy_id]), college_id)


def current_of(row: dict) -> dict:
    """The active version in this policy's lineage."""
    key = row.get("policy_key") or row["id"]
    cur = query_one("SELECT * FROM eligibility_policies WHERE COALESCE(policy_key, id) = $1 AND COALESCE(status,'active') = 'active' ORDER BY version_no DESC, id DESC LIMIT 1", [key])
    return cur or row


def list_for(college_id: int, include_superseded: bool = True) -> List[Dict[str, Any]]:
    rows = query_all("SELECT * FROM eligibility_policies WHERE college_id = $1 ORDER BY COALESCE(policy_key, id) DESC, version_no DESC, id DESC", [college_id])
    return [view(r) for r in rows if include_superseded or (r.get("status") or "active") == "active"]


def history(policy_id: int, college_id: int) -> List[Dict[str, Any]]:
    row = get(policy_id, college_id)
    key = row.get("policy_key") or row["id"]
    return [view(r) for r in query_all("SELECT * FROM eligibility_policies WHERE COALESCE(policy_key, id) = $1 ORDER BY version_no ASC, id ASC", [key])]


def _audit(action: str, user: dict, college_id: int, row: dict, details: dict):
    log_audit(action, college_id=college_id, actor_id=user["id"], actor_name=user["name"], actor_role=user["role"], target_type="eligibility_policy",
              target_id=str(row["id"]), policy_version=row.get("version"), details=details)


def create(college_id: int, user: dict, body: Dict[str, Any]) -> Dict[str, Any]:
    name = str(body.get("name") or body.get("companyName") or body.get("policyName") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Policy name is required.")
    if len(name) > 120:
        raise HTTPException(status_code=400, detail="Policy name must be 120 characters or fewer.")
    v = clean(body)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    row = query_one(
        """INSERT INTO eligibility_policies (college_id, name, version, version_no, status, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills,
           min_mock_score, min_readiness, effective_date, updated_by, created_by) VALUES ($1,$2,'v1',1,'active',$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *""",
        [college_id, name, v["min_cgpa"], v["max_backlogs"], json.dumps(v["allowed_branches"]), v["min_verified_skills"], v["min_mock_score"], v["min_readiness"],
         str(body.get("effectiveDate") or now)[:10], user["name"], user["id"]])
    query("UPDATE eligibility_policies SET policy_key = id WHERE id = $1", [row["id"]])
    row = query_one("SELECT * FROM eligibility_policies WHERE id = $1", [row["id"]])
    _audit("ELIGIBILITY_POLICY_CREATED", user, college_id, row, {"name": name, "rules": view(row)["rules"]})
    return view(row)


def revise(policy_id: int, college_id: int, user: dict, body: Dict[str, Any]) -> Dict[str, Any]:
    old = get(policy_id, college_id)
    if old.get("is_university_policy") and user["role"] not in ("university_admin", "main_admin"):
        raise HTTPException(status_code=403, detail="University-level policies are read-only for College Admins.")
    if (old.get("status") or "active") != "active":
        cur = current_of(old)
        raise HTTPException(status_code=409, detail=f"That version was already replaced by {cur.get('version')}. Revise the current version instead (policy id {cur['id']}).")
    note = str(body.get("changeNote") or body.get("reason") or "").strip()
    if len(note) < NOTE_MIN:
        raise HTTPException(status_code=400, detail=f"Say why the policy is changing (at least {NOTE_MIN} characters). It is kept with the version.")
    v = clean(body, old)
    name = str(body.get("name") or body.get("companyName") or old["name"]).strip()
    before = view(old)["rules"]
    n = int(old.get("version_no") or 1) + 1
    now = datetime.now(timezone.utc)
    row = query_one(
        """INSERT INTO eligibility_policies (college_id, name, version, version_no, status, policy_key, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills,
           min_mock_score, min_readiness, effective_date, updated_by, created_by, change_note, is_university_policy, acknowledged)
           VALUES ($1,$2,$3,$4,'active',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *""",
        [old["college_id"], name, f"v{n}", n, old.get("policy_key") or old["id"], v["min_cgpa"], v["max_backlogs"], json.dumps(v["allowed_branches"]), v["min_verified_skills"],
         v["min_mock_score"], v["min_readiness"], str(body.get("effectiveDate") or now.strftime("%Y-%m-%d"))[:10], user["name"], user["id"], note,
         bool(old.get("is_university_policy")), bool(old.get("is_university_policy"))])
    query("UPDATE eligibility_policies SET status = 'superseded', superseded_at = $1 WHERE id = $2", [now.isoformat(), old["id"]])
    after = view(row)["rules"]
    _audit("ELIGIBILITY_POLICY_REVISED", user, college_id, row, {"name": name, "previousPolicyId": old["id"], "previousVersion": old.get("version"), "newVersion": row["version"],
                                                             "before": before, "after": after, "changed": sorted(k for k in after if after[k] != before[k]), "reason": note})
    return view(row)


# ---- effects of a proposed rule set ---------------------------------------------------------------------------------

def _fake_policy(v: Dict[str, Any]) -> dict:
    return {"id": None, "version": "proposed", "min_cgpa": v["min_cgpa"], "max_backlogs": v["max_backlogs"], "allowed_branches_json": json.dumps(v["allowed_branches"]),
            "min_verified_skills": v["min_verified_skills"], "min_mock_score": v["min_mock_score"], "min_readiness": v["min_readiness"]}


def preview(college_id: int, body: Dict[str, Any]) -> Dict[str, Any]:
    """Who becomes eligible or ineligible if these rules replace the current ones. Nothing is saved."""
    base = get(int(body["policyId"]), college_id) if body.get("policyId") else None
    base = current_of(base) if base else None
    proposed = clean(body, base)
    cur_policy = base if base else None
    students = query_all("SELECT sp.*, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status = 'active'", [college_id])
    skills: Dict[int, list] = {}
    for k in query_all("SELECT * FROM skills WHERE college_id = $1", [college_id]):
        skills.setdefault(k["student_id"], []).append(k)
    attempts: Dict[int, list] = {}
    for a in query_all("SELECT ma.* FROM mock_attempts ma JOIN student_profiles sp ON sp.id = ma.student_id WHERE sp.college_id = $1 ORDER BY ma.id DESC", [college_id]):
        attempts.setdefault(a["student_id"], []).append(a)
    flips, now_ok, new_ok = [], 0, 0
    for s in students:
        sk, at = skills.get(s["id"], []), attempts.get(s["id"], [])
        after = consistency.evaluate_student_eligibility(s, {}, _fake_policy(proposed), sk, at)
        before = consistency.evaluate_student_eligibility(s, {}, cur_policy, sk, at) if cur_policy else None
        b_ok = before["eligible"] if before else None
        now_ok += 1 if b_ok else 0
        new_ok += 1 if after["eligible"] else 0
        if b_ok is not None and b_ok != after["eligible"]:
            flips.append({"studentId": s["id"], "name": s["name"], "from": b_ok, "to": after["eligible"],
                          "failedRules": [r["rule"] for r in after["ruleResults"] if not r["passed"]] if not after["eligible"] else []})
    return {"basedOn": view(base) and {"id": base["id"], "version": base.get("version"), "name": base.get("name")}, "proposedRules": {**{k: v for k, v in proposed.items() if k != "allowed_branches"}, "allowedBranches": proposed["allowed_branches"]},
            "students": len(students), "eligibleNow": now_ok if cur_policy else None, "eligibleAfter": new_ok,
            "becomeIneligible": [f for f in flips if not f["to"]][:FLIP_LIMIT], "becomeEligible": [f for f in flips if f["to"]][:FLIP_LIMIT],
            "note": "Evaluated on each student's current profile, verified skills and mock result. Drive-specific must-have skills are not included. Nothing was saved."}


# ---- reproducing a stored decision ----------------------------------------------------------------------------------

def _pairs(rules: list) -> list:
    return sorted((str(r.get("rule")), bool(r.get("passed"))) for r in rules or [])


def replay(decision_id: int, college_id: int) -> Dict[str, Any]:
    d = query_one("SELECT * FROM eligibility_decisions WHERE id = $1 AND college_id = $2", [decision_id, college_id])
    if not d:
        raise HTTPException(status_code=404, detail="Decision not found.")
    snap = safe_json_parse(d.get("input_snapshot_json"), None)
    stored_rules = safe_json_parse(d.get("rules_json"), []) or []
    base = {"decisionId": d["id"], "studentId": d["student_id"], "driveId": d["drive_id"], "driveKind": d["drive_kind"], "storedEligible": bool(d["eligible"]),
            "policyId": d.get("policy_id"), "recordedAt": d.get("created_at"), "inputSnapshot": snap, "storedRules": stored_rules}
    if not snap:
        return {**base, "reproducible": None, "reason": "This decision was recorded before input snapshots were kept, so it cannot be replayed."}
    pol = query_one("SELECT * FROM eligibility_policies WHERE id = $1", [d["policy_id"]]) if d.get("policy_id") else None
    if not pol:
        return {**base, "reproducible": None, "reason": "The decision did not use an eligibility policy, so only the must-have skills could apply."} if not d.get("policy_id") else {**base, "reproducible": None, "reason": "The policy version this decision used no longer exists."}
    student = {"id": d["student_id"], "cgpa": snap.get("cgpa"), "backlogs": snap.get("backlogs"), "branch": snap.get("branch"), "readiness_score": snap.get("readinessScore")}
    skills = [{"name": n, "state": "Verified", "expires_at": None} for n in snap.get("verifiedSkills") or []]
    mp = snap.get("mockPct")
    mock = {"available": mp is not None, "percentage": float(mp) if mp is not None else 0.0, "sourceMonth": snap.get("mockSource") or "none", "attemptId": d.get("mock_attempt_id")}
    out = consistency.evaluate_student_eligibility(student, {"must_have_skills_json": json.dumps(snap.get("mustHave") or [])}, pol, skills, None, mock_override=mock)
    same = out["eligible"] == bool(d["eligible"]) and _pairs(out["ruleResults"]) == _pairs(stored_rules)
    return {**base, "reproducible": same, "replayedEligible": out["eligible"], "replayedRules": out["ruleResults"], "policy": {"id": pol["id"], "version": pol.get("version"), "status": pol.get("status") or "active"},
            "reason": "Re-evaluating the saved inputs against the saved policy version gives the same result." if same else "Re-evaluating the saved inputs gives a different result. The policy row or the stored decision has been altered."}


def decisions(college_id: int, student_id: Optional[int] = None, drive_id: Optional[int] = None, limit: int = 100) -> List[Dict[str, Any]]:
    sql, params = "SELECT d.*, u.name AS student_name FROM eligibility_decisions d JOIN student_profiles sp ON sp.id = d.student_id JOIN users u ON u.id = sp.user_id WHERE d.college_id = $1", [college_id]
    if student_id:
        params.append(student_id); sql += f" AND d.student_id = ${len(params)}"
    if drive_id:
        params.append(drive_id); sql += f" AND d.drive_id = ${len(params)}"
    params.append(max(1, min(limit, 500)))
    rows = query_all(sql + f" ORDER BY d.id DESC LIMIT ${len(params)}", params)
    return [{"id": r["id"], "studentId": r["student_id"], "studentName": r["student_name"], "driveId": r["drive_id"], "driveKind": r["drive_kind"], "eligible": bool(r["eligible"]),
             "policyId": r.get("policy_id"), "trigger": r.get("trigger"), "at": r.get("created_at"), "hasSnapshot": bool(r.get("input_snapshot_json")),
             "failedRules": [x.get("rule") for x in (safe_json_parse(r.get("rules_json"), []) or []) if not x.get("passed")]} for r in rows]


# ---- moving a drive to a newer version ------------------------------------------------------------------------------

def adopt_latest(drive_id: int, college_id: int, user: dict, reason: str) -> Dict[str, Any]:
    reason = (reason or "").strip()
    if len(reason) < NOTE_MIN:
        raise HTTPException(status_code=400, detail=f"Say why the drive is moving to the newer version (at least {NOTE_MIN} characters).")
    drive = query_one("SELECT * FROM drives WHERE id = $1 AND college_id = $2", [drive_id, college_id])
    if not drive:
        raise HTTPException(status_code=404, detail="Drive not found.")
    if not drive.get("eligibility_policy_id"):
        raise HTTPException(status_code=409, detail="This drive has no eligibility policy attached.")
    if consistency.compute_drive_status(drive) == "completed":
        raise HTTPException(status_code=409, detail="This drive is finished. Its policy version is part of the record and is not changed.")
    old = get(int(drive["eligibility_policy_id"]), college_id)
    cur = current_of(old)
    if cur["id"] == old["id"]:
        return {"changed": False, "policy": view(old), "message": "The drive already uses the current version."}
    query("UPDATE drives SET eligibility_policy_id = $1 WHERE id = $2", [cur["id"], drive_id])
    registered = query_all("SELECT da.student_id, u.name FROM drive_applications da JOIN student_profiles sp ON sp.id = da.student_id JOIN users u ON u.id = sp.user_id WHERE da.drive_id = $1", [drive_id])
    skills_by: Dict[int, list] = {}
    for k in query_all("SELECT * FROM skills WHERE college_id = $1", [college_id]):
        skills_by.setdefault(k["student_id"], []).append(k)
    affected = []
    for r in registered:
        s = query_one("SELECT * FROM student_profiles WHERE id = $1", [r["student_id"]])
        res = consistency.evaluate_student_eligibility(s, drive, cur, skills_by.get(r["student_id"], []))
        if not res["eligible"]:
            affected.append({"studentId": r["student_id"], "name": r["name"], "failedRules": [x["rule"] for x in res["ruleResults"] if not x["passed"]]})
    log_audit("DRIVE_POLICY_VERSION_CHANGED", college_id=college_id, actor_id=user["id"], actor_name=user["name"], actor_role=user["role"], target_type="drive",
              target_id=str(drive_id), policy_version=cur.get("version"),
              details={"from": {"policyId": old["id"], "version": old.get("version")}, "to": {"policyId": cur["id"], "version": cur.get("version")}, "reason": reason,
                       "registeredStudentsNoLongerMeetingRules": len(affected)})
    return {"changed": True, "policy": view(cur), "registeredButNowFailing": affected,
            "message": "The drive now uses the current version. Existing registrations keep the version they were made under; the officer decides about anyone who no longer meets the rules."}
