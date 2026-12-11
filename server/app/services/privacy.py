"""Student privacy lifecycle under the DPDP Act 2023: notice, consent, age, access, erasure, breach handling (ED-20).

This implements the mechanics. It is not legal advice: retention periods, deadlines and the lawful bases below are
institution settings (environment variables) that counsel must confirm; the defaults are conservative placeholders and
the notice says so.
"""
import json
import os
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..db import query, query_all, query_one, safe_json_parse

NOTICE_VERSION = "2026-12-1"
CONSENT_PURPOSES = ("githubReadOnly", "recruiterVisible", "aiProfiling")
MINOR_GATED = CONSENT_PURPOSES            # a minor needs verified guardian consent before any of these can be on
ADULT_AGE = 18


def _int_env(name: str, default: int) -> int:
    try:
        return max(1, int(os.getenv(name, "")))
    except ValueError:
        return default


def settings() -> Dict[str, int]:
    return {"coolingOffDays": _int_env("ERASURE_COOLING_OFF_DAYS", 7), "grievanceResponseDays": _int_env("GRIEVANCE_RESPONSE_DAYS", 30),
            "breachBoardHours": _int_env("BREACH_BOARD_DEADLINE_HOURS", 72), "closedAccountRetentionDays": _int_env("RETENTION_DAYS_AFTER_CLOSURE", 365)}


def now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def iso(dt: Optional[datetime] = None) -> str:
    return (dt or now()).isoformat()


def notice() -> Dict[str, Any]:
    cfg = settings()
    return {
        "version": NOTICE_VERSION,
        "controller": "Your college (the data fiduciary), using CampusProof IQ as its platform.",
        "legalReviewNote": "Retention periods and deadlines are set by your institution and shown here as configured. They have not been legally reviewed.",
        "purposes": [
            {"key": "profile", "label": "Running your placement profile", "data": ["name", "contact details", "academics", "skills", "evidence you upload", "mock results"],
             "basis": "Needed for the college's placement and training service you enrolled in", "consentKey": None, "optional": False,
             "retention": f"For the duration of your enrolment, then {cfg['closedAccountRetentionDays']} days after your account is closed, unless you ask for earlier erasure.",
             "sharedWith": ["your college's placement and mentoring staff"]},
            {"key": "githubReadOnly", "label": "Reading your public GitHub data", "data": ["GitHub username", "public repositories and languages"],
             "basis": "Your consent", "consentKey": "githubReadOnly", "optional": True,
             "retention": "Until you withdraw consent, after which fetched data is no longer refreshed.", "sharedWith": ["your college's staff"]},
            {"key": "aiProfiling", "label": "AI profiling of your skills", "data": ["resume text", "evidence descriptions"],
             "basis": "Your consent", "consentKey": "aiProfiling", "optional": True,
             "retention": "Outputs are advisory and kept with your profile. Withdrawing stops new AI profiling.", "sharedWith": ["AI service providers acting for the college"]},
            {"key": "recruiterVisible", "label": "Showing your profile to recruiters", "data": ["name", "branch", "CGPA", "verified skills", "projects", "mock summary"],
             "basis": "Your consent", "consentKey": "recruiterVisible", "optional": True,
             "retention": "Visible only while consent is on. Withdrawal removes you from recruiter search, lists and file access immediately.", "sharedWith": ["recruiters approved by your college"]},
            {"key": "audit", "label": "Audit and integrity records", "data": ["your name, ids and the actions taken on your record"],
             "basis": "Legitimate use: the college must be able to show who decided what (fairness, appeals, security)", "consentKey": None, "optional": False,
             "retention": "Audit entries are tamper-evident and cannot be edited, so they keep your name and ids after erasure. They contain no marks sheets, resumes or evidence files.",
             "sharedWith": ["college administrators and auditors"]},
        ],
        "rights": ["Access a copy of your data (Export)", "Correct inaccurate data (Correction request)", "Erase your data (Erasure request, with a cooling-off period)",
                   "Withdraw any consent at any time", "Make a complaint (Grievance request)"],
        "settings": cfg,
    }


# ------------------------------------------------------------------------------------------------ age and guardian
def age_on(dob: Optional[str], today: Optional[date] = None) -> Optional[int]:
    try:
        d = date.fromisoformat(str(dob)[:10])
    except (TypeError, ValueError):
        return None
    t = today or now().date()
    return t.year - d.year - ((t.month, t.day) < (d.month, d.day))


def guardian(student: dict) -> Dict[str, Any]:
    return safe_json_parse(student.get("guardian_json"), {}) or {}


def status_for(student: dict) -> Dict[str, Any]:
    age = age_on(student.get("date_of_birth"))
    g = guardian(student)
    minor = age is not None and age < ADULT_AGE
    return {"dateOfBirthKnown": age is not None, "age": age, "isMinor": minor,
            "guardianStatus": g.get("status") or ("not_required" if age is not None and not minor else "unknown" if age is None else "not_provided"),
            "guardianVerified": g.get("status") == "verified",
            "optionalPurposesAllowed": age is not None and ((not minor) or g.get("status") == "verified")}


# ------------------------------------------------------------------------------------------------ consent
class ConsentError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def set_consent(student: dict, changes: Dict[str, Any], via: str = "student_portal") -> Dict[str, Any]:
    """Apply consent changes after validating them. Only known purposes, only booleans. Records an event per change."""
    unknown = [k for k in changes if k not in CONSENT_PURPOSES + ("dpdpAccepted",)]
    if unknown:
        raise ConsentError(f"Unknown consent setting(s): {', '.join(sorted(unknown))}.")
    if any(not isinstance(v, bool) for v in changes.values()):
        raise ConsentError("Each consent setting must be true or false.")
    current = safe_json_parse(student.get("consent_json"), {}) or {}
    st = status_for(student)
    for k in MINOR_GATED:
        if changes.get(k) is True and not st["optionalPurposesAllowed"]:
            raise ConsentError("You are under 18, so a guardian's consent must be verified by your college before you can switch this on." if st["isMinor"]
                               else "Add your date of birth first so the college can check whether guardian consent is needed.", 403)
    updated = {**current, **changes, "noticeVersion": NOTICE_VERSION, "updatedAt": iso()}
    for k, v in changes.items():
        if bool(current.get(k)) != v or k not in current:
            query("INSERT INTO consent_events (college_id, student_id, purpose, granted, notice_version, via, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)",
                  [student["college_id"], student["id"], k, v, NOTICE_VERSION, via, iso()])
    query("UPDATE student_profiles SET consent_json = $1, github_connected = COALESCE($2, github_connected) WHERE id = $3",
          [json.dumps(updated), changes.get("githubReadOnly"), student["id"]])
    if changes.get("githubReadOnly") is False and current.get("githubReadOnly") is True:
        revoke_github_data(student)
    return updated


def revoke_github_data(student: Dict[str, Any]) -> Dict[str, int]:
    """Withdrawing GitHub consent is more than refusing the next read: what was read from GitHub is removed everywhere it is shown.
    The evidence items stay (with their reviewer decisions); the stored analysis goes. Skills a person has verified stay, because a
    human decided them; skills that only the profiler inferred from the repository are removed."""
    sid = student["id"]
    cleared = query_all("SELECT id FROM evidence_items WHERE student_id = $1 AND github_analysis_json IS NOT NULL AND github_analysis_json NOT IN ('', '{}', 'null')", [sid])
    for row in cleared:
        query("UPDATE evidence_items SET github_analysis_json = '{}', ai_suggestion = $1 WHERE id = $2",
              ["GitHub analysis removed because the student withdrew consent to read their GitHub data.", row["id"]])
    inferred = query_all("SELECT id FROM skills WHERE student_id = $1 AND source LIKE 'AI-inferred (GitHub analysis)%' AND state <> 'Verified'", [sid])
    for row in inferred:
        query("DELETE FROM skills WHERE id = $1", [row["id"]])
    query("UPDATE student_profiles SET github_verified_at = NULL, github_verified_username = NULL WHERE id = $1", [sid])
    return {"analysesRemoved": len(cleared), "inferredSkillsRemoved": len(inferred)}


def require_purpose(student: dict, purpose: str, what: str) -> None:
    """Refuse to use a student's data for an optional purpose they have not agreed to (or have withdrawn)."""
    if (safe_json_parse(student.get("consent_json"), {}) or {}).get(purpose) is not True:
        label = {"aiProfiling": "AI profiling", "githubReadOnly": "Reading your GitHub data", "recruiterVisible": "Recruiter visibility"}[purpose]
        raise ConsentError(f"{what} needs your consent. Turn on \"{label}\" under Privacy & Consent first.", 403)


def withdraw_optional_consents(student: dict, via: str) -> None:
    on = {k: False for k in MINOR_GATED if (safe_json_parse(student.get("consent_json"), {}) or {}).get(k)}
    if on:
        set_consent(student, on, via)


# ------------------------------------------------------------------------------------------------ erasure
UPLOAD_DIR = Path(__file__).resolve().parent.parent.parent / "uploads"

# student-authored or personal content, blanked in place so scores and structure remain but the person cannot be recovered
SCRUB = [
    ("evidence_items", "student_id", {"title": "'Erased'", "source_url": "NULL", "file_url": "NULL", "github_analysis_json": "NULL", "verifier_note": "NULL", "ai_suggestion": "NULL"}),
    ("evidence_versions", "student_id", {"title": "'Erased'", "description": "NULL", "file_url": "NULL", "source_url": "NULL", "verifier_note": "NULL", "change_note": "NULL"}),
    ("learning_tasks", "student_id", {"submission_url": "NULL", "submission_note": "NULL"}),
    ("learning_task_submissions", "student_id", {"submission_url": "NULL", "submission_note": "NULL", "file_url": "NULL"}),
    ("mock_attempts", "student_id", {"answers_json": "'{}'", "coding_submissions_json": "'[]'", "paragraph_answers_json": "'[]'", "feedback": "NULL"}),
    ("mock_interview_submissions", "student_id", {"resume_text": "NULL", "resume_file_url": "NULL", "answers_json": "'[]'", "evaluation_json": "'{}'"}),
    ("appeals", "student_id", {"reason": "'[erased on request]'", "supporting_evidence_url": "NULL"}),
    ("github_verifications", "student_id", {"repo_url": "NULL", "analysis_json": "'{}'"}),
    ("mentor_requests", "student_id", {"artifact_url": "NULL"}),
    ("recruiter_shortlists", "student_id", {"notes": "NULL"}),
]
FILE_COLUMNS = [("evidence_items", "file_url"), ("evidence_versions", "file_url"), ("learning_task_submissions", "file_url"),
                ("mock_interview_submissions", "resume_file_url")]


def _stored_name(url: Optional[str]) -> Optional[str]:
    import re
    if not url:
        return None
    for prefix in ("/api/files/", "/uploads/"):
        if str(url).startswith(prefix):
            name = str(url)[len(prefix):]
            return name if re.match(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$", name) and ".." not in name else None
    return None


def erase_student(student_id: int) -> Dict[str, Any]:
    """Irreversibly remove personal data. Must run inside one transaction. Returns counts for the audit entry."""
    st = query_one("SELECT sp.*, u.id AS uid FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.id = $1", [student_id])
    if not st:
        raise ValueError("Student not found.")
    files = [st.get("resume_file_url")]
    for table, col in FILE_COLUMNS:
        files += [r[col] for r in query_all(f"SELECT {col} FROM {table} WHERE student_id = $1", [student_id])]
    removed = 0
    for url in files:
        name = _stored_name(url)
        if name:
            path = (UPLOAD_DIR / name).resolve()
            if UPLOAD_DIR.resolve() in path.parents and path.is_file():
                try:
                    path.unlink()
                    removed += 1
                except OSError:
                    pass
    scrubbed = 0
    for table, key, cols in SCRUB:
        sets = ", ".join(f"{c} = {v}" for c, v in cols.items())
        query(f"UPDATE {table} SET {sets} WHERE {key} = $1", [student_id])
        scrubbed += 1
    for r in query_all("SELECT id FROM credentials WHERE student_id = $1", [student_id]):
        query("UPDATE credentials SET status = 'revoked', revoked_at = COALESCE(revoked_at, $1), revoked_reason = COALESCE(revoked_reason, 'Student data erased'), document_json = '{\"erased\":true}' WHERE id = $2", [iso(), r["id"]])
    query("DELETE FROM notifications WHERE user_id = $1", [st["uid"]])
    withdrawn = json.dumps({"githubReadOnly": False, "recruiterVisible": False, "aiProfiling": False, "dpdpAccepted": False, "erasedAt": iso()})
    query("""UPDATE student_profiles SET resume_text = NULL, resume_file_url = NULL, github_username = NULL, github_project_url = NULL, address = NULL, phone = NULL,
             parent_phone = NULL, parent_email = NULL, date_of_birth = NULL, guardian_json = '{}', ai_overview_json = '{}', consent_json = $1, github_connected = FALSE,
             roll_no = $2 WHERE id = $3""", [withdrawn, f"ERASED-{student_id}", student_id])
    query("UPDATE users SET name = 'Erased student', email = $1, phone = NULL, password_hash = 'erased', mfa_secret = NULL, mfa_enabled = FALSE, status = 'deleted', session_version = session_version + 1 WHERE id = $2",
          [f"erased-{st['uid']}@erased.invalid", st["uid"]])
    return {"filesRemoved": removed, "tablesScrubbed": scrubbed}


# ------------------------------------------------------------------------------------------------ access (export)
def build_export(user_id: int) -> Dict[str, Any]:
    user = query_one("SELECT id, name, email, role, college_id, university_id, department, status, phone, created_at FROM users WHERE id = $1", [user_id])
    st = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [user_id])
    sid = st["id"]

    def rows(table: str, key: str = "student_id", order: str = "id") -> List[dict]:
        return query_all(f"SELECT * FROM {table} WHERE {key} = $1 ORDER BY {order}", [sid])
    audit = query_all("SELECT id, action, actor_role, target_type, target_id, details_json, created_at FROM audit_logs WHERE college_id = $1 AND "
                      "((actor_id = $2 AND actor_role = 'student') OR (target_type = 'student' AND target_id = $3)) ORDER BY id DESC", [st["college_id"], user_id, str(sid)])
    return {"exportedAt": iso(), "dpdpCompliance": "India DPDP Act 2023 Data Principal Export", "noticeVersion": NOTICE_VERSION, "user": user, "student": st,
            "skills": rows("skills"), "evidence": rows("evidence_items"), "learningTasks": rows("learning_tasks"), "taskSubmissions": rows("learning_task_submissions"),
            "mockAttempts": rows("mock_attempts"), "mockRegistrations": rows("mock_registrations"), "driveApplications": rows("drive_applications"),
            "appeals": rows("appeals"), "credentials": [{k: v for k, v in c.items() if k != "document_json"} | {"document": safe_json_parse(c.get("document_json"), {})} for c in rows("credentials")],
            "mentorFeedback": rows("mentor_feedback"), "consentHistory": rows("consent_events"), "privacyRequests": rows("privacy_requests"),
            "notifications": query_all("SELECT title, message, category, created_at FROM notifications WHERE user_id = $1 ORDER BY id DESC", [user_id]),
            "auditLogs": audit}


# ------------------------------------------------------------------------------------------------ breach
BREACH_STEPS = ("reported", "contained", "board_notified", "principals_notified", "closed")
