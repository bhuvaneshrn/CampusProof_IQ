import base64
import json
import os
import re
from typing import Any, List, Optional

import httpx

from ..db import safe_json_parse


async def call_groq(api_key: str, model: str, messages: List[dict], temperature: float = 0.4, json_mode: bool = False) -> str:
    candidates: List[str] = []
    for m in [model or "openai/gpt-oss-20b", "openai/gpt-oss-20b", "openai/gpt-oss-120b", "llama-3.3-70b-versatile"]:
        if m and m not in candidates:
            candidates.append(m)

    last_err: Optional[Exception] = None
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

            resp = await client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
                json=body,
            )
            if resp.is_success:
                data = resp.json()
                return (data.get("choices") or [{}])[0].get("message", {}).get("content") or ""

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
    api_key = (os.getenv("GROQ_RESUME_API_KEY") or "").strip()
    model = (os.getenv("GROQ_RESUME_MODEL") or "openai/gpt-oss-120b").strip()

    verified_skills = [s for s in skills if s.get("state") in ("Verified", "Evidence-linked")]
    github_projects = [e for e in evidence if e.get("type") in ("github_repo", "private_project")]
    default_role = (safe_json_parse(student.get("target_roles_json"), ["Software Engineer"]) or ["Software Engineer"])[0]
    role = target_role or default_role

    if api_key:
        try:
            prompt = f"""You are an expert ATS Resume Architect for CampusProof IQ (an evidence-verified EdTech placement platform).
Create a crisp, high-impact, truthful, ATS-optimized structured JSON resume for this student.
ONLY mark skills as verified if they appear in the verifiedSkills list. Incorporate any strong points from the uploaded draft resume if provided.

Student Name: {user.get('name')}
Email: {user.get('email')}
Branch: {student.get('branch')}, Batch: {student.get('batch_year')}, CGPA: {student.get('cgpa')}, Backlogs: {student.get('backlogs')}
Target Role: {role}
GitHub: {student.get('github_username') or 'Not linked'} | LeetCode Solved: {student.get('leetcode_solved') or 0}
Verified & Linked Skills: {json.dumps([{'name': s['name'], 'state': s['state'], 'source': s['source'], 'confidence': s['confidence']} for s in verified_skills])}
All Skills: {json.dumps([{'name': s['name'], 'state': s['state']} for s in skills])}
Projects & Evidence: {json.dumps([{'title': p['title'], 'url': p.get('source_url'), 'skills': safe_json_parse(p.get('linked_skills_json'), [])} for p in github_projects])}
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
            raw = await call_groq(api_key, model, [{"role": "user", "content": prompt}], 0.3, True)
            parsed = safe_json_parse(raw, None)
            if isinstance(parsed, dict) and parsed.get("summary"):
                return {"provider": "groq-resume-api", "model": model, "resume": parsed}
        except Exception as err:
            print(f"[Groq Resume Fallback]: {err}")

    return {
        "provider": "fallback-after-error" if api_key else "built-in-evidence-builder (set GROQ_RESUME_API_KEY for live LLM)",
        "model": "deterministic-evidence-v1",
        "resume": {
            "headline": f"{role} | {student.get('branch')} ({student.get('batch_year')}) | {len(verified_skills)} Evidence-Verified Skills",
            "summary": (
                f"{student.get('branch')} undergraduate (CGPA {student.get('cgpa')}) targeting {role} roles. "
                f"Backed by {len(verified_skills)} evidence-verified competencies"
                + (f", {student.get('leetcode_solved')}+ DSA problems solved" if student.get("leetcode_solved") else "")
                + (f", and verified GitHub engineering (@{student.get('github_username')})" if student.get("github_username") else "")
                + "."
            ),
            "verifiedSkills": [f"{s['name']} ({s['state']})" for s in verified_skills],
            "additionalSkills": [f"{s['name']} ({s['state']})" for s in skills if s.get("state") != "Verified"],
            "projects": [
                {
                    "title": p["title"],
                    "techStack": safe_json_parse(p.get("linked_skills_json"), ["Git", "REST API"]),
                    "highlights": [
                        f"Verified via {p['type'].replace('_', ' ')} ({p['status']}) with security scan: {p.get('security_scan_status')}.",
                        f"Repository / Evidence link: {p['source_url']}" if p.get("source_url") else "Mentor-reviewed academic artifact.",
                    ],
                    "verificationBadge": "CampusProof Verified" if p.get("status") == "Verified" else p.get("status"),
                }
                for p in github_projects
            ],
            "education": {
                "degree": f"B.E. / B.Tech in {student.get('branch')}",
                "institution": student.get("collegeName") or "Affiliated Engineering College",
                "cgpa": f"{student.get('cgpa')} / 10.0",
                "batch": f"Class of {student.get('batch_year')}",
            },
            "achievements": [
                *([f"Solved {student.get('leetcode_solved')} algorithmic problems on LeetCode"] if student.get("leetcode_solved") else []),
                *(["Enhanced and validated from student-uploaded resume draft"] if draft_resume_text else []),
                "Zero-fabrication CampusProof IQ Verified Competency Transcript",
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
    api_key = (os.getenv("GROQ_RESUME_API_KEY") or os.getenv("GROQ_CHAT_API_KEY") or "").strip()
    model = (os.getenv("GROQ_RESUME_MODEL") or "openai/gpt-oss-120b").strip()

    bonus_map = {"Verified": 20, "Evidence-linked": 10, "Observed": 5, "Expired": -15}
    skill_percentages = []
    for s in skills:
        bonus = bonus_map.get(s.get("state"), -25)
        pct = max(15, min(98, int((s.get("confidence") or 60) + bonus)))
        skill_percentages.append(
            {
                "skill": s["name"],
                "percentage": pct,
                "state": s["state"],
                "source": s.get("source"),
                "taxonomyCode": s.get("taxonomy_code"),
            }
        )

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
Skills: {json.dumps(skill_percentages)}
Mock Attempts: {json.dumps(mocks_summary)}
Evidence Count: {len(evidence)}, Verified: {verified_ev}

Return valid JSON:
{{
  "executiveSummary": string,
  "overallReadinessPct": number,
  "strengths": string[],
  "riskFactors": string[],
  "recommendedIntervention": string,
  "skillBreakdown": [{{ "skill": string, "percentage": number, "rationale": string }}]
}}"""
            raw = await call_groq(api_key, model, [{"role": "user", "content": prompt}], 0.3, True)
            parsed = safe_json_parse(raw, None)
            if isinstance(parsed, dict) and parsed.get("executiveSummary"):
                return {"provider": "groq-api", **parsed}
        except Exception as err:
            print(f"[Groq Student Overview Fallback]: {err}")

    verified_count = sum(1 for s in skills if s.get("state") == "Verified")
    expired_count = sum(1 for s in skills if s.get("state") == "Expired")
    avg_pct = round(sum(x["percentage"] for x in skill_percentages) / len(skill_percentages)) if skill_percentages else 55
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
        "executiveSummary": f"{user.get('name')} ({student.get('branch')}, CGPA {student.get('cgpa')}) holds {verified_count}/{len(skills)} verified skills across {len(evidence)} submitted evidence artifacts. {mock_line} Current status: {str(student.get('placement_status') or 'unplaced').upper()}.",
        "overallReadinessPct": student.get("readiness_score") or avg_pct,
        "strengths": [f"{s['name']} (Verified via {s.get('source')})" for s in skills if s.get("state") == "Verified"][:4],
        "riskFactors": risks,
        "recommendedIntervention": (
            "Assign mentor walkthrough to refresh expired skill proofs before next Tier-1 drive."
            if expired_count > 0
            else "Ready for targeted technical shortlisting; encourage 1 additional role-aligned mini-project."
        ),
        "skillBreakdown": [
            {
                "skill": sp["skill"],
                "percentage": sp["percentage"],
                "state": sp["state"],
                "rationale": f"{sp['state']} via {sp['source']} ({sp['taxonomyCode']})",
            }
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
    api_key = (os.getenv("GROQ_CHAT_API_KEY") or "").strip()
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
    api_key = (os.getenv("DEEPGRAM_API_KEY") or "").strip()
    if not api_key:
        return {
            "provider": "no-key",
            "transcript": None,
            "message": "DEEPGRAM_API_KEY not configured in .env; use browser speech or typed transcript.",
        }

    async with httpx.AsyncClient(timeout=25.0) as client:
        resp = await client.post(
            "https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true",
            headers={"Authorization": f"Token {api_key}", "Content-Type": mime_type or "audio/webm"},
            content=audio_bytes,
        )
        if not resp.is_success:
            raise RuntimeError(f"Deepgram STT error {resp.status_code}: {resp.text[:150]}")
        data = resp.json()
        transcript = (((data.get("results") or {}).get("channels") or [{}])[0].get("alternatives") or [{}])[0].get("transcript") or ""
        return {"provider": "deepgram-nova-2", "transcript": transcript}


async def synthesize_with_deepgram(text: str) -> Optional[str]:
    api_key = (os.getenv("DEEPGRAM_API_KEY") or "").strip()
    if not api_key or not text:
        return None
    try:
        async with httpx.AsyncClient(timeout=25.0) as client:
            resp = await client.post(
                "https://api.deepgram.com/v1/speak?model=aura-asteria-en",
                headers={"Authorization": f"Token {api_key}", "Content-Type": "application/json"},
                json={"text": text[:1800]},
            )
            if not resp.is_success:
                return None
            b64 = base64.b64encode(resp.content).decode("ascii")
            return f"data:audio/mp3;base64,{b64}"
    except Exception:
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
    interview_key = (os.getenv("GROQ_INTERVIEW_API_KEY") or "").strip()
    api_key = interview_key or (os.getenv("GROQ_RESUME_API_KEY") or os.getenv("GROQ_CHAT_API_KEY") or "").strip()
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
    interview_key = (os.getenv("GROQ_INTERVIEW_API_KEY") or "").strip()
    api_key = interview_key or (os.getenv("GROQ_RESUME_API_KEY") or os.getenv("GROQ_CHAT_API_KEY") or "").strip()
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
                total = max(0, min(100, sum(item["score"] for item in normalized_evals)))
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
    return {
        "provider": "deterministic-evaluator",
        "model": "v1",
        "overallScore": total,
        "maxScore": 100,
        "readinessVerdict": "Strong Hire" if total >= 80 else "Interview Ready" if total >= 60 else "Needs Practice",
        "overallFeedback": f"Scored {total}/100 across {len(qa_pairs)} resume-based questions.",
        "strengths": ["Attempted resume-aligned technical & behavioral prompts"],
        "improvements": ["Add measurable latency, scale, or complexity numbers when defending project decisions."],
        "questionEvaluations": q_evals,
    }
