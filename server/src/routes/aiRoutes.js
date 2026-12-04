import express from 'express';
import multer from 'multer';
import { authenticate, authorizeRoles } from '../middleware/auth.js';
import { query, queryAll, queryOne, safeJsonParse } from '../db/index.js';
import { analyzeGitHubRepository } from '../services/githubService.js';
import {
  chatWithGroqConsultant,
  generateStudentOverviewWithGroq,
  synthesizeWithDeepgram,
  transcribeWithDeepgram,
} from '../services/aiService.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();
const audioUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

// GitHub Repository Live Verification Inspector
// Accessible by Student, T&P Officer, College Admin, Dept Coordinator, Mentor, Recruiter, Main Admin
router.post('/github/analyze', authenticate, async (req, res) => {
  try {
    const { repoUrl, studentUsername } = req.body;
    if (!repoUrl) {
      return res.status(400).json({ error: 'GitHub repository URL or owner/repo is required.' });
    }
    const analysis = await analyzeGitHubRepository(repoUrl, studentUsername);

    await logAudit({
      collegeId: req.user.collegeId,
      universityId: req.user.universityId,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      action: 'GITHUB_REPO_VERIFIED',
      targetType: 'github_repo',
      targetId: analysis.fullName,
      details: {
        totalMembers: analysis.totalMembers,
        topMainCommitter: analysis.topMainBranchCommitter?.username,
        live: analysis.live,
      },
    });

    res.json(analysis);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Admin / Officer / Coordinator / Mentor Student Overview + Groq AI Skill % Breakdown
router.get(
  '/student-overview/:studentId',
  authenticate,
  authorizeRoles('college_admin', 'tnp_officer', 'dept_coordinator', 'mentor', 'main_admin'),
  async (req, res) => {
    try {
      const studentId = Number(req.params.studentId);
      const student = await queryOne('SELECT * FROM student_profiles WHERE id = $1', [studentId]);
      if (!student) return res.status(404).json({ error: 'Student not found.' });

      // Enforce multi-tenant isolation for college-scoped roles
      if (
        ['college_admin', 'tnp_officer', 'dept_coordinator', 'mentor'].includes(req.user.role) &&
        req.user.collegeId &&
        Number(student.college_id) !== Number(req.user.collegeId)
      ) {
        return res.status(403).json({ error: 'Cross-tenant access denied: student belongs to another college.' });
      }

      const user = await queryOne(
        'SELECT id, name, email, department, status, created_at FROM users WHERE id = $1',
        [student.user_id]
      );
      const college = await queryOne('SELECT id, name, code, city FROM colleges WHERE id = $1', [student.college_id]);
      const skills = await queryAll('SELECT * FROM skills WHERE student_id = $1 ORDER BY confidence DESC', [studentId]);
      const evidence = await queryAll('SELECT * FROM evidence_items WHERE student_id = $1 ORDER BY id DESC', [studentId]);
      const mockAttempts = await queryAll('SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC', [studentId]);
      const driveApps = await queryAll(
        `SELECT da.*, d.company_name, d.role_title, d.drive_date, d.package_lpa
         FROM drive_applications da
         JOIN drives d ON d.id = da.drive_id
         WHERE da.student_id = $1 ORDER BY da.id DESC`,
        [studentId]
      );
      const appeals = await queryAll('SELECT * FROM appeals WHERE student_id = $1 ORDER BY id DESC', [studentId]);
      const auditLogs = await queryAll(
        `SELECT * FROM audit_logs WHERE college_id = $1 AND target_id = $2 ORDER BY id DESC LIMIT 15`,
        [student.college_id, String(studentId)]
      );

      const aiOverview = await generateStudentOverviewWithGroq({
        student,
        user,
        skills,
        evidence,
        mockAttempts,
        driveApps,
      });

      let githubAnalysis = null;
      if (student.github_project_url) {
        githubAnalysis = await analyzeGitHubRepository(student.github_project_url, student.github_username || user.name).catch(
          () => null
        );
      }

      res.json({
        student: {
          ...student,
          targetRoles: safeJsonParse(student.target_roles_json, []),
          generatedResume: safeJsonParse(student.generated_resume_json, null),
          consent: safeJsonParse(student.consent_json, {}),
        },
        user,
        college,
        skills,
        evidence: evidence.map((e) => ({
          ...e,
          linkedSkills: safeJsonParse(e.linked_skills_json, []),
          githubAnalysis: safeJsonParse(e.github_analysis_json, null),
        })),
        mockAttempts: mockAttempts.map((m) => ({
          ...m,
          weakTopics: safeJsonParse(m.weak_topics_json, []),
          reasonCodes: safeJsonParse(m.reason_codes_json, []),
        })),
        driveApplications: driveApps.map((a) => ({
          ...a,
          ruleResults: safeJsonParse(a.rule_results_json, []),
        })),
        appeals,
        auditLogs,
        aiOverview,
        githubAnalysis,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

// Student AI Study Chatbot History
router.get('/chat/history', authenticate, async (req, res) => {
  try {
    const sessionType = req.query.mode === 'consultant' ? 'consultant' : 'chatbot';
    const messages = await queryAll(
      'SELECT id, role, content, created_at FROM chat_messages WHERE user_id = $1 AND session_type = $2 ORDER BY id ASC LIMIT 50',
      [req.user.id, sessionType]
    );
    res.json({ messages });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Student AI Study Chatbot (uses GROQ_CHAT_API_KEY)
router.post('/chat', authenticate, async (req, res) => {
  try {
    const { message } = req.body;
    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Message is required.' });
    }

    const student = await queryOne('SELECT * FROM student_profiles WHERE user_id = $1', [req.user.id]);
    const skills = student ? await queryAll('SELECT * FROM skills WHERE student_id = $1', [student.id]) : [];
    const mockAttempts = student
      ? await queryAll('SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC LIMIT 3', [student.id])
      : [];
    const history = await queryAll(
      'SELECT role, content FROM chat_messages WHERE user_id = $1 AND session_type = $2 ORDER BY id DESC LIMIT 8',
      [req.user.id, 'chatbot']
    );

    await query(
      'INSERT INTO chat_messages (user_id, session_type, role, content) VALUES ($1,$2,$3,$4)',
      [req.user.id, 'chatbot', 'user', message.trim()]
    );

    const result = await chatWithGroqConsultant({
      user: req.user,
      student,
      skills,
      mockAttempts,
      message: message.trim(),
      history: history.reverse(),
      mode: 'chatbot',
    });

    await query(
      'INSERT INTO chat_messages (user_id, session_type, role, content) VALUES ($1,$2,$3,$4)',
      [req.user.id, 'chatbot', 'assistant', result.reply]
    );

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Student AI Voice Consultant (Deepgram STT + Groq Chat API + Deepgram TTS)
router.post('/consultant/voice', authenticate, audioUpload.single('audio'), async (req, res) => {
  try {
    let transcript = (req.body.transcript || '').trim();
    let sttProvider = 'typed-or-webspeech';

    if (req.file && req.file.buffer) {
      const dgRes = await transcribeWithDeepgram(req.file.buffer, req.file.mimetype);
      if (dgRes.transcript) {
        transcript = dgRes.transcript;
        sttProvider = dgRes.provider;
      } else if (!transcript) {
        return res.json({
          transcript: '',
          sttProvider: dgRes.provider,
          reply:
            'Deepgram API key is not configured yet in server/.env (DEEPGRAM_API_KEY). You can still ask your question via the text box or browser speech recognition!',
          audioDataUrl: null,
        });
      }
    }

    if (!transcript) {
      return res.status(400).json({ error: 'No speech transcript or audio detected.' });
    }

    const student = await queryOne('SELECT * FROM student_profiles WHERE user_id = $1', [req.user.id]);
    const skills = student ? await queryAll('SELECT * FROM skills WHERE student_id = $1', [student.id]) : [];
    const mockAttempts = student
      ? await queryAll('SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC LIMIT 3', [student.id])
      : [];

    await query(
      'INSERT INTO chat_messages (user_id, session_type, role, content) VALUES ($1,$2,$3,$4)',
      [req.user.id, 'consultant', 'user', transcript]
    );

    const groqRes = await chatWithGroqConsultant({
      user: req.user,
      student,
      skills,
      mockAttempts,
      message: transcript,
      mode: 'consultant',
    });

    await query(
      'INSERT INTO chat_messages (user_id, session_type, role, content) VALUES ($1,$2,$3,$4)',
      [req.user.id, 'consultant', 'assistant', groqRes.reply]
    );

    const audioDataUrl = await synthesizeWithDeepgram(groqRes.reply);

    res.json({
      transcript,
      sttProvider,
      chatProvider: groqRes.provider,
      reply: groqRes.reply,
      audioDataUrl,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
