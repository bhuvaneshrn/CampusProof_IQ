"""Placement Operations, Mock Drive Coding/Analytics, Hierarchical Drives, Reports, Leaderboards, Mentors & Interventions."""

import csv
import io
import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from functools import partial
from anyio import from_thread
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from ..auth import get_tenant_row, require_roles, resolve_college_id
from ..db import query, query_all, query_one, safe_json_parse, transactional
from ..security import EVIDENCE_TYPES, read_validated_upload, store_upload
from ..services.ai import generate_mock_drive_questions_from_pdf
from ..services.audit import log_audit
from ..services.mock_registration import parse_window
from ..services.placement_outcomes import STAGES, record_placement
from ..services.reporting import XLSX_MEDIA, build_xlsx
from ..services.consistency import compute_drive_status
from ..services.reporting import XLSX_MEDIA, build_xlsx
from .files_routes import UPLOAD_DIR, file_url_for
from .student_routes import _extract_file_text

from ..services import question_bank as qb
from ..services import mock_flow

router = APIRouter()


def _tot(row, key, default):
    v = row.get(key)
    return default if v is None else v


OFFICER_ROLES = ("tnp_officer", "college_admin", "main_admin")
STAFF_ROLES = ("tnp_officer", "college_admin", "dept_coordinator", "mentor", "main_admin")
# Per-student placement data: officers college-wide, coordinators for their own department. Mentors use the Mentor
# Portal, which shows only their allocated students.
OPS_ROLES = ("tnp_officer", "college_admin", "dept_coordinator", "main_admin")


def _dept_only(user: dict, rows: List[dict], key: str = "branch") -> List[dict]:
    """A department coordinator sees only rows of their own department's students."""
    if user.get("role") != "dept_coordinator":
        return rows
    from ..services.access import coordinator_department, same_text
    dept = coordinator_department(user)
    return [r for r in rows if same_text(r.get(key), dept)]


def _audit(action: str, user: dict, college_id: int, target_type: str, target_id: Any, details: Optional[dict] = None):
    log_audit(
        action,
        college_id=college_id,
        actor_id=user["id"],
        actor_name=user["name"],
        actor_role=user["role"],
        target_type=target_type,
        target_id=str(target_id),
        details=details or {},
        student_id=(details or {}).get("studentId") if isinstance((details or {}).get("studentId"), int) else None,
    )


def _today() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _default_coding_questions(role: str) -> List[dict]:
    return [
        {
            "id": 1,
            "title": f"{role}: Two-Sum / Hash Lookup Optimization",
            "difficulty": "Medium",
            "prompt": "Given an integer array nums and a target integer, return indices of the two numbers such that they add up to target in O(n) time.",
            "starterCode": "def two_sum(nums, target):\n    seen = {}\n    # Write your O(n) solution\n    return []\n",
            "expectedKeywords": ["for", "if", "return", "in"],
            "sampleInput": "nums = [2, 7, 11, 15], target = 9",
            "sampleOutput": "[0, 1]",
        },
        {
            "id": 2,
            "title": f"{role}: Top-K Frequent Elements / API Rate Aggregation",
            "difficulty": "Medium",
            "prompt": "Given a list of request logs or integers, return the k most frequent items sorted by frequency descending.",
            "starterCode": "def top_k_frequent(items, k):\n    counts = {}\n    # Aggregate counts and return top k\n    return []\n",
            "expectedKeywords": ["for", "sorted", "return", "counts"],
            "sampleInput": "items = [1,1,1,2,2,3], k = 2",
            "sampleOutput": "[1, 2]",
        },
    ]


# =====================================================================
# 1. MOCK DRIVE WORKFLOW, AI CODING QUESTIONS & REPORTS
# =====================================================================
def _validate_mcq_list(items: Any, label: str) -> list:
    """Reject malformed officer-designed MCQs: need a question, 2+ distinct non-blank options and an answer index inside them."""
    if not isinstance(items, list):
        return []
    try:
        return [qb.validate_mcq(q, label, n) for n, q in enumerate(items, start=1)]
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


def _validate_custom(section: str, items: Any) -> list:
    try:
        return qb.validate_list(section, items) if isinstance(items, list) else []
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/tnp/company-mock-drives", status_code=201)
def create_company_recruiter_mock_drive(
    targetRole: str = Form(...),
    companyName: str = Form("Company Recruiter"),
    title: Optional[str] = Form(None),
    scheduledDate: str = Form("2026-12-20"),
    scheduledTime: str = Form("10:00 AM"),
    durationMinutes: int = Form(60),
    assignedRecruiterId: Optional[str] = Form(None),
    minCgpa: Optional[str] = Form(None),
    minTwelfthPct: Optional[str] = Form(None),
    aptitudeCount: int = Form(5),
    machineCount: int = Form(1),
    codingCount: int = Form(2),
    paragraphCount: int = Form(0),
    interviewCount: int = Form(3),
    manualTopics: Optional[str] = Form(None),
    customAptitudeJson: Optional[str] = Form(None),
    customMachineJson: Optional[str] = Form(None),
    customCodingJson: Optional[str] = Form(None),
    customParagraphJson: Optional[str] = Form(None),
    customInterviewJson: Optional[str] = Form(None),
    registrationStartsAt: Optional[str] = Form(None),
    registrationEndsAt: Optional[str] = Form(None),
    requirementPdf: Optional[UploadFile] = File(None),
    collegeId: Optional[int] = Form(None),
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    """Create a Company Recruiter Mock Drive (T&P direct publish, T&P assign recruiter, or Recruiter request pending T&P confirm)."""
    cid = resolve_college_id(current_user, collegeId)
    starts_at, ends_at = parse_window(registrationStartsAt, registrationEndsAt)
    role_clean = targetRole.strip()
    if not role_clean:
        raise HTTPException(status_code=400, detail="Required role is mandatory.")
    comp_clean = (companyName or "Company Recruiter").strip()
    drive_title = (title or f"{comp_clean} — {role_clean} Mock Drive").strip()

    parsed_cgpa = float(minCgpa) if (minCgpa is not None and str(minCgpa).strip() != "") else None
    parsed_12th = float(minTwelfthPct) if (minTwelfthPct is not None and str(minTwelfthPct).strip() != "") else None
    parsed_rec_id = int(assignedRecruiterId) if (assignedRecruiterId is not None and str(assignedRecruiterId).strip() != "") else None

    pdf_url = None
    pdf_text = ""
    if requirementPdf is not None and requirementPdf.filename:
        raw_bytes, ext = from_thread.run(read_validated_upload, requirementPdf, EVIDENCE_TYPES)
        pdf_url = file_url_for(store_upload(raw_bytes, ext, UPLOAD_DIR))
        pdf_text = _extract_file_text(raw_bytes, requirementPdf.filename, requirementPdf.content_type or "") or ""

    spec_text = "\n".join(filter(None, [pdf_text, (manualTopics or "").strip(), f"{comp_clean} hiring for {role_clean}"]))
    generated = from_thread.run(partial(
        generate_mock_drive_questions_from_pdf,
        company_name=comp_clean,
        target_role=role_clean,
        pdf_text=spec_text,
        aptitude_count=aptitudeCount,
        machine_count=machineCount,
        coding_count=codingCount,
        interview_count=interviewCount,
    ))

    apt_qs = safe_json_parse(customAptitudeJson, None)
    mac_qs = safe_json_parse(customMachineJson, None)
    cod_qs = safe_json_parse(customCodingJson, None)
    par_qs = safe_json_parse(customParagraphJson, None)
    itv_qs = safe_json_parse(customInterviewJson, None)

    # Officer-written questions are validated strictly (a bad one is a 400). Drafted ones are filtered, tagged "generated",
    # and must be reviewed by an officer before students can see the drive.
    dropped = 0

    def pick(section: str, custom: Any, drafted: Any, wanted: int):
        nonlocal dropped
        if isinstance(custom, list) and custom:
            return qb.tag(_validate_custom(section, custom), "officer")
        if wanted <= 0:
            return []
        good, bad = qb.keep_valid(section, drafted or [])
        dropped += bad
        return qb.tag(good, "generated")

    final_apt = pick("aptitude", apt_qs, generated.get("aptitudeQuestions"), aptitudeCount)
    final_mac = pick("machine", mac_qs, generated.get("machineQuestions"), machineCount)
    final_cod = pick("coding", cod_qs, generated.get("codingQuestions"), codingCount)
    final_par = par_qs if isinstance(par_qs, list) and len(par_qs) > 0 else [
        {"id": i + 1, "title": f"Descriptive Question #{i + 1}", "prompt": f"Explain in detail your architectural approach for {role_clean} at {comp_clean} (Question #{i + 1}).", "maxMarks": 15}
        for i in range(max(0, min(10, int(paragraphCount or 0))))
    ]
    final_itv = pick("interview", itv_qs, generated.get("interviewQuestions"), interviewCount)
    review = qb.review_summary({"aptitude": final_apt, "machine": final_mac, "coding": final_cod, "interview": final_itv})

    is_recruiter = current_user["role"] == "recruiter"
    held_for_review = review["unreviewed"] > 0 and not is_recruiter
    app_status = "pending_tnp" if is_recruiter else ("pending_review" if held_for_review else "approved")
    drive_status = "pending_tnp" if is_recruiter else ("draft" if held_for_review else "published")
    rec_owner = current_user["id"] if is_recruiter else parsed_rec_id

    rounds_cfg = []
    if final_apt:
        rounds_cfg.append("MCQ / Aptitude")
    if final_par:
        rounds_cfg.append("Paragraph")
    if final_mac:
        rounds_cfg.append("Machine Test")
    if final_cod:
        rounds_cfg.append("Coding")
    if final_itv:
        rounds_cfg.append("Interview")
    if not rounds_cfg:
        rounds_cfg = ["MCQ / Aptitude", "Coding"]

    month_label = scheduledDate[:7] if len(scheduledDate) >= 7 else "2026-12"
    row = query_one(
        """INSERT INTO mock_drives
           (college_id, title, target_role, company_name, drive_category, organizer, scheduled_date, scheduled_time, duration_minutes,
            month_label, academic_year, rounds_count, rounds_config_json, min_cgpa, min_twelfth_pct, requirement_pdf_url,
            requirement_text, aptitude_questions_json, machine_questions_json, coding_questions_json, paragraph_questions_json,
            interview_questions_json, recruiter_id, assigned_recruiter_id, approval_status, created_by_role, status, created_by, registration_starts_at, registration_ends_at)
           VALUES ($1,$2,$3,$4,'Company Recruiter Mock Drive',$5,$6,$7,$8,$9,'2026-27',$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22, $23,$24,$25,$26,$27,$28)
           RETURNING *""",
        [
            cid,
            drive_title,
            role_clean,
            comp_clean,
            comp_clean,
            scheduledDate,
            scheduledTime,
            int(durationMinutes or 60),
            month_label,
            len(rounds_cfg),
            json.dumps(rounds_cfg),
            parsed_cgpa,
            parsed_12th,
            pdf_url,
            pdf_text[:8000],
            json.dumps(final_apt),
            json.dumps(final_mac),
            json.dumps(final_cod),
            json.dumps(final_par),
            json.dumps(final_itv),
            rec_owner,
            parsed_rec_id,
            app_status,
            current_user["role"],
            drive_status,
            current_user["id"], starts_at, ends_at,
        ],
    )
    if drive_status == "published":
        from ..services.student_portal import notify_college_students
        notify_college_students(
            cid,
            f"New Mock Drive: {drive_title}",
            f"Company Mock Drive '{drive_title}' by {comp_clean} ({role_clean}) is scheduled for {scheduledDate} at {scheduledTime}. Register in Mock Drive.",
            "info",
        )
    _audit(
        "COMPANY_MOCK_DRIVE_CREATED",
        current_user,
        cid,
        "mock_drive",
        row["id"],
        {"company": comp_clean, "role": role_clean, "approvalStatus": app_status, "assignedRecruiterId": parsed_rec_id,
         "generatedQuestions": review["generated"], "droppedInvalid": dropped},
    )
    return {
        "mockDrive": row,
        "provider": generated.get("provider"),
        "message": (
            f"Submitted '{drive_title}' to T&P Officer for confirmation & time scheduling."
            if is_recruiter
            else (f"Saved '{drive_title}' as a draft: {review['unreviewed']} drafted question(s) need your review before students can see it."
                  if held_for_review else f"Created & published '{drive_title}' ({scheduledDate} at {scheduledTime}).")
        ),
        "review": review, "droppedInvalid": dropped,
    }


@router.post("/tnp/mock-drives/{mock_id}/assign-recruiter")
def assign_recruiter_to_mock_drive(
    mock_id: int,
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    md = get_tenant_row(current_user, "mock_drives", mock_id)
    rec_id = int(body.get("recruiterId") or 0)
    rec = query_one("SELECT id, name, college_id FROM users WHERE id = $1 AND role = 'recruiter' AND college_id = $2", [rec_id, md["college_id"]])
    if not rec:
        raise HTTPException(status_code=404, detail="Recruiter not found in your college.")
    query("UPDATE mock_drives SET assigned_recruiter_id = $1, recruiter_id = $1 WHERE id = $2", [rec_id, mock_id])
    query(
        "INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,'info')",
        [rec_id, md["college_id"], "Assigned Company Mock Drive", f"T&P Officer assigned you to design questions & eligibility for '{md['title']}'."],
    )
    _audit("MOCK_DRIVE_RECRUITER_ASSIGNED", current_user, md["college_id"], "mock_drive", mock_id, {"recruiterId": rec_id, "recruiterName": rec["name"]})
    return {"message": f"Assigned {rec['name']} to '{md['title']}'."}


@router.post("/tnp/mock-drives/{mock_id}/confirm")
def confirm_and_schedule_mock_drive(
    mock_id: int,
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    md = get_tenant_row(current_user, "mock_drives", mock_id)
    decision = (body.get("decision") or "approved").strip().lower()
    if decision not in ("approved", "rejected"):
        raise HTTPException(status_code=400, detail="decision must be approved or rejected.")
    sched_date = body.get("scheduledDate") or md.get("scheduled_date") or "2026-12-20"
    sched_time = body.get("scheduledTime") or md.get("scheduled_time") or "10:00 AM"
    dur = int(body.get("durationMinutes") or md.get("duration_minutes") or 60)
    starts_at, ends_at = md.get("registration_starts_at"), md.get("registration_ends_at")
    if decision == "approved" and ("registrationStartsAt" in body or "registrationEndsAt" in body):
        starts_at, ends_at = parse_window(body.get("registrationStartsAt"), body.get("registrationEndsAt"))
    new_status = "published" if decision == "approved" else "rejected"
    if decision == "approved":
        pending = qb.review_summary({sec: safe_json_parse(md.get(col), []) or [] for sec, col in qb.SECTIONS.items()})
        if pending["unreviewed"]:
            raise HTTPException(status_code=409, detail=f"{pending['unreviewed']} drafted question(s) have not been reviewed. Review them in the question bank first.")
    query(
        """UPDATE mock_drives
           SET approval_status = $1, status = $2, scheduled_date = $3, scheduled_time = $4, duration_minutes = $5,
               registration_starts_at = $7, registration_ends_at = $8
           WHERE id = $6""",
        [decision, new_status, sched_date, sched_time, dur, mock_id, starts_at, ends_at],
    )
    if md.get("recruiter_id"):
        query(
            "INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,$5)",
            [
                md["recruiter_id"],
                md["college_id"],
                f"Mock Drive {decision.title()}",
                f"T&P Officer {decision} '{md['title']}' scheduled for {sched_date} at {sched_time}.",
                "success" if decision == "approved" else "warning",
            ],
        )
    if decision == "approved" and md.get("approval_status") != "approved":
        from ..services.student_portal import notify_college_students
        notify_college_students(md["college_id"], f"New mock drive: {md['title']}",
                                f"Scheduled for {sched_date} at {sched_time}. Check your eligibility and register from Mock Drives.")
    _audit("MOCK_DRIVE_CONFIRMED", current_user, md["college_id"], "mock_drive", mock_id, {"decision": decision, "date": sched_date, "time": sched_time})
    return {"message": f"Mock Drive {decision} and scheduled for {sched_date} at {sched_time}."}


@router.get("/recruiter/mock-drives")
def list_recruiter_mock_drives(
    current_user: dict = Depends(require_roles("recruiter", *OFFICER_ROLES)),
):
    cid = resolve_college_id(current_user)
    if current_user["role"] == "recruiter":
        rows = query_all(
            "SELECT * FROM mock_drives WHERE college_id = $1 AND (recruiter_id = $2 OR assigned_recruiter_id = $2) ORDER BY id DESC",
            [cid, current_user["id"]],
        )
    else:
        rows = query_all("SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC", [cid])
    return {
        "mockDrives": [
            {
                **d,
                "roundsConfig": safe_json_parse(d.get("rounds_config_json"), []),
                "aptitudeCount": len(safe_json_parse(d.get("aptitude_questions_json"), []) or []),
                "paragraphCount": len(safe_json_parse(d.get("paragraph_questions_json"), []) or []),
                "codingCount": len(safe_json_parse(d.get("coding_questions_json"), []) or []),
            }
            for d in rows
        ]
    }


@router.post("/tnp/mock-drives/{mock_id}/generate-coding")
def generate_mock_coding_questions(
    mock_id: int,
    body: Dict[str, Any] = {},
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    md = get_tenant_row(current_user, "mock_drives", mock_id)
    role = body.get("targetRole") or md.get("target_role") or "Software Engineer"
    questions = _default_coding_questions(role)
    rounds = safe_json_parse(md.get("rounds_config_json"), ["Aptitude", "Machine Test", "Interview"]) or []
    if "Coding" not in rounds:
        rounds.append("Coding")
    query(
        "UPDATE mock_drives SET coding_questions_json = $1, rounds_config_json = $2, rounds_count = $3 WHERE id = $4",
        [json.dumps(questions), json.dumps(rounds), len(rounds), mock_id],
    )
    _audit("MOCK_DRIVE_CODING_GENERATED", current_user, md["college_id"], "mock_drive", mock_id, {"role": role, "count": len(questions)})
    return {"codingQuestions": questions, "roundsConfig": rounds, "message": f"Generated {len(questions)} AI coding questions for {role}."}


@router.put("/tnp/mock-drives/{mock_id}/attendance")
def update_mock_drive_attendance(
    mock_id: int,
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    md = get_tenant_row(current_user, "mock_drives", mock_id)
    student_id = int(body.get("studentId") or 0)
    attendance = body.get("attendance") or "present"
    eligible = body.get("eligible")
    if attendance not in ("registered", "present", "absent"):
        raise HTTPException(status_code=400, detail="attendance must be registered, present, or absent")
    reg = query_one("SELECT id FROM mock_registrations WHERE mock_drive_id = $1 AND student_id = $2", [mock_id, student_id])
    if not reg:
        if md.get("registration_ends_at"):
            raise HTTPException(status_code=409, detail="This student is not registered for the mock drive.")
        reg = query_one(
            "INSERT INTO mock_registrations (mock_drive_id, student_id, college_id, status, attendance, eligible) VALUES ($1,$2,$3,'registered',$4,$5) RETURNING *",
            [mock_id, student_id, md["college_id"], attendance, True if eligible is None else bool(eligible)],
        )
    else:
        query(
            "UPDATE mock_registrations SET attendance = $1, eligible = COALESCE($2, eligible) WHERE id = $3",
            [attendance, eligible, reg["id"]],
        )
    return {"message": "Mock drive attendance updated."}


@router.get("/tnp/mock-rosters/{kind}/{event_id}")
def mock_registration_roster(
    kind: str,
    event_id: int,
    format: str = "json",
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    if kind == "drive":
        event = get_tenant_row(current_user, "mock_drives", event_id)
        registrations = """SELECT student_id, MIN(CAST(registered_at AS TEXT)) AS registered_at
                           FROM mock_registrations WHERE mock_drive_id = $1 GROUP BY student_id"""
    elif kind == "interview":
        event = get_tenant_row(current_user, "mock_interview_tests", event_id)
        registrations = """SELECT student_id, MIN(registered_at) AS registered_at FROM (
                               SELECT student_id, registered_at FROM mock_interview_registrations WHERE test_id = $1
                               UNION ALL
                               SELECT student_id, CAST(created_at AS TEXT) FROM mock_interview_submissions WHERE test_id = $1
                           ) history GROUP BY student_id"""
    else:
        raise HTTPException(status_code=404, detail="Mock event type not found.")
    rows = query_all(
        f"""SELECT u.name, u.email, sp.roll_no, sp.branch, sp.division, sp.batch_year, r.registered_at
            FROM ({registrations}) r
            JOIN student_profiles sp ON sp.id = r.student_id
            JOIN users u ON u.id = sp.user_id
            WHERE sp.college_id = $2 ORDER BY u.name, sp.id""",
        [event_id, event["college_id"]],
    )
    if format == "xlsx":
        columns = ("name", "email", "roll_no", "branch", "division", "batch_year", "registered_at")
        workbook = build_xlsx(event["title"], f"{len(rows)} registered students", [{
            "title": "Registered students",
            "headers": ["Name", "Email", "Roll number", "Department", "Division", "Batch", "Registered at (UTC)"],
            "rows": [[row[column] for column in columns] for row in rows],
        }])
        return Response(workbook, media_type=XLSX_MEDIA,
                        headers={"Content-Disposition": f'attachment; filename="mock-{kind}-{event_id}-registrations.xlsx"'})
    return {"students": rows}


@router.get("/tnp/mock-drives/{mock_id}/report")
def mock_drive_report(
    mock_id: int,
    current_user: dict = Depends(require_roles(*OPS_ROLES, "recruiter")),
):
    md = get_tenant_row(current_user, "mock_drives", mock_id)
    cid = md["college_id"]
    regs = query_all(
        """SELECT mr.*, u.name AS student_name, sp.branch, sp.roll_no, sp.division, sp.batch_year, sp.cgpa
           FROM mock_registrations mr
           JOIN student_profiles sp ON sp.id = mr.student_id
           JOIN users u ON u.id = sp.user_id
           WHERE mr.mock_drive_id = $1 ORDER BY mr.id DESC""",
        [mock_id],
    )
    attempts = query_all(
        """SELECT ma.*, u.name AS student_name, sp.branch, sp.roll_no, sp.division, sp.batch_year
           FROM mock_attempts ma
           JOIN student_profiles sp ON sp.id = ma.student_id
           JOIN users u ON u.id = sp.user_id
           WHERE ma.mock_drive_id = $1 ORDER BY ma.id DESC""",
        [mock_id],
    )
    regs, attempts = _dept_only(current_user, regs), _dept_only(current_user, attempts)
    total_students = len(_dept_only(current_user, query_all("SELECT id, branch FROM student_profiles WHERE college_id = $1", [cid])))
    present_cnt = sum(1 for r in regs if r.get("attendance") == "present") + sum(1 for a in attempts if not any(r["student_id"] == a["student_id"] for r in regs))
    qualified_cnt = sum(1 for a in attempts if a.get("qualified"))   # the stored flag is the single source of truth (rows, overview and exports use it too)
    pcts = []
    enriched_attempts = []
    for a in attempts:
        tot = _tot(a, "aptitude_total", 30) + _tot(a, "machine_total", 20) + _tot(a, "interview_total", 20) + (a.get("coding_total") or 0) + (a.get("paragraph_total") or 0)
        sc = (a.get("aptitude_score") or 0) + (a.get("machine_score") or 0) + (a.get("interview_score") or 0) + (a.get("coding_score") or 0) + (a.get("paragraph_score") or 0)
        pct = round((sc / tot) * 100, 1) if tot else 0.0
        pcts.append(pct)
        enriched_attempts.append({
            **a,
            "totalScore": sc,
            "totalMax": tot,
            "totalPct": pct,
            "proctoringStatus": a.get("proctoring_status") or "CLEAN",
            "roundScores": safe_json_parse(a.get("round_scores_json"), {}),
            "weakTopics": safe_json_parse(a.get("weak_topics_json"), []),
            "reasonCodes": safe_json_parse(a.get("reason_codes_json"), []),
        })

    top_performers = sorted(
        enriched_attempts,
        key=lambda x: (0 if x["proctoringStatus"] in ("COPY", "RED_FLAGGED") else 1, x["totalPct"]),
        reverse=True,
    )[:10]

    return {
        "mockDrive": {
            **md,
            "computedStatus": compute_drive_status({"drive_date": md.get("scheduled_date"), "status_override": md.get("status") if md.get("status") in ("completed", "ongoing", "upcoming") else None}),
            "roundsConfig": safe_json_parse(md.get("rounds_config_json"), ["Aptitude", "Machine Test", "Interview"]),
            "codingQuestions": safe_json_parse(md.get("coding_questions_json"), []),
            "paragraphQuestions": safe_json_parse(md.get("paragraph_questions_json"), []),
        },
        "metrics": {
            "totalCohort": total_students,
            "registeredCount": len(regs),
            "presentCount": present_cnt,
            "absentCount": sum(1 for r in regs if r.get("attendance") == "absent"),
            "attemptedCount": len(attempts),
            "qualifiedCount": qualified_cnt,
            "redFlaggedCount": sum(1 for x in enriched_attempts if x["proctoringStatus"] in ("COPY", "RED_FLAGGED")),
            "avgScorePct": round(sum(pcts) / len(pcts), 1) if pcts else 0.0,
            "qualificationRatePct": round((qualified_cnt / len(attempts)) * 100, 1) if attempts else 0.0,
        },
        "topPerformers": [
            {
                "rank": idx + 1,
                "student_id": p["student_id"],
                "student_name": p["student_name"],
                "roll_no": p.get("roll_no"),
                "branch": p.get("branch"),
                "totalScore": p["totalScore"],
                "totalMax": p["totalMax"],
                "totalPct": p["totalPct"],
                "proctoringStatus": p["proctoringStatus"],
                "qualified": bool(p.get("qualified")),
            }
            for idx, p in enumerate(top_performers)
        ],
        "registrations": regs,
        "attempts": enriched_attempts,
        "interrupted": _interrupted_attempts(md, attempts),
    }


def _interrupted_attempts(md: dict, attempts: List[dict]) -> List[dict]:
    """Students whose latest attempt was auto-submitted by a proctoring rule (ESC / fullscreen exit, camera) and who can be
    let back in. Each shows the round they would restart from and the rounds they keep."""
    coding_count = len([q for q in (safe_json_parse(md.get("coding_questions_json"), []) or []) if isinstance(q, dict)])
    by_student: Dict[int, List[dict]] = {}
    for a in attempts:
        by_student.setdefault(a["student_id"], []).append(a)           # newest first
    labels = {r["key"]: r["label"] for r in mock_flow.round_plan(coding_count)}
    out = []
    for sid, rows in by_student.items():
        latest = rows[0]
        if (latest.get("proctoring_status") or "CLEAN") not in ("COPY", "RED_FLAGGED"):
            continue
        info = mock_flow.interrupted_round(md["id"], sid, len(rows) - 1, coding_count)
        out.append({"studentId": sid, "studentName": latest.get("student_name"), "rollNo": latest.get("roll_no"), "branch": latest.get("branch"),
                    "attemptId": latest["id"], "proctoringStatus": latest.get("proctoring_status"),
                    "resumeFrom": info["label"], "keeps": [labels.get(k, k) for k in info["finished"]]})
    return out


@router.post("/tnp/mock-drives/{mock_id}/students/{student_id}/resume")
def resume_mock_attempt(
    mock_id: int,
    student_id: int,
    body: Optional[Dict[str, Any]] = None,
    current_user: dict = Depends(require_roles("tnp_officer", "college_admin")),
):
    """Let a student whose attempt was auto-submitted by a proctoring rule (a stray ESC, a camera warning) carry on. Rounds
    they had already finished are kept with their answers; they restart from the round they were in, not from the start."""
    md = get_tenant_row(current_user, "mock_drives", mock_id)
    student = query_one(
        "SELECT sp.id, sp.college_id, u.id AS user_id, u.name AS student_name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.id = $1 AND sp.college_id = $2",
        [student_id, md["college_id"]])
    if not student:
        raise HTTPException(status_code=404, detail="Student not found in this college.")
    attempts = query_all("SELECT * FROM mock_attempts WHERE mock_drive_id = $1 AND student_id = $2 ORDER BY id DESC", [mock_id, student_id])
    last = attempts[0] if attempts else None
    if not last or (last.get("proctoring_status") or "CLEAN") not in ("COPY", "RED_FLAGGED"):
        raise HTTPException(status_code=409, detail="This student has no attempt that was auto-submitted by proctoring, so there is nothing to resume.")
    coding_count = len([q for q in (safe_json_parse(md.get("coding_questions_json"), []) or []) if isinstance(q, dict)])
    info = mock_flow.interrupted_round(mock_id, student_id, len(attempts) - 1, coding_count)
    kept = mock_flow.carry_over(mock_id, student_id, len(attempts) - 1, len(attempts), info["key"], coding_count)
    query("UPDATE mock_attempts SET proctoring_status = 'RESUMED' WHERE id = $1", [last["id"]])

    if info["key"] == "interview":                       # the AI interview must be reopened too, or it would stay locked
        sub = query_one(
            """SELECT s.* FROM mock_interview_submissions s JOIN mock_interview_tests t ON t.id = s.test_id
               WHERE t.mock_drive_id = $1 AND s.student_id = $2""", [mock_id, student_id])
        if sub and sub.get("status") == "evaluated":
            prev = safe_json_parse(sub.get("evaluation_json"), {}) or {}
            meta = {"retakeGranted": True, "isRetest": True, "hadCopyCase": last.get("proctoring_status") == "COPY",
                    "retakeGrantedBy": current_user["name"], "retakeCount": int(prev.get("retakeCount") or 0) + 1,
                    "previousScore": int(sub.get("total_score") or 0), "previousProctoringStatus": last.get("proctoring_status")}
            query("""UPDATE mock_interview_submissions SET status = 'retake_granted', questions_json = '[]', answers_json = '[]',
                     evaluation_json = $1, total_score = 0, evaluated_at = NULL WHERE id = $2""", [json.dumps(meta), sub["id"]])

    note = str((body or {}).get("reason") or "").strip()[:300]
    from ..services import student_portal as sp
    sp.notify_student_id(student_id, f"You can resume: {md['title']}",
                         f"{current_user['name']} reopened your mock drive. Your finished rounds are kept; you continue from {info['label']}."
                         + (f" Note: {note}" if note else ""), "info")
    log_audit("MOCK_ATTEMPT_RESUMED", college_id=md["college_id"], actor_id=current_user["id"], actor_name=current_user["name"],
              actor_role=current_user["role"], target_type="mock_drive", target_id=str(mock_id),
              details={"studentId": student_id, "studentName": student["student_name"], "resumeFrom": info["label"], "keptRounds": kept,
                       "previousProctoringStatus": last.get("proctoring_status"), "reason": note})
    return {"message": f"{student['student_name']} can resume from {info['label']}.", "resumeFrom": info["label"], "keptRounds": kept}


@router.get("/tnp/mock-drives/{mock_id}/report/pdf")
def export_mock_drive_pdf(
    mock_id: int,
    current_user: dict = Depends(require_roles(*OPS_ROLES, "recruiter")),
):
    rep = mock_drive_report(mock_id=mock_id, current_user=current_user)
    md = rep["mockDrive"]
    m = rep["metrics"]
    top = rep["topPerformers"]
    attempts = rep["attempts"]

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=28, rightMargin=28, topMargin=32, bottomMargin=32)
    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("MdTitle", parent=styles["Heading1"], fontSize=15, textColor=colors.HexColor("#17151B"))
    sub_st = ParagraphStyle("MdSub", parent=styles["Normal"], fontSize=9.5, textColor=colors.HexColor("#6A6158"), spaceAfter=8)
    sec_st = ParagraphStyle("MdSec", parent=styles["Heading3"], fontSize=11, textColor=colors.HexColor("#BF3B0B"), spaceBefore=10, spaceAfter=4)

    story = [
        Paragraph(f"PVPPCOE T.P.O. — Mock Drive Systematic Result Report", title_st),
        Paragraph(
            f"Drive: {md.get('title')} | Company: {md.get('company_name') or 'College'} | Role: {md.get('target_role')}<br/>"
            f"Schedule: {md.get('scheduled_date')} at {md.get('scheduled_time') or '10:00 AM'} ({md.get('duration_minutes') or 60} mins) | "
            f"Eligibility: CGPA >= {md.get('min_cgpa') if md.get('min_cgpa') is not None else 'Any'}, 12th >= {md.get('min_twelfth_pct') if md.get('min_twelfth_pct') is not None else 'Any'}%",
            sub_st,
        ),
        Paragraph("1. Summary Performance Metrics", sec_st),
    ]
    sum_tbl = Table([
        ["Registered", "Present", "Attempted", "Qualified", "Avg Score %", "Red-Flagged / COPY"],
        [str(m["registeredCount"]), str(m["presentCount"]), str(m["attemptedCount"]), str(m["qualifiedCount"]), f"{m['avgScorePct']}%", str(m["redFlaggedCount"])],
    ])
    sum_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#17151B")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTSIZE", (0, 0), (-1, -1), 8.5),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CFC4B2")),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
    ]))
    story.append(sum_tbl)

    story.append(Paragraph("2. Top Performers Leaderboard", sec_st))
    top_rows = [["Rank", "Roll No", "Student", "Dept", "Score", "Total %", "Proctoring", "Status"]] + [
        [
            f"#{p['rank']}", str(p.get("roll_no") or "-"), str(p["student_name"]), str(p.get("branch") or "-"),
            f"{p['totalScore']}/{p['totalMax']}", f"{p['totalPct']}%", str(p["proctoringStatus"]),
            "Qualified" if p["qualified"] else "Not Qualified",
        ]
        for p in top
    ]
    if len(top_rows) == 1:
        top_rows.append(["-", "-", "No submissions recorded yet", "-", "-", "-", "-", "-"])
    t_tbl = Table(top_rows, repeatRows=1)
    t_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1F7A4D")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CFC4B2")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8F6F2")]),
    ]))
    story.append(t_tbl)

    story.append(Paragraph("3. Complete Student Assessment Breakdown", sec_st))
    all_rows = [["Roll No", "Student", "Dept", "MCQ", "Paragraph", "Coding", "Interview", "Total %", "Proctoring"]] + [
        [
            str(a.get("roll_no") or "-"), str(a.get("student_name") or "-"), str(a.get("branch") or "-"),
            f"{a.get('aptitude_score', 0)}/{a.get('aptitude_total', 30)}",
            f"{a.get('paragraph_score', 0)}/{a.get('paragraph_total', 0)}",
            f"{a.get('coding_score', 0)}/{a.get('coding_total', 0)}",
            f"{a.get('interview_score', 0)}/{a.get('interview_total', 20)}",
            f"{a['totalPct']}%", str(a["proctoringStatus"]),
        ]
        for a in attempts
    ]
    if len(all_rows) == 1:
        all_rows.append(["-", "No attempts yet", "-", "-", "-", "-", "-", "-", "-"])
    a_tbl = Table(all_rows, repeatRows=1)
    a_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#17151B")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTSIZE", (0, 0), (-1, -1), 7.8),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CFC4B2")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8F6F2")]),
    ]))
    story.append(a_tbl)
    doc.build(story)
    return Response(
        content=buf.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="Mock_Drive_Report_{mock_id}.pdf"'},
    )


# =====================================================================
# 2. PLACEMENT DRIVE HIERARCHY & APPLICATION STAGE TRACKING
# =====================================================================
@router.get("/tnp/drives/hierarchy")
def drives_hierarchy(
    collegeId: Optional[int] = Query(None),
    academicYear: Optional[str] = Query(None),
    current_user: dict = Depends(require_roles(*OPS_ROLES)),
):
    cid = resolve_college_id(current_user, collegeId)
    drives = query_all("SELECT * FROM drives WHERE college_id = $1 ORDER BY drive_date DESC, id DESC", [cid])
    mock_drives = query_all("SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY scheduled_date DESC, id DESC", [cid])
    apps = query_all("SELECT * FROM drive_applications WHERE college_id = $1", [cid])
    mock_regs = query_all("SELECT * FROM mock_registrations WHERE college_id = $1", [cid])
    mock_attempts = query_all("SELECT * FROM mock_attempts WHERE college_id = $1", [cid])
    if current_user.get("role") == "dept_coordinator":
        # counts cover the coordinator's own department only
        dept_ids = {r["id"] for r in _dept_only(current_user, query_all("SELECT id, branch FROM student_profiles WHERE college_id = $1", [cid]))}
        apps = [a for a in apps if a["student_id"] in dept_ids]
        mock_regs = [r for r in mock_regs if r["student_id"] in dept_ids]
        mock_attempts = [a for a in mock_attempts if a["student_id"] in dept_ids]

    tree: Dict[str, Dict[str, Dict[str, List[dict]]]] = {}

    def _push(ay: str, cat: str, month: str, item: dict):
        if academicYear and ay != academicYear:
            return
        tree.setdefault(ay, {}).setdefault(cat, {}).setdefault(month, []).append(item)

    for md in mock_drives:
        ay = md.get("academic_year") or "2026-27"
        cat = md.get("drive_category") or "College Mock Drives"
        month = md.get("month_label") or str(md.get("scheduled_date") or "2026-12")[:7]
        m_regs = [r for r in mock_regs if r["mock_drive_id"] == md["id"]]
        m_att = [a for a in mock_attempts if a.get("mock_drive_id") == md["id"]]
        _push(ay, cat, month, {
            "id": md["id"],
            "kind": "mock_drive",
            "name": md["title"],
            "role": md["target_role"],
            "date": md.get("scheduled_date") or "2026-12-20",
            "organizer": md.get("organizer") or "T&P Cell",
            "status": compute_drive_status({"drive_date": md.get("scheduled_date")}),
            "registeredCount": len(m_regs),
            "presentCount": sum(1 for r in m_regs if r.get("attendance") == "present") or len(m_att),
            "absentCount": sum(1 for r in m_regs if r.get("attendance") == "absent"),
            "qualifiedCount": sum(1 for a in m_att if a.get("qualified")),
            "shortlistedCount": 0,
            "rejectedCount": 0,
            "selectedCount": 0,
        })

    for d in drives:
        ay = d.get("academic_year") or "2026-27"
        cat = d.get("drive_category") or "Company Recruitment Drives"
        month = d.get("month_label") or str(d.get("drive_date") or "2026-12")[:7]
        d_apps = [a for a in apps if a["drive_id"] == d["id"]]
        _push(ay, cat, month, {
            "id": d["id"],
            "kind": "company_drive",
            "name": d["company_name"],
            "role": d["role_title"],
            "date": d["drive_date"],
            "organizer": d.get("organizer") or d["company_name"],
            "packageLpa": d.get("package_lpa"),
            "status": compute_drive_status(d),
            "eligibleCount": sum(1 for a in d_apps if a.get("eligible")),
            "registeredCount": len(d_apps),
            "presentCount": sum(1 for a in d_apps if a.get("attendance") == "present"),
            "absentCount": sum(1 for a in d_apps if a.get("attendance") == "absent"),
            "qualifiedCount": sum(1 for a in d_apps if a.get("assessment_qualified")),
            "shortlistedCount": sum(1 for a in d_apps if a.get("stage") in ("Shortlisted", "Interviewing")),
            "rejectedCount": sum(1 for a in d_apps if a.get("stage") == "Rejected"),
            "selectedCount": sum(1 for a in d_apps if a.get("stage") in ("Offered", "Joined")),
        })

    return {"hierarchy": tree}


@router.put("/tnp/drives/{drive_id}/applications/{app_id}")
@transactional
def update_drive_application(
    drive_id: int,
    app_id: int,
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    app = get_tenant_row(current_user, "drive_applications", app_id)
    if int(app["drive_id"]) != int(drive_id):
        raise HTTPException(status_code=404, detail="Application not found for this drive.")
    attendance = body.get("attendance") or app.get("attendance") or "registered"
    if attendance not in ("registered", "present", "absent"):
        raise HTTPException(status_code=400, detail="attendance must be registered, present or absent.")
    stage = body.get("stage") or app.get("stage") or "Registered"
    score = body.get("assessmentScore")
    qualified = body.get("assessmentQualified")
    round_results = body.get("roundResults")
    rejection_reason = body.get("rejectionReason")
    offer_pkg = body.get("offerPackageLpa")
    if stage not in STAGES:
        raise HTTPException(status_code=400, detail="Invalid application stage.")
    try:
        score = float(score) if score is not None else None
        offer_pkg = float(offer_pkg) if offer_pkg not in (None, "") else None
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Assessment score and offer package must be numbers.") from exc
    if score is not None and not 0 <= score <= 100:
        raise HTTPException(status_code=400, detail="Assessment score must be between 0 and 100.")
    if offer_pkg is not None and not 0 < offer_pkg <= 500:
        raise HTTPException(status_code=400, detail="Offer package must be more than 0 and at most 500 LPA.")
    if qualified is not None and not isinstance(qualified, bool):
        raise HTTPException(status_code=400, detail="Assessment qualified must be a boolean.")
    from ..services.stage import check_transition
    drive_row = query_one("SELECT package_lpa FROM drives WHERE id = $1", [drive_id]) or {}
    package_known = bool(offer_pkg or app.get("offer_package_lpa") or drive_row.get("package_lpa"))
    change_reason = check_transition(app.get("stage"), stage, current_user["role"], body.get("reason"), rejection_reason, package_known)

    query(
        """UPDATE drive_applications
           SET attendance = $1, stage = $2,
               assessment_score = COALESCE($3, assessment_score),
               assessment_qualified = COALESCE($4, assessment_qualified),
               round_results_json = COALESCE($5, round_results_json),
               rejection_reason = COALESCE($6, rejection_reason),
               offer_package_lpa = COALESCE($7, offer_package_lpa),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $8""",
        [
            attendance,
            stage,
            score,
            qualified,
            json.dumps(round_results) if round_results is not None else None,
            rejection_reason,
            offer_pkg,
            app_id,
        ],
    )
    from ..services.student_portal import notify_application_change
    notify_application_change(app, stage, f"Reason: {rejection_reason}" if stage == "Rejected" and rejection_reason else "")
    from ..services.stage import apply_stage
    apply_stage(app, stage, current_user, float(offer_pkg) if offer_pkg else None)
    _audit("DRIVE_APPLICATION_UPDATED", current_user, app["college_id"], "drive_application", app_id,
           {"stage": stage, "previousStage": app.get("stage"), "attendance": attendance, "driveId": drive_id, "studentId": app.get("student_id"),
            **({"correctionReason": change_reason} if change_reason else {}), **({"rejectionReason": rejection_reason} if stage == "Rejected" and rejection_reason else {})})
    return {"message": "Application updated."}


@router.get("/tnp/jd-sources")
def list_jd_sources(current_user: dict = Depends(require_roles(*OPS_ROLES))):
    from ..services.jd_scanner import compute_jd_demand_trends
    cid = resolve_college_id(current_user)
    trends = compute_jd_demand_trends(cid)
    return {
        "sources": [
            {**s, "extractedSkills": safe_json_parse(s.get("extracted_skills_json"), [])}
            for s in trends["sources"]
        ],
        "topDemandSkills": trends["topDemandSkills"],
    }


@router.post("/tnp/jd-sources", status_code=201)
def add_jd_source(body: Dict[str, Any], current_user: dict = Depends(require_roles(*OFFICER_ROLES))):
    from ..services.jd_scanner import scan_jd_source
    cid = resolve_college_id(current_user, body.get("collegeId"))
    company_name = str(body.get("companyName") or "").strip()
    role_title = str(body.get("roleTitle") or "").strip()
    if not company_name or not role_title:
        raise HTTPException(status_code=400, detail="companyName and roleTitle are required.")
    row = query_one(
        """INSERT INTO jd_sources (college_id, company_name, role_title, source_url, jd_text, active)
           VALUES ($1,$2,$3,$4,$5,TRUE) RETURNING *""",
        [cid, company_name, role_title, (body.get("sourceUrl") or "").strip() or None, (body.get("jdText") or "").strip() or None],
    )
    scanned = scan_jd_source(row)
    _audit("JD_SOURCE_ADDED", current_user, cid, "jd_source", row["id"], {"company": company_name, "role": role_title})
    return {"source": row, "scanResult": scanned}


@router.post("/tnp/jd-sources/scan")
def trigger_jd_scan(current_user: dict = Depends(require_roles(*OFFICER_ROLES))):
    from ..services.jd_scanner import compute_jd_demand_trends, scan_all_active_jds
    cid = resolve_college_id(current_user)
    results = scan_all_active_jds(cid)
    trends = compute_jd_demand_trends(cid)
    _audit("JD_AUTO_SCAN_RUN", current_user, cid, "jd_source", "batch", {"scanned": len(results)})
    return {"scannedCount": len(results), "results": results, "topDemandSkills": trends["topDemandSkills"]}


@router.post("/tnp/drives/inbound-email/poll")
def poll_inbound_company_emails(current_user: dict = Depends(require_roles(*OFFICER_ROLES))):
    from ..services.inbound_mail import poll_company_imap_inbox
    cid = resolve_college_id(current_user)
    res = poll_company_imap_inbox()
    _audit("IMAP_INBOX_POLLED", current_user, cid, "drive_mail", "inbox", {"configured": res.get("configured"), "found": len(res.get("proposals") or [])})
    return res


# =====================================================================
# 3. PLACEMENT ANALYTICS & EXPORTABLE REPORTS (PDF & EXCEL/CSV)
# =====================================================================
def _compute_batch_forecast(students: List[dict]) -> dict:
    n = len(students)
    if n == 0:
        return {
            "projectedPlacementRate": 0.0,
            "uncertaintyPct": 0.0,
            "rangeLow": 0.0,
            "rangeHigh": 0.0,
            "atRiskCount": 0,
            "totalStudents": 0,
            "summary": "No students in filter.",
        }
    probs = [
        1.0
        if s.get("placement_status") == "placed"
        else min(
            0.95,
            max(
                0.08,
                (float(s.get("readiness_score") or 0) / 100.0) * 0.65
                + (float(s.get("cgpa") or 0) / 10.0) * 0.30
                - float(s.get("backlogs") or 0) * 0.10,
            ),
        )
        for s in students
    ]
    projected = round((sum(probs) / n) * 100, 1)
    uncertainty = round(min(12.0, max(2.5, (1.0 / max(1, n ** 0.5)) * 22.0)), 1)
    at_risk = sum(1 for s in students if (s.get("readiness_score") or 0) < 70 or (s.get("backlogs") or 0) > 0)
    return {
        "projectedPlacementRate": projected,
        "uncertaintyPct": uncertainty,
        "rangeLow": round(max(0.0, projected - uncertainty), 1),
        "rangeHigh": round(min(100.0, projected + uncertainty), 1),
        "atRiskCount": at_risk,
        "totalStudents": n,
        "summary": f"Batch placement likely {projected}% (+/-{uncertainty}%). {at_risk} student(s) at risk.",
    }


@router.get("/tnp/analytics")
def placement_analytics(
    collegeId: Optional[int] = Query(None),
    department: Optional[str] = Query(None),
    batchYear: Optional[str] = Query(None),
    academicYear: Optional[str] = Query(None),
    current_user: dict = Depends(require_roles(*OPS_ROLES)),
):
    cid = resolve_college_id(current_user, collegeId)
    if current_user.get("role") == "dept_coordinator":
        from ..services.access import coordinator_department
        department = coordinator_department(current_user)
    students = query_all(
        "SELECT sp.*, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1",
        [cid],
    )
    if department and department != "ALL":
        students = [s for s in students if (s.get("branch") or "") == department]
    if batchYear and batchYear != "ALL":
        students = [s for s in students if str(s.get("batch_year") or "") == str(batchYear)]
    s_ids = {s["id"] for s in students}

    drives = query_all("SELECT * FROM drives WHERE college_id = $1 ORDER BY drive_date ASC", [cid])
    if academicYear and academicYear != "ALL":
        drives = [d for d in drives if (d.get("academic_year") or "2026-27") == academicYear]
    d_ids = {d["id"] for d in drives}

    apps = [a for a in query_all("SELECT * FROM drive_applications WHERE college_id = $1", [cid]) if a["student_id"] in s_ids and (not d_ids or a["drive_id"] in d_ids)]
    mock_attempts = [m for m in query_all("SELECT * FROM mock_attempts WHERE college_id = $1", [cid]) if m["student_id"] in s_ids]

    total_apps = len(apps)
    eligible_apps = sum(1 for a in apps if a.get("eligible"))
    present_apps = sum(1 for a in apps if a.get("attendance") == "present")
    qualified_apps = sum(1 for a in apps if a.get("assessment_qualified"))
    shortlisted_apps = sum(1 for a in apps if a.get("stage") in ("Shortlisted", "Interviewing", "Offered", "Joined"))
    selected_apps = sum(1 for a in apps if a.get("stage") in ("Offered", "Joined"))

    avg_mock_pct = 0.0
    if mock_attempts:
        pcts = []
        for a in mock_attempts:
            tot = _tot(a, "aptitude_total", 30) + _tot(a, "machine_total", 20) + _tot(a, "interview_total", 20) + (a.get("coding_total") or 0)
            sc = (a.get("aptitude_score") or 0) + (a.get("machine_score") or 0) + (a.get("interview_score") or 0) + (a.get("coding_score") or 0)
            pcts.append((sc / tot) * 100 if tot else 0.0)
        avg_mock_pct = round(sum(pcts) / len(pcts), 1)

    dept_stats: Dict[str, dict] = {}
    for s in students:
        b = s.get("branch") or "CSE"
        cur = dept_stats.setdefault(b, {"department": b, "students": 0, "registered": 0, "placed": 0, "avgReadiness": 0})
        cur["students"] += 1
        cur["avgReadiness"] += s.get("readiness_score") or 0
        if s.get("placement_status") == "placed":
            cur["placed"] += 1
        if any(a["student_id"] == s["id"] for a in apps):
            cur["registered"] += 1
    for v in dept_stats.values():
        v["avgReadiness"] = round(v["avgReadiness"] / v["students"], 1) if v["students"] else 0

    company_stats = []
    for d in drives:
        d_apps = [a for a in apps if a["drive_id"] == d["id"]]
        sel = sum(1 for a in d_apps if a.get("stage") in ("Offered", "Joined"))
        company_stats.append({
            "driveId": d["id"],
            "company": d["company_name"],
            "role": d["role_title"],
            "date": d["drive_date"],
            "status": compute_drive_status(d),
            "packageLpa": d.get("package_lpa") or 0,
            "registered": len(d_apps),
            "eligible": sum(1 for a in d_apps if a.get("eligible")),
            "shortlisted": sum(1 for a in d_apps if a.get("stage") in ("Shortlisted", "Interviewing", "Offered", "Joined")),
            "selected": sel,
            "conversionRate": round((sel / len(d_apps)) * 100, 1) if d_apps else 0.0,
        })

    monthly_map: Dict[str, dict] = {}
    for d in drives:
        m = d.get("month_label") or str(d.get("drive_date") or "2026-12")[:7]
        cur = monthly_map.setdefault(m, {"month": m, "drives": 0, "applications": 0, "selections": 0})
        cur["drives"] += 1
        d_apps = [a for a in apps if a["drive_id"] == d["id"]]
        cur["applications"] += len(d_apps)
        cur["selections"] += sum(1 for a in d_apps if a.get("stage") in ("Offered", "Joined"))

    return {
        "summary": {
            "totalStudents": len(students),
            "totalApplications": total_apps,
            "registrationRate": round((len({a["student_id"] for a in apps}) / len(students)) * 100, 1) if students else 0.0,
            "attendanceRate": round((present_apps / total_apps) * 100, 1) if total_apps else 0.0,
            "eligibilityRate": round((eligible_apps / total_apps) * 100, 1) if total_apps else 0.0,
            "assessmentQualificationRate": round((qualified_apps / total_apps) * 100, 1) if total_apps else 0.0,
            "selectionRate": round((selected_apps / total_apps) * 100, 1) if total_apps else 0.0,
            "conversionRate": round((selected_apps / shortlisted_apps) * 100, 1) if shortlisted_apps else 0.0,
            "avgAssessmentScore": avg_mock_pct,
        },
        "roundFunnel": [
            {"stage": "Registered", "count": total_apps},
            {"stage": "Eligible", "count": eligible_apps},
            {"stage": "Attended", "count": present_apps},
            {"stage": "Qualified", "count": qualified_apps},
            {"stage": "Shortlisted", "count": shortlisted_apps},
            {"stage": "Selected", "count": selected_apps},
        ],
        "departmentBreakdown": list(dept_stats.values()),
        "companyStats": company_stats,
        "monthlyComparison": sorted(monthly_map.values(), key=lambda x: x["month"]),
        "batchForecast": _compute_batch_forecast(students),
    }


def _build_pdf_bytes(title: str, subtitle: str, headers: List[str], rows: List[List[str]]) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=28, rightMargin=28, topMargin=32, bottomMargin=32)
    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("RepTitle", parent=styles["Heading1"], fontSize=16, textColor=colors.HexColor("#17151B"))
    sub_st = ParagraphStyle("RepSub", parent=styles["Normal"], fontSize=10, textColor=colors.HexColor("#6A6158"), spaceAfter=10)
    story = [Paragraph(title, title_st), Paragraph(subtitle, sub_st), Spacer(1, 6)]
    data = [headers] + rows
    tbl = Table(data, repeatRows=1)
    tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#17151B")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CFC4B2")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8F6F2")]),
    ]))
    story.append(tbl)
    doc.build(story)
    return buf.getvalue()


def _build_csv_bytes(headers: List[str], rows: List[List[Any]]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(headers)
    for r in rows:
        writer.writerow(r)
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


@router.get("/tnp/reports/drive/{drive_id}/export")
def export_drive_report(
    drive_id: int,
    format: str = Query("pdf"),
    current_user: dict = Depends(require_roles(*OPS_ROLES)),
):
    drive = get_tenant_row(current_user, "drives", drive_id)
    apps = query_all(
        """SELECT da.*, u.name AS student_name, sp.roll_no, sp.branch, sp.division, sp.batch_year, sp.cgpa
           FROM drive_applications da
           JOIN student_profiles sp ON sp.id = da.student_id
           JOIN users u ON u.id = sp.user_id
           WHERE da.drive_id = $1 ORDER BY u.name ASC""",
        [drive_id],
    )
    apps = _dept_only(current_user, apps)
    headers = ["Roll No", "Student", "Dept", "Div", "Batch", "CGPA", "Eligible", "Attendance", "Score", "Stage", "Package (LPA)"]
    rows = [
        [
            str(a.get("roll_no") or ""),
            str(a.get("student_name") or ""),
            str(a.get("branch") or ""),
            str(a.get("division") or "A"),
            str(a.get("batch_year") or ""),
            str(a.get("cgpa") or 0),
            "Yes" if a.get("eligible") else "No",
            str(a.get("attendance") or "registered"),
            str(a.get("assessment_score") or 0),
            str(a.get("stage") or "Registered"),
            str(a.get("offer_package_lpa") or drive.get("package_lpa") or 0) if a.get("stage") in ("Offered", "Joined") else "-",
        ]
        for a in apps
    ]
    if format.lower() in ("excel", "xlsx"):
        sub = f"Date: {drive['drive_date']} | Status: {compute_drive_status(drive).upper()} | Package: {drive.get('package_lpa')} LPA"
        return Response(content=build_xlsx(f"Drive Report: {drive['company_name']} - {drive['role_title']}", sub, [{"title": "Applications", "headers": headers, "rows": rows}]),
                        media_type=XLSX_MEDIA, headers={"Content-Disposition": f'attachment; filename="Drive_Report_{drive_id}.xlsx"'})
    if format.lower() == "csv":
        content = _build_csv_bytes(headers, rows)
        return Response(
            content=content,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="Drive_Report_{drive_id}.csv"'},
        )
    pdf = _build_pdf_bytes(
        f"Drive Report: {drive['company_name']} — {drive['role_title']}",
        f"Date: {drive['drive_date']} | Status: {compute_drive_status(drive).upper()} | Package: {drive.get('package_lpa')} LPA",
        headers,
        rows or [["-", "No registrations yet", "-", "-", "-", "-", "-", "-", "-", "-", "-"]],
    )
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="Drive_Report_{drive_id}.pdf"'},
    )


@router.get("/tnp/reports/consolidated")
def export_consolidated_report(
    scope: str = Query("annual"),
    academicYear: str = Query("2026-27"),
    month: Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    batchYear: Optional[str] = Query(None),
    format: str = Query("pdf"),
    collegeId: Optional[int] = Query(None),
    current_user: dict = Depends(require_roles(*OPS_ROLES)),
):
    cid = resolve_college_id(current_user, collegeId)
    analytics = placement_analytics(collegeId=cid, department=department, batchYear=batchYear, academicYear=academicYear, current_user=current_user)
    comp_stats = analytics["companyStats"]
    if scope == "monthly" and month:
        comp_stats = [c for c in comp_stats if str(c.get("date") or "").startswith(month)]
    headers = ["Company", "Role", "Date", "Status", "Package (LPA)", "Registered", "Eligible", "Shortlisted", "Selected", "Conversion %"]
    rows = [
        [
            str(c["company"]), str(c["role"]), str(c["date"]), str(c["status"]).upper(),
            str(c["packageLpa"]), str(c["registered"]), str(c["eligible"]), str(c["shortlisted"]),
            str(c["selected"]), f"{c['conversionRate']}%",
        ]
        for c in comp_stats
    ]
    label = f"Monthly_{month or 'Current'}" if scope == "monthly" else f"Annual_{academicYear}"
    if format.lower() in ("excel", "xlsx"):
        return Response(content=build_xlsx(f"CampusProof IQ - {scope.title()} Placement Report ({academicYear})",
                                           f"Department: {department or 'All'} | Batch: {batchYear or 'All'} | Generated: {_today()}",
                                           [{"title": "Drives", "headers": headers, "rows": rows}]),
                        media_type=XLSX_MEDIA, headers={"Content-Disposition": f'attachment; filename="Placement_{label}.xlsx"'})
    if format.lower() == "csv":
        return Response(
            content=_build_csv_bytes(headers, rows),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="Placement_{label}.csv"'},
        )
    pdf = _build_pdf_bytes(
        f"CampusProof IQ — {scope.title()} Placement Report ({academicYear})",
        f"Department: {department or 'All'} | Batch: {batchYear or 'All'} | Generated: {_today()}",
        headers,
        rows or [["-", "No drives match filters", "-", "-", "-", "-", "-", "-", "-", "-"]],
    )
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="Placement_{label}.pdf"'},
    )


# =====================================================================
# 4. ANNUAL LEADERBOARDS (MOCK DRIVES & COMPANY DRIVES)
# =====================================================================
@router.get("/leaderboards")
def annual_leaderboards(
    academicYear: str = Query("2026-27"),
    collegeId: Optional[int] = Query(None),
    current_user: dict = Depends(require_roles(*STAFF_ROLES, "student", "recruiter")),
):
    cid = resolve_college_id(current_user, collegeId)
    students = query_all(
        "SELECT sp.*, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1",
        [cid],
    )
    attempts = query_all("SELECT * FROM mock_attempts WHERE college_id = $1", [cid])
    apps = query_all(
        """SELECT da.*, d.academic_year, d.package_lpa
           FROM drive_applications da JOIN drives d ON d.id = da.drive_id
           WHERE da.college_id = $1""",
        [cid],
    )

    mock_board = []
    company_board = []
    for s in students:
        s_att = [a for a in attempts if a["student_id"] == s["id"] and (a.get("academic_year") or "2026-27") == academicYear]
        if s_att:
            pcts = []
            for a in s_att:
                tot = _tot(a, "aptitude_total", 30) + _tot(a, "machine_total", 20) + _tot(a, "interview_total", 20) + (a.get("coding_total") or 0) + (a.get("paragraph_total") or 0)
                sc = (a.get("aptitude_score") or 0) + (a.get("machine_score") or 0) + (a.get("interview_score") or 0) + (a.get("coding_score") or 0) + (a.get("paragraph_score") or 0)
                pcts.append((sc / tot) * 100 if tot else 0.0)
            avg_pct = round(sum(pcts) / len(pcts), 1)
            best_pct = round(max(pcts), 1)
            qual_cnt = sum(1 for a in s_att if a.get("qualified"))
            part_pts = min(25.0, len(s_att) * 8.0 + qual_cnt * 5.0)
            score = round(avg_pct * 0.75 + part_pts, 1)
            mock_board.append({
                "studentId": s["id"],
                "name": s["name"],
                "rollNo": s.get("roll_no"),
                "branch": s.get("branch"),
                "batchYear": s.get("batch_year"),
                "attemptsCount": len(s_att),
                "qualifiedCount": qual_cnt,
                "avgScorePct": avg_pct,
                "bestScorePct": best_pct,
                "leaderboardScore": score,
                "scoreBreakdown": {"averageScorePoints": round(avg_pct * 0.75, 1), "participationPoints": round(part_pts, 1)},
            })

        s_apps = [a for a in apps if a["student_id"] == s["id"] and (a.get("academic_year") or "2026-27") == academicYear]
        if s_apps or s.get("placement_status") == "placed":
            offers = sum(1 for a in s_apps if a.get("stage") in ("Offered", "Joined"))
            shortlists = sum(1 for a in s_apps if a.get("stage") in ("Shortlisted", "Interviewing"))
            assess_avg = round(sum(float(a.get("assessment_score") or 0) for a in s_apps) / len(s_apps), 1) if s_apps else 0.0
            pkg = float(s.get("placed_package_lpa") or 0)
            # a student recorded as placed counts one offer even without an offer-stage application, and is scored on it
            offers_eff = offers if offers else (1 if s.get("placement_status") == "placed" else 0)
            comp_score = round(offers_eff * 100 + shortlists * 40 + len(s_apps) * 10 + assess_avg * 0.5 + pkg * 2.0, 1)
            company_board.append({
                "studentId": s["id"],
                "name": s["name"],
                "rollNo": s.get("roll_no"),
                "branch": s.get("branch"),
                "batchYear": s.get("batch_year"),
                "drivesParticipated": len(s_apps),
                "shortlistedCount": shortlists,
                "offersCount": offers_eff,
                "placedCompany": s.get("placed_company"),
                "packageLpa": pkg,
                "avgAssessmentScore": assess_avg,
                "leaderboardScore": comp_score,
                "scoreBreakdown": {"offerPoints": offers_eff * 100, "shortlistPoints": shortlists * 40, "participationPoints": len(s_apps) * 10,
                                   "assessmentPoints": round(assess_avg * 0.5, 1), "packagePoints": round(pkg * 2.0, 1)},
            })

    mock_board.sort(key=lambda x: (x["leaderboardScore"], x["avgScorePct"]), reverse=True)
    company_board.sort(key=lambda x: (x["leaderboardScore"], x["offersCount"], x["packageLpa"]), reverse=True)
    for i, item in enumerate(mock_board):
        item["rank"] = i + 1
    for i, item in enumerate(company_board):
        item["rank"] = i + 1

    return {
        "academicYear": academicYear,
        "scoringCriteria": {
            "mockDrives": "75% Average Mock Drive Score (%) + up to 25 pts for participation & qualification consistency",
            "companyDrives": "100 pts per Offer/Selection + 40 pts per Shortlist/Interview + 10 pts per Drive Participation + 0.5x Avg Assessment + 2x Package (LPA)",
        },
        "mockDriveLeaderboard": mock_board,
        "companyDriveLeaderboard": company_board,
    }


# =====================================================================
# 5. MENTOR ALLOCATION & MONITORING
# =====================================================================
# Mentor profiles and allocations live in allocation_routes.py.


@router.post("/tnp/mentors/programmes", status_code=201)
def create_mentor_programme(
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    mentor = get_tenant_row(current_user, "mentors", int(body.get("mentorId") or 0))
    row = query_one(
        """INSERT INTO mentor_training_programmes (college_id, mentor_id, title, skill_area, scheduled_date, status, participants_count, completion_rate)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *""",
        [
            mentor["college_id"], mentor["id"], body.get("title") or "Placement Bootcamp",
            body.get("skillArea") or "DSA & System Design", body.get("scheduledDate") or _today(),
            body.get("status") or "active", int(body.get("participantsCount") or 0), int(body.get("completionRate") or 0),
        ],
    )
    return {"programme": row}


# =====================================================================
# 6. STUDENT SUPPORT & INTERVENTION MONITORING
# =====================================================================
IV_STATUSES = ("Pending", "In Progress", "Completed")
IV_CATEGORIES = ("Academic", "Technical", "Assessment", "Placement", "General")
FOLLOWUP_STATUSES = ("scheduled", "completed", "missed", "cancelled")


def _iso_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _txt(v: Any, limit: int = 2000) -> Optional[str]:
    if v is None:
        return None
    t = str(v).strip()
    return t[:limit] if t else None


def _valid_date(v: Any, field: str) -> Optional[str]:
    if v in (None, ""):
        return None
    t = str(v).strip()[:10]
    try:
        datetime.strptime(t, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail=f"{field} must be a date (YYYY-MM-DD).")
    return t


def _intervention_mentor(current_user: dict, student: dict, mentor_id: Optional[int], allocate: bool) -> Optional[int]:
    """The mentor an intervention may name. Officers: any mentor of the college. A coordinator: a mentor already
    actively allocated to the student; any other mentor goes through the allocation rules (direct assignment of their
    own department's College Mentors, otherwise a recommendation to the T&P cell)."""
    if not mentor_id:
        return None
    if not query_one("SELECT id FROM mentors WHERE id = $1 AND college_id = $2", [mentor_id, student["college_id"]]):
        raise HTTPException(status_code=400, detail="That mentor does not belong to this college.")
    allocated = query_one("SELECT id FROM mentor_allocations WHERE mentor_id = $1 AND student_id = $2 AND status IN ('active','paused')",
                          [mentor_id, student["id"]])
    if allocated:
        return mentor_id
    if allocate:
        from .allocation_routes import allocate as allocate_mentor
        res = allocate_mentor({"mentorId": mentor_id, "studentIds": [student["id"]], "allocationType": "General",
                               "skillFocus": "Placement Readiness", "notes": "Assigned for a student support intervention"},
                              current_user=current_user)
        return mentor_id if res.get("status") == "active" else None
    if current_user.get("role") == "dept_coordinator":
        raise HTTPException(status_code=403, detail="That mentor is not allocated to this student. Tick 'allocate this mentor' "
                                                    "to assign or recommend them first.")
    return mentor_id


def _iv_out(iv: dict, followups: List[dict], figures: Optional[dict] = None) -> dict:
    iv = dict(iv)
    iv.pop("observations", None)          # the mentor's private observations stay in the Mentor Portal
    today = _today()
    cur_r = (figures or {}).get("readiness", iv.get("current_readiness") or 0)
    nxt = next((f for f in followups if f.get("status") == "scheduled"), None)
    return {
        **iv,
        "currentReadiness": cur_r,
        "readinessDelta": round(float(cur_r or 0) - float(iv.get("readiness_before") or 0), 1),
        "currentVerifiedSkills": (figures or {}).get("verifiedSkills"),
        "skillsDelta": ((figures or {}).get("verifiedSkills") - int(iv.get("skills_before_count") or 0)) if figures else None,
        "currentAssessmentPct": (figures or {}).get("latestAssessmentPct"),
        "assessmentDelta": (round(figures["latestAssessmentPct"] - float(iv["assessment_before"]), 1)
                            if figures and figures.get("latestAssessmentPct") is not None and iv.get("assessment_before") is not None else None),
        "flags": safe_json_parse(iv.get("flags_json"), []) or [],
        "overdue": bool(iv.get("follow_up_date") and str(iv["follow_up_date"])[:10] < today and iv.get("status") != "Completed"),
        "history": safe_json_parse(iv.get("history_json"), []),
        "followUps": followups,
        "nextFollowUp": nxt,
        "overdueFollowUps": sum(1 for f in followups if f.get("status") == "scheduled" and str(f.get("scheduled_date"))[:10] < today),
    }


@router.get("/tnp/interventions")
def list_interventions(
    collegeId: Optional[int] = Query(None),
    current_user: dict = Depends(require_roles(*OPS_ROLES)),
):
    cid = resolve_college_id(current_user, collegeId)
    interventions = query_all(
        """SELECT si.*, u.name AS student_name, sp.branch, sp.roll_no, sp.batch_year, sp.readiness_score AS current_readiness,
                  sp.backlogs, m.name AS mentor_name, m.mentor_type, cu.name AS created_by_name
           FROM student_interventions si
           JOIN student_profiles sp ON sp.id = si.student_id
           JOIN users u ON u.id = sp.user_id
           LEFT JOIN mentors m ON m.id = si.mentor_id
           LEFT JOIN users cu ON cu.id = si.created_by
           WHERE si.college_id = $1 ORDER BY si.id DESC""",
        [cid],
    )
    interventions = _dept_only(current_user, interventions)
    fus = query_all("SELECT * FROM intervention_followups WHERE college_id = $1 ORDER BY scheduled_date ASC, id ASC", [cid])
    by_iv: Dict[int, List[dict]] = {}
    for f in fus:
        by_iv.setdefault(f["intervention_id"], []).append(f)
    return {"interventions": [_iv_out(iv, by_iv.get(iv["id"], [])) for iv in interventions]}


@router.post("/tnp/interventions", status_code=201)
@transactional
def create_intervention(
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles(*OPS_ROLES)),
):
    from ..services.access import require_student_access
    from ..services.department import student_figures

    try:
        sid = int(body.get("studentId") or 0)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="studentId must be a number.")
    student = get_tenant_row(current_user, "student_profiles", sid)
    require_student_access(current_user, student)
    reason = _txt(body.get("reason"), 300)
    if not reason:
        raise HTTPException(status_code=400, detail="Give the reason for the intervention.")
    category = body.get("category") or "General"
    if category not in IV_CATEGORIES:
        raise HTTPException(status_code=400, detail=f"category must be one of: {', '.join(IV_CATEGORIES)}.")
    priority = body.get("priority") or "Medium"
    if priority not in ("Low", "Medium", "High"):
        raise HTTPException(status_code=400, detail="priority must be Low, Medium or High.")
    follow_up = _valid_date(body.get("followUpDate"), "followUpDate")
    mentor_id = int(body["mentorId"]) if body.get("mentorId") else None
    mentor_id = _intervention_mentor(current_user, student, mentor_id, bool(body.get("allocateMentor")))
    fig = student_figures(student)
    flags = body.get("flags") if isinstance(body.get("flags"), list) else []
    now = _iso_now()
    hist = [{"at": now, "by": current_user["name"], "role": current_user["role"], "event": "Created", "status": "Pending",
             "note": "Intervention created"}]
    if body.get("mentorId") and not mentor_id:
        hist.append({"at": now, "by": current_user["name"], "role": current_user["role"], "event": "Mentor recommended",
                     "status": "Pending", "note": "Mentor recommended to the T&P cell for approval"})
    elif mentor_id:
        hist.append({"at": now, "by": current_user["name"], "role": current_user["role"], "event": "Mentor assigned",
                     "status": "Pending", "note": f"Mentor #{mentor_id} responsible"})
    row = query_one(
        """INSERT INTO student_interventions
           (college_id, student_id, mentor_id, reason, status, priority, follow_up_date, readiness_before, skills_before_count,
            action_plan, history_json, created_by, category, objectives, expected_outcomes, flags_json, assessment_before, updated_at)
           VALUES ($1,$2,$3,$4,'Pending',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,CURRENT_TIMESTAMP) RETURNING *""",
        [
            student["college_id"], student["id"], mentor_id, reason, priority, follow_up, float(fig["readiness"]),
            fig["verifiedSkills"], _txt(body.get("actionPlan")) or "", json.dumps(hist), current_user["id"], category,
            _txt(body.get("objectives")), _txt(body.get("expectedOutcomes")), json.dumps(flags[:12]), fig["latestAssessmentPct"],
        ],
    )
    if follow_up:
        query("""INSERT INTO intervention_followups (college_id, intervention_id, student_id, scheduled_date, mode, agenda, status,
                     created_by, created_by_name, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,'scheduled',$7,$8,$9,$9)""",
              [student["college_id"], row["id"], student["id"], follow_up, _txt(body.get("followUpMode"), 60) or "In person",
               "First review of the intervention", current_user["id"], current_user["name"], now])
    _audit("INTERVENTION_CREATED", current_user, student["college_id"], "student_intervention", row["id"],
           {"studentId": student["id"], "reason": reason, "category": category, "mentorId": mentor_id})
    msg = "Intervention created."
    if body.get("mentorId") and not mentor_id:
        msg += " The mentor was sent to the T&P cell as a recommendation."
    return {"intervention": row, "message": msg}


@router.put("/tnp/interventions/{intervention_id}")
@transactional
def update_intervention(
    intervention_id: int,
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles(*OPS_ROLES)),
):
    from ..services.access import changes, require_student_access
    from ..services.department import student_figures

    iv = get_tenant_row(current_user, "student_interventions", intervention_id)
    student = query_one("SELECT * FROM student_profiles WHERE id = $1", [iv["student_id"]]) or {}
    require_student_access(current_user, student)
    new_status = body.get("status") or iv["status"]
    if new_status not in IV_STATUSES:
        raise HTTPException(status_code=400, detail="status must be Pending, In Progress, or Completed.")
    if iv["status"] == "Completed" and new_status != "Completed" and not body.get("reopen"):
        raise HTTPException(status_code=409, detail="This intervention is completed. Reopen it explicitly to change its status.")
    note = _txt(body.get("progressNote") or body.get("outcomeNotes"))
    if new_status == "Completed" and iv["status"] != "Completed" and not (_txt(body.get("outcomeNotes")) or iv.get("outcome_notes")):
        raise HTTPException(status_code=400, detail="Record completion remarks (outcome) to complete the intervention.")
    category = body.get("category")
    if category is not None and category not in IV_CATEGORIES:
        raise HTTPException(status_code=400, detail=f"category must be one of: {', '.join(IV_CATEGORIES)}.")
    priority = body.get("priority")
    if priority is not None and priority not in ("Low", "Medium", "High"):
        raise HTTPException(status_code=400, detail="priority must be Low, Medium or High.")
    mentor_id = None
    if body.get("mentorId"):
        mentor_id = _intervention_mentor(current_user, student, int(body["mentorId"]), bool(body.get("allocateMentor")))
    follow_up = _valid_date(body.get("followUpDate"), "followUpDate")
    fig = student_figures(student)
    hist = safe_json_parse(iv.get("history_json"), []) or []
    entry = {"at": _iso_now(), "by": current_user["name"], "role": current_user["role"], "status": new_status,
             "event": "Status changed" if new_status != iv["status"] else "Progress update",
             "note": note or f"Updated status to {new_status}", "readiness": fig["readiness"],
             "verifiedSkills": fig["verifiedSkills"], "assessmentPct": fig["latestAssessmentPct"]}
    if mentor_id and mentor_id != iv.get("mentor_id"):
        entry["event"] = "Mentor assigned" if new_status == iv["status"] else entry["event"]
        entry["mentorId"] = mentor_id
    elif body.get("mentorId") and not mentor_id:
        entry["event"] = "Mentor recommended"
    hist.append(entry)
    closed_at = _iso_now() if new_status == "Completed" and iv["status"] != "Completed" else (None if new_status != "Completed" else iv.get("closed_at"))
    query(
        """UPDATE student_interventions
           SET status = $1, mentor_id = COALESCE($2, mentor_id), follow_up_date = COALESCE($3, follow_up_date),
               outcome_notes = COALESCE($4, outcome_notes), readiness_after = $5, skills_after_count = $6, history_json = $7,
               category = COALESCE($8, category), priority = COALESCE($9, priority), objectives = COALESCE($10, objectives),
               expected_outcomes = COALESCE($11, expected_outcomes), action_plan = COALESCE($12, action_plan),
               assessment_after = $13, closed_at = $14, updated_at = CURRENT_TIMESTAMP
           WHERE id = $15""",
        [new_status, mentor_id, follow_up, _txt(body.get("outcomeNotes")), float(fig["readiness"]), fig["verifiedSkills"],
         json.dumps(hist), category, priority, _txt(body.get("objectives")), _txt(body.get("expectedOutcomes")),
         _txt(body.get("actionPlan")), fig["latestAssessmentPct"], closed_at, intervention_id],
    )
    _audit("INTERVENTION_UPDATED", current_user, iv["college_id"], "student_intervention", intervention_id,
           {"studentId": iv["student_id"], "changes": changes(iv, {"status": new_status, "follow_up_date": follow_up,
                                                                   "mentor_id": mentor_id, "outcome_notes": _txt(body.get("outcomeNotes")),
                                                                   "priority": priority, "category": category})})
    msg = f"Intervention updated to {new_status}."
    if body.get("mentorId") and not mentor_id:
        msg += " The mentor was sent to the T&P cell as a recommendation."
    return {"message": msg}


@router.post("/tnp/interventions/{intervention_id}/followups", status_code=201)
@transactional
def schedule_followup(intervention_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*OPS_ROLES))):
    from ..services.access import require_student_access

    iv = get_tenant_row(current_user, "student_interventions", intervention_id)
    student = query_one("SELECT * FROM student_profiles WHERE id = $1", [iv["student_id"]]) or {}
    require_student_access(current_user, student)
    if iv["status"] == "Completed":
        raise HTTPException(status_code=409, detail="This intervention is completed; reopen it to schedule follow-ups.")
    date = _valid_date(body.get("scheduledDate"), "scheduledDate")
    if not date:
        raise HTTPException(status_code=400, detail="Choose the follow-up date.")
    now = _iso_now()
    row = query_one("""INSERT INTO intervention_followups (college_id, intervention_id, student_id, scheduled_date, mode, agenda, status,
                           created_by, created_by_name, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,'scheduled',$7,$8,$9,$9) RETURNING *""",
                    [iv["college_id"], iv["id"], iv["student_id"], date, _txt(body.get("mode"), 60) or "In person",
                     _txt(body.get("agenda")), current_user["id"], current_user["name"], now])
    hist = safe_json_parse(iv.get("history_json"), []) or []
    hist.append({"at": now, "by": current_user["name"], "role": current_user["role"], "status": iv["status"], "event": "Follow-up scheduled",
                 "note": f"Follow-up on {date}" + (f": {_txt(body.get('agenda'))}" if body.get("agenda") else "")})
    nxt = query_one("SELECT MIN(scheduled_date) AS d FROM intervention_followups WHERE intervention_id = $1 AND status = 'scheduled'", [iv["id"]])
    query("UPDATE student_interventions SET history_json = $1, follow_up_date = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3",
          [json.dumps(hist), (nxt or {}).get("d") or date, iv["id"]])
    _audit("INTERVENTION_FOLLOWUP_SCHEDULED", current_user, iv["college_id"], "intervention_followup", row["id"],
           {"studentId": iv["student_id"], "interventionId": iv["id"], "date": date})
    return {"followUp": row, "message": f"Follow-up scheduled for {date}."}


@router.put("/tnp/intervention-followups/{followup_id}")
@transactional
def update_followup(followup_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*OPS_ROLES))):
    from ..services.access import require_student_access
    from ..services.department import student_figures

    fu = get_tenant_row(current_user, "intervention_followups", followup_id)
    iv = get_tenant_row(current_user, "student_interventions", fu["intervention_id"])
    student = query_one("SELECT * FROM student_profiles WHERE id = $1", [iv["student_id"]]) or {}
    require_student_access(current_user, student)
    status = body.get("status") or fu["status"]
    if status not in FOLLOWUP_STATUSES:
        raise HTTPException(status_code=400, detail=f"status must be one of: {', '.join(FOLLOWUP_STATUSES)}.")
    notes = _txt(body.get("notes"))
    if status in ("completed", "missed") and not (notes or fu.get("notes")):
        raise HTTPException(status_code=400, detail="Record what happened at the follow-up.")
    date = _valid_date(body.get("scheduledDate"), "scheduledDate")
    now = _iso_now()
    readiness = student_figures(student)["readiness"] if status == "completed" else fu.get("readiness_at")
    query("""UPDATE intervention_followups SET status = $1, notes = COALESCE($2, notes), scheduled_date = COALESCE($3, scheduled_date),
                 readiness_at = $4, completed_at = $5, updated_at = $6 WHERE id = $7""",
          [status, notes, date, readiness, now if status in ("completed", "missed") else None, now, followup_id])
    hist = safe_json_parse(iv.get("history_json"), []) or []
    label = {"completed": "Follow-up completed", "missed": "Follow-up missed", "cancelled": "Follow-up cancelled",
             "scheduled": "Follow-up rescheduled"}[status]
    hist.append({"at": now, "by": current_user["name"], "role": current_user["role"], "status": iv["status"], "event": label,
                 "note": notes or f"{fu['scheduled_date']}" + (f" → {date}" if date and date != fu["scheduled_date"] else ""),
                 **({"readiness": readiness} if status == "completed" else {})})
    nxt = query_one("SELECT MIN(scheduled_date) AS d FROM intervention_followups WHERE intervention_id = $1 AND status = 'scheduled'", [iv["id"]])
    new_iv_status = "In Progress" if status == "completed" and iv["status"] == "Pending" else iv["status"]
    query("UPDATE student_interventions SET history_json = $1, follow_up_date = $2, status = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4",
          [json.dumps(hist), (nxt or {}).get("d"), new_iv_status, iv["id"]])
    _audit("INTERVENTION_FOLLOWUP_UPDATED", current_user, iv["college_id"], "intervention_followup", followup_id,
           {"studentId": iv["student_id"], "interventionId": iv["id"], "status": status})
    return {"message": f"{label}."}


# =====================================================================
# 7. RECRUITER CREDENTIAL GENERATION & ACCESS DISPATCH
# =====================================================================
@router.post("/tnp/recruiters/generate", status_code=201)
def generate_recruiter_credentials(
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    """Generate login ID (email) & password for a recruiter and send them access to create Mock Drives & job requirements."""
    import re
    import secrets
    import bcrypt

    cid = resolve_college_id(current_user, body.get("collegeId"))
    company = (body.get("companyName") or "Partner Company").strip()
    rec_name = (body.get("recruiterName") or f"{company} Recruiter").strip()
    slug = re.sub(r"[^a-z0-9]+", "", company.lower())[:14] or "company"
    raw_email = (body.get("email") or "").strip().lower()
    email = raw_email or f"recruiter.{slug}.{secrets.token_hex(2)}@campusproof.edu"

    existing = query_one("SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [email])
    if existing:
        raise HTTPException(status_code=409, detail=f"Email '{email}' is already registered.")

    raw_password = (body.get("password") or "").strip() or f"Rec@{secrets.randbelow(9000) + 1000}{secrets.choice('ABCDEFGH')}"
    pw_hash = bcrypt.hashpw(raw_password.encode("utf-8"), bcrypt.gensalt(rounds=8)).decode("utf-8")
    uni_id = (query_one("SELECT university_id FROM colleges WHERE id = $1", [cid]) or {}).get("university_id")

    created = query_one(
        """INSERT INTO users (college_id, university_id, department, role, name, email, password_hash, status, mfa_enabled)
           VALUES ($1,$2,'Placement','recruiter',$3,$4,$5,'active',FALSE)
           RETURNING id, name, email, role, college_id, status""",
        [cid, uni_id, f"{rec_name} ({company})", email, pw_hash],
    )

    # Record welcome notification + logged access dispatch in bulk_mails
    query(
        "INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,'success')",
        [
            created["id"],
            cid,
            "Recruiter Access Granted",
            f"Welcome {rec_name}! You now have access to the Company Mock Drives tab, Job Requirements, and Candidate Shortlisting.",
        ],
    )
    query(
        """INSERT INTO bulk_mails (college_id, sender_id, template_name, subject, body, segment, recipient_count, status, sandbox_mode)
           VALUES ($1,$2,'Recruiter Access Invite',$3,$4,'Single Recruiter',1,'sent',TRUE)""",
        [
            cid,
            current_user["id"],
            f"CampusProof IQ Recruiter Portal Access — {company}",
            f"Login ID: {email}\nTemporary Password: {raw_password}\nPermissions: Create Company Mock Drives, Set Eligibility Criteria, View Top Performers & PDF Reports, Post Job Requirements.",
        ],
    )

    _audit(
        "RECRUITER_CREDENTIALS_GENERATED",
        current_user,
        cid,
        "user",
        created["id"],
        {"email": email, "company": company, "mockDriveAccess": True},
    )
    return {
        "recruiter": created,
        "credentials": {
            "email": email,
            "password": raw_password,
            "companyName": company,
            "recruiterName": rec_name,
            "portal": "Recruiter Portal (Company Mock Drives, Eligibility, Top Performers & Job Requirements)",
        },
        "message": f"Generated credentials for {company} and dispatched Mock Drive access.",
    }


@router.post("/tnp/recruiters/{recruiter_id}/reset-password")
def reset_recruiter_password(
    recruiter_id: int,
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    import secrets
    import bcrypt

    cid = resolve_college_id(current_user)
    rec = query_one("SELECT id, name, email, college_id FROM users WHERE id = $1 AND role = 'recruiter' AND college_id = $2", [recruiter_id, cid])
    if not rec:
        raise HTTPException(status_code=404, detail="Recruiter not found in your college.")
    new_pw = f"Rec@{secrets.randbelow(9000) + 1000}{secrets.choice('ABCDEFGH')}"
    pw_hash = bcrypt.hashpw(new_pw.encode("utf-8"), bcrypt.gensalt(rounds=8)).decode("utf-8")
    query("UPDATE users SET password_hash = $1, status = 'active', session_version = session_version + 1 WHERE id = $2", [pw_hash, recruiter_id])
    _audit("RECRUITER_PASSWORD_RESET", current_user, cid, "user", recruiter_id, {"email": rec["email"]})
    return {
        "credentials": {"email": rec["email"], "password": new_pw, "recruiterName": rec["name"]},
        "message": f"Password reset for {rec['email']}.",
    }


# =====================================================================
# 6. T&P REDESIGN: ELIGIBILITY SIMULATION, GOVERNANCE, FLIGHT RECORDER,
#    QUESTION BANK & COLLEGE SETTINGS
# =====================================================================

def _ensure_tnp_redesign_tables():
    from ..db import is_postgres
    id_col = "SERIAL PRIMARY KEY" if is_postgres() else "INTEGER PRIMARY KEY AUTOINCREMENT"
    query(
        f"""CREATE TABLE IF NOT EXISTS tnp_question_bank (
            id {id_col},
            college_id INTEGER NOT NULL,
            category TEXT NOT NULL DEFAULT 'Aptitude',
            difficulty TEXT NOT NULL DEFAULT 'Medium',
            topic TEXT NOT NULL DEFAULT 'General',
            question_text TEXT NOT NULL,
            options_json TEXT,
            answer_index INTEGER DEFAULT 0,
            sample_input TEXT,
            sample_output TEXT,
            created_by TEXT,
            created_at TEXT NOT NULL
        )"""
    )
    query(
        f"""CREATE TABLE IF NOT EXISTS tnp_college_configs (
            college_id INTEGER PRIMARY KEY,
            config_json TEXT NOT NULL,
            updated_by TEXT,
            updated_at TEXT NOT NULL
        )"""
    )


DEFAULT_TNP_SETTINGS = {
    "institutionConfig": {
        "academicYear": "2026-27",
        "placementSeason": "Campus Hiring Season 2026-27",
        "defaultMinCgpa": 6.5,
        "maxActiveOffers": 2,
        "dreamOfferThresholdLpa": 10.0,
    },
    "taxonomyConfig": {
        "framework": "ESCO + O*NET + NSQF",
        "verifiedStates": ["Claimed", "Observed", "Evidence-linked", "Verified", "Expired"],
        "minConfidenceForVerified": 80,
    },
    "evidencePolicies": {
        "certificateExpiryDays": 365,
        "githubReverifyDays": 90,
        "requireMentorSignoffForProjects": True,
        "allowGoogleDriveLinks": True,
    },
    "assessmentConfig": {
        "mockPassThresholdPct": 60,
        "proctoringCopyLimit": 2,
        "allowRetestOnAppeal": True,
    },
    "notificationTemplates": {
        "driveInviteSubject": "Campus Hiring Drive Invitation — {company} ({role})",
        "clarificationSubject": "Action Required: Evidence Clarification Needed",
        "interventionSubject": "Placement Support & Mentorship Plan Assigned",
    },
    "platformPreferences": {
        "requireOfficerApprovalForAi": True,
        "showAiConfidenceDisclaimers": True,
        "autoFlagLowReadinessBelow": 70,
    },
}


@router.post("/tnp/eligibility/simulate")
def simulate_eligibility(
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    """Dry-run cohort eligibility simulation without mutating live eligibility."""
    cid = resolve_college_id(current_user, body.get("collegeId"))
    min_cgpa = float(body.get("minCgpa") or 0)
    max_backlogs = int(body.get("maxBacklogs") if body.get("maxBacklogs") is not None else 99)
    allowed_branches = [str(b).strip().upper() for b in (body.get("allowedBranches") or []) if str(b).strip()]
    required_skills = [str(s).strip().lower() for s in (body.get("requiredSkills") or []) if str(s).strip()]
    require_verified = bool(body.get("requireVerifiedSkills", False))
    require_mock_pass = bool(body.get("requireMockPass", False))

    students = query_all(
        "SELECT sp.*, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted'",
        [cid],
    )
    skills = query_all("SELECT student_id, name, state FROM skills WHERE college_id = $1", [cid])
    skills_by_student: Dict[int, List[dict]] = {}
    for sk in skills:
        skills_by_student.setdefault(sk["student_id"], []).append(sk)

    eligible: List[dict] = []
    ineligible: List[dict] = []
    exclusion_reasons: Dict[str, int] = {"CGPA": 0, "Backlogs": 0, "Branch": 0, "Skills": 0, "Mock Readiness": 0}
    branch_map: Dict[str, Dict[str, int]] = {}

    for s in students:
        branch = str(s.get("branch") or "OTHER").upper()
        branch_map.setdefault(branch, {"total": 0, "eligible": 0})
        branch_map[branch]["total"] += 1
        reasons: List[str] = []

        if float(s.get("cgpa") or 0) < min_cgpa:
            reasons.append(f"CGPA {s.get('cgpa')} < {min_cgpa}")
            exclusion_reasons["CGPA"] += 1
        if int(s.get("backlogs") or 0) > max_backlogs:
            reasons.append(f"Backlogs {s.get('backlogs')} > {max_backlogs}")
            exclusion_reasons["Backlogs"] += 1
        if allowed_branches and branch not in allowed_branches:
            reasons.append(f"Branch {branch} excluded")
            exclusion_reasons["Branch"] += 1
        if require_mock_pass and float(s.get("readiness_score") or 0) < 60:
            reasons.append(f"Readiness {s.get('readiness_score')}% < 60%")
            exclusion_reasons["Mock Readiness"] += 1

        if required_skills:
            s_skills = skills_by_student.get(s["id"], [])
            have = {
                str(sk.get("name") or "").strip().lower()
                for sk in s_skills
                if (not require_verified or sk.get("state") == "Verified")
            }
            missing = [req for req in required_skills if req not in have]
            if missing:
                reasons.append(f"Missing skills: {', '.join(missing[:3])}")
                exclusion_reasons["Skills"] += 1

        entry = {
            "id": s["id"],
            "name": s["name"],
            "branch": branch,
            "cgpa": s.get("cgpa"),
            "backlogs": s.get("backlogs"),
            "readiness": s.get("readiness_score"),
            "reasons": reasons,
        }
        if not reasons:
            eligible.append(entry)
            branch_map[branch]["eligible"] += 1
        else:
            ineligible.append(entry)

    return {
        "dryRun": True,
        "totalStudents": len(students),
        "eligibleCount": len(eligible),
        "ineligibleCount": len(ineligible),
        "eligibleRatePct": round((len(eligible) / len(students)) * 100, 1) if students else 0,
        "branchBreakdown": [
            {"branch": br, "total": counts["total"], "eligible": counts["eligible"]}
            for br, counts in sorted(branch_map.items())
        ],
        "exclusionReasons": exclusion_reasons,
        "sampleEligible": eligible[:25],
        "sampleIneligible": ineligible[:25],
    }


@router.get("/tnp/governance")
def get_tnp_governance(
    collegeId: Optional[int] = Query(None),
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    cid = resolve_college_id(current_user, collegeId)
    students = query_all(
        "SELECT sp.id, sp.branch, sp.consent_json, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted'",
        [cid],
    )
    # Consent lives in student_profiles.consent_json (purposes: recruiterVisible, aiProfiling, githubReadOnly); only an explicit true counts as consent.
    consent_rows = []
    rec_on = ai_on = withdrawn = 0
    for s in students:
        consent = safe_json_parse(s.get("consent_json"), {}) or {}
        r_ok = consent.get("recruiterVisible") is True
        a_ok = consent.get("aiProfiling") is True
        if r_ok:
            rec_on += 1
        else:
            withdrawn += 1
        if a_ok:
            ai_on += 1
        consent_rows.append({
            "studentId": s["id"],
            "name": s["name"],
            "branch": s["branch"],
            "recruiterVisibility": r_ok,
            "aiProcessing": a_ok,
        })

    ai_approvals = query_all(
        "SELECT a.*, u.name AS student_name FROM ai_approvals a JOIN student_profiles sp ON sp.id = a.student_id JOIN users u ON u.id = sp.user_id WHERE a.college_id = $1 ORDER BY a.id DESC LIMIT 40",
        [cid],
    )
    audit_logs = query_all("SELECT * FROM audit_logs WHERE college_id = $1 ORDER BY id DESC LIMIT 80", [cid])
    from ..services.audit import verify_chain
    chain_status = verify_chain(cid)

    return {
        "consentSummary": {
            "totalStudents": len(students),
            "recruiterVisible": rec_on,
            "aiProcessingEnabled": ai_on,
            "withdrawnCount": withdrawn,
        },
        "consentRows": consent_rows,
        "aiAutomationLogs": ai_approvals,
        "auditLogs": audit_logs,
        "hashChain": chain_status,
    }


@router.get("/tnp/students/{student_id}/eligibility-assessments")
def get_student_eligibility_assessments(
    student_id: int,
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    """Real eligibility (every company drive of the college, rule by rule) and mock-assessment history for one student."""
    from ..services.consistency import _attempt_month, evaluate_student_eligibility, get_effective_mock_result
    from ..services.evaluations import machine_overall, machine_rounds

    student = get_tenant_row(current_user, "student_profiles", student_id)
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student_id])
    attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [student_id])
    apps = {a["drive_id"]: a for a in query_all("SELECT * FROM drive_applications WHERE student_id = $1", [student_id])}
    drives = query_all(
        """SELECT d.*, p.min_cgpa, p.max_backlogs, p.allowed_branches_json, p.min_verified_skills, p.min_mock_score,
                  p.version AS policy_version, p.name AS policy_name
           FROM drives d LEFT JOIN eligibility_policies p ON p.id = d.eligibility_policy_id
           WHERE d.college_id = $1 ORDER BY d.drive_date DESC, d.id DESC""",
        [student["college_id"]],
    )
    out_drives = []
    for d in drives:
        app = apps.get(d["id"])
        if d.get("status") != "approved" and not app:
            continue
        policy = ({k: d.get(k) for k in ("min_cgpa", "max_backlogs", "allowed_branches_json", "min_verified_skills", "min_mock_score")}
                  | {"version": d.get("policy_version")}) if d.get("eligibility_policy_id") else None
        elig = evaluate_student_eligibility(student, d, policy, skills, attempts)
        out_drives.append({
            "driveId": d["id"], "company": d.get("company_name"), "role": d.get("role_title"),
            "driveDate": str(d.get("drive_date") or "")[:10], "status": compute_drive_status(d),
            "policyName": d.get("policy_name"), "policyVersion": d.get("policy_version"),
            "eligible": elig["eligible"], "rules": elig["ruleResults"],
            "registered": bool(app), "stage": (app or {}).get("stage"),
        })

    mock_rows = []
    for a in attempts:
        o = machine_overall(a)
        mock_rows.append({
            "id": a["id"], "month": _attempt_month(a), "date": str(a.get("created_at") or "")[:10],
            "targetRole": a.get("target_role"), "status": a.get("status"),
            "score": o["score"], "total": o["total"], "pct": o["pct"], "qualified": o["qualified"],
            "rounds": [{"label": r["label"], "score": r["score"], "total": r["total"], "pct": r["pct"]} for r in machine_rounds(a)],
        })
    return {
        "effective": get_effective_mock_result(student_id, attempts),
        "attempts": mock_rows,
        "drives": out_drives,
    }


@router.get("/tnp/students/{student_id}/flight-recorder")
def get_student_flight_recorder(
    student_id: int,
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    student = get_tenant_row(current_user, "student_profiles", student_id)
    user_row = query_one("SELECT name, email FROM users WHERE id = $1", [student["user_id"]])
    cid = student["college_id"]

    timeline: List[dict] = []
    for ev in query_all("SELECT id, title, type, status, verified_by, created_at, decided_at FROM evidence_items WHERE student_id = $1", [student_id]):
        timeline.append({
            "timestamp": ev.get("decided_at") or ev.get("created_at") or "",
            "category": "Evidence",
            "title": f"{ev.get('type', 'evidence').upper()}: {ev.get('title')}",
            "status": ev.get("status"),
            "actor": ev.get("verified_by") or "Student",
        })
    for app in query_all(
        "SELECT da.id, da.stage, da.updated_at, d.company_name, d.role_title FROM drive_applications da JOIN drives d ON d.id = da.drive_id WHERE da.student_id = $1",
        [student_id],
    ):
        timeline.append({
            "timestamp": str(app.get("updated_at") or ""),
            "category": "Drive Stage",
            "title": f"{app.get('company_name')} — {app.get('role_title')}",
            "status": app.get("stage"),
            "actor": "Placement Pipeline",
        })
    for ap in query_all("SELECT id, reason, status, decided_by, created_at FROM appeals WHERE student_id = $1", [student_id]):
        timeline.append({
            "timestamp": str(ap.get("created_at") or ""),
            "category": "Appeal",
            "title": ap.get("reason") or "Eligibility Appeal",
            "status": ap.get("status"),
            "actor": ap.get("decided_by") or "Student",
        })
    for log in query_all("SELECT id, action, actor_name, actor_role, created_at, details_json FROM audit_logs WHERE college_id = $1 AND student_id = $2 ORDER BY id DESC LIMIT 40", [cid, student_id]):
        timeline.append({
            "timestamp": str(log.get("created_at") or ""),
            "category": "Audit",
            "title": log.get("action"),
            "status": log.get("actor_role"),
            "actor": log.get("actor_name"),
        })

    timeline.sort(key=lambda item: item.get("timestamp") or "", reverse=True)
    return {
        "student": {"id": student_id, "name": (user_row or {}).get("name"), "branch": student.get("branch"), "roll_no": student.get("roll_no")},
        "events": timeline,
    }


@router.get("/tnp/question-bank")
def list_question_bank(
    category: Optional[str] = Query(None),
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    _ensure_tnp_redesign_tables()
    cid = resolve_college_id(current_user)
    if category and category != "All":
        rows = query_all("SELECT * FROM tnp_question_bank WHERE college_id = $1 AND category = $2 ORDER BY id DESC", [cid, category])
    else:
        rows = query_all("SELECT * FROM tnp_question_bank WHERE college_id = $1 ORDER BY id DESC", [cid])
    return {
        "questions": [
            {**r, "options": safe_json_parse(r.get("options_json"), [])}
            for r in rows
        ]
    }


@router.post("/tnp/question-bank", status_code=201)
def create_question_bank_item(
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    _ensure_tnp_redesign_tables()
    cid = resolve_college_id(current_user, body.get("collegeId"))
    q_text = str(body.get("questionText") or "").strip()
    if not q_text:
        raise HTTPException(status_code=400, detail="questionText is required.")
    category = str(body.get("category") or "Aptitude").strip()
    difficulty = str(body.get("difficulty") or "Medium").strip()
    topic = str(body.get("topic") or "General").strip()
    options = body.get("options") if isinstance(body.get("options"), list) else []
    answer_index = int(body.get("answerIndex") or 0)
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    created = query_one(
        """INSERT INTO tnp_question_bank
           (college_id, category, difficulty, topic, question_text, options_json, answer_index, sample_input, sample_output, created_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *""",
        [
            cid,
            category,
            difficulty,
            topic,
            q_text,
            json.dumps(options),
            answer_index,
            str(body.get("sampleInput") or ""),
            str(body.get("sampleOutput") or ""),
            current_user["name"],
            now,
        ],
    )
    _audit("QUESTION_BANK_ADDED", current_user, cid, "question_bank", created["id"], {"category": category, "topic": topic})
    return {"question": {**created, "options": options}}


@router.get("/tnp/settings")
def get_tnp_settings(
    collegeId: Optional[int] = Query(None),
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    _ensure_tnp_redesign_tables()
    cid = resolve_college_id(current_user, collegeId)
    row = query_one("SELECT * FROM tnp_college_configs WHERE college_id = $1", [cid])
    saved = safe_json_parse((row or {}).get("config_json"), {}) or {}
    merged = {
        section: {**DEFAULT_TNP_SETTINGS[section], **(saved.get(section) or {})}
        for section in DEFAULT_TNP_SETTINGS
    }
    return {
        "settings": merged,
        "updatedBy": (row or {}).get("updated_by"),
        "updatedAt": (row or {}).get("updated_at"),
    }


@router.put("/tnp/settings")
def update_tnp_settings(
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles(*OFFICER_ROLES)),
):
    _ensure_tnp_redesign_tables()
    cid = resolve_college_id(current_user, body.get("collegeId"))
    existing = query_one("SELECT config_json FROM tnp_college_configs WHERE college_id = $1", [cid])
    prev = safe_json_parse((existing or {}).get("config_json"), {}) or {}
    merged = {
        section: {**DEFAULT_TNP_SETTINGS[section], **(prev.get(section) or {}), **(body.get(section) or {})}
        for section in DEFAULT_TNP_SETTINGS
    }
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    if existing:
        query(
            "UPDATE tnp_college_configs SET config_json = $1, updated_by = $2, updated_at = $3 WHERE college_id = $4",
            [json.dumps(merged), current_user["name"], now, cid],
        )
    else:
        query(
            "INSERT INTO tnp_college_configs (college_id, config_json, updated_by, updated_at) VALUES ($1, $2, $3, $4)",
            [cid, json.dumps(merged), current_user["name"], now],
        )
    _audit("TNP_SETTINGS_UPDATED", current_user, cid, "college_config", cid, {"sections": list(body.keys())})
    return {"settings": merged, "updatedBy": current_user["name"], "updatedAt": now}
