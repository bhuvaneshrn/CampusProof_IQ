"""Automated Job Description (JD) scanner & live skill-demand aggregator."""
import json
import re
from datetime import datetime, timezone
from typing import List

import httpx

from ..db import query, query_all, query_one, safe_json_parse

TECH_KEYWORDS = [
    "Python", "JavaScript", "TypeScript", "React", "Next.js", "Node.js", "Express",
    "FastAPI", "Django", "Flask", "Java", "Spring", "C++", "SQL", "PostgreSQL",
    "MySQL", "MongoDB", "Redis", "Docker", "Kubernetes", "AWS", "GCP", "Azure",
    "Git", "REST API", "GraphQL", "CI/CD", "Linux", "Machine Learning", "PyTorch",
    "TensorFlow", "Pandas", "System Design", "Microservices",
]


def extract_skills_from_jd(text: str) -> List[str]:
    lower = (text or "").lower()
    found = []
    for kw in TECH_KEYWORDS:
        if re.search(rf"\b{re.escape(kw.lower())}\b", lower):
            found.append(kw)
    return found


def scan_jd_source(source: dict) -> dict:
    """Fetch a registered JD source URL (if provided) or use stored text and extract skill demand."""
    raw_text = (source.get("jd_text") or "").strip()
    url = (source.get("source_url") or "").strip()
    status = "scanned"
    if url.startswith(("http://", "https://")):
        try:
            resp = httpx.get(url, timeout=10.0, follow_redirects=True)
            if resp.is_success:
                cleaned = re.sub(r"<[^>]+>", " ", resp.text)
                cleaned = re.sub(r"\s+", " ", cleaned).strip()
                if len(cleaned) > 40:
                    raw_text = cleaned[:12000]
            else:
                status = f"http_{resp.status_code}"
        except Exception as err:
            status = f"error:{type(err).__name__}"

    skills = extract_skills_from_jd(raw_text)
    now_iso = datetime.now(timezone.utc).isoformat()
    query(
        """UPDATE jd_sources
           SET jd_text = $1, extracted_skills_json = $2, last_scanned_at = NOW(), scan_status = $3
           WHERE id = $4""",
        [raw_text[:12000], json.dumps(skills), status, source["id"]],
    )
    return {
        "id": source["id"],
        "companyName": source.get("company_name"),
        "roleTitle": source.get("role_title"),
        "status": status,
        "extractedSkills": skills,
        "lastScannedAt": now_iso,
    }


def scan_all_active_jds(college_id: int | None = None) -> List[dict]:
    if college_id is not None:
        rows = query_all("SELECT * FROM jd_sources WHERE college_id = $1 AND active = TRUE ORDER BY id DESC", [college_id])
    else:
        rows = query_all("SELECT * FROM jd_sources WHERE active = TRUE ORDER BY id DESC")
    return [scan_jd_source(r) for r in rows]


def compute_jd_demand_trends(college_id: int) -> dict:
    sources = query_all("SELECT * FROM jd_sources WHERE college_id = $1 ORDER BY id DESC", [college_id])
    drives = query_all("SELECT company_name, role_title, must_have_skills_json FROM drives WHERE college_id = $1", [college_id])
    counts: dict = {}
    for s in sources:
        for sk in safe_json_parse(s.get("extracted_skills_json"), []) or []:
            counts[sk] = counts.get(sk, 0) + 1
    for d in drives:
        for sk in safe_json_parse(d.get("must_have_skills_json"), []) or []:
            counts[sk] = counts.get(sk, 0) + 1
    top_demand = [{"skill": k, "demandCount": v} for k, v in sorted(counts.items(), key=lambda x: -x[1])]
    return {"sources": sources, "topDemandSkills": top_demand[:15]}
