"""Canonical placement eligibility, readiness, skill-gap, mock-drive, and drive-status helpers.

Every portal (Student, T&P Officer, Dept Coordinator, College Admin, Recruiter) calls these
functions so KPIs, readiness scores, eligibility rules, and drive statuses never diverge.
"""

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
    apt = float(attempt.get("aptitude_score") or 0)
    apt_t = float(attempt.get("aptitude_total") or 30) or 30.0
    mac = float(attempt.get("machine_score") or 0)
    mac_t = float(attempt.get("machine_total") or 20) or 20.0
    itv = float(attempt.get("interview_score") or 0)
    itv_t = float(attempt.get("interview_total") or 20) or 20.0
    cod = float(attempt.get("coding_score") or 0)
    cod_t = float(attempt.get("coding_total") or 0)
    total_scored = apt + mac + itv + cod
    total_max = apt_t + mac_t + itv_t + (cod_t if cod_t > 0 else 0.0)
    return round((total_scored / total_max) * 100, 1) if total_max > 0 else 0.0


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

    apt = int(chosen.get("aptitude_score") or 0)
    mac = int(chosen.get("machine_score") or 0)
    itv = int(chosen.get("interview_score") or 0)
    cod = int(chosen.get("coding_score") or 0)
    apt_t = int(chosen.get("aptitude_total") or 30)
    mac_t = int(chosen.get("machine_total") or 20)
    itv_t = int(chosen.get("interview_total") or 20)
    cod_t = int(chosen.get("coding_total") or 0)
    return {
        "available": True,
        "percentage": _attempt_pct(chosen),
        "rawScore": apt + mac + itv + cod,
        "rawTotal": apt_t + mac_t + itv_t + cod_t,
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


def effective_github_status(student: dict, evidence: List[dict]) -> Dict[str, Any]:
    """Ensure GitHub integration reflects verified/linked repos in My Projects as well as profile."""
    gh_user = (student.get("github_username") or "").strip()
    gh_proj = (student.get("github_project_url") or "").strip()
    repo_ev = next(
        (
            e for e in evidence
            if (e.get("type") == "GitHub Repo" or "github.com" in str(e.get("source_url") or "").lower())
        ),
        None,
    )
    connected = bool(student.get("github_connected") or gh_user or gh_proj or repo_ev)
    verified_repo = any(
        (e.get("type") == "GitHub Repo" or "github.com" in str(e.get("source_url") or "").lower())
        and e.get("status") == "Verified"
        for e in evidence
    )
    return {
        "connected": connected,
        "verifiedRepo": verified_repo,
        "projectUrl": gh_proj or (repo_ev.get("source_url") if repo_ev else None),
        "username": gh_user or None,
    }


def compute_learning_gaps(
    student: dict,
    skills: List[dict],
    role_catalog: dict,
) -> Dict[str, Any]:
    """Canonical gap definition:
    Open Learning Gaps = Missing Target-Role Skills + Weak-Evidence Skills (confidence < 75 or Claimed/Expired).
    """
    target_roles = safe_json_parse(student.get("target_roles_json"), ["Backend Developer"]) or ["Backend Developer"]
    primary_role = target_roles[0] if target_roles else "Backend Developer"
    reqs = role_catalog.get(primary_role) or {"mustHave": ["Python", "SQL", "REST APIs", "Git"], "preferred": ["Docker", "React"]}
    required_all = []
    for s in (reqs.get("mustHave") or []) + (reqs.get("preferred") or []):
        if s not in required_all:
            required_all.append(s)

    skill_by_name = {str(s.get("name") or "").strip().lower(): s for s in skills}
    missing_skills: List[str] = []
    weak_evidence_skills: List[str] = []

    for req in required_all:
        sk = skill_by_name.get(req.lower())
        if not sk:
            missing_skills.append(req)
        elif sk.get("state") in ("Claimed", "Expired") or (sk.get("confidence") or 0) < 75:
            weak_evidence_skills.append(req)

    return {
        "targetRole": primary_role,
        "missingSkills": missing_skills,
        "weakEvidenceSkills": weak_evidence_skills,
        "missingSkillsCount": len(missing_skills),
        "weakEvidenceSkillsCount": len(weak_evidence_skills),
        "openGapsCount": len(missing_skills) + len(weak_evidence_skills),
        "definition": "Missing target-role skills + weak-evidence skills (Claimed, Expired, or confidence < 75%)",
    }


def compute_canonical_readiness(
    student: dict,
    skills: List[dict],
    evidence: List[dict],
    mock_attempts: List[dict],
    persist: bool = False,
) -> int:
    """Single canonical readiness formula used across all dashboards and modals:
      - 35% Officer-Verified & Evidence-Linked Skills (Verified=1.0, Evidence-linked=0.65; target 6 skills)
      - 25% Academic Standing (CGPA / 10, penalized by 8 pts per active backlog)
      - 25% Effective Mock Drive Performance (current month or previous month fallback)
      - 15% Verified Evidence & GitHub Proof (verified evidence count + verified GitHub repo)
    """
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
    if persist and student.get("id") and total != student.get("readiness_score"):
        previous = student.get("readiness_score")
        query("UPDATE student_profiles SET readiness_score = $1 WHERE id = $2", [total, student["id"]])
        student["readiness_score"] = total
        from .progress import record_readiness_change  # history for the mentor's progress comparisons

        record_readiness_change(student["id"], previous, total, {
            "skills": round(skill_score, 1), "academic": round(academic_score, 1), "mock": round(mock_score, 1), "evidence": round(ev_score, 1)})
    return total


def evaluate_student_eligibility(
    student: dict,
    drive: dict,
    policy: Optional[dict],
    skills: List[dict],
    mock_attempts: Optional[List[dict]] = None,
) -> Dict[str, Any]:
    """Consistent eligibility evaluation including current/previous month Mock Drive rule."""
    verified_skills = [s["name"].lower() for s in skills if s.get("state") == "Verified"]
    must_have = safe_json_parse(drive.get("must_have_skills_json"), []) or []
    mock_eff = get_effective_mock_result(student["id"], mock_attempts)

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
    }
