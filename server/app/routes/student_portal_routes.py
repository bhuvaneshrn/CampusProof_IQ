"""Student workspace API (mounted at /api/student, next to student_routes).

Ownership: every handler resolves the student from the session (require_roles("student") -> student_profiles.user_id)
and reads or writes only that student's rows. No handler accepts a student id; a record id that belongs to another
student answers 404, exactly like one that does not exist.
"""
import json
from functools import partial
from typing import Any, Dict, Optional

from anyio import from_thread
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from ..auth import require_roles
from ..db import query, query_all, query_one, safe_json_parse, transaction, transactional
from ..security import EVIDENCE_TYPES, MAX_UPLOAD_BYTES, read_validated_upload, store_upload
from ..services import code_runner as cr
from ..services import coding_assessments as ca
from ..services import student_portal as sp
from ..services.audit import log_audit
from ..services import file_store
from . import files_routes
from .files_routes import file_available, file_url_for

router = APIRouter()
STUDENT = require_roles("student")


def _ctx(current_user: dict) -> dict:
    student = query_one("SELECT * FROM student_profiles WHERE user_id = $1", [current_user["id"]])
    if not student:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    return student


def _catalog() -> dict:
    from .student_routes import ROLE_REQUIREMENTS
    return ROLE_REQUIREMENTS


def _audit(user: dict, student: dict, action: str, target_type: str, target_id: Any, details: Optional[dict] = None):
    log_audit(action, college_id=student["college_id"], actor_id=user["id"], actor_name=user.get("name"), actor_role="student",
              target_type=target_type, target_id=str(target_id), student_id=student["id"], details=details or {})


def notify_student(student: dict, title: str, message: str, category: str = "info") -> None:
    query("INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,$5)",
          [student["user_id"], student["college_id"], title[:200], message[:1000], category])


# ----------------------------------------------------------------------------------------------------------------
# dashboard, profile, progress
# ----------------------------------------------------------------------------------------------------------------
@router.get("/overview")
def overview(current_user: dict = Depends(STUDENT)):
    student = _ctx(current_user)
    user = query_one("SELECT id, name, email, department FROM users WHERE id = $1", [current_user["id"]])
    college = query_one("SELECT id, name FROM colleges WHERE id = $1", [student["college_id"]])
    return sp.overview(student, user, college, _catalog())


@router.get("/profile/completion")
def profile_completion(current_user: dict = Depends(STUDENT)):
    student = _ctx(current_user)
    skills = query_one("SELECT COUNT(*) AS n FROM skills WHERE student_id = $1", [student["id"]])["n"]
    projects = query_one("SELECT COUNT(*) AS n FROM evidence_items WHERE student_id = $1 AND type IN ('github_repo', 'private_project')", [student["id"]])["n"]
    return sp.profile_completion(student, int(skills or 0), int(projects or 0))


@router.get("/progress")
def progress(current_user: dict = Depends(STUDENT)):
    return sp.progress(_ctx(current_user), _catalog())


# ----------------------------------------------------------------------------------------------------------------
# evidence: list, correct / replace (keeps every version), appeal a decision
# ----------------------------------------------------------------------------------------------------------------
def _own_evidence(student: dict, evidence_id: int) -> dict:
    ev = query_one("SELECT * FROM evidence_items WHERE id = $1 AND student_id = $2", [evidence_id, student["id"]])
    if not ev:
        raise HTTPException(status_code=404, detail="Evidence not found.")
    return ev


@router.get("/evidence")
def list_evidence(current_user: dict = Depends(STUDENT)):
    out = sp.evidence_list(_ctx(current_user))
    out["limits"] = {"maxUploadMb": MAX_UPLOAD_BYTES // (1024 * 1024), "types": list(EVIDENCE_TYPES)}
    return out


def save_upload_checked(upload) -> Dict[str, Any]:
    """Validate, store and read back an uploaded file. A file that cannot be read back is an error, never a success."""
    raw, ext = from_thread.run(read_validated_upload, upload, EVIDENCE_TYPES)
    name = store_upload(raw, ext)
    url = file_url_for(name)
    if file_store.size(name) != len(raw):
        try:
            file_store.delete(name)
        finally:
            raise HTTPException(status_code=500, detail="The file could not be stored on the server. Nothing was saved; please try again.")
    return {"url": url, "stored_name": name, "name": (upload.filename or name)[:200], "size": len(raw), "raw": raw}


@router.post("/evidence/{evidence_id}/replace")
def replace_evidence(evidence_id: int, request: Request, current_user: dict = Depends(STUDENT)):
    """Correct evidence returned by a reviewer (or still pending): new file and/or link, title, description, skills.
    The previous version is kept; the item goes back to Pending verification."""
    student = _ctx(current_user)
    ct = (request.headers.get("content-type") or "").lower()
    upload, form = None, {}
    if "multipart/form-data" in ct:
        f = from_thread.run(request.form)
        form = {k: f.get(k) for k in ("title", "description", "sourceUrl", "linkedSkills", "changeNote")}
        obj = f.get("file")
        if obj is not None and getattr(obj, "filename", None):
            upload = obj
    else:
        form = from_thread.run(request.json) or {}
    ev = _own_evidence(student, evidence_id)
    if (ev.get("status") or "Pending") not in sp.EVIDENCE_EDITABLE or ev.get("type") == "github_profile":
        raise HTTPException(status_code=409, detail=f"Evidence that is '{ev.get('status')}' cannot be replaced. Submit new evidence instead.")
    change_note = str(form.get("changeNote") or "").strip()[:1000]
    if ev.get("status") in ("Needs Info", "Rejected") and not change_note:
        raise HTTPException(status_code=400, detail="Explain what you corrected in response to the reviewer's feedback.")
    source_url = str(form.get("sourceUrl") or "").strip() or None
    if source_url and not source_url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Links must start with http:// or https://.")
    if not upload and not source_url and not form.get("title") and not form.get("description"):
        raise HTTPException(status_code=400, detail="Attach a corrected file or link, or update the details.")
    if ev.get("file_url") and not upload and not source_url and not ev.get("source_url") and file_available(ev["file_url"]) is False:
        raise HTTPException(status_code=400, detail="The file you uploaded earlier is no longer stored on the server. Attach the file again, or add a link to it (for example Google Drive), then resubmit.")
    stored = save_upload_checked(upload) if upload else None
    skills_raw = form.get("linkedSkills")
    skills = None
    if skills_raw not in (None, ""):
        parsed = safe_json_parse(skills_raw, None) if isinstance(skills_raw, str) else skills_raw
        skills = [str(s).strip()[:80] for s in (parsed if isinstance(parsed, list) else str(skills_raw).split(",")) if str(s).strip()][:20]
    now = sp.now_iso()
    version = int(ev.get("version_no") or 1)
    try:
        with transaction():
            query("""INSERT INTO evidence_versions (college_id, evidence_id, student_id, version_no, title, description, file_url, file_name, source_url,
                     linked_skills_json, status, verifier_note, verified_by, change_note, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)""",
                  [student["college_id"], ev["id"], student["id"], version, ev.get("title"), ev.get("description"), ev.get("file_url"), ev.get("file_name"),
                   ev.get("source_url"), ev.get("linked_skills_json") or "[]", ev.get("status"), ev.get("verifier_note"), ev.get("verified_by"),
                   change_note or None, now])
            query("""UPDATE evidence_items SET title = $1, description = $2, file_url = $3, file_name = $4, source_url = $5, linked_skills_json = $6,
                     status = 'Pending', verifier_note = NULL, verified_by = NULL, decided_at = NULL, version_no = $7, updated_at = $8,
                     ai_suggestion = $9 WHERE id = $10 AND student_id = $11""",
                  [str(form.get("title") or ev["title"]).strip()[:300], (str(form.get("description")).strip()[:2000] if form.get("description") is not None else ev.get("description")),
                   stored["url"] if stored else ev.get("file_url"), stored["name"] if stored else ev.get("file_name"),
                   source_url or ev.get("source_url"), json.dumps(skills) if skills is not None else (ev.get("linked_skills_json") or "[]"),
                   version + 1, now, f"Version {version + 1} submitted" + (f": {change_note}" if change_note else "") + "; awaiting verification.",
                   ev["id"], student["id"]])
    except Exception:
        if stored:
            file_store.delete(stored["stored_name"])
        raise
    from ..services import attestations as att
    for uid in att.mentor_user_ids_for(student["id"]):
        att.notify_user(uid, student["college_id"], f"Evidence resubmitted: {ev['title']}", f"{current_user.get('name')} submitted version {version + 1}.")
    _audit(current_user, student, "EVIDENCE_RESUBMITTED", "evidence", ev["id"], {"version": version + 1, "fileReplaced": bool(stored)})
    return {"message": f"Version {version + 1} submitted for verification. The previous version is kept in the history.", "version": version + 1,
            "fileUrl": stored["url"] if stored else ev.get("file_url"), "fileAvailable": True if stored else file_available(ev.get("file_url"))}


class AppealBody(BaseModel):
    reason: str
    additionalInfo: Optional[str] = None
    supportingUrl: Optional[str] = None


def _deadline(days: int = 14) -> str:
    from datetime import datetime, timedelta, timezone
    return (datetime.now(timezone.utc).date() + timedelta(days=days)).isoformat()


@router.post("/evidence/{evidence_id}/appeal", status_code=201)
@transactional
def appeal_evidence(evidence_id: int, body: AppealBody, current_user: dict = Depends(STUDENT)):
    student = _ctx(current_user)
    ev = _own_evidence(student, evidence_id)
    if ev.get("status") not in sp.APPEALABLE:
        raise HTTPException(status_code=409, detail="Only a rejected or returned evidence decision can be appealed.")
    if query_one("SELECT id FROM appeals WHERE evidence_id = $1 AND student_id = $2 AND status = 'open'", [ev["id"], student["id"]]):
        raise HTTPException(status_code=409, detail="You already have an open appeal for this evidence.")
    reason = body.reason.strip()[:2000]
    if len(reason) < 15:
        raise HTTPException(status_code=400, detail="Explain why the decision should be reconsidered (at least 15 characters).")
    url = (body.supportingUrl or "").strip()[:500]
    if url and not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="The supporting link must start with http:// or https://.")
    row = query_one(
        """INSERT INTO appeals (student_id, college_id, drive_id, decision_ref, reason, supporting_evidence_url, status, deadline, evidence_id,
               appeal_type, additional_info) VALUES ($1,$2,NULL,$3,$4,$5,'open',$6,$7,'evidence',$8) RETURNING *""",
        [student["id"], student["college_id"], f"EVIDENCE-{ev['id']} ({ev.get('status')} by {ev.get('verified_by') or 'reviewer'})", reason, url,
         _deadline(), ev["id"], (body.additionalInfo or "").strip()[:4000] or None])
    for u in query_all("SELECT id FROM users WHERE college_id = $1 AND role = 'tnp_officer' AND status = 'active'", [student["college_id"]]):
        query("INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,$3,$4,'info')",
              [u["id"], student["college_id"], f"Evidence appeal: {ev['title']}", f"{current_user.get('name')} appealed the decision on \"{ev['title']}\"."])
    _audit(current_user, student, "EVIDENCE_APPEAL_RAISED", "appeal", row["id"], {"evidenceId": ev["id"]})
    return {"message": "Appeal submitted to your T&P Officer.", "appeal": sp.appeal_out(row)}


@router.get("/appeals")
def list_appeals(current_user: dict = Depends(STUDENT)):
    student = _ctx(current_user)
    rows = query_all("SELECT * FROM appeals WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    titles = {e["id"]: e["title"] for e in query_all("SELECT id, title FROM evidence_items WHERE student_id = $1", [student["id"]])}
    drives = {d["id"]: f"{d['company_name']} — {d['role_title']}" for d in query_all("SELECT id, company_name, role_title FROM drives WHERE college_id = $1", [student["college_id"]])}
    return {"appeals": [sp.appeal_out(a) | {"evidenceTitle": titles.get(a.get("evidence_id")), "driveLabel": drives.get(a.get("drive_id"))} for a in rows]}


# ----------------------------------------------------------------------------------------------------------------
# skills, mentorship, evaluations, assessments, interventions
# ----------------------------------------------------------------------------------------------------------------
@router.get("/skills/analysis")
def skills_analysis(role: Optional[str] = None, current_user: dict = Depends(STUDENT)):
    """Required skills for a role. The role may be any role the student types: it is matched to the catalog, or created once
    (skills suggested by the AI model, else a keyword estimate) and shared from then on."""
    from anyio import from_thread
    from functools import partial
    from ..services import role_catalog
    catalog = _catalog()
    student = _ctx(current_user)
    info = None
    if role:
        info = role_catalog.resolve(role, create=True, created_by=student["id"], ai=lambda r: from_thread.run(partial(role_catalog.suggest_with_ai, r)))
        if not info:
            raise HTTPException(status_code=400, detail="Type a role name, for example Data Analyst or UI/UX Designer.")
        role = info["name"]
    out = sp.skills_analysis(student, catalog, role)
    if info:
        out["roleInfo"] = {"name": info["name"], "source": info["source"], "requested": True}
    return out


@router.get("/roles/search")
def search_roles(q: str = "", current_user: dict = Depends(STUDENT)):
    """Suggestions for the role search box."""
    from ..services import role_catalog
    return {"matches": role_catalog.search(q)}


@router.get("/mentorship")
def mentorship(current_user: dict = Depends(STUDENT)):
    return sp.mentorship(_ctx(current_user))


@router.get("/evaluations")
def evaluations(current_user: dict = Depends(STUDENT)):
    return sp.evaluations(_ctx(current_user))


@router.get("/assessments")
def assessments(current_user: dict = Depends(STUDENT)):
    return sp.assessments(_ctx(current_user))


@router.get("/interventions")
def interventions(current_user: dict = Depends(STUDENT)):
    return sp.interventions(_ctx(current_user))


# ----------------------------------------------------------------------------------------------------------------
# notifications
# ----------------------------------------------------------------------------------------------------------------
@router.get("/notifications")
def notifications(current_user: dict = Depends(STUDENT)):
    return sp.notifications(current_user["id"], _ctx(current_user))


@router.post("/notifications/read-all")
def read_all(current_user: dict = Depends(STUDENT)):
    query("UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE", [current_user["id"]])
    return {"message": "All notifications marked as read."}


@router.post("/notifications/{notification_id}/read")
def read_one(notification_id: int, current_user: dict = Depends(STUDENT)):
    row = query_one("SELECT id FROM notifications WHERE id = $1 AND user_id = $2", [notification_id, current_user["id"]])
    if not row:
        raise HTTPException(status_code=404, detail="Notification not found.")
    query("UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2", [notification_id, current_user["id"]])
    return {"message": "Marked as read."}


# ----------------------------------------------------------------------------------------------------------------
# company recruitment drives
# ----------------------------------------------------------------------------------------------------------------
@router.get("/placements")
def placements(current_user: dict = Depends(STUDENT)):
    student = _ctx(current_user)
    out = sp.placements(student)
    for d in out["drives"]:
        if d["registrationOpen"] or d["application"]:
            changed = sp.record_decision(student, "company", d["id"], {"eligible": d["eligible"], "ruleResults": d["rules"]}, "viewed", d["mockBasis"])
            if changed is not None:
                notify_student(student, f"Eligibility update: {d['company']}",
                               f"You are now {'eligible' if d['eligible'] else 'not eligible'} for {d['company']} — {d['role']}.",
                               "success" if d["eligible"] else "warning")
    out["decisions"] = sp.decision_history(student, "company")
    return out


# ----------------------------------------------------------------------------------------------------------------
# coding & concept assessments (machine-scored)
# ----------------------------------------------------------------------------------------------------------------
def _own_coding(student: dict, aid: int) -> dict:
    row = query_one("SELECT * FROM coding_assessments WHERE id = $1 AND student_id = $2", [aid, student["id"]])
    if not row:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    return row


def _coding_out(row: dict) -> dict:
    questions = safe_json_parse(row.get("questions_json"), {}) or {}
    done = row.get("status") == "completed"
    results = safe_json_parse(row.get("results_json"), {}) or {}
    return {**sp.coding_summary(row), "questions": ca.public_questions(questions, row["language"], reveal=done),
            "drafts": safe_json_parse(row.get("drafts_json"), {}) or {}, "results": results if done else None,
            "aiFeedback": safe_json_parse(row.get("ai_feedback_json"), None) if done else None, "aiProvider": row.get("ai_provider"),
            "startedAt": row.get("started_at"), "submittedAt": row.get("submitted_at"), "completedAt": row.get("completed_at"),
            "runCount": row.get("run_count") or 0, "runner": cr.status()}


@router.get("/coding/config")
def coding_config(current_user: dict = Depends(STUDENT)):
    return {"runner": cr.status(), "topics": list(ca.TOPICS), "difficulties": list(ca.DIFFICULTIES),
            "statusLabels": ca.STATUS_LABELS, "marks": {"coding": ca.CODING_MARKS, "concept": ca.CONCEPT_MARKS}}


@router.get("/coding/assessments")
def list_coding(current_user: dict = Depends(STUDENT)):
    student = _ctx(current_user)
    rows = query_all("SELECT * FROM coding_assessments WHERE student_id = $1 ORDER BY id DESC", [student["id"]])
    return {"assessments": [sp.coding_summary(r) for r in rows], "runner": cr.status()}


class NewCoding(BaseModel):
    language: str = "python"
    topic: str = "Arrays & Strings"
    difficulty: str = "Easy"
    codingCount: int = 2
    conceptCount: int = 5


@router.post("/coding/assessments", status_code=201)
def create_coding(body: NewCoding, current_user: dict = Depends(STUDENT)):
    student = _ctx(current_user)
    if body.language not in cr.LANGUAGES:
        raise HTTPException(status_code=400, detail="Choose a supported language.")
    if body.topic not in ca.TOPICS or body.difficulty not in ca.DIFFICULTIES:
        raise HTTPException(status_code=400, detail="Choose a listed topic and difficulty.")
    coding_n, concept_n = max(0, min(3, body.codingCount)), max(0, min(10, body.conceptCount))
    if not coding_n and not concept_n:
        raise HTTPException(status_code=400, detail="Ask for at least one question.")
    if query_one("SELECT COUNT(*) AS n FROM coding_assessments WHERE student_id = $1 AND status IN ('pending', 'in_progress')", [student["id"]])["n"] >= 3:
        raise HTTPException(status_code=409, detail="Finish or submit one of your open assessments before generating another.")
    draft = from_thread.run(partial(ca.ai_draft, body.language, body.topic, body.difficulty,
                                    coding_n if cr.status()["configured"] else 0, concept_n))
    gen = ca.assemble(draft, body.topic, body.difficulty, coding_n, concept_n)
    if not gen["coding"] and not gen["concepts"]:
        raise HTTPException(status_code=503, detail="No questions could be generated. Try again later.")
    questions = {"coding": gen["coding"], "concepts": gen["concepts"]}
    title = f"{cr.LANGUAGES[body.language]['label']} · {body.topic} · {body.difficulty}"
    now = sp.now_iso()
    row = query_one(
        """INSERT INTO coding_assessments (college_id, student_id, title, language, topic, difficulty, source, questions_json, status,
               machine_max, time_limit_minutes, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10,$11,$11) RETURNING *""",
        [student["college_id"], student["id"], title, body.language, body.topic, body.difficulty, gen["source"], json.dumps(questions),
         ca.max_marks(questions), 15 + 15 * len(gen["coding"]) + 2 * len(gen["concepts"]), now])
    _audit(current_user, student, "CODING_ASSESSMENT_CREATED", "coding_assessment", row["id"], {"source": gen["source"], "language": body.language})
    note = None
    if coding_n and not gen["runnerConfigured"]:
        note = "Code execution is not configured on this server, so this test has concept questions only."
    elif "question_bank" in gen["source"]:
        note = "Some questions come from the built-in question bank because the AI service was unavailable or its test cases could not be validated."
    return {"assessment": _coding_out(row), "message": note or "Assessment generated."}


@router.get("/coding/assessments/{aid}")
def get_coding(aid: int, current_user: dict = Depends(STUDENT)):
    return _coding_out(_own_coding(_ctx(current_user), aid))


class Draft(BaseModel):
    code: Dict[str, str] = {}
    answers: Dict[str, Any] = {}


def _merge_draft(row: dict, body: Draft) -> dict:
    drafts = safe_json_parse(row.get("drafts_json"), {}) or {}
    drafts.setdefault("code", {}).update({k: str(v)[:20000] for k, v in body.code.items()})
    drafts.setdefault("answers", {}).update(body.answers)
    return drafts


@router.put("/coding/assessments/{aid}/draft")
def save_draft(aid: int, body: Draft, current_user: dict = Depends(STUDENT)):
    student = _ctx(current_user)
    row = _own_coding(student, aid)
    if row["status"] not in ("pending", "in_progress"):
        raise HTTPException(status_code=409, detail="This assessment has been submitted; answers can no longer change.")
    now = sp.now_iso()
    query("""UPDATE coding_assessments SET drafts_json = $1, status = 'in_progress', started_at = COALESCE(started_at, $2), updated_at = $2
             WHERE id = $3 AND student_id = $4""", [json.dumps(_merge_draft(row, body)), now, aid, student["id"]])
    return {"saved": True, "savedAt": now, "status": "in_progress"}


class RunBody(BaseModel):
    questionId: str
    code: str
    customInput: Optional[str] = None


@router.post("/coding/assessments/{aid}/run")
def run_code(aid: int, body: RunBody, current_user: dict = Depends(STUDENT)):
    """Run against the example tests (or custom input). Not scored."""
    student = _ctx(current_user)
    row = _own_coding(student, aid)
    if row["status"] not in ("pending", "in_progress"):
        raise HTTPException(status_code=409, detail="This assessment has been submitted.")
    q = next((p for p in (safe_json_parse(row["questions_json"], {}) or {}).get("coding") or [] if p["id"] == body.questionId), None)
    if not q:
        raise HTTPException(status_code=404, detail="Question not found.")
    try:
        if body.customInput is not None:
            res = cr.execute(row["language"], body.code[:20000], body.customInput[:10000])
            out = {"custom": {"stdout": res["stdout"], "stderr": res["stderr"], "phase": res["phase"], "timedOut": res["timedOut"]}}
        else:
            out = {"tests": cr.run_tests(row["language"], body.code[:20000], [t for t in q.get("tests") or [] if not t.get("hidden")])}
    except cr.RunnerUnavailable as err:
        raise HTTPException(status_code=503, detail=str(err))
    now = sp.now_iso()
    drafts = _merge_draft(row, Draft(code={body.questionId: body.code}))
    query("""UPDATE coding_assessments SET drafts_json = $1, status = 'in_progress', run_count = COALESCE(run_count, 0) + 1,
             started_at = COALESCE(started_at, $2), updated_at = $2 WHERE id = $3 AND student_id = $4""", [json.dumps(drafts), now, aid, student["id"]])
    return out


@router.post("/coding/assessments/{aid}/submit")
def submit_coding(aid: int, body: Draft, current_user: dict = Depends(STUDENT)):
    """Final answers: status Submitted, then machine evaluation -> Completed. If the sandbox is unavailable the assessment
    stays Submitted (answers locked, nothing scored) and can be evaluated later with /evaluate."""
    student = _ctx(current_user)
    row = _own_coding(student, aid)
    if row["status"] not in ("pending", "in_progress"):
        raise HTTPException(status_code=409, detail="This assessment was already submitted.")
    now = sp.now_iso()
    drafts = _merge_draft(row, body)
    query("""UPDATE coding_assessments SET drafts_json = $1, status = 'submitted', submitted_at = $2, started_at = COALESCE(started_at, $2),
             updated_at = $2 WHERE id = $3 AND student_id = $4 AND status IN ('pending', 'in_progress')""", [json.dumps(drafts), now, aid, student["id"]])
    _audit(current_user, student, "CODING_ASSESSMENT_SUBMITTED", "coding_assessment", aid)
    return _evaluate(student, current_user, aid)


@router.post("/coding/assessments/{aid}/evaluate")
def evaluate_coding(aid: int, current_user: dict = Depends(STUDENT)):
    student = _ctx(current_user)
    row = _own_coding(student, aid)
    if row["status"] != "submitted":
        raise HTTPException(status_code=409, detail="Only a submitted, not yet evaluated assessment can be evaluated.")
    return _evaluate(student, current_user, aid)


def _evaluate(student: dict, user: dict, aid: int) -> dict:
    row = _own_coding(student, aid)
    questions = safe_json_parse(row["questions_json"], {}) or {}
    drafts = safe_json_parse(row.get("drafts_json"), {}) or {}
    try:
        results = ca.score(questions, row["language"], drafts)
    except cr.RunnerUnavailable as err:
        query("UPDATE coding_assessments SET evaluation_error = $1, updated_at = $2 WHERE id = $3", [str(err), sp.now_iso(), aid])
        raise HTTPException(status_code=503, detail=f"Your answers are submitted and saved, but could not be evaluated yet: {err}")
    now = sp.now_iso()
    # the machine score is stored first and on its own; AI feedback is added afterwards and cannot change it
    query("""UPDATE coding_assessments SET results_json = $1, machine_score = $2, machine_max = $3, score_pct = $4, status = 'completed',
             completed_at = $5, evaluation_error = NULL, updated_at = $5 WHERE id = $6 AND student_id = $7""",
          [json.dumps(results), results["score"], results["max"], results["pct"], now, aid, student["id"]])
    feedback = from_thread.run(partial(ca.ai_feedback, questions, row["language"], drafts, results))
    query("UPDATE coding_assessments SET ai_feedback_json = $1, ai_provider = $2 WHERE id = $3 AND student_id = $4",
          [json.dumps(feedback), feedback.get("provider"), aid, student["id"]])
    notify_student(student, f"Coding test result: {row['title']}", f"Machine score {results['score']:g}/{results['max']:g} ({results['pct']}%).",
                   "success" if (results["pct"] or 0) >= 60 else "info")
    _audit(user, student, "CODING_ASSESSMENT_EVALUATED", "coding_assessment", aid, {"score": results["score"], "max": results["max"]})
    from ..services.progress import capture
    capture(student["id"], "assessment")
    return _coding_out(_own_coding(student, aid))
