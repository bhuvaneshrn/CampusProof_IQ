"""ATS-friendly resume model + LaTeX renderer.

One plain, single-column layout (no tables, icons, images or multi-column tricks) so applicant tracking systems parse it
cleanly. The model is built only from the student's own records (see ``ground_resume``); nothing is invented, and
sections with no data are omitted rather than filled with placeholders.
"""
import re
from typing import Any, Dict, List, Optional

_BLANK = {"", "none", "null", "undefined", "n/a", "nan"}

_LATEX_SPECIALS = {
    "\\": r"\textbackslash{}", "&": r"\&", "%": r"\%", "$": r"\$", "#": r"\#", "_": r"\_",
    "{": r"\{", "}": r"\}", "~": r"\textasciitilde{}", "^": r"\textasciicircum{}",
}
_UNICODE_MAP = {"\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u2022": "-", "\u00a0": " ",
                "\u2013": "--", "\u2014": "--", "\u2010": "-", "\u2011": "-", "\u2212": "-"}

# Keyword buckets, matched on the lower-cased skill name. Anything unmatched goes to "Other Skills".
_SKILL_GROUPS: List[tuple] = [
    ("AI and GenAI", ("generative ai", "genai", "llm", "prompt", "rag", "ai agent", "machine learning", "deep learning", "nlp", "tensorflow", "pytorch", "keras")),
    ("Programming Languages", ("java", "python", "c++", "c#", "golang", "rust", "kotlin", "swift", "php", "ruby", "scala", "javascript", "typescript", "sql", "bash", "r")),
    ("Software Development", ("react", "node", "express", "next", "angular", "vue", "html", "css", "tailwind", "rest", "api", "flutter", "django", "flask", "fastapi", "spring", "graphql", "android")),
    ("Databases", ("sql", "mongodb", "postgres", "mysql", "oracle", "redis", "sqlite", "firebase", "dynamodb")),
    ("Tools and DevOps", ("git", "github", "gitlab", "docker", "kubernetes", "jenkins", "ci/cd", "terraform", "ansible", "linux", "postman", "jupyter", "canva", "figma", "aws", "azure", "gcp")),
    ("Data and ML", ("pandas", "numpy", "matplotlib", "scikit", "sklearn", "statistic", "regression", "tableau", "power bi", "excel", "data analysis")),
    ("Computer Vision", ("opencv", "yolo", "computer vision", "boxmot", "sort")),
]
_LANGUAGES = {"java", "python", "c", "c++", "c#", "go", "golang", "rust", "kotlin", "swift", "php", "ruby", "scala", "javascript", "typescript", "sql", "bash", "r"}
_DATABASES = {"sql", "mongodb", "postgresql", "postgres", "mysql", "oracle sql", "oracle", "redis", "sqlite", "firebase", "dynamodb"}


def clean(v: Any) -> Optional[str]:
    if v is None:
        return None
    t = str(v).strip()
    return None if t.lower() in _BLANK else t


def tex(value: Any) -> str:
    """Escape a value for LaTeX body text."""
    s = clean(value) or ""
    for k, v in _UNICODE_MAP.items():
        s = s.replace(k, v)
    s = s.encode("ascii", errors="ignore").decode("ascii")
    return "".join(_LATEX_SPECIALS.get(ch, ch) for ch in s)


def _url(value: Any) -> Optional[str]:
    u = clean(value)
    return u if u and u.startswith(("http://", "https://")) else None


def _tex_url(u: str) -> str:
    """URLs go inside \\href{}, where only a few characters need escaping."""
    return u.replace("\\", "").replace("{", "%7B").replace("}", "%7D").replace("%", r"\%").replace("#", r"\#").replace("&", r"\&").replace("_", r"\_")


def _strip_label(skill: str) -> str:
    """'Python (Advanced)' / 'Docker (self-declared)' -> 'Python' / 'Docker'. Labels are noise to an ATS parser."""
    return re.sub(r"\s*\([^)]*\)\s*$", "", skill).strip()


def group_skills(names: List[str]) -> List[tuple]:
    """Bucket skills under the template's headings. Each skill appears once, in the first bucket that fits."""
    buckets: Dict[str, List[str]] = {}
    order = [g for g, _ in _SKILL_GROUPS] + ["Other Skills"]
    seen = set()
    for raw in names:
        n = _strip_label(raw)
        key = n.lower()
        if not n or key in seen:
            continue
        seen.add(key)
        target = "Other Skills"
        if key in _LANGUAGES:
            target = "Programming Languages"
        elif key in _DATABASES:
            target = "Databases"
        else:
            for group, words in _SKILL_GROUPS:
                if any(re.search(rf"(?<![a-z]){re.escape(w)}(?![a-z])", key) for w in words if len(w) > 1):
                    target = group
                    break
        buckets.setdefault(target, []).append(n)
    return [(g, buckets[g]) for g in order if buckets.get(g)]


def ats_model(*, user: dict, student: dict, college: Optional[dict], resume: dict) -> dict:
    """Flatten the grounded resume + records into the sections the ATS layout prints."""
    skills = list(resume.get("verifiedSkills") or []) + list(resume.get("additionalSkills") or [])
    projects = []
    for p in resume.get("projects") or []:
        if not isinstance(p, dict) or not clean(p.get("title")):
            continue
        bullets = [clean(h) for h in (p.get("highlights") or [])]
        # Platform status lines ("Status: ...", "Repository link: ...") are bookkeeping, not resume content.
        bullets = [b for b in bullets if b and not re.match(r"^(status|repository link|security scan)\s*:", b, re.I)]
        projects.append({"title": clean(p["title"]), "url": _url(p.get("url")), "stack": [s for s in (p.get("techStack") or []) if clean(s)], "bullets": bullets})
    edu = resume.get("education") or {}
    college_name = clean(edu.get("institution")) or clean((college or {}).get("name"))
    gh = clean(student.get("github_username"))
    batch = clean(student.get("batch_year"))
    cgpa = clean(student.get("cgpa"))
    try:
        cgpa = f"{float(cgpa):.2f}".rstrip("0").rstrip(".") if cgpa and float(cgpa) > 0 else None
    except ValueError:
        pass
    return {
        "name": clean(user.get("name")) or "Candidate",
        "email": clean(user.get("email")),
        "phone": clean(student.get("phone")),
        "github": f"https://github.com/{gh}" if gh else None,
        "summary": clean(resume.get("summary")),
        "education": {
            "institution": college_name,
            "degree": clean(edu.get("degree")) or (f"B.Tech in {clean(student.get('branch'))}" if clean(student.get("branch")) else None),
            "graduation": f"{batch}" if batch else None,
            "cgpa": cgpa,
        },
        "skills": group_skills(skills),
        "projects": projects,
        "activities": [a for a in (clean(x) for x in (resume.get("achievements") or [])) if a],
    }


def build_candidate_resume_latex(*, user: dict, student: dict, college: Optional[dict], resume: dict) -> str:
    m = ats_model(user=user, student=student, college=college, resume=resume)
    out: List[str] = [r"""\documentclass[10pt,a4paper]{article}

% Packages
\usepackage[margin=0.65in]{geometry}
\usepackage{titlesec}
\usepackage{enumitem}
\usepackage[hidelinks]{hyperref}
\usepackage{xcolor}
\usepackage{tabularx}

% Page formatting
\pagestyle{empty}
\setlength{\parindent}{0pt}
\setlength{\parskip}{2pt}

% Section formatting
\titleformat{\section}
{\large\bfseries}
{}{0em}{}[\titlerule]

\titlespacing{\section}{0pt}{9pt}{5pt}

% Bullet formatting
\setlist[itemize]{
    leftmargin=15pt,
    itemsep=2pt,
    topsep=2pt
}

\begin{document}
"""]

    out.append("%================ HEADER =================\n")
    out.append("\\begin{center}")
    out.append(f"    {{\\LARGE \\textbf{{{tex(m['name'])}}}}}")
    if m["email"]:
        out[-1] += "\\\\[4pt]"
        out.append(f"    \\href{{mailto:{_tex_url(m['email'])}}}{{{tex(m['email'])}}}")
    out.append("\\end{center}\n\n\\vspace{-5pt}\n")
    contact = []
    if m["phone"]:
        contact.append(f"\\textbf{{Phone:}} {tex(m['phone'])}")
    if m["github"]:
        contact.append(f"\\textbf{{GitHub:}} \\href{{{_tex_url(m['github'])}}}{{{tex(m['github'])}}}")
    if contact:
        out.append("\\noindent\n" + "\\\\\n".join(contact) + "\n\n\\vspace{4pt}\n")

    if m["summary"]:
        out.append("%================ INTRODUCTION =================\n")
        out.append("\\section*{Introduction}\n")
        out.append(tex(m["summary"]) + "\n")

    e = m["education"]
    if e["institution"] or e["degree"]:
        out.append("%================ EDUCATION =================\n")
        out.append("\\section*{Education}\n")
        head = f"\\textbf{{{tex(e['institution'] or e['degree'])}}}"
        if e["graduation"]:
            head += f"\n\\hfill {tex(e['graduation'])}"
        out.append(head + "\\\\")
        if e["institution"] and e["degree"]:
            out.append(tex(e["degree"]) + ("\\\\" if e["cgpa"] else ""))
        if e["cgpa"]:
            out.append(f"CGPA: {tex(e['cgpa'])}")
        out.append("")

    if m["skills"]:
        out.append("%================ TECHNICAL SKILLS =================\n")
        out.append("\\section*{Technical Skills}\n")
        for group, items in m["skills"]:
            out.append(f"\\textbf{{{tex(group)}:}} {', '.join(tex(i) for i in items)}\n")

    if m["projects"]:
        out.append("%================ PROJECTS =================\n")
        out.append("\\section*{Projects}\n")
        for p in m["projects"]:
            line = f"\\textbf{{{tex(p['title'])}}}"
            if p["url"]:
                line += f"\n\\hfill\n\\href{{{_tex_url(p['url'])}}}{{GitHub Repo}}"
            out.append(line + "\n")
            bullets = list(p["bullets"])
            if p["stack"]:
                bullets.append("Technologies: " + ", ".join(p["stack"]))
            if bullets:
                out.append("\\begin{itemize}")
                out.extend(f"    \\item {tex(b)}\n" for b in bullets)
                out.append("\\end{itemize}\n")

    if m["activities"]:
        out.append("%================ LEADERSHIP =================\n")
        out.append("\\section*{Achievements and Activities}\n")
        out.append("\\begin{itemize}")
        out.extend(f"    \\item {tex(a)}" for a in m["activities"])
        out.append("\\end{itemize}\n")

    out.append("\\end{document}\n")
    return "\n".join(out)
