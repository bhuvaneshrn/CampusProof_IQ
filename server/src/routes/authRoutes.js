import express from 'express';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { query, queryAll, queryOne, safeJsonParse } from '../db/index.js';
import { authenticate, PRIVILEGED_ROLES, signToken } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';
import { analyzeGitHubRepository } from '../services/githubService.js';

const router = express.Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadDir = path.resolve(__dirname, '../../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({ dest: uploadDir, limits: { fileSize: 10 * 1024 * 1024 } });

async function extractResumeText(file) {
  if (!file) return '';
  try {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
      const pdfParse = (await import('pdf-parse')).default;
      const buf = fs.readFileSync(file.path);
      const parsed = await pdfParse(buf);
      return (parsed.text || '').slice(0, 12000);
    }
    return fs.readFileSync(file.path, 'utf-8').slice(0, 12000);
  } catch {
    return `Uploaded file: ${file.originalname}`;
  }
}

// Public: list colleges and departments for registration/login
router.get('/colleges', async (req, res) => {
  try {
    const colleges = await queryAll('SELECT id, name, code, city, tier, status FROM colleges ORDER BY id ASC');
    const departments = await queryAll('SELECT id, college_id, name, code FROM departments ORDER BY id ASC');
    res.json({ colleges, departments });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Login (supports optional GitHub project link during student login + MFA for privileged roles)
router.post('/login', async (req, res) => {
  try {
    const { email, password, mfaCode, githubProjectUrl } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const user = await queryOne('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email.trim()]);
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Account is disabled. Contact your administrator.' });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (PRIVILEGED_ROLES.includes(user.role) || user.mfa_enabled) {
      if (!mfaCode) {
        return res.json({
          mfaRequired: true,
          role: user.role,
          name: user.name,
          demoOtpHint: '123456',
          message: 'Privileged role requires MFA verification code.',
        });
      }
      if (String(mfaCode).trim() !== '123456' && String(mfaCode).trim().length !== 6) {
        return res.status(401).json({ error: 'Invalid MFA code. Use 123456 for demo verification.' });
      }
    }

    // If student provided a GitHub project link during login, save & analyze it
    let githubAnalysis = null;
    if (user.role === 'student' && githubProjectUrl && githubProjectUrl.trim()) {
      const profile = await queryOne('SELECT * FROM student_profiles WHERE user_id = $1', [user.id]);
      if (profile) {
        githubAnalysis = await analyzeGitHubRepository(githubProjectUrl.trim(), profile.github_username || user.name);
        await query(
          'UPDATE student_profiles SET github_project_url = $1, github_username = COALESCE(github_username, $2), github_connected = TRUE WHERE id = $3',
          [githubProjectUrl.trim(), githubAnalysis.ownerUsername, profile.id]
        );
        const existingEv = await queryOne(
          'SELECT id FROM evidence_items WHERE student_id = $1 AND source_url = $2',
          [profile.id, githubProjectUrl.trim()]
        );
        if (!existingEv) {
          await query(
            `INSERT INTO evidence_items (student_id, college_id, type, title, source_url, linked_skills_json, status, ai_suggestion, github_analysis_json)
             VALUES ($1,$2,'github_repo',$3,$4,$5,'Pending',$6,$7)`,
            [
              profile.id,
              user.college_id,
              `Login Linked Repo: ${githubAnalysis.fullName}`,
              githubProjectUrl.trim(),
              JSON.stringify(githubAnalysis.mappedSkills || []),
              `AI suggests verifying ${githubAnalysis.mappedSkills?.slice(0, 3).join(', ')} from ${githubAnalysis.fullName}.`,
              JSON.stringify(githubAnalysis),
            ]
          );
        }
      }
    }

    const token = signToken(user);
    const college = user.college_id
      ? await queryOne('SELECT id, name, code, city FROM colleges WHERE id = $1', [user.college_id])
      : null;

    await logAudit({
      collegeId: user.college_id,
      universityId: user.university_id,
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      action: 'USER_LOGIN',
      targetType: 'user',
      targetId: String(user.id),
      details: { mfaPassed: PRIVILEGED_ROLES.includes(user.role), githubLinked: Boolean(githubProjectUrl) },
    });

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        collegeId: user.college_id,
        universityId: user.university_id,
        department: user.department,
        mfaEnabled: user.mfa_enabled,
        college,
      },
      githubAnalysis,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Student Self-Registration (students can make their own account, link GitHub & upload resume)
router.post('/register', upload.single('resume'), async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      collegeId,
      branch = 'CSE',
      batchYear = '2026',
      cgpa = 7.5,
      backlogs = 0,
      rollNo = '',
      githubUsername = '',
      githubProjectUrl = '',
      targetRole = 'Backend Developer',
      resumeText: pastedResume = '',
    } = req.body;

    if (!name || !email || !password || !collegeId) {
      return res.status(400).json({ error: 'Name, email, password, and college are required.' });
    }

    const existing = await queryOne('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [email.trim()]);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const college = await queryOne('SELECT * FROM colleges WHERE id = $1', [Number(collegeId)]);
    if (!college) {
      return res.status(404).json({ error: 'Selected college not found.' });
    }

    const hash = await bcrypt.hash(password, 8);
    const userRes = await query(
      `INSERT INTO users (college_id, university_id, department, role, name, email, password_hash, status, mfa_enabled)
       VALUES ($1,$2,$3,'student',$4,$5,$6,'active',FALSE) RETURNING *`,
      [college.id, college.university_id, branch, name.trim(), email.trim().toLowerCase(), hash]
    );
    const user = userRes.rows[0];

    const fileResumeText = await extractResumeText(req.file);
    const combinedResume = [pastedResume, fileResumeText].filter(Boolean).join('\n\n').trim();
    const fileUrl = req.file ? `/uploads/${req.file.filename}` : null;

    let ghAnalysis = null;
    if (githubProjectUrl && githubProjectUrl.trim()) {
      ghAnalysis = await analyzeGitHubRepository(githubProjectUrl.trim(), githubUsername || name);
    }

    const spRes = await query(
      `INSERT INTO student_profiles
       (user_id, college_id, roll_no, branch, batch_year, cgpa, backlogs, target_roles_json,
        github_username, github_project_url, github_connected, resume_text, resume_file_url,
        placement_status, readiness_score, profile_completeness)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'unplaced',62,$14) RETURNING id`,
      [
        user.id,
        college.id,
        rollNo || `${college.code}${batchYear}${branch}${user.id}`,
        branch,
        batchYear,
        Number(cgpa) || 7.5,
        Number(backlogs) || 0,
        JSON.stringify([targetRole]),
        githubUsername || ghAnalysis?.ownerUsername || '',
        githubProjectUrl || '',
        Boolean(githubProjectUrl || githubUsername),
        combinedResume,
        fileUrl,
        combinedResume || githubProjectUrl ? 80 : 60,
      ]
    );
    const studentId = spRes.rows[0].id;

    // Auto-create initial skills from GitHub languages if linked
    if (ghAnalysis?.languages?.length) {
      for (const lang of ghAnalysis.languages.slice(0, 4)) {
        await query(
          `INSERT INTO skills (student_id, college_id, name, taxonomy_code, state, source, confidence, evidence_summary, explanation)
           VALUES ($1,$2,$3,'ESCO-ICT-2511','Evidence-linked','GitHub Repo (Pending T&P)',$4,$5,$6)`,
          [
            studentId,
            college.id,
            lang.name,
            Math.min(90, Math.round(55 + lang.percentage / 2)),
            `Detected ${lang.percentage}% in ${ghAnalysis.fullName}`,
            `Imported from ${ghAnalysis.fullName} during registration.`,
          ]
        );
      }
      await query(
        `INSERT INTO evidence_items (student_id, college_id, type, title, source_url, linked_skills_json, status, ai_suggestion, github_analysis_json)
         VALUES ($1,$2,'github_repo',$3,$4,$5,'Pending',$6,$7)`,
        [
          studentId,
          college.id,
          `Initial Repo: ${ghAnalysis.fullName}`,
          githubProjectUrl,
          JSON.stringify(ghAnalysis.mappedSkills || []),
          `AI recommends verification of ${ghAnalysis.mappedSkills?.slice(0, 3).join(', ')}.`,
          JSON.stringify(ghAnalysis),
        ]
      );
    }

    if (fileUrl || combinedResume) {
      await query(
        `INSERT INTO evidence_items (student_id, college_id, type, title, file_url, status, ai_suggestion)
         VALUES ($1,$2,'resume','Uploaded Student Resume',$3,'Pending','Ready for Groq AI Resume Enhancement & Skill Extraction')`,
        [studentId, college.id, fileUrl]
      );
    }

    await logAudit({
      collegeId: college.id,
      universityId: college.university_id,
      actorId: user.id,
      actorName: user.name,
      actorRole: 'student',
      action: 'STUDENT_SELF_REGISTERED',
      targetType: 'student',
      targetId: String(studentId),
      details: { branch, githubLinked: Boolean(githubProjectUrl), resumeUploaded: Boolean(fileUrl || combinedResume) },
    });

    const token = signToken(user);
    res.status(201).json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        collegeId: college.id,
        universityId: college.university_id,
        department: branch,
        college,
      },
      githubAnalysis: ghAnalysis,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/me', authenticate, async (req, res) => {
  try {
    const user = await queryOne(
      'SELECT id, name, email, role, college_id, university_id, department, status, mfa_enabled, phone, created_at FROM users WHERE id = $1',
      [req.user.id]
    );
    if (!user) return res.status(404).json({ error: 'User not found' });

    const college = user.college_id
      ? await queryOne('SELECT id, name, code, city, tier FROM colleges WHERE id = $1', [user.college_id])
      : null;
    const notifications = await queryAll(
      'SELECT * FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 20',
      [user.id]
    );

    res.json({
      user: {
        ...user,
        collegeId: user.college_id,
        universityId: user.university_id,
        mfaEnabled: user.mfa_enabled,
        college,
      },
      notifications,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Change Password (available in My Account / Settings for ALL roles)
router.post('/change-password', authenticate, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'Provide current password and a new password (min 6 characters).' });
    }
    const user = await queryOne('SELECT * FROM users WHERE id = $1', [req.user.id]);
    const ok = await bcrypt.compare(currentPassword, user.password_hash);
    if (!ok) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    const hash = await bcrypt.hash(newPassword, 8);
    await query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.user.id]);

    await logAudit({
      collegeId: user.college_id,
      universityId: user.university_id,
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      action: 'PASSWORD_CHANGED',
      targetType: 'user',
      targetId: String(user.id),
    });

    res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/toggle-mfa', authenticate, async (req, res) => {
  try {
    const { enabled } = req.body;
    await query('UPDATE users SET mfa_enabled = $1 WHERE id = $2', [Boolean(enabled), req.user.id]);
    res.json({ mfaEnabled: Boolean(enabled) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/notifications/:id/read', authenticate, async (req, res) => {
  try {
    await query('UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2', [
      Number(req.params.id),
      req.user.id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
