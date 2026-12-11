"""Industry Skill-Gap Profiler: ingest job descriptions (pasted or fetched from a public URL) and compare demand with the
cohort's verified skills (ED-06). Audit records hold ids, host and counts only."""
import json
from datetime import datetime, timezone
from typing import Any, Dict, Optional
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool

from ..auth import require_roles, resolve_college_id
from ..db import query, query_all, query_one, transactional
from ..services import agents, jd_profile as jd
from ..services.audit import log_audit

router = APIRouter()
VIEW_ROLES = ("tnp_officer", "college_admin", "main_admin")
DECIDE_ROLES = ("tnp_officer", "college_admin")


def _audit(action: str, user: dict, cid: int, target: Any, details: dict):
    log_audit(action, college_id=cid, actor_id=user.get("id"), actor_name=user.get("name", "System"), actor_role=user.get("role", "system"),
              target_type="job_posting", target_id=str(target), details=details)


def _day(value: Any) -> Optional[str]:
    if not value:
        return None
    d = jd._parse_day(str(value))
    if not d:
        raise HTTPException(status_code=400, detail="postedAt must be a date such as 2026-12-01.")
    if d > datetime.now(timezone.utc).date():
        raise HTTPException(status_code=400, detail="postedAt cannot be in the future.")
    return d.isoformat()


def _row(r: Dict[str, Any]) -> Dict[str, Any]:
    return {"id": r["id"], "title": r["title"], "company": r.get("company"), "source": r["source"], "sourceUrl": r.get("source_url"),
            "postedAt": r.get("posted_at"), "ingestedAt": r["ingested_at"],
            "mustHave": json.loads(r["must_skills_json"] or "[]"), "preferred": json.loads(r["preferred_skills_json"] or "[]")}


@router.post("/tnp/jd/ingest")
async def ingest(body: Dict[str, Any], current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    text, url = str(body.get("text") or "").strip(), str(body.get("url") or "").strip()
    if bool(text) == bool(url):
        raise HTTPException(status_code=400, detail="Provide either the JD text or a public URL, not both.")
    source, final_url = "pasted", None
    if url:
        try:
            fetched = await run_in_threadpool(jd.fetch_text, url)
        except jd.FetchError as exc:
            raise HTTPException(status_code=422, detail=str(exc))
        text, final_url, source = fetched["text"], fetched["finalUrl"], "url"
    if len(text) < jd.MIN_BODY:
        raise HTTPException(status_code=400, detail=f"The job description is too short (minimum {jd.MIN_BODY} characters).")
    text = text[:jd.MAX_BODY]
    title = str(body.get("title") or "").strip()[:150]
    if not title:
        raise HTTPException(status_code=400, detail="A job title is required.")
    return await run_in_threadpool(_store, cid, current_user, title, str(body.get("company") or "").strip()[:150], text, source, final_url, _day(body.get("postedAt")))


@transactional
def _store(cid, user, title, company, text, source, final_url, posted):
    skills = jd.extract_skills(text)
    h = jd.content_hash(text)
    dup = query_one("SELECT id FROM job_postings WHERE college_id = $1 AND content_hash = $2", [cid, h])
    if dup:
        raise HTTPException(status_code=409, detail=f"This job description was already ingested (posting #{dup['id']}).")
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    query("""INSERT INTO job_postings (college_id, title, company, source, source_url, content_hash, body, must_skills_json, preferred_skills_json, posted_at, ingested_at, ingested_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)""",
          [cid, title, company or None, source, final_url, h, text, json.dumps(skills["must"]), json.dumps(skills["preferred"]), posted, now, user.get("id")])
    row = query_one("SELECT * FROM job_postings WHERE college_id = $1 AND content_hash = $2", [cid, h])
    _audit("JD_INGESTED", user, cid, row["id"], {"source": source, "host": urlparse(final_url).hostname if final_url else None,
                                                  "skillsFound": len(skills["must"]) + len(skills["preferred"]), "postedAt": posted})
    agents.record("ingestion", "ingest_job_description", cid, f"Read a job description and found {len(skills['must']) + len(skills['preferred'])} tracked skill(s).",
                  subject_type="job_posting", subject_id=row["id"], inputs={"source": source, "chars": len(text)},
                  outputs={"must": skills["must"], "preferred": skills["preferred"]})
    return {"posting": _row(row), "warning": None if (skills["must"] or skills["preferred"]) else "No tracked skills were found in this text, so it will not affect demand figures."}


@router.get("/tnp/jd/postings")
def postings(current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    return {"postings": [_row(r) for r in query_all("SELECT * FROM job_postings WHERE college_id = $1 ORDER BY id DESC LIMIT 200", [cid])]}


@router.delete("/tnp/jd/postings/{posting_id}")
@transactional
def remove(posting_id: int, current_user: dict = Depends(require_roles(*DECIDE_ROLES))):
    cid = resolve_college_id(current_user)
    row = query_one("SELECT id, title FROM job_postings WHERE id = $1 AND college_id = $2", [posting_id, cid])
    if not row:
        raise HTTPException(status_code=404, detail="Posting not found.")
    query("DELETE FROM job_postings WHERE id = $1", [posting_id])
    _audit("JD_REMOVED", current_user, cid, posting_id, {})
    return {"ok": True}


@router.get("/tnp/jd/profile")
def profile(days: int = 90, branch: Optional[str] = None, current_user: dict = Depends(require_roles(*VIEW_ROLES))):
    cid = resolve_college_id(current_user)
    return jd.build_profile(cid, days, branch.strip() if branch and branch.strip() else None)
