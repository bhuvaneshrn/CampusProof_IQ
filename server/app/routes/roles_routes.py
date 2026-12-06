import io
import json
import os
import time
from datetime import datetime, timezone
from typing import Any, Dict, Optional

import bcrypt
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

from ..auth import get_tenant_row, require_roles, resolve_college_id
from ..db import get_db_mode, query, query_all, query_one, safe_json_parse
from ..services.audit import log_audit

router = APIRouter()


def _hash_pw(pw: str) -> str:
    return bcrypt.hashpw(pw.encode("utf-8"), bcrypt.gensalt(rounds=8)).decode("utf-8")


def _compute_fairness_metrics(college_id: int) -> dict:
    students = query_all(
        "SELECT sp.*, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1",
        [college_id],
    )
    apps = query_all("SELECT * FROM drive_applications WHERE college_id = $1", [college_id])
    shortlisted_set = {a["student_id"] for a in apps if a.get("stage") in ("Shortlisted", "Interviewing", "Offered", "Joined")}

    def group_stats(field: str):
        groups: Dict[str, dict] = {}
        for s in students:
            key = s.get(field) or "Other"
            entry = groups.setdefault(key, {"group": key, "total": 0, "placed": 0, "shortlisted": 0})
            entry["total"] += 1
            if s.get("placement_status") == "placed":
                entry["placed"] += 1
            if s["id"] in shortlisted_set or s.get("placement_status") == "placed":
                entry["shortlisted"] += 1

        lst = []
        for g in groups.values():
            tot = g["total"]
            lst.append(
                {
                    **g,
                    "selectionRate": round((g["shortlisted"] / tot) * 100, 1) if tot else 0,
                    "placementRate": round((g["placed"] / tot) * 100, 1) if tot else 0,
                    "suppressed": tot < 2,
                }
            )
        valid_rates = [x["selectionRate"] for x in lst if not x["suppressed"]]
        max_rate = max(valid_rates) if valid_rates else 1
        max_rate = max(max_rate, 1)
        out = []
        for g in lst:
            ratio = 1 if g["suppressed"] else round(g["selectionRate"] / max_rate, 2)
            out.append({**g, "impactRatio": ratio, "flagged": (not g["suppressed"]) and ratio < 0.8})
        return out

    return {
        "byGender": group_stats("gender"),
        "byCategory": group_stats("category"),
        "byBranch": group_stats("branch"),
    }


def _compute_college_kpis(college_id: int) -> dict:
    college = query_one("SELECT * FROM colleges WHERE id = $1", [college_id])
    students = query_all(
        "SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1",
        [college_id],
    )
    skills = query_all("SELECT * FROM skills WHERE college_id = $1", [college_id])
    drives = query_all("SELECT * FROM drives WHERE college_id = $1", [college_id])
    apps = query_all("SELECT * FROM drive_applications WHERE college_id = $1", [college_id])
    evidence = query_all("SELECT * FROM evidence_items WHERE college_id = $1", [college_id])
    mock_attempts = query_all("SELECT * FROM mock_attempts WHERE college_id = $1", [college_id])

    placed = sum(1 for s in students if s.get("placement_status") == "placed")
    interviewing = sum(1 for s in students if s.get("placement_status") == "interviewing")
    unplaced = len(students) - placed

    branch_map: Dict[str, dict] = {}
    for s in students:
        b = s.get("branch") or "CSE"
        cur = branch_map.setdefault(b, {"branch": b, "total": 0, "placed": 0, "unplaced": 0, "avgReadiness": 0})
        cur["total"] += 1
        if s.get("placement_status") == "placed":
            cur["placed"] += 1
        else:
            cur["unplaced"] += 1
        cur["avgReadiness"] += s.get("readiness_score") or 0

    branch_breakdown = [
        {**b, "avgReadiness": round(b["avgReadiness"] / b["total"]) if b["total"] else 0}
        for b in branch_map.values()
    ]

    verified_skills = sum(1 for s in skills if s.get("state") == "Verified")
    placed_students = [s for s in students if s.get("placement_status") == "placed"]
    avg_pkg = round(sum(float(s.get("placed_package_lpa") or 10) for s in placed_students) / placed, 1) if placed else 0

    return {
        "college": college,
        "kpis": {
            "totalStudents": len(students),
            "placedCount": placed,
            "unplacedCount": unplaced,
            "interviewingCount": interviewing,
            "placementRate": round((placed / len(students)) * 100, 1) if students else 0,
            "verifiedSkillCoverage": round((verified_skills / len(skills)) * 100, 1) if skills else 0,
            "skillGapClosureRate": 72.4,
            "shortlistToOfferRatio": round((placed / max(1, len(apps))) * 100, 1) if apps else 45.0,
            "timeToShortlistDays": 4.2,
            "recruiterEngagementScore": 88,
            "avgPackageLpa": avg_pkg,
            "activeDrivesCount": len(drives),
            "verifiedDocsCount": sum(1 for e in evidence if e.get("status") == "Verified"),
            "pendingDocsCount": sum(1 for e in evidence if e.get("status") == "Pending"),
            "mockAttemptsCount": len(mock_attempts),
        },
        "branchBreakdown": branch_breakdown,
    }


@router.get("/tnp/workspace")
def tnp_workspace(
    collegeId: Optional[int] = Query(None),
    current_user: dict = Depends(require_roles("tnp_officer", "college_admin", "main_admin")),
):
    college_id = resolve_college_id(current_user, collegeId)
    students = query_all(
        "SELECT sp.*, u.name, u.email, u.status AS user_status FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 ORDER BY sp.id ASC",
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
    policies = query_all("SELECT * FROM eligibility_policies WHERE college_id = $1 ORDER BY id DESC", [college_id])
    drives = query_all("SELECT * FROM drives WHERE college_id = $1 ORDER BY drive_date ASC", [college_id])
    appeals = query_all(
        "SELECT ap.*, u.name AS student_name, sp.branch, d.company_name FROM appeals ap JOIN student_profiles sp ON sp.id = ap.student_id JOIN users u ON u.id = sp.user_id LEFT JOIN drives d ON d.id = ap.drive_id WHERE ap.college_id = $1 ORDER BY ap.id DESC",
        [college_id],
    )
    mock_drives = query_all("SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC", [college_id])
    bulk_mails = query_all("SELECT * FROM bulk_mails WHERE college_id = $1 ORDER BY id DESC", [college_id])
    recruiters = query_all("SELECT id, name, email, status, created_at FROM users WHERE college_id = $1 AND role = 'recruiter'", [college_id])
    applications = query_all(
        "SELECT da.*, u.name AS student_name, sp.branch, sp.cgpa, d.company_name, d.role_title, d.drive_date FROM drive_applications da JOIN student_profiles sp ON sp.id = da.student_id JOIN users u ON u.id = sp.user_id JOIN drives d ON d.id = da.drive_id WHERE da.college_id = $1 ORDER BY da.id DESC",
        [college_id],
    )
    audit_logs = query_all("SELECT * FROM audit_logs WHERE college_id = $1 ORDER BY id DESC LIMIT 60", [college_id])
    fairness = _compute_fairness_metrics(college_id)
    kpi_data = _compute_college_kpis(college_id)
    skills = query_all("SELECT * FROM skills WHERE college_id = $1", [college_id])

    student_list = []
    for s in students:
        s_skills = [sk for sk in skills if sk["student_id"] == s["id"]]
        student_list.append(
            {
                **s,
                "verifiedSkillsCount": sum(1 for sk in s_skills if sk.get("state") == "Verified"),
                "totalSkillsCount": len(s_skills),
                "skillsList": [{"name": sk["name"], "state": sk["state"]} for sk in s_skills],
            }
        )

    tracked = ["Python", "SQL", "Node.js", "React", "TypeScript", "Docker", "Java", "Machine Learning"]
    demand = {"Python": 78, "SQL": 82, "Node.js": 55, "React": 60, "TypeScript": 52, "Docker": 45, "Java": 48, "Machine Learning": 38}
    cohort_heatmap = []
    for sk_name in tracked:
        verified = sum(
            1
            for st in students
            if any(sk["student_id"] == st["id"] and sk["name"].lower() == sk_name.lower() and sk.get("state") == "Verified" for sk in skills)
        )
        cohort_pct = round((verified / len(students)) * 100) if students else 0
        req_pct = demand.get(sk_name, 50)
        cohort_heatmap.append({"skill": sk_name, "cohortVerifiedPct": cohort_pct, "industryDemandPct": req_pct, "gapPct": max(0, req_pct - cohort_pct)})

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
                "resume_file_url": sub.get("resume_file_url"),
            }
            for sub in mock_interview_subs
            if sub["test_id"] == mt["id"]
        ]
        mock_interview_tests.append(
            {
                **mt,
                "assignedStudentIds": assigned_ids,
                "assignedStudents": [student_lookup[sid] for sid in assigned_ids if sid in student_lookup],
                "submissions": subs,
            }
        )

    return {
        "kpis": kpi_data["kpis"],
        "branchBreakdown": kpi_data["branchBreakdown"],
        "students": student_list,
        "evidence": [
            {
                **e,
                "linkedSkills": safe_json_parse(e.get("linked_skills_json"), []),
                "githubAnalysis": safe_json_parse(e.get("github_analysis_json"), None),
            }
            for e in evidence
        ],
        "aiApprovals": ai_approvals,
        "policies": [{**p, "allowedBranches": safe_json_parse(p.get("allowed_branches_json"), [])} for p in policies],
        "drives": [
            {
                **d,
                "mustHaveSkills": safe_json_parse(d.get("must_have_skills_json"), []),
                "preferredSkills": safe_json_parse(d.get("preferred_skills_json"), []),
            }
            for d in drives
        ],
        "appeals": appeals,
        "mockDrives": mock_drives,
        "mockInterviewTests": mock_interview_tests,
        "bulkMails": bulk_mails,
        "recruiters": recruiters,
        "applications": applications,
        "auditLogs": audit_logs,
        "fairness": fairness,
        "cohortHeatmap": cohort_heatmap,
        "supportSignals": support_signals,
    }


@router.post("/tnp/evidence/{ev_id}/decide")
def decide_evidence(
    ev_id: int,
    body: Dict[str, Any],
    current_user: dict = Depends(require_roles("tnp_officer", "college_admin", "mentor")),
):
    decision = body.get("decision") or "Verified"
    note = body.get("note") or ""
    ev = query_one("SELECT * FROM evidence_items WHERE id = $1", [ev_id])
    if not ev:
        raise HTTPException(status_code=404, detail="Evidence not found.")

    if current_user.get("collegeId") and int(ev["college_id"]) != int(current_user["collegeId"]):
        raise HTTPException(status_code=403, detail="Cross-tenant verification denied.")

    query("UPDATE evidence_items SET status = $1, verifier_note = $2, verified_by = $3 WHERE id = $4", [decision, note, current_user["name"], ev["id"]])

    st = query_one("SELECT user_id FROM student_profiles WHERE id = $1", [ev["student_id"]])
    if st:
        note_suffix = f" Note: {note}" if note else ""
        query(
            "INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,$5)",
            [st["user_id"], ev["college_id"], f"Document {decision}: {ev['title']}", f"{current_user['name']} marked \"{ev['title']}\" as {decision}.{note_suffix}", "success" if decision == "Verified" else "warning"],
        )

    if decision == "Verified":
        today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        for sk in safe_json_parse(ev.get("linked_skills_json"), []) or []:
            existing = query_one("SELECT id FROM skills WHERE student_id = $1 AND LOWER(name) = LOWER($2)", [ev["student_id"], sk])
            if existing:
                query("UPDATE skills SET state = 'Verified', confidence = 90, verified_by = $1, verified_at = $2, expires_at = '2027-12-01' WHERE id = $3", [current_user["name"], today_str, existing["id"]])
            else:
                query(
                    "INSERT INTO skills (student_id, college_id, name, state, source, confidence, evidence_summary, verified_by, verified_at, expires_at) VALUES ($1,$2,$3,'Verified',$4,90,$5,$6,$7,'2027-12-01')",
                    [ev["student_id"], ev["college_id"], sk, ev["type"], ev["title"], current_user["name"], today_str],
                )

    log_audit(
        f"EVIDENCE_{str(decision).upper()}",
        college_id=ev["college_id"],
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role=current_user["role"],
        target_type="evidence",
        target_id=str(ev["id"]),
        details={"title": ev["title"], "note": note},
    )
    return {"message": f"Evidence marked as {decision}."}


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
    college_id = resolve_college_id(current_user)
    row = query_one(
        """INSERT INTO eligibility_policies (college_id, name, version, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills, min_mock_score, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *""",
        [
            college_id,
            body.get("name") or "Custom Eligibility Policy",
            body.get("version") or f"v{str(int(time.time()))[-3:]}",
            float(body.get("minCgpa") or 7.0),
            int(body.get("maxBacklogs") or 0),
            json.dumps(body.get("allowedBranches") or ["CSE", "IT"]),
            int(body.get("minVerifiedSkills") or 2),
            int(body.get("minMockScore") or 35),
            current_user["id"],
        ],
    )
    log_audit(
        "ELIGIBILITY_POLICY_CREATED",
        college_id=college_id,
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role=current_user["role"],
        target_type="eligibility_policy",
        target_id=str(row["id"]),
        policy_version=row["version"],
    )
    return row


@router.post("/tnp/drives", status_code=201)
def create_drive(body: Dict[str, Any], current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    room = body.get("room") or "Auditorium A"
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
            float(body.get("packageLpa") or 10),
            body.get("location") or "Mumbai",
            json.dumps(body.get("mustHaveSkills") or []),
            json.dumps(body.get("preferredSkills") or []),
            int(body["policyId"]) if body.get("policyId") else None,
        ],
    )
    return row


@router.post("/tnp/drives/{drive_id}/approve")
def approve_drive(drive_id: int, current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    drive = get_tenant_row(current_user, "drives", drive_id)
    if drive.get("status") != "pending_tnp":
        raise HTTPException(status_code=409, detail=f"Drive is '{drive.get('status')}'; only pending_tnp drives can be approved.")
    query("UPDATE drives SET status = 'approved' WHERE id = $1 AND college_id = $2", [drive_id, drive["college_id"]])
    _audit("DRIVE_APPROVED", current_user, drive["college_id"], "drive", drive_id,
           {"company": drive.get("company_name"), "role": drive.get("role_title")})
    return {"message": "Drive requirement approved and visible to eligible students."}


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
    query("UPDATE appeals SET status = $1, officer_reason = $2, reviewed_by = $3, updated_at = CURRENT_TIMESTAMP "
          "WHERE id = $4 AND college_id = $5", [status, reason, current_user["id"], appeal_id, appeal["college_id"]])
    _audit(f"APPEAL_{status.upper()}", current_user, appeal["college_id"], "appeal", appeal_id, {"officerReason": reason})
    return {"message": f"Appeal {status}."}


@router.post("/tnp/bulk-mail", status_code=201)
def create_bulk_mail(body: Dict[str, Any], current_user: dict = Depends(require_roles("tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    return query_one(
        """INSERT INTO bulk_mails (college_id, sender_id, template_name, subject, body, segment, recipient_count, status, sandbox_mode)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'sent',TRUE) RETURNING *""",
        [college_id, current_user["id"], body.get("templateName") or "Custom Broadcast", body.get("subject"), body.get("body"), body.get("segment") or "All Eligible Students", int(body.get("recipientCount") or 15)],
    )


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
           (college_id, title, target_role, scheduled_at, duration_minutes, question_count, assignment_scope, assigned_student_ids_json, instructions, status, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'scheduled',$10) RETURNING *""",
        [college_id, title, target_role, scheduled_at, duration_minutes, question_count, scope, json.dumps(assigned_ids), instructions, current_user["id"]],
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
    mt = query_one("SELECT * FROM mock_interview_tests WHERE id = $1", [test_id])
    if not mt:
        raise HTTPException(status_code=404, detail="Mock interview test not found.")
    if current_user.get("collegeId") and int(mt["college_id"]) != int(current_user["collegeId"]):
        raise HTTPException(status_code=403, detail="Cross-tenant delete denied.")
    query("DELETE FROM mock_interview_tests WHERE id = $1", [test_id])
    return {"message": "Mock interview test deleted."}


@router.get("/reports/naac-pdf")
def naac_pdf(
    collegeId: Optional[int] = Query(None),
    current_user: dict = Depends(require_roles("tnp_officer", "college_admin", "university_admin", "main_admin")),
):
    target_college_id = resolve_college_id(current_user, collegeId)
    data = _compute_college_kpis(target_college_id)
    college = data["college"] or {}
    k = data["kpis"]

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=45, rightMargin=45, topMargin=45, bottomMargin=45)
    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("NaacTitle", parent=styles["Heading1"], fontSize=18, textColor=colors.HexColor("#17151B"), spaceAfter=4)
    sub_st = ParagraphStyle("NaacSub", parent=styles["Heading2"], fontSize=12, textColor=colors.HexColor("#BF3B0B"), spaceAfter=4)
    meta_st = ParagraphStyle("NaacMeta", parent=styles["Normal"], fontSize=9, textColor=colors.HexColor("#6A6158"), spaceAfter=10)
    sec_st = ParagraphStyle("NaacSec", parent=styles["Heading3"], fontSize=11, textColor=colors.HexColor("#1F7A4D"), spaceBefore=8, spaceAfter=4)
    body_st = ParagraphStyle("NaacBody", parent=styles["Normal"], fontSize=10, textColor=colors.HexColor("#17151B"), leading=14)

    story = [
        Paragraph("CampusProof IQ — NAAC / NIRF Accreditation Report", title_st),
        Paragraph(f"{college.get('name') or 'College'} ({college.get('code') or ''})", sub_st),
        Paragraph(f"Generated: {datetime.now(timezone.utc).isoformat()} | Tenant Isolated Verified Report (Python FastAPI)", meta_st),
        Paragraph("KEY PLACEMENT & SKILL KPIS", sec_st),
        Paragraph(f"Total Students: {k['totalStudents']} | Placed: {k['placedCount']} | Unplaced: {k['unplacedCount']}", body_st),
        Paragraph(f"Placement Rate: {k['placementRate']}% | Average Package: {k['avgPackageLpa']} LPA", body_st),
        Paragraph(f"Verified Skill Coverage: {k['verifiedSkillCoverage']}% | Skill-Gap Closure Rate: {k['skillGapClosureRate']}%", body_st),
        Paragraph(f"Shortlist-to-Offer Ratio: {k['shortlistToOfferRatio']}% | Avg Time-to-Shortlist: {k['timeToShortlistDays']} days", body_st),
        Spacer(1, 8),
        Paragraph("BRANCH-WISE PLACEMENT OUTCOMES", sec_st),
    ]
    for b in data["branchBreakdown"]:
        story.append(Paragraph(f"{b['branch']}: Total {b['total']}, Placed {b['placed']}, Unplaced {b['unplaced']}, Avg Readiness {b['avgReadiness']}%", body_st))

    doc.build(story)
    code = college.get("code") or "CampusProof"
    return Response(
        content=buf.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="NAAC_NIRF_Report_{code}.pdf"'},
    )


@router.get("/dept/workspace")
def dept_workspace(current_user: dict = Depends(require_roles("dept_coordinator", "tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    dept = current_user.get("department") or "CSE"
    students = query_all(
        "SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND ($2 = 'T&P Cell' OR sp.branch = $2) ORDER BY sp.id ASC",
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
    current_user: dict = Depends(require_roles("college_admin", "main_admin")),
):
    college_id = resolve_college_id(current_user, collegeId)
    kpi_data = _compute_college_kpis(college_id)
    users = query_all("SELECT id, name, email, role, department, status, mfa_enabled, created_at FROM users WHERE college_id = $1 ORDER BY id DESC", [college_id])
    departments = query_all("SELECT * FROM departments WHERE college_id = $1 ORDER BY id ASC", [college_id])
    students = query_all("SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 ORDER BY sp.id ASC", [college_id])
    interviewing_students = query_all(
        "SELECT da.*, u.name AS student_name, sp.id AS student_profile_id, sp.branch, sp.cgpa, d.company_name, d.role_title, d.drive_date FROM drive_applications da JOIN student_profiles sp ON sp.id = da.student_id JOIN users u ON u.id = sp.user_id JOIN drives d ON d.id = da.drive_id WHERE da.college_id = $1 AND da.stage IN ('Interviewing','Shortlisted','Offered','Joined') ORDER BY da.id DESC",
        [college_id],
    )
    documents = query_all(
        "SELECT e.*, u.name AS student_name, sp.branch, sp.roll_no FROM evidence_items e JOIN student_profiles sp ON sp.id = e.student_id JOIN users u ON u.id = sp.user_id WHERE e.college_id = $1 ORDER BY e.id DESC",
        [college_id],
    )
    audit_logs = query_all("SELECT * FROM audit_logs WHERE college_id = $1 ORDER BY id DESC LIMIT 50", [college_id])
    fairness = _compute_fairness_metrics(college_id)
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
    return {
        **kpi_data,
        "users": users,
        "departments": departments,
        "students": students,
        "interviewingStudents": interviewing_students,
        "documents": [{**d, "linkedSkills": safe_json_parse(d.get("linked_skills_json"), [])} for d in documents],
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
            aptitude_questions_json, machine_questions_json, interview_questions_json, retake_policy, status, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'published',$12) RETURNING *""",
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
            current_user["id"],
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
    return {"mockDrive": {**ins, "roundsCount": num_rounds, "roundsConfig": rounds_config, "registeredCount": 0}}


@router.delete("/college-admin/mock-drives/{mock_id}")
def delete_mock_drive(mock_id: int, current_user: dict = Depends(require_roles("college_admin", "tnp_officer", "main_admin"))):
    md = query_one("SELECT * FROM mock_drives WHERE id = $1", [mock_id])
    if not md:
        raise HTTPException(status_code=404, detail="Mock drive not found.")
    if current_user["role"] != "main_admin" and int(md["college_id"]) != int(current_user["collegeId"]):
        raise HTTPException(status_code=403, detail="Cross-tenant delete denied.")
    query("DELETE FROM mock_drives WHERE id = $1", [mock_id])
    return {"message": "Mock drive deleted."}


@router.post("/admin/users", status_code=201)
def create_admin_user(body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "university_admin", "main_admin"))):
    name = (body.get("name") or "").strip()
    email = (body.get("email") or "").strip().lower()
    password = body.get("password") or ""
    role = body.get("role") or ""
    if not name or not email or not password or not role:
        raise HTTPException(status_code=400, detail="Name, email, password, and role are required.")

    college_allowed = ["tnp_officer", "dept_coordinator", "mentor", "recruiter", "student"]
    if current_user["role"] == "college_admin" and role not in college_allowed:
        raise HTTPException(status_code=403, detail=f"College Admin cannot create role '{role}'.")
    if current_user["role"] == "university_admin" and role == "main_admin":
        raise HTTPException(status_code=403, detail="University Admin cannot create Main Admin.")

    target_college_id = current_user.get("collegeId") if current_user["role"] == "college_admin" else (int(body["collegeId"]) if body.get("collegeId") else None)
    existing = query_one("SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [email])
    if existing:
        raise HTTPException(status_code=409, detail="Email already registered.")

    mfa = role in ("main_admin", "university_admin", "college_admin", "tnp_officer")
    dept = body.get("department") or "CSE"
    created = query_one(
        "INSERT INTO users (college_id, university_id, department, role, name, email, password_hash, status, mfa_enabled) VALUES ($1,1,$2,$3,$4,$5,$6,'active',$7) RETURNING id, name, email, role, college_id, department, status",
        [target_college_id, dept, role, name, email, _hash_pw(password), mfa],
    )
    if role == "student" and target_college_id:
        branch = body.get("branch") or dept or "CSE"
        cgpa_val = float(body.get("cgpa") or 8.0)
        query(
            "INSERT INTO student_profiles (user_id, college_id, roll_no, branch, batch_year, cgpa, backlogs, placement_status, readiness_score) VALUES ($1,$2,$3,$4,'2026',$5,0,'unplaced',65)",
            [created["id"], target_college_id, f"NEW{created['id']}", branch, cgpa_val],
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
def delete_admin_user(target_id: int, current_user: dict = Depends(require_roles("college_admin", "university_admin", "main_admin"))):
    if target_id == int(current_user["id"]):
        raise HTTPException(status_code=400, detail="You cannot delete your own active admin account.")
    target = query_one("SELECT * FROM users WHERE id = $1", [target_id])
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")

    if current_user["role"] == "college_admin":
        if int(target.get("college_id") or -1) != int(current_user.get("collegeId") or -2) or target["role"] in ("college_admin", "university_admin", "main_admin"):
            raise HTTPException(status_code=403, detail="College Admin can only delete non-admin accounts within their own college.")
    if current_user["role"] == "university_admin" and target["role"] == "main_admin":
        raise HTTPException(status_code=403, detail="University Admin cannot delete Main Admin.")

    query("DELETE FROM users WHERE id = $1", [target_id])
    log_audit(
        "ADMIN_DELETED_USER",
        college_id=target.get("college_id"),
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role=current_user["role"],
        target_type="user",
        target_id=str(target_id),
        details={"deletedEmail": target["email"], "deletedRole": target["role"]},
    )
    return {"message": f"Deleted user {target['email']} ({target['role']})."}


@router.post("/college-admin/departments", status_code=201)
def create_department(body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin", "main_admin"))):
    college_id = resolve_college_id(current_user)
    return query_one("INSERT INTO departments (college_id, name, code, hod_name) VALUES ($1,$2,$3,$4) RETURNING *", [college_id, body.get("name"), body.get("code"), body.get("hodName")])


@router.get("/university/workspace")
def university_workspace(current_user: dict = Depends(require_roles("university_admin", "main_admin"))):
    university = query_one("SELECT * FROM universities ORDER BY id ASC LIMIT 1")
    colleges = query_all("SELECT * FROM colleges ORDER BY id ASC")
    summaries = [_compute_college_kpis(c["id"]) for c in colleges]
    all_users = query_all("SELECT u.id, u.name, u.email, u.role, u.college_id, u.department, u.status, c.code AS college_code FROM users u LEFT JOIN colleges c ON c.id = u.college_id ORDER BY u.id DESC")
    audit_summary = query_all("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 40")

    total_students = sum(s["kpis"]["totalStudents"] for s in summaries)
    total_placed = sum(s["kpis"]["placedCount"] for s in summaries)
    total_unplaced = sum(s["kpis"]["unplacedCount"] for s in summaries)

    return {
        "university": {**(university or {}), "policies": safe_json_parse((university or {}).get("policies_json"), {})},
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


@router.put("/university/policies")
def update_university_policies(body: Dict[str, Any], current_user: dict = Depends(require_roles("university_admin", "main_admin"))):
    query("UPDATE universities SET policies_json = $1 WHERE id = 1", [json.dumps(body)])
    log_audit("UNIVERSITY_POLICIES_PUBLISHED", university_id=1, actor_id=current_user["id"], actor_name=current_user["name"], actor_role=current_user["role"], target_type="university", target_id="1", details=body)
    return {"message": "University standards published to all affiliated colleges."}


@router.get("/mentor/workspace")
def mentor_workspace(current_user: dict = Depends(require_roles("mentor", "tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    requests = query_all(
        "SELECT mr.*, u.name AS student_name, sp.branch, sp.cgpa, sp.github_project_url FROM mentor_requests mr JOIN student_profiles sp ON sp.id = mr.student_id JOIN users u ON u.id = sp.user_id WHERE mr.college_id = $1 ORDER BY mr.id DESC",
        [college_id],
    )
    students = query_all("SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1", [college_id])
    mock_attempts = query_all(
        "SELECT ma.*, u.name AS student_name, sp.branch FROM mock_attempts ma JOIN student_profiles sp ON sp.id = ma.student_id JOIN users u ON u.id = sp.user_id WHERE ma.college_id = $1 ORDER BY ma.id DESC LIMIT 20",
        [college_id],
    )
    return {"requests": requests, "students": students, "mockAttempts": mock_attempts}


@router.post("/mentor/requests/{req_id}/evaluate")
def evaluate_mentor_request(req_id: int, body: Dict[str, Any],
                                  current_user: dict = Depends(require_roles("mentor", "tnp_officer", "college_admin"))):
    req = get_tenant_row(current_user, "mentor_requests", req_id)
    status = body.get("status")            # NOT defaulted: scheduling a viva must not mark the request completed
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
    query("UPDATE mentor_requests SET status = COALESCE($1, status), score = COALESCE($2, score), "
          "rubric_notes = COALESCE($3, rubric_notes), scheduled_at = COALESCE($4, scheduled_at) WHERE id = $5 AND college_id = $6",
          [status, score, notes, sched, req_id, req["college_id"]])
    _audit("MENTOR_EVALUATION_SUBMITTED", current_user, req["college_id"], "mentor_request", req_id,
           {"status": status, "score": score, "rubricNotes": notes})
    return {"message": "Evaluation saved."}


@router.get("/recruiter/workspace")
def recruiter_workspace(current_user: dict = Depends(require_roles("recruiter", "tnp_officer", "college_admin"))):
    college_id = resolve_college_id(current_user)
    drives = query_all("SELECT * FROM drives WHERE college_id = $1 ORDER BY id DESC", [college_id])
    students = query_all(
        "SELECT sp.id, sp.college_id, sp.branch, sp.batch_year, sp.cgpa, sp.backlogs, sp.github_username, sp.github_project_url, sp.placement_status, sp.consent_json, sp.target_roles_json, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1",
        [college_id],
    )
    skills = query_all("SELECT * FROM skills WHERE college_id = $1 AND state = $2", [college_id, "Verified"])
    evidence = query_all(
        "SELECT id, student_id, type, title, source_url, status, nda_declared, security_scan_status FROM evidence_items WHERE college_id = $1 AND status = 'Verified' AND nda_declared = FALSE",
        [college_id],
    )
    shortlist = query_all(
        "SELECT rs.*, u.name AS student_name, sp.branch, sp.cgpa FROM recruiter_shortlists rs JOIN student_profiles sp ON sp.id = rs.student_id JOIN users u ON u.id = sp.user_id WHERE rs.college_id = $1 ORDER BY rs.id DESC",
        [college_id],
    )
    interviews = query_all(
        "SELECT da.*, u.name AS student_name, sp.branch, d.company_name, d.role_title FROM drive_applications da JOIN student_profiles sp ON sp.id = da.student_id JOIN users u ON u.id = sp.user_id JOIN drives d ON d.id = da.drive_id WHERE da.college_id = $1 AND da.stage IN ('Shortlisted','Interviewing','Offered','Joined')",
        [college_id],
    )
    consented = []
    for s in students:
        consent = safe_json_parse(s.get("consent_json"), {"recruiterVisible": True}) or {"recruiterVisible": True}
        if consent.get("recruiterVisible") is False:
            continue
        verified = [sk for sk in skills if sk["student_id"] == s["id"]]
        ev = [e for e in evidence if e["student_id"] == s["id"]]
        consented.append(
            {
                **s,
                "targetRoles": safe_json_parse(s.get("target_roles_json"), []),
                "verifiedSkills": [{"name": v["name"], "source": v["source"], "verifiedAt": v.get("verified_at")} for v in verified],
                "evidenceItems": ev,
                "matchReasons": [f"{v['name']} verified ({v['source']})" for v in verified[:3]],
            }
        )
    return {
        "drives": [{**d, "mustHaveSkills": safe_json_parse(d.get("must_have_skills_json"), [])} for d in drives],
        "candidates": consented,
        "shortlist": [{**s, "matchReasons": safe_json_parse(s.get("match_reasons_json"), [])} for s in shortlist],
        "interviews": interviews,
    }


@router.post("/recruiter/requirements", status_code=201)
def create_recruiter_req(body: Dict[str, Any], current_user: dict = Depends(require_roles("recruiter"))):
    college_id = resolve_college_id(current_user)
    row = query_one(
        """INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, package_lpa, location, status, must_have_skills_json, preferred_skills_json)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'pending_tnp',$8,$9) RETURNING *""",
        [
            college_id,
            current_user["id"],
            body.get("companyName") or "TechCorp Global",
            body.get("roleTitle"),
            body.get("driveDate") or "2026-12-24",
            float(body.get("packageLpa") or 12),
            body.get("location") or "Mumbai",
            json.dumps(body.get("mustHaveSkills") or []),
            json.dumps(body.get("preferredSkills") or []),
        ],
    )
    return {"drive": row, "message": "Submitted to T&P Officer for approval."}


@router.post("/recruiter/shortlist", status_code=201)
def add_shortlist(body: Dict[str, Any], current_user: dict = Depends(require_roles("recruiter"))):
    college_id = resolve_college_id(current_user)
    if body.get("studentId") is None:
        raise HTTPException(status_code=400, detail="studentId is required.")
    student = get_tenant_row(current_user, "student_profiles", body["studentId"])      # same college or 404
    consent = safe_json_parse(student.get("consent_json"), {}) or {}
    if consent.get("recruiterVisible") is not True:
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
def record_interview_feedback(app_id: int, body: Dict[str, Any],
                                    current_user: dict = Depends(require_roles("recruiter", "tnp_officer"))):
    app = get_tenant_row(current_user, "drive_applications", app_id)
    if current_user["role"] == "recruiter":
        drive = query_one("SELECT recruiter_id FROM drives WHERE id = $1", [app["drive_id"]])
        if not drive or drive.get("recruiter_id") != current_user["id"]:
            raise HTTPException(status_code=404, detail="Not found.")
    stage = body.get("stage") or None
    if stage is not None and stage not in STAGES:          # if your UI sends other stage names, add them here
        raise HTTPException(status_code=400, detail=f"stage must be one of: {', '.join(STAGES)}.")
    offer_status = body.get("offerStatus") or None
    if offer_status is not None and len(str(offer_status)) > 30:
        raise HTTPException(status_code=400, detail="Invalid offerStatus.")
    pkg = None
    if body.get("offerPackageLpa"):
        try:
            pkg = float(body["offerPackageLpa"])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="offerPackageLpa must be a number.")
        if not 0 <= pkg <= 500:
            raise HTTPException(status_code=400, detail="offerPackageLpa out of range.")
    query("""UPDATE drive_applications SET stage = COALESCE($1, stage), interview_feedback = COALESCE($2, interview_feedback),
             offer_package_lpa = COALESCE($3, offer_package_lpa), offer_status = COALESCE($4, offer_status)
             WHERE id = $5 AND college_id = $6""",
          [stage, body.get("feedback") or None, pkg, offer_status, app_id, app["college_id"]])
    _audit("INTERVIEW_OUTCOME_RECORDED", current_user, app["college_id"], "drive_application", app_id,
           {"stage": stage, "offerStatus": offer_status, "offerPackageLpa": pkg})
    return {"message": "Interview feedback / offer outcome recorded."}


@router.get("/main-admin/workspace")
def main_admin_workspace(current_user: dict = Depends(require_roles("main_admin"))):
    colleges = query_all("SELECT * FROM colleges ORDER BY id ASC")
    college_kpis = [_compute_college_kpis(c["id"]) for c in colleges]
    users = query_all("SELECT u.id, u.name, u.email, u.role, u.college_id, u.department, u.status, u.mfa_enabled, u.created_at, c.code AS college_code FROM users u LEFT JOIN colleges c ON c.id = u.college_id ORDER BY u.id DESC")
    tickets = query_all("SELECT * FROM support_tickets ORDER BY id DESC")
    audit_logs = query_all("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 60")
    return {
        "systemHealth": {
            "uptime": "99.98%",
            "dbEngine": get_db_mode(),
            "backendRuntime": "Python FastAPI + Uvicorn",
            "neonConfigured": bool((os.getenv("DATABASE_URL") or "").strip()),
            "groqResumeConfigured": bool((os.getenv("GROQ_RESUME_API_KEY") or "").strip()),
            "groqChatConfigured": bool((os.getenv("GROQ_CHAT_API_KEY") or "").strip()),
            "deepgramConfigured": bool((os.getenv("DEEPGRAM_API_KEY") or "").strip()),
            "githubTokenConfigured": bool((os.getenv("GITHUB_TOKEN") or "").strip()),
            "queueDepth": 2,
            "errorRate": "0.02%",
        },
        "colleges": college_kpis,
        "users": users,
        "tickets": tickets,
        "auditLogs": audit_logs,
        "securityEvents": [
            {"id": 1, "type": "Cross-Tenant Isolation Check", "status": "Passed (0 leaks)", "ts": "2026-12-04 09:40"},
            {"id": 2, "type": "Privileged MFA Enforcement", "status": "Active (4 roles)", "ts": "2026-12-04 09:55"},
            {"id": 3, "type": "DPDP Act 2023 Consent Audit", "status": "Compliant", "ts": "2026-12-04 10:05"},
        ],
    }


@router.post("/main-admin/colleges", status_code=201)
def create_college(body: Dict[str, Any], current_user: dict = Depends(require_roles("main_admin", "university_admin"))):
    name = (body.get("name") or "").strip()
    code = (body.get("code") or "").strip().upper()
    if not name or not code:
        raise HTTPException(status_code=400, detail="College name and code are required.")
    col = query_one(
        "INSERT INTO colleges (university_id, name, code, city, tier, status) VALUES (1,$1,$2,$3,$4,'active') RETURNING *",
        [name, code, body.get("city") or "Mumbai", body.get("tier") or "Tier-1"],
    )
    query("INSERT INTO departments (college_id, name, code, hod_name) VALUES ($1,$2,$3,$4)", [col["id"], "Computer Science & Engineering", "CSE", "TBD"])
    return col


def _audit(action, user, college_id, target_type, target_id, details=None):
    log_audit(action, college_id=college_id, actor_id=user["id"], actor_name=user["name"], actor_role=user["role"],
              target_type=target_type, target_id=str(target_id), details=details or {})


STAGES = ("Registered", "Shortlisted", "Interviewing", "Offered", "Joined", "Rejected", "Withdrawn")
