from datetime import datetime, timezone

from ..db import query, query_all, query_one, safe_json_parse


STAGES = ("Registered", "Shortlisted", "Interviewing", "Offered", "Joined", "Rejected", "Withdrawn")


def record_placement(app: dict, stage: str | None, package: float | None) -> None:
    if stage not in ("Offered", "Joined") or (stage == app.get("stage") and package is None):
        return
    drive = query_one("SELECT company_name, package_lpa FROM drives WHERE id = $1 AND college_id = $2",
                      [app["drive_id"], app["college_id"]])
    if not drive:
        return
    if package is None:
        package = app.get("offer_package_lpa") or drive.get("package_lpa") or 0
    query(
        """UPDATE student_profiles SET placement_status = 'placed', placed_company = $1, placed_package_lpa = $2
           WHERE id = $3 AND college_id = $4""",
        [drive["company_name"], package, app["student_id"], app["college_id"]],
    )


def _utc_timestamp(value) -> datetime:
    parsed = value if isinstance(value, datetime) else datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=timezone.utc)


def average_time_to_shortlist(college_id: int) -> float | None:
    rows = query_all(
        """SELECT a.id, a.created_at AS applied_at, l.ts, l.created_at, l.details_json
           FROM audit_logs l
           JOIN drive_applications a ON l.target_id = CAST(a.id AS TEXT) AND l.college_id = a.college_id
           WHERE l.college_id = $1 AND l.target_type = 'drive_application'
             AND l.action IN ('DRIVE_APPLICATION_UPDATED', 'INTERVIEW_OUTCOME_RECORDED')
           ORDER BY l.id""",
        [college_id],
    )
    first_by_application = {}
    for row in rows:
        details = safe_json_parse(row["details_json"], {})
        if not isinstance(details, dict) or details.get("stage") != "Shortlisted":
            continue
        try:
            seconds = (_utc_timestamp(row["ts"] or row["created_at"]) - _utc_timestamp(row["applied_at"])).total_seconds()
        except (TypeError, ValueError):
            continue
        if seconds >= 0:
            first_by_application[row["id"]] = min(seconds, first_by_application.get(row["id"], seconds))
    if not first_by_application:
        return None
    return round(sum(first_by_application.values()) / len(first_by_application) / 86400, 1)


def recruiter_engagement_rate(college_id: int) -> float | None:
    """Share of recruiter-assigned drives with a shortlist or interview outcome by their assigned recruiter."""
    row = query_one(
        """SELECT COUNT(*) AS assigned,
                  SUM(CASE WHEN EXISTS (
                      SELECT 1 FROM recruiter_shortlists rs
                      WHERE rs.drive_id = d.id AND rs.college_id = d.college_id AND rs.recruiter_id = d.recruiter_id
                  ) OR EXISTS (
                      SELECT 1 FROM drive_applications a
                      JOIN audit_logs l ON l.target_id = CAST(a.id AS TEXT) AND l.college_id = a.college_id
                      WHERE a.drive_id = d.id AND a.college_id = d.college_id AND l.actor_id = d.recruiter_id
                        AND l.target_type = 'drive_application' AND l.action = 'INTERVIEW_OUTCOME_RECORDED'
                  ) THEN 1 ELSE 0 END) AS engaged
           FROM drives d JOIN users u ON u.id = d.recruiter_id AND u.college_id = d.college_id
           WHERE d.college_id = $1 AND u.role = 'recruiter' AND d.status <> 'rejected'""",
        [college_id],
    )
    return round(100 * row["engaged"] / row["assigned"], 1) if row and row["assigned"] else None
