"""Cohort skill heatmap: student proficiency by skill category, set against industry demand, kept as two separate measures.

Proficiency (what students can demonstrate) comes only from records the platform already holds:
  * ledger     - unexpired Verified skills (attested level / verified confidence), classified into a category by name
  * coding     - completed machine-scored coding assessments (score %), classified by topic, then language
  * mock       - mock drive round scores: Aptitude round -> Aptitude & Logical Reasoning, Machine test + Coding rounds ->
                 Problem-Solving, Written answers + AI interview rounds -> Communication Skills
A student's category score is the mean of the sources that exist for them; a category with no evidence is "no data",
never zero.

Demand (what employers ask for) comes only from ingested job descriptions and the college's drive requirements
(services.jd_profile). A category's demand is the share of postings in the window that name a skill of the category or use
its wording. Each posting carries its source and date; with too few postings the trend is "insufficient data".

Gap = demand % minus the % of in-scope students who are proficient (>= 60) in the category. The category lists below are a
classification of names, not data.
"""
import re
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from ..db import query_all, safe_json_parse
from . import cohort as ch
from . import evaluations as ev
from . import jd_profile as jd
from .credentials import skill_key
from .department import LEVEL_SCORE

PROFICIENT, STRONG, WEAK = 60.0, 70.0, 40.0
HIGH_DEMAND = 50.0          # share of postings
GAP_TRAIN = 20.0            # gap points at which extra training is recommended

# (key, label, keywords). Keywords are matched as whole words/phrases against skill, topic and job-text wording. Order is the
# tie-break when a name fits two categories.
CATEGORIES: List[Tuple[str, str, Tuple[str, ...]]] = [
    ("ai_ml", "Artificial Intelligence & Machine Learning", ("machine learning", "deep learning", "artificial intelligence", "ai", "ml", "nlp", "tensorflow", "pytorch", "data science", "computer vision", "llm", "scikit-learn", "neural network")),
    ("cloud", "Cloud Computing", ("cloud", "aws", "azure", "gcp", "docker", "kubernetes", "serverless", "terraform", "devops", "ci/cd", "microservices")),
    ("database", "Database Management", ("sql", "mysql", "postgresql", "postgres", "mongodb", "database", "dbms", "nosql", "redis", "oracle", "power bi", "tableau", "data warehouse")),
    ("dsa", "Data Structures & Algorithms", ("data structures", "algorithms", "dsa", "dynamic programming", "graph", "linked list", "sorting", "recursion", "binary tree", "arrays")),
    ("web", "Web Development", ("react", "angular", "vue", "node.js", "nodejs", "express", "html", "css", "django", "flask", "fastapi", "spring boot", "rest api", "rest apis", "frontend", "backend", "web development", "next.js", "flutter")),
    ("software_eng", "Software Engineering", ("git", "testing", "unit testing", "agile", "scrum", "design patterns", "oop", "object oriented", "system design", "software engineering", "code review", "linux")),
    ("languages", "Programming Languages", ("python", "java", "c", "c++", "c#", "javascript", "typescript", "go", "kotlin", "rust", "php", "swift", "programming")),
    ("aptitude", "Aptitude & Logical Reasoning", ("aptitude", "reasoning", "logical", "quantitative", "numerical", "verbal ability", "analytical")),
    ("communication", "Communication Skills", ("communication", "presentation", "written communication", "english", "teamwork", "public speaking", "soft skills", "interpersonal")),
    ("problem_solving", "Problem-Solving Skills", ("problem solving", "problem-solving", "competitive programming", "debugging", "leetcode", "coding", "critical thinking")),
]
LABEL = {k: label for k, label, _ in CATEGORIES}
KEYS = [k for k, _, _ in CATEGORIES]
_NORM = re.compile(r"[^a-z0-9+#./]+")
# a keyword is matched as a whole token sequence ("c" must not match inside "react")
_PATTERNS = {k: re.compile(r"(?<![a-z0-9+#.])(?:" + "|".join(re.escape(w) for w in sorted(kw, key=len, reverse=True)) + r")(?![a-z0-9+#])") for k, _, kw in CATEGORIES}


def _norm(text: Any) -> str:
    return _NORM.sub(" ", str(text or "").lower()).strip()


def classify(name: Any) -> Optional[str]:
    """Category a skill / topic name belongs to, or None. Exact-name hits win before phrase search."""
    n = _norm(name)
    if not n:
        return None
    for k, _, kw in CATEGORIES:
        if n in kw:
            return k
    for k in KEYS:
        if _PATTERNS[k].search(n):
            return k
    return None


# words too common in free text to count as demand when found inside a job description (they still classify skill *names*)
_AMBIGUOUS = {"c", "go", "ai", "ml", "express", "graph", "arrays", "oracle", "swift", "coding", "logical", "analytical", "programming", "english", "testing", "cloud"}
_TEXT_PATTERNS = {k: re.compile(r"(?<![a-z0-9+#.])(?:" + "|".join(re.escape(w) for w in sorted(set(kw) - _AMBIGUOUS, key=len, reverse=True)) + r")(?![a-z0-9+#])") for k, _, kw in CATEGORIES}


def categories_in_text(text: Any) -> set:
    n = _norm(text)
    return {k for k in KEYS if n and _TEXT_PATTERNS[k].search(n)}


def _mean(xs: List[float]) -> Optional[float]:
    return sum(xs) / len(xs) if xs else None


def _r(v: Optional[float]) -> Optional[float]:
    return None if v is None else round(v, 1)


# ---------------------------------------------------------------- proficiency
def student_scores(college_id: int, ids: set) -> Dict[int, Dict[str, dict]]:
    """{student: {category: {score, n, sources}}} from verified skills, coding assessments and mock round scores."""
    parts: Dict[int, Dict[str, Dict[str, List[float]]]] = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    today = datetime.now(timezone.utc).date()
    for s in query_all("SELECT student_id, name, confidence, proficiency_level, expires_at FROM skills WHERE college_id = $1 AND state = 'Verified'", [college_id]):
        if s["student_id"] not in ids:
            continue
        exp = jd._parse_day(s.get("expires_at"))
        cat = classify(s["name"])
        if cat and not (exp and exp < today):
            lvl = s.get("proficiency_level")
            parts[s["student_id"]][cat]["ledger"].append(float(LEVEL_SCORE[lvl] if lvl in LEVEL_SCORE else (s.get("confidence") or 0)))
    for c in query_all("SELECT student_id, topic, language, score_pct FROM coding_assessments WHERE college_id = $1 AND status = 'completed' AND score_pct IS NOT NULL", [college_id]):
        cat = classify(c.get("topic")) or classify(c.get("language"))
        if c["student_id"] in ids and cat:
            parts[c["student_id"]][cat]["coding"].append(float(c["score_pct"]))
    round_cat = {"aptitude": "aptitude", "machine": "problem_solving", "coding": "problem_solving", "paragraph": "communication", "interview": "communication"}
    for a in query_all("""SELECT student_id, aptitude_score, aptitude_total, machine_score, machine_total, coding_score, coding_total, coding_submissions_json,
                          round_scores_json, paragraph_score, paragraph_total, interview_score, interview_total
                          FROM mock_attempts WHERE college_id = $1""", [college_id]):
        if a["student_id"] not in ids:
            continue
        for r in ev.machine_rounds(a):
            if r["pct"] is not None and r["key"] in round_cat:
                parts[a["student_id"]][round_cat[r["key"]]]["mock"].append(float(r["pct"]))
    out: Dict[int, Dict[str, dict]] = {}
    for sid, cats in parts.items():
        out[sid] = {}
        for cat, srcs in cats.items():
            means = [_mean(v) for v in srcs.values() if v]
            out[sid][cat] = {"score": _mean([m for m in means if m is not None]), "n": sum(len(v) for v in srcs.values()), "sources": {k: len(v) for k, v in srcs.items()}}
    return out


def _aggregate(rows: List[dict], scores: Dict[int, Dict[str, dict]], cat: str) -> dict:
    vals = [scores[r["id"]][cat]["score"] for r in rows if scores.get(r["id"], {}).get(cat, {}).get("score") is not None]
    total = len(rows)
    return {"students": total, "withData": len(vals), "coveragePct": _r(100 * len(vals) / total) if total else None, "avgScore": _r(_mean(vals)),
            "strongPct": _r(100 * sum(1 for v in vals if v >= STRONG) / len(vals)) if vals else None,
            "weakPct": _r(100 * sum(1 for v in vals if v < WEAK) / len(vals)) if vals else None,
            "readyPct": _r(100 * sum(1 for v in vals if v >= PROFICIENT) / total) if total else None}


# ---------------------------------------------------------------- demand
def _postings(college_id: int, today: date, days: int) -> Tuple[List[dict], List[dict], List[dict]]:
    """(current, previous, all) postings with the categories each one asks for and the skills it names."""
    items: List[dict] = []
    for r in query_all("SELECT title, source, posted_at, ingested_at, body, must_skills_json, preferred_skills_json FROM job_postings WHERE college_id = $1", [college_id]):
        names = (safe_json_parse(r["must_skills_json"], []) or []) + (safe_json_parse(r["preferred_skills_json"], []) or [])
        items.append({"day": jd._parse_day(r.get("posted_at")) or jd._parse_day(r["ingested_at"]), "ingestedAt": r["ingested_at"], "source": r["source"],
                      "skills": {skill_key(n) for n in names}, "cats": {classify(n) for n in names} | categories_in_text(r.get("body")) - {None}})
    for d in query_all("SELECT created_at, drive_date, must_have_skills_json, preferred_skills_json FROM drives WHERE college_id = $1 AND status <> 'rejected'", [college_id]):
        names = (safe_json_parse(d["must_have_skills_json"], []) or []) + (safe_json_parse(d["preferred_skills_json"], []) or [])
        if names:
            items.append({"day": jd._parse_day(str(d.get("created_at") or "")) or jd._parse_day(d.get("drive_date")), "ingestedAt": str(d.get("created_at") or ""),
                          "source": "drive", "skills": {skill_key(n) for n in names}, "cats": {classify(n) for n in names}})
    for it in items:
        it["cats"].discard(None)
    items = [i for i in items if i["day"]]
    cur_from, prev_from = today - timedelta(days=days), today - timedelta(days=2 * days)
    return ([i for i in items if cur_from < i["day"] <= today], [i for i in items if prev_from < i["day"] <= cur_from], items)


def _demand(cur: List[dict], prev: List[dict], test) -> dict:
    n_cur, n_prev = sum(1 for p in cur if test(p)), sum(1 for p in prev if test(p))
    demand = _r(100 * n_cur / len(cur)) if cur else None
    before = _r(100 * n_prev / len(prev)) if prev else None
    enough = len(cur) >= jd.MIN_POSTINGS and len(prev) >= jd.MIN_POSTINGS
    delta = _r(demand - before) if enough and demand is not None and before is not None else None
    trend = "insufficient data" if delta is None else "rising" if delta >= jd.TREND_POINTS else "falling" if delta <= -jd.TREND_POINTS else "steady"
    tags = []
    if demand is not None and len(cur) >= jd.MIN_POSTINGS:
        if demand >= HIGH_DEMAND:
            tags.append("High demand")
        if trend == "rising":
            tags.append("Emerging")
        if trend == "falling":
            tags.append("Declining")
    return {"demandPct": demand, "previousDemandPct": before, "changePts": delta, "trend": trend, "postings": n_cur, "tags": tags}


def _demand_meta(college_id: int, days: int, cur: List[dict], prev: List[dict], allp: List[dict], today: date) -> dict:
    stamps = [p["ingestedAt"] for p in allp if p["ingestedAt"]]
    latest = max(stamps) if stamps else None
    latest_day = jd._parse_day(latest)
    sources: Dict[str, int] = {}
    for p in cur:
        sources[p["source"]] = sources.get(p["source"], 0) + 1
    notes = []
    if not cur:
        notes.append("No job descriptions or drive requirements fall in this window, so no industry demand is shown. Add job descriptions on the Job descriptions tab.")
    elif len(cur) < jd.MIN_POSTINGS:
        notes.append(f"Only {len(cur)} posting(s) in this window; demand shares are indicative until there are at least {jd.MIN_POSTINGS}.")
    stale = bool(latest_day and (today - latest_day).days > jd.STALE_DAYS)
    if stale:
        notes.append(f"The newest posting was added {(today - latest_day).days} days ago; demand may be out of date.")
    return {"windowDays": days, "currentPostings": len(cur), "previousPostings": len(prev), "sources": sources, "latestIngestedAt": latest, "stale": stale, "notes": notes,
            "method": f"Demand = share of postings in the last {days} days that name a skill of the category or use its wording (job text is read where the full description was stored; "
                      f"drive requirements contribute their skill lists). Postings are college-wide, not per department. A trend needs {jd.MIN_POSTINGS}+ postings in both windows and a change of "
                      f"{jd.TREND_POINTS}+ points. Soft-skill categories can only be detected from job text."}


# ---------------------------------------------------------------- heatmap
def heatmap(scope: ch.Scope, days: int = 90) -> dict:
    days = max(7, min(int(days), 365))
    today = datetime.now(timezone.utc).date()
    rows = ch.students(scope)
    ids = {r["id"] for r in rows}
    scores = student_scores(scope.college_id, ids)
    cur, prev, allp = _postings(scope.college_id, today, days)
    cats = []
    for key in KEYS:
        agg = _aggregate(rows, scores, key)
        dem = _demand(cur, prev, lambda p, k=key: k in p["cats"])
        gap = _r(max(0.0, dem["demandPct"] - (agg["readyPct"] or 0.0))) if dem["demandPct"] is not None and rows else None
        status = ("no data" if agg["avgScore"] is None else "strong" if agg["avgScore"] >= STRONG else "developing" if agg["avgScore"] >= WEAK else "weak")
        train = (gap is not None and gap >= GAP_TRAIN) or status == "weak"
        reasons = []
        if gap is not None and gap >= GAP_TRAIN:
            reasons.append(f"{dem['demandPct']}% of postings ask for it but only {agg['readyPct']}% of students show proficiency")
        if status == "weak":
            reasons.append(f"average score {agg['avgScore']}% is below {int(WEAK)}%")
        cats.append({"key": key, "label": LABEL[key], **agg, "status": status, "demand": dem, "gapPts": gap, "needsTraining": train, "trainingReason": "; ".join(reasons) or None})
    # comparisons: year view ignores the year filter, department view ignores the department filter
    all_year_rows = ch.students(scope, ignore_year=True)
    scores_y = student_scores(scope.college_id, {r["id"] for r in all_year_rows}) if scope.year or scope.batch else scores
    by_year = []
    for y in ch.YEARS:
        grp = [r for r in all_year_rows if r["studentYear"] == y]
        by_year.append({"group": y, "students": len(grp), "cells": {k: {kk: v for kk, v in _aggregate(grp, scores_y, k).items() if kk in ("avgScore", "withData")} for k in KEYS}})
    all_dept_rows = ch.students(scope, ignore_department=True)
    scores_d = student_scores(scope.college_id, {r["id"] for r in all_dept_rows}) if (scope.department and not scope.locked) else scores
    depts = sorted({r["branch"] for r in all_dept_rows if r.get("branch")})
    by_dept = []
    for d in depts:
        grp = [r for r in all_dept_rows if r.get("branch") == d]
        by_dept.append({"group": d, "students": len(grp), "cells": {k: {kk: v for kk, v in _aggregate(grp, scores_d, k).items() if kk in ("avgScore", "withData")} for k in KEYS}})
    return {"scope": {"department": scope.department, "year": scope.year, "batch": scope.batch, "locked": scope.locked, "students": len(rows)},
            "thresholds": {"proficient": PROFICIENT, "strong": STRONG, "weak": WEAK, "highDemand": HIGH_DEMAND, "trainGap": GAP_TRAIN},
            "categories": cats, "byYear": by_year, "byDepartment": by_dept,
            "industry": _demand_meta(scope.college_id, days, cur, prev, allp, today),
            "method": "Proficiency uses evidence only: verified skills (attested level), completed coding assessments and mock drive round scores. A category with no evidence shows 'no data', not 0. "
                      "Ready % = students with a category score of 60+ out of all students in scope. Gap = demand % minus ready %, never below 0. Demand and proficiency are separate measures."}


def category_detail(scope: ch.Scope, key: str, days: int = 90, page: int = 1, page_size: int = 25, sort: str = "asc") -> dict:
    if key not in LABEL:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Unknown skill category.")
    today = datetime.now(timezone.utc).date()
    rows = ch.students(scope)
    ids = {r["id"] for r in rows}
    scores = student_scores(scope.college_id, ids)
    cur, prev, _ = _postings(scope.college_id, today, max(7, min(int(days), 365)))
    # individual skills: those students hold verified in this category, plus those job postings name
    held: Dict[str, dict] = {}
    now = today
    for s in query_all("SELECT student_id, name, confidence, proficiency_level, expires_at FROM skills WHERE college_id = $1 AND state = 'Verified'", [scope.college_id]):
        if s["student_id"] in ids and classify(s["name"]) == key:
            exp = jd._parse_day(s.get("expires_at"))
            if exp and exp < now:
                continue
            h = held.setdefault(skill_key(s["name"]), {"skill": s["name"], "scores": set(), "vals": []})
            h["scores"].add(s["student_id"])
            lvl = s.get("proficiency_level")
            h["vals"].append(float(LEVEL_SCORE[lvl] if lvl in LEVEL_SCORE else (s.get("confidence") or 0)))
    names = {skill_key(n): n for n in jd.SKILLS if classify(n) == key}
    for k, n in names.items():
        held.setdefault(k, {"skill": n, "scores": set(), "vals": []})
    skills = []
    for k, h in held.items():
        dem = _demand(cur, prev, lambda p, kk=k: kk in p["skills"])
        ready = _r(100 * sum(1 for v in h["vals"] if v >= PROFICIENT) / len(rows)) if rows else None
        skills.append({"skill": h["skill"], "verifiedStudents": len(h["scores"]), "avgVerifiedScore": _r(_mean(h["vals"])), "readyPct": ready, "demand": dem,
                       "gapPts": _r(max(0.0, dem["demandPct"] - (ready or 0.0))) if dem["demandPct"] is not None and rows else None})
    skills.sort(key=lambda s: (-(s["demand"]["demandPct"] or 0), -s["verifiedStudents"], s["skill"]))
    people = []
    for r in rows:
        c = scores.get(r["id"], {}).get(key)
        people.append({"studentId": r["id"], "name": r["name"], "rollNo": r["roll_no"], "department": r["branch"], "year": r["studentYear"], "batch": r["batch_year"],
                       "score": _r(c["score"]) if c else None, "evidence": c["n"] if c else 0, "sources": c["sources"] if c else {}})
    have = sorted([p for p in people if p["score"] is not None], key=lambda p: (p["score"], p["name"]), reverse=(sort == "desc"))
    ordered = have + [p for p in people if p["score"] is None]       # students with no evidence always last
    pages = max(1, -(-len(ordered) // page_size))
    page = max(1, min(page, pages))
    return {"key": key, "label": LABEL[key], "skills": skills, "students": ordered[(page - 1) * page_size: page * page_size], "total": len(ordered), "page": page, "pages": pages,
            "pageSize": page_size, "withData": len(have), "noEvidence": len(ordered) - len(have)}
