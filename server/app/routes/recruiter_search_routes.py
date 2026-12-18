"""Evidence-backed candidate search for approved recruiters (ED-16).

Rules enforced on the server:
  * Only an active recruiter account of this college can search; a disabled or other-college account gets nothing.
  * Only students who have actively consented (recruiterVisible is exactly True) are ever considered. Others are not
    counted, hinted at or returned.
  * By default a skill only matches when it is Verified and unexpired. Evidence-linked, AI-inferred and self-declared
    skills are shown with their own reason codes and never counted as verified.
  * Results carry minimal fields (no email, phone or resume text) and every result carries machine-readable reason codes.
  * Each search is audited with the criteria and the student ids returned (ids only).
"""
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException

from ..auth import require_roles, resolve_college_id
from ..db import query_all, safe_json_parse
from ..services.audit import log_audit
from ..services.credentials import skill_key

router = APIRouter()
MAX_SKILLS = 8
RANK = {"VERIFIED": 4, "EVIDENCE_LINKED": 3, "AI_INFERRED": 2, "SELF_DECLARED": 1, "EXPIRED": 0, "MISSING": -1}
STATE_CODE = {"Verified": "VERIFIED", "Expired": "EXPIRED", "Evidence-linked": "EVIDENCE_LINKED", "Observed": "AI_INFERRED", "Claimed": "SELF_DECLARED"}
LABEL = {"VERIFIED": "verified by the college", "EVIDENCE_LINKED": "linked to evidence, not yet verified", "AI_INFERRED": "inferred by AI, not verified",
         "SELF_DECLARED": "declared by the student, not verified", "EXPIRED": "verification has expired", "MISSING": "not on the profile"}


def _day(text: Optional[str]):
    try:
        return datetime.fromisoformat(str(text).replace("Z", "+00:00")).date() if text else None
    except ValueError:
        return None


def skill_status(rows: List[Dict[str, Any]], today) -> Dict[str, Any]:
    """Best standing of one skill across a student's rows for it."""
    best = {"code": "MISSING", "row": None}
    for r in rows:
        code = STATE_CODE.get(r.get("state"))
        if not code:
            continue
        if code == "VERIFIED":
            exp = _day(r.get("expires_at"))
            if exp and exp < today:
                code = "EXPIRED"
        if RANK[code] > RANK[best["code"]]:
            best = {"code": code, "row": r}
    return best


@router.get("/recruiter/search")
def search(skills: str = "", require: str = "verified", mode: str = "all", minCgpa: Optional[float] = None, maxBacklogs: Optional[int] = None,
           branch: Optional[str] = None, batchYear: Optional[str] = None, limit: int = 25,
           current_user: dict = Depends(require_roles("recruiter"))):
    cid = resolve_college_id(current_user)
    wanted: List[str] = []
    for raw in skills.split(","):
        raw = raw.strip()
        if raw and skill_key(raw) not in [skill_key(w) for w in wanted]:
            wanted.append(raw[:60])
    if not wanted:
        raise HTTPException(status_code=400, detail="Name at least one skill to search for.")
    if len(wanted) > MAX_SKILLS:
        raise HTTPException(status_code=400, detail=f"Search at most {MAX_SKILLS} skills at a time.")
    if require not in ("verified", "any") or mode not in ("all", "any"):
        raise HTTPException(status_code=400, detail="require must be verified or any; mode must be all or any.")
    limit = max(1, min(int(limit), 100))
    today = datetime.now(timezone.utc).date()

    students = query_all(
        """SELECT sp.id, sp.branch, sp.batch_year, sp.cgpa, sp.backlogs, sp.readiness_score, sp.consent_json, sp.resume_file_url, u.name
           FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 AND u.status = 'active'""", [cid])
    students = [s for s in students if (safe_json_parse(s.get("consent_json"), {}) or {}).get("recruiterVisible") is True]
    by_student: Dict[int, Dict[str, List[dict]]] = {}
    for r in query_all("SELECT student_id, name, state, expires_at, verified_by, verified_at, source FROM skills WHERE college_id = $1", [cid]):
        by_student.setdefault(r["student_id"], {}).setdefault(skill_key(r["name"]), []).append(r)

    results = []
    for s in students:
        if minCgpa is not None and float(s.get("cgpa") or 0) < minCgpa:
            continue
        if maxBacklogs is not None and int(s.get("backlogs") or 0) > maxBacklogs:
            continue
        if branch and (s.get("branch") or "").lower() != branch.strip().lower():
            continue
        if batchYear and str(s.get("batch_year") or "") != batchYear.strip():
            continue
        mine = by_student.get(s["id"], {})
        reasons, matched, verified_n, evid_n = [{"code": "CONSENT_GRANTED", "detail": "The student agreed to recruiter visibility."}], 0, 0, 0
        for name in wanted:
            st = skill_status(mine.get(skill_key(name), []), today)
            code, row = st["code"], st["row"]
            detail = f"{name}: {LABEL[code]}"
            if code == "VERIFIED" and row.get("verified_by"):
                detail += f" ({row['verified_by']}{', ' + str(row['verified_at']) if row.get('verified_at') else ''})"
            if code == "EXPIRED" and row and row.get("expires_at"):
                detail += f" on {row['expires_at']}"
            reasons.append({"code": f"SKILL_{code}", "skill": name, "detail": detail})
            counts = code == "VERIFIED" or (require == "any" and code in ("EVIDENCE_LINKED", "AI_INFERRED", "SELF_DECLARED"))
            matched += 1 if counts else 0
            verified_n += code == "VERIFIED"
            evid_n += code == "EVIDENCE_LINKED"
        if (mode == "all" and matched < len(wanted)) or (mode == "any" and matched < 1):
            continue
        if minCgpa is not None:
            reasons.append({"code": "CGPA_OK", "detail": f"CGPA {s['cgpa']} meets the minimum of {minCgpa}."})
        if maxBacklogs is not None:
            reasons.append({"code": "BACKLOGS_OK", "detail": f"{s.get('backlogs') or 0} backlog(s), within the limit of {maxBacklogs}."})
        results.append({"studentId": s["id"], "name": s["name"], "branch": s.get("branch"), "batchYear": s.get("batch_year"), "cgpa": s.get("cgpa"),
                        "readinessScore": s.get("readiness_score"), "hasResume": bool(s.get("resume_file_url")), "verifiedMatches": verified_n, "evidenceLinkedMatches": evid_n,
                        "reasons": reasons})
    results.sort(key=lambda r: (-r["verifiedMatches"], -r["evidenceLinkedMatches"], -(r["readinessScore"] or 0), -(r["cgpa"] or 0), r["studentId"]))
    page = results[:limit]
    log_audit("RECRUITER_SEARCH", college_id=cid, actor_id=current_user["id"], actor_name=current_user["name"], actor_role="recruiter",
              target_type="candidate_search", target_id="search",
              details={"skills": wanted, "require": require, "mode": mode, "filters": {"minCgpa": minCgpa, "maxBacklogs": maxBacklogs, "branch": branch, "batchYear": batchYear},
                       "returned": len(page), "studentIds": [r["studentId"] for r in page]})
    return {"criteria": {"skills": wanted, "require": require, "mode": mode}, "total": len(results), "candidates": page,
            "note": "Only students who consented to recruiter visibility are searched. 'verified' means verified by the college and not expired."}
