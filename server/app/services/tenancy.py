"""Tenant integrity and the stricter silo option (ED-24).

`integrity_problems()` looks for rows that point at another college's row (e.g. an application whose student belongs to a
different college than the application). The application never writes such rows; this proves the data agrees, whatever the
code did in the past or a script did by hand. It reads only ids and counts.

Silo option: set TENANCY_SILO_COLLEGE_CODE (one college) or TENANCY_SILO_UNIVERSITY_CODE (one university) on a deployment that
has its own database. The service then refuses to start if the database holds anyone else's data, and refuses to create colleges
outside the silo. It is the operational complement to row-level checks: a separate database per institution, same code.
"""
import os
from typing import Any, Dict, List, Optional

from ..db import query_all, query_one

# (child table, child column, parent table): the child's college_id must equal the parent's.
PAIRS = [
    ("skills", "student_id", "student_profiles"), ("evidence_items", "student_id", "student_profiles"), ("learning_tasks", "student_id", "student_profiles"),
    ("mock_attempts", "student_id", "student_profiles"), ("mock_attempts", "mock_drive_id", "mock_drives"),
    ("mock_registrations", "student_id", "student_profiles"), ("mock_registrations", "mock_drive_id", "mock_drives"),
    ("drive_applications", "student_id", "student_profiles"), ("drive_applications", "drive_id", "drives"),
    ("appeals", "student_id", "student_profiles"), ("appeals", "drive_id", "drives"), ("ai_approvals", "student_id", "student_profiles"),
    ("mentor_requests", "student_id", "student_profiles"), ("recruiter_shortlists", "student_id", "student_profiles"),
    ("mock_interview_submissions", "student_id", "student_profiles"), ("mentor_allocations", "student_id", "student_profiles"),
    ("mentor_allocations", "mentor_id", "mentors"), ("credentials", "student_id", "student_profiles"),
    ("privacy_requests", "student_id", "student_profiles"), ("consent_events", "student_id", "student_profiles"),
    ("agent_actions", "student_id", "student_profiles"), ("student_profiles", "user_id", "users"), ("mentors", "user_id", "users"),
]


def silo() -> Dict[str, Optional[str]]:
    return {"collegeCode": (os.getenv("TENANCY_SILO_COLLEGE_CODE") or "").strip() or None,
            "universityCode": (os.getenv("TENANCY_SILO_UNIVERSITY_CODE") or "").strip() or None}


def silo_violations() -> List[str]:
    """Colleges (and platform-less users) in this database that are not inside the configured silo."""
    cfg = silo()
    out: List[str] = []
    if cfg["collegeCode"]:
        for c in query_all("SELECT id, code FROM colleges WHERE LOWER(code) <> LOWER($1)", [cfg["collegeCode"]]):
            out.append(f"college {c['code']} (#{c['id']}) is not the silo college {cfg['collegeCode']}")
    if cfg["universityCode"]:
        for c in query_all("SELECT c.id, c.code FROM colleges c LEFT JOIN universities u ON u.id = c.university_id WHERE u.id IS NULL OR LOWER(u.code) <> LOWER($1)", [cfg["universityCode"]]):
            out.append(f"college {c['code']} (#{c['id']}) is outside the silo university {cfg['universityCode']}")
        for u in query_all("SELECT id, code FROM universities WHERE LOWER(code) <> LOWER($1)", [cfg["universityCode"]]):
            out.append(f"university {u['code']} (#{u['id']}) is not the silo university {cfg['universityCode']}")
    return out


def outside_silo(university_id: Any = None, code: Optional[str] = None) -> Optional[str]:
    """Why a new college would break the silo, or None."""
    cfg = silo()
    if cfg["collegeCode"]:
        return f"This deployment is limited to college {cfg['collegeCode']}; another college needs its own deployment."
    if cfg["universityCode"]:
        u = query_one("SELECT code FROM universities WHERE id = $1", [university_id])
        if not u or (u.get("code") or "").lower() != cfg["universityCode"].lower():
            return f"This deployment is limited to university {cfg['universityCode']}."
    return None


def integrity_problems() -> List[Dict[str, Any]]:
    problems = []
    for child, col, parent in PAIRS:
        try:
            n = int((query_one(f"SELECT COUNT(*) AS n FROM {child} c JOIN {parent} p ON p.id = c.{col} "
                               f"WHERE c.college_id IS NOT NULL AND p.college_id IS NOT NULL AND c.college_id <> p.college_id") or {}).get("n") or 0)
        except Exception as err:          # a table or column this deployment does not have is reported, not hidden
            problems.append({"table": child, "column": col, "parent": parent, "rows": None, "error": str(err)[:200]})
            continue
        if n:
            problems.append({"table": child, "column": col, "parent": parent, "rows": n})
    return problems


def report() -> Dict[str, Any]:
    p = integrity_problems()
    return {"checks": len(PAIRS), "problems": p, "ok": not p, "silo": {**silo(), "violations": silo_violations()}}
