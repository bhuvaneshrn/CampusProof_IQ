"""Mentor records: the chronological activity history (My History) and student-wise reports (Feedback & Reports).

Both are built from the stored records of completed work: attestation events, verification decisions, assessment and
interview reviews, viva evaluations, tasks and submission reviews, meetings, follow-ups, feedback and interventions.
A mentor only sees their own activity, and reports only cover students allocated to them (now or before).
"""
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from ..db import query_all, query_one, safe_json_parse
from ..services import attestations as att
from ..services import evaluations as ev
from ..services import learning_tasks as lt
from ..services import progress as pg
from .mentor_routes import Scope, _in, _is_github, _now_iso, _progress_comparisons, _scope, _students, _today

router = APIRouter()

ACTIVITY_TYPES = {
    "attestation": "Attestation decision",
    "verification": "Verification decision",
    "assessment_review": "Assessment evaluation",
    "interview_review": "Interview rubric review",
    "viva": "Walkthrough / viva evaluation",
    "task_assigned": "Task assigned",
    "submission_review": "Submission review",
    "meeting": "Student meeting",
    "follow_up": "Follow-up",
    "feedback": "Feedback & recommendations",
    "intervention": "Intervention",
}
ATTESTATION_DECISIONS = {"approved": "Approved", "rejected": "Rejected", "resubmission_requested": "Resubmission requested",
                         "practical_recorded": "Practical recorded"}
SKILL_DECISIONS = {"MENTOR_SKILL_VERIFY": "Approved", "MENTOR_SKILL_REJECT": "Rejected", "MENTOR_SKILL_EXPIRE": "Expired"}
EVIDENCE_DECISIONS = {"EVIDENCE_VERIFIED": "Approved", "EVIDENCE_REJECTED": "Rejected", "EVIDENCE_NEEDS INFO": "Needs info",
                      "EVIDENCE_NEEDS_INFO": "Needs info"}
POSITIVE = {"Approved", "Verified", "Pass", "Passed", "Completed", "Interview ready", "Held"}
NEGATIVE = {"Rejected", "Fail", "Not yet competent", "Not ready", "Missed", "Expired"}


def _txt(*parts: Optional[str]) -> Optional[str]:
    out = [str(p).strip() for p in parts if p and str(p).strip()]
    return " • ".join(out) or None


def _pct_label(v: Any) -> Optional[str]:
    return None if v is None else f"{round(float(v), 1):g}%"


def _activity(kind: str, ref: str, at: Any, student_id: Optional[int], title: str, outcome: Optional[str], status: Optional[str],
              mentor: Optional[str], comments: Optional[str], link: Optional[dict], score: Any = None) -> dict:
    stamp = str(at or "").replace(" ", "T")
    return {"id": f"{kind}:{ref}", "type": kind, "typeLabel": ACTIVITY_TYPES[kind], "at": stamp, "studentId": student_id, "title": title,
            "outcome": outcome, "status": status, "mentor": mentor, "comments": comments, "link": link, "score": score,
            "tone": "good" if outcome in POSITIVE else "bad" if outcome in NEGATIVE else "neutral"}


def _where_in(column: str, ids: List[int], start: int):
    ph, params = _in(ids, start)
    return f"{column} IN ({ph})", params


def mentor_activities(s: Scope) -> List[dict]:
    """Every completed activity this mentor performed, newest first."""
    uid, mid, me = s.user["id"], s.mid, s.user["name"]
    out: List[dict] = []

    # attestation decisions (each decision on each attempt is its own event)
    decided_requests = set()
    for e in query_all(
            """SELECT ae.*, mr.skill_name, mr.title AS request_title, mr.status AS request_status FROM attestation_events ae
               JOIN mentor_requests mr ON mr.id = ae.request_id WHERE ae.actor_id = $1 AND mr.college_id = $2 ORDER BY ae.id""", [uid, s.cid]):
        if e["event"] not in ATTESTATION_DECISIONS:
            continue
        decided_requests.add(e["request_id"])
        out.append(_activity("attestation", f"e{e['id']}", e["created_at"], e.get("student_id"), e.get("skill_name") or e.get("request_title") or "Attestation",
                             ATTESTATION_DECISIONS[e["event"]], att.label(e.get("to_status")), e.get("actor_name") or me,
                             _txt(e.get("proficiency_level") and f"Proficiency: {e['proficiency_level']}", e.get("comments"), e.get("corrections")),
                             {"page": "attestation", "filter": {"requestId": e["request_id"], "status": "all"}}, e.get("score")))
    # older decisions recorded before the event log existed
    for r in query_all("""SELECT * FROM mentor_requests WHERE decided_by = $1 AND college_id = $2 AND request_type = 'attestation'
                          AND status IN ('completed', 'rejected')""", [uid, s.cid]):
        if r["id"] in decided_requests:
            continue
        out.append(_activity("attestation", f"r{r['id']}", r.get("decided_at") or r.get("updated_at"), r["student_id"], r.get("skill_name") or r["title"],
                             "Approved" if r["status"] == "completed" else "Rejected", att.label(r["status"]), me,
                             _txt(r.get("proficiency_level") and f"Proficiency: {r['proficiency_level']}", r.get("outcome_notes")),
                             {"page": "attestation", "filter": {"requestId": r["id"], "status": "all"}}, r.get("score")))

    # verification decisions: skill assessments and evidence decisions (audit log), GitHub project checks (own table)
    audits = query_all("""SELECT id, action, target_type, target_id, details_json, created_at FROM audit_logs
                          WHERE actor_id = $1 AND (action LIKE 'MENTOR_SKILL_%' OR action LIKE 'EVIDENCE_%') ORDER BY id""", [uid])
    ev_ids = [int(a["target_id"]) for a in audits if a["action"].startswith("EVIDENCE_") and str(a.get("target_id") or "").isdigit()]
    evidence = {}
    if ev_ids:
        cond, params = _where_in("id", ev_ids, 1)
        evidence = {e["id"]: e for e in query_all(f"SELECT id, student_id, title, type, source_url, college_id FROM evidence_items WHERE {cond}", params)}
    for a in audits:
        d = safe_json_parse(a.get("details_json"), {}) or {}
        if a["action"] in SKILL_DECISIONS:
            out.append(_activity("verification", f"a{a['id']}", a["created_at"], d.get("studentId"), f"Skill: {d.get('skill') or 'competency'}",
                                 SKILL_DECISIONS[a["action"]], "Skill " + SKILL_DECISIONS[a["action"]].lower(), me, d.get("notes"),
                                 {"page": "skills", "filter": {"studentId": d.get("studentId")}}))
        elif a["action"] in EVIDENCE_DECISIONS:
            e = evidence.get(int(a["target_id"])) if str(a.get("target_id") or "").isdigit() else None
            if not e or e.get("college_id") != s.cid or _is_github(e):
                continue   # GitHub decisions are listed from github_verifications below
            out.append(_activity("verification", f"a{a['id']}", a["created_at"], e["student_id"], f"Evidence: {d.get('title') or e.get('title')}",
                                 EVIDENCE_DECISIONS[a["action"]], "Evidence " + EVIDENCE_DECISIONS[a["action"]].lower(), me, d.get("note"),
                                 {"page": "skills", "filter": {"studentId": e["student_id"]}}))
    for g in query_all("SELECT * FROM github_verifications WHERE verifier_id = $1 AND college_id = $2", [uid, s.cid]):
        decision = {"Verified": "Approved", "Rejected": "Rejected"}.get(g["decision"], g["decision"])
        out.append(_activity("verification", f"g{g['id']}", g["created_at"], g["student_id"], f"GitHub project: {g.get('repo_url')}", decision,
                             f"Project {g['decision'].lower()}", g.get("verifier_name") or me,
                             _txt(g.get("ownership") and f"Ownership: {g['ownership']}", g.get("comments"), g.get("observations")),
                             {"page": "github", "filter": {}}))

    # assessment evaluations (versioned reviews, plus the earlier single-rubric evaluations)
    for r in query_all("SELECT * FROM assessment_reviews WHERE mentor_id = $1", [mid]):
        out.append(_activity("assessment_review", str(r["id"]), r["created_at"], r["student_id"], f"Mock assessment #{r['attempt_id']} (review v{r.get('version') or 1})",
                             r.get("final_result"), r.get("verdict"), r.get("mentor_name") or me,
                             _txt(f"Mentor {_pct_label(r.get('mentor_pct'))} vs automated {r.get('machine_score')}/{r.get('machine_max')}" if r.get("mentor_pct") is not None else None,
                                  r.get("comments"), r.get("recommendations") and f"Recommendations: {r['recommendations']}"),
                             {"page": "assessment", "filter": {"attemptId": r["attempt_id"], "status": "all"}}, r.get("mentor_pct")))
    for r in query_all("SELECT * FROM mentor_evaluations WHERE mentor_id = $1", [mid]):
        kind = "assessment_review" if r["source_type"] == "mock_attempt" else "interview_review"
        p = ev.pct(r.get("total_score"), r.get("max_score"))
        out.append(_activity(kind, f"legacy{r['id']}", r.get("updated_at") or r["created_at"], r["student_id"],
                             "Mock assessment rubric" if kind == "assessment_review" else "Mock interview rubric", r.get("verdict"), "Evaluated", me,
                             _txt(f"Score {r.get('total_score')}/{r.get('max_score')}", r.get("comments")),
                             {"page": "assessment", "filter": {"attemptId": r["source_id"], "status": "all"}} if kind == "assessment_review" else {"page": "rubric", "filter": {"view": "queue"}}, p))

    # interview rubric reports
    for r in query_all("SELECT * FROM interview_reviews WHERE mentor_id = $1", [mid]):
        out.append(_activity("interview_review", str(r["id"]), r["created_at"], r["student_id"], r.get("title") or "Interview review", r.get("readiness"),
                             "Report recorded", r.get("mentor_name") or me,
                             _txt(f"Overall {_pct_label(r.get('overall_pct'))}", r.get("recommendations") and f"Recommendations: {r['recommendations']}"),
                             {"page": "rubric", "filter": {"reportId": r["id"]}}, r.get("overall_pct")))

    # walkthrough / viva evaluations
    for v in query_all("SELECT * FROM viva_evaluations WHERE mentor_id = $1", [mid]):
        out.append(_activity("viva", str(v["id"]), v["created_at"], v["student_id"], f"{v.get('subject_label') or 'Walkthrough'} (attempt {v.get('attempt_no') or 1})",
                             ev.VIVA_OUTCOMES.get(v.get("outcome"), v.get("outcome")), v.get("verdict"), v.get("evaluator_name") or me,
                             _txt(f"Score {_pct_label(v.get('score_pct'))}", v.get("comments"), v.get("recommendations") and f"Recommendations: {v['recommendations']}"),
                             {"page": "walkthrough", "filter": {"requestId": v["request_id"]}}, v.get("score_pct")))

    # task assignments and submission reviews
    for t in query_all("SELECT * FROM learning_tasks WHERE (mentor_id = $1 OR assigned_by = $2) AND college_id = $3", [mid, uid, s.cid]):
        out.append(_activity("task_assigned", str(t["id"]), t.get("assigned_at") or t.get("created_at"), t["student_id"], t["title"],
                             "Assigned", f"Now: {lt.STATUS_LABELS.get(t.get('status'), t.get('status'))}", me,
                             _txt(t.get("skill_name") and f"Skill: {t['skill_name']}", t.get("due_date") and f"Due {str(t['due_date'])[:10]}",
                                  t.get("priority") and f"Priority: {t['priority']}"),
                             {"page": "tasks", "filter": {"taskId": t["id"], "status": "all"}}))
    for sub in query_all("""SELECT sub.*, t.title FROM learning_task_submissions sub JOIN learning_tasks t ON t.id = sub.task_id
                            WHERE sub.reviewer_id = $1 AND sub.reviewed_at IS NOT NULL AND sub.college_id = $2""", [uid, s.cid]):
        approved = sub.get("decision") == "approve" or sub.get("status") == "approved"
        out.append(_activity("submission_review", str(sub["id"]), sub["reviewed_at"], sub["student_id"], f"{sub['title']} (attempt {sub.get('attempt_no') or 1})",
                             "Approved" if approved else "Revision requested", "Late submission" if sub.get("late") else "On time",
                             sub.get("reviewer_name") or me, _txt(sub.get("score") is not None and f"Score {sub['score']}", sub.get("feedback"), sub.get("corrections")),
                             {"page": "tasks", "filter": {"taskId": sub["task_id"], "status": "all"}}, sub.get("score")))

    # meetings (held, missed or cancelled) and completed follow-ups; private notes are summarised for the mentor only
    for m in query_all("SELECT * FROM mentor_meetings WHERE mentor_id = $1", [mid]):
        link = {"page": "meetings", "filter": {"studentId": m["student_id"], "view": "all"}}
        if m.get("status") in ("completed", "missed", "cancelled"):
            outcome = {"completed": "Held", "missed": "Missed", "cancelled": "Cancelled"}[m["status"]]
            out.append(_activity("meeting", str(m["id"]), m.get("scheduled_at"), m["student_id"], m["title"], outcome,
                                 f"Follow-up {m['follow_up_status']}" if m.get("follow_up_status") in ("pending", "done") else m.get("meeting_type"), me,
                                 _txt(m.get("recommendations") and f"Recommendations: {m['recommendations']}", m.get("action_items") and f"Actions: {m['action_items']}"),
                                 link))
        if m.get("follow_up_status") == "done":
            out.append(_activity("follow_up", str(m["id"]), m.get("follow_up_completed_at") or m.get("updated_at"), m["student_id"], f"Follow-up: {m['title']}",
                                 "Completed", f"Due {str(m.get('follow_up_date') or '')[:10]}" if m.get("follow_up_date") else "Completed", me,
                                 m.get("follow_up_notes"), link))

    for f in query_all("SELECT * FROM mentor_feedback WHERE mentor_id = $1", [mid]):
        out.append(_activity("feedback", str(f["id"]), f["created_at"], f["student_id"], f"{f.get('category') or 'General'} feedback",
                             "Shared with student" if f.get("shared_with_student") else "Private note", f.get("category") or "General", me,
                             _txt(f.get("rating") and f"Rating {f['rating']}/5", f.get("strengths") and f"Strengths: {f['strengths']}", f.get("improvements") and f"Improve: {f['improvements']}", f.get("comments")),
                             {"page": "reports", "filter": {"studentId": f["student_id"], "tab": "student"}}, f.get("rating")))

    for i in query_all("SELECT * FROM student_interventions WHERE mentor_id = $1", [mid]):
        out.append(_activity("intervention", str(i["id"]), i.get("closed_at") or i.get("created_at"), i["student_id"], i["reason"],
                             "Completed" if i.get("status") == "Completed" else "Opened", i.get("status"), me,
                             _txt(i.get("action_plan") and f"Actions: {i['action_plan']}", i.get("outcome_notes") and f"Outcome: {i['outcome_notes']}"),
                             {"page": "progress", "filter": {"studentId": i["student_id"]}}))

    studs = _students(sorted({a["studentId"] for a in out if isinstance(a["studentId"], int)}))
    for a in out:
        st = studs.get(a["studentId"]) or {}
        a["studentName"] = st.get("name")
        a["rollNo"] = st.get("roll_no")
    out.sort(key=lambda a: (pg._ts(a["at"]) if a["at"] else "", a["id"]), reverse=True)
    return out


@router.get("/mentor/history")
def mentor_history(studentId: Optional[int] = None, type: Optional[str] = None, outcome: Optional[str] = None, status: Optional[str] = None,
                   dateFrom: Optional[str] = Query(None, alias="from"), dateTo: Optional[str] = Query(None, alias="to"),
                   q: Optional[str] = None, limit: int = Query(2000, ge=1, le=5000), s: Scope = Depends(_scope)):
    items = mentor_activities(s)

    def keep(a: dict) -> bool:
        day = a["at"][:10]
        return ((not studentId or a["studentId"] == studentId) and (not type or a["type"] == type)
                and (not outcome or (a["outcome"] or "") == outcome) and (not status or (a["status"] or "") == status)
                and (not dateFrom or (day and day >= dateFrom[:10])) and (not dateTo or (day and day <= dateTo[:10]))
                and (not q or q.lower() in " ".join(str(a.get(k) or "") for k in ("title", "comments", "studentName", "outcome", "status")).lower()))

    shown = [a for a in items if keep(a)]

    def facet(key: str, label=None):
        counts: Dict[Any, int] = {}
        for a in items:
            if a.get(key) not in (None, ""):
                counts[a[key]] = counts.get(a[key], 0) + 1
        return [{"value": k, "label": label(k) if label else k, "count": n} for k, n in sorted(counts.items(), key=lambda kv: (-kv[1], str(kv[0])))]

    students = {}
    for a in items:
        if a["studentId"]:
            students.setdefault(a["studentId"], {"id": a["studentId"], "name": a["studentName"], "count": 0})["count"] += 1
    return {
        "items": shown[:limit], "total": len(items), "matched": len(shown), "mentor": s.user["name"],
        "facets": {"types": [{"value": k, "label": v, "count": len([a for a in items if a["type"] == k])} for k, v in ACTIVITY_TYPES.items()],
                   "outcomes": facet("outcome"), "statuses": facet("status"),
                   "students": sorted(students.values(), key=lambda x: str(x["name"] or ""))},
    }


# ----------------------------------------------------------------------------------------------------------------
# student-wise report
# ----------------------------------------------------------------------------------------------------------------
@router.get("/mentor/reports/students/{student_id}")
def student_report(student_id: int, s: Scope = Depends(_scope)):
    st = s.student(student_id, active=False)
    sid = st["id"]
    user = query_one("SELECT name, email FROM users WHERE id = $1", [st["user_id"]]) or {}
    readiness = int(st.get("readiness_score") or 0)
    comparisons = _progress_comparisons(s, sid, readiness)
    skills = query_all("SELECT * FROM skills WHERE student_id = $1 ORDER BY name", [sid])
    attempts = query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id", [sid])
    drives = {d["id"]: d["title"] for d in query_all("SELECT id, title FROM mock_drives WHERE college_id = $1", [s.cid])}
    reviews = query_all("SELECT * FROM assessment_reviews WHERE student_id = $1 ORDER BY attempt_id, version", [sid])
    latest_review = {}
    for r in reviews:
        latest_review[r["attempt_id"]] = r
    assessments = []
    for a in attempts:
        r = latest_review.get(a["id"])
        assessments.append({"id": a["id"], "at": a.get("created_at"), "title": drives.get(a.get("mock_drive_id")) or a.get("target_role") or "Mock drive",
                            "machinePct": ev.machine_overall(a)["pct"], "mentorPct": r and r.get("mentor_pct"), "finalResult": r and r.get("final_result"),
                            "reviewedBy": r and r.get("mentor_name"), "weakTopics": safe_json_parse(a.get("weak_topics_json"), []) or []})

    # attestation history: every attestation request of this student, with its decision trail
    requests = query_all("SELECT * FROM mentor_requests WHERE student_id = $1 AND request_type = 'attestation' AND college_id = $2 ORDER BY id", [sid, s.cid])
    events = att.events_by_request([r["id"] for r in requests]) if requests else {}
    attestations = []
    for r in requests:
        trail = [e for e in events.get(r["id"], []) if e["event"] in ATTESTATION_DECISIONS or e["event"] in ("requested", "resubmitted")]
        last = next((e for e in reversed(trail) if e["event"] in ATTESTATION_DECISIONS), None)
        attestations.append({"id": r["id"], "skill": r.get("skill_name") or r["title"], "status": att.label(r.get("status")), "rawStatus": r.get("status"),
                             "proficiency": r.get("proficiency_level"), "attempts": int(r.get("attempt_count") or 1),
                             "requestedAt": r.get("created_at"), "decidedAt": r.get("decided_at") or (last and last["created_at"]),
                             "decidedBy": last and last.get("actor_name"),
                             "trail": [{"at": e["created_at"], "event": att.EVENT_LABELS.get(e["event"], e["event"]), "by": e.get("actor_name")} for e in trail]})

    tasks = query_all("SELECT * FROM learning_tasks WHERE student_id = $1 ORDER BY id DESC", [sid])
    vivas = query_all("SELECT * FROM viva_evaluations WHERE student_id = $1 ORDER BY id", [sid])
    interviews = query_all("SELECT * FROM interview_reviews WHERE student_id = $1 ORDER BY id", [sid])
    meetings = query_all("SELECT * FROM mentor_meetings WHERE student_id = $1 AND mentor_id = $2 ORDER BY scheduled_at", [sid, s.mid])
    feedback = query_all("SELECT * FROM mentor_feedback WHERE student_id = $1 AND mentor_id = $2 ORDER BY id", [sid, s.mid])
    interventions = query_all("SELECT * FROM student_interventions WHERE student_id = $1 ORDER BY id", [sid])
    github = query_all("SELECT * FROM github_verifications WHERE student_id = $1 ORDER BY id", [sid])
    att_obs = query_all("""SELECT ae.created_at, ae.observations, ae.comments, mr.skill_name FROM attestation_events ae
                           JOIN mentor_requests mr ON mr.id = ae.request_id WHERE ae.student_id = $1 AND ae.actor_id = $2
                           AND (ae.observations IS NOT NULL OR ae.comments IS NOT NULL) ORDER BY ae.id""", [sid, s.user["id"]])

    # Observations: only this mentor's own notes (other mentors' private notes are not shared).
    observations = []
    def note(source, at, text, link=None):
        if text and str(text).strip():
            observations.append({"source": source, "at": at, "text": str(text).strip(), "link": link})
    for m in meetings:
        note(f"Meeting: {m['title']}", m.get("scheduled_at"), _txt(m.get("notes"), m.get("student_concerns") and f"Concerns: {m['student_concerns']}"),
             {"page": "meetings", "filter": {"studentId": sid, "view": "all"}})
    for v in vivas:
        if v.get("mentor_id") == s.mid:
            note(f"Viva: {v.get('subject_label')}", v["created_at"], _txt(v.get("observations"), v.get("code_notes")), {"page": "walkthrough", "filter": {"requestId": v["request_id"]}})
    for i in interventions:
        if i.get("mentor_id") == s.mid:
            note(f"Intervention: {i['reason']}", i.get("updated_at") or i.get("created_at"), _txt(i.get("observations"), i.get("learning_gaps") and f"Gaps: {i['learning_gaps']}"),
                 {"page": "progress", "filter": {"studentId": sid}})
    for e in att_obs:
        note(f"Attestation: {e.get('skill_name')}", e["created_at"], _txt(e.get("observations"), e.get("comments")))
    for g in github:
        if g.get("verifier_id") == s.user["id"]:
            note("GitHub project review", g["created_at"], g.get("observations"), {"page": "github", "filter": {}})
    for f in feedback:
        note(f"{f.get('category')} feedback", f["created_at"], _txt(f.get("strengths") and f"Strengths: {f['strengths']}", f.get("comments")))
    observations.sort(key=lambda o: pg._ts(str(o["at"] or "")), reverse=True)

    # Improvement recommendations: evaluation outcomes (shared with the student) and this mentor's own plans.
    recommendations = []
    def rec(source, at, text, by=None, link=None):
        if text and str(text).strip():
            recommendations.append({"source": source, "at": at, "text": str(text).strip(), "by": by, "link": link})
    for r in reviews:
        rec("Assessment review", r["created_at"], _txt(r.get("recommendations"), r.get("weaknesses") and f"Weak areas: {r['weaknesses']}"), r.get("mentor_name"),
            {"page": "assessment", "filter": {"attemptId": r["attempt_id"], "status": "all"}})
    for r in interviews:
        rec(f"Interview: {r.get('title')}", r["created_at"], _txt(r.get("recommendations"), r.get("weaknesses") and f"Weak areas: {r['weaknesses']}"), r.get("mentor_name"),
            {"page": "rubric", "filter": {"reportId": r["id"]}})
    for v in vivas:
        rec(f"Viva: {v.get('subject_label')}", v["created_at"], v.get("recommendations"), v.get("evaluator_name"), {"page": "walkthrough", "filter": {"requestId": v["request_id"]}})
    for m in meetings:
        rec(f"Meeting: {m['title']}", m.get("scheduled_at"), _txt(m.get("recommendations"), m.get("action_items") and f"Actions: {m['action_items']}"), s.user["name"])
    for i in interventions:
        if i.get("status") != "Completed":
            rec(f"Intervention plan: {i['reason']}", i.get("created_at"), i.get("action_plan"), None, {"page": "progress", "filter": {"studentId": sid}})
    for f in feedback:
        rec(f"{f.get('category')} feedback", f["created_at"], f.get("improvements"), s.user["name"])
    recommendations.sort(key=lambda o: pg._ts(str(o["at"] or "")), reverse=True)

    latest_interview = interviews[-1] if interviews else None
    task_summary = lt.progress_summary(tasks, _today())
    return {
        "generatedAt": _now_iso(),
        "mentor": s.user["name"],
        "student": {"id": sid, "name": user.get("name"), "email": user.get("email"), "rollNo": st.get("roll_no"), "branch": st.get("branch"),
                    "batchYear": st.get("batch_year"), "cgpa": st.get("cgpa"), "backlogs": st.get("backlogs"), "placementStatus": st.get("placement_status"),
                    "active": sid in s.active_ids},
        "readiness": {"current": readiness, **comparisons["readiness"]},
        "mentorshipStart": comparisons["mentorshipStart"],
        "competencies": {
            "verified": [{"name": k["name"], "proficiency": k.get("proficiency_level"), "verifiedBy": k.get("verified_by"), "verifiedAt": k.get("verified_at"),
                          "expiresAt": k.get("expires_at")} for k in skills if k.get("state") == "Verified"],
            "pending": [{"name": k["name"], "state": k.get("state")} for k in skills if k.get("state") != "Verified"],
            **comparisons["competencies"],
        },
        "assessments": {"attempts": assessments, "machine": comparisons["assessments"]["machine"],
                        "mentor": pg.series_comparison([a["mentorPct"] for a in assessments]),
                        "beforeAfterMentorship": comparisons["assessments"]["beforeAfterMentorship"]},
        "attestations": {"items": attestations, "approved": len([a for a in attestations if a["rawStatus"] == "completed"]),
                         "rejected": len([a for a in attestations if a["rawStatus"] == "rejected"]),
                         "open": len([a for a in attestations if a["rawStatus"] in att.OPEN or a["rawStatus"] == "resubmission_requested"])},
        "tasks": {"summary": task_summary, "before": comparisons["tasks"]["before"], "after": comparisons["tasks"]["after"],
                  "completion": comparisons["tasks"]["completion"],
                  "items": [{"id": t["id"], "title": t["title"], "skill": t.get("skill_name"), "status": lt.STATUS_LABELS.get(t.get("status"), t.get("status")),
                             "dueDate": t.get("due_date"), "score": t.get("score"), "completedAt": t.get("completed_at")} for t in tasks]},
        "vivas": {"items": [{"id": v["id"], "requestId": v["request_id"], "subject": v.get("subject_label"), "attempt": v.get("attempt_no"),
                             "scorePct": v.get("score_pct"), "outcome": ev.VIVA_OUTCOMES.get(v.get("outcome"), v.get("outcome")), "verdict": v.get("verdict"),
                             "trend": v.get("trend"), "at": v["created_at"], "by": v.get("evaluator_name")} for v in vivas],
                  "comparison": pg.series_comparison([v.get("score_pct") for v in vivas])},
        "interviewReadiness": {
            "latest": latest_interview and {"id": latest_interview["id"], "title": latest_interview.get("title"), "readiness": latest_interview.get("readiness"),
                                            "pct": latest_interview.get("overall_pct"), "at": latest_interview.get("interview_date") or latest_interview["created_at"],
                                            "criteria": [{**c, "score": (ev.criteria_of(latest_interview).get(c["key"]) or {}).get("score")} for c in ev.INTERVIEW_CRITERIA]},
            "items": [{"id": r["id"], "title": r.get("title"), "readiness": r.get("readiness"), "pct": r.get("overall_pct"),
                       "at": r.get("interview_date") or r["created_at"], "by": r.get("mentor_name")} for r in interviews],
            "comparison": pg.series_comparison([r.get("overall_pct") for r in interviews]),
        },
        "mentorship": {"meetingsHeld": len([m for m in meetings if m.get("status") == "completed"]),
                       "meetingsMissed": len([m for m in meetings if m.get("status") == "missed"]),
                       "followUpsCompleted": len([m for m in meetings if m.get("follow_up_status") == "done"]),
                       "followUpsPending": len([m for m in meetings if m.get("follow_up_status") == "pending"]),
                       "feedbackGiven": len(feedback),
                       "interventions": [{"id": i["id"], "reason": i["reason"], "status": i.get("status"), "readinessBefore": i.get("readiness_before"),
                                          "readinessAfter": i.get("readiness_after"), "openedAt": i.get("created_at"), "closedAt": i.get("closed_at")}
                                         for i in interventions]},
        "observations": observations,
        "recommendations": recommendations,
    }


@router.get("/mentor/reports/students")
def report_students(s: Scope = Depends(_scope)):
    """The students a mentor can open a report for: current and past allocations only."""
    studs = _students(s.all_ids)
    return {"students": sorted([{"id": sid, "name": (studs.get(sid) or {}).get("name"), "rollNo": (studs.get(sid) or {}).get("roll_no"),
                                 "branch": (studs.get(sid) or {}).get("branch"), "active": sid in s.active_ids} for sid in s.all_ids],
                               key=lambda x: (not x["active"], str(x["name"] or "")))}


# ----------------------------------------------------------------------------------------------------------------
# evidence management: every evidence item of the mentor's students, with file state, competencies and decisions
# ----------------------------------------------------------------------------------------------------------------
PREVIEW_KINDS = {".pdf": "pdf", ".png": "image", ".jpg": "image", ".jpeg": "image", ".webp": "image", ".txt": "text", ".md": "text",
                 ".doc": "document", ".docx": "document"}


def _file_info(file_url: Optional[str]) -> dict:
    from .files_routes import file_available, stored_name
    if not file_url:
        return {"hasFile": False, "fileAvailable": None, "fileKind": None, "fileName": None, "previewable": False}
    name = stored_name(file_url)
    if not name:   # a file field that does not point at a stored upload (e.g. an external address saved in the wrong field)
        return {"hasFile": True, "fileAvailable": False, "fileKind": None, "fileName": None, "previewable": False,
                "fileProblem": "The stored file reference is not valid."}
    ext = "." + name.rsplit(".", 1)[-1].lower() if "." in name else ""
    kind = PREVIEW_KINDS.get(ext, "other")
    ok = bool(file_available(file_url))
    return {"hasFile": True, "fileAvailable": ok, "fileKind": kind, "fileName": name, "previewable": ok and kind in ("pdf", "image", "text"),
            "fileProblem": None if ok else "The uploaded file is no longer stored on the server. Ask the student to re-upload it."}


def _evidence_decisions(ids: List[int]) -> Dict[int, List[dict]]:
    if not ids:
        return {}
    ph, params = _in([str(i) for i in ids], 1)
    out: Dict[int, List[dict]] = {}
    rows = query_all(f"""SELECT target_id, action, actor_name, actor_role, details_json, created_at FROM audit_logs
                         WHERE target_type = 'evidence' AND action LIKE 'EVIDENCE_%' AND target_id IN ({ph}) ORDER BY id""", params)
    for a in rows:
        d = safe_json_parse(a.get("details_json"), {}) or {}
        st = d.get("status") if isinstance(d.get("status"), dict) else {}
        out.setdefault(int(a["target_id"]), []).append({
            "at": a["created_at"], "by": a.get("actor_name"), "role": a.get("actor_role"),
            "decision": st.get("to") or a["action"].replace("EVIDENCE_", "").replace("_", " ").title(),
            "from": st.get("from"), "to": st.get("to"), "note": d.get("note")})
    ph2, params2 = _in(ids, 1)
    for g in query_all(f"SELECT * FROM github_verifications WHERE evidence_id IN ({ph2}) ORDER BY id", params2):
        out.setdefault(g["evidence_id"], []).append({"at": g["created_at"], "by": g.get("verifier_name"), "role": "mentor",
                                                     "decision": f"GitHub check: {g['decision']}", "note": _txt(g.get("ownership") and f"Ownership: {g['ownership']}", g.get("comments"))})
    for v in out.values():
        v.sort(key=lambda x: pg._ts(str(x["at"] or "")))
    return out


def _evidence_rows(s: Scope, ids: List[int], evidence_id: Optional[int] = None) -> List[dict]:
    if not ids:
        return []
    ph, params = _in(ids, 1)
    extra = f" AND id = ${len(ids) + 1}" if evidence_id else ""
    rows = query_all(f"SELECT * FROM evidence_items WHERE student_id IN ({ph}){extra} ORDER BY id DESC", params + ([evidence_id] if evidence_id else []))
    studs = _students(sorted({r["student_id"] for r in rows}))
    skill_rows = query_all(f"SELECT id, student_id, name, state, proficiency_level FROM skills WHERE student_id IN ({ph})", params)
    skills: Dict[int, Dict[str, dict]] = {}
    for k in skill_rows:
        skills.setdefault(k["student_id"], {})[k["name"].lower()] = k
    decisions = _evidence_decisions([r["id"] for r in rows])
    can_verify = "verification" in s.caps
    out = []
    for e in rows:
        st = studs.get(e["student_id"]) or {}
        linked = [str(x) for x in (safe_json_parse(e.get("linked_skills_json"), []) or [])]
        hist = decisions.get(e["id"], [])
        out.append({
            "id": e["id"], "studentId": e["student_id"], "studentName": st.get("name"), "rollNo": st.get("roll_no"), "branch": st.get("branch"),
            "title": e["title"], "type": e["type"], "status": e.get("status") or "Pending", "submittedAt": str(e.get("created_at") or ""),
            "sourceUrl": e.get("source_url"), "fileUrl": e.get("file_url"), **_file_info(e.get("file_url")),
            "nda": bool(e.get("nda_declared")), "securityScan": e.get("security_scan_status"), "aiSuggestion": e.get("ai_suggestion"),
            "verifiedBy": e.get("verified_by"), "verifierNote": e.get("verifier_note"),
            "decidedAt": hist[-1]["at"] if hist else None,
            "competencies": [{"name": n, "skillId": (skills.get(e["student_id"], {}).get(n.lower()) or {}).get("id"),
                              "state": (skills.get(e["student_id"], {}).get(n.lower()) or {}).get("state"),
                              "proficiency": (skills.get(e["student_id"], {}).get(n.lower()) or {}).get("proficiency_level")} for n in linked],
            "isGithub": _is_github(e), "history": hist,
            "studentActive": e["student_id"] in s.active_ids,
            "canDecide": can_verify and e["student_id"] in s.active_ids,
        })
    return out


@router.get("/mentor/evidence")
def mentor_evidence(s: Scope = Depends(_scope)):
    items = _evidence_rows(s, s.all_ids)
    return {"evidence": items, "decisions": ["Verified", "Needs Info", "Rejected"], "canVerify": "verification" in s.caps,
            "counts": {"total": len(items), "pending": len([e for e in items if e["status"] in ("Pending", "Needs Info")]),
                       "missingFiles": len([e for e in items if e["hasFile"] and not e["fileAvailable"]])}}


@router.get("/mentor/evidence/{evidence_id}")
def mentor_evidence_item(evidence_id: int, s: Scope = Depends(_scope)):
    items = _evidence_rows(s, s.all_ids, evidence_id)
    if not items:
        raise HTTPException(status_code=404, detail="Evidence not found among your students' records.")
    return {"evidence": items[0]}


# ----------------------------------------------------------------------------------------------------------------
# audit trail: who did what, when, with previous and updated values, for the mentor's students
# ----------------------------------------------------------------------------------------------------------------
AUDIT_PREFIXES = ("MENTOR_", "EVIDENCE_", "INTERVENTION_", "STUDENT_TASK_", "ATTESTATION", "ALLOCATION", "MENTOR_ALLOCATION")
PRIVATE_TARGETS = ("mentor_meeting", "mentor_feedback")   # another mentor's meetings and feedback stay theirs
TARGET_LABELS = {"learning_task": "Mentorship task", "mentor_request": "Attestation / viva", "mock_attempt": "Assessment",
                 "interview_review": "Interview review", "mentor_meeting": "Meeting", "student_intervention": "Intervention",
                 "evidence": "Evidence", "skill": "Skill", "mentor_allocation": "Allocation", "mentor_feedback": "Feedback",
                 "github_verification": "GitHub verification", "interview_submission": "Interview submission"}


def _action_label(action: str) -> str:
    text = action
    for prefix in ("MENTOR_", "STUDENT_"):
        if text.startswith(prefix):
            text = text[len(prefix):]
    return text.replace("_", " ").capitalize()


@router.get("/mentor/audit-trail")
def mentor_audit_trail(studentId: Optional[int] = None, targetType: Optional[str] = None, targetId: Optional[str] = None,
                       limit: int = Query(500, ge=1, le=2000), s: Scope = Depends(_scope)):
    allowed = set(s.all_ids)
    if studentId and studentId not in allowed:
        raise HTTPException(status_code=404, detail="Student not found among your allocated students.")
    ev_owner: Dict[str, int] = {}
    if allowed:
        ph, params = _in(sorted(allowed), 1)
        ev_owner = {str(e["id"]): e["student_id"] for e in query_all(f"SELECT id, student_id FROM evidence_items WHERE student_id IN ({ph})", params)}
    clauses, params = ["college_id = $1"], [s.cid]
    if targetType:
        params.append(targetType); clauses.append(f"target_type = ${len(params)}")
    if targetId:
        params.append(str(targetId)); clauses.append(f"target_id = ${len(params)}")
    rows = query_all(f"""SELECT id, action, actor_id, actor_name, actor_role, target_type, target_id, details_json, student_id, created_at, ts
                         FROM audit_logs WHERE {' AND '.join(clauses)} ORDER BY id DESC LIMIT 5000""", params)
    studs = _students(sorted(allowed))
    out = []
    for r in rows:
        if not r["action"].startswith(AUDIT_PREFIXES):
            continue
        d = safe_json_parse(r.get("details_json"), {}) or {}
        sid = r.get("student_id") or (d.get("studentId") if isinstance(d.get("studentId"), int) else None)
        if sid is None and r.get("target_type") == "evidence":
            sid = ev_owner.get(str(r.get("target_id")))
        if sid not in allowed or (studentId and sid != studentId):
            continue
        if r.get("target_type") in PRIVATE_TARGETS and r.get("actor_id") != s.user["id"]:
            continue
        changes = d.get("changes") if isinstance(d.get("changes"), dict) else {}
        for key in ("status", "score", "state", "dueDate", "readiness", "confidence"):
            if isinstance(d.get(key), dict) and ("from" in d[key] or "to" in d[key]):
                changes = {**changes, key: d[key]}
        out.append({"id": r["id"], "at": str(r.get("ts") or r.get("created_at") or ""), "action": r["action"], "label": _action_label(r["action"]),
                    "actor": r.get("actor_name"), "actorRole": r.get("actor_role"), "mine": r.get("actor_id") == s.user["id"],
                    "targetType": r.get("target_type"), "targetLabel": TARGET_LABELS.get(r.get("target_type"), r.get("target_type")),
                    "targetId": r.get("target_id"), "studentId": sid, "studentName": (studs.get(sid) or {}).get("name"),
                    "changes": changes,
                    "summary": _txt(*(f"{k}: {d[k]}" for k in ("title", "skill", "reason", "verdict", "finalResult", "readiness", "note", "comments")
                                      if d.get(k) not in (None, "", [], {}) and not isinstance(d.get(k), (dict, list))))})
        if len(out) >= limit:
            break
    return {"entries": out}
