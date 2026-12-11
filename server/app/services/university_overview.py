from datetime import date

from ..db import query_all, safe_json_parse
from .department import academic_year_of


def _scheduled_year(schedule: str | None) -> str | None:
    try:
        scheduled_date = date.fromisoformat((schedule or "")[:10])
    except ValueError:
        return None
    return academic_year_of(scheduled_date.isoformat())


def college_overview(college_id: int) -> dict:
    cohorts = query_all(
        """SELECT batch_year, branch, COUNT(*) AS students,
                  SUM(CASE WHEN placement_status = 'placed' THEN 1 ELSE 0 END) AS placed,
                  SUM(CASE WHEN readiness_score < 70 OR backlogs > 0 THEN 1 ELSE 0 END) AS needs_support,
                  AVG(readiness_score) AS readiness
           FROM student_profiles WHERE college_id = $1 GROUP BY batch_year, branch
           ORDER BY batch_year DESC, branch""",
        [college_id],
    )
    departments = query_all(
        "SELECT code, name FROM departments WHERE college_id = $1 ORDER BY code", [college_id],
    )
    company_drives = query_all(
        """SELECT d.id, d.company_name, d.role_title, d.drive_date, d.status,
                  COUNT(a.id) AS applications,
                  SUM(CASE WHEN a.stage IN ('Offered', 'Joined') THEN 1 ELSE 0 END) AS offers
           FROM drives d LEFT JOIN drive_applications a ON a.drive_id = d.id AND a.college_id = d.college_id
           WHERE d.college_id = $1
           GROUP BY d.id, d.company_name, d.role_title, d.drive_date, d.status
           ORDER BY d.drive_date DESC, d.id DESC""",
        [college_id],
    )

    mock_drives = query_all(
        """SELECT d.id, d.title, d.target_role, d.scheduled_date AS schedule, d.scheduled_time, d.academic_year,
                  d.status, d.approval_status, d.duration_minutes, d.description, d.drive_category, d.company_name,
                  d.organizer, d.rounds_config_json, d.registration_starts_at, d.registration_ends_at,
                  d.registration_deadline, d.min_cgpa, d.min_twelfth_pct,
                  COALESCE(r.registered, 0) AS registered, COALESCE(r.attended, 0) AS attended,
                  COALESCE(a.completed, 0) AS completed, COALESCE(a.qualified, 0) AS qualified
           FROM mock_drives d
           LEFT JOIN (
               SELECT mock_drive_id, COUNT(DISTINCT student_id) AS registered,
                      COUNT(DISTINCT CASE WHEN attendance = 'present' THEN student_id END) AS attended
               FROM mock_registrations WHERE college_id = $1 GROUP BY mock_drive_id
           ) r ON r.mock_drive_id = d.id
           LEFT JOIN (
               SELECT mock_drive_id,
                      COUNT(DISTINCT CASE WHEN LOWER(status) = 'completed' THEN student_id END) AS completed,
                      COUNT(DISTINCT CASE WHEN LOWER(status) = 'completed' AND qualified THEN student_id END) AS qualified
               FROM mock_attempts WHERE college_id = $1 GROUP BY mock_drive_id
           ) a ON a.mock_drive_id = d.id
           WHERE d.college_id = $1 ORDER BY d.scheduled_date DESC, d.id DESC""",
        [college_id],
    )
    mock_interviews = query_all(
        """SELECT t.id, t.title, t.target_role, t.scheduled_at AS schedule, t.status, t.duration_minutes,
                  t.instructions AS description, t.question_count, t.registration_starts_at, t.registration_ends_at,
                  (SELECT COUNT(*) FROM (
                       SELECT r.student_id FROM mock_interview_registrations r
                       JOIN student_profiles s ON s.id = r.student_id AND s.college_id = t.college_id
                       WHERE r.test_id = t.id
                       UNION
                       SELECT m.student_id FROM mock_interview_submissions m
                       WHERE m.test_id = t.id AND m.college_id = t.college_id
                   ) participants) AS registered,
                  (SELECT COUNT(DISTINCT m.student_id) FROM mock_interview_submissions m
                   WHERE m.test_id = t.id AND m.college_id = t.college_id AND m.status = 'evaluated') AS completed
           FROM mock_interview_tests t WHERE t.college_id = $1 ORDER BY t.scheduled_at DESC, t.id DESC""",
        [college_id],
    )
    mocks = [
        {**event, "kind": "drive", "rounds": safe_json_parse(event.get("rounds_config_json"), [])}
        for event in mock_drives
    ] + [{**event, "kind": "interview"} for event in mock_interviews]
    for event in mocks:
        event.pop("rounds_config_json", None)
        event["academic_year"] = event.get("academic_year") or _scheduled_year(event["schedule"])
    for drive in company_drives:
        drive["academic_year"] = _scheduled_year(drive["drive_date"])
    return {
        "cohorts": cohorts,
        "departments": departments,
        "companyDrives": company_drives,
        "mockEvents": sorted(mocks, key=lambda event: event["schedule"] or "", reverse=True),
    }
