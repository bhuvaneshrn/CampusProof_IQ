"""Canonical placement eligibility, readiness, skill-gap, mock-drive, and drive-status helpers.

Every portal (Student, T&P Officer, Dept Coordinator, College Admin, Recruiter) calls these
functions so KPIs, readiness scores, eligibility rules, and drive statuses never diverge.
"""

from . import explain
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from ..db import query, query_all, query_one, safe_json_parse


def current_month_labels(ref_date: Optional[datetime] = None) -> Tuple[str, str]:
    """Return (current_YYYY_MM, previous_YYYY_MM)."""
    now = ref_date or datetime.now(timezone.utc)
    cur_label = now.strftime("%Y-%m")
    year = now.year
    month = now.month - 1
    if month == 0:
        month = 12
        year -= 1
    prev_label = f"{year:04d}-{month:02d}"
    return cur_label, prev_label


def _attempt_month(attempt: dict) -> str:
    if attempt.get("month_label"):
        return str(attempt["month_label"])[:7]
    created = str(attempt.get("created_at") or "")
    if len(created) >= 7 and created[4] == "-":
        return created[:7]
    return datetime.now(timezone.utc).strftime("%Y-%m")


def _attempt_pct(attempt: dict) -> float:
    """An attempt's machine score as a percentage: the same figure the Mentor and Department Coordinator portals show.

    Only rounds that actually ran count (evaluations.machine_rounds). Counting coding_total's default of 30 on attempts
    that never had a coding round used to deflate readiness against what every other view showed for the same attempt.
    """
    from .evaluations import machine_overall

    return machine_overall(attempt)["pct"] or 0.0


def get_effective_mock_result(student_id: int, attempts: Optional[List[dict]] = None) -> Dict[str, Any]:
    """Eligibility rule:
    1. Use the current month's Mock Drive result if available.
    2. Otherwise fall back to the previous month's Mock Drive result.
    """
    if attempts is None:
        attempts = query_all(
            "SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC",
            [student_id],
        )
    cur_m, prev_m = current_month_labels()
    cur_attempts = [a for a in attempts if _attempt_month(a) == cur_m]
    prev_attempts = [a for a in attempts if _attempt_month(a) == prev_m]

    chosen = None
    source_month = None
    if cur_attempts:
        chosen = max(cur_attempts, key=_attempt_pct)
        source_month = f"current ({cur_m})"
    elif prev_attempts:
        chosen = max(prev_attempts, key=_attempt_pct)
        source_month = f"previous ({prev_m})"

    if not chosen:
        return {
            "available": False,
            "percentage": 0.0,
            "rawScore": 0,
            "rawTotal": 70,
            "sourceMonth": "none",
            "attemptId": None,
        }

    from .evaluations import machine_overall

    overall = machine_overall(chosen)
    return {
        "available": True,
        "percentage": _attempt_pct(chosen),
        "rawScore": overall["score"],
        "rawTotal": overall["total"],
        "sourceMonth": source_month,
        "attemptId": chosen.get("id"),
    }


def compute_drive_status(drive: dict, today_str: Optional[str] = None) -> str:
    """Compute accurate status ('completed', 'ongoing', 'upcoming') from drive_date and registration_deadline."""
    override = (drive.get("status_override") or "").strip().lower()
    if override in ("completed", "ongoing", "upcoming"):
        return override
    today = today_str or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    drive_date = str(drive.get("drive_date") or drive.get("scheduled_date") or "")[:10]
    if not drive_date:
        return "upcoming"
    if drive_date < today:
        return "completed"
    if drive_date == today:
        return "ongoing"
    return "upcoming"


GITHUB_REPO_TYPES = ("github_repo", "GitHub Repo")


def _is_github_repo(e: dict) -> bool:
    return e.get("type") in GITHUB_REPO_TYPES or (e.get("type") != "github_profile" and "github.com" in str(e.get("source_url") or "").lower())


def effective_github_status(student: dict, evidence: List[dict], checks: Optional[List[dict]] = None) -> Dict[str, Any]:
    """GitHub status, with account connection, repository linking and authorised verification kept apart.

    - accountConnected: the student linked a GitHub account (username, or an analysed github_profile record).
    - repositories / repoLinked: repositories submitted as evidence (a link only; nothing is verified by linking).
    - verifiedRepo: a mentor/officer verified a repository (evidence status Verified, or a github_verifications decision).
    - connected: kept for existing callers and the readiness formula: any GitHub link (account or repository).
    """
    gh_user = (student.get("github_username") or "").strip()
    gh_proj = (student.get("github_project_url") or "").strip()
    profile_ev = next((e for e in evidence if e.get("type") == "github_profile"), None)
    repos = [e for e in evidence if _is_github_repo(e)]
    checks = checks or []
    verified_urls = {str(c.get("repo_url") or "").rstrip("/").lower() for c in checks if c.get("decision") == "Verified"}
    repo_out = []
    for e in repos:
        url = str(e.get("source_url") or "")
        verified = e.get("status") == "Verified" or (url and url.rstrip("/").lower() in verified_urls)
        repo_out.append({"evidenceId": e.get("id"), "title": e.get("title"), "url": url or None, "status": e.get("status") or "Pending",
                         "verified": bool(verified), "verifiedBy": e.get("verified_by"), "verifierNote": e.get("verifier_note"),
                         "submittedAt": str(e.get("created_at") or "") or None})
    account_connected = bool(gh_user or profile_ev)
    last_sync = None
    if profile_ev:
        analysis = safe_json_parse(profile_ev.get("github_analysis_json"), {}) or {}
        last_sync = analysis.get("analyzedAt") or analysis.get("fetchedAt") or str(profile_ev.get("updated_at") or profile_ev.get("created_at") or "") or None
    return {
        "connected": bool(student.get("github_connected") or gh_user or gh_proj or repos),
        "accountConnected": account_connected,
        "username": gh_user or None,
        "lastSyncAt": last_sync,
        "repoLinked": bool(repos or gh_proj),
        "repositories": repo_out,
        "verifiedRepo": any(r["verified"] for r in repo_out) or bool(verified_urls),
        "verifiedRepoCount": sum(1 for r in repo_out if r["verified"]),
        "pendingRepoCount": sum(1 for r in repo_out if not r["verified"] and r["status"] in ("Pending", "Needs Info")),
        "projectUrl": gh_proj or (repos[0].get("source_url") if repos else None),
    }


GAP_DEFINITION = ("Open learning gaps = missing target-role skills + weak-evidence skills. A required skill is weak-evidence when "
                  "it is only self-declared (Claimed), has expired, or its evidence confidence is below 75%. Skills awaiting "
                  "verification with confidence of 75% or more, and verified skills, are not gaps.")
GAP_CATEGORY_LABELS = {"verified": "Verified", "awaiting_verification": "Awaiting verification", "weak_evidence": "Weak evidence",
                       "expired": "Expired (weak evidence)", "missing": "Missing"}


def _gap_item(req: str, sk: Optional[dict], must: bool) -> Dict[str, Any]:
    base = {"skill": req, "requirement": "Must-have" if must else "Preferred"}
    if not sk:
        return {**base, "category": "missing", "isGap": True, "skillId": None, "state": None, "confidence": None,
                "reason": "No skill record or evidence for this target-role requirement yet."}
    state, conf = sk.get("state"), int(sk.get("confidence") or 0)
    out = {**base, "skillId": sk.get("id"), "state": state, "confidence": conf, "proficiency": sk.get("proficiency_level")}
    if state == "Verified":
        return {**out, "category": "verified", "isGap": False,
                "reason": f"Verified by {sk.get('verified_by') or 'an authorised reviewer'}" + (f" on {sk['verified_at']}" if sk.get("verified_at") else "") + "."}
    if state == "Expired":
        return {**out, "category": "expired", "isGap": True,
                "reason": f"Verification expired{(' on ' + str(sk['expires_at'])) if sk.get('expires_at') else ''}; submit fresh evidence and request re-verification."}
    if state == "Claimed":
        return {**out, "category": "weak_evidence", "isGap": True, "reason": "Self-declared only: no evidence has been linked to it yet."}
    if conf < 75:
        return {**out, "category": "weak_evidence", "isGap": True,
                "reason": f"Evidence confidence is {conf}% (below the 75% threshold): add stronger evidence such as a project, test or attestation."}
    return {**out, "category": "awaiting_verification", "isGap": False,
            "reason": f"Evidence confidence {conf}%: waiting for a mentor or officer to verify it."}


def compute_learning_gaps(
    student: dict,
    skills: List[dict],
    role_catalog: dict,
    target_role: Optional[str] = None,
) -> Dict[str, Any]:
    """Canonical gap definition (every view uses this; see GAP_DEFINITION):
    Open Learning Gaps = Missing Target-Role Skills + Weak-Evidence Skills (Claimed, Expired, or confidence < 75).
    Each required skill is counted once (case-insensitive), so the counts are unique-skill counts.
    """
    target_roles = safe_json_parse(student.get("target_roles_json"), ["Backend Developer"]) or ["Backend Developer"]
    primary_role = target_role or (target_roles[0] if target_roles else "Backend Developer")
    reqs = role_catalog.get(primary_role) or {"mustHave": ["Python", "SQL", "REST APIs", "Git"], "preferred": ["Docker", "React"]}
    must = {str(x).lower() for x in reqs.get("mustHave") or []}
    required_all: List[str] = []
    seen = set()
    for s in (reqs.get("mustHave") or []) + (reqs.get("preferred") or []):
        if s.lower() not in seen:
            seen.add(s.lower())
            required_all.append(s)

    skill_by_name = {str(s.get("name") or "").strip().lower(): s for s in skills}
    items = [_gap_item(req, skill_by_name.get(req.lower()), req.lower() in must) for req in required_all]
    missing_skills = [i["skill"] for i in items if i["category"] == "missing"]
    weak_evidence_skills = [i["skill"] for i in items if i["category"] in ("weak_evidence", "expired")]

    return {
        "targetRole": primary_role,
        "requiredCount": len(required_all),
        "items": items,
        "missingSkills": missing_skills,
        "weakEvidenceSkills": weak_evidence_skills,
        "expiredSkills": [i["skill"] for i in items if i["category"] == "expired"],
        "awaitingVerificationSkills": [i["skill"] for i in items if i["category"] == "awaiting_verification"],
        "verifiedSkills": [i["skill"] for i in items if i["category"] == "verified"],
        "missingSkillsCount": len(missing_skills),
        "weakEvidenceSkillsCount": len(weak_evidence_skills),
        "openGapsCount": len(missing_skills) + len(weak_evidence_skills),
        "categoryLabels": GAP_CATEGORY_LABELS,
        "definition": "Missing target-role skills + weak-evidence skills (Claimed, Expired, or confidence < 75%)",
        "definitionLong": GAP_DEFINITION,
    }


READINESS_FORMULA = [
    {"key": "skills", "label": "Verified & evidence-linked skills", "weight": 35,
     "rule": "Verified skill = 1 unit, evidence-linked skill = 0.65 unit; 6 units earn the full 35 points."},
    {"key": "academic", "label": "Academic standing", "weight": 25,
     "rule": "CGPA / 10 x 25, minus 6 points per active backlog."},
    {"key": "mock", "label": "Mock drive performance", "weight": 25,
     "rule": "Best machine-scored mock result of the current month (previous month if none this month) x 25; 10 points when there is no recent result."},
    {"key": "evidence", "label": "Verified evidence & GitHub", "weight": 15,
     "rule": "Each verified evidence item = 1 unit, a linked GitHub account or repository = 1 unit; 3 units earn the full 15 points."},
]


def readiness_breakdown(student: dict, skills: List[dict], evidence: List[dict], mock_attempts: List[dict]) -> Dict[str, Any]:
    """The canonical readiness score with each component, its inputs and the rule that produced it."""
    verified_skills = sum(1 for s in skills if s.get("state") == "Verified")
    linked_skills = sum(1 for s in skills if s.get("state") == "Evidence-linked")
    skill_units = min(6.0, verified_skills + 0.65 * linked_skills)
    skill_score = (skill_units / 6.0) * 35.0

    cgpa = max(0.0, min(10.0, float(student.get("cgpa") or 0)))
    backlogs = max(0, int(student.get("backlogs") or 0))
    academic_score = max(0.0, (cgpa / 10.0) * 25.0 - backlogs * 6.0)

    mock_eff = get_effective_mock_result(student["id"], mock_attempts)
    mock_score = (mock_eff["percentage"] / 100.0) * 25.0 if mock_eff["available"] else 10.0

    verified_ev = sum(1 for e in evidence if e.get("status") == "Verified")
    gh = effective_github_status(student, evidence)
    ev_units = min(3.0, verified_ev + (1.0 if gh["connected"] else 0.0))
    ev_score = (ev_units / 3.0) * 15.0

    total = max(0, min(100, round(skill_score + academic_score + mock_score + ev_score)))
    inputs = {
        "skills": f"{verified_skills} verified, {linked_skills} evidence-linked",
        "academic": f"CGPA {cgpa:g}, {backlogs} active backlog(s)",
        "mock": (f"{mock_eff['percentage']}% ({mock_eff['sourceMonth']} month)" if mock_eff["available"] else "No mock result this month or last month"),
        "evidence": f"{verified_ev} verified evidence item(s); GitHub {'linked' if gh['connected'] else 'not linked'}",
    }
    scores = {"skills": skill_score, "academic": academic_score, "mock": mock_score, "evidence": ev_score}
    components = [{**f, "points": round(scores[f["key"]], 1), "input": inputs[f["key"]]} for f in READINESS_FORMULA]
    exact = sum(scores.values())
    return {
        "score": total,
        "components": components,
        "mock": mock_eff,
        "reconciliation": {"sumOfComponents": round(sum(c["points"] for c in components), 1), "exactSum": round(exact, 2), "score": total,
                           "reconciles": abs(exact - total) <= 0.5,
                           "note": "The score is the sum of the four component points, rounded to a whole number."},
        "explanation": explain.explanation(
            f"Your readiness is {total}/100: " + ", ".join(f"{c['label'].split(' &')[0].lower()} {c['points']}/{c['weight']}" for c in components) + ".",
            [explain.factor(c["label"], f"{c['points']} of {c['weight']} points", c["input"]) for c in components],
            explain.confidence(0.9 if mock_eff["available"] else 0.7, "data"), "rule", ["skills ledger", "CGPA and backlogs", "mock drives", "evidence"]),
    }


def compute_canonical_readiness(
    student: dict,
    skills: List[dict],
    evidence: List[dict],
    mock_attempts: List[dict],
    persist: bool = False,
) -> int:
    """Single canonical readiness formula used across all dashboards and modals (READINESS_FORMULA):
      - 35% Officer-Verified & Evidence-Linked Skills (Verified=1.0, Evidence-linked=0.65; target 6 skills)
      - 25% Academic Standing (CGPA / 10, penalized by 6 pts per active backlog)
      - 25% Effective Mock Drive Performance (current month or previous month fallback)
      - 15% Verified Evidence & GitHub link (verified evidence count + a linked GitHub account or repository)
    """
    b = readiness_breakdown(student, skills, evidence, mock_attempts)
    total = b["score"]
    if persist and student.get("id") and total != student.get("readiness_score"):
        previous = student.get("readiness_score")
        query("UPDATE student_profiles SET readiness_score = $1 WHERE id = $2", [total, student["id"]])
        student["readiness_score"] = total
        from .progress import record_readiness_change  # history for the mentor's progress comparisons

        record_readiness_change(student["id"], previous, total, {c["key"]: c["points"] for c in b["components"]})
    return total


def evaluate_student_eligibility(
    student: dict,
    drive: dict,
    policy: Optional[dict],
    skills: List[dict],
    mock_attempts: Optional[List[dict]] = None,
    mock_override: Optional[dict] = None,
) -> Dict[str, Any]:
    """Consistent eligibility evaluation including current/previous month Mock Drive rule.
    mock_override replays a stored decision: it supplies the mock result that was used then instead of reading today's attempts."""
    _today = datetime.now(timezone.utc).date().isoformat()
    verified_skills = [s["name"].lower() for s in skills if s.get("state") == "Verified" and (not s.get("expires_at") or str(s["expires_at"])[:10] >= _today)]
    must_have = safe_json_parse(drive.get("must_have_skills_json"), []) or []
    mock_eff = mock_override if mock_override is not None else get_effective_mock_result(student["id"], mock_attempts)

    rule_results = []
    if policy:
        branches = safe_json_parse(policy.get("allowed_branches_json"), []) or []
        rule_results.append({
            "rule": f"CGPA >= {policy['min_cgpa']}",
            "actual": str(student.get("cgpa") or 0),
            "passed": float(student.get("cgpa") or 0) >= float(policy["min_cgpa"]),
        })
        rule_results.append({
            "rule": f"Backlogs <= {policy['max_backlogs']}",
            "actual": str(student.get("backlogs") or 0),
            "passed": int(student.get("backlogs") or 0) <= int(policy["max_backlogs"]),
        })
        rule_results.append({
            "rule": "Allowed Branch",
            "actual": str(student.get("branch") or ""),
            "passed": (not branches) or (student.get("branch") in branches),
        })
        rule_results.append({
            "rule": f"Officer-Verified Skills >= {policy['min_verified_skills']}",
            "actual": str(len(verified_skills)),
            "passed": len(verified_skills) >= int(policy["min_verified_skills"]),
        })
        min_ready = float(policy.get("min_readiness") or 0)
        if min_ready > 0:
            ready = float(student.get("readiness_score") or 0)
            rule_results.append({
                "rule": f"Readiness Score >= {min_ready:g}",
                "actual": f"{ready:g}",
                "passed": ready >= min_ready,
            })
        min_mock = float(policy.get("min_mock_score") or 0)
        if min_mock > 0:
            rule_results.append({
                "rule": f"Mock Drive Score >= {min_mock}% (Current/Prev Month)",
                "actual": f"{mock_eff['percentage']}% ({mock_eff['sourceMonth']})" if mock_eff["available"] else "No recent attempt",
                "passed": mock_eff["available"] and mock_eff["percentage"] >= min_mock,
            })

    for req_sk in must_have:
        has_ver = req_sk.lower() in verified_skills
        rule_results.append({
            "rule": f"Must-Have: {req_sk} (Verified)",
            "actual": "Verified" if has_ver else "Missing / Unverified",
            "passed": has_ver,
        })

    eligible = all(r["passed"] for r in rule_results)
    return {
        "eligible": eligible,
        "ruleResults": rule_results,
        "policyVersion": (policy or {}).get("version") or "v1.0",
        "mockEligibility": mock_eff,
        # exact inputs the rules were evaluated against, so the decision can be reproduced and audited later
        "inputSnapshot": {
            "cgpa": student.get("cgpa"), "backlogs": student.get("backlogs"), "branch": student.get("branch"),
            "readinessScore": student.get("readiness_score"), "verifiedSkills": sorted(verified_skills),
            "mockPct": mock_eff.get("percentage") if mock_eff.get("available") else None, "mockSource": mock_eff.get("sourceMonth"),
            "policyId": (policy or {}).get("id"), "policyVersion": (policy or {}).get("version") or "v1.0",
            "driveId": drive.get("id"), "jdVersion": drive.get("jd_version"), "mustHave": must_have,
        },
    }
