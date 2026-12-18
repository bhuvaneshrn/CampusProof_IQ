"""Target roles and the skills each one needs.

A student is not limited to a short fixed list: they can type any role (Data Analyst, UI/UX Designer, ...).
Resolution order for a typed role:
  1. the built-in catalog, by exact name or a known alias            -> source "catalog"
  2. a close spelling of a catalog role ("data analist")            -> source "catalog"
  3. a role someone already asked for (cached in custom_roles)      -> its stored source
  4. a new role: skills suggested by the AI model when it is configured, otherwise estimated from keywords,
     then cached so every student sees the same requirements          -> source "ai" / "estimate"
"""
import difflib
import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from ..db import query, query_one, safe_json_parse

BASE_ROLES: Dict[str, Dict[str, List[str]]] = {
    "Backend Developer": {"mustHave": ["Node.js", "SQL", "Python", "TypeScript"], "preferred": ["Docker", "PostgreSQL", "REST API"]},
    "Full Stack Engineer": {"mustHave": ["React", "Node.js", "TypeScript", "SQL"], "preferred": ["Docker", "MongoDB", "JavaScript"]},
    "AI / ML Engineer": {"mustHave": ["Python", "Machine Learning", "SQL"], "preferred": ["Docker", "PowerBI", "FastAPI"]},
    "Cloud Platform Associate": {"mustHave": ["Python", "Docker", "SQL"], "preferred": ["Kubernetes", "TypeScript"]},
}

MORE_ROLES: Dict[str, Dict[str, List[str]]] = {
    "Software Engineer": {"mustHave": ["Data Structures & Algorithms", "OOP", "SQL", "Git"], "preferred": ["System Design", "REST API", "Docker"]},
    "Frontend Developer": {"mustHave": ["HTML", "CSS", "JavaScript", "React"], "preferred": ["TypeScript", "Responsive Design", "Git"]},
    "UI / UX Designer": {"mustHave": ["Figma", "User Research", "Wireframing", "Prototyping"], "preferred": ["Design Systems", "Accessibility", "HTML & CSS"]},
    "Data Analyst": {"mustHave": ["SQL", "Excel", "Python", "Data Visualization"], "preferred": ["Power BI", "Tableau", "Statistics"]},
    "Data Scientist": {"mustHave": ["Python", "Machine Learning", "Statistics", "SQL"], "preferred": ["Deep Learning", "Pandas", "Data Visualization"]},
    "Data Engineer": {"mustHave": ["Python", "SQL", "ETL", "Data Warehousing"], "preferred": ["Apache Spark", "Airflow", "AWS"]},
    "DevOps Engineer": {"mustHave": ["Linux", "Docker", "CI/CD", "Git"], "preferred": ["Kubernetes", "Terraform", "AWS"]},
    "Site Reliability Engineer": {"mustHave": ["Linux", "Python", "Monitoring", "Docker"], "preferred": ["Kubernetes", "Terraform", "Cloud Platforms"]},
    "Mobile App Developer": {"mustHave": ["Android", "Kotlin", "REST API", "Git"], "preferred": ["Flutter", "Firebase", "React Native"]},
    "QA / Test Engineer": {"mustHave": ["Manual Testing", "Test Automation", "Selenium", "SQL"], "preferred": ["API Testing", "Jira", "CI/CD"]},
    "Cybersecurity Analyst": {"mustHave": ["Network Security", "Linux", "SIEM", "Vulnerability Assessment"], "preferred": ["Python", "Ethical Hacking", "Incident Response"]},
    "Business Analyst": {"mustHave": ["SQL", "Excel", "Requirements Analysis", "Data Visualization"], "preferred": ["Power BI", "Jira", "Communication"]},
    "Embedded Systems Engineer": {"mustHave": ["C", "C++", "Microcontrollers", "RTOS"], "preferred": ["Embedded Linux", "Python", "Communication Protocols"]},
    "Java Developer": {"mustHave": ["Java", "Spring Boot", "SQL", "REST API"], "preferred": ["Hibernate", "Docker", "Microservices"]},
    "Python Developer": {"mustHave": ["Python", "SQL", "REST API", "Git"], "preferred": ["Django", "FastAPI", "Docker"]},
    ".NET Developer": {"mustHave": ["C#", ".NET", "SQL", "REST API"], "preferred": ["Azure", "Entity Framework", "Docker"]},
    "Database Administrator": {"mustHave": ["SQL", "PostgreSQL", "Database Design", "Backup & Recovery"], "preferred": ["MySQL", "Performance Tuning", "Linux"]},
    "Network Engineer": {"mustHave": ["Networking", "TCP/IP", "Routing & Switching", "Network Security"], "preferred": ["Linux", "Cloud Networking", "Python"]},
    "Product Manager": {"mustHave": ["Product Strategy", "Requirements Analysis", "Data Analysis", "Communication"], "preferred": ["SQL", "Jira", "User Research"]},
    "Blockchain Developer": {"mustHave": ["Solidity", "Ethereum", "JavaScript", "Cryptography"], "preferred": ["Web3.js", "Rust", "Smart Contract Security"]},
    "Game Developer": {"mustHave": ["C#", "Unity", "C++", "Game Physics"], "preferred": ["Unreal Engine", "3D Math", "Git"]},
}

ALIASES: Dict[str, str] = {
    "backend engineer": "Backend Developer", "back end developer": "Backend Developer", "server side developer": "Backend Developer",
    "full stack developer": "Full Stack Engineer", "fullstack developer": "Full Stack Engineer", "fullstack engineer": "Full Stack Engineer", "mern developer": "Full Stack Engineer",
    "ml engineer": "AI / ML Engineer", "machine learning engineer": "AI / ML Engineer", "ai engineer": "AI / ML Engineer", "ai ml engineer": "AI / ML Engineer",
    "artificial intelligence engineer": "AI / ML Engineer", "deep learning engineer": "AI / ML Engineer", "genai engineer": "AI / ML Engineer",
    "cloud engineer": "Cloud Platform Associate", "aws engineer": "Cloud Platform Associate", "cloud associate": "Cloud Platform Associate", "cloud architect": "Cloud Platform Associate",
    "sde": "Software Engineer", "software developer": "Software Engineer", "software development engineer": "Software Engineer", "programmer": "Software Engineer",
    "web developer": "Frontend Developer", "react developer": "Frontend Developer", "front end developer": "Frontend Developer", "frontend engineer": "Frontend Developer", "ui developer": "Frontend Developer",
    "ui ux developer": "UI / UX Designer", "ui ux designer": "UI / UX Designer", "ux designer": "UI / UX Designer", "ui designer": "UI / UX Designer", "product designer": "UI / UX Designer",
    "ux": "UI / UX Designer", "ui ux": "UI / UX Designer", "graphic designer": "UI / UX Designer", "ux researcher": "UI / UX Designer",
    "data analytics": "Data Analyst", "business intelligence analyst": "Data Analyst", "bi analyst": "Data Analyst", "bi developer": "Data Analyst", "analytics engineer": "Data Analyst",
    "data science": "Data Scientist", "data science engineer": "Data Scientist",
    "etl developer": "Data Engineer", "big data engineer": "Data Engineer",
    "devops": "DevOps Engineer", "devops developer": "DevOps Engineer", "platform engineer": "DevOps Engineer", "sre": "Site Reliability Engineer",
    "android developer": "Mobile App Developer", "ios developer": "Mobile App Developer", "app developer": "Mobile App Developer", "flutter developer": "Mobile App Developer", "mobile developer": "Mobile App Developer",
    "qa engineer": "QA / Test Engineer", "tester": "QA / Test Engineer", "software tester": "QA / Test Engineer", "sdet": "QA / Test Engineer", "test engineer": "QA / Test Engineer", "qa analyst": "QA / Test Engineer",
    "security analyst": "Cybersecurity Analyst", "cyber security analyst": "Cybersecurity Analyst", "information security analyst": "Cybersecurity Analyst", "soc analyst": "Cybersecurity Analyst", "penetration tester": "Cybersecurity Analyst",
    "ba": "Business Analyst", "functional analyst": "Business Analyst",
    "embedded engineer": "Embedded Systems Engineer", "firmware engineer": "Embedded Systems Engineer", "iot engineer": "Embedded Systems Engineer",
    "java engineer": "Java Developer", "spring developer": "Java Developer", "python engineer": "Python Developer", "django developer": "Python Developer",
    "dotnet developer": ".NET Developer", "net developer": ".NET Developer", "c sharp developer": ".NET Developer",
    "dba": "Database Administrator", "database engineer": "Database Administrator", "network administrator": "Network Engineer", "network admin": "Network Engineer",
    "pm": "Product Manager", "associate product manager": "Product Manager", "web3 developer": "Blockchain Developer", "smart contract developer": "Blockchain Developer",
    "unity developer": "Game Developer", "game programmer": "Game Developer",
}

CATALOG: Dict[str, Dict[str, List[str]]] = {**BASE_ROLES, **MORE_ROLES}

# Used only when the AI model is unavailable: a rough starting point from words in the role name, never presented as a fact.
KEYWORD_FAMILIES = [
    (("data", "analyt", "bi ", "insight", "report"), ["SQL", "Excel", "Python", "Data Visualization"], ["Power BI", "Statistics"]),
    (("design", "ux", "ui ", "creative", "graphic"), ["Figma", "Wireframing", "Prototyping", "User Research"], ["Design Systems", "Accessibility"]),
    (("web", "front", "react", "angular", "vue"), ["HTML", "CSS", "JavaScript", "Git"], ["React", "TypeScript"]),
    (("security", "cyber", "hack", "forensic"), ["Network Security", "Linux", "Vulnerability Assessment"], ["Python", "Incident Response"]),
    (("cloud", "devops", "infra", "sysadmin", "platform"), ["Linux", "Docker", "Git", "CI/CD"], ["Kubernetes", "AWS", "Terraform"]),
    (("mobile", "android", "ios", "app "), ["Git", "REST API", "UI Design Basics"], ["Kotlin", "Flutter", "Firebase"]),
    (("embedded", "firmware", "iot", "vlsi", "robot"), ["C", "C++", "Microcontrollers"], ["Python", "RTOS"]),
    (("test", "qa", "quality"), ["Manual Testing", "Test Automation", "SQL"], ["Selenium", "Jira"]),
    (("market", "sales", "business", "product", "manager", "consult"), ["Communication", "Excel", "Requirements Analysis"], ["SQL", "Presentation Skills"]),
]
GENERIC = (["Problem Solving", "Communication", "Git"], ["Domain Knowledge"])


def normalise(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9#+. ]+", " ", str(text or "").lower().replace("/", " ").replace("&", " and "))).strip()


def clean_role_name(text: str) -> str:
    """What a student typed, tidied for storage: trimmed, collapsed spaces, limited characters and length."""
    t = re.sub(r"\s+", " ", re.sub(r"[^\w .+#/&()-]", "", str(text or ""))).strip()[:60]
    return t if t.isupper() and len(t) <= 4 else t.title() if t.islower() else t


_INDEX: Dict[str, str] = {}
for _name in CATALOG:
    _INDEX[normalise(_name)] = _name
for _alias, _name in ALIASES.items():
    _INDEX[normalise(_alias)] = _name


def match_builtin(text: str) -> Optional[str]:
    key = normalise(text)
    if not key:
        return None
    if key in _INDEX:
        return _INDEX[key]
    stripped = re.sub(r"\b(intern|internship|trainee|junior|senior|fresher|entry level|associate|jr|sr)\b", "", key).strip()
    if stripped and stripped in _INDEX:
        return _INDEX[stripped]
    close = difflib.get_close_matches(stripped or key, list(_INDEX), n=1, cutoff=0.84)
    return _INDEX[close[0]] if close else None


def _row_to_role(row: dict) -> dict:
    return {"name": row["display_name"], "mustHave": safe_json_parse(row.get("must_json"), []) or [], "preferred": safe_json_parse(row.get("preferred_json"), []) or [],
            "source": row.get("source") or "estimate"}


def cached_custom(text: str) -> Optional[dict]:
    key = normalise(text)
    if not key:
        return None
    try:
        row = query_one("SELECT * FROM custom_roles WHERE role_key = $1", [key])
    except Exception:
        return None
    return _row_to_role(row) if row else None


def _clean_skills(items: Any, limit: int) -> List[str]:
    out, seen = [], set()
    for x in items if isinstance(items, list) else []:
        s = re.sub(r"\s+", " ", re.sub(r"[^\w .+#/&()-]", "", str(x or ""))).strip()[:40]
        if 1 < len(s) and s.lower() not in seen:
            seen.add(s.lower())
            out.append(s)
        if len(out) >= limit:
            break
    return out


def estimate(role: str) -> Dict[str, List[str]]:
    text = f" {normalise(role)} "
    for words, must, pref in KEYWORD_FAMILIES:
        if any(w in text for w in words):
            return {"mustHave": list(must), "preferred": list(pref)}
    return {"mustHave": list(GENERIC[0]), "preferred": list(GENERIC[1])}


async def suggest_with_ai(role: str) -> Optional[Dict[str, List[str]]]:
    """Ask the model for the skills an entry-level hire in this role needs. None when it is not configured or fails."""
    import os
    from .ai import call_groq
    from .integrations import get_secret
    api_key = (get_secret("GROQ_CHAT_API_KEY") or get_secret("GROQ_RESUME_API_KEY") or "").strip()
    if not api_key:
        return None
    prompt = (
        f'List the skills an entry-level candidate needs to be hired as a "{role}" in India. Answer as JSON only: '
        '{"mustHave": [4 to 6 core skills], "preferred": [3 to 5 nice-to-have skills]}. Use short, standard names of skills or tools '
        '(for example "SQL", "Figma", "Power BI"). No sentences, no duplicates, nothing about soft skills unless the role is mostly non-technical.'
    )
    try:
        raw = await call_groq(api_key, os.getenv("GROQ_CHAT_MODEL") or "openai/gpt-oss-20b",
                              [{"role": "system", "content": "You are a careful campus-placement career advisor."}, {"role": "user", "content": prompt}], 0.2, True)
        data = json.loads(raw)
    except Exception:
        return None
    must, pref = _clean_skills(data.get("mustHave"), 6), _clean_skills(data.get("preferred"), 5)
    return {"mustHave": must, "preferred": [p for p in pref if p.lower() not in {m.lower() for m in must}]} if len(must) >= 2 else None


def resolve(text: str, create: bool = False, created_by: Optional[int] = None, ai=None) -> Optional[dict]:
    """The requirements for any typed role. With create=True an unknown role is created (AI first, then keyword estimate) and
    cached. `ai` is a callable (role) -> dict | None, used for the model call, so callers decide how to run async code."""
    typed = clean_role_name(text)
    if not typed:
        return None
    built = match_builtin(typed)
    if built:
        return {"name": built, **CATALOG[built], "source": "catalog"}
    found = cached_custom(typed)
    if found:
        return found
    if not create:
        return None
    suggestion, source = (ai(typed) if ai else None), "ai"
    if suggestion:                                       # whatever came back is cleaned before it is stored and shown to everyone
        must = _clean_skills(suggestion.get("mustHave"), 6)
        pref = [p for p in _clean_skills(suggestion.get("preferred"), 5) if p.lower() not in {m.lower() for m in must}]
        suggestion = {"mustHave": must, "preferred": pref} if len(must) >= 2 else None
    if not suggestion:
        suggestion, source = estimate(typed), "estimate"
    query("""INSERT INTO custom_roles (role_key, display_name, must_json, preferred_json, source, created_by, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (role_key) DO NOTHING""",
          [normalise(typed), typed, json.dumps(suggestion["mustHave"]), json.dumps(suggestion["preferred"]), source, created_by, datetime.now(timezone.utc).isoformat()])
    return cached_custom(typed) or {"name": typed, **suggestion, "source": source}


def search(text: str, limit: int = 8) -> List[str]:
    """Catalog role names for the search box: names that contain the words typed, best matches first."""
    q = normalise(text)
    names = list(CATALOG)
    if not q:
        return names[:limit]
    scored = []
    for n in names:
        key = normalise(n)
        score = 3 if key.startswith(q) else 2 if q in key else sum(1 for w in q.split() if w in key)
        if score:
            scored.append((-score, n))
    for alias, n in ALIASES.items():
        if q in normalise(alias) and all(n != s[1] for s in scored):
            scored.append((-1, n))
    return [n for _, n in sorted(scored)][:limit]


class RoleCatalog(dict):
    """The built-in roles as a plain dict (so everything that lists or reads roles keeps working), which also understands roles a
    student typed: an alias, a close spelling, or a custom role created earlier. Lookups never call the AI."""

    def _find(self, key):
        r = resolve(key, create=False) if isinstance(key, str) else None
        return {"mustHave": r["mustHave"], "preferred": r["preferred"]} if r else None

    def get(self, key, default=None):
        if dict.__contains__(self, key):
            return dict.__getitem__(self, key)
        found = self._find(key)
        return found if found is not None else default

    def __getitem__(self, key):
        found = self.get(key)
        if found is None:
            raise KeyError(key)
        return found

    def __contains__(self, key):
        return dict.__contains__(self, key) or self._find(key) is not None


ROLE_REQUIREMENTS = RoleCatalog(CATALOG)
