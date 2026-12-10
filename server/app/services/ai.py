import base64
import json
import os
import re
from typing import Any, List, Optional

import httpx

from xml.sax.saxutils import escape as _xml_escape
from ..db import safe_json_parse
from .integrations import Timer, connector_for_groq_key, get_secret, record_event


_UNICODE_HYPHENS = ("\u00ad", "\u2010", "\u2011", "\u2012", "\u2013", "\u2014", "\u2015", "\u2212")


def pdf_safe_text(value: Any, allow_markup: bool = False) -> str:
    """Normalize Unicode punctuation (e.g. non-breaking hyphens U+2011) to WinAnsi-safe ASCII and strip None/null."""
    if value is None:
        return ""
    s = str(value).strip()
    if s in ("None", "null", "[None]", "undefined"):
        return ""
    for ch in _UNICODE_HYPHENS:
        s = s.replace(ch, "-")
    s = (
        s.replace("\u2018", "'")
        .replace("\u2019", "'")
        .replace("\u201c", '"')
        .replace("\u201d", '"')
        .replace("\u2022", "*")
        .replace("\u00a0", " ")
    )
    # Remove any remaining non-latin-1 characters that render as black squares in ReportLab Helvetica
    s = s.encode("latin-1", errors="ignore").decode("latin-1")
    return s if allow_markup else _xml_escape(s)


def build_candidate_resume_pdf(*, user: dict, student: dict, college: Optional[dict], resume: dict) -> bytes:
    """Build a clean, hyphen-safe, zero-[None] evidence-backed Resume PDF for students and recruiters."""
    import io
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=45, rightMargin=45, topMargin=45, bottomMargin=45)
    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("TitleCustom", parent=styles["Heading1"], fontSize=18, textColor=colors.HexColor("#17151B"), spaceAfter=4)
    sub_st = ParagraphStyle("SubCustom", parent=styles["Normal"], fontSize=9.5, textColor=colors.HexColor("#6A6158"), spaceAfter=6)
    head_st = ParagraphStyle("HeadCustom", parent=styles["Heading2"], fontSize=11.5, textColor=colors.HexColor("#BF3B0B"), spaceBefore=8, spaceAfter=4)
    body_st = ParagraphStyle("BodyCustom", parent=styles["Normal"], fontSize=10, textColor=colors.HexColor("#17151B"), leading=14, spaceAfter=4)

    name_txt = pdf_safe_text(user.get("name") or "Candidate")
    college_txt = pdf_safe_text((college or {}).get("name") or "CampusProof IQ")
    branch_txt = pdf_safe_text(student.get("branch"))
    cgpa_txt = pdf_safe_text(student.get("cgpa"))
    sub_parts = [p for p in [pdf_safe_text(user.get("email")), college_txt, f"Branch: {branch_txt}" if branch_txt else "", f"CGPA: {cgpa_txt}" if cgpa_txt else ""] if p]

    story = [
        Paragraph(name_txt, title_st),
        Paragraph(" | ".join(sub_parts), sub_st),
    ]
    gh_parts = []
    if student.get("github_username"):
        gh_parts.append(f"GitHub: https://github.com/{pdf_safe_text(student['github_username'])}")
    if student.get("leetcode_solved"):
        gh_parts.append(f"LeetCode Solved: {pdf_safe_text(student['leetcode_solved'])}")
    if gh_parts:
        story.append(Paragraph(" | ".join(gh_parts), sub_st))

    headline = pdf_safe_text(resume.get("headline") or "Evidence-Verified Candidate")
    if headline:
        story.append(Paragraph(headline, head_st))
    summary = pdf_safe_text(resume.get("summary"))
    if summary:
        story.append(Paragraph(summary, body_st))

    verified_list = [pdf_safe_text(x) for x in (resume.get("verifiedSkills") or []) if pdf_safe_text(x)]
    if verified_list:
        story.append(Paragraph("VERIFIED SKILLS (EVIDENCE-GATED)", head_st))
        story.append(Paragraph("  *  ".join(verified_list), body_st))

    add_list = [pdf_safe_text(x) for x in (resume.get("additionalSkills") or []) if pdf_safe_text(x)]
    if add_list:
        story.append(Paragraph("ADDITIONAL / SELF-DECLARED & AI-OBSERVED SKILLS", head_st))
        story.append(Paragraph("  *  ".join(add_list), body_st))

    projects = [p for p in (resume.get("projects") or []) if isinstance(p, dict) and pdf_safe_text(p.get("title"))]
    if projects:
        story.append(Paragraph("PROJECTS & VERIFIED CONTRIBUTIONS", head_st))
        for proj in projects:
            p_title = pdf_safe_text(proj.get("title"))
            badge = pdf_safe_text(proj.get("verificationBadge"))
            header_line = f"<b>{p_title}</b> [{badge}]" if badge else f"<b>{p_title}</b>"
            story.append(Paragraph(header_line, body_st))
            stack = [pdf_safe_text(t) for t in (proj.get("techStack") or []) if pdf_safe_text(t)]
            if stack:
                story.append(Paragraph(f"Stack: {', '.join(stack)}", sub_st))
            for h in proj.get("highlights") or []:
                h_txt = pdf_safe_text(h)
                if h_txt:
                    story.append(Paragraph(f"- {h_txt}", body_st))

    edu = resume.get("education") or {}
    edu_degree = pdf_safe_text(edu.get("degree") or (f"B.E. / B.Tech in {branch_txt}" if branch_txt else ""))
    edu_inst = pdf_safe_text(edu.get("institution") or (college or {}).get("name"))
    edu_cgpa = pdf_safe_text(edu.get("cgpa") or student.get("cgpa"))
    edu_batch = pdf_safe_text(edu.get("batch") or student.get("batch_year"))
    if edu_degree or edu_inst:
        story.append(Paragraph("EDUCATION", head_st))
        line1 = " - ".join(p for p in [edu_degree, edu_inst] if p)
        if line1:
            story.append(Paragraph(line1, body_st))
        line2 = " | ".join(p for p in [f"CGPA: {edu_cgpa}" if edu_cgpa else "", f"Batch: {edu_batch}" if edu_batch else ""] if p)
        if line2:
            story.append(Paragraph(line2, body_st))

    achievements = [pdf_safe_text(a) for a in (resume.get("achievements") or []) if pdf_safe_text(a)]
    if achievements:
        story.append(Paragraph("VERIFIED ACHIEVEMENTS", head_st))
        for a in achievements:
            story.append(Paragraph(f"- {a}", body_st))

    story.append(Spacer(1, 12))
    story.append(Paragraph("Generated by CampusProof IQ - Every verified skill and project badge is backed by auditable records.", sub_st))
    doc.build(story)
    return buf.getvalue()


async def call_groq(api_key: str, model: str, messages: List[dict], temperature: float = 0.4, json_mode: bool = False) -> str:
    candidates: List[str] = []
    for m in [model or "openai/gpt-oss-20b", "openai/gpt-oss-20b", "openai/gpt-oss-120b", "llama-3.3-70b-versatile"]:
        if m and m not in candidates:
            candidates.append(m)

    last_err: Optional[Exception] = None
    connector = connector_for_groq_key(api_key)
    async with httpx.AsyncClient(timeout=30.0) as client:
        for m in candidates:
            body: dict = {
                "model": m,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": 1800,
            }
            if json_mode:
                body["response_format"] = {"type": "json_object"}

            timer = Timer()
            try:
                resp = await client.post(
                    "https://api.groq.com/openai/v1/chat/completions",
                    headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
                    json=body,
                )
            except Exception as err:
                record_event(connector, "live", False, timer.ms, None, f"{type(err).__name__}: {err}", {"model": m})
                raise
            if resp.is_success:
                record_event(connector, "live", True, timer.ms, resp.status_code, None, {"model": m})
                data = resp.json()
                return (data.get("choices") or [{}])[0].get("message", {}).get("content") or ""

            record_event(connector, "live", False, timer.ms, resp.status_code, f"HTTP {resp.status_code}: {resp.text[:180]}", {"model": m})
            last_err = RuntimeError(f"Groq API error {resp.status_code} ({m}): {resp.text[:180]}")
            if resp.status_code not in (400, 404):
                raise last_err

    raise last_err or RuntimeError("Groq API call failed")


async def generate_resume_with_groq(
    *,
    student: dict,
    user: dict,
    skills: List[dict],
    evidence: List[dict],
    draft_resume_text: Optional[str] = None,
    target_role: Optional[str] = None,
) -> dict:
    api_key = (get_secret("GROQ_RESUME_API_KEY") or "").strip()
    model = (os.getenv("GROQ_RESUME_MODEL") or "openai/gpt-oss-120b").strip()

    verified_skills = [s for s in skills if s.get("state") == "Verified"]
    evidence_linked_skills = [s for s in skills if s.get("state") == "Evidence-linked"]
    observed_skills = [s for s in skills if s.get("state") == "Observed"]
    claimed_skills = [s for s in skills if s.get("state") == "Claimed"]
    github_projects = [e for e in evidence if e.get("type") in ("github_repo", "private_project") and (e.get("title") or "").strip()]
    default_role = (safe_json_parse(student.get("target_roles_json"), ["Software Engineer"]) or ["Software Engineer"])[0]
    role = target_role or default_role

    def _project_badge(p: dict) -> str:
        st = (p.get("status") or "").strip()
        if st == "Verified":
            return "Verified"
        if st == "Rejected":
            return "Verification Failed"
        return "Pending Verification" if st else "Project Contribution"

    def _project_context(p: dict) -> dict:
        ga = safe_json_parse(p.get("github_analysis_json"), {}) or {}
        members = ga.get("totalMembers")
        share = ga.get("studentContributionPercent")
        return {
            "title": p.get("title"),
            "url": p.get("source_url"),
            "status": _project_badge(p),
            "skills": safe_json_parse(p.get("linked_skills_json"), []),
            "isGroupProject": bool(members and int(members) > 1),
            "contributionPercent": share,
        }

    if api_key:
        try:
            prompt = f"""You are an expert ATS Resume Architect for CampusProof IQ (an evidence-verified EdTech placement platform).
Create a crisp, high-impact, truthful, ATS-optimized structured JSON resume for this student.
STRICT ACCURACY RULES:
1. ONLY put skills from 'Officer-Verified Skills' into verifiedSkills. Put Evidence-linked, AI-Observed, and Self-Declared skills in additionalSkills with their label.
2. NEVER invent technologies, metrics, or responsibilities not present in the provided records or draft notes.
3. NEVER claim a student independently built a feature if isGroupProject is true unless contributionPercent >= 80; describe team projects as collaborative contributions.
4. NEVER output null, None, or [None] anywhere. Use plain ASCII hyphens (-).

Student Name: {user.get('name')}
Email: {user.get('email')}
Branch: {student.get('branch')}, Batch: {student.get('batch_year')}, CGPA: {student.get('cgpa')}, Backlogs: {student.get('backlogs')}
Target Role: {role}
GitHub: {student.get('github_username') or 'Not linked'} | LeetCode Solved: {student.get('leetcode_solved') or 0}
Officer-Verified Skills: {json.dumps([{'name': s['name'], 'source': s['source'], 'confidence': s['confidence']} for s in verified_skills])}
Other Skills (Not Yet Officer-Verified): {json.dumps([{'name': s['name'], 'state': s['state']} for s in (evidence_linked_skills + observed_skills + claimed_skills)])}
Projects & Evidence: {json.dumps([_project_context(p) for p in github_projects])}
Uploaded Resume Draft / Notes: {draft_resume_text or student.get('resume_text') or 'None provided'}

Return valid JSON with exact keys:
{{
  "headline": string,
  "summary": string,
  "verifiedSkills": string[],
  "additionalSkills": string[],
  "projects": [{{ "title": string, "techStack": string[], "highlights": string[], "verificationBadge": string }}],
  "education": {{ "degree": string, "institution": string, "cgpa": string, "batch": string }},
  "achievements": string[],
  "atsScore": number,
  "improvementTips": string[]
}}"""
            raw = await call_groq(api_key, model, [{"role": "user", "content": prompt}], 0.2, True)
            parsed = safe_json_parse(raw, None)
            if isinstance(parsed, dict) and parsed.get("summary"):
                # Post-process to guarantee zero [None] and strict verifiedSkills gating
                allowed_verified = {s["name"].lower() for s in verified_skills}
                cleaned_projects = []
                for idx, proj in enumerate(parsed.get("projects") or []):
                    if not isinstance(proj, dict) or not (proj.get("title") or "").strip() or str(proj.get("title")).strip() in ("None", "[None]"):
                        continue
                    badge = proj.get("verificationBadge")
                    if not badge or str(badge).strip() in ("None", "[None]", "null"):
                        badge = _project_badge(github_projects[idx]) if idx < len(github_projects) else "Project Contribution"
                    cleaned_projects.append({
                        "title": str(proj["title"]).strip(),
                        "techStack": [str(t) for t in (proj.get("techStack") or []) if t and str(t) not in ("None", "null")],
                        "highlights": [str(h) for h in (proj.get("highlights") or []) if h and str(h) not in ("None", "null")],
                        "verificationBadge": str(badge),
                    })
                parsed["projects"] = cleaned_projects
                if verified_skills:
                    parsed["verifiedSkills"] = [
                        v for v in (parsed.get("verifiedSkills") or [])
                        if any(vn in str(v).lower() for vn in allowed_verified)
                    ] or [f"{s['name']} (Verified)" for s in verified_skills]
                else:
                    parsed["verifiedSkills"] = []
                return {"provider": "groq-resume-api", "model": model, "resume": parsed}
        except Exception as err:
            print(f"[Groq Resume Fallback]: {err}")

    return {
        "provider": "fallback-after-error" if api_key else "built-in-evidence-builder (set GROQ_RESUME_API_KEY for live LLM)",
        "model": "deterministic-evidence-v1",
        "resume": {
            "headline": " | ".join(x for x in (role, student.get("branch"), f"Class of {student['batch_year']}" if student.get("batch_year") else None,
                                                f"{len(verified_skills)} verified skill(s)" if verified_skills else None) if x),
            "summary": (
                f"{student.get('branch') or 'Engineering'} undergraduate" + (f" (CGPA {student.get('cgpa')})" if student.get("cgpa") else "")
                + f" targeting {role} roles"
                + (f", with {len(verified_skills)} skill(s) verified by mentors or officers" if verified_skills else "")
                + (f" and {student.get('leetcode_solved')} DSA problems solved" if student.get("leetcode_solved") else "")
                + "."
            ),
            "verifiedSkills": [f"{s['name']} (Verified)" for s in verified_skills],
            "additionalSkills": [f"{s['name']} ({s['state']})" for s in skills if s.get("state") != "Verified"],
            "projects": [
                {
                    "title": p["title"],
                    "techStack": safe_json_parse(p.get("linked_skills_json"), []) or [],
                    "highlights": [
                        f"Status: {_project_badge(p)} ({p['type'].replace('_', ' ')})"
                        + (f" - Security scan: {p['security_scan_status']}" if p.get("security_scan_status") else ""),
                        *(
                            [f"Repository link: {p['source_url']}"]
                            if p.get("source_url")
                            else []
                        ),
                    ],
                    "verificationBadge": _project_badge(p),
                }
                for p in github_projects
            ],
            "education": {
                "degree": f"B.E. / B.Tech in {student['branch']}" if student.get("branch") else "B.E. / B.Tech",
                "institution": student.get("collegeName") or "",
                "cgpa": f"{student['cgpa']} / 10.0" if student.get("cgpa") else "",
                "batch": f"Class of {student['batch_year']}" if student.get("batch_year") else "",
            },
            "achievements": [
                *([f"Solved {student.get('leetcode_solved')} algorithmic problems on LeetCode"] if student.get("leetcode_solved") else []),
            ],
            "atsScore": min(96, 68 + len(verified_skills) * 4 + (8 if github_projects else 0)),
            "improvementTips": [
                "Verify 2 more core skills via GitHub repo or Mentor attestation to raise ATS score above 90."
                if len(verified_skills) < 4
                else "Keep skill proofs refreshed before the 12-month expiry window.",
                "Include quantitative latency, throughput, or accuracy metrics in project bullet points.",
            ],
        },
    }


async def generate_student_overview_with_groq(
    *,
    student: dict,
    user: dict,
    skills: List[dict],
    evidence: List[dict],
    mock_attempts: List[dict],
    drive_apps: List[dict],
) -> dict:
    api_key = (get_secret("GROQ_RESUME_API_KEY") or get_secret("GROQ_CHAT_API_KEY") or "").strip()
    model = (os.getenv("GROQ_RESUME_MODEL") or "openai/gpt-oss-120b").strip()

    # Single source of truth: percentages are the stored skill confidence, readiness is the stored readiness score and
    # mock results are the stored machine scores. The LLM only writes prose; it never supplies a number shown to users.
    skill_percentages = [
        {
            "skill": s["name"],
            "percentage": int(s.get("confidence") or 0),
            "state": s["state"],
            "verificationLevel": verification_level(s.get("state")),
            "source": s.get("source"),
            "taxonomyCode": s.get("taxonomy_code"),
        }
        for s in skills
    ]
    readiness = student.get("readiness_score")
    machine_scores = [
        {"role": m.get("target_role"), "aptitude": [m.get("aptitude_score"), m.get("aptitude_total")],
         "machine": [m.get("machine_score"), m.get("machine_total")], "interview": [m.get("interview_score"), m.get("interview_total")]}
        for m in mock_attempts
    ]
    officer_verified = sum(1 for s in skills if s.get("state") == "Verified")
    evidence_linked = sum(1 for s in skills if s.get("state") == "Evidence-linked")

    if api_key:
        try:
            mocks_summary = [
                {
                    "role": m.get("target_role"),
                    "apt": f"{m.get('aptitude_score')}/{m.get('aptitude_total')}",
                    "machine": f"{m.get('machine_score')}/{m.get('machine_total')}",
                    "interview": f"{m.get('interview_score')}/{m.get('interview_total')}",
                    "weak": safe_json_parse(m.get("weak_topics_json"), []),
                }
                for m in mock_attempts
            ]
            verified_ev = sum(1 for e in evidence if e.get("status") == "Verified")
            prompt = f"""Provide an executive, explainable T&P Admin Student Overview in JSON for:
Student: {user.get('name')} ({student.get('branch')}, CGPA: {student.get('cgpa')}, Backlogs: {student.get('backlogs')}, Placement: {student.get('placement_status')})
Recorded readiness score: {readiness if readiness is not None else 'not recorded'}%
Skills (percentage = recorded confidence; "Verified" = confirmed by an officer, "Evidence-linked" = evidence submitted but NOT officer-verified): {json.dumps(skill_percentages)}
Mock Attempts (exact recorded scores): {json.dumps(mocks_summary)}
Evidence Count: {len(evidence)}, Verified: {verified_ev}

Rules: quote only the numbers given above, exactly as given. Never estimate or invent a score. Never describe an
Evidence-linked skill as verified.

Return valid JSON:
{{
  "executiveSummary": string,
  "strengths": string[],
  "riskFactors": string[],
  "recommendedIntervention": string,
  "skillRationales": [{{ "skill": string, "rationale": string }}]
}}"""
            raw = await call_groq(api_key, model, [{"role": "user", "content": prompt}], 0.3, True)
            parsed = safe_json_parse(raw, None)
            if isinstance(parsed, dict) and parsed.get("executiveSummary"):
                rationales = {str(r.get("skill", "")).lower(): r.get("rationale") for r in (parsed.get("skillRationales") or [])
                              if isinstance(r, dict)}
                return {
                    "provider": "groq-api",
                    "executiveSummary": parsed.get("executiveSummary"),
                    "strengths": parsed.get("strengths") or [],
                    "riskFactors": parsed.get("riskFactors") or [],
                    "recommendedIntervention": parsed.get("recommendedIntervention") or "",
                    **_recorded_values(readiness, skill_percentages, machine_scores, officer_verified, evidence_linked, rationales),
                }
        except Exception as err:
            print(f"[Groq Student Overview Fallback]: {err}")

    verified_count = sum(1 for s in skills if s.get("state") == "Verified")
    expired_count = sum(1 for s in skills if s.get("state") == "Expired")
    latest_mock = mock_attempts[0] if mock_attempts else None

    mock_line = (
        f"Latest mock drive ({latest_mock.get('target_role')}): Aptitude {latest_mock.get('aptitude_score')}/{latest_mock.get('aptitude_total')}, "
        f"Machine {latest_mock.get('machine_score')}/{latest_mock.get('machine_total')}, Interview {latest_mock.get('interview_score')}/{latest_mock.get('interview_total')}."
        if latest_mock
        else "No mock drive completed yet."
    )

    risks = []
    if expired_count > 0:
        risks.append(f"{expired_count} skill proof(s) expired — requires re-verification")
    if (student.get("backlogs") or 0) > 0:
        risks.append(f"{student.get('backlogs')} active backlog(s) may trigger eligibility block")
    if latest_mock:
        for t in safe_json_parse(latest_mock.get("weak_topics_json"), []):
            risks.append(f"Mock weak topic: {t}")

    return {
        "provider": "fallback-after-error" if api_key else "explainable-analytics-engine",
        "executiveSummary": f"{user.get('name')} ({student.get('branch')}, CGPA {student.get('cgpa')}) holds {verified_count} officer-verified and {evidence_linked} evidence-linked (not yet verified) skills out of {len(skills)}, across {len(evidence)} submitted evidence artifacts. {mock_line} Current status: {str(student.get('placement_status') or 'unplaced').upper()}.",
        **_recorded_values(readiness, skill_percentages, machine_scores, officer_verified, evidence_linked, {}),
        "strengths": [f"{s['name']} (officer-verified via {s.get('source')})" for s in skills if s.get("state") == "Verified"][:4],
        "riskFactors": risks,
        "recommendedIntervention": (
            "Assign mentor walkthrough to refresh expired skill proofs before next Tier-1 drive."
            if expired_count > 0
            else "Ready for targeted technical shortlisting; encourage 1 additional role-aligned mini-project."
        ),
    }


def verification_level(state: Optional[str]) -> str:
    return {"Verified": "officer-verified", "Evidence-linked": "evidence-linked (not officer-verified)",
            "Expired": "expired", "Observed": "observed"}.get(state or "", "self-claimed")


def _recorded_values(readiness, skill_percentages, machine_scores, officer_verified, evidence_linked, rationales) -> dict:
    return {
        "overallReadinessPct": readiness,                   # None when no readiness score is recorded (UI shows "—")
        "readinessSource": "student_profiles.readiness_score",
        "officerVerifiedSkills": officer_verified,
        "evidenceLinkedSkills": evidence_linked,
        "mockScores": machine_scores,
        "skillBreakdown": [
            {**{k: sp[k] for k in ("skill", "percentage", "state", "verificationLevel")},
             "rationale": rationales.get(sp["skill"].lower()) or f"{sp['verificationLevel']} via {sp['source']} ({sp['taxonomyCode']})"}
            for sp in skill_percentages
        ],
    }


def _clean_human_paragraphs(text: str) -> str:
    if not text:
        return ""
    cleaned = re.sub(r"<br\s*/?>", "\n", text, flags=re.I)
    # Remove markdown separator rows like |---|---|
    cleaned = re.sub(r"^\s*\|[\s\-:|]+\|\s*$", "", cleaned, flags=re.M)
    # Convert markdown table pipes into readable punctuation
    cleaned = re.sub(r"^\s*\|", "", cleaned, flags=re.M)
    cleaned = re.sub(r"\|\s*$", "", cleaned, flags=re.M)
    cleaned = cleaned.replace(" | ", " — ").replace("|", ", ")
    # Strip markdown headings, bold/italic markers, code backticks, bullet markers
    cleaned = re.sub(r"^#{1,6}\s*", "", cleaned, flags=re.M)
    cleaned = cleaned.replace("**", "").replace("__", "").replace("`", "")
    cleaned = re.sub(r"^\s*[-*•]\s+", "", cleaned, flags=re.M)
    cleaned = re.sub(r"\*([^*\n]+)\*", r"\1", cleaned)
    cleaned = re.sub(r"^\s*\d+\.\s+", "", cleaned, flags=re.M)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


async def chat_with_groq_consultant(
    *,
    user: dict,
    student: Optional[dict],
    skills: List[dict],
    mock_attempts: List[dict],
    message: str,
    history: Optional[List[dict]] = None,
    mode: str = "chatbot",
) -> dict:
    api_key = (get_secret("GROQ_CHAT_API_KEY") or "").strip()
    model = (os.getenv("GROQ_CHAT_MODEL") or "openai/gpt-oss-20b").strip()

    weak_topics: List[str] = []
    for m in mock_attempts:
        weak_topics.extend(safe_json_parse(m.get("weak_topics_json"), []) or [])
    expired_skills = [s["name"] for s in skills if s.get("state") in ("Expired", "Claimed")]
    verified_skills = [s["name"] for s in skills if s.get("state") == "Verified"]

    mode_desc = (
        "You are Ed, CampusProof IQ's friendly, sharp AI Study & Placement Mentor on a LIVE PHONE CALL with the student. "
        "Speak naturally like a real mentor on a call in 2-4 crisp, encouraging sentences. NEVER use markdown, bullet points, asterisks, emojis, or code blocks because your response is spoken aloud via voice synthesis."
        if mode == "consultant"
        else "You are Ed, CampusProof IQ's friendly Study & Placement Mentor in Ed Chat. Write strictly in warm, natural human paragraphs like a real person messaging a student. NEVER use markdown tables, pipe characters, bullet points, numbered lists, bold asterisks (**), HTML tags like <br>, or headings. Reply in 2 to 3 clean, readable paragraphs separated by a blank line."
    )

    system_prompt = f"""You are Ed, CampusProof IQ's friendly human-like Study & Placement Mentor.
Student Context:
- Name: {user.get('name')}, Branch: {(student or {}).get('branch', 'CSE')}, CGPA: {(student or {}).get('cgpa', 'N/A')}
- Target Roles: {(student or {}).get('target_roles_json', '["Backend Developer"]')}
- Verified Skills: {', '.join(verified_skills) or 'None yet'}
- Unverified / Expired Skills needing proof: {', '.join(expired_skills) or 'None'}
- Recent Mock Drive Weak Topics: {', '.join(weak_topics) or 'None recorded'}

Style & Rules: {mode_desc}
Never mention underlying AI APIs, vendors, or model names. Always ground advice in their verified evidence and weak topics without fabricating skill scores."""

    if api_key:
        try:
            msgs = [{"role": "system", "content": system_prompt}]
            for h in (history or [])[-8:]:
                msgs.append({"role": h["role"], "content": h["content"]})
            msgs.append({"role": "user", "content": message})
            reply = await call_groq(api_key, model, msgs, 0.5, False)
            return {"provider": "ed-mentor", "model": model, "reply": _clean_human_paragraphs(reply)}
        except Exception as err:
            print(f"[Groq Chat Fallback]: {err}")

    first_name = (user.get("name") or "Student").split(" ")[0]
    lower = message.lower()
    if "sql" in lower or "database" in lower or any("sql" in w.lower() for w in weak_topics):
        reply = (
            f"Based on your CampusProof IQ profile, your verified skills are [{', '.join(verified_skills) or 'in progress'}], "
            f"while [{', '.join(weak_topics) or 'SQL Joins & Indexing'}] showed up as a growth area. "
            "Focus on 3 steps this week: (1) Practice 15 window-function & composite-index SQL queries, "
            "(2) Build a mini normalized schema project and push it to GitHub for verification, and "
            "(3) Retake the Backend Mock Drive to convert those marks into verified evidence."
        )
    elif "resume" in lower or "project" in lower:
        reply = (
            f"To make your resume stand out to recruiters on CampusProof IQ, convert your [{', '.join(expired_skills) or 'claimed'}] "
            "skills into Verified Evidence by linking a GitHub repository with clear commit history or requesting a Mentor Attestation. "
            'Use the "Generate Resume with Groq" button in My Profile & Resume once your latest project is scanned.'
        )
    elif "interview" in lower or "improve" in lower or "study" in lower:
        gap_focus = (weak_topics[0] if weak_topics else None) or (expired_skills[0] if expired_skills else None) or "System Design & Problem Solving"
        reply = (
            f"Here is your personalized study roadmap, {first_name}: Keep leveraging your verified strengths "
            f"({', '.join(verified_skills[:3]) or 'core fundamentals'}). Prioritize closing gaps in {gap_focus} "
            "using 45-minute daily timed drills, then complete your Learning Path mini-project so T&P can verify the new proof before the next drive."
        )
    else:
        next_step = (weak_topics[0] if weak_topics else None) or (expired_skills[0] if expired_skills else None) or "Mock Drive practice and GitHub evidence refresh"
        reply = (
            f"Hey {first_name}, this is Ed! Looking at your readiness profile, you have {len(verified_skills)} verified skills and a CGPA of {(student or {}).get('cgpa', 'N/A')}. "
            f"Your best next move right now is focusing on {next_step}. "
            "What would you like to work on together on this call?"
        )

    return {
        "provider": "fallback-after-error" if api_key else "built-in-consultant (set GROQ_CHAT_API_KEY for live LLM)",
        "model": "campusproof-advisor-v1",
        "reply": reply,
    }


async def transcribe_with_deepgram(audio_bytes: bytes, mime_type: str = "audio/webm") -> dict:
    api_key = (get_secret("DEEPGRAM_API_KEY") or "").strip()
    if not api_key:
        return {
            "provider": "no-key",
            "transcript": None,
            "message": "DEEPGRAM_API_KEY not configured in .env; use browser speech or typed transcript.",
        }

    timer = Timer()
    async with httpx.AsyncClient(timeout=25.0) as client:
        try:
            resp = await client.post(
                "https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true",
                headers={"Authorization": f"Token {api_key}", "Content-Type": mime_type or "audio/webm"},
                content=audio_bytes,
            )
        except Exception as err:
            record_event("deepgram", "live", False, timer.ms, None, f"{type(err).__name__}: {err}", {"operation": "transcribe"})
            raise
        if not resp.is_success:
            record_event("deepgram", "live", False, timer.ms, resp.status_code, f"HTTP {resp.status_code}: {resp.text[:150]}", {"operation": "transcribe"})
            raise RuntimeError(f"Deepgram STT error {resp.status_code}: {resp.text[:150]}")
        record_event("deepgram", "live", True, timer.ms, resp.status_code, None, {"operation": "transcribe"})
        data = resp.json()
        transcript = (((data.get("results") or {}).get("channels") or [{}])[0].get("alternatives") or [{}])[0].get("transcript") or ""
        return {"provider": "deepgram-nova-2", "transcript": transcript}


async def synthesize_with_deepgram(text: str) -> Optional[str]:
    api_key = (get_secret("DEEPGRAM_API_KEY") or "").strip()
    if not api_key or not text:
        return None
    timer = Timer()
    try:
        async with httpx.AsyncClient(timeout=25.0) as client:
            resp = await client.post(
                "https://api.deepgram.com/v1/speak?model=aura-asteria-en",
                headers={"Authorization": f"Token {api_key}", "Content-Type": "application/json"},
                json={"text": text[:1800]},
            )
            if not resp.is_success:
                record_event("deepgram", "live", False, timer.ms, resp.status_code, f"HTTP {resp.status_code}: {resp.text[:150]}", {"operation": "speak"})
                return None
            record_event("deepgram", "live", True, timer.ms, resp.status_code, None, {"operation": "speak"})
            b64 = base64.b64encode(resp.content).decode("ascii")
            return f"data:audio/mp3;base64,{b64}"
    except Exception as err:
        record_event("deepgram", "live", False, timer.ms, None, f"{type(err).__name__}: {err}", {"operation": "speak"})
        return None


async def generate_mock_interview_from_resume(
    *,
    student: dict,
    user: dict,
    skills: List[dict],
    resume_text: str,
    target_role: str = "Software Engineer",
    question_count: int = 5,
) -> dict:
    interview_key = (get_secret("GROQ_INTERVIEW_API_KEY") or "").strip()
    api_key = interview_key or (get_secret("GROQ_RESUME_API_KEY") or get_secret("GROQ_CHAT_API_KEY") or "").strip()
    model = (os.getenv("GROQ_INTERVIEW_MODEL") or os.getenv("GROQ_RESUME_MODEL") or "openai/gpt-oss-120b").strip()
    q_cnt = max(3, min(8, int(question_count or 5)))
    per_mark = round(100 / q_cnt)

    if api_key:
        try:
            prompt = f"""You are a Senior Technical Interviewer conducting a resume-based Mock Interview for {target_role}.
Generate {q_cnt} personalized, high-signal interview questions directly tailored to the student's uploaded resume, projects, and skills.
Include a mix of Technical, Project Deep-Dive, System Design/Problem-Solving, and Behavioral questions.

Student: {user.get('name')} ({student.get('branch')}, CGPA: {student.get('cgpa')})
Target Role: {target_role}
Skills on Profile: {', '.join(s['name'] for s in skills) or 'General CS'}
Student Uploaded Resume Content:
{(resume_text or '')[:6000]}

Return valid JSON with exact keys:
{{
  "questions": [
    {{
      "id": 1,
      "category": "Project Deep-Dive" | "Technical" | "System Design" | "Behavioral",
      "question": string,
      "expectedFocus": string,
      "maxMarks": {per_mark}
    }}
  ]
}}"""
            raw = await call_groq(api_key, model, [{"role": "user", "content": prompt}], 0.35, True)
            parsed = safe_json_parse(raw, None)
            qs = (parsed or {}).get("questions") if isinstance(parsed, dict) else None
            if isinstance(qs, list) and len(qs) >= 1:
                cleaned_qs = []
                for idx, q in enumerate(qs[:q_cnt], start=1):
                    cleaned_qs.append({
                        "id": idx,
                        "category": q.get("category") or "Technical",
                        "question": q.get("question") or f"Walk through your core {target_role} project from your resume.",
                        "expectedFocus": q.get("expectedFocus") or "Clarity, architecture, trade-offs, and metrics.",
                        "maxMarks": per_mark,
                    })
                # Adjust last question maxMarks so sum is exactly 100
                if cleaned_qs:
                    diff = 100 - sum(x["maxMarks"] for x in cleaned_qs)
                    cleaned_qs[-1]["maxMarks"] += diff
                provider_tag = "groq-interview-api" if interview_key else "groq-fallback-key"
                return {"provider": provider_tag, "model": model, "questions": cleaned_qs}
        except Exception as err:
            print(f"[Groq Mock Interview Gen Fallback]: {err}")

    top_skills = [s["name"] for s in skills[:3]] or ["Python", "SQL", "System Design"]
    fallback_qs = [
        {"id": 1, "category": "Project Deep-Dive", "question": f"Walk me through the most challenging project on your resume and explain how you applied {top_skills[0]} to solve a bottleneck.", "expectedFocus": "Architecture, ownership, and measurable impact.", "maxMarks": per_mark},
        {"id": 2, "category": "Technical", "question": f"For a {target_role} role, how would you optimize performance and reliability when working with {top_skills[1] if len(top_skills) > 1 else 'databases'}?", "expectedFocus": "Indexing, caching, or complexity trade-offs.", "maxMarks": per_mark},
        {"id": 3, "category": "System Design", "question": f"Design a scalable backend workflow relevant to your resume projects that handles 10x traffic spikes cleanly.", "expectedFocus": "API boundaries, database scaling, and failure handling.", "maxMarks": per_mark},
        {"id": 4, "category": "Technical", "question": "Describe a tricky bug you encountered while building one of the projects in your resume and how you verified the fix.", "expectedFocus": "Root cause analysis, debugging, and testing.", "maxMarks": per_mark},
        {"id": 5, "category": "Behavioral", "question": "Tell me about a time you had to learn a new technology quickly under a tight deadline. What was the outcome?", "expectedFocus": "STAR format, adaptability, and results.", "maxMarks": per_mark},
    ][:q_cnt]
    diff = 100 - sum(x["maxMarks"] for x in fallback_qs)
    fallback_qs[-1]["maxMarks"] += diff
    return {"provider": "deterministic-interview-builder", "model": "v1", "questions": fallback_qs}


async def evaluate_mock_interview_answers(
    *,
    student: dict,
    user: dict,
    target_role: str,
    resume_text: str,
    questions: List[dict],
    answers: List[str],
) -> dict:
    interview_key = (get_secret("GROQ_INTERVIEW_API_KEY") or "").strip()
    api_key = interview_key or (get_secret("GROQ_RESUME_API_KEY") or get_secret("GROQ_CHAT_API_KEY") or "").strip()
    model = (os.getenv("GROQ_INTERVIEW_MODEL") or os.getenv("GROQ_RESUME_MODEL") or "openai/gpt-oss-120b").strip()

    qa_pairs = []
    for i, q in enumerate(questions):
        ans_txt = answers[i] if i < len(answers) else ""
        qa_pairs.append({
            "id": q.get("id", i + 1),
            "category": q.get("category", "Technical"),
            "question": q.get("question", ""),
            "expectedFocus": q.get("expectedFocus", ""),
            "maxMarks": q.get("maxMarks", 20),
            "studentAnswer": ans_txt,
        })

    if api_key:
        try:
            prompt = f"""You are a Senior Technical Interviewer grading a student's Mock Interview answers against their resume and {target_role} expectations.
Grade fairly and constructively. Empty or 1-word answers must receive very low marks (0-3). Detailed, accurate answers with concrete examples/metrics receive high marks.

Student: {user.get('name')} ({student.get('branch')}, CGPA: {student.get('cgpa')})
Target Role: {target_role}
Resume Excerpt: {(resume_text or '')[:2500]}

Questions & Student Answers:
{json.dumps(qa_pairs)}

Return valid JSON with exact keys:
{{
  "overallScore": number,
  "readinessVerdict": "Strong Hire" | "Interview Ready" | "Needs Practice",
  "overallFeedback": string,
  "strengths": string[],
  "improvements": string[],
  "questionEvaluations": [
    {{ "id": number, "score": number, "maxMarks": number, "feedback": string }}
  ]
}}"""
            raw = await call_groq(api_key, model, [{"role": "user", "content": prompt}], 0.25, True)
            parsed = safe_json_parse(raw, None)
            if isinstance(parsed, dict) and isinstance(parsed.get("questionEvaluations"), list):
                q_evals = parsed["questionEvaluations"]
                normalized_evals = []
                for idx, e in enumerate(q_evals):
                    mx = int(qa_pairs[idx]["maxMarks"]) if idx < len(qa_pairs) else int(e.get("maxMarks") or 20)
                    raw_sc = int(round(float(e.get("score") or 0)))
                    sc = max(0, min(mx, raw_sc))
                    normalized_evals.append({
                        "id": int(e.get("id") or (idx + 1)),
                        "score": sc,
                        "maxMarks": mx,
                        "feedback": e.get("feedback") or "",
                    })
                raw_sum = sum(item["score"] for item in normalized_evals)
                total_max = sum(item["maxMarks"] for item in normalized_evals) or 100
                total = max(0, min(100, round((raw_sum / total_max) * 100)))
                provider_tag = "groq-interview-api" if interview_key else "groq-fallback-key"
                return {
                    "provider": provider_tag,
                    "model": model,
                    "overallScore": total,
                    "maxScore": 100,
                    "readinessVerdict": "Strong Hire" if total >= 80 else "Interview Ready" if total >= 60 else "Needs Practice",
                    "overallFeedback": _clean_human_paragraphs(parsed.get("overallFeedback") or ""),
                    "strengths": parsed.get("strengths") or [],
                    "improvements": parsed.get("improvements") or [],
                    "questionEvaluations": normalized_evals,
                }
        except Exception as err:
            print(f"[Groq Mock Interview Eval Fallback]: {err}")

    q_evals = []
    total = 0
    for item in qa_pairs:
        words = len((item["studentAnswer"] or "").split())
        mx = int(item["maxMarks"] or 20)
        sc = round(mx * 0.85) if words >= 35 else round(mx * 0.6) if words >= 15 else round(mx * 0.25) if words >= 4 else 0
        total += sc
        q_evals.append({
            "id": item["id"],
            "score": sc,
            "maxMarks": mx,
            "feedback": "Strong structured answer." if words >= 35 else "Good start; add concrete architecture or performance metrics." if words >= 15 else "Too brief — elaborate with specific project examples.",
        })
    total_max = sum(int(item["maxMarks"] or 20) for item in qa_pairs) or 100
    scaled_total = max(0, min(100, round((total / total_max) * 100)))
    return {
        "provider": "deterministic-evaluator",
        "model": "v1",
        "overallScore": scaled_total,
        "maxScore": 100,
        "readinessVerdict": "Strong Hire" if scaled_total >= 80 else "Interview Ready" if scaled_total >= 60 else "Needs Practice",
        "overallFeedback": f"Scored {scaled_total}/100 across {len(qa_pairs)} resume-based questions.",
        "strengths": ["Attempted resume-aligned technical & behavioral prompts"],
        "improvements": ["Add measurable latency, scale, or complexity numbers when defending project decisions."],
        "questionEvaluations": q_evals,
    }


async def generate_mock_drive_questions_from_pdf(
    *,
    company_name: str,
    target_role: str,
    pdf_text: str,
    aptitude_count: int = 5,
    machine_count: int = 1,
    coding_count: int = 2,
    interview_count: int = 3,
) -> dict:
    """Generate Aptitude, Machine, Coding, and Interview questions tailored to a Company Requirement PDF or manual role/topics via Groq."""
    apt_n = max(1, min(30, int(aptitude_count or 5)))
    mac_n = max(0, min(5, int(machine_count if machine_count is not None else 1)))
    cod_n = max(0, min(10, int(coding_count if coding_count is not None else 2)))
    itv_n = max(1, min(10, int(interview_count or 3)))

    api_key = (
        get_secret("GROQ_INTERVIEW_API_KEY")
        or get_secret("GROQ_RESUME_API_KEY")
        or get_secret("GROQ_API_KEY")
        or ""
    ).strip()
    model = (os.getenv("GROQ_INTERVIEW_MODEL") or "openai/gpt-oss-120b").strip()
    excerpt = (pdf_text or "").strip()[:4500] or f"Company: {company_name}, Role: {target_role}"

    if api_key:
        prompt = f"""You are an expert technical recruiter for {company_name or 'a hiring company'} hiring for the role "{target_role}".
Analyze the following Company Requirement / Role Specification and generate a complete, realistic mock assessment in strict JSON format:
{{
  "aptitudeQuestions": [
    {{"q": "Question text", "options": ["A", "B", "C", "D"], "ans": 0, "topic": "Topic"}}
  ],
  "machineQuestions": [
    {{"id": 1, "title": "Title", "marks": 20, "prompt": "Practical SQL/System task based on JD"}}
  ],
  "codingQuestions": [
    {{"id": 1, "title": "Coding problem title", "difficulty": "Medium", "prompt": "Problem statement", "starterCode": "def solve():\\n    pass\\n", "expectedKeywords": ["for", "if", "return"], "sampleInput": "...", "sampleOutput": "..."}}
  ],
  "interviewQuestions": [
    "Role-specific interview question"
  ]
}}
Generate EXACTLY {apt_n} aptitudeQuestions, {mac_n} machineQuestions, {cod_n} codingQuestions, and {itv_n} interviewQuestions tailored to the role/requirements.

Requirement Specification:
{excerpt}"""
        try:
            raw = await call_groq(
                api_key,
                model,
                [
                    {"role": "system", "content": "Return valid JSON only matching the requested schema."},
                    {"role": "user", "content": prompt},
                ],
                temperature=0.35,
                json_mode=True,
            )
            parsed = safe_json_parse(raw, None)
            if isinstance(parsed, dict) and parsed.get("aptitudeQuestions"):
                return {
                    "aptitudeQuestions": (parsed.get("aptitudeQuestions") or [])[:apt_n],
                    "machineQuestions": (parsed.get("machineQuestions") or [])[:mac_n],
                    "codingQuestions": (parsed.get("codingQuestions") or [])[:cod_n],
                    "interviewQuestions": (parsed.get("interviewQuestions") or [])[:itv_n],
                    "provider": "groq",
                    "model": model,
                }
        except Exception as err:
            print(f"[Groq PDF Question Gen Fallback]: {err}")

    role_label = target_role or "Software Engineer"
    comp_label = company_name or "Company"
    base_apt = [
        {"q": f"[{comp_label} - {role_label}] Which HTTP status code indicates a resource was successfully created?", "options": ["200", "201", "204", "400"], "ans": 1, "topic": "Web & APIs"},
        {"q": "What is the average time complexity of looking up a key in a hash map?", "options": ["O(1)", "O(log n)", "O(n)", "O(n log n)"], "ans": 0, "topic": "Data Structures"},
        {"q": "Which SQL clause filters aggregated groups after GROUP BY?", "options": ["WHERE", "HAVING", "ORDER BY", "DISTINCT"], "ans": 1, "topic": "Databases"},
        {"q": "In RESTful architecture, which method is idempotent and replaces an entire resource?", "options": ["POST", "PUT", "PATCH", "CONNECT"], "ans": 1, "topic": "System Design"},
        {"q": "Which index structure is most commonly used by relational databases for range queries?", "options": ["B+ Tree", "Trie", "Bloom Filter", "Min-Heap"], "ans": 0, "topic": "Databases"},
        {"q": "Which data structure uses LIFO (Last-In, First-Out) ordering?", "options": ["Queue", "Stack", "Heap", "Graph"], "ans": 1, "topic": "Data Structures"},
    ]
    apt_list = [
        {**base_apt[i % len(base_apt)], "q": f"Q{i+1}. {base_apt[i % len(base_apt)]['q']}"}
        for i in range(apt_n)
    ]
    mac_list = [
        {
            "id": i + 1,
            "title": f"{comp_label} {role_label}: Practical Task #{i + 1}",
            "marks": 20,
            "prompt": f"Write a SQL query or backend function aligned with {comp_label}'s {role_label} requirements (Task #{i + 1}).",
        }
        for i in range(mac_n)
    ]
    cod_list = [
        {
            "id": i + 1,
            "title": f"{comp_label}: Algorithmic Problem #{i + 1} ({role_label})",
            "difficulty": "Medium",
            "prompt": f"Solve a {role_label} coding problem #{i + 1}: process the input array/logs efficiently in O(n) or O(n log n) time.",
            "starterCode": f"def solve_problem_{i + 1}(data):\n    # Implement your solution\n    return []\n",
            "expectedKeywords": ["for", "if", "return"],
            "sampleInput": "data = [2, 7, 11, 15]",
            "sampleOutput": "[0, 1]",
        }
        for i in range(cod_n)
    ]
    itv_list = [
        f"({i + 1}) Walk through how your experience aligns with {comp_label}'s {role_label} requirements and key technical trade-offs."
        for i in range(itv_n)
    ]
    return {
        "provider": "deterministic-jd-parser",
        "model": "v1",
        "aptitudeQuestions": apt_list,
        "machineQuestions": mac_list,
        "codingQuestions": cod_list,
        "interviewQuestions": itv_list,
    }


def extract_text_from_resume_bytes(raw_bytes: bytes, filename: str = "", content_type: str = "") -> str:
    """Extract plain text from an uploaded PDF, TXT, or MD resume."""
    import io
    from pypdf import PdfReader

    try:
        if "pdf" in content_type.lower() or filename.lower().endswith(".pdf"):
            reader = PdfReader(io.BytesIO(raw_bytes))
            return "\n".join((p.extract_text() or "") for p in reader.pages)[:15000]
        if content_type.startswith("text/") or filename.lower().endswith((".txt", ".md")):
            return raw_bytes.decode("utf-8", errors="ignore")[:15000]
    except Exception:
        pass
    return ""


def _heuristic_ats_score(resume_text: str, target_role: Optional[str] = None) -> dict:
    """Deterministic ATS scorer used when no Groq API key is configured or as fallback."""
    text = (resume_text or "").strip()
    lower = text.lower()
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]

    # Detect candidate name from first clean line
    candidate_name = "Candidate"
    for ln in lines[:4]:
        if "@" in ln or "http" in ln or re.search(r"\d{5,}", ln):
            continue
        words = [w for w in re.split(r"\s+", ln) if w]
        if 1 <= len(words) <= 4 and all(re.match(r"^[A-Za-z.\-']+$", w) for w in words):
            candidate_name = ln.title() if ln.isupper() else ln
            break

    common_skills = [
        "python", "javascript", "typescript", "react", "next.js", "node.js", "express",
        "fastapi", "django", "flask", "java", "spring", "c++", "sql", "postgresql",
        "mysql", "mongodb", "redis", "docker", "kubernetes", "aws", "gcp", "azure",
        "git", "github", "rest", "graphql", "tailwind", "html", "css", "linux",
        "ci/cd", "machine learning", "pandas", "numpy", "pytorch", "tensorflow",
    ]
    matched_skills = [s.title() if len(s) > 3 else s.upper() for s in common_skills if re.search(rf"\b{re.escape(s)}\b", lower)]

    role_keywords_map = {
        "backend": ["python", "node.js", "sql", "postgresql", "docker", "redis", "rest", "aws"],
        "frontend": ["react", "typescript", "javascript", "next.js", "css", "tailwind", "html", "git"],
        "full": ["react", "node.js", "typescript", "python", "sql", "docker", "git", "rest"],
        "data": ["python", "sql", "pandas", "numpy", "machine learning", "pytorch", "aws", "git"],
    }
    role_lower = (target_role or "Software Engineer").lower()
    expected = ["python", "javascript", "typescript", "sql", "git", "react", "node.js", "docker", "aws", "rest"]
    for key, kws in role_keywords_map.items():
        if key in role_lower:
            expected = kws
            break
    missing_keywords = [k.title() if len(k) > 3 else k.upper() for k in expected if not re.search(rf"\b{re.escape(k)}\b", lower)]

    has_email = bool(re.search(r"[\w.+-]+@[\w-]+\.[\w.-]+", text))
    has_phone = bool(re.search(r"\+?\d[\d\s\-()]{7,}", text))
    has_links = bool(re.search(r"(github\.com|linkedin\.com|portfolio|\.dev)", lower))
    section_hits = sum(1 for sec in ("summary", "experience", "internship", "project", "skill", "education") if sec in lower)
    metrics_hits = len(re.findall(r"\b\d+(?:\.\d+)?%|\b\d+\+|\b\d+\s*(?:ms|s|x|users|requests|projects|clients)\b", lower))
    action_verbs = sum(
        1 for v in ("built", "designed", "developed", "implemented", "optimized", "deployed", "led", "engineered", "reduced", "improved", "architected")
        if re.search(rf"\b{v}\b", lower)
    )

    formatting_score = min(100, 35 + (15 if has_email else 0) + (10 if has_phone else 0) + (15 if has_links else 0) + min(25, section_hits * 5))
    skills_score = min(100, 30 + min(70, len(matched_skills) * 7))
    impact_score = min(100, 25 + min(45, metrics_hits * 15) + min(30, action_verbs * 6))
    exp_score = min(100, 30 + (20 if ("experience" in lower or "internship" in lower) else 0) + (25 if "project" in lower else 0) + (15 if "education" in lower else 0) + (10 if len(text) > 800 else 0))

    overall = round(formatting_score * 0.25 + skills_score * 0.30 + impact_score * 0.20 + exp_score * 0.25)
    overall = max(15, min(98, overall))

    verdict = "Strong ATS Match" if overall >= 80 else "Good ATS Match" if overall >= 65 else "Needs Optimization"

    strengths = []
    if has_email and has_links:
        strengths.append("Complete contact & portfolio/GitHub links detected.")
    if len(matched_skills) >= 5:
        strengths.append(f"Strong technical keyword density ({len(matched_skills)} core skills detected).")
    if metrics_hits >= 2:
        strengths.append("Includes quantified impact metrics and measurable outcomes.")
    if not strengths:
        strengths.append("Readable plain-text structure suitable for ATS parsing.")

    tips = []
    if metrics_hits < 2:
        tips.append("Add measurable impact metrics (e.g., 'reduced API latency by 35%', 'served 1,200+ users').")
    if missing_keywords:
        tips.append(f"Consider adding relevant keywords for {target_role or 'the target role'}: {', '.join(missing_keywords[:5])}.")
    if not has_links:
        tips.append("Include clickable GitHub and LinkedIn profile URLs in the header.")
    if len(text) < 500:
        tips.append("Expand project and experience bullet points with technical stack and outcomes.")

    return {
        "provider": "deterministic-ats-scorer",
        "model": "ats-heuristic-v1",
        "candidateName": candidate_name,
        "targetRole": target_role or "General Software / Campus Placement",
        "atsScore": overall,
        "verdict": verdict,
        "breakdown": {
            "formatting": formatting_score,
            "skillsMatch": skills_score,
            "impactMetrics": impact_score,
            "experienceProjects": exp_score,
        },
        "matchedSkills": matched_skills[:16],
        "missingKeywords": missing_keywords[:8],
        "strengths": strengths,
        "improvementTips": tips,
        "summary": f"ATS scored {candidate_name}'s resume at {overall}/100 ({verdict}) with {len(matched_skills)} recognized technical skills.",
    }


async def score_resume_with_ats(
    *,
    resume_text: str,
    target_role: Optional[str] = None,
) -> dict:
    """Score any uploaded or pasted resume text for ATS compatibility."""
    cleaned = (resume_text or "").strip()
    if len(cleaned) < 30:
        raise ValueError("Resume text is too short to score. Please upload a readable PDF/TXT or paste resume content.")

    api_key = (get_secret("GROQ_RESUME_API_KEY") or get_secret("GROQ_CHAT_API_KEY") or "").strip()
    model = (os.getenv("GROQ_RESUME_MODEL") or "openai/gpt-oss-120b").strip()
    role_label = (target_role or "Software Engineer / Campus Placement").strip()

    if api_key:
        try:
            prompt = f"""You are an expert ATS (Applicant Tracking System) Resume Evaluator.
Analyze ONLY the resume text provided below (do NOT invent or substitute any other person's details).
Target Role: {role_label}

Resume Text:
\"\"\"
{cleaned[:9000]}
\"\"\"

Return valid JSON with these exact keys:
{{
  "candidateName": string,
  "atsScore": number (0-100 integer),
  "verdict": string ("Strong ATS Match" | "Good ATS Match" | "Needs Optimization"),
  "breakdown": {{
    "formatting": number (0-100),
    "skillsMatch": number (0-100),
    "impactMetrics": number (0-100),
    "experienceProjects": number (0-100)
  }},
  "matchedSkills": string[],
  "missingKeywords": string[],
  "strengths": string[],
  "improvementTips": string[],
  "summary": string
}}"""
            raw = await call_groq(api_key, model, [{"role": "user", "content": prompt}], 0.2, True)
            parsed = safe_json_parse(raw, None)
            if isinstance(parsed, dict) and isinstance(parsed.get("atsScore"), (int, float)):
                score = max(0, min(100, int(round(parsed["atsScore"]))))
                bd = parsed.get("breakdown") or {}
                return {
                    "provider": "groq-ats-evaluator",
                    "model": model,
                    "candidateName": str(parsed.get("candidateName") or "Candidate"),
                    "targetRole": role_label,
                    "atsScore": score,
                    "verdict": str(parsed.get("verdict") or ("Strong ATS Match" if score >= 80 else "Good ATS Match" if score >= 65 else "Needs Optimization")),
                    "breakdown": {
                        "formatting": max(0, min(100, int(round(bd.get("formatting", score))))),
                        "skillsMatch": max(0, min(100, int(round(bd.get("skillsMatch", score))))),
                        "impactMetrics": max(0, min(100, int(round(bd.get("impactMetrics", score))))),
                        "experienceProjects": max(0, min(100, int(round(bd.get("experienceProjects", score))))),
                    },
                    "matchedSkills": list(parsed.get("matchedSkills") or [])[:18],
                    "missingKeywords": list(parsed.get("missingKeywords") or [])[:10],
                    "strengths": list(parsed.get("strengths") or [])[:5],
                    "improvementTips": list(parsed.get("improvementTips") or [])[:6],
                    "summary": str(parsed.get("summary") or f"ATS score {score}/100 for {role_label}."),
                }
        except Exception as err:
            print(f"[Groq ATS Score Fallback]: {err}")

    return _heuristic_ats_score(cleaned, role_label)


async def generate_clean_student_document_with_groq(
    *,
    student: dict,
    user: dict,
    college: Optional[dict],
    skills: List[dict],
    github_profile: Optional[dict],
    github_analysis: Optional[dict],
    mock_attempts: List[dict],
    drive_apps: List[dict],
) -> dict:
    """Generate a clean, structured student dossier document (including GitHub profile & all languages) via Groq."""
    api_key = (get_secret("GROQ_RESUME_API_KEY") or get_secret("GROQ_CHAT_API_KEY") or "").strip()
    model = (os.getenv("GROQ_RESUME_MODEL") or "openai/gpt-oss-120b").strip()

    gh_langs = (github_profile or {}).get("languages") or []
    all_languages = (github_profile or {}).get("allLanguages") or []
    if not all_languages and github_analysis:
        all_languages = [l.get("name") for l in (github_analysis.get("languages") or []) if l.get("name")]

    verified_skills = [f"{s['name']} ({s['confidence']}%)" for s in skills if s.get("state") == "Verified"]
    other_skills = [f"{s['name']} ({s['state']}, {s['confidence']}%)" for s in skills if s.get("state") != "Verified"]
    top_repos = (github_profile or {}).get("topRepos") or []

    if api_key:
        try:
            prompt = f"""You are a Placement Officer Dossier Writer for CampusProof IQ.
Present the student's complete profile, GitHub activity, and programming languages in a clean, executive, recruiter-ready document.
Use ONLY the facts provided below.

Student: {user.get('name')} ({user.get('email')})
Roll No: {student.get('roll_no')} | College: {(college or {}).get('name') or 'CampusProof IQ'}
Branch: {student.get('branch')} | Batch: {student.get('batch_year')} | CGPA: {student.get('cgpa')} | Backlogs: {student.get('backlogs')}
Readiness Score: {student.get('readiness_score')}% | LeetCode Solved: {student.get('leetcode_solved') or 0}
GitHub Profile: {json.dumps({k: v for k, v in (github_profile or {}).items() if k in ('username', 'profileUrl', 'name', 'bio', 'location', 'company', 'followers', 'following', 'publicRepos', 'totalStars')})}
All Languages Used (GitHub): {json.dumps(gh_langs[:15])}
Top Repositories: {json.dumps([{'name': r.get('name'), 'language': r.get('language'), 'stars': r.get('stars'), 'description': r.get('description')} for r in top_repos[:6]])}
Verified Skills: {json.dumps(verified_skills)}
Other Skills: {json.dumps(other_skills)}
Mock Attempts: {len(mock_attempts)} | Drive Applications: {len(drive_apps)}

Return valid JSON with exact keys:
{{
  "documentTitle": string,
  "executiveSummary": string,
  "githubProfileSummary": string,
  "languageProficiencyNarrative": string,
  "projectHighlights": string[],
  "placementRecommendation": string
}}"""
            raw = await call_groq(api_key, model, [{"role": "user", "content": prompt}], 0.25, True)
            parsed = safe_json_parse(raw, None)
            if isinstance(parsed, dict) and parsed.get("executiveSummary"):
                return {
                    "provider": "groq-document-presenter",
                    "model": model,
                    "documentTitle": str(parsed.get("documentTitle") or f"{user.get('name')} — Candidate Profile & GitHub Dossier"),
                    "executiveSummary": str(parsed.get("executiveSummary")),
                    "githubProfileSummary": str(parsed.get("githubProfileSummary") or ""),
                    "languageProficiencyNarrative": str(parsed.get("languageProficiencyNarrative") or ""),
                    "projectHighlights": list(parsed.get("projectHighlights") or [])[:6],
                    "placementRecommendation": str(parsed.get("placementRecommendation") or ""),
                    "allLanguages": all_languages,
                }
        except Exception as err:
            print(f"[Groq Clean Document Fallback]: {err}")

    lang_str = ", ".join(f"{l['name']} ({l['percentage']}%)" for l in gh_langs[:10]) or ", ".join(all_languages) or "Not detected yet"
    gh_user = (github_profile or {}).get("username") or student.get("github_username") or "Not linked"
    return {
        "provider": "deterministic-document-builder",
        "model": "v1",
        "documentTitle": f"{user.get('name')} — Candidate Profile & GitHub Dossier",
        "executiveSummary": (
            f"{user.get('name')} is a {student.get('branch')} student (Batch {student.get('batch_year')}, CGPA {student.get('cgpa')}, "
            f"{student.get('backlogs')} backlogs) with a recorded placement readiness score of {student.get('readiness_score')}%. "
            f"Verified competencies include {', '.join(verified_skills[:6]) or 'pending officer verification'}."
        ),
        "githubProfileSummary": (
            f"GitHub @{gh_user}: {(github_profile or {}).get('publicRepos', 0)} public repositories, "
            f"{(github_profile or {}).get('totalStars', 0)} total stars, {(github_profile or {}).get('followers', 0)} followers. "
            + ((github_profile or {}).get("bio") or "")
        ).strip(),
        "languageProficiencyNarrative": f"Languages used across GitHub repositories: {lang_str}.",
        "projectHighlights": [
            f"{r.get('name')} ({r.get('language') or 'Multi-language'}, ★ {r.get('stars', 0)}): {r.get('description') or 'Public repository'}"
            for r in top_repos[:5]
        ],
        "placementRecommendation": (
            "Recommended for technical interviews and placement drives matching verified stack."
            if (student.get("readiness_score") or 0) >= 70
            else "Recommended for targeted mock drives and skill verification prior to final placement."
        ),
        "allLanguages": all_languages,
    }
