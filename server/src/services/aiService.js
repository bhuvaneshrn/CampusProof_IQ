import { safeJsonParse } from '../db/index.js';

async function callGroq(apiKey, model, messages, temperature = 0.4, jsonMode = false) {
  const candidates = [
    model || 'openai/gpt-oss-20b',
    'openai/gpt-oss-20b',
    'openai/gpt-oss-120b',
    'llama-3.3-70b-versatile',
  ].filter((v, i, a) => v && a.indexOf(v) === i);

  let lastErr = null;
  for (const m of candidates) {
    const body = {
      model: m,
      messages,
      temperature,
      max_tokens: 1800,
    };
    if (jsonMode) {
      body.response_format = { type: 'json_object' };
    }
    const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });
    if (resp.ok) {
      const data = await resp.json();
      return data.choices?.[0]?.message?.content || '';
    }
    const errText = await resp.text().catch(() => '');
    lastErr = new Error(`Groq API error ${resp.status} (${m}): ${errText.slice(0, 180)}`);
    if (resp.status !== 404 && resp.status !== 400) {
      throw lastErr;
    }
  }
  throw lastErr || new Error('Groq API call failed');
}

export async function generateResumeWithGroq({ student, user, skills, evidence, draftResumeText, targetRole }) {
  const apiKey = (process.env.GROQ_RESUME_API_KEY || '').trim();
  const model = (process.env.GROQ_RESUME_MODEL || 'llama-3.3-70b-versatile').trim();

  const verifiedSkills = skills.filter((s) => s.state === 'Verified' || s.state === 'Evidence-linked');
  const githubProjects = evidence.filter((e) => e.type === 'github_repo' || e.type === 'private_project');

  if (apiKey) {
    try {
      const prompt = `You are an expert ATS Resume Architect for CampusProof IQ (an evidence-verified EdTech placement platform).
Create a crisp, high-impact, truthful, ATS-optimized structured JSON resume for this student.
ONLY mark skills as verified if they appear in the verifiedSkills list. Incorporate any strong points from the uploaded draft resume if provided.

Student Name: ${user.name}
Email: ${user.email}
Branch: ${student.branch}, Batch: ${student.batch_year}, CGPA: ${student.cgpa}, Backlogs: ${student.backlogs}
Target Role: ${targetRole || safeJsonParse(student.target_roles_json, ['Software Engineer'])[0]}
GitHub: ${student.github_username || 'Not linked'} | LeetCode Solved: ${student.leetcode_solved || 0}
Verified & Linked Skills: ${JSON.stringify(verifiedSkills.map((s) => ({ name: s.name, state: s.state, source: s.source, confidence: s.confidence })))}
All Skills: ${JSON.stringify(skills.map((s) => ({ name: s.name, state: s.state })))}
Projects & Evidence: ${JSON.stringify(githubProjects.map((p) => ({ title: p.title, url: p.source_url, skills: safeJsonParse(p.linked_skills_json, []) })))}
Uploaded Resume Draft / Notes: ${draftResumeText || student.resume_text || 'None provided'}

Return valid JSON with exact keys:
{
  "headline": string,
  "summary": string,
  "verifiedSkills": string[],
  "additionalSkills": string[],
  "projects": [{ "title": string, "techStack": string[], "highlights": string[], "verificationBadge": string }],
  "education": { "degree": string, "institution": string, "cgpa": string, "batch": string },
  "achievements": string[],
  "atsScore": number,
  "improvementTips": string[]
}`;
      const raw = await callGroq(apiKey, model, [{ role: 'user', content: prompt }], 0.3, true);
      const parsed = safeJsonParse(raw, null);
      if (parsed && parsed.summary) {
        return { provider: 'groq-resume-api', model, resume: parsed };
      }
    } catch (err) {
      console.warn('[Groq Resume Fallback]:', err.message);
    }
  }

  // Deterministic evidence-backed fallback when GROQ_RESUME_API_KEY is not configured yet
  const role = targetRole || safeJsonParse(student.target_roles_json, ['Full Stack Developer'])[0] || 'Software Engineer';
  return {
    provider: apiKey ? 'fallback-after-error' : 'built-in-evidence-builder (set GROQ_RESUME_API_KEY for live LLM)',
    model: 'deterministic-evidence-v1',
    resume: {
      headline: `${role} | ${student.branch} (${student.batch_year}) | ${verifiedSkills.length} Evidence-Verified Skills`,
      summary: `${student.branch} undergraduate (CGPA ${student.cgpa}) targeting ${role} roles. Backed by ${
        verifiedSkills.length
      } evidence-verified competencies${
        student.leetcode_solved ? `, ${student.leetcode_solved}+ DSA problems solved` : ''
      }${student.github_username ? `, and verified GitHub engineering (@${student.github_username})` : ''}.`,
      verifiedSkills: verifiedSkills.map((s) => `${s.name} (${s.state})`),
      additionalSkills: skills.filter((s) => s.state !== 'Verified').map((s) => `${s.name} (${s.state})`),
      projects: githubProjects.map((p) => ({
        title: p.title,
        techStack: safeJsonParse(p.linked_skills_json, ['Git', 'REST API']),
        highlights: [
          `Verified via ${p.type.replace('_', ' ')} (${p.status}) with security scan: ${p.security_scan_status}.`,
          p.source_url ? `Repository / Evidence link: ${p.source_url}` : 'Mentor-reviewed academic artifact.',
        ],
        verificationBadge: p.status === 'Verified' ? 'CampusProof Verified' : p.status,
      })),
      education: {
        degree: `B.E. / B.Tech in ${student.branch}`,
        institution: student.collegeName || 'Affiliated Engineering College',
        cgpa: `${student.cgpa} / 10.0`,
        batch: `Class of ${student.batch_year}`,
      },
      achievements: [
        ...(student.leetcode_solved ? [`Solved ${student.leetcode_solved} algorithmic problems on LeetCode`] : []),
        ...(draftResumeText ? ['Enhanced and validated from student-uploaded resume draft'] : []),
        'Zero-fabrication CampusProof IQ Verified Competency Transcript',
      ],
      atsScore: Math.min(96, 68 + verifiedSkills.length * 4 + (githubProjects.length > 0 ? 8 : 0)),
      improvementTips: [
        verifiedSkills.length < 4 ? 'Verify 2 more core skills via GitHub repo or Mentor attestation to raise ATS score above 90.' : 'Keep skill proofs refreshed before the 12-month expiry window.',
        'Include quantitative latency, throughput, or accuracy metrics in project bullet points.',
      ],
    },
  };
}

export async function generateStudentOverviewWithGroq({ student, user, skills, evidence, mockAttempts, driveApps }) {
  const apiKey = (process.env.GROQ_RESUME_API_KEY || process.env.GROQ_CHAT_API_KEY || '').trim();
  const model = (process.env.GROQ_RESUME_MODEL || 'llama-3.3-70b-versatile').trim();

  const skillPercentages = skills.map((s) => {
    const stateBonus =
      s.state === 'Verified' ? 20 : s.state === 'Evidence-linked' ? 10 : s.state === 'Observed' ? 5 : s.state === 'Expired' ? -15 : -25;
    const pct = Math.max(15, Math.min(98, (s.confidence || 60) + stateBonus));
    return {
      skill: s.name,
      percentage: pct,
      state: s.state,
      source: s.source,
      taxonomyCode: s.taxonomy_code,
    };
  });

  if (apiKey) {
    try {
      const prompt = `Provide an executive, explainable T&P Admin Student Overview in JSON for:
Student: ${user.name} (${student.branch}, CGPA: ${student.cgpa}, Backlogs: ${student.backlogs}, Placement: ${student.placement_status})
Skills: ${JSON.stringify(skillPercentages)}
Mock Attempts: ${JSON.stringify(mockAttempts.map((m) => ({ role: m.target_role, apt: `${m.aptitude_score}/${m.aptitude_total}`, machine: `${m.machine_score}/${m.machine_total}`, interview: `${m.interview_score}/${m.interview_total}`, weak: safeJsonParse(m.weak_topics_json, []) })))}
Evidence Count: ${evidence.length}, Verified: ${evidence.filter((e) => e.status === 'Verified').length}

Return valid JSON:
{
  "executiveSummary": string,
  "overallReadinessPct": number,
  "strengths": string[],
  "riskFactors": string[],
  "recommendedIntervention": string,
  "skillBreakdown": [{ "skill": string, "percentage": number, "rationale": string }]
}`;
      const raw = await callGroq(apiKey, model, [{ role: 'user', content: prompt }], 0.3, true);
      const parsed = safeJsonParse(raw, null);
      if (parsed && parsed.executiveSummary) {
        return { provider: 'groq-api', ...parsed };
      }
    } catch (err) {
      console.warn('[Groq Student Overview Fallback]:', err.message);
    }
  }

  const verifiedCount = skills.filter((s) => s.state === 'Verified').length;
  const expiredCount = skills.filter((s) => s.state === 'Expired').length;
  const avgPct = skillPercentages.length
    ? Math.round(skillPercentages.reduce((sum, x) => sum + x.percentage, 0) / skillPercentages.length)
    : 55;
  const latestMock = mockAttempts[0];

  return {
    provider: apiKey ? 'fallback-after-error' : 'explainable-analytics-engine',
    executiveSummary: `${user.name} (${student.branch}, CGPA ${student.cgpa}) holds ${verifiedCount}/${skills.length} verified skills across ${evidence.length} submitted evidence artifacts. ${
      latestMock
        ? `Latest mock drive (${latestMock.target_role}): Aptitude ${latestMock.aptitude_score}/${latestMock.aptitude_total}, Machine ${latestMock.machine_score}/${latestMock.machine_total}, Interview ${latestMock.interview_score}/${latestMock.interview_total}.`
        : 'No mock drive completed yet.'
    } Current status: ${student.placement_status.toUpperCase()}.`,
    overallReadinessPct: student.readiness_score || avgPct,
    strengths: skills.filter((s) => s.state === 'Verified').slice(0, 4).map((s) => `${s.name} (Verified via ${s.source})`),
    riskFactors: [
      ...(expiredCount > 0 ? [`${expiredCount} skill proof(s) expired — requires re-verification`] : []),
      ...(student.backlogs > 0 ? [`${student.backlogs} active backlog(s) may trigger eligibility block`] : []),
      ...(latestMock ? safeJsonParse(latestMock.weak_topics_json, []).map((t) => `Mock weak topic: ${t}`) : []),
    ],
    recommendedIntervention:
      expiredCount > 0
        ? 'Assign mentor walkthrough to refresh expired skill proofs before next Tier-1 drive.'
        : 'Ready for targeted technical shortlisting; encourage 1 additional role-aligned mini-project.',
    skillBreakdown: skillPercentages.map((sp) => ({
      skill: sp.skill,
      percentage: sp.percentage,
      state: sp.state,
      rationale: `${sp.state} via ${sp.source} (${sp.taxonomyCode})`,
    })),
  };
}

export async function chatWithGroqConsultant({ user, student, skills, mockAttempts, message, history = [], mode = 'chatbot' }) {
  const apiKey = (process.env.GROQ_CHAT_API_KEY || '').trim();
  const model = (process.env.GROQ_CHAT_MODEL || 'llama-3.3-70b-versatile').trim();

  const weakTopics = mockAttempts.flatMap((m) => safeJsonParse(m.weak_topics_json, []));
  const expiredSkills = skills.filter((s) => s.state === 'Expired' || s.state === 'Claimed').map((s) => s.name);
  const verifiedSkills = skills.filter((s) => s.state === 'Verified').map((s) => s.name);

  const systemPrompt = `You are CampusProof IQ's AI Study & Placement Consultant.
Student Context:
- Name: ${user.name}, Branch: ${student?.branch || 'CSE'}, CGPA: ${student?.cgpa || 'N/A'}
- Target Roles: ${student?.target_roles_json || '["Backend Developer"]'}
- Verified Skills: ${verifiedSkills.join(', ') || 'None yet'}
- Unverified / Expired Skills needing proof: ${expiredSkills.join(', ') || 'None'}
- Recent Mock Drive Weak Topics: ${weakTopics.join(', ') || 'None recorded'}

Mode: ${mode === 'consultant' ? 'Voice Consultant (give concise, encouraging, actionable spoken-friendly study advice in 3-5 sentences)' : 'Interactive Study Chatbot (structured, practical study plan, code/SQL/DSA guidance, and placement prep)'}.
Always ground advice in their verified evidence and weak topics. Never fabricate skill scores.`;

  if (apiKey) {
    try {
      const msgs = [
        { role: 'system', content: systemPrompt },
        ...history.slice(-8).map((h) => ({ role: h.role, content: h.content })),
        { role: 'user', content: message },
      ];
      const reply = await callGroq(apiKey, model, msgs, 0.5, false);
      return { provider: 'groq-chat-api', model, reply };
    } catch (err) {
      console.warn('[Groq Chat Fallback]:', err.message);
    }
  }

  // Context-aware intelligent fallback
  const lower = message.toLowerCase();
  let reply = '';
  if (lower.includes('sql') || lower.includes('database') || weakTopics.some((w) => w.toLowerCase().includes('sql'))) {
    reply = `Based on your CampusProof IQ profile, your verified skills are [${verifiedSkills.join(', ') || 'in progress'}], while [${weakTopics.join(', ') || 'SQL Joins & Indexing'}] showed up as a growth area. Focus on 3 steps this week: (1) Practice 15 window-function & composite-index SQL queries, (2) Build a mini normalized schema project and push it to GitHub for verification, and (3) Retake the Backend Mock Drive to convert those marks into verified evidence.`;
  } else if (lower.includes('resume') || lower.includes('project')) {
    reply = `To make your resume stand out to recruiters on CampusProof IQ, convert your [${expiredSkills.join(', ') || 'claimed'}] skills into Verified Evidence by linking a GitHub repository with clear commit history or requesting a Mentor Attestation. Use the "Generate Resume with Groq" button in My Profile & Resume once your latest project is scanned.`;
  } else if (lower.includes('interview') || lower.includes('improve') || lower.includes('study')) {
    reply = `Here is your personalized study roadmap, ${user.name.split(' ')[0]}: Keep leveraging your verified strengths (${verifiedSkills.slice(0, 3).join(', ') || 'core fundamentals'}). Prioritize closing gaps in ${
      weakTopics[0] || expiredSkills[0] || 'System Design & Problem Solving'
    } using 45-minute daily timed drills, then complete your Learning Path mini-project so T&P can verify the new proof before the next drive.`;
  } else {
    reply = `Hi ${user.name.split(' ')[0]}! Looking at your readiness profile (${verifiedSkills.length} verified skills, CGPA ${
      student?.cgpa || 'N/A'
    }), your next highest-impact step is addressing ${
      weakTopics[0] || expiredSkills[0] || 'Mock Drive practice & GitHub evidence refresh'
    }. Ask me to create a 7-day study schedule, quiz you on technical interview questions, or review your project strategy!`;
  }

  return {
    provider: apiKey ? 'fallback-after-error' : 'built-in-consultant (set GROQ_CHAT_API_KEY for live LLM)',
    model: 'campusproof-advisor-v1',
    reply,
  };
}

export async function transcribeWithDeepgram(audioBuffer, mimeType = 'audio/webm') {
  const apiKey = (process.env.DEEPGRAM_API_KEY || '').trim();
  if (!apiKey) {
    return {
      provider: 'no-key',
      transcript: null,
      message: 'DEEPGRAM_API_KEY not configured in .env; use browser speech or typed transcript.',
    };
  }

  const resp = await fetch('https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true', {
    method: 'POST',
    headers: {
      Authorization: `Token ${apiKey}`,
      'Content-Type': mimeType || 'audio/webm',
    },
    body: audioBuffer,
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Deepgram STT error ${resp.status}: ${errText.slice(0, 150)}`);
  }

  const data = await resp.json();
  const transcript = data?.results?.channels?.[0]?.alternatives?.[0]?.transcript || '';
  return { provider: 'deepgram-nova-2', transcript };
}

export async function synthesizeWithDeepgram(text) {
  const apiKey = (process.env.DEEPGRAM_API_KEY || '').trim();
  if (!apiKey || !text) return null;

  try {
    const resp = await fetch('https://api.deepgram.com/v1/speak?model=aura-asteria-en', {
      method: 'POST',
      headers: {
        Authorization: `Token ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: text.slice(0, 1800) }),
    });
    if (!resp.ok) return null;
    const arrBuf = await resp.arrayBuffer();
    const base64 = Buffer.from(arrBuf).toString('base64');
    return `data:audio/mp3;base64,${base64}`;
  } catch {
    return null;
  }
}
