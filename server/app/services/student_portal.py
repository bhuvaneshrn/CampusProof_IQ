"""Read models for the student workspace.

Every function takes the signed-in student's own profile row (resolved from the session, never from a request
parameter) and reads only rows whose student_id is that student's id. Mentor-private fields (meeting notes and concerns,
viva observations and per-question notes, intervention observations and internal history, allocation notes and change
requests) are never selected into these payloads.
"""
import json
from . import explain
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from ..db import query_all, query_one, safe_json_parse
from . import attestations as att
from . import evaluations as ev
from . import learning_tasks as lt
from .consistency import (
    GAP_CATEGORY_LABELS,
    READINESS_FORMULA,
    compute_drive_status,
    compute_learning_gaps,
    current_month_labels,
    effective_github_status,
    evaluate_student_eligibility,
    get_effective_mock_result,
    readiness_breakdown,
)

EVIDENCE_STATUS = {
    "Pending": ("pending", "Pending verification"),
    "Verified": ("verified", "Verified"),
    "Rejected": ("rejected", "Rejected"),
    "Needs Info": ("resubmission", "Resubmission required"),
    "Evidence-linked": ("linked", "Linked (not reviewed)"),
}
EVIDENCE_EDITABLE = ("Pending", "Needs Info", "Rejected")
APPEALABLE = ("Rejected", "Needs Info")
SKILL_CATEGORY_LABELS = {"verified": "Verified", "pending": "Pending verification", "self_declared": "Self-declared",
                         "ai_inferred": "AI-inferred", "expired": "Expired"}
APPLICATION_STAGES = ("Registered", "Shortlisted", "Interviewing", "Offered", "Joined", "Rejected")


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def today() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def _s(v: Any) -> Optional[str]:
    return None if v is None or v == "" else str(v)


def _day(v: Any) -> Optional[str]:
    s = _s(v)
    return s[:10] if s and len(s) >= 10 and s[4] == "-" else s


def _rows(table: str, student_id: int, order: str = "id DESC", cols: str = "*") -> List[dict]:
    return query_all(f"SELECT {cols} FROM {table} WHERE student_id = $1 ORDER BY {order}", [student_id])


# ----------------------------------------------------------------------------------------------------------------
# evidence
# ----------------------------------------------------------------------------------------------------------------
def evidence_status(status: Optional[str]) -> Dict[str, str]:
    key, label = EVIDENCE_STATUS.get(status or "Pending", ("pending", status or "Pending verification"))
    return {"statusKey": key, "statusLabel": label}


def serialize_evidence(e: dict, versions: List[dict], appeals: List[dict], projects: Dict[int, str]) -> dict:
    from ..routes.files_routes import file_available
    linked = safe_json_parse(e.get("linked_skills_json"), []) or []
    own_versions = [v for v in versions if v.get("evidence_id") == e["id"]]
    own_appeals = [a for a in appeals if a.get("evidence_id") == e["id"]]
    open_appeal = next((a for a in own_appeals if a.get("status") == "open"), None)
    return {
        "id": e["id"], "type": e.get("type"), "title": e.get("title"), "description": e.get("description"),
        "sourceUrl": e.get("source_url"), "qrCodeRef": e.get("qr_code_ref"), "fileUrl": e.get("file_url"), "fileName": e.get("file_name"),
        "fileAvailable": file_available(e.get("file_url")), "linkedSkills": linked,
        "linkedProjectId": e.get("linked_project_id"), "linkedProjectTitle": projects.get(e.get("linked_project_id")),
        "status": e.get("status") or "Pending", **evidence_status(e.get("status")),
        "reviewer": e.get("verified_by") if e.get("status") in ("Verified", "Rejected", "Needs Info") else None,
        "reviewerNote": e.get("verifier_note"), "decidedAt": e.get("decided_at"), "aiNote": e.get("ai_suggestion"),
        "ndaDeclared": bool(e.get("nda_declared")), "submittedAt": _s(e.get("created_at")), "updatedAt": e.get("updated_at"),
        "version": int(e.get("version_no") or 1),
        "canReplace": (e.get("status") or "Pending") in EVIDENCE_EDITABLE and e.get("type") != "github_profile",
        "canAppeal": e.get("status") in APPEALABLE and not open_appeal,
        "versions": [{"versionNo": v.get("version_no"), "title": v.get("title"), "fileUrl": v.get("file_url"), "fileName": v.get("file_name"),
                      "sourceUrl": v.get("source_url"), "status": v.get("status"), "reviewerNote": v.get("verifier_note"),
                      "reviewer": v.get("verified_by"), "changeNote": v.get("change_note"), "replacedAt": _s(v.get("created_at")),
                      "fileAvailable": file_available(v.get("file_url")) if v.get("file_url") else None}
                     for v in sorted(own_versions, key=lambda x: -int(x.get("version_no") or 0))],
        "appeals": [appeal_out(a) for a in own_appeals],
    }


def appeal_out(a: dict) -> dict:
    return {"id": a["id"], "type": a.get("appeal_type") or ("evidence" if a.get("evidence_id") else "eligibility"),
            "evidenceId": a.get("evidence_id"), "driveId": a.get("drive_id"), "decisionRef": a.get("decision_ref"),
            "reason": a.get("reason"), "additionalInfo": a.get("additional_info"), "supportingUrl": a.get("supporting_evidence_url"),
            "status": a.get("status"), "officerReason": a.get("officer_reason"), "deadline": a.get("deadline"),
            "createdAt": _s(a.get("created_at")), "decidedAt": a.get("decided_at") or (_s(a.get("updated_at")) if a.get("status") not in ("open", None) else None)}


def evidence_summary(evidence: List[dict]) -> Dict[str, int]:
    keys = [evidence_status(e.get("status"))["statusKey"] for e in evidence]
    linked_to_skill = sum(1 for e in evidence if safe_json_parse(e.get("linked_skills_json"), []))
    from ..routes.files_routes import file_available
    return {"total": len(evidence), "pending": keys.count("pending"), "verified": keys.count("verified"), "rejected": keys.count("rejected"),
            "resubmission": keys.count("resubmission"), "linkedOnly": keys.count("linked"), "linkedToSkills": linked_to_skill,
            "missingFiles": sum(1 for e in evidence if file_available(e.get("file_url")) is False)}


def evidence_list(student: dict) -> dict:
    evidence = _rows("evidence_items", student["id"])
    versions = _rows("evidence_versions", student["id"], "version_no DESC")
    appeals = _rows("appeals", student["id"])
    projects = {e["id"]: e["title"] for e in evidence if e.get("type") in ("github_repo", "private_project")}
    return {"items": [serialize_evidence(e, versions, appeals, projects) for e in evidence], "summary": evidence_summary(evidence),
            "projects": [{"id": k, "title": v} for k, v in projects.items()],
            "statusLegend": {v[0]: v[1] for v in EVIDENCE_STATUS.values()}}


# ----------------------------------------------------------------------------------------------------------------
# skills & gaps
# ----------------------------------------------------------------------------------------------------------------
def skills_analysis(student: dict, role_catalog: dict, target_role: Optional[str] = None) -> dict:
    from .department import skill_category, verified_score
    from .progress import snapshots

    skills = _rows("skills", student["id"], "name")
    evidence = _rows("evidence_items", student["id"])
    open_reqs = query_all("""SELECT skill_name, status FROM mentor_requests WHERE student_id = $1 AND request_type = 'attestation'
                             AND status IN ('pending', 'scheduled', 'resubmission_requested')""", [student["id"]])
    pending_names = {str(r.get("skill_name") or "").lower() for r in open_reqs}
    inventory = []
    for sk in skills:
        cat = "expired" if sk.get("state") == "Expired" else skill_category(sk, pending_names)
        ev_for = [e for e in evidence if att.linked_to(e, sk["name"])]
        inventory.append({
            "id": sk["id"], "name": sk["name"], "state": sk.get("state"), "source": sk.get("source"), "category": cat,
            "categoryLabel": SKILL_CATEGORY_LABELS.get(cat, cat),
            "verifiedProficiency": sk.get("proficiency_level") if sk.get("state") == "Verified" else None,
            "verifiedScore": verified_score(sk),
            "evidenceConfidence": int(sk.get("confidence") or 0),
            "verifiedBy": sk.get("verified_by") if sk.get("state") == "Verified" else None, "verifiedAt": sk.get("verified_at"),
            "expiresAt": sk.get("expires_at"), "explanation": sk.get("explanation"),
            "why": explain.skill_confidence_explanation(sk, len(ev_for), sum(1 for e in ev_for if e.get("status") == "Verified")),
            "evidenceCount": len(ev_for), "verifiedEvidenceCount": sum(1 for e in ev_for if e.get("status") == "Verified"),
            "evidenceStatus": "Not submitted" if not ev_for else ("Verified" if any(e.get("status") == "Verified" for e in ev_for) else "Submitted"),
            "openAttestation": sk["name"].lower() in pending_names,
            "needsAction": cat in ("self_declared", "expired", "ai_inferred") or (cat == "pending" and not ev_for),
        })
    gaps = compute_learning_gaps(student, skills, role_catalog, target_role)
    recs = []
    for item in gaps["items"]:
        if not item["isGap"]:
            continue
        sk_row = next((s for s in skills if str(s.get("name") or "").lower() == item["skill"].lower()), None)
        facts = [explain.factor("Target role", gaps["targetRole"], "the skill is required for it"), explain.factor("Your record", item["category"].replace("_", " ")),
                 explain.factor("Why it counts as a gap", item["reason"])]
        if item["category"] == "missing":
            rec = {"skill": item["skill"], "action": f"Learn {item['skill']} and submit project or certificate evidence for it.", "why": item["reason"], "next": "evidence"}
            conf = 0.9
        elif item["category"] == "expired":
            rec = {"skill": item["skill"], "action": f"Submit fresh {item['skill']} evidence and request re-verification.", "why": item["reason"], "next": "skills"}
            conf = 0.95
        else:
            rec = {"skill": item["skill"], "action": f"Strengthen {item['skill']}: link a project, pass a coding test or request a mentor attestation.", "why": item["reason"], "next": "attestations"}
            conf = 0.6 + 0.3 * (1 - min(100, int((sk_row or {}).get("confidence") or 0)) / 100)
        rec["explanation"] = explain.explanation(f"{item['reason']} Closing it moves you toward the {gaps['targetRole']} requirements.", facts, explain.confidence(conf, "data"), "rule", ["skills ledger", "target role requirements"])
        recs.append(rec)
    history = [{"at": s.get("created_at"), "source": s.get("sourceLabel"), "verified": s.get("verified_skills"), "pending": s.get("pending_skills"),
                "skills": {n: v.get("state") for n, v in (s.get("skills") or {}).items()}} for s in snapshots(student["id"])]
    counts = {k: sum(1 for i in inventory if i["category"] == k) for k in SKILL_CATEGORY_LABELS}
    return {"inventory": inventory, "counts": counts, "categoryLabels": SKILL_CATEGORY_LABELS, "gaps": gaps,
            "gapCategoryLabels": GAP_CATEGORY_LABELS, "recommendations": recs, "history": history,
            "roles": sorted(role_catalog.keys()),
            "notes": {"evidenceConfidence": "Evidence confidence is the system's/AI's estimate from linked evidence. It is not a verified proficiency.",
                      "verifiedProficiency": "Verified proficiency is set only by an authorised mentor, assessor or officer decision."}}


# ----------------------------------------------------------------------------------------------------------------
# mentorship
# ----------------------------------------------------------------------------------------------------------------
def _mentor_public(m: Optional[dict]) -> Optional[dict]:
    if not m:
        return None
    return {"id": m["id"], "name": m.get("name"), "type": m.get("mentor_type"), "department": m.get("department"),
            "email": m.get("email"), "officeHours": m.get("office_hours"), "bio": m.get("bio"),
            "skills": safe_json_parse(m.get("skills_json"), []) or []}


def mentorship(student: dict) -> dict:
    sid = student["id"]
    allocs = [a for a in _rows("mentor_allocations", sid, "id DESC") if a.get("status") not in ("recommended", "declined")]
    mentor_ids = {a["mentor_id"] for a in allocs if a.get("mentor_id")}
    tasks = _rows("learning_tasks", sid)
    mentor_ids |= {t["mentor_id"] for t in tasks if t.get("mentor_id")}
    mentors = {m["id"]: m for m in (query_all(f"SELECT * FROM mentors WHERE id IN ({','.join(str(int(i)) for i in mentor_ids)})") if mentor_ids else [])}
    t_today = today()
    meetings = _rows("mentor_meetings", sid, "scheduled_at DESC")
    feedback = [f for f in _rows("mentor_feedback", sid, "created_at DESC") if f.get("shared_with_student")]
    attests = query_all("SELECT * FROM mentor_requests WHERE student_id = $1 AND request_type = 'attestation' ORDER BY id DESC", [sid])
    programmes = query_all("""SELECT e.status, e.progress, e.updated_at, p.title, p.skill_area, p.scheduled_date, p.end_date, p.mode, p.mentor_id
                              FROM mentor_programme_enrollments e JOIN mentor_training_programmes p ON p.id = e.programme_id
                              WHERE e.student_id = $1 ORDER BY e.id DESC""", [sid])

    def task_counts(mid):
        mine = [t for t in tasks if t.get("mentor_id") == mid]
        return {"open": sum(1 for t in mine if t.get("status") in lt.OPEN), "awaitingReview": sum(1 for t in mine if t.get("status") in ("submitted", "under_review")),
                "overdue": sum(1 for t in mine if lt.is_overdue(t, t_today)), "completed": sum(1 for t in mine if t.get("status") == "completed")}

    active = []
    for a in allocs:
        if a.get("status") != "active":
            continue
        mid = a.get("mentor_id")
        active.append({"allocationId": a["id"], "mentor": _mentor_public(mentors.get(mid)), "purpose": a.get("allocation_type") or "General",
                       "skillFocus": a.get("skill_focus"), "programme": a.get("programme"), "since": a.get("started_at") or _s(a.get("created_at")),
                       "followUpDate": a.get("follow_up_date"), "tasks": task_counts(mid),
                       "upcomingMeetings": sum(1 for m in meetings if m.get("mentor_id") == mid and m.get("status") == "scheduled" and _s(m.get("scheduled_at")) and str(m["scheduled_at"]) >= t_today)})
    history = [{"allocationId": a["id"], "mentorName": (mentors.get(a.get("mentor_id")) or {}).get("name"),
                "mentorType": (mentors.get(a.get("mentor_id")) or {}).get("mentor_type"), "purpose": a.get("allocation_type") or "General",
                "skillFocus": a.get("skill_focus"), "status": a.get("status"), "startedAt": a.get("started_at") or _s(a.get("created_at")),
                "endedAt": a.get("ended_at"), "endReason": a.get("end_reason"), "reassignedFrom": a.get("reassigned_from_id")}
               for a in allocs]
    meeting_out = [{"id": m["id"], "mentorName": (mentors.get(m.get("mentor_id")) or {}).get("name"), "title": m.get("title"),
                    "type": m.get("meeting_type"), "scheduledAt": m.get("scheduled_at"), "durationMinutes": m.get("duration_minutes"),
                    "mode": m.get("mode"), "location": m.get("location"), "agenda": m.get("agenda"), "status": m.get("status"),
                    "recommendations": m.get("recommendations") if m.get("status") == "completed" else None,
                    "actionItems": m.get("action_items") if m.get("status") == "completed" else None,
                    "followUpDate": m.get("follow_up_date"), "followUpStatus": m.get("follow_up_status")} for m in meetings]
    follow_ups = sorted(
        [{"date": m["followUpDate"], "what": f"Follow-up: {m['title']}", "with": m["mentorName"]} for m in meeting_out
         if m.get("followUpDate") and m.get("followUpStatus") == "pending"]
        + [{"date": a["followUpDate"], "what": f"Mentorship follow-up ({a['purpose']})", "with": (a.get("mentor") or {}).get("name")}
           for a in active if a.get("followUpDate") and a["followUpDate"] >= t_today],
        key=lambda x: x["date"] or "")
    return {
        "mentors": active, "history": history,
        "meetings": meeting_out,
        "upcomingMeetings": [m for m in meeting_out if m["status"] == "scheduled" and (m.get("scheduledAt") or "") >= t_today][::-1],
        "followUps": follow_ups,
        "feedback": [{"id": f["id"], "mentorName": (mentors.get(f.get("mentor_id")) or {}).get("name"), "category": f.get("category"),
                      "rating": f.get("rating"), "strengths": f.get("strengths"), "improvements": f.get("improvements"),
                      "comments": f.get("comments"), "relatedType": f.get("related_type"), "createdAt": f.get("created_at")} for f in feedback],
        "pendingAttestations": [{"id": r["id"], "skill": r.get("skill_name"), "status": r.get("status"), "statusLabel": att.label(r.get("status")),
                                 "requestedAt": _s(r.get("created_at"))} for r in attests if r.get("status") in ("pending", "scheduled", "resubmission_requested")],
        "pendingTasks": [{"id": t["id"], "title": t.get("title"), "skill": t.get("skill_name"), "due": t.get("due_date"),
                          "status": lt.stage(t, t_today), "statusLabel": lt.STATUS_LABELS.get(lt.stage(t, t_today)),
                          "mentorName": (mentors.get(t.get("mentor_id")) or {}).get("name")}
                         for t in tasks if t.get("status") in lt.OPEN + ("submitted", "under_review")],
        "programmes": [{"title": p.get("title"), "skillArea": p.get("skill_area"), "status": p.get("status"), "progress": p.get("progress"),
                        "start": p.get("scheduled_date"), "end": p.get("end_date"), "mode": p.get("mode"),
                        "mentorName": (mentors.get(p.get("mentor_id")) or {}).get("name")} for p in programmes],
        "policy": "Mentor allocation and reassignment are managed by your T&P Officer or Department Coordinator.",
    }


# ----------------------------------------------------------------------------------------------------------------
# walkthrough / viva
# ----------------------------------------------------------------------------------------------------------------
def evaluations(student: dict) -> dict:
    sid = student["id"]
    reqs = query_all("SELECT * FROM mentor_requests WHERE student_id = $1 AND request_type IN ('walkthrough', 'viva') ORDER BY id DESC", [sid])
    evals = _rows("viva_evaluations", sid, "attempt_no, id")
    users = {u["id"]: u["name"] for u in (query_all(
        f"SELECT id, name FROM users WHERE id IN ({','.join(str(int(r['mentor_id'])) for r in reqs if r.get('mentor_id'))})") if any(r.get("mentor_id") for r in reqs) else [])}
    t_now = now_iso()
    sessions = []
    for r in reqs:
        attempts = []
        for e in [x for x in evals if x.get("request_id") == r["id"]]:
            qs = [{"question": q.get("question"), "answer": q.get("answer"), "rating": q.get("rating")}       # per-question notes stay private
                  for q in (safe_json_parse(e.get("questions_json"), []) or []) if isinstance(q, dict)]
            attempts.append({"attempt": e.get("attempt_no"), "evaluator": e.get("evaluator_name"), "score": e.get("total_score"),
                             "max": e.get("max_score"), "pct": e.get("score_pct"), "previousPct": e.get("previous_score_pct"),
                             "trend": e.get("trend"), "trendLabel": ev.TREND_LABELS.get(e.get("trend"), e.get("trend")),
                             "outcome": e.get("outcome"), "outcomeLabel": ev.VIVA_OUTCOMES.get(e.get("outcome"), e.get("outcome")),
                             "verdict": e.get("verdict"), "comments": e.get("comments"), "strengths": e.get("strengths"),
                             "recommendations": e.get("recommendations"), "questions": qs, "evaluatedAt": e.get("created_at")})
        st = r.get("status")
        sessions.append({"id": r["id"], "type": r.get("request_type"), "title": r.get("title"), "status": st,
                         "statusLabel": ev.VIVA_STATUS_LABELS.get(st, st), "studentStatus": {"pending": "Pending", "scheduled": "Scheduled",
                         "completed": "Completed", "follow_up": "Completed", "rejected": "Completed", "cancelled": "Cancelled"}.get(st, st),
                         "scheduledAt": r.get("scheduled_at"), "durationMinutes": r.get("duration_minutes"), "mode": r.get("mode"),
                         "location": r.get("location"), "instructions": r.get("instructions"), "project": r.get("source_label"),
                         "projectUrl": r.get("artifact_url"), "subjectKey": r.get("subject_key"), "mentorName": users.get(r.get("mentor_id")),
                         "cancelReason": r.get("cancel_reason"), "upcoming": st == "scheduled" and str(r.get("scheduled_at") or "") >= t_now[:16],
                         "attempts": attempts})
    subjects: Dict[str, List[dict]] = {}
    for e in evals:
        subjects.setdefault(e.get("subject_key") or str(e.get("request_id")), []).append(e)
    comparison = [{"subject": rows[-1].get("subject_label"), "attempts": [{"attempt": x.get("attempt_no"), "pct": x.get("score_pct"),
                                                                             "date": x.get("created_at")} for x in rows],
                   "latestTrend": ev.TREND_LABELS.get(rows[-1].get("trend"))} for rows in subjects.values()]
    return {"sessions": sessions, "comparison": comparison,
            "counts": {k: sum(1 for s in sessions if s["studentStatus"] == k) for k in ("Scheduled", "Completed", "Cancelled", "Pending")}}


# ----------------------------------------------------------------------------------------------------------------
# assessments
# ----------------------------------------------------------------------------------------------------------------
COMPARISON_FORMULA = ("Change = this attempt's machine score % minus the previous attempt's machine score % (percentage points). "
                      "Relative change = change / previous % x 100.")


def _compare(cur: Optional[float], prev: Optional[float]) -> Optional[dict]:
    if cur is None or prev is None:
        return None
    delta = round(cur - prev, 1)
    return {"previousPct": prev, "deltaPoints": delta, "relativePct": round(delta * 100 / prev, 1) if prev else None,
            "direction": ev.trend(cur, prev), "directionLabel": ev.TREND_LABELS.get(ev.trend(cur, prev))}


def assessments(student: dict) -> dict:
    sid = student["id"]
    attempts = _rows("mock_attempts", sid, "created_at, id")
    drive_ids = {a["mock_drive_id"] for a in attempts if a.get("mock_drive_id")}
    drives = {d["id"]: d for d in (query_all(f"SELECT * FROM mock_drives WHERE id IN ({','.join(str(int(i)) for i in drive_ids)})") if drive_ids else [])}
    reviews = _rows("assessment_reviews", sid, "attempt_id, version")
    mock_out, prev = [], None
    for n, a in enumerate(attempts, start=1):
        d = drives.get(a.get("mock_drive_id"))
        overall = ev.machine_overall(a)
        rounds = [{**r, "scoredBy": "AI evaluation of your answers" if r["key"] == "interview" else
                   ("Word-count rule" if r["key"] == "paragraph" else "Machine")} for r in ev.machine_rounds(a)]
        coding_subs = safe_json_parse(a.get("coding_submissions_json"), []) or []
        items = ev.attempt_items(a, d)
        mine = [r for r in reviews if r.get("attempt_id") == a["id"]]
        mock_out.append({
            "kind": "mock", "id": a["id"], "attemptNo": n, "title": (d or {}).get("title") or a.get("target_role"),
            "driveId": a.get("mock_drive_id"), "date": _s(a.get("created_at")), "month": (a.get("month_label") or _s(a.get("created_at")) or "")[:7],
            "rounds": rounds, "score": overall["score"], "max": overall["total"], "pct": overall["pct"], "qualified": bool(a.get("qualified")),
            "proctoring": a.get("proctoring_status") or "CLEAN",
            "codingMethod": sorted({str(c.get("method") or "keyword_heuristic") for c in coding_subs if isinstance(c, dict)}) or None,
            "items": items, "aiSummary": ev.ai_summary(a),
            "lostMarks": (ev.attempt_answers(a) or {}).get("lostMarks", []), "weakTopicSummary": (ev.attempt_answers(a) or {}).get("weakTopicSummary", []),
            "mentorReviews": [{"version": r.get("version"), "mentor": r.get("mentor_name"), "score": r.get("mentor_score"), "max": r.get("mentor_max"),
                               "pct": r.get("mentor_pct"), "verdict": r.get("verdict"), "finalResult": r.get("final_result"),
                               "strengths": r.get("strengths"), "weaknesses": r.get("weaknesses"), "comments": r.get("comments"),
                               "recommendations": r.get("recommendations"), "at": r.get("created_at")} for r in mine],
            "comparison": _compare(overall["pct"], prev),
        })
        prev = overall["pct"]
    coding = query_all("SELECT * FROM coding_assessments WHERE student_id = $1 ORDER BY id", [sid])
    coding_out, prev_c = [], None
    for n, c in enumerate(coding, start=1):
        item = coding_summary(c)
        item["attemptNo"] = n
        if c.get("status") == "completed":
            item["comparison"] = _compare(c.get("score_pct"), prev_c)
            prev_c = c.get("score_pct")
        coding_out.append(item)
    subs = query_all("""SELECT s.*, t.title AS test_title, t.target_role, t.status AS test_status FROM mock_interview_submissions s
                        JOIN mock_interview_tests t ON t.id = s.test_id WHERE s.student_id = $1 ORDER BY s.id""", [sid])
    reg_ids = {r["mock_drive_id"] for r in query_all("SELECT mock_drive_id FROM mock_registrations WHERE student_id = $1", [sid])}
    attempted = {a.get("mock_drive_id") for a in attempts}
    pending_mock = [{"kind": "mock", "id": d["id"], "title": d.get("title"), "date": d.get("scheduled_date"), "status": "Registered — not attempted"}
                    for d in (query_all(f"SELECT id, title, scheduled_date FROM mock_drives WHERE id IN ({','.join(str(int(i)) for i in reg_ids - attempted)})")
                              if reg_ids - attempted else [])]
    return {
        "mockAttempts": mock_out[::-1],
        "coding": coding_out[::-1],
        "interviews": [interview_out(s) for s in subs][::-1],
        "pending": pending_mock + [{"kind": "coding", "id": c["id"], "title": c["title"], "date": c.get("created_at"), "status": c["statusLabel"]}
                                   for c in coding_out if c["status"] != "completed"],
        "formula": COMPARISON_FORMULA,
        "scoringNote": "Machine scores are authoritative. AI feedback is shown separately and never changes a score. The AI interview round of a "
                       "mock drive is scored by the AI from your recorded answers and is labelled as such.",
    }


def interview_out(s: dict) -> dict:
    evaluation = safe_json_parse(s.get("evaluation_json"), {}) or {}
    reviews = query_all("SELECT * FROM interview_reviews WHERE student_id = $1 AND source_type = 'interview_submission' AND source_id = $2 ORDER BY id",
                        [s["student_id"], s["id"]])
    st = s.get("status")
    return {"id": s["id"], "testId": s.get("test_id"), "title": s.get("test_title"), "role": s.get("target_role"),
            "status": st, "statusLabel": {"questions_generated": "Started", "evaluated": "Completed", "retake_granted": "Retake granted"}.get(st, st or "Pending"),
            "score": s.get("total_score") if st == "evaluated" else None, "max": s.get("max_score") or 100,
            "evaluatedAt": _s(s.get("evaluated_at")), "provider": s.get("provider"),
            "verdict": evaluation.get("readinessVerdict"), "feedback": evaluation.get("overallFeedback"),
            "strengths": evaluation.get("strengths") or [], "improvements": evaluation.get("improvements") or [],
            "criteria": {k: evaluation.get(k) for k in ("communicationScore", "technicalScore", "problemSolvingScore", "projectExplanationScore")
                         if evaluation.get(k) is not None},
            "questionEvaluations": evaluation.get("questionEvaluations") or [],
            "proctoring": evaluation.get("proctoringStatus"),
            "mentorReviews": [{"mentor": r.get("mentor_name"), "pct": r.get("overall_pct"), "readiness": r.get("readiness"),
                               "strengths": r.get("strengths"), "weaknesses": r.get("weaknesses"), "recommendations": r.get("recommendations"),
                               "summary": r.get("summary"), "criteria": safe_json_parse(r.get("criteria_json"), {}), "at": r.get("created_at")}
                              for r in reviews]}


def coding_summary(c: dict) -> dict:
    from .coding_assessments import STATUS_LABELS
    q = safe_json_parse(c.get("questions_json"), {}) or {}
    return {"kind": "coding", "id": c["id"], "title": c.get("title"), "language": c.get("language"), "topic": c.get("topic"),
            "difficulty": c.get("difficulty"), "source": c.get("source"), "status": c.get("status"),
            "statusLabel": STATUS_LABELS.get(c.get("status"), c.get("status")), "score": c.get("machine_score"), "max": c.get("machine_max"),
            "pct": c.get("score_pct"), "date": c.get("completed_at") or c.get("created_at"), "createdAt": c.get("created_at"),
            "codingCount": len(q.get("coding") or []), "conceptCount": len(q.get("concepts") or []),
            "timeLimitMinutes": c.get("time_limit_minutes"), "evaluationError": c.get("evaluation_error")}


# ----------------------------------------------------------------------------------------------------------------
# mock drives: eligibility (current month first, previous month as fallback) and recorded decisions
# ----------------------------------------------------------------------------------------------------------------
def mock_eligibility(student: dict, md: dict, attempts: List[dict], policy: Optional[dict]) -> dict:
    rules = []
    min_cgpa, min_12 = md.get("min_cgpa"), md.get("min_twelfth_pct")
    if min_cgpa is not None:
        cgpa = student.get("cgpa")
        rules.append({"rule": f"CGPA >= {min_cgpa}", "actual": "Not recorded" if cgpa is None else str(cgpa),
                      "passed": cgpa is not None and float(cgpa) >= float(min_cgpa)})
    if min_12 is not None:
        tw = student.get("twelfth_pct")
        rules.append({"rule": f"12th marks >= {min_12}%", "actual": "Not recorded" if tw is None else f"{tw}%",
                      "passed": tw is not None and float(tw) >= float(min_12)})
    mock = get_effective_mock_result(student["id"], attempts)
    cur_m, prev_m = current_month_labels()
    min_mock = float((policy or {}).get("min_mock_score") or 0)
    basis = (f"Current month ({cur_m}) result: {mock['percentage']}%" if mock["available"] and mock["sourceMonth"].startswith("current")
             else f"No {cur_m} result yet, so the previous month ({prev_m}) result is used: {mock['percentage']}%" if mock["available"]
             else f"No mock result in {cur_m} or {prev_m}")
    if min_mock > 0:
        rules.append({"rule": f"Mock score >= {min_mock:g}% (current month, else previous month)", "actual": basis,
                      "passed": bool(mock["available"] and mock["percentage"] >= min_mock)})
    return {"eligible": all(r["passed"] for r in rules), "reasons": rules, "mockBasis": {**mock, "explanation": basis,
            "currentMonth": cur_m, "previousMonth": prev_m, "requiredPct": min_mock or None}}


def record_decision(student: dict, kind: str, drive_id: int, result: dict, trigger: str, mock: Optional[dict] = None) -> Optional[dict]:
    """Store an eligibility outcome when it differs from the last one recorded for this drive (or none exists).
    Returns the previous decision when the outcome changed (so the caller can notify)."""
    rules = result.get("reasons") or result.get("ruleResults") or []
    last = query_one("SELECT * FROM eligibility_decisions WHERE student_id = $1 AND drive_kind = $2 AND drive_id = $3 ORDER BY id DESC LIMIT 1",
                     [student["id"], kind, drive_id])
    rules_json = json.dumps(rules, sort_keys=True)
    if last and bool(last.get("eligible")) == bool(result["eligible"]) and last.get("rules_json") == rules_json:
        return None
    from ..db import query
    query("""INSERT INTO eligibility_decisions (college_id, student_id, drive_kind, drive_id, eligible, rules_json, mock_attempt_id,
             mock_source_month, mock_pct, trigger, created_at, policy_id, input_snapshot_json) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)""",
          [student["college_id"], student["id"], kind, drive_id, bool(result["eligible"]), rules_json, (mock or {}).get("attemptId"),
           (mock or {}).get("sourceMonth"), (mock or {}).get("percentage") if (mock or {}).get("available") else None, trigger, now_iso(),
           (result.get("inputSnapshot") or {}).get("policyId"), json.dumps(result.get("inputSnapshot"), sort_keys=True) if result.get("inputSnapshot") else None])
    from .audit import log_audit
    log_audit("ELIGIBILITY_DECISION_RECORDED", college_id=student["college_id"], actor_name="Eligibility engine", actor_role="system",
              target_type="drive", target_id=str(drive_id), student_id=student["id"], policy_version=result.get("policyVersion"),
              details={"driveKind": kind, "eligible": bool(result["eligible"]), "trigger": trigger, "policyVersion": result.get("policyVersion"),
                       "inputSnapshot": result.get("inputSnapshot"), "rules": rules})
    return last if last and bool(last.get("eligible")) != bool(result["eligible"]) else None


def decision_history(student: dict, kind: str, drive_id: Optional[int] = None) -> List[dict]:
    rows = query_all("SELECT * FROM eligibility_decisions WHERE student_id = $1 AND drive_kind = $2 ORDER BY id DESC", [student["id"], kind])
    return [{"driveId": r["drive_id"], "eligible": bool(r.get("eligible")), "rules": safe_json_parse(r.get("rules_json"), []) or [],
             "mockAttemptId": r.get("mock_attempt_id"), "mockSourceMonth": r.get("mock_source_month"), "mockPct": r.get("mock_pct"),
             "trigger": r.get("trigger"), "at": r.get("created_at")} for r in rows if drive_id is None or r["drive_id"] == drive_id]


# ----------------------------------------------------------------------------------------------------------------
# company recruitment drives
# ----------------------------------------------------------------------------------------------------------------
def placements(student: dict) -> dict:
    sid = student["id"]
    drives = query_all("""SELECT d.*, p.min_cgpa, p.max_backlogs, p.allowed_branches_json, p.min_verified_skills, p.min_mock_score,
                                 p.version AS policy_version, p.name AS policy_name
                          FROM drives d LEFT JOIN eligibility_policies p ON p.id = d.eligibility_policy_id
                          WHERE d.college_id = $1 ORDER BY d.drive_date DESC, d.id DESC""", [student["college_id"]])
    apps = {a["drive_id"]: a for a in _rows("drive_applications", sid)}
    skills = _rows("skills", sid)
    attempts = _rows("mock_attempts", sid)
    t_today = today()
    out = []
    for d in drives:
        app = apps.get(d["id"])
        if d.get("status") != "approved" and not app:
            continue                                             # unapproved drives are shown only when the student took part
        policy = {k: d.get(k) for k in ("min_cgpa", "max_backlogs", "allowed_branches_json", "min_verified_skills", "min_mock_score")} | {"version": d.get("policy_version")} \
            if d.get("eligibility_policy_id") else None
        elig = evaluate_student_eligibility(student, d, policy, skills, attempts)
        status = compute_drive_status(d, t_today)
        deadline = d.get("registration_deadline") or d.get("drive_date")
        rounds_cfg = safe_json_parse(d.get("rounds_config_json"), []) or []
        round_results = safe_json_parse((app or {}).get("round_results_json"), {}) or {}
        out.append({
            "id": d["id"], "company": d.get("company_name"), "role": d.get("role_title"), "location": d.get("location"), "jdVersion": d.get("jd_version"),
            "packageLpa": d.get("package_lpa"), "driveDate": d.get("drive_date"), "venue": d.get("room"), "deadline": deadline,
            "organizer": d.get("organizer"), "academicYear": d.get("academic_year"), "month": d.get("month_label") or (str(d.get("drive_date"))[:7] if d.get("drive_date") else None),
            "status": status, "rounds": rounds_cfg, "policyName": d.get("policy_name"), "policyVersion": d.get("policy_version"),
            "mustHaveSkills": safe_json_parse(d.get("must_have_skills_json"), []) or [],
            "preferredSkills": safe_json_parse(d.get("preferred_skills_json"), []) or [],
            "eligible": elig["eligible"], "rules": elig["ruleResults"], "mockBasis": elig["mockEligibility"],
            "registrationOpen": status == "upcoming" and (not deadline or str(deadline)[:10] >= t_today) and d.get("status") == "approved",
            "application": None if not app else {
                "id": app["id"], "stage": app.get("stage"), "attendance": app.get("attendance"), "eligibleAtRegistration": bool(app.get("eligible")),
                "registeredAt": _s(app.get("created_at")), "updatedAt": _s(app.get("updated_at")),
                "interviewSlot": app.get("interview_slot"), "feedback": app.get("interview_feedback"),
                "rejectionReason": app.get("rejection_reason"), "assessmentScore": app.get("assessment_score"),
                "assessmentQualified": bool(app.get("assessment_qualified")),
                "rounds": [{"round": r, "result": (round_results.get(r) if isinstance(round_results.get(r), (str, int, float)) else
                                                   (round_results.get(r) or {}).get("result") if isinstance(round_results.get(r), dict) else None)}
                           for r in rounds_cfg] if rounds_cfg else [{"round": k, "result": v if not isinstance(v, dict) else v.get("result")} for k, v in round_results.items()],
                "offerStatus": app.get("offer_status") if app.get("offer_status") not in (None, "none") else None,
                "offerPackageLpa": app.get("offer_package_lpa") if app.get("offer_status") not in (None, "none") else None,
            },
        })
    applied = [x for x in out if x["application"]]
    stages = {s: sum(1 for x in applied if (x["application"]["stage"] or "Registered") == s) for s in APPLICATION_STAGES}
    return {"drives": out, "finalPlacement": {"status": student.get("placement_status"), "company": student.get("placed_company"),
                                              "packageLpa": student.get("placed_package_lpa") or None} if student.get("placement_status") == "placed" else None,
            "summary": {"available": sum(1 for x in out if x["registrationOpen"]), "eligibleOpen": sum(1 for x in out if x["registrationOpen"] and x["eligible"]),
                                       "applied": len(applied), "stages": stages,
                                       "offers": sum(1 for x in applied if x["application"]["offerStatus"] in ("offered", "accepted", "Offered", "Accepted") or x["application"]["stage"] in ("Offered", "Joined"))},
            "decisions": decision_history(student, "company")}


# ----------------------------------------------------------------------------------------------------------------
# interventions
# ----------------------------------------------------------------------------------------------------------------
def interventions(student: dict) -> dict:
    sid = student["id"]
    rows = _rows("student_interventions", sid)
    follow = _rows("intervention_followups", sid, "scheduled_date")
    mids = {r["mentor_id"] for r in rows if r.get("mentor_id")}
    mentors = {m["id"]: m for m in (query_all(f"SELECT * FROM mentors WHERE id IN ({','.join(str(int(i)) for i in mids)})") if mids else [])}
    tasks = _rows("learning_tasks", sid)
    t_today = today()
    current = float(student.get("readiness_score") or 0)
    out = []
    for r in rows:
        mine = [f for f in follow if f.get("intervention_id") == r["id"]]
        m = mentors.get(r.get("mentor_id"))
        status = r.get("status") or "Pending"
        before = r.get("readiness_before")
        after = r.get("readiness_after") if status == "Completed" else current
        flags = safe_json_parse(r.get("flags_json"), []) or []
        out.append({
            "id": r["id"], "category": r.get("category"), "reason": r.get("reason"), "flags": [f.get("label") if isinstance(f, dict) else str(f) for f in flags],
            "status": status, "priority": r.get("priority"), "objectives": r.get("objectives"), "expectedOutcomes": r.get("expected_outcomes"),
            "actionPlan": r.get("action_plan"), "outcome": r.get("outcome_notes") if status == "Completed" else None,
            "mentor": _mentor_public(m), "followUpDate": r.get("follow_up_date"),
            "openedAt": _s(r.get("created_at")), "updatedAt": _s(r.get("updated_at")), "closedAt": r.get("closed_at"),
            "progress": {"readinessBefore": before, "readinessNow": after,
                         "change": round(float(after) - float(before), 1) if before is not None and after is not None else None},
            "followUps": [{"date": f.get("scheduled_date"), "mode": f.get("mode"), "agenda": f.get("agenda"), "status": f.get("status"),
                           "completedAt": f.get("completed_at")} for f in mine],
            "requiredActivities": [{"id": t["id"], "title": t.get("title"), "due": t.get("due_date"), "status": lt.STATUS_LABELS.get(lt.stage(t, t_today))}
                                   for t in tasks if m and t.get("mentor_id") == m["id"] and t.get("status") in lt.OPEN + ("submitted", "under_review")],
        })
    active = [x for x in out if x["status"] != "Completed"]
    upcoming = sorted([{"date": f["date"], "agenda": f["agenda"], "interventionId": x["id"]} for x in out for f in x["followUps"]
                       if f["status"] == "scheduled" and (f["date"] or "") >= t_today], key=lambda y: y["date"])
    return {"interventions": out, "active": len(active), "upcomingFollowUps": upcoming,
            "note": "This page shows the support plan shared with you. Internal staff notes are not shown."}


# ----------------------------------------------------------------------------------------------------------------
# notifications & reminders
# ----------------------------------------------------------------------------------------------------------------
NOTIFICATION_GROUPS = (
    ("mentor", ("mentor", "meeting", "task", "feedback", "enrolled", "attestation", "allocated")),
    ("evidence", ("document", "evidence", "skill", "github")),
    ("assessment", ("mock", "assessment", "coding", "interview", "result", "viva", "walkthrough", "practical")),
    ("placement", ("drive", "eligib", "placement", "offer", "shortlist", "registration", "appeal")),
)


def notification_group(title: str) -> str:
    t = (title or "").lower()
    for group, words in NOTIFICATION_GROUPS:
        if any(w in t for w in words):
            return group
    return "general"


def notifications(user_id: int, student: dict) -> dict:
    rows = query_all("SELECT * FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 300", [user_id])
    items = [{"id": n["id"], "title": n.get("title"), "message": n.get("message"), "category": n.get("category"), "read": bool(n.get("is_read")),
              "group": notification_group(n.get("title") or ""), "createdAt": _s(n.get("created_at"))} for n in rows]
    return {"items": items, "unread": sum(1 for i in items if not i["read"]), "reminders": reminders(student)}


def reminders(student: dict, days: int = 7) -> List[dict]:
    """Deadlines and sessions in the next `days` days, computed from the records (not stored)."""
    sid = student["id"]
    t0 = datetime.now(timezone.utc).date()
    t1 = (t0 + timedelta(days=days)).isoformat()
    t0s = t0.isoformat()
    out = []
    for t in _rows("learning_tasks", sid):
        due = _day(t.get("due_date"))
        if t.get("status") in lt.OPEN and due and due <= t1:
            out.append({"date": due, "kind": "task", "title": f"Task due: {t.get('title')}", "overdue": due < t0s, "page": "learning"})
    for m in _rows("mentor_meetings", sid):
        when = _s(m.get("scheduled_at"))
        if m.get("status") == "scheduled" and when and t0s <= when[:10] <= t1:
            out.append({"date": when, "kind": "meeting", "title": f"Mentor meeting: {m.get('title')}", "page": "mentorship"})
        fu = _day(m.get("follow_up_date"))
        if m.get("follow_up_status") == "pending" and fu and fu <= t1:
            out.append({"date": fu, "kind": "follow_up", "title": f"Follow-up: {m.get('title')}", "overdue": fu < t0s, "page": "mentorship"})
    for r in query_all("SELECT * FROM mentor_requests WHERE student_id = $1 AND status = 'scheduled'", [sid]):
        when = _s(r.get("scheduled_at"))
        if when and t0s <= when[:10] <= t1:
            kind = r.get("request_type") or "session"
            out.append({"date": when, "kind": kind, "title": f"{kind.title()}: {r.get('title')}",
                        "page": "evaluations" if kind in ("viva", "walkthrough") else "skills"})
    regs = {r["mock_drive_id"] for r in query_all("SELECT mock_drive_id FROM mock_registrations WHERE student_id = $1", [sid])}
    for d in query_all("SELECT id, title, scheduled_date, registration_deadline FROM mock_drives WHERE college_id = $1 AND COALESCE(approval_status, 'approved') = 'approved'",
                       [student["college_id"]]):
        sd, dl = _day(d.get("scheduled_date")), _day(d.get("registration_deadline"))
        if d["id"] in regs and sd and t0s <= sd <= t1:
            out.append({"date": sd, "kind": "mock_drive", "title": f"Mock drive: {d.get('title')}", "page": "mock"})
        elif d["id"] not in regs and dl and t0s <= dl <= t1:
            out.append({"date": dl, "kind": "registration", "title": f"Registration closes: {d.get('title')}", "page": "mock"})
    apps = {a["drive_id"] for a in _rows("drive_applications", sid, cols="drive_id")}
    for d in query_all("SELECT id, company_name, role_title, drive_date, registration_deadline FROM drives WHERE college_id = $1 AND status = 'approved'",
                       [student["college_id"]]):
        dd, dl = _day(d.get("drive_date")), _day(d.get("registration_deadline"))
        if d["id"] in apps and dd and t0s <= dd <= t1:
            out.append({"date": dd, "kind": "drive", "title": f"Recruitment drive: {d.get('company_name')} — {d.get('role_title')}", "page": "drives"})
        elif d["id"] not in apps and dl and t0s <= dl <= t1:
            out.append({"date": dl, "kind": "registration", "title": f"Registration closes: {d.get('company_name')}", "page": "drives"})
    for f in _rows("intervention_followups", sid):
        dd = _day(f.get("scheduled_date"))
        if f.get("status") == "scheduled" and dd and t0s <= dd <= t1:
            out.append({"date": dd, "kind": "support", "title": "Support follow-up" + (f": {f.get('agenda')}" if f.get("agenda") else ""), "page": "support"})
    return sorted(out, key=lambda x: x["date"])


# ----------------------------------------------------------------------------------------------------------------
# progress charts
# ----------------------------------------------------------------------------------------------------------------
def progress(student: dict, role_catalog: dict) -> dict:
    from .progress import snapshots
    sid = student["id"]
    snaps = snapshots(sid)
    attempts = _rows("mock_attempts", sid, "created_at, id")
    drive_ids = {a["mock_drive_id"] for a in attempts if a.get("mock_drive_id")}
    titles = {d["id"]: d["title"] for d in (query_all(f"SELECT id, title FROM mock_drives WHERE id IN ({','.join(str(int(i)) for i in drive_ids)})") if drive_ids else [])}
    mock_series = []
    for n, a in enumerate(attempts, start=1):
        o = ev.machine_overall(a)
        rounds = {r["key"]: r["pct"] for r in ev.machine_rounds(a)}
        mock_series.append({"label": f"Attempt {n}", "date": _day(a.get("created_at")), "month": (a.get("month_label") or _s(a.get("created_at")) or "")[:7],
                            "title": titles.get(a.get("mock_drive_id")) or a.get("target_role"), "overallPct": o["pct"], **{f"{k}Pct": v for k, v in rounds.items()}})
    months: Dict[str, List[dict]] = {}
    for m in mock_series:
        months.setdefault(m["month"], []).append(m)
    monthly = [{"month": k, "bestPct": max((x["overallPct"] or 0) for x in v), "attempts": len(v)} for k, v in sorted(months.items())]
    coding = query_all("SELECT id, title, score_pct, completed_at FROM coding_assessments WHERE student_id = $1 AND status = 'completed' ORDER BY completed_at, id", [sid])
    skills = _rows("skills", sid)
    gaps = compute_learning_gaps(student, skills, role_catalog)
    tasks = _rows("learning_tasks", sid)
    t_today = today()
    apps = _rows("drive_applications", sid)
    readiness_now = readiness_breakdown(student, skills, _rows("evidence_items", sid), attempts)
    return {
        "readiness": [{"date": s.get("created_at"), "readiness": s.get("readiness"), "source": s.get("sourceLabel")} for s in snaps],
        "readinessNow": readiness_now,
        "skillCounts": [{"date": s.get("created_at"), "verified": s.get("verified_skills"), "pending": s.get("pending_skills")} for s in snaps],
        "mockAttempts": mock_series, "mockMonthly": monthly,
        "codingAttempts": [{"label": f"Test {i + 1}", "title": c.get("title"), "date": _day(c.get("completed_at")), "pct": c.get("score_pct")}
                           for i, c in enumerate(coding)],
        "gaps": {"missing": gaps["missingSkillsCount"], "weakEvidence": gaps["weakEvidenceSkillsCount"] - len(gaps["expiredSkills"]),
                 "expired": len(gaps["expiredSkills"]), "open": gaps["openGapsCount"], "targetRole": gaps["targetRole"]},
        "tasks": {lt.STATUS_LABELS[k]: sum(1 for t in tasks if lt.stage(t, t_today) == k) for k in ("pending", "in_progress", "submitted", "under_review", "needs_revision", "completed", "overdue")},
        "taskCompletion": [{"date": s.get("created_at"), "pct": s.get("task_completion_pct")} for s in snaps if s.get("task_completion_pct") is not None],
        "placements": {s: sum(1 for a in apps if (a.get("stage") or "Registered") == s) for s in APPLICATION_STAGES},
        "formula": READINESS_FORMULA,
    }


# ----------------------------------------------------------------------------------------------------------------
# dashboard overview
# ----------------------------------------------------------------------------------------------------------------
PROFILE_FIELDS = (
    ("cgpa", "CGPA"), ("twelfth_pct", "12th percentage"), ("branch", "Department / branch"), ("batch_year", "Graduation year"),
    ("phone", "Phone number"), ("address", "Address"), ("parent_phone", "Parent phone"), ("parent_email", "Parent email"),
    ("github_username", "GitHub account"), ("resume_file_url", "Resume"), ("target_roles_json", "Target role"),
)


def profile_completion(student: dict, skills_count: int, project_count: int) -> dict:
    missing = [label for key, label in PROFILE_FIELDS if student.get(key) in (None, "", "[]")]
    checks = len(PROFILE_FIELDS) + 2
    have = len(PROFILE_FIELDS) - len(missing)
    if skills_count:
        have += 1
    else:
        missing.append("At least one skill")
    if project_count:
        have += 1
    else:
        missing.append("At least one project")
    return {"pct": round(have * 100 / checks), "missing": missing}


def recent_activity(student: dict, limit: int = 12) -> List[dict]:
    sid = student["id"]
    acts = []
    for e in query_all("SELECT id, title, status, created_at, decided_at FROM evidence_items WHERE student_id = $1 ORDER BY id DESC LIMIT 10", [sid]):
        acts.append({"at": _s(e.get("created_at")), "kind": "evidence", "text": f"Evidence submitted: {e['title']}", "page": "evidence"})
        if e.get("decided_at"):
            acts.append({"at": e["decided_at"], "kind": "evidence", "text": f"Evidence {e.get('status')}: {e['title']}", "page": "evidence"})
    for a in query_all("SELECT a.id, a.created_at, d.title FROM mock_attempts a LEFT JOIN mock_drives d ON d.id = a.mock_drive_id WHERE a.student_id = $1 ORDER BY a.id DESC LIMIT 5", [sid]):
        acts.append({"at": _s(a.get("created_at")), "kind": "assessment", "text": f"Mock drive attempted: {a.get('title') or 'Mock drive'}", "page": "assessments"})
    for c in query_all("SELECT title, completed_at FROM coding_assessments WHERE student_id = $1 AND completed_at IS NOT NULL ORDER BY id DESC LIMIT 5", [sid]):
        acts.append({"at": c["completed_at"], "kind": "assessment", "text": f"Coding test completed: {c['title']}", "page": "assessments"})
    for e in query_all("""SELECT e.event, e.created_at, t.title FROM learning_task_events e JOIN learning_tasks t ON t.id = e.task_id
                          WHERE e.student_id = $1 ORDER BY e.id DESC LIMIT 10""", [sid]):
        acts.append({"at": e.get("created_at"), "kind": "task", "text": f"Task {str(e.get('event') or '').replace('_', ' ')}: {e.get('title')}", "page": "learning"})
    for f in query_all("SELECT category, created_at FROM mentor_feedback WHERE student_id = $1 AND shared_with_student = TRUE ORDER BY id DESC LIMIT 5", [sid]):
        acts.append({"at": f.get("created_at"), "kind": "feedback", "text": f"Mentor feedback received ({f.get('category')})", "page": "mentorship"})
    for r in query_all("SELECT r.registered_at AS created_at, d.title FROM mock_registrations r JOIN mock_drives d ON d.id = r.mock_drive_id WHERE r.student_id = $1 ORDER BY r.id DESC LIMIT 5", [sid]):
        if r.get("created_at"):
            acts.append({"at": _s(r["created_at"]), "kind": "drive", "text": f"Registered for mock drive: {r['title']}", "page": "mock"})
    for a in query_all("SELECT a.stage, a.created_at, a.updated_at, d.company_name FROM drive_applications a JOIN drives d ON d.id = a.drive_id WHERE a.student_id = $1 ORDER BY a.id DESC LIMIT 5", [sid]):
        acts.append({"at": _s(a.get("updated_at") or a.get("created_at")), "kind": "drive", "text": f"{a['company_name']}: {a.get('stage') or 'Registered'}", "page": "drives"})
    acts = [a for a in acts if a.get("at")]
    return sorted(acts, key=lambda a: str(a["at"]), reverse=True)[:limit]


def overview(student: dict, user: dict, college: Optional[dict], role_catalog: dict) -> dict:
    sid = student["id"]
    skills = _rows("skills", sid)
    evidence = _rows("evidence_items", sid)
    attempts = _rows("mock_attempts", sid)
    checks = _rows("github_verifications", sid)
    readiness = readiness_breakdown(student, skills, evidence, attempts)
    gaps = compute_learning_gaps(student, skills, role_catalog)
    gh = effective_github_status(student, evidence, checks)
    from .department import skill_category
    pending_names = {str(r.get("skill_name") or "").lower() for r in query_all(
        "SELECT skill_name FROM mentor_requests WHERE student_id = $1 AND request_type = 'attestation' AND status IN ('pending','scheduled','resubmission_requested')", [sid])}
    cats = {}
    for s in skills:
        c = "expired" if s.get("state") == "Expired" else skill_category(s, pending_names)
        cats[c] = cats.get(c, 0) + 1
    asm = assessments(student)
    completed_mock = asm["mockAttempts"]
    coding_done = [c for c in asm["coding"] if c["status"] == "completed"]
    place = placements(student)
    ment = mentorship(student)
    vivas = evaluations(student)
    tasks = _rows("learning_tasks", sid)
    t_today = today()
    projects = [e for e in evidence if e.get("type") in ("github_repo", "private_project")]
    regs = query_all("SELECT * FROM mock_registrations WHERE student_id = $1", [sid])
    mock_elig = get_effective_mock_result(sid, attempts)
    upcoming_mock = query_all("""SELECT id, title, scheduled_date FROM mock_drives WHERE college_id = $1 AND COALESCE(approval_status, 'approved') = 'approved'
                                 AND COALESCE(status, 'published') <> 'rejected' AND scheduled_date >= $2 ORDER BY scheduled_date LIMIT 5""",
                              [student["college_id"], t_today])
    interviews = asm["interviews"]
    ivs = interventions(student)
    next_actions = []
    if gaps["openGapsCount"]:
        next_actions.append({"text": f"Close {gaps['openGapsCount']} learning gap(s) for {gaps['targetRole']}", "page": "gap"})
    ev_sum = evidence_summary(evidence)
    if ev_sum["resubmission"] or ev_sum["rejected"]:
        next_actions.append({"text": f"Correct {ev_sum['resubmission'] + ev_sum['rejected']} evidence item(s) returned by a reviewer", "page": "evidence"})
    if ev_sum["missingFiles"]:
        next_actions.append({"text": f"Re-upload {ev_sum['missingFiles']} evidence file(s) missing on the server", "page": "evidence"})
    overdue = [t for t in tasks if lt.is_overdue(t, t_today)]
    if overdue:
        next_actions.append({"text": f"{len(overdue)} overdue learning task(s)", "page": "learning"})
    revision = [t for t in tasks if t.get("status") == "needs_revision"]
    if revision:
        next_actions.append({"text": f"{len(revision)} task(s) need corrections from your mentor's review", "page": "learning"})
    if place["summary"]["eligibleOpen"]:
        next_actions.append({"text": f"{place['summary']['eligibleOpen']} recruitment drive(s) open that you are eligible for", "page": "drives"})
    if not gh["accountConnected"]:
        next_actions.append({"text": "Connect your GitHub account", "page": "projects"})
    comp = profile_completion(student, len(skills), len(projects))
    if comp["missing"]:
        next_actions.append({"text": f"Complete your profile ({comp['pct']}%): {', '.join(comp['missing'][:3])}", "page": "profile"})
    for na in next_actions:
        na["explanation"] = explain.explanation(f"Suggested because {na['text'][0].lower() + na['text'][1:]}.", [explain.factor("Recorded fact", na["text"]), explain.factor("Where to act", na["page"])],
                                                explain.confidence(0.95, "data"), "rule", ["your records"])
    return {
        "student": {"name": user.get("name"), "email": user.get("email"), "department": student.get("branch") or user.get("department"),
                    "division": student.get("division"), "batch": student.get("batch_year"), "rollNo": student.get("roll_no"),
                    "cgpa": student.get("cgpa"), "college": (college or {}).get("name"), "targetRole": gaps["targetRole"],
                    "academicYear": _academic_year(), "profileCompletion": comp},
        "readiness": readiness,
        "skills": {"total": len(skills), "byCategory": cats, "labels": SKILL_CATEGORY_LABELS,
                   "top": [{"name": s["name"], "state": s.get("state"), "proficiency": s.get("proficiency_level"), "confidence": s.get("confidence"),
                            "category": "expired" if s.get("state") == "Expired" else skill_category(s, pending_names)}
                           for s in sorted(skills, key=lambda x: (x.get("state") != "Verified", -(x.get("confidence") or 0)))[:8]]},
        "evidence": ev_sum,
        "assessments": {"mockCompleted": len(completed_mock), "codingCompleted": len(coding_done), "pending": len(asm["pending"]),
                        "latest": (completed_mock[0] if completed_mock else None) and {k: completed_mock[0][k] for k in ("title", "pct", "date", "comparison")},
                        "latestCoding": coding_done[0] if coding_done else None,
                        "trend": [{"label": f"Attempt {a['attemptNo']}", "pct": a["pct"], "date": (a["date"] or "")[:10]} for a in completed_mock[::-1]]},
        "mockDrives": {"registered": len(regs), "attended": sum(1 for r in regs if r.get("attendance") == "present" and r.get("status") == "completed"),
                       "qualified": sum(1 for r in regs if r.get("qualified")), "eligibilityBasis": mock_elig,
                       "upcoming": [{"id": d["id"], "title": d["title"], "date": d.get("scheduled_date"), "registered": d["id"] in {r["mock_drive_id"] for r in regs}} for d in upcoming_mock]},
        "placements": place["summary"],
        "projects": {"total": len(projects), "verified": sum(1 for p in projects if p.get("status") == "Verified"),
                     "pending": sum(1 for p in projects if p.get("status") in ("Pending", "Needs Info")), "github": {k: gh[k] for k in ("accountConnected", "username", "repoLinked", "verifiedRepoCount", "pendingRepoCount")}},
        "mentorship": {"mentors": [{"name": (m["mentor"] or {}).get("name"), "type": (m["mentor"] or {}).get("type"), "purpose": m["purpose"], "skillFocus": m["skillFocus"]} for m in ment["mentors"]],
                       "pendingTasks": len(ment["pendingTasks"]), "upcomingMeetings": len(ment["upcomingMeetings"]), "feedbackCount": len(ment["feedback"]),
                       "nextFollowUp": ment["followUps"][0] if ment["followUps"] else None},
        "gaps": {k: gaps[k] for k in ("targetRole", "openGapsCount", "missingSkillsCount", "weakEvidenceSkillsCount", "missingSkills", "weakEvidenceSkills", "definitionLong")},
        "interviews": {"assigned": len(interviews), "completed": sum(1 for i in interviews if i["status"] == "evaluated"),
                       "pending": sum(1 for i in interviews if i["status"] != "evaluated"),
                       "vivasScheduled": vivas["counts"].get("Scheduled", 0), "vivasCompleted": vivas["counts"].get("Completed", 0)},
        "support": {"active": ivs["active"], "nextFollowUp": ivs["upcomingFollowUps"][0] if ivs["upcomingFollowUps"] else None},
        "tasks": {"open": sum(1 for t in tasks if t.get("status") in lt.OPEN), "overdue": len(overdue), "awaitingReview": sum(1 for t in tasks if t.get("status") in ("submitted", "under_review")),
                  "completed": sum(1 for t in tasks if t.get("status") == "completed")},
        "recentActivity": recent_activity(student),
        "reminders": reminders(student),
        "nextActions": next_actions,
    }


def _academic_year(d: Optional[date] = None) -> str:
    d = d or datetime.now(timezone.utc).date()
    start = d.year if d.month >= 6 else d.year - 1
    return f"{start}-{str(start + 1)[2:]}"


# ----------------------------------------------------------------------------------------------------------------
# notifications written by staff workflows
# ----------------------------------------------------------------------------------------------------------------
def notify_student_id(student_id: Any, title: str, message: str, category: str = "info") -> None:
    from ..db import query
    if not student_id:
        return
    st = query_one("SELECT user_id, college_id FROM student_profiles WHERE id = $1", [student_id])
    if st and st.get("user_id"):
        query("INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,$5)",
              [st["user_id"], st["college_id"], title[:200], message[:1000], category])


def notify_college_students(college_id: Any, title: str, message: str, category: str = "info") -> int:
    from ..db import query
    rows = query_all("""SELECT sp.user_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id
                        WHERE sp.college_id = $1 AND u.status = 'active'""", [college_id])
    for r in rows:
        query("INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,$5)",
              [r["user_id"], college_id, title[:200], message[:1000], category])
    return len(rows)


def notify_application_change(app: dict, stage: Optional[str], extra: str = "") -> None:
    """Tell the student when a recruitment application's stage changes."""
    if not stage or stage == app.get("stage"):
        return
    d = query_one("SELECT company_name, role_title FROM drives WHERE id = $1", [app.get("drive_id")]) or {}
    tone = "success" if stage in ("Shortlisted", "Offered", "Joined", "Interviewing") else "warning" if stage == "Rejected" else "info"
    notify_student_id(app.get("student_id"), f"Recruitment update: {d.get('company_name') or 'Drive'}",
                      f"Your application for {d.get('role_title') or 'the role'} is now: {stage}." + (f" {extra}" if extra else ""), tone)
