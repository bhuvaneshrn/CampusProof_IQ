"""Round-trip-optimised data access for the hottest endpoints (student dashboard, /auth/me).

On PostgreSQL each endpoint needs ONE database round trip (JSON aggregation in a single statement) instead of 5-13.
On the SQLite fallback the original per-table queries are used. BOTH paths feed the same builder, so the response shape
is identical to the original endpoints. Nothing here weakens authorisation: callers still use require_roles()/get_current_user.
"""
import json
from typing import Any, Callable, Dict, List, Optional

from fastapi import HTTPException

from .db import is_postgres, query_all, query_one, safe_json_parse

_MOCK_DRIVE_COLS = "id, title, target_role, company_name, min_cgpa, min_twelfth_pct, rounds_count, rounds_config_json, scheduled_date, academic_year, month_label, drive_category, organizer, registration_deadline, status"   # NOT the question banks (answer key + weight)

DASHBOARD_SQL = f"""
WITH sp AS (SELECT * FROM student_profiles WHERE user_id = $1)
SELECT
  (SELECT row_to_json(u) FROM (SELECT id, name, email, department FROM users WHERE id = $1) u) AS user_row,
  (SELECT row_to_json(sp) FROM sp) AS student_row,
  (SELECT row_to_json(c) FROM colleges c WHERE c.id = (SELECT college_id FROM sp)) AS college_row,
  (SELECT COALESCE(json_agg(x ORDER BY x.id DESC), '[]'::json) FROM skills x WHERE x.student_id = (SELECT id FROM sp)) AS skills,
  (SELECT COALESCE(json_agg(x ORDER BY x.id DESC), '[]'::json) FROM learning_tasks x WHERE x.student_id = (SELECT id FROM sp)) AS tasks,
  (SELECT COALESCE(json_agg(x ORDER BY x.id DESC), '[]'::json) FROM evidence_items x WHERE x.student_id = (SELECT id FROM sp)) AS evidence,
  (SELECT COALESCE(json_agg(t ORDER BY t.drive_date ASC, t.id ASC), '[]'::json) FROM (
      SELECT d.*, p.min_cgpa, p.max_backlogs, p.allowed_branches_json, p.min_verified_skills, p.version AS policy_version
      FROM drives d LEFT JOIN eligibility_policies p ON p.id = d.eligibility_policy_id
      WHERE d.college_id = (SELECT college_id FROM sp) AND d.status = 'approved') t) AS drives,
  (SELECT COALESCE(json_agg(t ORDER BY t.id DESC), '[]'::json) FROM (
      SELECT da.*, d.company_name, d.role_title, d.drive_date, d.room, d.package_lpa
      FROM drive_applications da JOIN drives d ON d.id = da.drive_id WHERE da.student_id = (SELECT id FROM sp)) t) AS applications,
  (SELECT COALESCE(json_agg(x ORDER BY x.id DESC), '[]'::json) FROM appeals x WHERE x.student_id = (SELECT id FROM sp)) AS appeals,
  (SELECT COALESCE(json_agg(x ORDER BY x.id DESC), '[]'::json) FROM mock_attempts x WHERE x.student_id = (SELECT id FROM sp)) AS mock_attempts,
  (SELECT COALESCE(json_agg(x ORDER BY x.id DESC), '[]'::json) FROM (
      SELECT {_MOCK_DRIVE_COLS} FROM mock_drives WHERE college_id = (SELECT college_id FROM sp)) x) AS mock_drives,
  (SELECT COALESCE(json_agg(x.mock_drive_id), '[]'::json) FROM mock_registrations x WHERE x.student_id = (SELECT id FROM sp)) AS mock_reg_ids
"""

ME_SQL = """
SELECT
  (SELECT row_to_json(x) FROM (SELECT id, name, email, role, college_id, university_id, department, status, mfa_enabled, phone, created_at
                               FROM users WHERE id = $1) x) AS user_row,
  (SELECT row_to_json(c) FROM (SELECT id, name, code, city, tier FROM colleges
                               WHERE id = (SELECT college_id FROM users WHERE id = $1)) c) AS college_row,
  (SELECT COALESCE(json_agg(n ORDER BY n.id DESC), '[]'::json) FROM (SELECT * FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 20) n) AS notifications
"""


def _j(v):
    return json.loads(v) if isinstance(v, str) else v


def _legacy_dashboard_parts(user_id: int) -> Optional[Dict[str, Any]]:
    student = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [user_id])
    if not student:
        return None
    sid, cid = student["id"], student["college_id"]
    return {
        "user_row": query_one("SELECT id, name, email, department FROM users WHERE id = $1", [user_id]),
        "student_row": student,
        "college_row": query_one("SELECT * FROM colleges WHERE id = $1", [cid]),
        "skills": query_all("SELECT * FROM skills WHERE student_id = $1 ORDER BY id DESC", [sid]),
        "tasks": query_all("SELECT * FROM learning_tasks WHERE student_id = $1 ORDER BY id DESC", [sid]),
        "evidence": query_all("SELECT * FROM evidence_items WHERE student_id = $1 ORDER BY id DESC", [sid]),
        "drives": query_all(
            """SELECT d.*, p.min_cgpa, p.max_backlogs, p.allowed_branches_json, p.min_verified_skills, p.version AS policy_version
               FROM drives d LEFT JOIN eligibility_policies p ON p.id = d.eligibility_policy_id
               WHERE d.college_id = $1 AND d.status = 'approved' ORDER BY d.drive_date ASC, d.id ASC""", [cid]),
        "applications": query_all(
            """SELECT da.*, d.company_name, d.role_title, d.drive_date, d.room, d.package_lpa
               FROM drive_applications da JOIN drives d ON d.id = da.drive_id WHERE da.student_id = $1 ORDER BY da.id DESC""", [sid]),
        "appeals": query_all("SELECT * FROM appeals WHERE student_id = $1 ORDER BY id DESC", [sid]),
        "mock_attempts": query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [sid]),
        "mock_drives": query_all(f"SELECT {_MOCK_DRIVE_COLS} FROM mock_drives WHERE college_id = $1 ORDER BY id DESC", [cid]),
        "mock_reg_ids": [r["mock_drive_id"] for r in query_all("SELECT mock_drive_id FROM mock_registrations WHERE student_id = $1", [sid])],
    }


def build_dashboard(p: Dict[str, Any], role_catalog: dict) -> dict:
    """Response builder - same keys/values as the original student_dashboard(), with canonical consistency."""
    from .services.consistency import (
        compute_canonical_readiness,
        compute_drive_status,
        compute_learning_gaps,
        effective_github_status,
        get_effective_mock_result,
    )
    from .routes.files_routes import file_available

    user, student, college = p["user_row"], p["student_row"], p["college_row"]
    skills, tasks, evidence, drives = p["skills"], p["tasks"], p["evidence"], p["drives"]
    applications, appeals, mock_attempts, mock_drives = p["applications"], p["appeals"], p["mock_attempts"], p["mock_drives"]
    reg_set = set(p["mock_reg_ids"])

    verified_count = sum(1 for s in skills if s.get("state") == "Verified")
    evidence_linked_count = sum(1 for s in skills if s.get("state") == "Evidence-linked")
    verified_evidence_count = sum(1 for e in evidence if e.get("status") == "Verified")
    expired_skills = [s for s in skills if s.get("state") == "Expired"]
    target_roles = safe_json_parse(student.get("target_roles_json"), ["Backend Developer"])
    pending_task = next((t for t in tasks if t.get("status") == "pending"), None)
    next_deadline = (pending_task or {}).get("due_date") or (drives[0].get("drive_date") if drives else None) or "2026-12-18"

    canonical_readiness = compute_canonical_readiness(student, skills, evidence, mock_attempts, persist=True)
    gap_info = compute_learning_gaps(student, skills, role_catalog)
    gh_status = effective_github_status(student, evidence)
    mock_elig = get_effective_mock_result(student["id"], mock_attempts)

    profile_out = {
        **student,
        "readiness_score": canonical_readiness,
        "github_connected": gh_status["connected"],
        "github_project_url": gh_status["projectUrl"] or student.get("github_project_url"),
        "targetRoles": target_roles,
        "generatedResume": safe_json_parse(student.get("generated_resume_json"), None),
        "consent": safe_json_parse(student.get("consent_json"), {}),
        "isMinor": bool(
            student.get("is_minor")
            or (safe_json_parse(student.get("consent_json"), {}) or {}).get("isMinor")
        ),
        "guardianConsentVerified": bool(
            student.get("guardian_consent_verified")
            or (safe_json_parse(student.get("consent_json"), {}) or {}).get("guardianConsent")
        ),
        "cameraProctoringAllowed": (
            not bool(
                student.get("is_minor")
                or (safe_json_parse(student.get("consent_json"), {}) or {}).get("isMinor")
            )
            or bool(
                student.get("guardian_consent_verified")
                or (safe_json_parse(student.get("consent_json"), {}) or {}).get("guardianConsent")
            )
        ),
    }

    return {
        "user": {"id": user["id"], "name": user["name"], "email": user["email"], "department": user.get("department")},
        "college": college,
        "profile": profile_out,
        "summary": {
            "readinessScore": canonical_readiness,
            "verifiedSkillsCount": verified_count,
            "evidenceLinkedSkillsCount": evidence_linked_count,
            "verifiedEvidenceCount": verified_evidence_count,
            "totalSkillsCount": len(skills),
            "openGapsCount": gap_info["openGapsCount"],
            "missingSkillsCount": gap_info["missingSkillsCount"],
            "weakEvidenceSkillsCount": gap_info["weakEvidenceSkillsCount"],
            "pendingTasksCount": sum(1 for t in tasks if t.get("status") != "completed"),
            "pendingAppealsCount": sum(1 for a in appeals if a.get("status") == "open"),
            "expiringSkillsCount": len(expired_skills),
            "nextDeadline": next_deadline,
        },
        "learningGaps": gap_info,
        "githubStatus": gh_status,
        "mockEligibility": mock_elig,
        "skills": skills,
        "tasks": tasks,
        "evidence": [
            {
                **e,
                "fileAvailable": file_available(e.get("file_url")),
                "linkedSkills": safe_json_parse(e.get("linked_skills_json"), []),
                "githubAnalysis": safe_json_parse(e.get("github_analysis_json"), None),
            }
            for e in evidence
        ],
        "drives": [
            {
                **d,
                "computedStatus": compute_drive_status(d),
                "mustHaveSkills": safe_json_parse(d.get("must_have_skills_json"), []),
                "preferredSkills": safe_json_parse(d.get("preferred_skills_json"), []),
            }
            for d in drives
        ],
        "recentInterviews": [a for a in applications if a.get("stage") in ("Interviewing", "Shortlisted", "Offered", "Joined")],
        "applications": [{**a, "ruleResults": safe_json_parse(a.get("rule_results_json"), [])} for a in applications],
        "appeals": appeals,
        "mockAttempts": [
            {
                **m,
                "weakTopics": safe_json_parse(m.get("weak_topics_json"), []),
                "reasonCodes": safe_json_parse(m.get("reason_codes_json"), []),
            }
            for m in mock_attempts
        ],
        "mockDrivesCount": len(mock_drives),
        "mockDrives": [
            {
                "id": d["id"],
                "title": d["title"],
                "target_role": d["target_role"],
                "roundsCount": d.get("rounds_count") or 3,
                "roundsConfig": safe_json_parse(d.get("rounds_config_json"), ["Aptitude", "Machine Test", "Interview"]),
                "scheduledDate": d.get("scheduled_date") or "2026-12-20",
                "academicYear": d.get("academic_year") or "2026-27",
                "monthLabel": d.get("month_label") or "2026-12",
                "driveCategory": d.get("drive_category") or "College Mock Drive",
                "organizer": d.get("organizer") or "T&P Cell",
                "registrationDeadline": d.get("registration_deadline") or d.get("scheduled_date") or "2026-12-19",
                "computedStatus": compute_drive_status({"drive_date": d.get("scheduled_date"), "status_override": d.get("status") if d.get("status") in ("completed", "ongoing", "upcoming") else None}),
                "isRegistered": d["id"] in reg_set,
            }
            for d in mock_drives
        ],
        "roleCatalog": role_catalog,
    }


def student_dashboard_data(user_id: int, role_catalog: dict) -> dict:
    if is_postgres():
        row = query_one(DASHBOARD_SQL, [user_id]) or {}
        parts = {k: _j(v) for k, v in row.items()}
        if not parts.get("student_row"):
            raise HTTPException(status_code=404, detail="Student profile not found.")
    else:
        parts = _legacy_dashboard_parts(user_id)
        if not parts:
            raise HTTPException(status_code=404, detail="Student profile not found.")
    return build_dashboard(parts, role_catalog)


def me_data(user_id: int) -> dict:
    if is_postgres():
        row = query_one(ME_SQL, [user_id]) or {}
        user, college, notifications = _j(row.get("user_row")), _j(row.get("college_row")), _j(row.get("notifications")) or []
    else:
        user = query_one("SELECT id, name, email, role, college_id, university_id, department, status, mfa_enabled, phone, created_at FROM users WHERE id = $1", [user_id])
        college = query_one("SELECT id, name, code, city, tier FROM colleges WHERE id = $1", [user["college_id"]]) if user and user.get("college_id") else None
        notifications = query_all("SELECT * FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 20", [user_id]) if user else []
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return {"user": {**user, "collegeId": user.get("college_id"), "universityId": user.get("university_id"),
                     "mfaEnabled": bool(user.get("mfa_enabled")), "college": college}, "notifications": notifications}