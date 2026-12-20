from functools import partial
import io
import json
import re
import os
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import bcrypt
from anyio import from_thread
from fastapi import APIRouter, Body, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field, ValidationError
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

from ..auth import COLLEGE_SCOPED_ROLES, get_tenant_row, invalidate_user, require_roles, resolve_college_id
from ..services.mock_registration import parse_window
from ..services.placement_outcomes import STAGES, average_time_to_shortlist, record_placement, recruiter_engagement_rate
from ..db import get_db_mode, query, query_all, query_one, safe_json_parse, transactional
from ..services.ai import extract_text_from_resume_bytes, score_resume_with_ats
from ..services.access import recruiter_visible
from ..services.audit import log_audit
from ..services.university_overview import college_overview
from ..services.university_policies import college_university_policies, published_policies
from .files_routes import UPLOAD_DIR, file_available, stored_name

router = APIRouter()


def _tot(row, key, default):
    v = row.get(key)
    return default if v is None else v



def _hash_pw(pw: str) -> str:
    return bcrypt.hashpw(pw.encode("utf-8"), bcrypt.gensalt(rounds=8)).decode("utf-8")


def _compute_fairness_metrics(college_id: int, university_policies: Optional[dict] = None) -> dict:
    from .fairness_routes import report_for
    return report_for(college_id)


def _compute_college_kpis(college_id: int) -> dict:
    college = query_one("SELECT * FROM colleges WHERE id = $1", [college_id])
    students = query_all(
        "SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted'",
        [college_id],
    )
    skills = query_all("SELECT * FROM skills WHERE college_id = $1", [college_id])
    drives = query_all("SELECT * FROM drives WHERE college_id = $1", [college_id])
    apps = query_all("SELECT * FROM drive_applications WHERE college_id = $1", [college_id])
    evidence = query_all("SELECT * FROM evidence_items WHERE college_id = $1", [college_id])
    mock_attempts = query_all("SELECT * FROM mock_attempts WHERE college_id = $1", [college_id])

    from ..services import kpis as K
    from ..services.consistency import compute_drive_status
    placed = sum(1 for s in students if s.get("placement_status") == "placed")
    interviewing = sum(1 for s in students if s.get("placement_status") == "interviewing")
    unplaced = len(students) - placed
    tasks = query_one(
        "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS done FROM learning_tasks WHERE college_id = $1",
        [college_id]) or {}
    task_counts = {"total": int(tasks.get("total") or 0), "done": int(tasks.get("done") or 0)}
    events = query_all("SELECT * FROM application_stage_events WHERE college_id = $1", [college_id])
    named = K.named(students, skills, apps, task_counts, events)
    by_key = {n["key"]: n["value"] for n in named}
    packages = [p for p in (K.offer_package(s, apps) for s in students if s.get("placement_status") == "placed") if p]
    avg_pkg = round(sum(packages) / len(packages), 1) if packages else None

    return {
        "college": college,
        "kpis": {
            "totalStudents": len(students),
            "placedCount": placed,
            "unplacedCount": unplaced,
            "interviewingCount": interviewing,
            "placementRate": by_key["placementRate"] if students else 0,
            "verifiedSkillCoverage": by_key["verifiedSkillCoverage"] if skills else 0,
            # None = not enough data; the dashboard shows "—" and the reason from `named`.
            "skillGapClosureRate": by_key["skillGapClosureRate"],
            "shortlistToOfferRatio": by_key["shortlistToOfferRatio"],
            "timeToShortlistDays": by_key["timeToShortlistDays"],
            "recruiterEngagementScore": by_key["recruiterEngagementScore"],
            "avgPackageLpa": avg_pkg,
            # Approved drives that have not finished; pending, declined and completed ones are not "active".
            "activeDrivesCount": sum(1 for d in drives if d.get("status") == "approved" and compute_drive_status(d) != "completed"),
            "verifiedDocsCount": sum(1 for e in evidence if e.get("status") == "Verified"),
            "pendingDocsCount": sum(1 for e in evidence if e.get("status") == "Pending"),
            "mockAttemptsCount": len(mock_attempts),
        },
        "namedKpis": named,
        "branchBreakdown": K.by_branch(students, apps),
    }


@router.get("/tnp/workspace")
def tnp_workspace(
    collegeId: Optional[int] = Query(None),
    current_user: dict = Depends(require_roles("tnp_officer", "college_admin", "main_admin")),
):
    college_id = resolve_college_id(current_user, collegeId)
    students = query_all(
        "SELECT sp.*, u.name, u.email, u.status AS user_status FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted' ORDER BY sp.id ASC",
        [college_id],
    )
    evidence = query_all(
        "SELECT e.*, u.name AS student_name, sp.branch FROM evidence_items e JOIN student_profiles sp ON sp.id = e.student_id JOIN users u ON u.id = sp.user_id WHERE e.college_id = $1 ORDER BY e.id DESC",
        [college_id],
    )
    ai_approvals = query_all(
        "SELECT a.*, u.name AS student_name FROM ai_approvals a JOIN student_profiles sp ON sp.id = a.student_id JOIN users u ON u.id = sp.user_id WHERE a.college_id = $1 ORDER BY a.id DESC",
        [college_id],
    )
    from ..services import policies as _pol
    policies = _pol.list_for(college_id)
    drives = query_all("SELECT * FROM drives WHERE college_id = $1 ORDER BY drive_date ASC", [college_id])
    appeals = query_all(
        "SELECT ap.*, u.name AS student_name, sp.branch, d.company_name FROM appeals ap JOIN student_profiles sp ON sp.id = ap.student_id JOIN users u ON u.id = sp.user_id LEFT JOIN drives d ON d.id = ap.drive_id WHERE ap.college_id = $1 ORDER BY ap.id DESC",
        [college_id],
    )
    mock_drives = query_all("SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC", [college_id])
    bulk_mails = query_all("SELECT * FROM bulk_mails WHERE college_id = $1 ORDER BY id DESC", [college_id])
    recruiters = query_all("SELECT id, name, email, status, created_at FROM users WHERE college_id = $1 AND role = 'recruiter'", [college_id])
    applications = query_all(
        "SELECT da.*, u.name AS student_name, sp.branch, sp.cgpa, d.company_name, d.role_title, d.drive_date, d.package_lpa AS drive_package_lpa FROM drive_applications da JOIN student_profiles sp ON sp.id = da.student_id JOIN users u ON u.id = sp.user_id JOIN drives d ON d.id = da.drive_id WHERE da.college_id = $1 ORDER BY da.id DESC",
        [college_id],
    )
    from ..services.stage import allowed_next
    for _a in applications:
        _n = allowed_next(_a.get("stage"))
        _a["allowedNextStages"] = _n["forward"]
        _a["correctionStages"] = _n["correction"]
    audit_logs = query_all("SELECT * FROM audit_logs WHERE college_id = $1 ORDER BY id DESC LIMIT 60", [college_id])
    fairness = _compute_fairness_metrics(college_id)
    kpi_data = _compute_college_kpis(college_id)
    skills = query_all("SELECT * FROM skills WHERE college_id = $1", [college_id])

    from ..services.consistency import (
        compute_canonical_readiness,
        compute_drive_status,
        effective_github_status,
        get_effective_mock_result,
    )

    mock_attempts_all = query_all("SELECT * FROM mock_attempts WHERE college_id = $1 ORDER BY id DESC", [college_id])
    student_list = []
    for s in students:
        s_skills = [sk for sk in skills if sk["student_id"] == s["id"]]
        s_ev = [ev for ev in evidence if ev["student_id"] == s["id"]]
        s_attempts = [ma for ma in mock_attempts_all if ma["student_id"] == s["id"]]
        canon_readiness = compute_canonical_readiness(s, s_skills, s_ev, s_attempts, persist=True)
        gh_status = effective_github_status(s, s_ev)
        mock_elig = get_effective_mock_result(s["id"], s_attempts)
        student_list.append(
            {
                **s,
                "readiness_score": canon_readiness,
                "github_connected": gh_status["connected"],
                "division": s.get("division") or "A",
                "consent_recruiter": 1 if (safe_json_parse(s.get("consent_json"), {}) or {}).get("recruiterVisible") is True else 0,
                "verifiedSkillsCount": sum(1 for sk in s_skills if sk.get("state") == "Verified"),
                "evidenceLinkedSkillsCount": sum(1 for sk in s_skills if sk.get("state") == "Evidence-linked"),
                "verifiedEvidenceCount": sum(1 for ev in s_ev if ev.get("status") == "Verified"),
                "totalSkillsCount": len(s_skills),
                "mockEligibility": mock_elig,
                "skillsList": [{"name": sk["name"], "state": sk["state"], "confidence": sk.get("confidence")} for sk in s_skills],
            }
        )

    from ..services.resume_identity import public_check
    _name_checks = {}
    for _s in student_list:
        _chk = public_check(safe_json_parse(_s.get("resume_name_check_json"), None))
        if _chk:
            _name_checks[_s["id"]] = _chk

    # Measured from ingested job descriptions and the college's own drives; no built-in demand figures.
    from ..services.jd_profile import build_profile
    _profile = build_profile(college_id)
    cohort_heatmap = [{"skill": r["skill"], "cohortVerifiedPct": r["cohortVerifiedPct"], "industryDemandPct": r["demandPct"], "gapPct": r["gapPts"], "trend": r["trend"]}
                      for r in _profile["skills"][:12]]

    support_signals = []
    for s in student_list:
        if (s.get("readiness_score") or 0) < 70 or (s.get("backlogs") or 0) > 0:
            factors = []
            if (s.get("backlogs") or 0) > 0:
                factors.append(f"{s['backlogs']} active backlog(s)")
            if s["verifiedSkillsCount"] < 2:
                factors.append("Low verified skill count")
            if (s.get("readiness_score") or 0) < 70:
                factors.append("Mock readiness below 70% threshold")
            support_signals.append({"studentId": s["id"], "name": s["name"], "branch": s["branch"], "readiness": s["readiness_score"], "factors": factors})

    mock_interview_tests_raw = query_all("SELECT * FROM mock_interview_tests WHERE college_id = $1 ORDER BY id DESC", [college_id])
    mock_interview_subs = query_all(
        """SELECT mis.*, u.name AS student_name, sp.branch, sp.roll_no
           FROM mock_interview_submissions mis
           JOIN student_profiles sp ON sp.id = mis.student_id
           JOIN users u ON u.id = sp.user_id
           WHERE mis.college_id = $1 ORDER BY mis.id DESC""",
        [college_id],
    )
    student_lookup = {s["id"]: {"id": s["id"], "name": s["name"], "branch": s["branch"]} for s in students}
    mock_interview_tests = []
    for mt in mock_interview_tests_raw:
        assigned_ids = safe_json_parse(mt.get("assigned_student_ids_json"), []) or []
        subs = [
            {
                "id": sub["id"],
                "student_id": sub["student_id"],
                "student_name": sub["student_name"],
                "branch": sub["branch"],
                "roll_no": sub["roll_no"],
                "total_score": sub.get("total_score") or 0,
                "max_score": sub.get("max_score") or 100,
                "status": sub.get("status"),
                "evaluation": safe_json_parse(sub.get("evaluation_json"), {}),
                "liveProgress": (safe_json_parse(sub.get("evaluation_json"), {}) or {}).get("liveProgress"),
                "resume_file_url": sub.get("resume_file_url"),
                "created_at": str(sub.get("created_at") or ""),
                "evaluated_at": str(sub.get("evaluated_at") or ""),
            }
            for sub in mock_interview_subs
            if sub["test_id"] == mt["id"]
        ]
        evaluated_subs = [s for s in subs if s["status"] == "evaluated"]
        scores = [int(s["total_score"] or 0) for s in evaluated_subs]
        copy_count = sum(
            1
            for s in evaluated_subs
            if (s["evaluation"] or {}).get("proctoringFlagged") or (s["evaluation"] or {}).get("proctoringStatus") == "COPY"
        )
        retest_count = sum(
            1
            for s in subs
            if (s["evaluation"] or {}).get("hadCopyCase")
            and ((s["evaluation"] or {}).get("isRetest") or int((s["evaluation"] or {}).get("retakeCount") or 0) > 0)
        )
        top10 = sorted(
            evaluated_subs,
            key=lambda s: (
                0 if ((s["evaluation"] or {}).get("proctoringFlagged") or (s["evaluation"] or {}).get("proctoringStatus") == "COPY") else 1,
                int(s["total_score"] or 0),
            ),
            reverse=True,
        )[:10]
        assigned_count = len(students) if mt.get("assignment_scope") == "all" else len(assigned_ids)
        overall_report = {
            "assignedCount": assigned_count,
            "appearedCount": len(subs),
            "evaluatedCount": len(evaluated_subs),
            "avgScore": round(sum(scores) / len(scores)) if scores else 0,
            "highestScore": max(scores) if scores else 0,
            "lowestScore": min(scores) if scores else 0,
            "passRate": round((sum(1 for sc in scores if sc >= 60) / len(scores)) * 100) if scores else 0,
            "copyCount": copy_count,
            "retestCount": retest_count,
        }
        mock_interview_tests.append(
            {
                **mt,
                "assignedStudentIds": assigned_ids,
                "assignedStudents": [student_lookup[sid] for sid in assigned_ids if sid in student_lookup],
                "assignedCount": assigned_count,
                "submissions": subs,
                "overallReport": overall_report,
                "top10Students": [
                    {
                        "rank": idx + 1,
                        "id": s["id"],
                        "student_id": s["student_id"],
                        "student_name": s["student_name"],
                        "branch": s["branch"],
                        "roll_no": s["roll_no"],
                        "total_score": s["total_score"],
                        "max_score": s["max_score"],
                        "readinessVerdict": (s["evaluation"] or {}).get("readinessVerdict") or "Evaluated",
                        "proctoringStatus": (s["evaluation"] or {}).get("proctoringStatus") or "CLEAN",
                        "hadCopyCase": bool((s["evaluation"] or {}).get("hadCopyCase")),
                        "isRetest": bool((s["evaluation"] or {}).get("isRetest")),
                        "retakeCount": int((s["evaluation"] or {}).get("retakeCount") or 0),
                    }
                    for idx, s in enumerate(top10)
                ],
            }
        )

    # Placement funnel & evidence/consent summaries for redesigned T&P Dashboard
    app_stages = [str(a.get("stage") or "").lower() for a in applications]
    applied_students = {a.get("student_id") for a in applications}
    # Eligible = passes the real rules (policy, must-have skills, mock score) of at least one open approved drive, or has already applied.
    # No built-in CGPA/backlog cut-off: with no open drive nobody is "eligible" beyond those who applied.
    from ..services.consistency import evaluate_student_eligibility as _eval_elig
    _open_drives = [
        d for d in query_all(
            """SELECT d.*, p.min_cgpa, p.max_backlogs, p.allowed_branches_json, p.min_verified_skills, p.min_mock_score, p.min_readiness,
                      p.version AS policy_version
               FROM drives d LEFT JOIN eligibility_policies p ON p.id = d.eligibility_policy_id
               WHERE d.college_id = $1 AND d.status = 'approved'""",
            [college_id],
        )
        if compute_drive_status(d) != "completed"
    ]
    _skills_by_student: Dict[int, List[dict]] = {}
    for _sk in skills:
        _skills_by_student.setdefault(_sk["student_id"], []).append(_sk)
    _attempts_by_student: Dict[int, List[dict]] = {}
    for _ma in mock_attempts_all:
        _attempts_by_student.setdefault(_ma["student_id"], []).append(_ma)
    eligible_ids = set(applied_students)
    for s in student_list:
        if s["id"] in eligible_ids:
            continue
        for d in _open_drives:
            _policy = ({k: d.get(k) for k in ("min_cgpa", "max_backlogs", "allowed_branches_json", "min_verified_skills", "min_mock_score", "min_readiness")}
                       | {"version": d.get("policy_version")}) if d.get("eligibility_policy_id") else None
            if _eval_elig(s, d, _policy, _skills_by_student.get(s["id"], []), _attempts_by_student.get(s["id"], []))["eligible"]:
                eligible_ids.add(s["id"])
                break
    eligible_count = len(eligible_ids)
    shortlisted_count = sum(1 for st in app_stages if st in ("shortlisted", "interviewed", "offered", "joined"))
    interviewed_count = sum(1 for st in app_stages if st in ("interviewed", "offered", "joined"))
    offered_count = sum(1 for st in app_stages if st in ("offered", "joined"))
    joined_count = sum(1 for st in app_stages if st == "joined")
    placement_funnel = {
        "eligible": eligible_count,
        "eligibleStudentIds": sorted(eligible_ids),
        "applied": len(applied_students),
        "shortlisted": shortlisted_count,
        "interviewed": interviewed_count,
        "offered": offered_count,
        "joined": joined_count,
    }
    evidence_summary = {
        "total": len(evidence),
        "pending": sum(1 for e in evidence if e.get("status") == "Pending"),
        "needsInfo": sum(1 for e in evidence if e.get("status") == "Needs Info"),
        "verified": sum(1 for e in evidence if e.get("status") == "Verified"),
        "rejected": sum(1 for e in evidence if e.get("status") == "Rejected"),
    }
    consent_recruiter_count = 0
    consent_ai_count = 0
    consent_withdrawn_count = 0
    for s in students:
        consent = safe_json_parse(s.get("consent_json"), {}) or {}      # the student's real choices; only an explicit true is consent
        rec_ok = consent.get("recruiterVisible") is True
        ai_ok = consent.get("aiProfiling") is True
        if rec_ok:
            consent_recruiter_count += 1
        else:
            consent_withdrawn_count += 1
        if ai_ok:
            consent_ai_count += 1
    consent_summary = {
        "total": len(students),
        "recruiterVisible": consent_recruiter_count,
        "aiEnabled": consent_ai_count,
        "withdrawnCount": consent_withdrawn_count,
    }

    return {
        "college": kpi_data.get("college"),
        "kpis": kpi_data["kpis"],
        "namedKpis": kpi_data["namedKpis"],
        "branchBreakdown": kpi_data["branchBreakdown"],
        "placementFunnel": placement_funnel,
        "evidenceSummary": evidence_summary,
        "consentSummary": consent_summary,
        "students": student_list,
        "evidence": [
            {
                **e,
                "fileAvailable": file_available(e.get("file_url")),
                "linkedSkills": safe_json_parse(e.get("linked_skills_json"), []),
                "githubAnalysis": safe_json_parse(e.get("github_analysis_json"), None),
                "resumeNameCheck": _name_checks.get(e["student_id"]) if e.get("type") == "resume" else None,
            }
            for e in evidence
        ],
        "resumeNameFlags": [
            {"studentId": s["id"], "name": s["name"], "branch": s.get("branch"), "rollNo": s.get("roll_no"), **_name_checks[s["id"]]}
            for s in student_list if s["id"] in _name_checks and _name_checks[s["id"]].get("needsReview")
        ],
        "aiApprovals": ai_approvals,
        "policies": [{**p, "allowedBranches": safe_json_parse(p.get("allowed_branches_json"), [])} for p in policies],
        "drives": [
            {
                **d,
                "computedStatus": compute_drive_status(d),
                "driveCategory": d.get("drive_category") or "Company Recruitment Drive",
                "academicYear": d.get("academic_year") or "2026-27",
                "monthLabel": d.get("month_label") or str(d.get("drive_date") or "2026-12")[:7],
                "organizer": d.get("organizer") or "T&P Cell",
                "registrationDeadline": d.get("registration_deadline") or d.get("drive_date"),
                "roundsConfig": safe_json_parse(d.get("rounds_config_json"), ["Aptitude", "Technical", "HR"]),
                "mustHaveSkills": safe_json_parse(d.get("must_have_skills_json"), []),
                "preferredSkills": safe_json_parse(d.get("preferred_skills_json"), []),
            }
            for d in drives
        ],
        "appeals": appeals,
        "mockDrives": [
            {
                **md,
                "computedStatus": compute_drive_status({"drive_date": md.get("scheduled_date"), "status_override": md.get("status") if md.get("status") in ("completed", "ongoing", "upcoming") else None}),
                "roundsConfig": safe_json_parse(md.get("rounds_config_json"), ["Aptitude", "Machine Test", "Interview"]),
                "codingQuestions": safe_json_parse(md.get("coding_questions_json"), []),
            }
            for md in mock_drives
        ],
        "mockInterviewTests": mock_interview_tests,
        "bulkMails": bulk_mails,
        "recruiters": recruiters,
        "applications": applications,
        "auditLogs": audit_logs,
        "fairness": fairness,
        "cohortHeatmap": cohort_heatmap,
        "supportSignals": support_signals,
    }


EVIDENCE_DECISIONS = ("Verified", "Rejected", "Needs Info")
ALL_ROLES = ("main_admin", "university_admin", "college_admin", "tnp_officer", "dept_coordinator", "mentor", "recruiter", "student")


@router.post("/tnp/evidence/{ev_id}/decide")
@transactional
def decide_evidence(
    ev_id: int,
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles("tnp_officer", "college_admin", "mentor")),
):
    decision = body.get("decision") or "Verified"
    note = str(body.get("note") or "").strip()[:1000]
    if decision not in EVIDENCE_DECISIONS:
        raise HTTPException(status_code=400, detail=f"decision must be one of: {', '.join(EVIDENCE_DECISIONS)}.")
    ev = get_tenant_row(current_user, "evidence_items", ev_id)            # other colleges' evidence -> 404
    if current_user["role"] == "mentor":                                  # mentors decide only for students actively allocated to them
        from ..services.access import require_student_access
        require_student_access(current_user, query_one("SELECT * FROM student_profiles WHERE id = $1", [ev["student_id"]]), act=True)
    if decision == "Verified" and ev.get("file_url") and not file_available(ev["file_url"]) and not ev.get("source_url"):
        raise HTTPException(status_code=409, detail="The uploaded file for this evidence is missing on the server and no Google Drive/external link is attached. Mark it 'Needs Info' and ask the student to re-upload or attach a Google Drive link.")

    decided = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    query("UPDATE evidence_items SET status = $1, verifier_note = $2, verified_by = $3, decided_at = $4, updated_at = $4 WHERE id = $5",
          [decision, note, current_user["name"], decided, ev["id"]])
    if "awaiting" in str(ev.get("ai_suggestion") or "").lower() and decision != "Pending":
        # the submission-time "awaiting verification" advisory is obsolete once a reviewer has decided
        query("UPDATE evidence_items SET ai_suggestion = $1 WHERE id = $2",
              [f"Reviewed by {current_user['name']} on {decided[:10]}: {decision}.", ev["id"]])

    st = query_one("SELECT user_id FROM student_profiles WHERE id = $1", [ev["student_id"]])
    if st:
        note_suffix = f" Note: {note}" if note else ""
        query(
            "INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,$5)",
            [st["user_id"], ev["college_id"], f"Document {decision}: {ev['title']}", f"{current_user['name']} marked \"{ev['title']}\" as {decision}.{note_suffix}", "success" if decision == "Verified" else "warning"],
        )

    from ..services import skill_lifecycle
    skill_changes = skill_lifecycle.apply_evidence_decision(ev, decision, current_user["name"])

    log_audit(
        f"EVIDENCE_{str(decision).upper()}",
        college_id=ev["college_id"],
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role=current_user["role"],
        target_type="evidence",
        target_id=str(ev["id"]),
        details={"title": ev["title"], "note": note, "studentId": ev["student_id"],
                 "status": {"from": ev.get("status"), "to": decision}, "previousVerifier": ev.get("verified_by"),
                 "previousNote": ev.get("verifier_note"), "skills": skill_changes},
        student_id=ev["student_id"],
    )
    return {"message": f"Evidence marked as {decision}."}


@router.post("/tnp/evidence/{ev_id}/ats-score")
def score_evidence_resume_ats(
    ev_id: int,
    body: Optional[Dict[str, Any]] = Body(None),
    current_user: dict = Depends(require_roles("tnp_officer", "college_admin", "mentor")),
):
    """Run ATS scoring on a student's submitted resume evidence item and store the summary."""
    ev = get_tenant_row(current_user, "evidence_items", ev_id)
    if ev.get("type") != "resume":
        raise HTTPException(status_code=400, detail="ATS scoring is only available for resume submissions.")

    resume_text = ""
    if ev.get("file_url"):
        name = stored_name(ev["file_url"])
        if name:
            fpath = (UPLOAD_DIR / name).resolve()
            if UPLOAD_DIR.resolve() in fpath.parents and fpath.is_file():
                resume_text = extract_text_from_resume_bytes(fpath.read_bytes(), name)

    if not resume_text:
        st = query_one("SELECT resume_text FROM student_profiles WHERE id = $1", [ev["student_id"]])
        resume_text = (st or {}).get("resume_text") or ""

    if not resume_text.strip():
        raise HTTPException(
            status_code=400,
            detail="No readable resume text found for this submission (e.g. external Google Drive link only). Use the ATS Resume Screener to paste or upload the file.",
        )

    target_role = ((body or {}).get("targetRole") or "").strip() or None
    try:
        result = from_thread.run(partial(score_resume_with_ats, resume_text=resume_text, target_role=target_role))
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))

    advisory = f"ATS Score: {result['atsScore']}/100 ({result['verdict']}) — {result['summary']}"
    query("UPDATE evidence_items SET ai_suggestion = $1 WHERE id = $2", [advisory[:1000], ev["id"]])

    return {"evidenceId": ev["id"], "aiSuggestion": advisory, **result}


@router.post("/tnp/ai-approvals/{approval_id}/decide")
def decide_ai_approval(approval_id: int, body: Dict[str, Any],
                             current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    decision = body.get("decision") or "approved"
    reason = (body.get("reason") or "").strip()
    if decision not in ("approved", "rejected", "overridden"):
        raise HTTPException(status_code=400, detail="decision must be approved, rejected or overridden.")
    if decision in ("rejected", "overridden") and not reason:
        raise HTTPException(status_code=400, detail=f"A recorded reason is required to {decision[:-2] if decision == 'rejected' else 'override'}.")
    item = get_tenant_row(current_user, "ai_approvals", approval_id)
    if item.get("status") != "pending":
        raise HTTPException(status_code=409, detail=f"Suggestion already {item.get('status')}.")
    query("UPDATE ai_approvals SET status = $1, officer_reason = $2, decided_by = $3 WHERE id = $4 AND college_id = $5",
          [decision, reason or "Confirmed by T&P Officer", current_user["id"], approval_id, item["college_id"]])
    _audit(f"AI_SUGGESTION_{decision.upper()}", current_user, item["college_id"], "ai_approval", approval_id,
           {"reason": reason, "type": item.get("suggestion_type")})
    return {"message": f"AI suggestion {decision}."}


@router.post("/tnp/policies", status_code=201)
def create_policy(body: Dict[str, Any], current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    from ..services import policies as pol
    return pol.create(resolve_college_id(current_user), current_user, body)


def insert_drive(college_id: int, current_user: dict, body: Dict[str, Any]) -> dict:
    """The single way a campus drive is created (manual form and approved email proposals): one drive per room per day."""
    room = body.get("room") or "Auditorium A"
    policy_id = None
    if body.get("policyId"):
        from ..services import policies as _pol
        try:
            chosen = _pol.get(int(body["policyId"]), college_id)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="policyId must be a policy id.")
        policy_id = _pol.current_of(chosen)["id"]                  # a drive always starts on the current version of the policy chosen
    package_lpa = None
    if body.get("packageLpa") not in (None, ""):
        try:
            package_lpa = float(body["packageLpa"])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Package must be a number of LPA.")
        if not (0 < package_lpa <= 500):
            raise HTTPException(status_code=400, detail="Package must be more than 0 and at most 500 LPA.")
    drive_date = body.get("driveDate")
    conflict = query_one("SELECT company_name, role_title FROM drives WHERE college_id = $1 AND drive_date = $2 AND room = $3", [college_id, drive_date, room])
    if conflict:
        raise HTTPException(status_code=409, detail=f"Date/Room clash detected with {conflict['company_name']} ({conflict['role_title']}) on {drive_date} in {room}.")

    row = query_one(
        """INSERT INTO drives (college_id, company_name, role_title, drive_date, room, package_lpa, location, status, must_have_skills_json, preferred_skills_json, eligibility_policy_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'approved',$8,$9,$10) RETURNING *""",
        [
            college_id,
            body.get("companyName"),
            body.get("roleTitle"),
            drive_date,
            room,
            package_lpa,
            body.get("location") or None,
            json.dumps(body.get("mustHaveSkills") or []),
            json.dumps(body.get("preferredSkills") or []),
            policy_id,
        ],
    )
    _audit("DRIVE_CREATED", current_user, college_id, "drive", row["id"],
           {"company": row.get("company_name"), "role": row.get("role_title"), "date": drive_date, "room": room,
            **({"source": body["source"]} if body.get("source") else {})})
    return row


@router.post("/tnp/drives", status_code=201)
def create_drive(body: Dict[str, Any], current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    return insert_drive(resolve_college_id(current_user), current_user, body)


@router.post("/tnp/drives/{drive_id}/approve")
def approve_drive(drive_id: int, current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    from ..services import attestations as att
    drive = get_tenant_row(current_user, "drives", drive_id)
    if drive.get("status") != "pending_tnp":
        raise HTTPException(status_code=409, detail=f"Drive is '{drive.get('status')}'; only pending_tnp drives can be approved.")
    query("UPDATE drives SET status = 'approved' WHERE id = $1 AND college_id = $2", [drive_id, drive["college_id"]])
    _audit("DRIVE_APPROVED", current_user, drive["college_id"], "drive", drive_id,
           {"company": drive.get("company_name"), "role": drive.get("role_title")})
    att.notify_user(drive.get("recruiter_id"), drive["college_id"], f"Requirement approved: {drive.get('company_name')}",
                    f"Your requirement for {drive.get('role_title')} was approved and is now visible to eligible students.", "success")
    return {"message": "Drive requirement approved and visible to eligible students."}


@router.post("/tnp/drives/{drive_id}/reject")
def reject_drive(drive_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    from ..services import attestations as att
    """Decline a recruiter's requirement. The recruiter is told why; nothing is hidden or deleted."""
    drive = get_tenant_row(current_user, "drives", drive_id)
    if drive.get("status") != "pending_tnp":
        raise HTTPException(status_code=409, detail=f"Drive is '{drive.get('status')}'; only pending_tnp drives can be declined.")
    reason = str(body.get("reason") or "").strip()
    if len(reason) < 10 or len(reason) > 500:
        raise HTTPException(status_code=400, detail="Give the recruiter a reason of 10-500 characters.")
    query("UPDATE drives SET status = 'rejected' WHERE id = $1 AND college_id = $2", [drive_id, drive["college_id"]])
    _audit("DRIVE_REJECTED", current_user, drive["college_id"], "drive", drive_id, {"company": drive.get("company_name"), "role": drive.get("role_title"), "reason": reason})
    att.notify_user(drive.get("recruiter_id"), drive["college_id"], f"Requirement declined: {drive.get('company_name')}", f"Reason: {reason}", "warning")
    return {"message": "Requirement declined and the recruiter notified."}


@router.post("/tnp/appeals/{appeal_id}/decide")
def decide_appeal(appeal_id: int, body: Dict[str, Any],
                        current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    status = body.get("status") or "accepted"
    reason = (body.get("officerReason") or "").strip()
    if status not in ("accepted", "rejected"):
        raise HTTPException(status_code=400, detail="status must be accepted or rejected.")
    if not reason:
        raise HTTPException(status_code=400, detail="An officer reason is required to decide an appeal.")
    appeal = get_tenant_row(current_user, "appeals", appeal_id)
    if appeal.get("status") != "open":
        raise HTTPException(status_code=409, detail=f"Appeal is already {appeal.get('status')}.")
    decided = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    from ..services import appeal_flow
    query("UPDATE appeals SET status = $1, officer_reason = $2, reviewed_by = $3, decided_at = $4, updated_at = CURRENT_TIMESTAMP "
          "WHERE id = $5 AND college_id = $6 AND status = 'open'", [status, reason, current_user["id"], decided, appeal_id, appeal["college_id"]])
    if (query_one("SELECT status FROM appeals WHERE id = $1", [appeal_id]) or {}).get("status") != status:
        raise HTTPException(status_code=409, detail="This appeal was decided by someone else a moment ago.")
    if status == "accepted" and appeal.get("evidence_id"):
        # an upheld evidence appeal re-opens the evidence for a fresh review; it does not verify anything by itself
        query("""UPDATE evidence_items SET status = 'Pending', ai_suggestion = $1, updated_at = $2
                 WHERE id = $3 AND student_id = $4 AND status IN ('Rejected', 'Needs Info')""",
              [f"Appeal accepted by {current_user['name']}: {reason[:300]}. Awaiting a fresh review.", decided, appeal["evidence_id"], appeal["student_id"]])
    registration = None
    if status == "accepted" and appeal.get("drive_id") and (appeal.get("appeal_type") or "eligibility") == "eligibility":
        registration = appeal_flow.register_after_accept(appeal, current_user, reason)
        appeal_flow.close_pending_review(appeal["student_id"], appeal["drive_id"], current_user, f"Settled by accepted appeal #{appeal_id}: {reason}"[:500])
    from ..services.student_portal import notify_student_id
    tail = f" {registration['note']}" if registration else ""
    notify_student_id(appeal.get("student_id"), f"Appeal {status}: {appeal.get('decision_ref') or 'your appeal'}", f"Decision: {reason}.{tail}",
                      "success" if status == "accepted" else "warning")
    drive = query_one("SELECT id, company_name, role_title, eligibility_policy_id, jd_version FROM drives WHERE id = $1", [appeal["drive_id"]]) if appeal.get("drive_id") else None
    ctx = appeal_flow.decision_context(appeal["student_id"], appeal.get("drive_id"))
    _audit(f"APPEAL_{status.upper()}", current_user, appeal["college_id"], "appeal", appeal_id, {
        "appealId": appeal_id, "studentId": appeal.get("student_id"), "decisionRef": appeal.get("decision_ref"),
        "evidenceId": appeal.get("evidence_id"), "driveId": appeal.get("drive_id"),
        "driveLabel": f"{drive['company_name']} - {drive['role_title']}" if drive else None,
        "previousStatus": appeal.get("status"), "newStatus": status, "officerReason": reason,
        "decision": ctx,
        "ruleSnapshot": {"policyId": ctx["policyId"], "policyName": ctx["policyName"], "policyVersion": ctx["policyVersion"], "jdVersion": ctx["jdVersion"]} if ctx and ctx.get("policyId") else None,
        "registration": registration,
    })
    return {"message": f"Appeal {status}.", "registration": registration}


@router.get("/tnp/notifications/recipients")
def list_notification_recipients(current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    college = query_one("SELECT id, university_id FROM colleges WHERE id = $1", [college_id]) or {}
    college_users = query_all(
        "SELECT id, name, email, role, department FROM users WHERE college_id = $1 AND status <> 'deleted' ORDER BY role ASC, name ASC",
        [college_id],
    )
    univ_admins = []
    if college.get("university_id"):
        univ_admins = query_all(
            "SELECT id, name, email, role, department FROM users WHERE university_id = $1 AND role = 'university_admin' AND status <> 'deleted' ORDER BY name ASC",
            [college["university_id"]],
        )
    departments = query_all("SELECT id, name, code FROM departments WHERE college_id = $1 ORDER BY name ASC", [college_id])
    students_meta = query_all(
        "SELECT sp.id, sp.user_id, sp.branch, sp.batch_year, sp.placement_status FROM student_profiles sp WHERE sp.college_id = $1",
        [college_id],
    )
    reg_drive_ids = {r["student_id"] for r in query_all("SELECT DISTINCT student_id FROM drive_applications WHERE college_id = $1", [college_id])}
    reg_mock_ids = {r["student_id"] for r in query_all("SELECT DISTINCT student_id FROM mock_registrations WHERE college_id = $1", [college_id])}
    registered_student_ids = reg_drive_ids | reg_mock_ids

    drives = query_all("SELECT id, company_name, role_title, drive_date FROM drives WHERE college_id = $1 ORDER BY id DESC", [college_id])
    mock_drives = query_all("SELECT id, title, company_name, target_role, scheduled_date FROM mock_drives WHERE college_id = $1 ORDER BY id DESC", [college_id])
    mock_interviews = query_all("SELECT id, title, scheduled_at FROM mock_interview_tests WHERE college_id = $1 ORDER BY id DESC", [college_id])
    events = [
        *[
            {"key": f"drive:{d['id']}", "label": f"Drive: {d['company_name']} — {d['role_title']} ({d.get('drive_date') or 'TBD'})"}
            for d in drives
        ],
        *[
            {
                "key": f"mock_drive:{m['id']}",
                "label": f"Mock Drive: {m['title']}"
                + (f" — {m.get('company_name') or m.get('target_role')}" if (m.get("company_name") or m.get("target_role")) else "")
                + f" ({m.get('scheduled_date') or 'TBD'})",
            }
            for m in mock_drives
        ],
        *[
            {"key": f"mock_interview:{mi['id']}", "label": f"AI Mock Interview: {mi['title']} ({mi.get('scheduled_at') or 'TBD'})"}
            for mi in mock_interviews
        ],
    ]

    return {
        "users": college_users + univ_admins,
        "departments": departments,
        "events": events,
        "studentsMeta": [
            {**s, "isRegistered": s["id"] in registered_student_ids or s.get("placement_status") in ("interviewing", "placed")}
            for s in students_meta
        ],
    }


@router.post("/tnp/bulk-mail", status_code=201)
def create_bulk_mail(body: Dict[str, Any], current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    college = query_one("SELECT id, university_id FROM colleges WHERE id = $1", [college_id]) or {}
    audience = str(body.get("audience") or "all_students").strip().lower()
    year_filter = str(body.get("yearFilter") or "ALL").strip().upper()
    dept_filter = str(body.get("departmentFilter") or "ALL").strip().upper()
    event_filter = str(body.get("eventFilter") or "ALL").strip()
    target_user_id = body.get("targetUserId")
    subject = str(body.get("subject") or "").strip() or "CampusProof IQ Notification"
    message = str(body.get("body") or "").strip()
    if not message:
        raise HTTPException(status_code=400, detail="Notification message body is required.")

    year_to_batch = {"BE": "2026", "TE": "2027", "SE": "2028", "FE": "2029"}
    recipient_user_ids: list = []
    segment_parts: list = []

    if target_user_id:
        uid = int(target_user_id)
        u = query_one(
            "SELECT id, name, role, college_id, university_id FROM users WHERE id = $1 AND status <> 'deleted'",
            [uid],
        )
        if not u or (
            u.get("college_id") != college_id
            and not (u.get("role") == "university_admin" and u.get("university_id") == college.get("university_id"))
        ):
            raise HTTPException(status_code=404, detail="Selected recipient not found in your college/university scope.")
        recipient_user_ids = [uid]
        segment_parts = [f"Specific Person: {u['name']} ({u['role']})"]
    elif audience in ("all_students", "registered_students"):
        students = query_all(
            "SELECT sp.id, sp.user_id, sp.branch, sp.batch_year, sp.placement_status FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted'",
            [college_id],
        )
        if audience == "registered_students":
            if event_filter and event_filter.upper() != "ALL" and ":" in event_filter:
                ev_kind, ev_id_str = event_filter.split(":", 1)
                ev_id = int(ev_id_str)
                if ev_kind == "drive":
                    reg_ids = {r["student_id"] for r in query_all("SELECT DISTINCT student_id FROM drive_applications WHERE drive_id = $1 AND college_id = $2", [ev_id, college_id])}
                    d_row = query_one("SELECT company_name, role_title FROM drives WHERE id = $1", [ev_id])
                    ev_label = f"{d_row['company_name']} ({d_row['role_title']})" if d_row else f"Drive #{ev_id}"
                elif ev_kind == "mock_drive":
                    reg_ids = {r["student_id"] for r in query_all("SELECT DISTINCT student_id FROM mock_registrations WHERE mock_drive_id = $1 AND college_id = $2", [ev_id, college_id])}
                    m_row = query_one("SELECT title FROM mock_drives WHERE id = $1", [ev_id])
                    ev_label = m_row["title"] if m_row else f"Mock Drive #{ev_id}"
                elif ev_kind == "mock_interview":
                    reg_ids = {r["student_id"] for r in query_all("SELECT DISTINCT student_id FROM mock_interview_submissions WHERE test_id = $1 AND college_id = $2", [ev_id, college_id])}
                    mi_row = query_one("SELECT title FROM mock_interview_tests WHERE id = $1", [ev_id])
                    ev_label = mi_row["title"] if mi_row else f"AI Mock Interview #{ev_id}"
                else:
                    reg_ids = set()
                    ev_label = event_filter
                students = [s for s in students if s["id"] in reg_ids]
                segment_parts.append(f"Registered: {ev_label}")
            else:
                reg_ids = (
                    {r["student_id"] for r in query_all("SELECT DISTINCT student_id FROM drive_applications WHERE college_id = $1", [college_id])}
                    | {r["student_id"] for r in query_all("SELECT DISTINCT student_id FROM mock_registrations WHERE college_id = $1", [college_id])}
                )
                students = [s for s in students if s["id"] in reg_ids or s.get("placement_status") in ("interviewing", "placed")]
                segment_parts.append("Registered Students (All Events)")
        else:
            segment_parts.append("All Students")

        if year_filter != "ALL":
            target_batch = year_to_batch.get(year_filter, year_filter)
            students = [
                s for s in students
                if str(s.get("batch_year") or "").upper() in (year_filter, target_batch)
            ]
            segment_parts.append(f"Year: {year_filter}")
        else:
            segment_parts.append("All Years")

        if dept_filter != "ALL":
            students = [s for s in students if str(s.get("branch") or "").upper() == dept_filter]
            segment_parts.append(f"Dept: {dept_filter}")
        else:
            segment_parts.append("All Depts")

        recipient_user_ids = [s["user_id"] for s in students]
    elif audience in ("dept_coordinator", "recruiter", "college_admin"):
        rows = query_all(
            "SELECT id, department FROM users WHERE college_id = $1 AND role = $2 AND status <> 'deleted'",
            [college_id, audience],
        )
        if audience == "dept_coordinator" and dept_filter != "ALL":
            rows = [r for r in rows if str(r.get("department") or "").upper() == dept_filter]
        recipient_user_ids = [r["id"] for r in rows]
        segment_parts.append(audience.replace("_", " ").title())
    elif audience == "university_admin":
        if college.get("university_id"):
            rows = query_all(
                "SELECT id FROM users WHERE university_id = $1 AND role = 'university_admin' AND status <> 'deleted'",
                [college["university_id"]],
            )
            recipient_user_ids = [r["id"] for r in rows]
        segment_parts.append("University Admin")
    elif audience == "all_roles":
        col_rows = query_all("SELECT id FROM users WHERE college_id = $1 AND status <> 'deleted'", [college_id])
        uni_rows = (
            query_all("SELECT id FROM users WHERE university_id = $1 AND role = 'university_admin' AND status <> 'deleted'", [college["university_id"]])
            if college.get("university_id")
            else []
        )
        recipient_user_ids = list({r["id"] for r in (col_rows + uni_rows)})
        segment_parts.append("Notify All Roles")
    else:
        raise HTTPException(status_code=400, detail="Invalid notification audience.")

    for uid in recipient_user_ids:
        query(
            "INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,'info')",
            [uid, college_id, subject[:160], message[:1000]],
        )

    segment_label = " • ".join(segment_parts) or str(body.get("segment") or "Custom Broadcast")
    row = query_one(
        """INSERT INTO bulk_mails (college_id, sender_id, template_name, subject, body, segment, recipient_count, status, sandbox_mode)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'sent',TRUE) RETURNING *""",
        [college_id, current_user["id"], body.get("templateName") or "Targeted Notification", subject, message, segment_label, len(recipient_user_ids)],
    )
    _audit(
        "BULK_MAIL_SENT",
        current_user,
        college_id,
        "bulk_mail",
        row["id"],
        {"template": row.get("template_name"), "segment": segment_label, "recipients": len(recipient_user_ids)},
    )
    return {**row, "recipientCount": len(recipient_user_ids)}


@router.post("/tnp/recruiters/{recruiter_id}/status")
def update_recruiter_status(recruiter_id: int, body: Dict[str, Any],
                                  current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    status = body.get("status") or "active"
    if status not in ("active", "disabled"):
        raise HTTPException(status_code=400, detail="status must be active or disabled.")
    college_id = resolve_college_id(current_user)
    target = query_one("SELECT id, role, college_id FROM users WHERE id = $1", [recruiter_id])
    if not target or target.get("role") != "recruiter" or target.get("college_id") != college_id:
        raise HTTPException(status_code=404, detail="Recruiter not found.")
    query("UPDATE users SET status = $1 WHERE id = $2", [status, recruiter_id])
    _audit("RECRUITER_STATUS_CHANGED", current_user, college_id, "user", recruiter_id, {"status": status})
    return {"message": f"Recruiter status updated to {status}."}


@router.post("/tnp/mock-interviews", status_code=201)
def schedule_mock_interview(body: Dict[str, Any], current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    title = (body.get("title") or "").strip()
    if not title:
        raise HTTPException(status_code=400, detail="Mock interview test title is required.")

    starts_at, ends_at = parse_window(body.get("registrationStartsAt"), body.get("registrationEndsAt"))
    target_role = (body.get("targetRole") or "Software Engineer").strip()
    scheduled_at = (body.get("scheduledAt") or "2026-12-20 10:00 AM").strip()
    duration_minutes = max(10, min(120, int(body.get("durationMinutes") or 25)))
    question_count = max(3, min(8, int(body.get("questionCount") or 5)))
    scope = "selected" if body.get("assignmentScope") == "selected" else "all"
    assigned_ids = [int(x) for x in (body.get("assignedStudentIds") or [])] if scope == "selected" else []
    if scope == "selected" and not assigned_ids:
        raise HTTPException(status_code=400, detail="Please select at least one student when assigning to selected students.")

    instructions = (body.get("instructions") or "Upload your latest resume so Groq AI can generate your personalized mock interview and score your answers.").strip()

    row = query_one(
        """INSERT INTO mock_interview_tests
           (college_id, title, target_role, scheduled_at, duration_minutes, question_count, assignment_scope, assigned_student_ids_json, instructions, status, created_by, registration_starts_at, registration_ends_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'scheduled',$10,$11,$12) RETURNING *""",
        [college_id, title, target_role, scheduled_at, duration_minutes, question_count, scope, json.dumps(assigned_ids), instructions, current_user["id"], starts_at, ends_at],
    )

    if scope == "all":
        notify_students = query_all("SELECT id, user_id FROM student_profiles WHERE college_id = $1", [college_id])
    else:
        notify_students = [
            s for s in query_all("SELECT id, user_id FROM student_profiles WHERE college_id = $1", [college_id])
            if s["id"] in assigned_ids
        ]

    for st in notify_students:
        query(
            "INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,'info')",
            [st["user_id"], college_id, f"Mock Interview Scheduled: {title}", f"{current_user['name']} scheduled a {question_count}-question resume-based mock interview for {target_role} ({scheduled_at})."],
        )

    log_audit(
        "MOCK_INTERVIEW_SCHEDULED",
        college_id=college_id,
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role=current_user["role"],
        target_type="mock_interview",
        target_id=str(row["id"]),
        details={"title": title, "scope": scope, "assignedCount": len(notify_students)},
    )
    return {"test": row, "notifiedCount": len(notify_students)}


@router.delete("/tnp/mock-interviews/{test_id}")
def delete_mock_interview(test_id: int, current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    mt = get_tenant_row(current_user, "mock_interview_tests", test_id)
    query("DELETE FROM mock_interview_tests WHERE id = $1 AND college_id = $2", [test_id, mt["college_id"]])
    _audit("MOCK_INTERVIEW_DELETED", current_user, mt["college_id"], "mock_interview_test", test_id, {"title": mt.get("title")})
    return {"message": "Mock interview test deleted."}


@router.post("/tnp/mock-interviews/{test_id}/submissions/{submission_id}/allow-retake")
def allow_mock_interview_retake(
    test_id: int,
    submission_id: int,
    current_user: dict = Depends(require_roles("tnp_officer", "college_admin")),
):
    mt = query_one("SELECT * FROM mock_interview_tests WHERE id = $1", [test_id])
    if not mt:
        raise HTTPException(status_code=404, detail="Mock interview test not found.")
    if current_user.get("collegeId") and int(mt["college_id"]) != int(current_user["collegeId"]):
        raise HTTPException(status_code=403, detail="Cross-tenant action denied.")

    sub = query_one(
        """SELECT mis.*, sp.user_id AS student_user_id, u.name AS student_name
           FROM mock_interview_submissions mis
           JOIN student_profiles sp ON sp.id = mis.student_id
           JOIN users u ON u.id = sp.user_id
           WHERE mis.id = $1 AND mis.test_id = $2""",
        [submission_id, test_id],
    )
    if not sub:
        raise HTTPException(status_code=404, detail="Mock interview submission not found.")

    prev_eval = safe_json_parse(sub.get("evaluation_json"), {}) or {}
    had_copy_case = bool(
        prev_eval.get("hadCopyCase")
        or prev_eval.get("proctoringFlagged")
        or prev_eval.get("proctoringStatus") == "COPY"
    )
    retake_meta = {
        "retakeGranted": True,
        "isRetest": True,
        "hadCopyCase": had_copy_case,
        "retakeGrantedBy": current_user["name"],
        "retakeCount": int(prev_eval.get("retakeCount") or 0) + 1,
        "previousScore": int(sub.get("total_score") or 0),
        "previousProctoringStatus": "COPY" if had_copy_case else (prev_eval.get("proctoringStatus") or "CLEAN"),
    }
    query(
        """UPDATE mock_interview_submissions
           SET status = 'retake_granted', questions_json = '[]', answers_json = '[]',
               evaluation_json = $1, total_score = 0, evaluated_at = NULL
           WHERE id = $2""",
        [json.dumps(retake_meta), submission_id],
    )
    query(
        "INSERT INTO notifications (user_id, college_id, title, body, type) VALUES ($1,$2,$3,$4,'info')",
        [
            sub["student_user_id"],
            mt["college_id"],
            f"Retest Allowed: {mt['title']}",
            f"{current_user['name']} has authorized a retest for your {mt['target_role']} AI Mock Interview. You may now take the test once more.",
        ],
    )
    log_audit(
        "MOCK_INTERVIEW_RETAKE_GRANTED",
        college_id=mt["college_id"],
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role=current_user["role"],
        target_type="mock_interview_submission",
        target_id=str(submission_id),
        details={"testId": test_id, "studentName": sub["student_name"], **retake_meta},
    )
    return {"message": f"Retest granted to {sub['student_name']}.", "retakeMeta": retake_meta}


@router.post("/tnp/mock-interviews/{test_id}/end")
def end_mock_interview(test_id: int, current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    mt = query_one("SELECT * FROM mock_interview_tests WHERE id = $1", [test_id])
    if not mt:
        raise HTTPException(status_code=404, detail="Mock interview test not found.")
    if current_user.get("collegeId") and int(mt["college_id"]) != int(current_user["collegeId"]):
        raise HTTPException(status_code=403, detail="Cross-tenant action denied.")

    query("UPDATE mock_interview_tests SET status = 'ended' WHERE id = $1", [test_id])

    pending_subs = query_all(
        "SELECT * FROM mock_interview_submissions WHERE test_id = $1 AND status IN ('questions_generated', 'retake_granted')",
        [test_id],
    )
    for sub in pending_subs:
        prev_eval = safe_json_parse(sub.get("evaluation_json"), {}) or {}
        ended_eval = {
            "overallScore": 0,
            "maxScore": 100,
            "readinessVerdict": "Exam Ended",
            "overallFeedback": f"Exam was ended on the spot by {current_user['name']} before final submission.",
            "strengths": [],
            "improvements": ["Submit answers before the officer closes the exam window."],
            "questionEvaluations": [],
            "proctoringFlagged": False,
            "proctoringStatus": "CLEAN",
            "endedByOfficer": True,
            "isRetest": bool(prev_eval.get("isRetest") or int(prev_eval.get("retakeCount") or 0) > 0),
            "hadCopyCase": bool(prev_eval.get("hadCopyCase")),
            "retakeCount": int(prev_eval.get("retakeCount") or 0),
        }
        query(
            """UPDATE mock_interview_submissions
               SET status = 'evaluated', evaluation_json = $1, total_score = 0, evaluated_at = CURRENT_TIMESTAMP
               WHERE id = $2""",
            [json.dumps(ended_eval), sub["id"]],
        )

    log_audit(
        "MOCK_INTERVIEW_ENDED",
        college_id=mt["college_id"],
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role=current_user["role"],
        target_type="mock_interview",
        target_id=str(test_id),
        details={"title": mt["title"], "closedPendingCount": len(pending_subs)},
    )
    return {"message": f'Exam "{mt["title"]}" ended on the spot. Overall & Top 10 reports are ready.', "status": "ended"}


@router.get("/reports/naac-pdf")
def naac_pdf(
    collegeId: Optional[int] = Query(None),
    current_user: dict = Depends(require_roles("tnp_officer", "college_admin", "university_admin", "main_admin")),
):
    from ..routes import report_routes, accreditation_routes
    from ..services import accreditation
    from ..services.reporting import build_pdf
    cid = resolve_college_id(current_user, collegeId)
    r = accreditation.build(cid, 3)
    c = report_routes.cohort(cid)
    secs = [report_routes.sections(c)[0]] + accreditation.sections(r)
    head = accreditation_routes.render(r)
    code = (r["college"] or {}).get("code") or "CampusProof"
    return Response(content=build_pdf(head["title"], head["subtitle"], secs), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="NAAC_NIRF_Report_{code}.pdf"'})


@router.get("/dept/workspace")
def dept_workspace(current_user: dict = Depends(require_roles("dept_coordinator", "tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    if current_user["role"] == "dept_coordinator":
        from ..services.access import coordinator_department
        from ..services.department import DeptData
        dept = coordinator_department(current_user)       # no silent fallback to another department
        # Same calculations as every Department Coordinator view (canonical readiness, shared support flags).
        listed = DeptData(college_id, dept).list()
        return {
            "department": dept,
            "kpis": {"totalStudents": len(listed), "placedCount": sum(1 for x in listed if x["placementStatus"] == "placed"),
                     "avgReadiness": round(sum(x["readiness"] for x in listed) / len(listed)) if listed else 0,
                     "flaggedSupportCount": sum(1 for x in listed if x["needsSupport"])},
            "students": listed,
            "supportList": [x for x in listed if x["needsSupport"]],
        }
    else:
        dept = current_user.get("department") or "T&P Cell"
    students = query_all(
        "SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted' AND ($2 = 'T&P Cell' OR sp.branch = $2) ORDER BY sp.id ASC",
        [college_id, dept],
    )
    skills = query_all("SELECT * FROM skills WHERE college_id = $1", [college_id])
    apps = query_all(
        "SELECT da.*, u.name AS student_name, sp.branch, d.company_name, d.role_title, d.drive_date FROM drive_applications da JOIN student_profiles sp ON sp.id = da.student_id JOIN users u ON u.id = sp.user_id JOIN drives d ON d.id = da.drive_id WHERE da.college_id = $1 AND ($2 = 'T&P Cell' OR sp.branch = $2)",
        [college_id, dept],
    )
    enriched = []
    for s in students:
        sk = [x for x in skills if x["student_id"] == s["id"]]
        ver_cnt = sum(1 for x in sk if x.get("state") == "Verified")
        enriched.append({**s, "verifiedCount": ver_cnt, "totalSkills": len(sk), "evidenceCompleteness": min(100, round((ver_cnt / max(1, len(sk))) * 100))})

    return {
        "department": dept,
        "kpis": {
            "totalStudents": len(enriched),
            "placedCount": sum(1 for s in enriched if s.get("placement_status") == "placed"),
            "avgReadiness": round(sum(s.get("readiness_score") or 0 for s in enriched) / len(enriched)) if enriched else 0,
            "flaggedSupportCount": sum(1 for s in enriched if (s.get("readiness_score") or 0) < 70 or (s.get("backlogs") or 0) > 0),
        },
        "students": enriched,
        "driveParticipation": apps,
        "supportList": [s for s in enriched if (s.get("readiness_score") or 0) < 70 or (s.get("backlogs") or 0) > 0],
    }


@router.get("/college-admin/workspace")
def college_admin_workspace(
    collegeId: Optional[int] = Query(None),
    current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "main_admin")),
):
    college_id = resolve_college_id(current_user, collegeId)
    kpi_data = _compute_college_kpis(college_id)
    users = query_all("SELECT id, name, email, role, department, status, mfa_enabled, created_at FROM users WHERE college_id = $1 AND status <> 'deleted' ORDER BY id DESC", [college_id])
    departments = query_all("SELECT * FROM departments WHERE college_id = $1 ORDER BY id ASC", [college_id])
    students = query_all("SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted' ORDER BY sp.id ASC", [college_id])
    interviewing_students = query_all(
        "SELECT da.*, u.name AS student_name, sp.id AS student_profile_id, sp.branch, sp.cgpa, d.company_name, d.role_title, d.drive_date FROM drive_applications da JOIN student_profiles sp ON sp.id = da.student_id JOIN users u ON u.id = sp.user_id JOIN drives d ON d.id = da.drive_id WHERE da.college_id = $1 AND da.stage IN ('Interviewing','Shortlisted','Offered','Joined') ORDER BY da.id DESC",
        [college_id],
    )
    documents = query_all(
        "SELECT e.*, u.name AS student_name, sp.branch, sp.roll_no FROM evidence_items e JOIN student_profiles sp ON sp.id = e.student_id JOIN users u ON u.id = sp.user_id WHERE e.college_id = $1 ORDER BY e.id DESC",
        [college_id],
    )
    audit_logs = query_all("SELECT * FROM audit_logs WHERE college_id = $1 ORDER BY id DESC LIMIT 50", [college_id])
    university_policies = college_university_policies(college_id)
    fairness = _compute_fairness_metrics(college_id, university_policies)
    mock_drives_raw = query_all("SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC", [college_id])
    mock_regs = query_all(
        "SELECT mr.*, u.name AS student_name, sp.branch FROM mock_registrations mr JOIN student_profiles sp ON sp.id = mr.student_id JOIN users u ON u.id = sp.user_id WHERE mr.college_id = $1 ORDER BY mr.id DESC",
        [college_id],
    )
    mock_drives = [
        {
            **md,
            "roundsCount": md.get("rounds_count") or 3,
            "roundsConfig": safe_json_parse(md.get("rounds_config_json"), ["Aptitude", "Machine Test", "Interview"]),
            "registrations": [r for r in mock_regs if r["mock_drive_id"] == md["id"]],
            "registeredCount": sum(1 for r in mock_regs if r["mock_drive_id"] == md["id"]),
        }
        for md in mock_drives_raw
    ]

    # Skill coverage & open gaps
    all_skills = query_all("SELECT student_id, state FROM skills WHERE college_id = $1", [college_id])
    verified_student_ids = {s["student_id"] for s in all_skills if s.get("state") == "Verified"}
    gap_count = sum(1 for s in all_skills if s.get("state") in ("Claimed", "Expired"))
    total_st_cnt = len(students)
    skill_coverage = {
        "totalStudents": total_st_cnt,
        "studentsWithVerifiedSkills": len(verified_student_ids),
        "verifiedCoveragePct": round((len(verified_student_ids) / total_st_cnt) * 100, 1) if total_st_cnt else 0,
        "totalVerifiedSkills": sum(1 for s in all_skills if s.get("state") == "Verified"),
        "openSkillGaps": gap_count,
    }

    # Mentorship & interventions summary
    mentors = query_all("SELECT * FROM mentors WHERE college_id = $1 AND (user_id IS NULL OR user_id NOT IN (SELECT id FROM users WHERE status = 'deleted'))", [college_id])
    interventions = query_all("SELECT * FROM student_interventions WHERE college_id = $1", [college_id])

    def _iv_state(iv: dict) -> str:
        v = str(iv.get("status") or "").strip().lower().replace(" ", "_")
        return {"open": "pending", "pending_followup": "pending", "active": "in_progress", "resolved": "completed"}.get(v, v)

    support_flagged = [s for s in students if (s.get("readiness_score") or 0) < 70 or (s.get("backlogs") or 0) > 0]
    mentorship_summary = {
        "assignedMentors": len(mentors),
        "studentsRequiringSupport": len(support_flagged),
        # Statuses are stored as 'Pending' / 'In Progress' / 'Completed' (what the T&P and department screens write).
        "activeInterventions": sum(1 for iv in interventions if _iv_state(iv) == "in_progress"),
        "pendingFollowups": sum(1 for iv in interventions if _iv_state(iv) == "pending"),
        "completedInterventions": sum(1 for iv in interventions if _iv_state(iv) == "completed"),
    }

    # Recruitment drives summary
    # The `status` column is the approval state (pending_tnp / approved / rejected); progress comes from the drive date.
    from ..services.consistency import compute_drive_status as _drive_progress
    company_drives = query_all("SELECT id, status, drive_date, status_override FROM drives WHERE college_id = $1", [college_id])
    _approved = [d for d in company_drives if d.get("status") == "approved"]
    drive_summary = {
        "totalCompanyDrives": len(company_drives),
        "ongoingCompanyDrives": sum(1 for d in _approved if _drive_progress(d) == "ongoing"),
        "upcomingCompanyDrives": sum(1 for d in _approved if _drive_progress(d) == "upcoming"),
        "completedCompanyDrives": sum(1 for d in _approved if _drive_progress(d) == "completed"),
        "pendingApprovalDrives": sum(1 for d in company_drives if d.get("status") == "pending_tnp"),
        "totalMockDrives": len(mock_drives),
    }

    # Auto-seed academic years & batches from existing student_profiles if empty
    academic_years = query_all("SELECT * FROM academic_years WHERE college_id = $1 ORDER BY start_year DESC", [college_id])
    if not academic_years:
        default_ay = query_one(
            "INSERT INTO academic_years (college_id, label, start_year, end_year, status) VALUES ($1, '2025-26', 2025, 2026, 'active') RETURNING *",
            [college_id],
        )
        if default_ay:
            academic_years = [default_ay]

    batches = query_all("SELECT * FROM academic_batches WHERE college_id = $1 ORDER BY graduation_year DESC, department_code ASC", [college_id])
    if not batches and departments:
        ay_id = academic_years[0]["id"] if academic_years else None
        distinct_years = sorted({str(s.get("batch_year") or "2026") for s in students} or {"2026"})
        for d in departments:
            for by in distinct_years:
                grad_yr = int(by) if by.isdigit() else 2026
                b_row = query_one(
                    """INSERT INTO academic_batches (college_id, department_id, department_code, academic_year_id, batch_name, admission_year, graduation_year, status)
                       VALUES ($1,$2,$3,$4,$5,$6,$7,'active') RETURNING *""",
                    [college_id, d["id"], d.get("code") or d.get("name"), ay_id, f"{d.get('code') or d.get('name')} {grad_yr}", grad_yr - 4, grad_yr],
                )
                if b_row:
                    batches.append(b_row)

    # Department-wise comparison enriched with coordinator & verified skill %
    user_by_id = {u["id"]: u for u in users}
    department_comparison = []
    for d in departments:
        code = (d.get("code") or d.get("name") or "").upper()
        dept_students = [s for s in students if str(s.get("branch") or "").upper() == code]
        d_total = len(dept_students)
        d_placed = sum(1 for s in dept_students if s.get("placement_status") == "placed")
        d_verified = sum(1 for s in dept_students if s["id"] in verified_student_ids)
        coord = user_by_id.get(d.get("coordinator_user_id"))
        dept_batches = [b for b in batches if str(b.get("department_code") or "").upper() == code]
        department_comparison.append({
            **d,
            "coordinatorName": (coord or {}).get("name") or d.get("hod_name") or "Unassigned",
            "totalStudents": d_total,
            "placedCount": d_placed,
            "unplacedCount": d_total - d_placed,
            "placementRate": round((d_placed / d_total) * 100, 1) if d_total else 0,
            "avgReadiness": round(sum((s.get("readiness_score") or 0) for s in dept_students) / d_total, 1) if d_total else 0,
            "avgCgpa": round(sum(float(s.get("cgpa") or 0) for s in dept_students) / d_total, 2) if d_total else 0,
            "verifiedSkillPct": round((d_verified / d_total) * 100, 1) if d_total else 0,
            "batchesCount": len(dept_batches),
        })

    # Policies
    from ..services import policies as _pol
    policies = _pol.list_for(college_id)

    # Sanitized integration health summary (never exposes API keys)
    from ..services.integrations import get_secret
    integrations = []
    for svc in ("github", "groq"):
        events = query_all(
            "SELECT ok, status_code, error, latency_ms, created_at FROM integration_events WHERE connector = $1 ORDER BY id DESC LIMIT 10",
            [svc],
        )
        last_ok = next((e for e in events if e.get("ok")), None)
        last_err = next((e for e in events if not e.get("ok")), None)
        configured = bool(
            get_secret("GITHUB_TOKEN") if svc == "github" else (get_secret("GROQ_RESUME_API_KEY") or get_secret("GROQ_CHAT_API_KEY"))
        )
        status_label = "Connected" if (last_ok and (not last_err or str(last_ok.get("created_at")) >= str(last_err.get("created_at")))) else ("Failed" if last_err else ("Configured" if configured else "Disconnected"))
        integrations.append({
            "service": svc,
            "label": "GitHub API" if svc == "github" else "Groq AI LLM",
            "status": status_label,
            "configured": configured,
            "lastSuccessAt": (last_ok or {}).get("created_at"),
            "lastError": (last_err or {}).get("error"),
            "recentEventsCount": len(events),
        })

    return {
        **kpi_data,
        "universityPolicies": university_policies,
        "users": users,
        "departments": departments,
        "departmentComparison": department_comparison,
        "academicYears": academic_years,
        "batches": batches,
        "policies": policies,
        "skillCoverage": skill_coverage,
        "mentorshipSummary": mentorship_summary,
        "driveSummary": drive_summary,
        "integrations": integrations,
        "students": students,
        "interviewingStudents": interviewing_students,
        "documents": [{**d, "fileAvailable": file_available(d.get("file_url")), "linkedSkills": safe_json_parse(d.get("linked_skills_json"), [])} for d in documents],
        "auditLogs": audit_logs,
        "fairness": fairness,
        "mockDrives": mock_drives,
    }


@router.post("/college-admin/mock-drives", status_code=201)
def create_mock_drive(body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "main_admin"))):
    college_id = resolve_college_id(current_user, body.get("collegeId"))
    title = (body.get("title") or "").strip()
    if not title:
        raise HTTPException(status_code=400, detail="Mock drive title is required.")

    target_role = (body.get("targetRole") or "Backend Developer").strip()
    starts_at, ends_at = parse_window(body.get("registrationStartsAt"), body.get("registrationEndsAt"))
    num_rounds = max(1, min(8, int(body.get("roundsCount") or 3)))
    default_names = ["Aptitude & Reasoning", "Machine Test (Coding/SQL)", "Technical Interview", "System Design", "HR & Behavioral", "Group Discussion", "Case Study", "Final Viva"]
    rounds_in = body.get("rounds")
    if isinstance(rounds_in, list) and len(rounds_in) == num_rounds:
        rounds_config = [str(r or default_names[i] if i < len(default_names) else f"Round {i + 1}").strip() for i, r in enumerate(rounds_in)]
    else:
        rounds_config = [default_names[i] if i < len(default_names) else f"Round {i + 1}" for i in range(num_rounds)]

    default_apt = [
        {"q": f"Which data structure guarantees O(log N) search/insert for ordered keys in {target_role} workloads?", "options": ["Hash Table", "Balanced BST / B+ Tree", "Linked List", "Stack"], "ans": 1, "topic": "DSA"},
        {"q": "Which SQL clause filters groups after aggregation?", "options": ["WHERE", "GROUP BY", "HAVING", "ORDER BY"], "ans": 2, "topic": "SQL"},
        {"q": "Which HTTP status code indicates an unauthenticated request?", "options": ["401", "403", "404", "409"], "ans": 0, "topic": "Backend APIs"},
        {"q": "What is the worst-case time complexity of Quicksort?", "options": ["O(N)", "O(N log N)", "O(N^2)", "O(log N)"], "ans": 2, "topic": "DSA"},
    ]
    default_machine = [
        {"id": 1, "title": f"{target_role} Practical Coding / SQL Challenge", "marks": 10, "prompt": f"Implement a clean, production-safe function or SQL query tailored for {target_role}.", "starter": "# Write your solution here\n"},
        {"id": 2, "title": "Edge-Case Optimization Task", "marks": 10, "prompt": "Optimize time and space complexity for large inputs (N = 100,000).", "starter": "# Optimize here\n"},
    ]
    default_interview = [f"Round {i + 1} ({r_name}): Explain your architectural trade-offs and verification strategy for a {target_role} project." for i, r_name in enumerate(rounds_config)]

    ins = query_one(
        """INSERT INTO mock_drives
           (college_id, title, target_role, rounds_count, rounds_config_json, scheduled_date, description,
            aptitude_questions_json, machine_questions_json, interview_questions_json, retake_policy, status, created_by, registration_starts_at, registration_ends_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'published',$12,$13,$14) RETURNING *""",
        [
            college_id,
            title,
            target_role,
            num_rounds,
            json.dumps(rounds_config),
            body.get("scheduledDate") or "2026-12-20",
            body.get("description") or "",
            json.dumps(default_apt),
            json.dumps(default_machine),
            json.dumps(default_interview),
            body.get("retakePolicy") or "Allowed after 48h & 1 remediation task",
            current_user["id"], starts_at, ends_at,
        ],
    )
    log_audit(
        "MOCK_DRIVE_CREATED",
        college_id=college_id,
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role=current_user["role"],
        target_type="mock_drive",
        target_id=str(ins["id"]),
        details={"title": title, "targetRole": target_role, "roundsCount": num_rounds, "roundsConfig": rounds_config},
    )
    from ..services.student_portal import notify_college_students
    notify_college_students(college_id, f"New mock drive: {title}",
                            f"{target_role} mock drive on {ins.get('scheduled_date')}. Check your eligibility and register from Mock Drives.")
    return {"mockDrive": {**ins, "roundsCount": num_rounds, "roundsConfig": rounds_config, "registeredCount": 0}}


@router.delete("/college-admin/mock-drives/{mock_id}")
def delete_mock_drive(mock_id: int, current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "main_admin"))):
    md = get_tenant_row(current_user, "mock_drives", mock_id)
    query("DELETE FROM mock_drives WHERE id = $1 AND college_id = $2", [mock_id, md["college_id"]])
    _audit("MOCK_DRIVE_DELETED", current_user, md["college_id"], "mock_drive", mock_id, {"title": md.get("title")})
    return {"message": "Mock drive deleted."}


@router.post("/admin/users", status_code=201)
def create_admin_user(body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "university_admin", "main_admin"))):
    name = (body.get("name") or "").strip()
    email = (body.get("email") or "").strip().lower()
    password = body.get("password") or ""
    role = body.get("role") or ""
    if not name or not email or not password or not role:
        raise HTTPException(status_code=400, detail="Name, email, password, and role are required.")

    college_allowed = ["tnp_officer", "dept_coordinator", "mentor", "recruiter", "student"]
    if role not in ALL_ROLES:
        raise HTTPException(status_code=400, detail="Unknown role.")
    if current_user["role"] in ("college_admin", "tnp_officer") and role not in college_allowed:
        raise HTTPException(status_code=403, detail=f"{current_user['role']} cannot create role '{role}'.")
    if current_user["role"] == "university_admin" and role == "main_admin":
        raise HTTPException(status_code=403, detail="University Admin cannot create Main Admin.")

    # The tenant is decided on the server: college-scoped accounts always belong to a college the caller may manage,
    # and inherit that college's university. Platform accounts carry no college.
    if role in COLLEGE_SCOPED_ROLES:
        requested = None if current_user["role"] in ("college_admin", "tnp_officer") else body.get("collegeId")
        target_college_id = resolve_college_id(current_user, requested)
        university_id = (query_one("SELECT university_id FROM colleges WHERE id = $1", [target_college_id]) or {}).get("university_id")
    else:
        target_college_id = None
        if current_user["role"] == "university_admin":
            university_id = current_user.get("universityId")
        else:
            uni = query_one("SELECT id FROM universities WHERE id = $1", [int(body["universityId"])]) if body.get("universityId") else \
                query_one("SELECT id FROM universities ORDER BY id ASC LIMIT 1")
            university_id = (uni or {}).get("id")
    existing = query_one("SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [email])
    if existing:
        raise HTTPException(status_code=409, detail="Email already registered.")

    mfa = False
    dept = body.get("department") or "CSE"
    created = query_one(
        "INSERT INTO users (college_id, university_id, department, role, name, email, password_hash, status, mfa_enabled) VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8) RETURNING id, name, email, role, college_id, department, status",
        [target_college_id, university_id, dept, role, name, email, _hash_pw(password), mfa],
    )
    if role == "student" and target_college_id:
        branch = body.get("branch") or dept or "CSE"
        division = body.get("division") or "A"
        batch_year = str(body.get("batchYear") or "2026")
        roll_no = (body.get("rollNo") or "").strip() or f"NEW{created['id']}"
        cgpa_val = float(body.get("cgpa") or 8.0)
        twelfth_val = float(body.get("twelfthPct") if body.get("twelfthPct") is not None and str(body.get("twelfthPct")).strip() != "" else 78.0)
        query(
            "INSERT INTO student_profiles (user_id, college_id, roll_no, branch, division, batch_year, cgpa, twelfth_pct, backlogs, placement_status, readiness_score) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,'unplaced',65)",
            [created["id"], target_college_id, roll_no, branch, division, batch_year, cgpa_val, twelfth_val],
        )

    log_audit(
        "ADMIN_CREATED_USER",
        college_id=target_college_id,
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role=current_user["role"],
        target_type="user",
        target_id=str(created["id"]),
        details={"email": created["email"], "role": role},
    )
    return {"user": created}


@router.delete("/admin/users/{target_id}")
def delete_admin_user(target_id: int, current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "university_admin", "main_admin"))):
    if target_id == int(current_user["id"]):
        raise HTTPException(status_code=400, detail="You cannot delete your own active admin account.")
    target = query_one("SELECT * FROM users WHERE id = $1", [target_id])
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")

    if target.get("status") == "deleted":
        raise HTTPException(status_code=404, detail="User not found.")
    if current_user["role"] in ("college_admin", "tnp_officer"):
        if int(target.get("college_id") or -1) != int(current_user.get("collegeId") or -2) or target["role"] in ("college_admin", "university_admin", "main_admin"):
            raise HTTPException(status_code=403, detail="Cannot delete admin accounts or users from another college.")
    if current_user["role"] == "university_admin":
        if target["role"] == "main_admin":
            raise HTTPException(status_code=403, detail="University Admin cannot delete Main Admin.")
        target_university = target.get("university_id")
        if target.get("college_id"):
            target_university = (query_one("SELECT university_id FROM colleges WHERE id = $1", [target["college_id"]]) or {}).get("university_id")
        if target_university != current_user.get("universityId"):
            raise HTTPException(status_code=404, detail="User not found.")

    # Soft delete: the account can no longer sign in and its personal identifiers are removed, but the student's
    # evidence, assessments and the audit trail that references this id are kept (DPDP retention, traceability).
    query(
        """UPDATE users SET status = 'deleted', name = $1, email = $2, password_hash = '!', mfa_secret = NULL, phone = NULL,
                  mfa_enabled = FALSE, session_version = session_version + 1 WHERE id = $3""",
        [f"Deleted user #{target_id}", f"deleted-{target_id}@deleted.invalid", target_id],
    )
    invalidate_user(target_id)
    if target["role"] == "mentor":
        # Keep the mentor record and its history, but take the mentor out of service and end live allocations.
        query("UPDATE mentors SET status = 'inactive' WHERE user_id = $1", [target_id])
        query("""UPDATE mentor_allocations SET status = 'reassigned', ended_at = CURRENT_TIMESTAMP, end_reason = 'Mentor account deactivated'
                 WHERE status = 'active' AND mentor_id IN (SELECT id FROM mentors WHERE user_id = $1)""", [target_id])
    log_audit(
        "ADMIN_DELETED_USER",
        college_id=target.get("college_id"),
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role=current_user["role"],
        target_type="user",
        target_id=str(target_id),
        details={"deletedRole": target["role"], "mode": "deactivated_and_anonymised"},
    )
    return {"message": f"Deactivated {target['role']} account #{target_id}; personal identifiers removed, records retained."}


@router.post("/college-admin/departments", status_code=201)
def create_department(body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "main_admin"))):
    college_id = resolve_college_id(current_user, body.get("collegeId"))
    name = str(body.get("name") or "").strip()
    code = str(body.get("code") or "").strip().upper()
    hod = str(body.get("hodName") or "").strip()
    if not name or not code:
        raise HTTPException(status_code=400, detail="Department name and code are required.")
    coord_id = int(body["coordinatorUserId"]) if body.get("coordinatorUserId") else None
    row = query_one(
        "INSERT INTO departments (college_id, name, code, hod_name, coordinator_user_id, status) VALUES ($1,$2,$3,$4,$5,'active') RETURNING *",
        [college_id, name, code, hod, coord_id],
    )
    if coord_id:
        query("UPDATE users SET department = $1 WHERE id = $2 AND college_id = $3", [code, coord_id, college_id])
    _audit("DEPARTMENT_CREATED", current_user, college_id, "department", row["id"], {"name": row.get("name"), "code": row.get("code")})
    return row


@router.put("/college-admin/departments/{dept_id}")
def update_department(dept_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "main_admin"))):
    dept = get_tenant_row(current_user, "departments", dept_id)
    college_id = dept["college_id"]
    name = str(body.get("name") or dept["name"]).strip()
    code = str(body.get("code") or dept["code"]).strip().upper()
    hod = str(body.get("hodName") if body.get("hodName") is not None else (dept.get("hod_name") or "")).strip()
    status = str(body.get("status") or dept.get("status") or "active").strip().lower()
    if status not in ("active", "inactive"):
        raise HTTPException(status_code=400, detail="Department status must be 'active' or 'inactive'.")
    coord_id = dept.get("coordinator_user_id")
    if "coordinatorUserId" in body:
        coord_id = int(body["coordinatorUserId"]) if body["coordinatorUserId"] else None
        if coord_id:
            coord_user = query_one("SELECT id, college_id FROM users WHERE id = $1 AND status <> 'deleted'", [coord_id])
            if not coord_user or int(coord_user.get("college_id") or -1) != int(college_id):
                raise HTTPException(status_code=400, detail="Coordinator must belong to this college.")
            query("UPDATE users SET department = $1 WHERE id = $2", [code, coord_id])

    updated = query_one(
        "UPDATE departments SET name = $1, code = $2, hod_name = $3, coordinator_user_id = $4, status = $5 WHERE id = $6 RETURNING *",
        [name, code, hod, coord_id, status, dept_id],
    )
    _audit("DEPARTMENT_UPDATED", current_user, college_id, "department", dept_id, {"name": name, "code": code, "status": status, "coordinatorUserId": coord_id})
    return updated


@router.post("/college-admin/academic-years", status_code=201)
def create_academic_year(body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "main_admin"))):
    college_id = resolve_college_id(current_user, body.get("collegeId"))
    label = str(body.get("label") or "").strip()
    start_year = int(body.get("startYear") or 2025)
    end_year = int(body.get("endYear") or (start_year + 1))
    if not label:
        label = f"{start_year}-{str(end_year)[-2:]}"
    row = query_one(
        "INSERT INTO academic_years (college_id, label, start_year, end_year, status) VALUES ($1,$2,$3,$4,$5) RETURNING *",
        [college_id, label, start_year, end_year, str(body.get("status") or "active")],
    )
    _audit("ACADEMIC_YEAR_CREATED", current_user, college_id, "academic_year", row["id"], {"label": label})
    return row


@router.put("/college-admin/academic-years/{ay_id}")
def update_academic_year(ay_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "main_admin"))):
    ay = get_tenant_row(current_user, "academic_years", ay_id)
    label = str(body.get("label") or ay["label"]).strip()
    start_year = int(body.get("startYear") or ay["start_year"])
    end_year = int(body.get("endYear") or ay["end_year"])
    status = str(body.get("status") or ay["status"]).strip().lower()
    updated = query_one(
        "UPDATE academic_years SET label = $1, start_year = $2, end_year = $3, status = $4 WHERE id = $5 RETURNING *",
        [label, start_year, end_year, status, ay_id],
    )
    _audit("ACADEMIC_YEAR_UPDATED", current_user, ay["college_id"], "academic_year", ay_id, {"label": label, "status": status})
    return updated


@router.post("/college-admin/batches", status_code=201)
def create_academic_batch(body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "main_admin"))):
    college_id = resolve_college_id(current_user, body.get("collegeId"))
    dept_code = str(body.get("departmentCode") or "").strip().upper()
    batch_name = str(body.get("batchName") or "").strip()
    admission_year = int(body.get("admissionYear") or 2022)
    graduation_year = int(body.get("graduationYear") or 2026)
    if not dept_code or not batch_name:
        raise HTTPException(status_code=400, detail="Department code and batch name are required.")
    dept_row = query_one("SELECT id FROM departments WHERE college_id = $1 AND UPPER(code) = $2", [college_id, dept_code])
    ay_id = int(body["academicYearId"]) if body.get("academicYearId") else None
    row = query_one(
        """INSERT INTO academic_batches (college_id, department_id, department_code, academic_year_id, batch_name, admission_year, graduation_year, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *""",
        [college_id, (dept_row or {}).get("id"), dept_code, ay_id, batch_name, admission_year, graduation_year, str(body.get("status") or "active")],
    )
    _audit("BATCH_CREATED", current_user, college_id, "academic_batch", row["id"], {"batchName": batch_name, "departmentCode": dept_code})
    return row


@router.put("/college-admin/batches/{batch_id}")
def update_academic_batch(batch_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "main_admin"))):
    batch = get_tenant_row(current_user, "academic_batches", batch_id)
    batch_name = str(body.get("batchName") or batch["batch_name"]).strip()
    status = str(body.get("status") or batch["status"]).strip().lower()
    admission_year = int(body.get("admissionYear") or batch["admission_year"])
    graduation_year = int(body.get("graduationYear") or batch["graduation_year"])
    updated = query_one(
        "UPDATE academic_batches SET batch_name = $1, admission_year = $2, graduation_year = $3, status = $4 WHERE id = $5 RETURNING *",
        [batch_name, admission_year, graduation_year, status, batch_id],
    )
    _audit("BATCH_UPDATED", current_user, batch["college_id"], "academic_batch", batch_id, {"batchName": batch_name, "status": status})
    return updated


@router.put("/admin/users/{target_id}")
def update_admin_user(target_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "university_admin", "main_admin"))):
    target = query_one("SELECT * FROM users WHERE id = $1 AND status <> 'deleted'", [target_id])
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")
    # Roles that can be changed between each other. Student, mentor and recruiter accounts own profile records that a role change
    # would orphan, so they are never converted; deactivate them instead.
    switchable = ("tnp_officer", "dept_coordinator", "college_admin")
    if current_user["role"] in ("college_admin", "tnp_officer"):
        if int(target.get("college_id") or -1) != int(current_user.get("collegeId") or -2) or target["role"] in ("university_admin", "main_admin"):
            raise HTTPException(status_code=403, detail="Cannot modify admin accounts or users from another college.")
        if target["role"] == "college_admin" and current_user["role"] != "college_admin":
            raise HTTPException(status_code=403, detail="Only a College Admin can modify a College Admin account.")
    elif current_user["role"] == "university_admin":
        uni = (query_one("SELECT university_id FROM colleges WHERE id = $1", [target["college_id"]]) or {}).get("university_id") if target.get("college_id") else target.get("university_id")
        if target["role"] in ("main_admin", "university_admin") or uni != current_user.get("universityId"):
            raise HTTPException(status_code=404, detail="User not found.")
    elif target["role"] == "main_admin" and target_id != int(current_user["id"]):
        raise HTTPException(status_code=403, detail="Cannot modify another Main Admin.")
    new_name = str(body.get("name") or target["name"]).strip()
    new_role = str(body.get("role") or target["role"]).strip()
    new_dept = str(body.get("department") if body.get("department") is not None else (target.get("department") or "")).strip()
    new_status = str(body.get("status") or target["status"]).strip().lower()
    if new_status not in ("active", "inactive"):
        raise HTTPException(status_code=400, detail="Status must be 'active' or 'inactive'.")
    if len(new_name) < 2 or len(new_name) > 120:
        raise HTTPException(status_code=400, detail="Name must be 2-120 characters.")
    if new_role != target["role"]:
        if target["role"] not in switchable or new_role not in switchable:
            raise HTTPException(status_code=403, detail=f"Cannot change a {target['role']} account to '{new_role}'. Deactivate it and create a new account instead.")
        if current_user["role"] == "tnp_officer" and "college_admin" in (new_role, target["role"]):
            raise HTTPException(status_code=403, detail="Only a College Admin can grant or remove the College Admin role.")
    if target_id == int(current_user["id"]) and (new_role != target["role"] or new_status != target["status"]):
        raise HTTPException(status_code=400, detail="You cannot change your own role or deactivate your own account.")
    if target["role"] == "college_admin" and (new_role != "college_admin" or new_status != "active") and target.get("status") == "active":
        others = query_one("SELECT COUNT(*) AS n FROM users WHERE college_id = $1 AND role = 'college_admin' AND status = 'active' AND id <> $2", [target["college_id"], target_id])
        if not others or int(others["n"]) == 0:
            raise HTTPException(status_code=409, detail="This is the college's last active College Admin. Make another account a College Admin first.")

    updated = query_one(
        "UPDATE users SET name = $1, role = $2, department = $3, status = $4, session_version = session_version + 1 WHERE id = $5 RETURNING id, name, email, role, college_id, department, status",
        [new_name, new_role, new_dept, new_status, target_id],
    )
    invalidate_user(target_id)
    if target["role"] == "mentor" and new_status != target["status"]:
        if new_status == "inactive":                       # same as deleting: out of service and live allocations end
            query("UPDATE mentors SET status = 'inactive' WHERE user_id = $1", [target_id])
            query("""UPDATE mentor_allocations SET status = 'reassigned', ended_at = CURRENT_TIMESTAMP, end_reason = 'Mentor account deactivated'
                     WHERE status = 'active' AND mentor_id IN (SELECT id FROM mentors WHERE user_id = $1)""", [target_id])
        else:                                              # reactivated: back in service; allocations are not restored, an officer reassigns students
            query("UPDATE mentors SET status = 'active' WHERE user_id = $1", [target_id])
    _audit("ADMIN_UPDATED_USER", current_user, target.get("college_id"), "user", target_id,
           {"role": new_role, "previousRole": target["role"], "department": new_dept, "status": new_status, "previousStatus": target["status"]})
    return {"user": updated}


@router.post("/college-admin/policies", status_code=201)
def upsert_college_policy(body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "university_admin", "main_admin"))):
    """A new policy, or (with an id) a new version of an existing one. The old version is kept; see services/policies.py."""
    from ..services import policies as pol
    college_id = resolve_college_id(current_user, body.get("collegeId"))
    if body.get("id"):
        return pol.revise(int(body["id"]), college_id, current_user, body)
    return pol.create(college_id, current_user, body)


@router.post("/college-admin/policies/{policy_id}/acknowledge")
def acknowledge_college_policy(policy_id: int, current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "main_admin"))):
    pol = get_tenant_row(current_user, "eligibility_policies", policy_id)
    updated = query_one(
        "UPDATE eligibility_policies SET acknowledged = TRUE, acknowledged_by = $1, acknowledged_at = NOW() WHERE id = $2 RETURNING *",
        [current_user["name"], policy_id],
    )
    _audit("POLICY_ACKNOWLEDGED", current_user, pol["college_id"], "policy", policy_id, {"name": pol.get("company_name")})
    return updated


@router.get("/college-admin/audit/export")
def export_college_audit_csv(
    actorRole: Optional[str] = Query(None),
    action: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "main_admin")),
):
    import csv
    college_id = resolve_college_id(current_user, None)
    logs = query_all("SELECT * FROM audit_logs WHERE college_id = $1 ORDER BY id DESC LIMIT 500", [college_id])
    if actorRole:
        logs = [l for l in logs if str(l.get("actor_role") or "").lower() == actorRole.lower()]
    if action:
        logs = [l for l in logs if action.lower() in str(l.get("action") or "").lower()]
    if search:
        s = search.lower()
        logs = [l for l in logs if s in str(l.get("action") or "").lower() or s in str(l.get("actor_name") or "").lower() or s in str(l.get("target_type") or "").lower()]

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["ID", "Timestamp", "Action", "Actor Name", "Actor Role", "Target Type", "Target ID", "Entry Hash"])
    for l in logs:
        writer.writerow([l.get("id"), l.get("ts") or l.get("created_at"), l.get("action"), l.get("actor_name"), l.get("actor_role"), l.get("target_type"), l.get("target_id"), l.get("entry_hash")])
    return Response(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="college_audit_logs.csv"'},
    )


@router.post("/college-admin/integrations/github/test")
def test_college_github_integration(current_user: dict = Depends(require_roles("college_admin", "main_admin"))):
    import httpx
    from ..services.integrations import Timer, get_secret, record_event
    timer = Timer()
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "CampusProof-IQ-Platform"}
    token = get_secret("GITHUB_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        resp = httpx.get("https://api.github.com/rate_limit", headers=headers, timeout=8.0)
        ok = resp.is_success
        record_event("github", "live", ok, timer.ms, resp.status_code, None if ok else resp.text[:150], {"testedBy": current_user["name"]})
        return {"ok": ok, "statusCode": resp.status_code, "latencyMs": timer.ms}
    except Exception as err:
        record_event("github", "live", False, timer.ms, None, str(err)[:150], {"testedBy": current_user["name"]})
        return {"ok": False, "error": str(err), "latencyMs": timer.ms}


def _university_scope(user: dict, requested: Optional[int]) -> int:
    """University admins are pinned to their own university; the main admin may pick one (default: the first)."""
    if user["role"] == "university_admin":
        own = user.get("universityId")
        if own is None:
            raise HTTPException(status_code=403, detail="Account is not attached to a university.")
        if requested is not None and int(requested) != int(own):
            raise HTTPException(status_code=403, detail="Cross-tenant access denied.")
        return int(own)
    row = query_one("SELECT id FROM universities WHERE id = $1", [requested]) if requested is not None else \
        query_one("SELECT id FROM universities ORDER BY id ASC LIMIT 1")
    if not row:
        raise HTTPException(status_code=404, detail="University not found.")
    return int(row["id"])


@router.get("/university/workspace")
def university_workspace(universityId: Optional[int] = Query(None),
                         includeManagedStudents: bool = False,
                         current_user: dict = Depends(require_roles("university_admin", "main_admin"))):
    """University-scoped aggregates, with optional student accounts created by the caller."""
    university_id = _university_scope(current_user, universityId)
    university = query_one("SELECT * FROM universities WHERE id = $1", [university_id])
    colleges = query_all("SELECT * FROM colleges WHERE university_id = $1 ORDER BY id ASC", [university_id])
    summaries = [_compute_college_kpis(c["id"]) for c in colleges]
    college_ids = [c["id"] for c in colleges]
    all_users = query_all(
        """SELECT u.id, u.name, u.email, u.role, u.college_id, u.department, u.status, c.code AS college_code
            FROM users u LEFT JOIN colleges c ON c.id = u.college_id
            WHERE u.status <> 'deleted'
              AND (c.university_id = $1 OR (u.college_id IS NULL AND u.university_id = $1))
              AND (u.role IN ('university_admin', 'college_admin', 'tnp_officer', 'dept_coordinator', 'mentor', 'recruiter')
                   OR ($2 AND u.role = 'student' AND EXISTS (
                       SELECT 1 FROM audit_logs a
                       WHERE a.action = 'ADMIN_CREATED_USER' AND a.target_type = 'user'
                         AND a.actor_id = $3 AND a.college_id = u.college_id AND a.target_id = CAST(u.id AS TEXT)
                   )))
            ORDER BY u.id DESC""", [university_id, includeManagedStudents, current_user["id"]])
    audit_summary = []
    if college_ids:
        ph = ",".join(f"${i + 1}" for i in range(len(college_ids)))
        audit_summary = query_all(
            f"""SELECT a.id, a.action, a.actor_role, a.college_id, a.created_at, a.ts, c.code AS college_code
                FROM audit_logs a LEFT JOIN colleges c ON c.id = a.college_id
                WHERE a.college_id IN ({ph}) ORDER BY a.id DESC LIMIT 40""", college_ids)

    total_students = sum(s["kpis"]["totalStudents"] for s in summaries)
    total_placed = sum(s["kpis"]["placedCount"] for s in summaries)
    total_unplaced = sum(s["kpis"]["unplacedCount"] for s in summaries)

    return {
        "university": {**(university or {}), "policies": published_policies((university or {}).get("policies_json"))},
        "totals": {
            "collegesCount": len(colleges),
            "totalStudents": total_students,
            "totalPlaced": total_placed,
            "totalUnplaced": total_unplaced,
            "overallPlacementRate": round((total_placed / total_students) * 100, 1) if total_students else 0,
        },
        "colleges": summaries,
        "users": all_users,
        "auditSummary": audit_summary,
    }


@router.get("/university/colleges/{college_id}/overview")
def university_college_overview(college_id: int, universityId: Optional[int] = Query(None),
                                current_user: dict = Depends(require_roles("university_admin", "main_admin"))):
    university_id = _university_scope(current_user, universityId)
    if not query_one("SELECT id FROM colleges WHERE id = $1 AND university_id = $2", [college_id, university_id]):
        raise HTTPException(status_code=404, detail="College not found in this university.")
    return college_overview(college_id)


class UniversityStandards(BaseModel):
    defaultTaxonomy: str = Field(max_length=200)
    skillExpiryDays: int = Field(strict=True, ge=1, le=36500)
    fairnessThresholdRatio: float = Field(strict=True, ge=0, le=1)


@router.put("/university/policies")
@transactional
def update_university_policies(body: Dict[str, Any], universityId: Optional[int] = Query(None),
                               current_user: dict = Depends(require_roles("university_admin", "main_admin"))):
    university_id = _university_scope(current_user, universityId)
    try:
        standards = UniversityStandards.model_validate(body)
    except ValidationError as exc:
        first_error = exc.errors()[0]
        field = first_error["loc"][0]
        raise HTTPException(status_code=422, detail=f"{field}: {first_error['msg']}") from exc
    taxonomy = standards.defaultTaxonomy.strip()
    if not taxonomy:
        raise HTTPException(status_code=422, detail="Enter a default taxonomy.")

    lock = " FOR UPDATE" if get_db_mode() == "neon-postgres" else ""
    before = query_one("SELECT policies_json FROM universities WHERE id = $1" + lock, [university_id])
    if before is None:
        raise HTTPException(status_code=404, detail="University not found.")
    previous = published_policies(before["policies_json"])
    policies = {**previous, **standards.model_dump(), "defaultTaxonomy": taxonomy}
    query("UPDATE universities SET policies_json = $1 WHERE id = $2", [json.dumps(policies), university_id])
    log_audit("UNIVERSITY_POLICIES_PUBLISHED", university_id=university_id, actor_id=current_user["id"], actor_name=current_user["name"],
              actor_role=current_user["role"], target_type="university", target_id=str(university_id),
              details={"from": previous, "to": policies})
    return {"message": "University standards published to all affiliated colleges.", "policies": policies}


@router.get("/mentor/workspace")
def mentor_workspace(current_user: dict = Depends(require_roles("mentor", "tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    if current_user["role"] == "mentor":   # a mentor sees only the students allocated to them
        from ..services.access import mentor_student_ids
        allowed = mentor_student_ids(current_user)
        out = _mentor_workspace_rows(college_id)
        return {"requests": [r for r in out["requests"] if r["student_id"] in allowed or r.get("mentor_id") == current_user["id"]],
                "students": [x for x in out["students"] if x["id"] in allowed],
                "mockAttempts": [a for a in out["mockAttempts"] if a["student_id"] in allowed]}
    return _mentor_workspace_rows(college_id)


def _mentor_workspace_rows(college_id: int) -> dict:
    requests = query_all(
        "SELECT mr.*, u.name AS student_name, sp.branch, sp.cgpa, sp.github_project_url FROM mentor_requests mr JOIN student_profiles sp ON sp.id = mr.student_id JOIN users u ON u.id = sp.user_id WHERE mr.college_id = $1 ORDER BY mr.id DESC",
        [college_id],
    )
    students = query_all("SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted'", [college_id])
    mock_attempts = query_all(
        "SELECT ma.*, u.name AS student_name, sp.branch FROM mock_attempts ma JOIN student_profiles sp ON sp.id = ma.student_id JOIN users u ON u.id = sp.user_id WHERE ma.college_id = $1 ORDER BY ma.id DESC LIMIT 20",
        [college_id],
    )
    return {"requests": requests, "students": students, "mockAttempts": mock_attempts}


@router.post("/mentor/requests/{req_id}/evaluate")
@transactional
def evaluate_mentor_request(req_id: int, body: Dict[str, Any],
                                  current_user: dict = Depends(require_roles("mentor", "tnp_officer", "college_admin"))):
    req = get_tenant_row(current_user, "mentor_requests", req_id)
    if current_user["role"] == "mentor":
        # the request must be addressed to this mentor, or be an unaddressed request from a student actively allocated to them
        from ..services.access import mentor_student_ids
        if not (req.get("mentor_id") == current_user["id"] or (req.get("mentor_id") is None and req["student_id"] in mentor_student_ids(current_user, active_only=True))):
            raise HTTPException(status_code=404, detail="Not found.")
    status = body.get("status")            # NOT defaulted: scheduling a viva must not mark the request completed
    status = {"confirmed": "completed", "approved": "completed", "declined": "rejected"}.get(status, status)  # older clients
    if status is not None and status not in ("pending", "scheduled", "completed", "rejected"):
        raise HTTPException(status_code=400, detail="Invalid status.")
    score = None
    if body.get("score") is not None:
        try:
            score = int(body["score"])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="score must be a whole number.")
        if not 0 <= score <= 100:
            raise HTTPException(status_code=400, detail="score must be between 0 and 100.")
    notes = body.get("rubricNotes") if body.get("rubricNotes") else None     # blank must not wipe existing notes
    sched = body.get("scheduledAt") or None
    is_decision = req.get("request_type") == "attestation" and status in ("completed", "rejected") and req.get("status") != status
    if is_decision and req.get("status") in ("completed", "rejected"):
        raise HTTPException(status_code=409, detail=f"This attestation is already {req['status']}.")
    if is_decision and status == "rejected" and not notes:
        raise HTTPException(status_code=400, detail="A reason is required to reject an attestation.")
    query("UPDATE mentor_requests SET status = COALESCE($1, status), score = COALESCE($2, score), "
          "rubric_notes = COALESCE($3, rubric_notes), scheduled_at = COALESCE($4, scheduled_at) WHERE id = $5 AND college_id = $6",
          [status, score, notes, sched, req_id, req["college_id"]])
    if is_decision:
        # The same record-keeping as the mentor attestation workflow: decision owner/time, history, skill record, student notice.
        from ..services import attestations as att
        now = att.now_iso()
        query("UPDATE mentor_requests SET decided_by = $1, decided_at = $2, outcome_notes = COALESCE($3, outcome_notes), updated_at = $2 WHERE id = $4",
              [current_user["id"], now, notes, req_id])
        skill = att.claimed_skill(req)
        if skill and status == "completed":
            att.verify_skill(skill, current_user["name"], max(70, score or 80), notes, "Mentor Attestation", request_id=req_id)
        elif skill and skill.get("state") != "Verified":
            query("UPDATE skills SET state = 'Claimed', explanation = $1 WHERE id = $2", [f"Attestation declined: {notes}"[:1000], skill["id"]])
        att.record_event(req, current_user, "approved" if status == "completed" else "rejected", req.get("status"), status, notes,
                         None, None, None, score, None, att.snapshot(req))
        st = query_one("SELECT user_id FROM student_profiles WHERE id = $1", [req["student_id"]])
        att.notify_user((st or {}).get("user_id"), req["college_id"],
                        f"Attestation {'approved' if status == 'completed' else 'declined'}: {req['title']}",
                        notes or f"{current_user['name']} approved your attestation.", "success" if status == "completed" else "warning")
    _audit("MENTOR_EVALUATION_SUBMITTED", current_user, req["college_id"], "mentor_request", req_id,
           {"studentId": req["student_id"], "status": {"from": req.get("status"), "to": status or req.get("status")},
            "score": {"from": req.get("score"), "to": score} if score is not None else None, "rubricNotes": notes})
    return {"message": "Evaluation saved."}


def _compute_drive_status(d: dict) -> str:
    raw = str(d.get("status") or "").strip().lower()
    if raw in ("pending_tnp", "pending"):
        return "Pending T&P Approval"
    if raw in ("completed", "closed"):
        return "Completed"
    drive_date = str(d.get("drive_date") or "").strip()[:10]
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    if drive_date:
        if drive_date < today:
            return "Completed"
        if drive_date == today:
            return "Ongoing"
        return "Upcoming"
    if raw in ("ongoing", "active", "open"):
        return "Ongoing"
    return "Upcoming"


@router.get("/recruiter/workspace")
def recruiter_workspace(current_user: dict = Depends(require_roles("recruiter", "tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    drives = query_all("SELECT * FROM drives WHERE college_id = $1 ORDER BY drive_date DESC, id DESC", [college_id])
    students = query_all(
        "SELECT sp.id, sp.college_id, sp.roll_no, sp.branch, sp.division, sp.batch_year, sp.cgpa, sp.twelfth_pct, sp.backlogs, sp.readiness_score, sp.github_username, sp.github_project_url, sp.placement_status, sp.placed_company, sp.placed_package_lpa, sp.resume_file_url, sp.resume_text, sp.consent_json, sp.target_roles_json, u.name, u.email, u.phone FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status <> 'deleted'",
        [college_id],
    )
    all_skills = query_all("SELECT * FROM skills WHERE college_id = $1 ORDER BY confidence DESC", [college_id])
    evidence = query_all(
        "SELECT id, student_id, type, title, source_url, status, nda_declared, security_scan_status, linked_skills_json, github_analysis_json FROM evidence_items WHERE college_id = $1 AND nda_declared = FALSE ORDER BY id DESC",
        [college_id],
    )
    mock_attempts = query_all(
        "SELECT id, student_id, target_role, aptitude_score, aptitude_total, machine_score, machine_total, interview_score, interview_total, created_at FROM mock_attempts WHERE college_id = $1 ORDER BY id DESC",
        [college_id],
    )
    shortlist = query_all(
        "SELECT rs.*, u.name AS student_name, sp.branch, sp.cgpa, sp.batch_year FROM recruiter_shortlists rs JOIN student_profiles sp ON sp.id = rs.student_id JOIN users u ON u.id = sp.user_id WHERE rs.college_id = $1 ORDER BY rs.id DESC",
        [college_id],
    )
    interviews = query_all(
        "SELECT da.id, da.student_id, da.drive_id, da.stage, da.interview_slot, da.interview_feedback, da.offer_package_lpa, da.offer_status, u.name AS student_name, sp.branch, sp.batch_year, d.company_name, d.role_title, d.drive_date FROM drive_applications da JOIN student_profiles sp ON sp.id = da.student_id JOIN users u ON u.id = sp.user_id JOIN drives d ON d.id = da.drive_id WHERE da.college_id = $1 ORDER BY da.id DESC",
        [college_id],
    )
    consented_ids = {s["id"] for s in students if recruiter_visible(s.get("consent_json"))}
    if current_user["role"] == "recruiter":
        # A recruiter sees only consenting students, only their own shortlist and only applications to their own drives.
        drives = [d for d in drives if d.get("recruiter_id") == current_user["id"]]            # never another recruiter's requirements
        own_drives = {d["id"] for d in drives}
        shortlist = [r for r in shortlist if r.get("recruiter_id") == current_user["id"] and r["student_id"] in consented_ids]
        interviews = [iv for iv in interviews if iv["student_id"] in consented_ids and iv["drive_id"] in own_drives]
    consented = []
    for s in students:
        if s["id"] not in consented_ids:
            continue
        st_skills = [sk for sk in all_skills if sk["student_id"] == s["id"]]
        verified = [sk for sk in st_skills if sk.get("state") == "Verified"]
        ev_linked = [sk for sk in st_skills if sk.get("state") == "Evidence-linked"]
        ai_inferred = [sk for sk in st_skills if sk.get("state") == "Observed"]
        self_declared = [sk for sk in st_skills if sk.get("state") == "Claimed"]

        st_ev = [e for e in evidence if e["student_id"] == s["id"] and e.get("type") in ("github_repo", "private_project", "github_profile")]
        projects = []
        for e in st_ev:
            if e.get("type") == "github_profile":
                continue
            ga = safe_json_parse(e.get("github_analysis_json"), {}) or {}
            st_label = e.get("status") or "Pending"
            ver_status = (
                "Verified" if st_label == "Verified"
                else "Verification Failed" if st_label == "Rejected"
                else "Pending Verification" if e.get("source_url")
                else "Unlinked"
            )
            members = ga.get("totalMembers")
            projects.append({
                "id": e["id"],
                "title": e.get("title"),
                "sourceUrl": e.get("source_url"),
                "verificationStatus": ver_status,
                "securityScanStatus": e.get("security_scan_status"),
                "technologies": safe_json_parse(e.get("linked_skills_json"), []),
                "totalMembers": members,
                "contributionPercent": ga.get("studentContributionPercent"),
                "isGroupProject": bool(members and int(members) > 1),
            })

        st_mocks = [m for m in mock_attempts if m["student_id"] == s["id"]]
        latest_mock = st_mocks[0] if st_mocks else None
        assessment_summary = (
            {
                "targetRole": latest_mock.get("target_role"),
                "aptitude": f"{latest_mock.get('aptitude_score', 0)}/{latest_mock.get('aptitude_total', 30)}",
                "machine": f"{latest_mock.get('machine_score', 0)}/{latest_mock.get('machine_total', 20)}",
                "interview": f"{latest_mock.get('interview_score', 0)}/{latest_mock.get('interview_total', 20)}",
                "totalPct": round(
                    ((latest_mock.get("aptitude_score", 0) + latest_mock.get("machine_score", 0) + latest_mock.get("interview_score", 0))
                     / max(1, (_tot(latest_mock, "aptitude_total", 30) + _tot(latest_mock, "machine_total", 20) + _tot(latest_mock, "interview_total", 20)))) * 100
                ),
            }
            if latest_mock
            else None
        )
        st_apps = [
            {
                "company": iv["company_name"],
                "role": iv["role_title"],
                "stage": iv["stage"],
                "driveDate": iv.get("drive_date"),
            }
            for iv in interviews
            if iv["student_id"] == s["id"]
        ]

        def _fmt_skill(sk: dict, label: str) -> dict:
            return {
                "name": sk["name"],
                "confidence": sk.get("confidence"),
                "source": sk.get("source"),
                "verifiedAt": sk.get("verified_at"),
                "categoryLabel": label,
            }

        consented.append(
            {
                **{k: v for k, v in s.items() if k not in ("consent_json", "target_roles_json")},
                "resumeAvailable": file_available(s.get("resume_file_url")) if str(s.get("resume_file_url") or "").startswith(("/api/files/", "/uploads/")) else bool(s.get("resume_file_url")),
                "graduationYear": s.get("batch_year"),
                "readinessExplanation": "Calculated from officer-verified skills, assessment scores, and verified project evidence.",
                "targetRoles": safe_json_parse(s.get("target_roles_json"), []),
                "verifiedSkills": [_fmt_skill(v, "Officer/Assessment Verified") for v in verified],
                "evidenceLinkedSkills": [_fmt_skill(v, "Evidence-linked (Pending Verification)") for v in ev_linked],
                "aiInferredSkills": [_fmt_skill(v, "AI-Inferred (Not Verified)") for v in ai_inferred],
                "selfDeclaredSkills": [_fmt_skill(v, "Self-Declared") for v in self_declared],
                "projects": projects,
                "assessmentSummary": assessment_summary,
                "placementHistory": st_apps,
                "matchReasons": [f"{v['name']} verified ({v['source']})" for v in verified[:3]],
            }
        )

    formatted_drives = [
        {
            **d,
            "computedStatus": _compute_drive_status(d),
            "mustHaveSkills": safe_json_parse(d.get("must_have_skills_json"), []),
        }
        for d in drives
    ]
    return {
        "drives": formatted_drives,
        "candidates": consented,
        "shortlist": [{**s, "matchReasons": safe_json_parse(s.get("match_reasons_json"), [])} for s in shortlist],
        "interviews": [iv for iv in interviews if iv.get("stage") in ("Shortlisted", "Interviewing", "Offered", "Joined", "Rejected")],
    }


@router.get("/recruiter/candidates/{student_id}/resume.pdf")
def download_recruiter_candidate_resume_pdf(
    student_id: int,
    current_user: dict = Depends(require_roles("recruiter", "tnp_officer", "college_admin")),
):
    from ..services.ai import build_candidate_resume_pdf, generate_resume_with_groq

    student = get_tenant_row(current_user, "student_profiles", student_id)
    if current_user["role"] == "recruiter":
        if not recruiter_visible(student.get("consent_json")):
            raise HTTPException(status_code=403, detail="Student has not consented to recruiter visibility.")

    user = query_one("SELECT id, name, email FROM users WHERE id = $1", [student["user_id"]]) or {"name": "Candidate", "email": ""}
    college = query_one("SELECT id, name, code FROM colleges WHERE id = $1", [student["college_id"]])
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student_id])
    evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1 AND nda_declared = FALSE", [student_id])

    gen = from_thread.run(
        partial(
            generate_resume_with_groq,
            student={**student, "collegeName": (college or {}).get("name")},
            user=user,
            skills=skills,
            evidence=evidence,
            draft_resume_text=student.get("resume_text"),
        )
    )
    pdf_bytes = build_candidate_resume_pdf(user=user, student=student, college=college, resume=gen["resume"])
    safe_fname = re.sub(r"[^A-Za-z0-9_-]+", "_", user.get("name") or "Candidate")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_fname}_CampusProof_Resume.pdf"'},
    )


@router.post("/recruiter/requirements", status_code=201)
def create_recruiter_req(body: Dict[str, Any], current_user: dict = Depends(require_roles("recruiter", "tnp_officer", "college_admin"))):
    from ..services import attestations as att
    college_id = resolve_college_id(current_user)
    company = str(body.get("companyName") or "").strip()
    role_title = str(body.get("roleTitle") or "").strip()
    if not (2 <= len(company) <= 120) or not (2 <= len(role_title) <= 120):
        raise HTTPException(status_code=400, detail="Company name and role title are required (2-120 characters).")
    try:
        package = float(body.get("packageLpa")) if body.get("packageLpa") not in (None, "") else None
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="packageLpa must be a number.")
    if package is not None and not 0 <= package <= 500:
        raise HTTPException(status_code=400, detail="packageLpa out of range.")
    drive_date = str(body.get("driveDate") or "").strip()[:10]
    try:
        datetime.strptime(drive_date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="driveDate is required, as a date like 2026-12-24.")
    for key in ("mustHaveSkills", "preferredSkills"):
        if body.get(key) is not None and not isinstance(body.get(key), list):
            raise HTTPException(status_code=400, detail=f"{key} must be a list.")
    row = query_one(
        """INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, package_lpa, location, status, must_have_skills_json, preferred_skills_json)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'pending_tnp',$8,$9) RETURNING *""",
        [college_id, current_user["id"], company, role_title, drive_date, package, str(body.get("location") or "").strip()[:120] or None,
         json.dumps([str(x)[:60] for x in (body.get("mustHaveSkills") or [])][:40]), json.dumps([str(x)[:60] for x in (body.get("preferredSkills") or [])][:40])],
    )
    _audit("DRIVE_REQUIREMENT_SUBMITTED", current_user, college_id, "drive", row["id"],
           {"company": row.get("company_name"), "role": row.get("role_title")})
    for o in query_all("SELECT id FROM users WHERE college_id = $1 AND role = 'tnp_officer' AND status = 'active'", [college_id]):
        att.notify_user(o["id"], college_id, f"New requirement to approve: {company}", f"{current_user['name']} submitted {role_title}.", "info")
    return {"drive": row, "message": "Submitted to T&P Officer for approval."}


@router.post("/recruiter/shortlist", status_code=201)
def add_shortlist(body: Dict[str, Any], current_user: dict = Depends(require_roles("recruiter", "tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    if body.get("studentId") is None:
        raise HTTPException(status_code=400, detail="studentId is required.")
    student = get_tenant_row(current_user, "student_profiles", body["studentId"])      # same college or 404
    if not recruiter_visible(student.get("consent_json")):
        raise HTTPException(status_code=403, detail="This student has not consented to recruiter visibility.")
    drive_id = None
    if body.get("driveId"):
        drive = get_tenant_row(current_user, "drives", body["driveId"])
        if drive.get("recruiter_id") != current_user["id"]:
            raise HTTPException(status_code=404, detail="Not found.")
        drive_id = drive["id"]
    dup = query_one("SELECT * FROM recruiter_shortlists WHERE recruiter_id = $1 AND student_id = $2 AND COALESCE(drive_id, 0) = COALESCE($3, 0)",
                    [current_user["id"], student["id"], drive_id])
    if dup:
        return dup
    import json as _json
    row = query_one("INSERT INTO recruiter_shortlists (recruiter_id, student_id, college_id, drive_id, match_reasons_json, status, notes) "
                    "VALUES ($1,$2,$3,$4,$5,'shortlisted',$6) RETURNING *",
                    [current_user["id"], student["id"], college_id, drive_id, _json.dumps(body.get("matchReasons") or []), body.get("notes") or ""])
    _audit("RECRUITER_SHORTLISTED", current_user, college_id, "student", student["id"], {"driveId": drive_id})
    return row


@router.post("/recruiter/interviews/{app_id}/feedback")
@transactional
def record_interview_feedback(app_id: int, body: Dict[str, Any],
                                    current_user: dict = Depends(require_roles("recruiter", "tnp_officer"))):
    app = get_tenant_row(current_user, "drive_applications", app_id)
    if current_user["role"] == "recruiter":
        drive = query_one("SELECT recruiter_id FROM drives WHERE id = $1", [app["drive_id"]])
        if not drive or drive.get("recruiter_id") != current_user["id"]:
            raise HTTPException(status_code=404, detail="Not found.")
    stage = body.get("stage") or None
    if stage is not None and stage not in STAGES:
        raise HTTPException(status_code=400, detail=f"stage must be one of: {', '.join(STAGES)}.")
    offer_status = body.get("offerStatus") or None
    if offer_status is not None and len(str(offer_status)) > 30:
        raise HTTPException(status_code=400, detail="Invalid offerStatus.")
    pkg = None
    if body.get("offerPackageLpa") not in (None, ""):
        try:
            pkg = float(body["offerPackageLpa"])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="offerPackageLpa must be a number.")
        if not 0 <= pkg <= 500:
            raise HTTPException(status_code=400, detail="offerPackageLpa out of range.")
    if current_user["role"] == "recruiter":
        sp = query_one("SELECT consent_json FROM student_profiles WHERE id = $1", [app["student_id"]]) or {}
        if not recruiter_visible(sp.get("consent_json")):
            raise HTTPException(status_code=403, detail="This student has withdrawn recruiter visibility, so their application can no longer be updated by a recruiter.")
    feedback_text = str(body.get("feedback") or "").strip() or None
    if feedback_text and len(feedback_text) > 2000:
        raise HTTPException(status_code=400, detail="feedback must be at most 2000 characters.")
    change_reason = None
    if stage is not None:
        from ..services.stage import check_transition
        drive_pkg = (query_one("SELECT package_lpa FROM drives WHERE id = $1", [app["drive_id"]]) or {}).get("package_lpa")
        change_reason = check_transition(app.get("stage"), stage, current_user["role"], body.get("reason"), feedback_text, bool(pkg or app.get("offer_package_lpa") or drive_pkg))
    query("""UPDATE drive_applications SET stage = COALESCE($1, stage), interview_feedback = COALESCE($2, interview_feedback),
             offer_package_lpa = COALESCE($3, offer_package_lpa), offer_status = COALESCE($4, offer_status),
             updated_at = CURRENT_TIMESTAMP
             WHERE id = $5 AND college_id = $6""",
          [stage, feedback_text, pkg, offer_status, app_id, app["college_id"]])
    from ..services.stage import apply_stage
    from ..services.student_portal import notify_application_change
    apply_stage(app, stage, current_user, pkg)
    notify_application_change(app, stage, f"Offer: {pkg} LPA." if pkg and stage in ("Offered", "Joined") else "")
    _audit("INTERVIEW_OUTCOME_RECORDED", current_user, app["college_id"], "drive_application", app_id,
           {"stage": stage, "previousStage": app.get("stage"), "offerStatus": offer_status, "offerPackageLpa": pkg, "driveId": app.get("drive_id"), "studentId": app.get("student_id"),
            **({"correctionReason": change_reason} if change_reason else {})})
    return {"message": "Interview feedback / offer outcome recorded."}


@router.get("/main-admin/workspace")
def main_admin_workspace(current_user: dict = Depends(require_roles("main_admin"))):
    colleges = query_all("SELECT * FROM colleges ORDER BY id ASC")
    college_kpis = [_compute_college_kpis(c["id"]) for c in colleges]
    users = query_all("SELECT u.id, u.name, u.email, u.role, u.college_id, u.department, u.status, u.mfa_enabled, u.created_at, c.code AS college_code FROM users u LEFT JOIN colleges c ON c.id = u.college_id WHERE u.status <> 'deleted' ORDER BY u.id DESC")
    open_tickets = query_one("SELECT COUNT(*) AS cnt FROM support_tickets WHERE status NOT IN ('resolved', 'closed')") or {}
    # Live health, connectors, tickets, audit and security each have their own endpoints (admin_routes / support_routes),
    # so this workspace carries only tenant and account data and never placeholder health values.
    return {
        "colleges": college_kpis,
        "users": users,
        "universities": query_all("SELECT id, name, code FROM universities ORDER BY id"),
        "openTicketCount": int(open_tickets.get("cnt") or 0),
    }


@router.post("/main-admin/colleges", status_code=201)
def create_college(body: Dict[str, Any], current_user: dict = Depends(require_roles("main_admin", "university_admin"))):
    name = (body.get("name") or "").strip()
    code = (body.get("code") or "").strip().upper()
    if not name or not code:
        raise HTTPException(status_code=400, detail="College name and code are required.")
    if not re.match(r"^[A-Z0-9_-]{2,20}$", code):
        raise HTTPException(status_code=400, detail="College code must be 2-20 letters, digits, '-' or '_'.")
    if query_one("SELECT id FROM colleges WHERE UPPER(code) = $1", [code]):
        raise HTTPException(status_code=409, detail=f"A college with code {code} already exists.")
    if current_user["role"] == "university_admin":
        university_id = current_user.get("universityId")          # never another university's
    else:
        requested = body.get("universityId")
        uni = query_one("SELECT id FROM universities WHERE id = $1", [int(requested)]) if requested else \
            query_one("SELECT id FROM universities ORDER BY id ASC LIMIT 1")
        if not uni:
            raise HTTPException(status_code=400, detail="University not found.")
        university_id = uni["id"]
    from ..services import tenancy
    blocked = tenancy.outside_silo(university_id)
    if blocked:
        raise HTTPException(status_code=409, detail=blocked)
    col = query_one(
        "INSERT INTO colleges (university_id, name, code, city, tier, status) VALUES ($1,$2,$3,$4,$5,'active') RETURNING *",
        [university_id, name, code, body.get("city") or "Mumbai", body.get("tier") or "Tier-1"],
    )
    query("INSERT INTO departments (college_id, name, code, hod_name) VALUES ($1,$2,$3,$4)", [col["id"], "Computer Science & Engineering", "CSE", "TBD"])
    _audit("COLLEGE_CREATED", current_user, col["id"], "college", col["id"], {"name": name, "code": code, "universityId": university_id})
    return col


def _pct(value):
    return "n/a" if value is None else f"{value}%"


def _audit(action, user, college_id, target_type, target_id, details=None):
    sid = (details or {}).get("studentId")
    log_audit(action, college_id=college_id, actor_id=user["id"], actor_name=user["name"], actor_role=user["role"],
              target_type=target_type, target_id=str(target_id), details=details or {},
              student_id=sid if isinstance(sid, int) else None)
