"""Department Coordinator analytics: one place that turns a department's records into the figures every DC page, export
and the legacy /dept/workspace show, so a metric is computed one way wherever it appears.

Sources and rules (all figures come from stored records; nothing here is a fixed or sample value):
  * Readiness: services.consistency.compute_canonical_readiness, the same formula the T&P workspace, the student
    overview and the mentor portal use. It is recomputed (and stored, with a progress snapshot) on every load, so the
    dashboard, the directory and the student profile can never show different numbers for one student.
  * Assessment %: services.evaluations.machine_overall, counting only the rounds an attempt actually had.
  * Skills: the skill ledger (skills table). Only state = 'Verified' counts as verified. AI suggestions and
    self-declared skills are labelled as such and never contribute to a verified figure.
  * Eligibility: services.consistency.evaluate_student_eligibility (company drives) and the mock-drive CGPA / 12th rules.
"""
from . import explain
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

from fastapi import HTTPException

from ..db import query_all, safe_json_parse
from .access import OFFICER_ROLES, coordinator_department, same_text
from .consistency import (
    compute_canonical_readiness,
    compute_drive_status,
    compute_learning_gaps,
    evaluate_student_eligibility,
    get_effective_mock_result,
)
from .evaluations import machine_overall, machine_rounds

# ----------------------------------------------------------------------------------------------------------------
# definitions shared by every view
# ----------------------------------------------------------------------------------------------------------------
SUPPORT_READINESS = 70          # below this a student is flagged for support (same threshold the T&P cell uses)
BANDS = (("high", 75, "High (75–100)"), ("medium", 55, "Medium (55–74)"), ("low", 0, "Low (0–54)"))
MIN_VERIFIED_SKILLS = 2
POOR_ASSESSMENT_PCT = 40.0
LOW_CGPA = 6.5
REQUIRED_LEVEL = "Intermediate"
LEVEL_SCORE = {"Beginner": 40, "Intermediate": 60, "Advanced": 80, "Expert": 95}
TRACKED_TECHNOLOGIES = ["Python", "Java", "C", "C++", "SQL", "React", "Node.js", "Machine Learning", "JavaScript", "TypeScript", "Docker"]
SELECTED_STAGES = ("Offered", "Joined")
SHORTLIST_STAGES = ("Shortlisted", "Interviewing", "Offered", "Joined")
MOCK_CATEGORY = "College Mock Drives"
COMPANY_CATEGORY = "Company Recruitment Drives"
PROJECT_TYPES = ("github repo", "project", "github_profile", "portfolio project", "capstone")

FLAG_DEFS = {
    "low_readiness": ("academic", "Low readiness"),
    "academic": ("academic", "Academic concern"),
    "weak_technical": ("technical", "Weak technical skills"),
    "incomplete_projects": ("technical", "Incomplete projects"),
    "poor_assessment": ("assessment", "Poor assessment performance"),
    "missed_assessment": ("assessment", "Missed assessments"),
    "low_participation": ("placement", "Low placement participation"),
}
FLAG_CATEGORIES = ("academic", "technical", "assessment", "placement")


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def today() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def band_of(readiness: Optional[float]) -> str:
    r = float(readiness or 0)
    for key, floor, _ in BANDS:
        if r >= floor:
            return key
    return "low"


def avg(xs: Iterable[Optional[float]], digits: int = 1) -> Optional[float]:
    vals = [float(x) for x in xs if x is not None]
    return round(sum(vals) / len(vals), digits) if vals else None


def rate(n: int, d: int) -> Optional[float]:
    return round(n * 100.0 / d, 1) if d else None


def academic_year_of(date_str: Optional[str]) -> str:
    """Indian academic year (June–May) a date falls in, e.g. 2026-12-08 -> 2026-27."""
    s = str(date_str or "")[:10]
    try:
        y, m = int(s[:4]), int(s[5:7])
    except ValueError:
        y, m = datetime.now(timezone.utc).year, datetime.now(timezone.utc).month
    start = y if m >= 6 else y - 1
    return f"{start}-{str(start + 1)[-2:]}"


def drive_ay(row: dict, date_key: str) -> str:
    return row.get("academic_year") or academic_year_of(row.get(date_key))


def drive_month(row: dict, date_key: str) -> str:
    d = str(row.get(date_key) or "")
    return d[:7] if len(d) >= 7 and d[4] == "-" else (row.get("month_label") or "")


def attempt_pct(a: dict) -> Optional[float]:
    return machine_overall(a)["pct"]


def student_figures(student: dict) -> dict:
    """Current canonical readiness (stored if it changed), verified-skill count and latest assessment % for one student:
    the before / after values interventions record."""
    sid = student["id"]
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [sid])
    evidence = query_all("SELECT * FROM evidence_items WHERE student_id = $1", [sid])
    attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [sid])
    readiness = compute_canonical_readiness(dict(student), skills, evidence, attempts, persist=True)
    return {"readiness": readiness, "verifiedSkills": sum(1 for k in skills if k.get("state") == "Verified"),
            "latestAssessmentPct": attempt_pct(attempts[0]) if attempts else None}


def _in(ids: List[int], start: int = 1) -> Tuple[str, List[int]]:
    ids = list(ids) or [-1]
    return ",".join(f"${i}" for i in range(start, start + len(ids))), ids


# ----------------------------------------------------------------------------------------------------------------
# scope
# ----------------------------------------------------------------------------------------------------------------
def resolve_department(user: dict, requested: Optional[str] = None) -> str:
    """The department a request may read. A coordinator is pinned to their own department: naming another one is
    refused, not silently replaced, so a manipulated request is visible in the response. Officers name one."""
    if user.get("role") == "dept_coordinator":
        dept = coordinator_department(user)
        if requested and requested.strip() and requested.strip().upper() != "ALL" and not same_text(requested, dept):
            raise HTTPException(status_code=403, detail="Department Coordinators can only access their own department.")
        return dept
    if user.get("role") in OFFICER_ROLES or user.get("role") == "main_admin":
        if not requested or not requested.strip():
            raise HTTPException(status_code=400, detail="department is required.")
        return requested.strip()
    raise HTTPException(status_code=403, detail="Not permitted.")


# ----------------------------------------------------------------------------------------------------------------
# loading
# ----------------------------------------------------------------------------------------------------------------
class DeptData:
    """Every record of one department, loaded once per request."""

    def __init__(self, college_id: int, dept: str, persist_readiness: bool = True):
        from ..routes.student_routes import ROLE_REQUIREMENTS

        self.cid = college_id
        self.dept = dept
        self.role_catalog = ROLE_REQUIREMENTS
        students = query_all(
            """SELECT sp.*, u.name, u.email, u.status AS user_status FROM student_profiles sp JOIN users u ON u.id = sp.user_id
               WHERE sp.college_id = $1 AND u.status <> 'deleted' ORDER BY u.name ASC""", [college_id])
        self.students = [s for s in students if same_text(s.get("branch"), dept)]
        self.ids = [s["id"] for s in self.students]
        self.by_id = {s["id"]: s for s in self.students}
        ph, ids = _in(self.ids, 2)

        def rows(table: str, order: str = "id DESC", extra: str = "") -> List[dict]:
            return query_all(f"SELECT * FROM {table} WHERE college_id = $1 AND student_id IN ({ph}) {extra} ORDER BY {order}",
                             [college_id, *ids])

        self.skills = rows("skills", "id ASC")
        self.evidence = rows("evidence_items")
        self.attempts = rows("mock_attempts")
        self.mock_regs = rows("mock_registrations")
        self.apps = rows("drive_applications")
        self.tasks = rows("learning_tasks")
        self.interventions = rows("student_interventions")
        self.snapshots = rows("progress_snapshots", "created_at ASC, id ASC")
        self.github = rows("github_verifications")
        self.reviews = rows("assessment_reviews")
        self.requests = rows("mentor_requests")
        self.feedback = rows("mentor_feedback")
        self.meetings = rows("mentor_meetings")
        self.ai_approvals = rows("ai_approvals")
        self.allocations = query_all(
            f"""SELECT ma.*, m.name AS mentor_name, m.mentor_type, m.department AS mentor_department, m.user_id AS mentor_user_id
                FROM mentor_allocations ma JOIN mentors m ON m.id = ma.mentor_id
                WHERE ma.college_id = $1 AND ma.student_id IN ({ph}) ORDER BY ma.id DESC""", [college_id, *ids])
        self.followups = query_all(
            f"SELECT * FROM intervention_followups WHERE college_id = $1 AND student_id IN ({ph}) ORDER BY scheduled_date ASC, id ASC",
            [college_id, *ids])
        self.mentor_evals = query_all(
            f"""SELECT * FROM mentor_evaluations WHERE college_id = $1 AND student_id IN ({ph}) AND source_type = 'mock_attempt'""",
            [college_id, *ids])
        self.drives = query_all("SELECT * FROM drives WHERE college_id = $1 ORDER BY drive_date DESC, id DESC", [college_id])
        self.mock_drives = query_all("SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY scheduled_date DESC, id DESC", [college_id])
        self.policies = {p["id"]: p for p in query_all("SELECT * FROM eligibility_policies WHERE college_id = $1", [college_id])}
        self.batches = [b for b in query_all(
            "SELECT * FROM academic_batches WHERE college_id = $1 ORDER BY graduation_year DESC, id DESC", [college_id])
            if same_text(b.get("department_code"), dept)]
        self.mentors = query_all("SELECT * FROM mentors WHERE college_id = $1 AND (user_id IS NULL OR user_id NOT IN (SELECT id FROM users WHERE status = 'deleted')) ORDER BY name", [college_id])
        self._group()
        self.summaries = {s["id"]: self._summary(s, persist_readiness) for s in self.students}

    def _group(self):
        def by_student(items: List[dict]) -> Dict[int, List[dict]]:
            out: Dict[int, List[dict]] = {i: [] for i in self.ids}
            for r in items:
                out.setdefault(r["student_id"], []).append(r)
            return out
        self.g_skills = by_student(self.skills)
        self.g_evidence = by_student(self.evidence)
        self.g_attempts = by_student(self.attempts)
        self.g_regs = by_student(self.mock_regs)
        self.g_apps = by_student(self.apps)
        self.g_tasks = by_student(self.tasks)
        self.g_iv = by_student(self.interventions)
        self.g_alloc = by_student(self.allocations)
        self.g_snap = by_student(self.snapshots)
        self.g_github = by_student(self.github)
        self.drive_by_id = {d["id"]: d for d in self.drives}
        self.mock_by_id = {m["id"]: m for m in self.mock_drives}
        evaluated = {e["source_id"] for e in self.mentor_evals} | {r["attempt_id"] for r in self.reviews}
        self.evaluated_attempts = evaluated

    # ------------------------------------------------------------------------------------------------------------
    def company_eligibility(self, s: dict, d: dict) -> dict:
        policy = self.policies.get(d.get("eligibility_policy_id")) if d.get("eligibility_policy_id") else None
        return evaluate_student_eligibility(s, d, policy, self.g_skills.get(s["id"], []), self.g_attempts.get(s["id"], []))

    @staticmethod
    def mock_eligibility(s: dict, md: dict) -> dict:
        from ..routes.student_routes import _check_mock_drive_eligibility
        return _check_mock_drive_eligibility(s, md)

    def _summary(self, s: dict, persist: bool) -> dict:
        sid = s["id"]
        skills = self.g_skills.get(sid, [])
        evidence = self.g_evidence.get(sid, [])
        attempts = self.g_attempts.get(sid, [])
        readiness = compute_canonical_readiness(s, skills, evidence, attempts, persist=persist)
        verified = [k for k in skills if k.get("state") == "Verified"]
        pcts = [attempt_pct(a) for a in attempts]            # newest first
        regs = self.g_regs.get(sid, [])
        apps = self.g_apps.get(sid, [])
        absent = sum(1 for r in regs if r.get("attendance") == "absent") + sum(1 for a in apps if a.get("attendance") == "absent")
        active_alloc = [a for a in self.g_alloc.get(sid, []) if a.get("status") in ("active", "paused")]
        ivs = self.g_iv.get(sid, [])
        open_iv = next((i for i in ivs if i.get("status") != "Completed"), None)
        gaps = compute_learning_gaps(s, skills, self.role_catalog)
        projects_verified = sum(1 for e in evidence if e.get("status") == "Verified" and _is_project(e))
        projects_total = sum(1 for e in evidence if _is_project(e))
        eligible_drives = [d["id"] for d in self.drives if self.company_eligibility(s, d)["eligible"]]
        summary = {
            "id": sid,
            "name": s.get("name"),
            "email": s.get("email"),
            "rollNo": s.get("roll_no"),
            "branch": s.get("branch"),
            "division": s.get("division") or "A",
            "batchYear": str(s.get("batch_year") or ""),
            "cgpa": s.get("cgpa"),
            "backlogs": int(s.get("backlogs") or 0),
            "twelfthPct": s.get("twelfth_pct"),
            "readiness": readiness,
            "band": band_of(readiness),
            "placementStatus": s.get("placement_status") or "unplaced",
            "placedCompany": s.get("placed_company") or None,
            "packageLpa": s.get("placed_package_lpa") or 0,
            "verifiedSkills": [k["name"] for k in verified],
            "verifiedSkillsCount": len(verified),
            "pendingSkillsCount": sum(1 for k in skills if k.get("state") in ("Evidence-linked", "Observed")),
            "unverifiedSkillsCount": sum(1 for k in skills if k.get("state") in ("Claimed", "Expired")),
            "totalSkills": len(skills),
            "evidenceCompleteness": min(100, round(len(verified) * 100 / max(1, len(skills)))),
            "attemptsCount": len(attempts),
            "latestAssessmentPct": pcts[0] if pcts else None,
            "previousAssessmentPct": pcts[1] if len(pcts) > 1 else None,
            "avgAssessmentPct": avg(pcts),
            "effectiveMock": get_effective_mock_result(sid, attempts),
            "mockRegistrations": len(regs),
            "driveApplications": len(apps),
            "eligibleDrivesCount": len(eligible_drives),
            "eligibleDriveIds": eligible_drives,
            "offers": sum(1 for a in apps if a.get("stage") in SELECTED_STAGES),
            "absences": absent,
            "mentors": [{"allocationId": a["id"], "mentorId": a["mentor_id"], "name": a.get("mentor_name"), "type": a.get("mentor_type"),
                         "allocationType": a.get("allocation_type") or "General", "focus": a.get("skill_focus"), "status": a.get("status")}
                        for a in active_alloc],
            "recommendedMentors": sum(1 for a in self.g_alloc.get(sid, []) if a.get("status") == "recommended"),
            "openIntervention": ({"id": open_iv["id"], "status": open_iv.get("status"), "reason": open_iv.get("reason"),
                                  "followUpDate": open_iv.get("follow_up_date")} if open_iv else None),
            "interventionsCount": len(ivs),
            "gaps": gaps,
            "projectsVerified": projects_verified,
            "projectsTotal": projects_total,
            "activeTasks": sum(1 for t in self.g_tasks.get(sid, []) if t.get("status") in ("pending", "in_progress", "needs_revision")),
        }
        summary["flags"] = support_flags(summary)
        summary["flagCategories"] = sorted({f["category"] for f in summary["flags"]})
        summary["needsSupport"] = bool(summary["flags"])
        summary["activelyParticipating"] = bool(regs or apps or attempts)
        return summary

    # ------------------------------------------------------------------------------------------------------------
    def list(self, batch: Optional[str] = None) -> List[dict]:
        out = [self.summaries[i] for i in self.ids]
        if batch and batch.upper() != "ALL":
            out = [s for s in out if s["batchYear"] == str(batch)]
        return out


def _is_project(e: dict) -> bool:
    t = str(e.get("type") or "").lower()
    return any(p in t for p in PROJECT_TYPES) or "github.com" in str(e.get("source_url") or "").lower()


# ----------------------------------------------------------------------------------------------------------------
# support flags & recommendations
# ----------------------------------------------------------------------------------------------------------------
def _flag(code: str, detail: str) -> dict:
    category, label = FLAG_DEFS[code]
    return {"code": code, "category": category, "label": label, "detail": detail}


def support_flags(s: dict) -> List[dict]:
    flags = []
    if s["readiness"] < SUPPORT_READINESS:
        flags.append(_flag("low_readiness", f"Readiness {s['readiness']}% is below the {SUPPORT_READINESS}% support threshold."))
    academic = []
    if s["backlogs"] > 0:
        academic.append(f"{s['backlogs']} active backlog(s)")
    if float(s.get("cgpa") or 0) < LOW_CGPA:
        academic.append(f"CGPA {s.get('cgpa')} below {LOW_CGPA}")
    if academic:
        flags.append(_flag("academic", "; ".join(academic) + "."))
    missing = s["gaps"]["missingSkills"]
    if s["verifiedSkillsCount"] < MIN_VERIFIED_SKILLS or len(missing) >= 2:
        parts = [f"{s['verifiedSkillsCount']} verified skill(s)"]
        if missing:
            parts.append(f"missing for {s['gaps']['targetRole']}: {', '.join(missing[:4])}")
        flags.append(_flag("weak_technical", "; ".join(parts) + "."))
    if s["projectsVerified"] == 0:
        flags.append(_flag("incomplete_projects", f"No verified project evidence ({s['projectsTotal']} submitted, none verified)."))
    latest = s["latestAssessmentPct"]
    if latest is not None and latest < POOR_ASSESSMENT_PCT:
        flags.append(_flag("poor_assessment", f"Latest mock assessment {latest}% (below {POOR_ASSESSMENT_PCT:g}%)."))
    if s["attemptsCount"] == 0 or s["absences"] > 0:
        detail = "No mock assessment attempted yet." if s["attemptsCount"] == 0 else f"Marked absent {s['absences']} time(s)."
        flags.append(_flag("missed_assessment", detail))
    if s["placementStatus"] != "placed" and s["driveApplications"] == 0:
        flags.append(_flag("low_participation", f"Not placed and registered for no company drive ({s['eligibleDrivesCount']} eligible)."))
    return flags


def recommendations(s: dict, attempts: List[dict]) -> List[dict]:
    """Recommendations derived from the student's own records (latest weak topics, skill gaps, flags). Each one names the
    record it comes from; they are rule-based, not a language-model guess."""
    recs: List[dict] = []
    weak_topics: List[str] = []
    for a in attempts[:2]:
        for t in safe_json_parse(a.get("weak_topics_json"), []) or []:
            if isinstance(t, str) and t not in weak_topics:
                weak_topics.append(t)
    codes = {f["code"] for f in s["flags"]}
    if weak_topics:
        recs.append({"area": "Assessment", "action": f"Targeted practice on {', '.join(weak_topics[:4])}",
                     "basis": f"Weak topics recorded in the latest mock attempt(s) (latest score {s['latestAssessmentPct']}%)."})
    if "poor_assessment" in codes and attempts:
        rounds = sorted(machine_rounds(attempts[0]), key=lambda r: r["pct"] or 0)
        if rounds:
            r = rounds[0]
            recs.append({"area": "Assessment", "action": f"Remedial sessions for the {r['label']} round, then a re-attempt",
                         "basis": f"Lowest round in the latest attempt: {r['label']} {r['score']}/{r['total']}."})
    for sk in s["gaps"]["missingSkills"][:3]:
        recs.append({"area": "Skill", "action": f"Learn and get {sk} verified (project or mentor attestation)",
                     "basis": f"Required for target role {s['gaps']['targetRole']}; not in the skill ledger."})
    for sk in s["gaps"]["weakEvidenceSkills"][:3]:
        recs.append({"area": "Skill", "action": f"Submit evidence to verify {sk}",
                     "basis": "Present only as a claim or with confidence below 75%."})
    if "academic" in codes:
        recs.append({"area": "Academic", "action": "Academic counselling and a backlog-clearance plan",
                     "basis": f"CGPA {s.get('cgpa')}, {s['backlogs']} backlog(s)."})
    if "incomplete_projects" in codes:
        recs.append({"area": "Project", "action": "Complete one project and submit its repository for verification",
                     "basis": f"{s['projectsTotal']} project evidence item(s), none verified."})
    if "missed_assessment" in codes:
        recs.append({"area": "Assessment", "action": "Register for the next college mock drive",
                     "basis": "No attempt on record" if s["attemptsCount"] == 0 else f"{s['absences']} absence(s) recorded."})
    if "low_participation" in codes:
        recs.append({"area": "Placement", "action": "Register for eligible company drives" if s["eligibleDrivesCount"] else "Meet eligibility criteria for upcoming drives",
                     "basis": f"Eligible for {s['eligibleDrivesCount']} drive(s), registered for none."})
    if not s["mentors"] and s["flags"]:
        recs.append({"area": "Mentorship", "action": "Assign a mentor", "basis": "Flagged for support with no active mentor."})
    for r in recs:
        why = f"{r['basis']} So this is suggested: {r['action'][0].lower() + r['action'][1:]}."
        n_att = len(attempts)
        conf = 0.9 if r["area"] in ("Academic", "Skill", "Mentorship", "Placement") else (0.85 if n_att >= 2 else 0.65)
        r["explanation"] = explain.explanation(why, [explain.factor("Recorded fact", r["basis"]), explain.factor("Area", r["area"]),
                                                     explain.factor("Mock attempts on record", n_att)],
                                               explain.confidence(conf, "data"), "rule", ["student records"])
    return recs


def mentor_recommendations(s: dict, mentors: List[dict], active_counts: Dict[int, int], dept: str, can_assign_college: bool) -> List[dict]:
    """Mentors ranked for one student: skill overlap with the student's gaps, then the student's own department, then
    spare capacity. assignableByMe follows the allocation rules (coordinators assign only College Mentors of their
    department; everything else becomes a recommendation for the T&P cell)."""
    want = {x.lower() for x in s["gaps"]["missingSkills"] + s["gaps"]["weakEvidenceSkills"]}
    current = {m["mentorId"] for m in s["mentors"]}
    ranked = []
    for m in mentors:
        if m.get("status") == "inactive" or m["id"] in current:
            continue
        skills = [str(x) for x in (safe_json_parse(m.get("skills_json"), []) or [])]
        overlap = [x for x in skills if x.lower() in want]
        cap = int(m.get("max_capacity") or 15)
        free = cap - active_counts.get(m["id"], 0)
        if free <= 0:
            continue
        same_dept = same_text(m.get("department"), dept)
        score = len(overlap) * 10 + (5 if same_dept else 0) + min(free, 5)
        reasons = []
        if overlap:
            reasons.append(f"covers {', '.join(overlap)}")
        if same_dept:
            reasons.append("same department")
        reasons.append(f"{free} of {cap} places free")
        ranked.append({"mentorId": m["id"], "name": m["name"], "type": m.get("mentor_type"), "department": m.get("department"),
                       "skillMatch": overlap, "capacityLeft": free, "score": score, "reason": "; ".join(reasons),
                       "explanation": explain.explanation(
                           f"Suggested because this mentor {'; '.join(reasons)}.",
                           [explain.factor("Gaps covered", f"{len(overlap)} of {len(want)}" if want else "no recorded gaps"), explain.factor("Same department", "yes" if same_dept else "no"),
                            explain.factor("Places free", f"{free} of {cap}")],
                           explain.confidence((len(overlap) / len(want)) if want else 0.3, "match"), "match", ["mentor profiles", "student gaps"]),
                       "assignableByMe": can_assign_college and m.get("mentor_type") == "College Mentor" and same_dept})
    ranked.sort(key=lambda x: (-x["score"], x["name"]))
    return ranked[:3]


# ----------------------------------------------------------------------------------------------------------------
# skills
# ----------------------------------------------------------------------------------------------------------------
def skill_category(sk: dict, pending_request_skills: set) -> str:
    """verified | ai_inferred | pending | self_declared. Only the ledger's Verified state is 'verified'."""
    state = sk.get("state") or "Claimed"
    source = str(sk.get("source") or "").lower()
    if state == "Verified":
        return "verified"
    if "ai" in source.replace("-", " ").split() or "inferred" in source or "profiler" in source:
        return "ai_inferred"
    if state in ("Evidence-linked", "Observed", "Expired") or str(sk.get("name") or "").lower() in pending_request_skills:
        return "pending"
    return "self_declared"


def verified_score(sk: dict) -> Optional[int]:
    """Proficiency the ledger supports: the attested level when there is one, otherwise the verified confidence."""
    if sk.get("state") != "Verified":
        return None
    level = sk.get("proficiency_level")
    if level in LEVEL_SCORE:
        return LEVEL_SCORE[level]
    return int(sk.get("confidence") or 0)


def required_skills(student: dict, catalog: dict) -> List[str]:
    roles = safe_json_parse(student.get("target_roles_json"), []) or ["Backend Developer"]
    req = catalog.get(roles[0]) or {"mustHave": ["Python", "SQL", "REST APIs", "Git"]}
    return list(dict.fromkeys(req.get("mustHave") or []))


def skills_analysis(data: DeptData, batch: Optional[str] = None) -> dict:
    students = data.list(batch)
    sids = {s["id"] for s in students}
    pending_req: Dict[int, set] = {}
    for r in data.requests:
        if r.get("request_type") == "attestation" and r.get("status") in ("pending", "scheduled"):
            pending_req.setdefault(r["student_id"], set()).add(str(r.get("skill_name") or "").lower())
    ai_pending: Dict[int, List[dict]] = {}
    for a in data.ai_approvals:
        if a.get("suggestion_type") == "skill_verification" and a.get("status") == "pending":
            ai_pending.setdefault(a["student_id"], []).append({"title": a.get("title"), "suggestion": a.get("ai_suggestion"),
                                                               "confidence": a.get("confidence")})
    names: List[str] = []
    for t in TRACKED_TECHNOLOGIES:
        names.append(t)
    required_by: Dict[int, List[str]] = {}
    for s in students:
        st = data.by_id[s["id"]]
        required_by[s["id"]] = required_skills(st, data.role_catalog)
        for n in required_by[s["id"]]:
            if n.lower() not in {x.lower() for x in names}:
                names.append(n)
    for sk in data.skills:
        if sk["student_id"] in sids and sk["name"].lower() not in {x.lower() for x in names}:
            names.append(sk["name"])

    matrix = []
    per_skill: Dict[str, dict] = {n: {"skill": n, "verified": 0, "pending": 0, "selfDeclared": 0, "aiInferred": 0, "absent": 0,
                                      "requiredBy": 0, "requiredVerified": 0, "weak": 0, "belowRequired": 0, "missing": 0,
                                      "scores": [], "tracked": n in TRACKED_TECHNOLOGIES} for n in names}
    key = {n.lower(): n for n in names}
    for s in students:
        sid = s["id"]
        led = {k["name"].lower(): k for k in data.g_skills.get(sid, [])}
        req = {x.lower() for x in required_by[sid]}
        cells = {}
        for lname, n in key.items():
            sk = led.get(lname)
            agg = per_skill[n]
            required = lname in req
            if required:
                agg["requiredBy"] += 1
            if not sk:
                agg["absent"] += 1
                if required:
                    agg["missing"] += 1
                    cells[n] = {"category": "missing", "required": True}
                continue
            cat = skill_category(sk, pending_req.get(sid, set()))
            score = verified_score(sk)
            below = cat == "verified" and required and score is not None and score < LEVEL_SCORE[REQUIRED_LEVEL]
            agg[{"verified": "verified", "pending": "pending", "self_declared": "selfDeclared", "ai_inferred": "aiInferred"}[cat]] += 1
            if score is not None:
                agg["scores"].append(score)
            if required:
                if cat == "verified" and not below:
                    agg["requiredVerified"] += 1
                elif below:
                    agg["belowRequired"] += 1
                else:
                    agg["weak"] += 1
            cells[n] = {"category": cat, "state": sk.get("state"), "source": sk.get("source"),
                        "proficiencyLevel": sk.get("proficiency_level") if cat == "verified" else None,
                        "verifiedScore": score,
                        "unverifiedConfidence": None if cat == "verified" else sk.get("confidence"),
                        "verifiedBy": sk.get("verified_by"), "verifiedAt": sk.get("verified_at"),
                        "required": required, "belowRequired": below}
        gh = data.g_github.get(sid, [])
        matrix.append({"studentId": sid, "name": s["name"], "rollNo": s["rollNo"], "batchYear": s["batchYear"], "readiness": s["readiness"],
                       "targetRole": s["gaps"]["targetRole"], "requiredSkills": required_by[sid], "cells": cells,
                       "aiSuggestionsPending": ai_pending.get(sid, []),
                       "github": [{"repo": g.get("repo_url"), "decision": g.get("decision"), "quality": g.get("quality_rating"),
                                   "skills": safe_json_parse(g.get("skills_json"), []), "at": g.get("created_at")} for g in gh[:3]],
                       "githubLinked": bool(data.by_id[sid].get("github_project_url") or data.by_id[sid].get("github_username"))})

    total = len(students)
    gaps = []
    for n in names:
        a = per_skill[n]
        a["avgVerifiedScore"] = avg(a.pop("scores"))
        a["coveragePct"] = rate(a["verified"], total) or 0.0
        a["requiredCoveragePct"] = rate(a["requiredVerified"], a["requiredBy"])
        a["gapCount"] = a["missing"] + a["weak"] + a["belowRequired"]
        if a["requiredBy"]:
            gaps.append(a)
    gaps.sort(key=lambda x: (-x["gapCount"], x["skill"]))

    batches: Dict[str, dict] = {}
    for s in students:
        b = batches.setdefault(s["batchYear"] or "—", {"batch": s["batchYear"] or "—", "students": 0, "gaps": {}})
        b["students"] += 1
        row = next(m for m in matrix if m["studentId"] == s["id"])
        for n in row["requiredSkills"]:
            c = row["cells"].get(n) or row["cells"].get(key.get(n.lower(), n))
            g = b["gaps"].setdefault(n, {"skill": n, "required": 0, "verified": 0, "gap": 0})
            g["required"] += 1
            if c and c.get("category") == "verified" and not c.get("belowRequired"):
                g["verified"] += 1
            else:
                g["gap"] += 1
    batch_gaps = [{"batch": b["batch"], "students": b["students"],
                   "gaps": sorted(b["gaps"].values(), key=lambda g: -g["gap"])} for b in sorted(batches.values(), key=lambda x: x["batch"])]

    # improvement: verified-skill counts at the first stored snapshot vs now; verifications by month
    improvement = []
    for s in students:
        snaps = data.g_snap.get(s["id"], [])
        first = next((x for x in snaps if x.get("verified_skills") is not None), None)
        if first is not None:
            improvement.append({"studentId": s["id"], "name": s["name"], "since": first.get("created_at"),
                                "verifiedThen": first.get("verified_skills"), "verifiedNow": s["verifiedSkillsCount"],
                                "delta": s["verifiedSkillsCount"] - int(first.get("verified_skills") or 0),
                                "readinessThen": first.get("readiness"), "readinessNow": s["readiness"]})
    timeline: Dict[str, int] = {}
    for sk in data.skills:
        if sk["student_id"] in sids and sk.get("state") == "Verified" and sk.get("verified_at"):
            m = str(sk["verified_at"])[:7]
            if len(m) == 7 and m[4] == "-":
                timeline[m] = timeline.get(m, 0) + 1

    return {
        "skills": names,
        "tracked": TRACKED_TECHNOLOGIES,
        "requiredLevel": REQUIRED_LEVEL,
        "requiredScore": LEVEL_SCORE[REQUIRED_LEVEL],
        "levelScores": LEVEL_SCORE,
        "students": total,
        "distribution": [per_skill[n] for n in names],
        "gaps": gaps,
        "batchGaps": batch_gaps,
        "matrix": matrix,
        "improvement": sorted(improvement, key=lambda x: -x["delta"]),
        "verificationTimeline": [{"month": k, "verified": v} for k, v in sorted(timeline.items())],
        "aiSuggestionsPending": sum(len(v) for k, v in ai_pending.items() if k in sids),
        "definitions": {
            "verified": "Skill ledger state Verified (officer, mentor attestation or assessed evidence).",
            "pending": "Evidence linked, observed, expired or an open attestation request: awaiting verification.",
            "self_declared": "Claimed by the student with no supporting verification.",
            "ai_inferred": "Suggested by the AI profiler. Never counted as verified until a person verifies it.",
            "missing": "Required for the student's target role and absent from the ledger.",
            "belowRequired": f"Verified, but below the required {REQUIRED_LEVEL} proficiency ({LEVEL_SCORE[REQUIRED_LEVEL]}).",
        },
    }


# ----------------------------------------------------------------------------------------------------------------
# drives
# ----------------------------------------------------------------------------------------------------------------
def _mock_row_counts(data: DeptData, md: dict, students: List[dict]) -> dict:
    sids = {s["id"] for s in students}
    regs = [r for r in data.mock_regs if r["mock_drive_id"] == md["id"] and r["student_id"] in sids]
    atts = [a for a in data.attempts if a.get("mock_drive_id") == md["id"] and a["student_id"] in sids]
    attempted = {a["student_id"] for a in atts}
    reg_ids = {r["student_id"] for r in regs} | attempted
    attended = {r["student_id"] for r in regs if r.get("attendance") == "present"} | attempted
    absent = {r["student_id"] for r in regs if r.get("attendance") == "absent"} - attempted
    qualified = {a["student_id"] for a in atts if a.get("qualified")} | {r["student_id"] for r in regs if r.get("qualified")}
    eligible = sum(1 for s in students if DeptData.mock_eligibility(data.by_id[s["id"]], md)["eligible"])
    pcts = [attempt_pct(a) for a in atts]
    return {"eligible": eligible, "ineligible": len(students) - eligible, "registered": len(reg_ids), "attended": len(attended),
            "absent": len(absent), "qualified": len(qualified), "shortlisted": None, "rejected": None, "selected": None,
            "avgScorePct": avg(pcts)}


def _company_row_counts(data: DeptData, d: dict, students: List[dict]) -> dict:
    sids = {s["id"] for s in students}
    apps = [a for a in data.apps if a["drive_id"] == d["id"] and a["student_id"] in sids]
    eligible = sum(1 for s in students if d["id"] in s["eligibleDriveIds"])
    return {"eligible": eligible, "ineligible": len(students) - eligible, "registered": len(apps),
            "attended": sum(1 for a in apps if a.get("attendance") == "present"),
            "absent": sum(1 for a in apps if a.get("attendance") == "absent"),
            "qualified": sum(1 for a in apps if a.get("assessment_qualified")),
            "shortlisted": sum(1 for a in apps if a.get("stage") in SHORTLIST_STAGES),
            "rejected": sum(1 for a in apps if a.get("stage") == "Rejected"),
            "selected": sum(1 for a in apps if a.get("stage") in SELECTED_STAGES),
            "avgScorePct": avg([a.get("assessment_score") for a in apps if a.get("assessment_score")])}


def drive_items(data: DeptData, academic_year: Optional[str] = None, batch: Optional[str] = None) -> List[dict]:
    students = data.list(batch)
    items = []
    for md in data.mock_drives:
        ay = drive_ay(md, "scheduled_date")
        if academic_year and academic_year != "ALL" and ay != academic_year:
            continue
        items.append({"id": md["id"], "kind": "mock", "category": MOCK_CATEGORY, "academicYear": ay,
                      "month": drive_month(md, "scheduled_date"), "name": md.get("title"),
                      "organizer": md.get("company_name") or md.get("organizer") or "T&P Cell", "role": md.get("target_role"),
                      "date": md.get("scheduled_date"), "time": md.get("scheduled_time"),
                      "description": md.get("description") or md.get("requirement_text") or "",
                      "rounds": safe_json_parse(md.get("rounds_config_json"), []) or [],
                      "recruitment": {"minCgpa": md.get("min_cgpa"), "minTwelfthPct": md.get("min_twelfth_pct"),
                                      "durationMinutes": md.get("duration_minutes"), "retakePolicy": md.get("retake_policy")},
                      "status": compute_drive_status({"drive_date": md.get("scheduled_date"),
                                                      "status_override": md.get("status") if md.get("status") in ("completed", "ongoing", "upcoming") else None}),
                      "counts": _mock_row_counts(data, md, students)})
    for d in data.drives:
        ay = drive_ay(d, "drive_date")
        if academic_year and academic_year != "ALL" and ay != academic_year:
            continue
        policy = data.policies.get(d.get("eligibility_policy_id")) if d.get("eligibility_policy_id") else None
        items.append({"id": d["id"], "kind": "company", "category": COMPANY_CATEGORY, "academicYear": ay,
                      "month": drive_month(d, "drive_date"), "name": f"{d['company_name']} — {d['role_title']}",
                      "organizer": d["company_name"], "role": d["role_title"], "date": d["drive_date"], "time": None,
                      "description": f"{d.get('location') or ''} · {d.get('room') or ''}".strip(" ·"),
                      "rounds": safe_json_parse(d.get("rounds_config_json"), []) or [],
                      "recruitment": {"packageLpa": d.get("package_lpa"), "location": d.get("location"), "room": d.get("room"),
                                      "mustHave": safe_json_parse(d.get("must_have_skills_json"), []),
                                      "preferred": safe_json_parse(d.get("preferred_skills_json"), []),
                                      "registrationDeadline": d.get("registration_deadline"),
                                      "policy": ({"name": policy.get("name"), "version": policy.get("version"), "minCgpa": policy.get("min_cgpa"),
                                                  "maxBacklogs": policy.get("max_backlogs"), "minVerifiedSkills": policy.get("min_verified_skills"),
                                                  "minMockScore": policy.get("min_mock_score")} if policy else None)},
                      "status": compute_drive_status(d),
                      "counts": _company_row_counts(data, d, students)})
    items.sort(key=lambda x: (str(x["date"] or ""), x["id"]), reverse=True)
    return items


def academic_years(data: DeptData) -> List[str]:
    ays = {drive_ay(m, "scheduled_date") for m in data.mock_drives} | {drive_ay(d, "drive_date") for d in data.drives}
    ays.add(academic_year_of(today()))
    return sorted(ays, reverse=True)


def drive_detail(data: DeptData, kind: str, drive_id: int, batch: Optional[str] = None) -> dict:
    students = data.list(batch)
    if kind == "mock":
        md = data.mock_by_id.get(drive_id)
        if not md:
            raise HTTPException(status_code=404, detail="Drive not found.")
        item = next(i for i in drive_items(data, None, batch) if i["kind"] == "mock" and i["id"] == drive_id)
        rows = []
        round_stats: Dict[str, dict] = {}
        for s in students:
            st = data.by_id[s["id"]]
            reg = next((r for r in data.g_regs.get(s["id"], []) if r["mock_drive_id"] == drive_id), None)
            att = next((a for a in data.g_attempts.get(s["id"], []) if a.get("mock_drive_id") == drive_id), None)
            elig = DeptData.mock_eligibility(st, md)
            rounds = machine_rounds(att) if att else []
            for r in rounds:
                rs = round_stats.setdefault(r["label"], {"round": r["label"], "participants": 0, "scores": [], "passed": 0})
                rs["participants"] += 1
                rs["scores"].append(r["pct"])
                if (r["pct"] or 0) >= 50:
                    rs["passed"] += 1
            if not (reg or att) and not elig["eligible"]:
                status = "Ineligible"
            elif att:
                status = "Qualified" if att.get("qualified") else "Attempted"
            elif reg:
                status = "Absent" if reg.get("attendance") == "absent" else "Registered"
            else:
                status = "Not registered"
            rows.append({"studentId": s["id"], "name": s["name"], "rollNo": s["rollNo"], "batchYear": s["batchYear"], "cgpa": s["cgpa"],
                         "eligible": elig["eligible"], "eligibilityReasons": elig["reasons"], "registered": bool(reg or att),
                         "attendance": "present" if att else (reg or {}).get("attendance") if reg else None,
                         "scorePct": attempt_pct(att) if att else None, "rounds": rounds,
                         "qualified": bool(att and att.get("qualified")) or bool(reg and reg.get("qualified")),
                         "proctoring": (att or {}).get("proctoring_status"), "outcome": status, "stage": status,
                         "weakTopics": safe_json_parse((att or {}).get("weak_topics_json"), []) if att else []})
    else:
        d = data.drive_by_id.get(drive_id)
        if not d:
            raise HTTPException(status_code=404, detail="Drive not found.")
        item = next(i for i in drive_items(data, None, batch) if i["kind"] == "company" and i["id"] == drive_id)
        rows = []
        round_stats = {}
        for s in students:
            st = data.by_id[s["id"]]
            app = next((a for a in data.g_apps.get(s["id"], []) if a["drive_id"] == drive_id), None)
            elig = data.company_eligibility(st, d)
            results = safe_json_parse((app or {}).get("round_results_json"), {}) or {}
            if isinstance(results, dict):
                for rname, val in results.items():
                    rs = round_stats.setdefault(rname, {"round": rname, "participants": 0, "scores": [], "passed": 0})
                    rs["participants"] += 1
                    v = val.get("result") if isinstance(val, dict) else val
                    sc = val.get("score") if isinstance(val, dict) else (val if isinstance(val, (int, float)) else None)
                    if sc is not None:
                        rs["scores"].append(float(sc))
                    if str(v).lower() in ("pass", "passed", "cleared", "qualified", "true") or (isinstance(v, (int, float)) and v >= 50):
                        rs["passed"] += 1
            stage = (app or {}).get("stage") or ("Not registered" if elig["eligible"] else "Ineligible")
            rows.append({"studentId": s["id"], "name": s["name"], "rollNo": s["rollNo"], "batchYear": s["batchYear"], "cgpa": s["cgpa"],
                         "eligible": elig["eligible"], "eligibilityReasons": elig["ruleResults"], "registered": bool(app),
                         "attendance": (app or {}).get("attendance") if app else None,
                         "scorePct": (app or {}).get("assessment_score") if app else None,
                         "qualified": bool((app or {}).get("assessment_qualified")), "rounds": results,
                         "stage": stage, "outcome": stage,
                         "offerPackageLpa": (app or {}).get("offer_package_lpa") or (d.get("package_lpa") if stage in SELECTED_STAGES else None),
                         "rejectionReason": (app or {}).get("rejection_reason"), "feedback": (app or {}).get("interview_feedback")})
    rounds = [{"round": r["round"], "participants": r["participants"], "passed": r["passed"],
               "avgScorePct": avg(r["scores"]), "passRatePct": rate(r["passed"], r["participants"])} for r in round_stats.values()]
    by_batch: Dict[str, dict] = {}
    for r in rows:
        b = by_batch.setdefault(r["batchYear"] or "—", {"batch": r["batchYear"] or "—", "students": 0, "eligible": 0, "registered": 0,
                                                      "attended": 0, "qualified": 0, "selected": 0})
        b["students"] += 1
        b["eligible"] += int(bool(r["eligible"]))
        b["registered"] += int(bool(r["registered"]))
        b["attended"] += int(r.get("attendance") == "present")
        b["qualified"] += int(bool(r["qualified"]))
        b["selected"] += int(r["stage"] in SELECTED_STAGES)
    c = item["counts"]
    funnel = [{"stage": "Eligible", "count": c["eligible"]}, {"stage": "Registered", "count": c["registered"]},
              {"stage": "Attended", "count": c["attended"]}, {"stage": "Qualified", "count": c["qualified"]}]
    if kind == "company":
        funnel += [{"stage": "Shortlisted", "count": c["shortlisted"]}, {"stage": "Selected", "count": c["selected"]}]
    return {"drive": item, "students": rows, "rounds": rounds, "batches": sorted(by_batch.values(), key=lambda x: x["batch"]),
            "funnel": funnel,
            "rates": {"registrationPct": rate(c["registered"], c["eligible"]), "attendancePct": rate(c["attended"], c["registered"]),
                      "qualificationPct": rate(c["qualified"], c["attended"]),
                      "shortlistPct": rate(c["shortlisted"] or 0, c["qualified"] or c["attended"]) if kind == "company" else None,
                      "selectionPct": rate(c["selected"] or 0, c["registered"]) if kind == "company" else None}}


def drive_analytics(data: DeptData, academic_year: Optional[str], batch: Optional[str], category: Optional[str] = None) -> dict:
    items = drive_items(data, academic_year, batch)
    if category in ("mock", "company"):
        items = [i for i in items if i["kind"] == category]
    students = data.list(batch)

    def total(items_, key):
        return sum(int(i["counts"].get(key) or 0) for i in items_)

    def funnel(items_):
        return {k: total(items_, k) for k in ("eligible", "ineligible", "registered", "attended", "absent", "qualified", "shortlisted", "rejected", "selected")}

    overall = funnel(items)
    company = [i for i in items if i["kind"] == "company"]
    mock = [i for i in items if i["kind"] == "mock"]
    cf = funnel(company)
    conversion = {
        "registrationPct": rate(overall["registered"], overall["eligible"]),
        "attendancePct": rate(overall["attended"], overall["registered"]),
        "qualificationPct": rate(overall["qualified"], overall["attended"]),
        "shortlistPct": rate(cf["shortlisted"], cf["attended"] or cf["registered"]),
        "selectionPct": rate(cf["selected"], cf["registered"]),
    }
    company_stats: Dict[str, dict] = {}
    for i in company:
        c = company_stats.setdefault(i["organizer"], {"company": i["organizer"], "drives": 0, "eligible": 0, "registered": 0, "attended": 0,
                                                     "shortlisted": 0, "selected": 0, "packages": []})
        c["drives"] += 1
        for k in ("eligible", "registered", "attended", "shortlisted", "selected"):
            c[k] += int(i["counts"].get(k) or 0)
        if i["counts"].get("selected"):
            c["packages"].append(float(i["recruitment"].get("packageLpa") or 0))
    companies = []
    for c in company_stats.values():
        pk = c.pop("packages")
        c["selectionPct"] = rate(c["selected"], c["registered"])
        c["maxPackageLpa"] = max(pk) if pk else None
        companies.append(c)
    monthly: Dict[str, dict] = {}
    for i in items:
        m = monthly.setdefault(i["month"] or "—", {"month": i["month"] or "—", "mockDrives": 0, "companyDrives": 0, "registered": 0, "attended": 0, "selected": 0})
        m["mockDrives" if i["kind"] == "mock" else "companyDrives"] += 1
        m["registered"] += int(i["counts"]["registered"] or 0)
        m["attended"] += int(i["counts"]["attended"] or 0)
        m["selected"] += int(i["counts"].get("selected") or 0)
    # batch-wise: per batch, distinct participants and selections across the year's drives
    ids_in_year_company = {i["id"] for i in company}
    ids_in_year_mock = {i["id"] for i in mock}
    batch_rows: Dict[str, dict] = {}
    for s in students:
        b = batch_rows.setdefault(s["batchYear"] or "—", {"batch": s["batchYear"] or "—", "students": 0, "participated": 0,
                                                        "mockParticipants": 0, "companyParticipants": 0, "selected": 0, "placed": 0})
        b["students"] += 1
        apps = [a for a in data.g_apps.get(s["id"], []) if a["drive_id"] in ids_in_year_company]
        mocks = [r for r in data.g_regs.get(s["id"], []) if r["mock_drive_id"] in ids_in_year_mock] + \
                [a for a in data.g_attempts.get(s["id"], []) if a.get("mock_drive_id") in ids_in_year_mock]
        b["participated"] += int(bool(apps or mocks))
        b["mockParticipants"] += int(bool(mocks))
        b["companyParticipants"] += int(bool(apps))
        b["selected"] += int(any(a.get("stage") in SELECTED_STAGES for a in apps))
        b["placed"] += int(s["placementStatus"] == "placed")
    for b in batch_rows.values():
        b["participationPct"] = rate(b["participated"], b["students"])
        b["selectionPct"] = rate(b["selected"], b["companyParticipants"])
    rounds: Dict[str, dict] = {}
    for i in items:
        if i["kind"] == "mock":
            for a in data.attempts:
                if a.get("mock_drive_id") == i["id"] and a["student_id"] in {s["id"] for s in students}:
                    for r in machine_rounds(a):
                        x = rounds.setdefault(f"Mock · {r['label']}", {"round": f"Mock · {r['label']}", "participants": 0, "scores": []})
                        x["participants"] += 1
                        x["scores"].append(r["pct"])
        else:
            for a in data.apps:
                if a["drive_id"] == i["id"] and a["student_id"] in {s["id"] for s in students}:
                    res = safe_json_parse(a.get("round_results_json"), {}) or {}
                    if isinstance(res, dict):
                        for rname, val in res.items():
                            x = rounds.setdefault(f"Company · {rname}", {"round": f"Company · {rname}", "participants": 0, "scores": []})
                            x["participants"] += 1
                            sc = val.get("score") if isinstance(val, dict) else (val if isinstance(val, (int, float)) else None)
                            if sc is not None:
                                x["scores"].append(float(sc))
    round_rows = [{"round": r["round"], "participants": r["participants"], "avgScorePct": avg(r["scores"])} for r in rounds.values()]
    history = []
    for ay in academic_years(data):
        its = drive_items(data, ay, batch)
        f = funnel(its)
        cf_ = funnel([i for i in its if i["kind"] == "company"])
        history.append({"academicYear": ay, "drives": len(its), "mockDrives": sum(1 for i in its if i["kind"] == "mock"),
                        "companyDrives": sum(1 for i in its if i["kind"] == "company"), "registered": f["registered"],
                        "attended": f["attended"], "selected": cf_["selected"], "registrationPct": rate(f["registered"], f["eligible"]),
                        "selectionPct": rate(cf_["selected"], cf_["registered"])})
    return {"academicYear": academic_year, "totals": overall, "companyTotals": cf, "mockTotals": funnel(mock), "conversion": conversion,
            "funnel": [{"stage": k.title(), "count": overall[k]} for k in ("eligible", "registered", "attended", "qualified")] +
                      [{"stage": "Shortlisted", "count": cf["shortlisted"]}, {"stage": "Selected", "count": cf["selected"]}],
            "eligibility": {"eligible": overall["eligible"], "ineligible": overall["ineligible"]},
            "companies": sorted(companies, key=lambda c: -c["registered"]),
            "monthly": sorted(monthly.values(), key=lambda m: m["month"]),
            "batches": sorted(batch_rows.values(), key=lambda b: b["batch"]),
            "rounds": round_rows, "history": history, "drivesCount": len(items)}


def student_participation(data: DeptData, sid: int) -> List[dict]:
    out = []
    for r in data.g_regs.get(sid, []):
        md = data.mock_by_id.get(r["mock_drive_id"]) or {}
        att = next((a for a in data.g_attempts.get(sid, []) if a.get("mock_drive_id") == r["mock_drive_id"]), None)
        out.append({"kind": "mock", "driveId": r["mock_drive_id"], "category": MOCK_CATEGORY, "name": md.get("title"),
                    "organizer": md.get("company_name") or md.get("organizer") or "T&P Cell", "date": md.get("scheduled_date"),
                    "academicYear": drive_ay(md, "scheduled_date") if md else None, "attendance": "present" if att else r.get("attendance"),
                    "scorePct": attempt_pct(att) if att else None, "stage": ("Qualified" if att and att.get("qualified") else "Attempted") if att else
                    ("Absent" if r.get("attendance") == "absent" else "Registered"), "packageLpa": None})
    seen = {o["driveId"] for o in out}
    for a in data.g_attempts.get(sid, []):
        if a.get("mock_drive_id") in seen:
            continue
        md = data.mock_by_id.get(a.get("mock_drive_id")) or {}
        out.append({"kind": "mock", "driveId": a.get("mock_drive_id"), "category": MOCK_CATEGORY, "name": md.get("title") or "Mock assessment",
                    "organizer": md.get("company_name") or md.get("organizer") or "T&P Cell", "date": md.get("scheduled_date") or str(a.get("created_at"))[:10],
                    "academicYear": drive_ay(md, "scheduled_date") if md else academic_year_of(str(a.get("created_at"))), "attendance": "present",
                    "scorePct": attempt_pct(a), "stage": "Qualified" if a.get("qualified") else "Attempted", "packageLpa": None})
    for a in data.g_apps.get(sid, []):
        d = data.drive_by_id.get(a["drive_id"]) or {}
        out.append({"kind": "company", "driveId": a["drive_id"], "category": COMPANY_CATEGORY,
                    "name": f"{d.get('company_name')} — {d.get('role_title')}", "organizer": d.get("company_name"), "date": d.get("drive_date"),
                    "academicYear": drive_ay(d, "drive_date") if d else None, "attendance": a.get("attendance"),
                    "scorePct": a.get("assessment_score"), "stage": a.get("stage"), "eligible": bool(a.get("eligible")),
                    "rounds": safe_json_parse(a.get("round_results_json"), {}),
                    "packageLpa": (a.get("offer_package_lpa") or d.get("package_lpa")) if a.get("stage") in SELECTED_STAGES else None})
    out.sort(key=lambda x: str(x.get("date") or ""), reverse=True)
    return out


def department_leaderboards(data: DeptData, academic_year: str, batch: Optional[str], user: dict) -> dict:
    """The college's annual leaderboards (one scoring formula for everyone), restricted to this department and re-ranked
    within it. The college-wide rank is kept for context."""
    from ..routes.placement_ops_routes import annual_leaderboards

    board = annual_leaderboards(academicYear=academic_year, collegeId=data.cid, current_user=user)
    ids = {s["id"] for s in data.list(batch)}

    def scoped(rows):
        out = []
        for r in rows:
            if r["studentId"] in ids:
                out.append({**r, "collegeRank": r["rank"]})
        for i, r in enumerate(out):
            r["rank"] = i + 1
        return out

    return {"academicYear": academic_year, "scoringCriteria": board["scoringCriteria"],
            "mockDriveLeaderboard": scoped(board["mockDriveLeaderboard"]),
            "companyDriveLeaderboard": scoped(board["companyDriveLeaderboard"]),
            "academicYears": academic_years(data)}
