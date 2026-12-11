"""Officer question bank for mock drives: view persisted banks, edit them, review drafted questions, publish (ED-10)."""
import json
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException

from ..auth import get_tenant_row, require_roles
from ..db import query, safe_json_parse, transactional
from ..services import question_bank as qb
from ..services.audit import log_audit

router = APIRouter()
OFFICER = ("tnp_officer", "college_admin")
VIEW = ("tnp_officer", "college_admin", "main_admin")


def _banks(md: dict) -> Dict[str, List[dict]]:
    return {sec: [q if isinstance(q, dict) else {"question": str(q)} for q in (safe_json_parse(md.get(col), []) or [])] for sec, col in qb.SECTIONS.items()}


def _audit(action: str, user: dict, md: dict, details: dict):
    log_audit(action, college_id=md["college_id"], actor_id=user.get("id"), actor_name=user.get("name", "System"), actor_role=user.get("role", "system"),
              target_type="mock_drive", target_id=str(md["id"]), details=details)


def _section(name: str) -> str:
    if name not in qb.SECTIONS:
        raise HTTPException(status_code=404, detail=f"Unknown section. Use one of: {', '.join(qb.SECTIONS)}.")
    return name


@router.get("/tnp/mock-drives/{mock_id}/questions")
def get_bank(mock_id: int, current_user: dict = Depends(require_roles(*VIEW))):
    md = get_tenant_row(current_user, "mock_drives", mock_id)
    banks = _banks(md)
    return {"id": md["id"], "title": md["title"], "status": md.get("status"), "approvalStatus": md.get("approval_status"),
            "banks": banks, "review": qb.review_summary(banks)}


@router.put("/tnp/mock-drives/{mock_id}/questions/{section}")
@transactional
def replace_section(mock_id: int, section: str, body: Dict[str, Any], current_user: dict = Depends(require_roles(*OFFICER))):
    md = get_tenant_row(current_user, "mock_drives", mock_id)
    section = _section(section)
    try:
        incoming = qb.validate_list(section, body.get("questions"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    stored = _banks(md)[section]
    merged = qb.reconcile(section, stored, incoming, current_user)
    query(f"UPDATE mock_drives SET {qb.SECTIONS[section]} = $1 WHERE id = $2", [json.dumps(merged), mock_id])
    changed = sum(1 for q in merged if qb.needs_review(q) is False and q.get("reviewedBy") == current_user.get("name") and q.get("origin") == "officer")
    _audit("MOCK_QUESTIONS_EDITED", current_user, md, {"section": section, "before": len(stored), "after": len(merged), "officerAuthoredOrEdited": changed})
    banks = {**_banks(md), section: merged}
    return {"questions": merged, "review": qb.review_summary(banks)}


@router.post("/tnp/mock-drives/{mock_id}/review")
@transactional
def review(mock_id: int, body: Dict[str, Any], current_user: dict = Depends(require_roles(*OFFICER))):
    """Approve drafted questions as they are. `indexes` picks some; omit it to approve the whole section."""
    md = get_tenant_row(current_user, "mock_drives", mock_id)
    section = _section(str(body.get("section") or ""))
    bank = _banks(md)[section]
    wanted = body.get("indexes")
    if wanted is not None and (not isinstance(wanted, list) or any(not isinstance(i, int) or not 0 <= i < len(bank) for i in wanted)):
        raise HTTPException(status_code=400, detail="indexes must be positions of existing questions.")
    chosen = set(wanted) if wanted is not None else set(range(len(bank)))
    done = 0
    for i, q in enumerate(bank):
        if i in chosen and qb.needs_review(q):
            try:
                qb.validate_question(section, q, i + 1)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=f"Fix before approving: {exc}")
            bank[i] = qb.mark_reviewed(q, current_user)
            done += 1
    query(f"UPDATE mock_drives SET {qb.SECTIONS[section]} = $1 WHERE id = $2", [json.dumps(bank), mock_id])
    _audit("MOCK_QUESTIONS_REVIEWED", current_user, md, {"section": section, "approved": done})
    return {"approved": done, "review": qb.review_summary({**_banks(md), section: bank})}


@router.post("/tnp/mock-drives/{mock_id}/publish")
@transactional
def publish(mock_id: int, current_user: dict = Depends(require_roles(*OFFICER))):
    md = get_tenant_row(current_user, "mock_drives", mock_id)
    if md.get("approval_status") == "pending_tnp":
        raise HTTPException(status_code=409, detail="This drive was requested by a recruiter. Confirm it from the recruiter requests list.")
    if md.get("approval_status") == "approved" and md.get("status") == "published":
        raise HTTPException(status_code=409, detail="Already published.")
    banks = _banks(md)
    summary = qb.review_summary(banks)
    if summary["total"] == 0:
        raise HTTPException(status_code=409, detail="Add at least one question before publishing.")
    if summary["unreviewed"]:
        raise HTTPException(status_code=409, detail={"message": f"{summary['unreviewed']} drafted question(s) still need review.", "bySection": summary["bySection"]})
    for sec, qs in banks.items():                                   # nothing invalid may go out, whoever wrote it
        try:
            qb.validate_list(sec, qs)
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=f"Cannot publish: {exc}")
    query("UPDATE mock_drives SET approval_status = 'approved', status = 'published' WHERE id = $1", [mock_id])
    _audit("MOCK_DRIVE_PUBLISHED", current_user, md, {"questions": summary["total"], "generated": summary["generated"],
                                                      "reviewedBy": sorted({q.get("reviewedBy") for qs in banks.values() for q in qs if q.get("reviewedBy")})})
    from ..services.student_portal import notify_college_students
    notify_college_students(md["college_id"], f"New mock drive: {md['title']}",
                            f"Scheduled for {md.get('scheduled_date')}. Check your eligibility and register from Mock Drives.")
    return {"published": True}
