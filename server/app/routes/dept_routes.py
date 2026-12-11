"""Department Coordinator workspace API (/api/dept/*).

Every endpoint resolves the department on the server (services.department.resolve_department): a coordinator is pinned
to their own department and a request naming another one is refused with 403; a student, drive row, mentor activity or
export outside it answers 404 or is left out. T&P officers and college admins may read any department of their college
by naming it. All figures come from services.department, so the dashboard, directory, profile, reports and exports
compute each metric the same way.
"""
import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from ..auth import get_tenant_row, require_roles, resolve_college_id
from ..db import query, query_all, query_one, safe_json_parse, transactional
from ..services import department as dep
from ..services.access import require_student_access, same_text
from ..services.audit import log_access, log_audit
from ..services.reporting import XLSX_MEDIA, build_pdf, build_xlsx

router = APIRouter()

READERS = ("dept_coordinator", "tnp_officer", "college_admin")


class Scope:
    def __init__(self, user: dict, college_id: int, dept: str):
        self.user, self.cid, self.dept = user, college_id, dept

    def data(self) -> dep.DeptData:
        return dep.DeptData(self.cid, self.dept)


def _scope(department: Optional[str] = Query(None), collegeId: Optional[int] = Query(None),
           current_user: dict = Depends(require_roles(*READERS))) -> Scope:
    cid = resolve_college_id(current_user, collegeId)
    return Scope(current_user, cid, dep.resolve_department(current_user, department))


def _student_in_scope(s: Scope, student_id: int) -> dict:
    st = query_one("SELECT * FROM student_profiles WHERE id = $1", [student_id])
    if not st or st.get("college_id") != s.cid or not same_text(st.get("branch"), s.dept):
        raise HTTPException(status_code=404, detail="Student not found.")
    require_student_access(s.user, st)
    return st


def _audit(s: Scope, action: str, target_type: str, target_id: Any, details: Optional[dict] = None):
    log_audit(action, college_id=s.cid, actor_id=s.user["id"], actor_name=s.user["name"], actor_role=s.user["role"],
              target_type=target_type, target_id=str(target_id), details=details or {},
              student_id=(details or {}).get("studentId") if isinstance((details or {}).get("studentId"), int) else None)


def _in_range(value: Any, date_from: Optional[str], date_to: Optional[str]) -> bool:
    d = str(value or "")[:10]
    if date_from and (not d or d < date_from):
        return False
    if date_to and (not d or d > date_to):
        return False
    return True


# ----------------------------------------------------------------------------------------------------------------
# dashboard
# ----------------------------------------------------------------------------------------------------------------
def overview_payload(s: Scope, data: dep.DeptData, batch: Optional[str], academic_year: Optional[str]) -> dict:
    students = data.list(batch)
    n = len(students)
    sids = {x["id"] for x in students}
    ay = academic_year or dep.academic_year_of(dep.today())
    bands = {k: sum(1 for x in students if x["band"] == k) for k, _, _ in dep.BANDS}
    placed = [x for x in students if x["placementStatus"] == "placed"]
    flagged = [x for x in students if x["needsSupport"]]
    by_cat = {c: sum(1 for x in students if c in x["flagCategories"]) for c in dep.FLAG_CATEGORIES}
    attempts = [a for a in data.attempts if a["student_id"] in sids]
    pending_eval = [a for a in attempts if a["id"] not in data.evaluated_attempts]
    with_mentor = [x for x in students if x["mentors"]]
    skills = dep.skills_analysis(data, batch)
    items = dep.drive_items(data, ay, batch)
    upcoming = sorted([i for i in items if i["status"] in ("upcoming", "ongoing")], key=lambda i: str(i["date"]))
    completed = [i for i in items if i["status"] == "completed"]
    ivs = [i for i in data.interventions if i["student_id"] in sids]
    today = dep.today()
    req_total = sum(g["requiredBy"] for g in skills["gaps"])
    req_ok = sum(g["requiredVerified"] for g in skills["gaps"])
    batch_rows: Dict[str, dict] = {}
    for x in students:
        b = batch_rows.setdefault(x["batchYear"] or "—", {"batch": x["batchYear"] or "—", "students": 0, "placed": 0, "flagged": 0, "readiness": []})
        b["students"] += 1
        b["placed"] += int(x["placementStatus"] == "placed")
        b["flagged"] += int(x["needsSupport"])
        b["readiness"].append(x["readiness"])
    registered = {b.get("graduation_year"): b for b in data.batches}
    batch_list = []
    for b in sorted(batch_rows.values(), key=lambda r: r["batch"]):
        reg = registered.get(int(b["batch"])) if str(b["batch"]).isdigit() else None
        batch_list.append({"batch": b["batch"], "batchName": (reg or {}).get("batch_name"), "students": b["students"], "placed": b["placed"],
                           "flagged": b["flagged"], "avgReadiness": dep.avg(b.pop("readiness")),
                           "admissionYear": (reg or {}).get("admission_year")})
    return {
        "department": s.dept,
        "academicYear": ay,
        "academicYears": dep.academic_years(data),
        "batches": [b["batch"] for b in batch_list],
        "kpis": {
            "totalStudents": n,
            "avgReadiness": dep.avg([x["readiness"] for x in students]) or 0,
            "bands": bands,
            "placed": len(placed),
            "unplaced": n - len(placed),
            "placementPct": dep.rate(len(placed), n) or 0,
            "eligible": sum(1 for x in students if x["eligibleDrivesCount"] > 0),
            "activelyParticipating": sum(1 for x in students if x["activelyParticipating"]),
            "avgPackageLpa": dep.avg([x["packageLpa"] for x in placed if x["packageLpa"]]),
            "maxPackageLpa": max([x["packageLpa"] or 0 for x in placed], default=None) or None,
            "verifiedSkillCoveragePct": dep.rate(req_ok, req_total) or 0,
            "studentsWithTwoVerified": sum(1 for x in students if x["verifiedSkillsCount"] >= dep.MIN_VERIFIED_SKILLS),
            "flagged": len(flagged),
            "flaggedByCategory": by_cat,
            "assessmentParticipants": len({a["student_id"] for a in attempts}),
            "assessmentParticipationPct": dep.rate(len({a["student_id"] for a in attempts}), n) or 0,
            "assessmentAttempts": len(attempts),
            "avgAssessmentPct": dep.avg([dep.attempt_pct(a) for a in attempts]),
            "pendingEvaluations": len(pending_eval),
            "completedEvaluations": len(attempts) - len(pending_eval),
            "studentsWithMentor": len(with_mentor),
            "studentsWithoutMentor": n - len(with_mentor),
            "flaggedWithoutMentor": sum(1 for x in flagged if not x["mentors"]),
            "mentorRecommendationsPending": sum(x["recommendedMentors"] for x in students),
            "activeInterventions": sum(1 for i in ivs if i.get("status") != "Completed"),
            "overdueFollowUps": sum(1 for f in data.followups if f["student_id"] in sids and f.get("status") == "scheduled"
                                    and str(f.get("scheduled_date"))[:10] < today),
            "upcomingDrives": len(upcoming),
            "completedDrives": len(completed),
        },
        "bandDefinitions": [{"key": k, "label": label} for k, _, label in dep.BANDS],
        "readinessDistribution": [{"range": f"{lo}–{lo + 9}", "students": sum(1 for x in students if lo <= x["readiness"] < lo + 10 or (lo == 90 and x["readiness"] == 100))}
                                  for lo in range(0, 100, 10)],
        "batchDistribution": batch_list,
        "topSkillGaps": skills["gaps"][:6],
        "upcomingDrives": upcoming[:8],
        "recentDrives": completed[:8],
        "definitions": {
            "readiness": "Canonical readiness: 35% verified skills, 25% academics, 25% effective mock score, 15% verified evidence & GitHub. Same formula in every portal.",
            "eligible": "Eligible for at least one company drive under its eligibility policy.",
            "activelyParticipating": "Registered for or attempted at least one mock or company drive.",
            "verifiedSkillCoverage": "Verified (at the required level) share of the skills each student's target role requires.",
            "flagged": f"Any support flag: readiness < {dep.SUPPORT_READINESS}%, backlogs or CGPA < {dep.LOW_CGPA}, < {dep.MIN_VERIFIED_SKILLS} verified skills, "
                       f"no verified project, latest mock < {dep.POOR_ASSESSMENT_PCT:g}%, absences / no attempt, or no drive registration.",
            "pendingEvaluations": "Mock attempts with no mentor evaluation or assessment review yet.",
        },
    }


@router.get("/dept/overview")
def dept_overview(batch: Optional[str] = None, academicYear: Optional[str] = None, s: Scope = Depends(_scope)):
    return overview_payload(s, s.data(), batch, academicYear)


@router.get("/dept/students")
def dept_students(batch: Optional[str] = None, s: Scope = Depends(_scope)):
    data = s.data()
    rows = [{k: v for k, v in x.items() if k not in ("eligibleDriveIds",)} for x in data.list(batch)]
    return {"department": s.dept, "students": rows, "batches": sorted({x["batchYear"] for x in rows}),
            "flagLabels": {k: v[1] for k, v in dep.FLAG_DEFS.items()}}


# ----------------------------------------------------------------------------------------------------------------
# student profile & progress
# ----------------------------------------------------------------------------------------------------------------
@router.get("/dept/students/{student_id}/profile")
def dept_student_profile(student_id: int, s: Scope = Depends(_scope)):
    _student_in_scope(s, student_id)
    log_access(s.user, "STUDENT_RECORD_VIEWED", s.cid, "student", student_id, student_id=student_id, details={"via": "department"})
    data = s.data()
    x = data.summaries[student_id]
    st = data.by_id[student_id]
    attempts = data.g_attempts.get(student_id, [])
    reviews = {r["attempt_id"]: r for r in data.reviews if r["student_id"] == student_id}
    assessment_history = []
    prev = None
    for a in reversed(attempts):
        pct = dep.attempt_pct(a)
        md = data.mock_by_id.get(a.get("mock_drive_id")) or {}
        rv = reviews.get(a["id"])
        assessment_history.append({"id": a["id"], "at": a.get("created_at"), "drive": md.get("title") or "Mock assessment",
                                   "academicYear": a.get("academic_year") or dep.academic_year_of(str(a.get("created_at"))),
                                   "scorePct": pct, "delta": round(pct - prev, 1) if pct is not None and prev is not None else None,
                                   "rounds": dep.machine_rounds(a), "qualified": bool(a.get("qualified")),
                                   "weakTopics": safe_json_parse(a.get("weak_topics_json"), []),
                                   "mentorReview": ({"verdict": rv.get("verdict"), "mentorPct": rv.get("mentor_pct"), "by": rv.get("mentor_name")} if rv else None)})
        prev = pct if pct is not None else prev
    assessment_history.reverse()
    by_period: Dict[str, List[float]] = {}
    for a in assessment_history:
        if a["scorePct"] is not None:
            by_period.setdefault(a["academicYear"], []).append(a["scorePct"])
    snaps = data.g_snap.get(student_id, [])
    readiness_history = [{"at": sn.get("created_at"), "readiness": sn.get("readiness"), "verifiedSkills": sn.get("verified_skills"),
                          "assessmentPct": sn.get("assessment_pct"), "source": sn.get("source")} for sn in snaps]
    readiness_history.append({"at": dep.now_iso(), "readiness": x["readiness"], "verifiedSkills": x["verifiedSkillsCount"],
                              "assessmentPct": x["latestAssessmentPct"], "source": "current"})
    pending_req = {str(r.get("skill_name") or "").lower() for r in data.requests
                   if r["student_id"] == student_id and r.get("request_type") == "attestation" and r.get("status") in ("pending", "scheduled")}
    skills = [{"name": k["name"], "state": k.get("state"), "category": dep.skill_category(k, pending_req), "source": k.get("source"),
               "proficiencyLevel": k.get("proficiency_level") if k.get("state") == "Verified" else None,
               "verifiedScore": dep.verified_score(k), "unverifiedConfidence": None if k.get("state") == "Verified" else k.get("confidence"),
               "verifiedBy": k.get("verified_by"), "verifiedAt": k.get("verified_at"), "expiresAt": k.get("expires_at")}
              for k in data.g_skills.get(student_id, [])]
    evidence = [{"id": e["id"], "type": e.get("type"), "title": e.get("title"), "url": e.get("source_url"), "status": e.get("status"),
                 "verifiedBy": e.get("verified_by"), "linkedSkills": safe_json_parse(e.get("linked_skills_json"), []), "at": e.get("created_at")}
                for e in data.g_evidence.get(student_id, [])]
    allocs = [{"id": a["id"], "mentor": a.get("mentor_name"), "type": a.get("mentor_type"), "allocationType": a.get("allocation_type") or "General",
               "focus": a.get("skill_focus"), "status": a.get("status"), "startedAt": a.get("started_at") or a.get("created_at"),
               "endedAt": a.get("ended_at"), "followUp": a.get("follow_up_date"), "history": safe_json_parse(a.get("history_json"), [])}
              for a in data.g_alloc.get(student_id, [])]
    feedback = [{"at": f.get("created_at"), "category": f.get("category"), "rating": f.get("rating"), "strengths": f.get("strengths"),
                 "improvements": f.get("improvements"), "comments": f.get("comments")}
                for f in data.feedback if f["student_id"] == student_id and f.get("shared_with_student") not in (False, 0)]
    tasks = [{"id": t["id"], "title": t.get("title"), "skill": t.get("skill_name"), "status": t.get("status"), "due": t.get("due_date"),
              "priority": t.get("priority"), "score": t.get("score")} for t in data.g_tasks.get(student_id, [])]
    meetings = [{"at": m.get("scheduled_at"), "title": m.get("title"), "status": m.get("status"), "followUpDate": m.get("follow_up_date"),
                 "followUpStatus": m.get("follow_up_status")} for m in data.meetings if m["student_id"] == student_id]
    ivs = [{"id": i["id"], "reason": i.get("reason"), "category": i.get("category"), "status": i.get("status"), "priority": i.get("priority"),
            "createdAt": i.get("created_at"), "closedAt": i.get("closed_at"), "readinessBefore": i.get("readiness_before"),
            "readinessAfter": i.get("readiness_after"), "outcome": i.get("outcome_notes")} for i in data.g_iv.get(student_id, [])]
    batch_history = [{"at": r.get("created_at"), "by": r.get("actor_name"), "details": safe_json_parse(r.get("details_json"), {})}
                     for r in query_all("SELECT * FROM audit_logs WHERE college_id = $1 AND action = 'BATCH_ASSOCIATION_CHANGED' AND student_id = $2 ORDER BY id DESC",
                                        [s.cid, student_id])]
    return {
        "student": {k: v for k, v in x.items() if k != "eligibleDriveIds"},
        "personal": {"email": st.get("email"), "phone": st.get("phone"), "rollNo": st.get("roll_no"), "division": st.get("division"),
                     "batchYear": st.get("batch_year"), "cgpa": st.get("cgpa"), "backlogs": st.get("backlogs"), "twelfthPct": st.get("twelfth_pct"),
                     "githubUsername": st.get("github_username"), "githubProjectUrl": st.get("github_project_url"),
                     "targetRoles": safe_json_parse(st.get("target_roles_json"), []), "leetcodeSolved": st.get("leetcode_solved")},
        "readinessHistory": readiness_history,
        "skills": skills,
        "assessments": assessment_history,
        "assessmentByPeriod": [{"academicYear": k, "attempts": len(v), "avgPct": dep.avg(v), "bestPct": max(v)} for k, v in sorted(by_period.items())],
        "evidence": evidence,
        "github": [{"repo": g.get("repo_url"), "decision": g.get("decision"), "ownership": g.get("ownership"), "quality": g.get("quality_rating"),
                    "skills": safe_json_parse(g.get("skills_json"), []), "verifier": g.get("verifier_name"), "at": g.get("created_at")}
                   for g in data.g_github.get(student_id, [])],
        "participation": dep.student_participation(data, student_id),
        "mentors": allocs,
        "feedback": feedback,
        "tasks": tasks,
        "meetings": meetings,
        "interventions": ivs,
        "recommendations": dep.recommendations(x, attempts),
        "batchHistory": batch_history,
    }


# ----------------------------------------------------------------------------------------------------------------
# batches
# ----------------------------------------------------------------------------------------------------------------
def _batch_rows(data: dep.DeptData) -> List[dict]:
    students = data.list()
    years = {b["graduation_year"]: b for b in data.batches}
    rows = []
    for b in data.batches:
        mine = [x for x in students if x["batchYear"] == str(b["graduation_year"])]
        rows.append({"id": b["id"], "batchName": b["batch_name"], "admissionYear": b["admission_year"], "graduationYear": b["graduation_year"],
                     "academicYearId": b.get("academic_year_id"), "status": b.get("status"), "registered": True, "students": len(mine),
                     "placed": sum(1 for x in mine if x["placementStatus"] == "placed"), "avgReadiness": dep.avg([x["readiness"] for x in mine]),
                     "avgCgpa": dep.avg([float(x["cgpa"] or 0) for x in mine], 2), "flagged": sum(1 for x in mine if x["needsSupport"])})
    orphans: Dict[str, List[dict]] = {}
    for x in students:
        if not (x["batchYear"].isdigit() and int(x["batchYear"]) in years):
            orphans.setdefault(x["batchYear"] or "—", []).append(x)
    for year, mine in sorted(orphans.items()):
        rows.append({"id": None, "batchName": f"Graduating {year}", "admissionYear": (int(year) - 4) if year.isdigit() else None,
                     "graduationYear": int(year) if year.isdigit() else None, "academicYearId": None, "status": "not registered",
                     "registered": False, "students": len(mine), "placed": sum(1 for x in mine if x["placementStatus"] == "placed"),
                     "avgReadiness": dep.avg([x["readiness"] for x in mine]), "avgCgpa": dep.avg([float(x["cgpa"] or 0) for x in mine], 2),
                     "flagged": sum(1 for x in mine if x["needsSupport"])})
    return sorted(rows, key=lambda r: (-(r["graduationYear"] or 0), r["batchName"]))


@router.get("/dept/batches")
def dept_batches(s: Scope = Depends(_scope)):
    data = s.data()
    ay = {a["id"]: a for a in query_all("SELECT * FROM academic_years WHERE college_id = $1", [s.cid])}
    rows = _batch_rows(data)
    for r in rows:
        r["academicYear"] = (ay.get(r["academicYearId"]) or {}).get("label")
    history = [{"at": r.get("created_at"), "by": r.get("actor_name"), "studentId": r.get("student_id"), "details": safe_json_parse(r.get("details_json"), {})}
               for r in query_all("SELECT * FROM audit_logs WHERE college_id = $1 AND action = 'BATCH_ASSOCIATION_CHANGED' ORDER BY id DESC LIMIT 200", [s.cid])]
    ids = set(data.ids)
    return {"department": s.dept, "batches": rows,
            "students": [{"id": x["id"], "name": x["name"], "rollNo": x["rollNo"], "batchYear": x["batchYear"], "division": x["division"],
                          "readiness": x["readiness"], "placementStatus": x["placementStatus"]} for x in data.list()],
            "history": [h for h in history if h["studentId"] in ids],
            "canEditAssociations": s.user["role"] in READERS,
            "note": "Academic years and batches are created by the College Admin. Coordinators can move their own department's "
                    "students between the department's registered batches; every change is audited."}


@router.put("/dept/students/{student_id}/batch")
@transactional
def change_student_batch(student_id: int, body: Dict[str, Any], s: Scope = Depends(_scope)):
    st = _student_in_scope(s, student_id)
    target = str(body.get("batchYear") or "").strip()
    reason = str(body.get("reason") or "").strip()
    if not target:
        raise HTTPException(status_code=400, detail="Choose the batch (graduation year).")
    if not reason:
        raise HTTPException(status_code=400, detail="Give a reason for the correction.")
    batches = [b for b in query_all("SELECT * FROM academic_batches WHERE college_id = $1", [s.cid]) if same_text(b.get("department_code"), s.dept)]
    match = next((b for b in batches if str(b["graduation_year"]) == target), None)
    if not match:
        raise HTTPException(status_code=400, detail=f"{s.dept} has no registered batch graduating in {target}. Ask the College Admin to create it.")
    if match.get("status") not in (None, "active"):
        raise HTTPException(status_code=409, detail=f"Batch {match['batch_name']} is {match.get('status')}; students cannot be moved into it.")
    before = str(st.get("batch_year") or "")
    if before == target:
        return {"message": "The student is already in that batch."}
    query("UPDATE student_profiles SET batch_year = $1 WHERE id = $2", [target, student_id])
    _audit(s, "BATCH_ASSOCIATION_CHANGED", "student", student_id,
           {"studentId": student_id, "from": before, "to": target, "batchName": match["batch_name"], "reason": reason[:500]})
    return {"message": f"Moved to {match['batch_name']} (graduating {target})."}


# ----------------------------------------------------------------------------------------------------------------
# support & interventions
# ----------------------------------------------------------------------------------------------------------------
def _active_counts(cid: int) -> Dict[int, int]:
    out: Dict[int, int] = {}
    for r in query_all("SELECT mentor_id FROM mentor_allocations WHERE college_id = $1 AND status = 'active'", [cid]):
        out[r["mentor_id"]] = out.get(r["mentor_id"], 0) + 1
    return out


def _can_assign(s: Scope) -> bool:
    from .allocation_routes import _policy
    return s.user["role"] != "dept_coordinator" or _policy(s.cid)["deptCoordinatorsCanAssign"]


@router.get("/dept/support")
def dept_support(batch: Optional[str] = None, s: Scope = Depends(_scope)):
    data = s.data()
    counts = _active_counts(s.cid)
    can_assign = _can_assign(s)
    rows = []
    for x in data.list(batch):
        if not x["needsSupport"]:
            continue
        rows.append({**{k: v for k, v in x.items() if k != "eligibleDriveIds"},
                     "recommendations": dep.recommendations(x, data.g_attempts.get(x["id"], [])),
                     "mentorRecommendations": dep.mentor_recommendations(x, data.mentors, counts, s.dept, can_assign)})
    rows.sort(key=lambda r: (-len(r["flags"]), r["readiness"]))
    return {"department": s.dept, "students": rows, "flagDefinitions": [{"code": k, "category": v[0], "label": v[1]} for k, v in dep.FLAG_DEFS.items()],
            "threshold": dep.SUPPORT_READINESS,
            "recommendationNote": "Recommendations are generated from the student's recorded assessment rounds, weak topics, skill-ledger gaps and flags."}


@router.get("/dept/interventions")
def dept_interventions(s: Scope = Depends(_scope)):
    from .placement_ops_routes import _iv_out

    data = s.data()
    ivs = query_all(
        """SELECT si.*, u.name AS student_name, sp.branch, sp.roll_no, sp.batch_year, m.name AS mentor_name, m.mentor_type, cu.name AS created_by_name
           FROM student_interventions si JOIN student_profiles sp ON sp.id = si.student_id JOIN users u ON u.id = sp.user_id
           LEFT JOIN mentors m ON m.id = si.mentor_id LEFT JOIN users cu ON cu.id = si.created_by
           WHERE si.college_id = $1 ORDER BY si.id DESC""", [s.cid])
    ivs = [i for i in ivs if i["student_id"] in data.by_id]
    by_iv: Dict[int, List[dict]] = {}
    for f in data.followups:
        by_iv.setdefault(f["intervention_id"], []).append(f)
    out = []
    for i in ivs:
        x = data.summaries[i["student_id"]]
        out.append(_iv_out(i, by_iv.get(i["id"], []), {"readiness": x["readiness"], "verifiedSkills": x["verifiedSkillsCount"],
                                                       "latestAssessmentPct": x["latestAssessmentPct"]}))
    counts = _active_counts(s.cid)
    allowed_mentors = []
    for m in data.mentors:
        if m.get("status") == "inactive":
            continue
        cap = int(m.get("max_capacity") or 15)
        allowed_mentors.append({"id": m["id"], "name": m["name"], "type": m.get("mentor_type"), "department": m.get("department"),
                                "capacityLeft": max(0, cap - counts.get(m["id"], 0)),
                                "assignableByMe": s.user["role"] != "dept_coordinator" or
                                (_can_assign(s) and m.get("mentor_type") == "College Mentor" and same_text(m.get("department"), s.dept))})
    return {"interventions": out, "mentors": allowed_mentors,
            "summary": {"total": len(out), "pending": sum(1 for i in out if i["status"] == "Pending"),
                        "inProgress": sum(1 for i in out if i["status"] == "In Progress"),
                        "completed": sum(1 for i in out if i["status"] == "Completed"),
                        "overdue": sum(1 for i in out if i["overdue"] or i["overdueFollowUps"]),
                        "avgReadinessGainCompleted": dep.avg([i["readinessDelta"] for i in out if i["status"] == "Completed"])}}


# ----------------------------------------------------------------------------------------------------------------
# skills
# ----------------------------------------------------------------------------------------------------------------
@router.get("/dept/skills")
def dept_skills(batch: Optional[str] = None, s: Scope = Depends(_scope)):
    data = s.data()
    return {"department": s.dept, "batches": sorted({x["batchYear"] for x in data.list()}), **dep.skills_analysis(data, batch)}


# ----------------------------------------------------------------------------------------------------------------
# drives
# ----------------------------------------------------------------------------------------------------------------
@router.get("/dept/drives")
def dept_drives(academicYear: Optional[str] = None, category: Optional[str] = None, batch: Optional[str] = None, s: Scope = Depends(_scope)):
    data = s.data()
    ay = academicYear or dep.academic_year_of(dep.today())
    items = dep.drive_items(data, ay, batch)
    if category in ("mock", "company"):
        items = [i for i in items if i["kind"] == category]
    months: Dict[str, List[dict]] = {}
    for i in items:
        months.setdefault(i["month"] or "—", []).append(i)
    return {"department": s.dept, "academicYear": ay, "academicYears": dep.academic_years(data),
            "batches": sorted({x["batchYear"] for x in data.list()}),
            "months": [{"month": m, "drives": v} for m, v in sorted(months.items(), reverse=True)], "drives": items}


@router.get("/dept/drives/{kind}/{drive_id}")
def dept_drive_detail(kind: str, drive_id: int, batch: Optional[str] = None, s: Scope = Depends(_scope)):
    if kind not in ("mock", "company"):
        raise HTTPException(status_code=404, detail="Drive not found.")
    get_tenant_row(s.user, "mock_drives" if kind == "mock" else "drives", drive_id)
    return dep.drive_detail(s.data(), kind, drive_id, batch)


@router.get("/dept/drive-analytics")
def dept_drive_analytics(academicYear: Optional[str] = None, batch: Optional[str] = None, category: Optional[str] = None,
                         s: Scope = Depends(_scope)):
    data = s.data()
    return dep.drive_analytics(data, academicYear or dep.academic_year_of(dep.today()), batch, category)


@router.get("/dept/leaderboards")
def dept_leaderboards(academicYear: Optional[str] = None, batch: Optional[str] = None, s: Scope = Depends(_scope)):
    data = s.data()
    return dep.department_leaderboards(data, academicYear or dep.academic_year_of(dep.today()), batch, s.user)


# ----------------------------------------------------------------------------------------------------------------
# mentor coordination
# ----------------------------------------------------------------------------------------------------------------
def mentors_payload(s: Scope, data: dep.DeptData) -> dict:
    today = dep.today()
    counts = _active_counts(s.cid)
    can_assign = _can_assign(s)
    students = data.list()
    sids = set(data.ids)
    relevant = {a["mentor_id"] for a in data.allocations}
    rows = []
    for m in data.mentors:
        own_dept = same_text(m.get("department"), s.dept)
        if not own_dept and m["id"] not in relevant:
            continue
        allocs = [a for a in data.allocations if a["mentor_id"] == m["id"]]
        active = [a for a in allocs if a.get("status") in ("active", "paused")]
        active_ids = {a["student_id"] for a in active}
        att = [r for r in data.requests if r.get("request_type") == "attestation" and r.get("status") in ("pending", "scheduled")
               and (r.get("mentor_id") == m.get("user_id") or (r.get("mentor_id") is None and r["student_id"] in active_ids))]
        vivas = [r for r in data.requests if r.get("request_type") in ("walkthrough", "viva") and r.get("status") in ("pending", "scheduled")
                 and (r.get("mentor_id") == m.get("user_id") or (r.get("mentor_id") is None and r["student_id"] in active_ids))]
        reviews = [t for t in data.tasks if t["student_id"] in active_ids and t.get("status") in ("submitted", "under_review")]
        evals_done = {e["source_id"] for e in data.mentor_evals if e.get("mentor_id") == m["id"]}
        pending_assess = [a for a in data.attempts if a["student_id"] in active_ids and a["id"] not in data.evaluated_attempts and a["id"] not in evals_done]
        overdue_alloc = [a for a in active if a.get("follow_up_date") and str(a["follow_up_date"])[:10] < today]
        meetings_fu = [x for x in data.meetings if x.get("mentor_id") == m["id"] and x.get("follow_up_status") == "pending"]
        cap = int(m.get("max_capacity") or 15)
        rows.append({
            "id": m["id"], "name": m["name"], "type": m.get("mentor_type"), "department": m.get("department"), "email": m.get("email"),
            "status": m.get("status"), "skills": safe_json_parse(m.get("skills_json"), []), "capacity": cap,
            "activeTotal": counts.get(m["id"], 0), "deptStudents": len(active_ids),
            "workloadPct": min(100, round(counts.get(m["id"], 0) * 100 / max(1, cap))), "capacityLeft": max(0, cap - counts.get(m["id"], 0)),
            "assignableByMe": s.user["role"] != "dept_coordinator" or (can_assign and m.get("mentor_type") == "College Mentor" and own_dept),
            "students": [{"studentId": a["student_id"], "name": data.by_id[a["student_id"]]["name"], "allocationId": a["id"],
                          "allocationType": a.get("allocation_type") or "General", "focus": a.get("skill_focus"), "status": a.get("status"),
                          "followUp": a.get("follow_up_date"), "readiness": data.summaries[a["student_id"]]["readiness"],
                          "readinessAtStart": _readiness_at(data, a)} for a in active],
            "pending": {"attestations": len(att), "vivas": len(vivas), "taskReviews": len(reviews), "assessments": len(pending_assess),
                        "overdueFollowUps": len(overdue_alloc) + sum(1 for x in meetings_fu if str(x.get("follow_up_date") or "9999")[:10] < today),
                        "openFollowUps": len(meetings_fu)},
        })
    rows.sort(key=lambda r: (r["type"] != "College Mentor", r["name"]))
    unassigned = [x for x in students if not x["mentors"]]
    recs = [{"studentId": x["id"], "name": x["name"], "readiness": x["readiness"], "flags": [f["label"] for f in x["flags"]],
             "recommendations": dep.mentor_recommendations(x, data.mentors, counts, s.dept, can_assign)}
            for x in sorted(unassigned, key=lambda r: (not r["needsSupport"], r["readiness"]))]
    history = []
    for a in data.allocations:
        for h in safe_json_parse(a.get("history_json"), []) or []:
            history.append({"at": h.get("at"), "event": h.get("event"), "by": h.get("by"), "note": h.get("note"), "mentor": a.get("mentor_name"),
                            "mentorType": a.get("mentor_type"), "student": data.by_id[a["student_id"]]["name"], "studentId": a["student_id"],
                            "allocationId": a["id"], "status": a.get("status")})
    history.sort(key=lambda h: str(h.get("at") or ""), reverse=True)
    multi = sum(1 for x in students if len(x["mentors"]) > 1)
    return {"department": s.dept, "mentors": rows, "needsMentor": recs, "history": history[:300],
            "summary": {"mentors": len(rows), "studentsWithMentor": len(students) - len(unassigned), "studentsWithoutMentor": len(unassigned),
                        "flaggedWithoutMentor": sum(1 for x in unassigned if x["needsSupport"]), "multiMentorStudents": multi,
                        "pendingRecommendations": sum(1 for a in data.allocations if a.get("status") == "recommended"),
                        "pendingActivities": sum(sum(r["pending"].values()) - r["pending"]["openFollowUps"] for r in rows)},
            "policy": {"canAssignDirectly": can_assign,
                       "rule": "Coordinators assign College Mentors of their own department directly (when the college policy allows). "
                               "Industry and Training Mentors and External Assessors are recommended to the T&P cell for approval."}}


def _readiness_at(data: dep.DeptData, alloc: dict) -> Optional[float]:
    start = str(alloc.get("started_at") or alloc.get("created_at") or "")
    snaps = [x for x in data.g_snap.get(alloc["student_id"], []) if str(x.get("created_at") or "") >= start[:10]]
    return snaps[0].get("readiness") if snaps else None


@router.get("/dept/mentors")
def dept_mentors(s: Scope = Depends(_scope)):
    return mentors_payload(s, s.data())


# ----------------------------------------------------------------------------------------------------------------
# reports & exports
# ----------------------------------------------------------------------------------------------------------------
REPORTS = [
    ("summary", "Department summary & student statistics"),
    ("students", "Student-wise academic & placement report"),
    ("academic", "CGPA & batch-wise academic performance"),
    ("readiness", "Individual & average readiness analysis"),
    ("skills", "Verified & unverified skills"),
    ("skill_gaps", "Technical proficiency & skill gap analysis"),
    ("placement", "Placed & unplaced students, placement % and packages"),
    ("companies", "Company-wise recruitment & selection outcomes"),
    ("drives", "Mock-drive & company-drive participation"),
    ("monthly", "Monthly participation report"),
    ("batch_drives", "Batch-wise drive report"),
    ("drive", "Individual drive report"),
    ("student_history", "Student-wise participation history"),
    ("assessments", "Assessment performance & historical trends"),
    ("leaderboard", "Annual leaderboards (mock & company drives)"),
    ("mentors", "Mentor assignments & pending activities"),
    ("interventions", "Student intervention records & progress"),
]
REPORT_TITLES = dict(REPORTS)


def _pct(v: Any) -> Any:
    return f"{v}%" if v is not None else None


def build_report(s: Scope, kind: str, f: Dict[str, Any]) -> dict:
    data = s.data()
    batch, ay, dfrom, dto = f.get("batch"), f.get("academicYear") or dep.academic_year_of(dep.today()), f.get("dateFrom"), f.get("dateTo")
    category = f.get("category") if f.get("category") in ("mock", "company") else None
    students = data.list(batch)
    sec: List[dict] = []

    def drives_filtered():
        items = dep.drive_items(data, ay, batch)
        if category:
            items = [i for i in items if i["kind"] == category]
        if f.get("month"):
            items = [i for i in items if i["month"] == f["month"]]
        return [i for i in items if _in_range(i["date"], dfrom, dto)]

    def drive_rows(items):
        return [[i["category"], i["name"], i["organizer"], i["role"], i["date"], i["status"], i["counts"]["eligible"], i["counts"]["registered"],
                 i["counts"]["attended"], i["counts"]["absent"], i["counts"]["qualified"], i["counts"]["shortlisted"], i["counts"]["rejected"],
                 i["counts"]["selected"], (i["recruitment"].get("packageLpa") if i["kind"] == "company" else None)] for i in items]
    drive_head = ["Category", "Drive", "Company / organiser", "Role", "Date", "Status", "Eligible", "Registered", "Attended", "Absent",
                  "Qualified", "Shortlisted", "Rejected", "Selected", "Package (LPA)"]

    if kind == "summary":
        ov = overview_payload(s, data, batch, ay)
        k = ov["kpis"]
        sec.append({"title": "Key figures", "headers": ["Metric", "Value"], "rows": [
            ["Students", k["totalStudents"]], ["Average readiness (%)", k["avgReadiness"]],
            ["High / Medium / Low readiness", f"{k['bands']['high']} / {k['bands']['medium']} / {k['bands']['low']}"],
            ["Placed / Unplaced", f"{k['placed']} / {k['unplaced']}"], ["Placement %", k["placementPct"]],
            ["Eligible for ≥1 company drive", k["eligible"]], ["Actively participating", k["activelyParticipating"]],
            ["Average package (LPA)", k["avgPackageLpa"]], ["Verified skill coverage (%)", k["verifiedSkillCoveragePct"]],
            ["Assessment participation (%)", k["assessmentParticipationPct"]], ["Average assessment score (%)", k["avgAssessmentPct"]],
            ["Pending / completed evaluations", f"{k['pendingEvaluations']} / {k['completedEvaluations']}"],
            ["Students with / without mentor", f"{k['studentsWithMentor']} / {k['studentsWithoutMentor']}"],
            ["Flagged for support", k["flagged"]], ["Active interventions", k["activeInterventions"]]]})
        sec.append({"title": "Batch distribution", "headers": ["Batch (graduation)", "Name", "Students", "Placed", "Flagged", "Avg readiness"],
                    "rows": [[b["batch"], b["batchName"], b["students"], b["placed"], b["flagged"], b["avgReadiness"]] for b in ov["batchDistribution"]]})
        sec.append({"title": "Flagged students by category", "headers": ["Category", "Students"],
                    "rows": [[c.title(), v] for c, v in k["flaggedByCategory"].items()]})
    elif kind == "students":
        sec.append({"title": "Students", "headers": ["Roll no", "Name", "Batch", "Div", "CGPA", "Backlogs", "Readiness", "Band", "Verified skills",
                                                     "Latest mock %", "Drives registered", "Offers", "Placement", "Company", "Package (LPA)", "Mentors", "Flags"],
                    "rows": [[x["rollNo"], x["name"], x["batchYear"], x["division"], x["cgpa"], x["backlogs"], x["readiness"], x["band"].title(),
                              x["verifiedSkillsCount"], x["latestAssessmentPct"], x["driveApplications"], x["offers"], x["placementStatus"],
                              x["placedCompany"], x["packageLpa"] or None, ", ".join(m["name"] for m in x["mentors"]),
                              "; ".join(fl["label"] for fl in x["flags"])] for x in students]})
    elif kind == "academic":
        by: Dict[str, List[dict]] = {}
        for x in students:
            by.setdefault(x["batchYear"], []).append(x)
        sec.append({"title": "Batch-wise academic performance", "headers": ["Batch", "Students", "Avg CGPA", "Min CGPA", "Max CGPA", "With backlogs", "CGPA < 6.5"],
                    "rows": [[b, len(v), dep.avg([float(x["cgpa"] or 0) for x in v], 2), min(float(x["cgpa"] or 0) for x in v),
                              max(float(x["cgpa"] or 0) for x in v), sum(1 for x in v if x["backlogs"]), sum(1 for x in v if float(x["cgpa"] or 0) < dep.LOW_CGPA)]
                             for b, v in sorted(by.items())]})
        sec.append({"title": "Students", "headers": ["Roll no", "Name", "Batch", "CGPA", "Backlogs", "12th %"],
                    "rows": [[x["rollNo"], x["name"], x["batchYear"], x["cgpa"], x["backlogs"], x["twelfthPct"]] for x in sorted(students, key=lambda r: -float(r["cgpa"] or 0))]})
    elif kind == "readiness":
        sec.append({"title": "Readiness bands", "headers": ["Band", "Students", "Share %"],
                    "rows": [[label, sum(1 for x in students if x["band"] == key), dep.rate(sum(1 for x in students if x["band"] == key), len(students))]
                             for key, _, label in dep.BANDS] + [["Average readiness", dep.avg([x["readiness"] for x in students]), None]]})
        sec.append({"title": "Individual readiness", "headers": ["Roll no", "Name", "Batch", "Readiness", "Band", "Verified skills", "Effective mock %", "CGPA", "Backlogs",
                                                                 "Readiness at first record", "Change"],
                    "rows": [[x["rollNo"], x["name"], x["batchYear"], x["readiness"], x["band"].title(), x["verifiedSkillsCount"],
                              x["effectiveMock"]["percentage"] if x["effectiveMock"]["available"] else None, x["cgpa"], x["backlogs"],
                              (data.g_snap.get(x["id"]) or [{}])[0].get("readiness"),
                              (round(x["readiness"] - float((data.g_snap.get(x["id"]) or [{}])[0].get("readiness")), 1)
                               if (data.g_snap.get(x["id"]) or [{}])[0].get("readiness") is not None else None)]
                             for x in sorted(students, key=lambda r: -r["readiness"])],
                    "note": "Readiness = 35% verified skills + 25% academics + 25% effective mock score + 15% verified evidence/GitHub (canonical formula)."})
    elif kind == "skills":
        sk = dep.skills_analysis(data, batch)
        rows = []
        for m in sk["matrix"]:
            for name, c in m["cells"].items():
                if c.get("category") == "missing":
                    continue
                rows.append([m["rollNo"], m["name"], m["batchYear"], name, {"verified": "Verified", "pending": "Pending verification",
                             "self_declared": "Self-declared", "ai_inferred": "AI-inferred (unverified)"}[c["category"]], c.get("state"),
                             c.get("proficiencyLevel"), c.get("verifiedScore"), c.get("unverifiedConfidence"), c.get("source"), c.get("verifiedBy"),
                             "Yes" if c.get("required") else "No"])
        sec.append({"title": "Skill ledger by student", "headers": ["Roll no", "Name", "Batch", "Skill", "Verification", "Ledger state", "Verified level",
                                                                    "Verified score", "Unverified confidence", "Source", "Verified by", "Required for target role"],
                    "rows": rows, "note": "Unverified confidence is the student's / AI's claim and is not a verified proficiency."})
    elif kind == "skill_gaps":
        sk = dep.skills_analysis(data, batch)
        sec.append({"title": "Department skill gap analysis", "headers": ["Skill", "Required by", "Verified at level", "Below required", "Weak / unverified",
                                                                          "Missing", "Required coverage %", "Avg verified score"],
                    "rows": [[g["skill"], g["requiredBy"], g["requiredVerified"], g["belowRequired"], g["weak"], g["missing"], g["requiredCoveragePct"],
                              g["avgVerifiedScore"]] for g in sk["gaps"]]})
        sec.append({"title": "Technology distribution", "headers": ["Skill", "Verified", "Pending", "Self-declared", "AI-inferred", "Absent", "Coverage %"],
                    "rows": [[d["skill"], d["verified"], d["pending"], d["selfDeclared"], d["aiInferred"], d["absent"], d["coveragePct"]] for d in sk["distribution"]]})
        sec.append({"title": "Batch-wise gaps", "headers": ["Batch", "Students", "Skill", "Required", "Verified", "Gap"],
                    "rows": [[b["batch"], b["students"], g["skill"], g["required"], g["verified"], g["gap"]] for b in sk["batchGaps"] for g in b["gaps"]]})
    elif kind == "placement":
        placed = [x for x in students if x["placementStatus"] == "placed"]
        pk = [x["packageLpa"] for x in placed if x["packageLpa"]]
        sec.append({"title": "Placement statistics", "headers": ["Metric", "Value"], "rows": [
            ["Students", len(students)], ["Placed", len(placed)], ["Unplaced", len(students) - len(placed)],
            ["Placement %", dep.rate(len(placed), len(students))], ["Average package (LPA)", dep.avg(pk)],
            ["Median package (LPA)", sorted(pk)[len(pk) // 2] if pk else None], ["Highest package (LPA)", max(pk) if pk else None]]})
        sec.append({"title": "Placed students", "headers": ["Roll no", "Name", "Batch", "Company", "Package (LPA)", "Readiness"],
                    "rows": [[x["rollNo"], x["name"], x["batchYear"], x["placedCompany"], x["packageLpa"], x["readiness"]] for x in placed]})
        sec.append({"title": "Unplaced students", "headers": ["Roll no", "Name", "Batch", "Readiness", "Eligible drives", "Drives registered", "Flags"],
                    "rows": [[x["rollNo"], x["name"], x["batchYear"], x["readiness"], x["eligibleDrivesCount"], x["driveApplications"],
                              "; ".join(fl["label"] for fl in x["flags"])] for x in students if x["placementStatus"] != "placed"]})
    elif kind == "companies":
        an = dep.drive_analytics(data, ay, batch, "company")
        sec.append({"title": f"Company-wise outcomes ({ay})", "headers": ["Company", "Drives", "Eligible", "Registered", "Attended", "Shortlisted", "Selected",
                                                                          "Selection %", "Highest package (LPA)"],
                    "rows": [[c["company"], c["drives"], c["eligible"], c["registered"], c["attended"], c["shortlisted"], c["selected"], c["selectionPct"],
                              c["maxPackageLpa"]] for c in an["companies"]]})
    elif kind in ("drives", "monthly"):
        items = drives_filtered()
        sec.append({"title": f"Drive participation ({ay}{', ' + f['month'] if f.get('month') else ''})", "headers": drive_head, "rows": drive_rows(items)})
        an = dep.drive_analytics(data, ay, batch, category)
        sec.append({"title": "Conversion", "headers": ["Stage", "Rate %"], "rows": [
            ["Registration (of eligible)", an["conversion"]["registrationPct"]], ["Attendance (of registered)", an["conversion"]["attendancePct"]],
            ["Qualification (of attended)", an["conversion"]["qualificationPct"]], ["Shortlist (company)", an["conversion"]["shortlistPct"]],
            ["Selection (company, of registered)", an["conversion"]["selectionPct"]]]})
        if kind == "monthly":
            sec.append({"title": "Month-wise", "headers": ["Month", "Mock drives", "Company drives", "Registered", "Attended", "Selected"],
                        "rows": [[m["month"], m["mockDrives"], m["companyDrives"], m["registered"], m["attended"], m["selected"]] for m in an["monthly"]
                                 if not f.get("month") or m["month"] == f["month"]]})
    elif kind == "batch_drives":
        an = dep.drive_analytics(data, ay, batch, category)
        sec.append({"title": f"Batch-wise drive participation ({ay})", "headers": ["Batch", "Students", "Participated", "Participation %", "Mock participants",
                                                                                   "Company participants", "Selected", "Selection %", "Placed"],
                    "rows": [[b["batch"], b["students"], b["participated"], b["participationPct"], b["mockParticipants"], b["companyParticipants"],
                              b["selected"], b["selectionPct"], b["placed"]] for b in an["batches"]]})
    elif kind == "drive":
        dk, did = f.get("driveKind"), f.get("driveId")
        if dk not in ("mock", "company") or not did:
            raise HTTPException(status_code=400, detail="Choose a drive (driveKind and driveId).")
        get_tenant_row(s.user, "mock_drives" if dk == "mock" else "drives", int(did))
        det = dep.drive_detail(data, dk, int(did), batch)
        d = det["drive"]
        sec.append({"title": f"{d['name']} — {d['date']} ({d['status']})", "headers": ["Stage", "Students"],
                    "rows": [[x["stage"], x["count"]] for x in det["funnel"]] + [["Absent", d["counts"]["absent"]], ["Rejected", d["counts"]["rejected"]]]})
        sec.append({"title": "Students", "headers": ["Roll no", "Name", "Batch", "CGPA", "Eligible", "Registered", "Attendance", "Score %", "Qualified",
                                                     "Outcome", "Package (LPA)"],
                    "rows": [[r["rollNo"], r["name"], r["batchYear"], r["cgpa"], r["eligible"], r["registered"], r["attendance"], r["scorePct"],
                              r["qualified"], r["stage"], r.get("offerPackageLpa")] for r in det["students"]]})
        sec.append({"title": "Round-wise", "headers": ["Round", "Participants", "Passed", "Pass rate %", "Avg score"],
                    "rows": [[r["round"], r["participants"], r["passed"], r["passRatePct"], r["avgScorePct"]] for r in det["rounds"]]})
    elif kind == "student_history":
        targets = students
        if f.get("studentId"):
            _student_in_scope(s, int(f["studentId"]))
            targets = [data.summaries[int(f["studentId"])]]
        rows = []
        for x in targets:
            for p in dep.student_participation(data, x["id"]):
                if p.get("academicYear") and f.get("academicYear") and p["academicYear"] != ay:
                    continue
                if category and p["kind"] != category:
                    continue
                if not _in_range(p.get("date"), dfrom, dto):
                    continue
                rows.append([x["rollNo"], x["name"], x["batchYear"], p["category"], p["name"], p["organizer"], p.get("date"), p.get("eligible", True),
                             p.get("attendance"), p.get("scorePct"), p.get("stage"), p.get("packageLpa")])
        sec.append({"title": "Participation history", "headers": ["Roll no", "Name", "Batch", "Category", "Drive", "Company / organiser", "Date", "Eligible",
                                                                   "Attendance", "Score %", "Outcome", "Package (LPA)"], "rows": rows})
    elif kind == "assessments":
        sids = {x["id"] for x in students}
        atts = [a for a in data.attempts if a["student_id"] in sids and _in_range(a.get("created_at"), dfrom, dto)]
        by_m: Dict[str, List[float]] = {}
        for a in atts:
            by_m.setdefault(str(a.get("created_at") or "")[:7], []).append(dep.attempt_pct(a) or 0)
        sec.append({"title": "Monthly trend", "headers": ["Month", "Attempts", "Average %", "Best %"],
                    "rows": [[m, len(v), dep.avg(v), max(v)] for m, v in sorted(by_m.items())]})
        sec.append({"title": "Attempts", "headers": ["Roll no", "Name", "Batch", "Drive", "Date", "Score %", "Rounds", "Qualified", "Evaluation", "Weak topics"],
                    "rows": [[data.summaries[a["student_id"]]["rollNo"], data.summaries[a["student_id"]]["name"], data.summaries[a["student_id"]]["batchYear"],
                              (data.mock_by_id.get(a.get("mock_drive_id")) or {}).get("title"), str(a.get("created_at"))[:10], dep.attempt_pct(a),
                              "; ".join(f"{r['label']} {r['score']}/{r['total']}" for r in dep.machine_rounds(a)), bool(a.get("qualified")),
                              "Evaluated" if a["id"] in data.evaluated_attempts else "Pending", ", ".join(safe_json_parse(a.get("weak_topics_json"), []) or [])]
                             for a in atts]})
    elif kind == "leaderboard":
        lb = dep.department_leaderboards(data, ay, batch, s.user)
        sec.append({"title": f"College mock drives — {ay}", "headers": ["Rank", "College rank", "Roll no", "Name", "Batch", "Attempts", "Qualified", "Avg %", "Best %", "Score"],
                    "rows": [[r["rank"], r["collegeRank"], r["rollNo"], r["name"], r["batchYear"], r["attemptsCount"], r["qualifiedCount"], r["avgScorePct"],
                              r["bestScorePct"], r["leaderboardScore"]] for r in lb["mockDriveLeaderboard"]],
                    "note": lb["scoringCriteria"]["mockDrives"]})
        sec.append({"title": f"Company recruitment drives — {ay}", "headers": ["Rank", "College rank", "Roll no", "Name", "Batch", "Drives", "Shortlists", "Offers",
                                                                              "Company", "Package (LPA)", "Score"],
                    "rows": [[r["rank"], r["collegeRank"], r["rollNo"], r["name"], r["batchYear"], r["drivesParticipated"], r["shortlistedCount"], r["offersCount"],
                              r["placedCompany"], r["packageLpa"], r["leaderboardScore"]] for r in lb["companyDriveLeaderboard"]],
                    "note": lb["scoringCriteria"]["companyDrives"]})
    elif kind == "mentors":
        mp = mentors_payload(s, data)
        sec.append({"title": "Mentors & workload", "headers": ["Mentor", "Type", "Department", "Dept students", "Total active", "Capacity", "Workload %",
                                                               "Attestations", "Vivas", "Task reviews", "Assessments", "Overdue follow-ups"],
                    "rows": [[m["name"], m["type"], m["department"], m["deptStudents"], m["activeTotal"], m["capacity"], m["workloadPct"],
                              m["pending"]["attestations"], m["pending"]["vivas"], m["pending"]["taskReviews"], m["pending"]["assessments"],
                              m["pending"]["overdueFollowUps"]] for m in mp["mentors"]]})
        sec.append({"title": "Assignments", "headers": ["Mentor", "Type", "Student", "Allocation", "Focus", "Status", "Follow-up", "Readiness"],
                    "rows": [[m["name"], m["type"], st["name"], st["allocationType"], st["focus"], st["status"], st["followUp"], st["readiness"]]
                             for m in mp["mentors"] for st in m["students"]]})
        sec.append({"title": "Students without a mentor", "headers": ["Student", "Readiness", "Flags", "Top recommendation"],
                    "rows": [[r["name"], r["readiness"], "; ".join(r["flags"]), (r["recommendations"][0]["name"] + f" ({r['recommendations'][0]['type']})") if r["recommendations"] else None]
                             for r in mp["needsMentor"]]})
    elif kind == "interventions":
        ivs = dept_interventions(s)["interventions"]
        ivs = [i for i in ivs if (not batch or str(i.get("batch_year")) == str(batch)) and _in_range(i.get("created_at"), dfrom, dto)]
        sec.append({"title": "Interventions", "headers": ["Student", "Roll no", "Category", "Reason", "Priority", "Status", "Mentor", "Created", "Readiness before",
                                                          "Readiness now", "Change", "Verified skills before", "Now", "Assessment before %", "Now %", "Follow-ups done",
                                                          "Next follow-up", "Outcome"],
                    "rows": [[i["student_name"], i["roll_no"], i.get("category"), i["reason"], i.get("priority"), i["status"], i.get("mentor_name"),
                              str(i.get("created_at"))[:10], i.get("readiness_before"), i["currentReadiness"], i["readinessDelta"], i.get("skills_before_count"),
                              i["currentVerifiedSkills"], i.get("assessment_before"), i["currentAssessmentPct"],
                              sum(1 for x in i["followUps"] if x["status"] == "completed"), (i["nextFollowUp"] or {}).get("scheduled_date"), i.get("outcome_notes")]
                             for i in ivs]})
    else:
        raise HTTPException(status_code=404, detail="Unknown report.")

    parts = [f"Department: {s.dept}"]
    if kind not in ("students", "academic", "readiness", "skills", "skill_gaps", "placement", "mentors", "summary"):
        parts.append(f"Academic year: {ay}")
    parts.append(f"Batch: {batch or 'All'}")
    if category:
        parts.append("Category: " + ("College mock drives" if category == "mock" else "Company recruitment drives"))
    if f.get("month"):
        parts.append(f"Month: {f['month']}")
    if dfrom or dto:
        parts.append(f"Dates: {dfrom or '…'} to {dto or '…'}")
    return {"kind": kind, "title": f"{REPORT_TITLES[kind]} — {s.dept}", "subtitle": " | ".join(parts), "sections": sec}


@router.get("/dept/reports")
def dept_report_catalog(s: Scope = Depends(_scope)):
    data = s.data()
    return {"department": s.dept, "reports": [{"id": k, "title": t} for k, t in REPORTS], "academicYears": dep.academic_years(data),
            "batches": sorted({x["batchYear"] for x in data.list()}),
            "students": [{"id": x["id"], "name": x["name"], "rollNo": x["rollNo"]} for x in data.list()],
            "drives": [{"id": i["id"], "kind": i["kind"], "name": i["name"], "date": i["date"], "academicYear": i["academicYear"]}
                       for i in dep.drive_items(data, None, None)]}


@router.get("/dept/reports/{kind}")
def dept_report(kind: str, format: str = Query("json"), batch: Optional[str] = None, academicYear: Optional[str] = None,
                dateFrom: Optional[str] = None, dateTo: Optional[str] = None, category: Optional[str] = None, month: Optional[str] = None,
                studentId: Optional[int] = None, driveKind: Optional[str] = None, driveId: Optional[int] = None, s: Scope = Depends(_scope)):
    if kind not in REPORT_TITLES:
        raise HTTPException(status_code=404, detail="Unknown report.")
    for label, v in (("dateFrom", dateFrom), ("dateTo", dateTo)):
        if v:
            try:
                datetime.strptime(v[:10], "%Y-%m-%d")
            except ValueError:
                raise HTTPException(status_code=400, detail=f"{label} must be YYYY-MM-DD.")
    rep = build_report(s, kind, {"batch": batch if batch and batch.upper() != "ALL" else None, "academicYear": academicYear,
                                 "dateFrom": dateFrom[:10] if dateFrom else None, "dateTo": dateTo[:10] if dateTo else None,
                                 "category": category, "month": month, "studentId": studentId, "driveKind": driveKind, "driveId": driveId})
    fmt = format.lower()
    if fmt == "json":
        return rep
    fname = f"{s.dept}_{kind}_{datetime.now(timezone.utc).strftime('%Y%m%d')}"
    _audit(s, "DEPT_REPORT_EXPORTED", "report", kind, {"format": fmt, "batch": batch, "academicYear": academicYear, "category": category})
    if fmt == "pdf":
        return Response(build_pdf(rep["title"], rep["subtitle"], rep["sections"]), media_type="application/pdf",
                        headers={"Content-Disposition": f'attachment; filename="{fname}.pdf"'})
    if fmt in ("xlsx", "excel"):
        return Response(build_xlsx(rep["title"], rep["subtitle"], rep["sections"]), media_type=XLSX_MEDIA,
                        headers={"Content-Disposition": f'attachment; filename="{fname}.xlsx"'})
    raise HTTPException(status_code=400, detail="format must be json, pdf or xlsx.")
