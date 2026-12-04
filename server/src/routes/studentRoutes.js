import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';
import { authenticate, authorizeRoles } from '../middleware/auth.js';
import { query, queryAll, queryOne, safeJsonParse } from '../db/index.js';
import { generateResumeWithGroq } from '../services/aiService.js';
import { analyzeGitHubRepository } from '../services/githubService.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();
router.use(authenticate, authorizeRoles('student'));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadDir = path.resolve(__dirname, '../../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, uploadDir),
  filename: (_, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safeName}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 15 * 1024 * 1024 } });

const ROLE_REQUIREMENTS = {
  'Backend Developer': {
    mustHave: ['Node.js', 'SQL', 'Python', 'TypeScript'],
    preferred: ['Docker', 'PostgreSQL', 'REST API'],
  },
  'Full Stack Engineer': {
    mustHave: ['React', 'Node.js', 'TypeScript', 'SQL'],
    preferred: ['Docker', 'MongoDB', 'JavaScript'],
  },
  'AI / ML Engineer': {
    mustHave: ['Python', 'Machine Learning', 'SQL'],
    preferred: ['Docker', 'PowerBI', 'FastAPI'],
  },
  'Cloud Platform Associate': {
    mustHave: ['Python', 'Docker', 'SQL'],
    preferred: ['Kubernetes', 'TypeScript'],
  },
};

async function getStudentContext(userId) {
  const user = await queryOne('SELECT * FROM users WHERE id = $1', [userId]);
  const student = await queryOne('SELECT * FROM student_profiles WHERE user_id = $1', [userId]);
  const college = student ? await queryOne('SELECT * FROM colleges WHERE id = $1', [student.college_id]) : null;
  return { user, student, college };
}

// S1. Student Dashboard + All Core Summaries
router.get('/dashboard', async (req, res) => {
  try {
    const { user, student, college } = await getStudentContext(req.user.id);
    if (!student) return res.status(404).json({ error: 'Student profile not found.' });

    const skills = await queryAll('SELECT * FROM skills WHERE student_id = $1 ORDER BY id DESC', [student.id]);
    const tasks = await queryAll('SELECT * FROM learning_tasks WHERE student_id = $1 ORDER BY id DESC', [student.id]);
    const evidence = await queryAll('SELECT * FROM evidence_items WHERE student_id = $1 ORDER BY id DESC', [student.id]);
    const drives = await queryAll(
      `SELECT d.*, p.min_cgpa, p.max_backlogs, p.allowed_branches_json, p.min_verified_skills, p.version AS policy_version
       FROM drives d
       LEFT JOIN eligibility_policies p ON p.id = d.eligibility_policy_id
       WHERE d.college_id = $1 AND d.status = 'approved'
       ORDER BY d.drive_date ASC`,
      [student.college_id]
    );
    const applications = await queryAll(
      `SELECT da.*, d.company_name, d.role_title, d.drive_date, d.room, d.package_lpa
       FROM drive_applications da
       JOIN drives d ON d.id = da.drive_id
       WHERE da.student_id = $1 ORDER BY da.id DESC`,
      [student.id]
    );
    const appeals = await queryAll('SELECT * FROM appeals WHERE student_id = $1 ORDER BY id DESC', [student.id]);
    const mockAttempts = await queryAll('SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC', [student.id]);
    const mockDrives = await queryAll('SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC', [student.college_id]);
    const mockRegs = await queryAll('SELECT mock_drive_id FROM mock_registrations WHERE student_id = $1', [student.id]);
    const regSet = new Set(mockRegs.map((r) => r.mock_drive_id));

    const verifiedCount = skills.filter((s) => s.state === 'Verified').length;
    const expiredSkills = skills.filter((s) => s.state === 'Expired');
    const targetRoles = safeJsonParse(student.target_roles_json, ['Backend Developer']);

    res.json({
      user: { id: user.id, name: user.name, email: user.email, department: user.department },
      college,
      profile: {
        ...student,
        targetRoles,
        generatedResume: safeJsonParse(student.generated_resume_json, null),
        consent: safeJsonParse(student.consent_json, {}),
      },
      summary: {
        verifiedSkillsCount: verifiedCount,
        totalSkillsCount: skills.length,
        openGapsCount: tasks.filter((t) => t.status !== 'completed').length,
        pendingAppealsCount: appeals.filter((a) => a.status === 'open').length,
        expiringSkillsCount: expiredSkills.length,
        nextDeadline: tasks.find((t) => t.status === 'pending')?.due_date || drives[0]?.drive_date || '2026-12-18',
      },
      skills,
      tasks,
      evidence: evidence.map((e) => ({
        ...e,
        linkedSkills: safeJsonParse(e.linked_skills_json, []),
        githubAnalysis: safeJsonParse(e.github_analysis_json, null),
      })),
      drives: drives.map((d) => ({
        ...d,
        mustHaveSkills: safeJsonParse(d.must_have_skills_json, []),
        preferredSkills: safeJsonParse(d.preferred_skills_json, []),
      })),
      recentInterviews: applications.filter((a) => ['Interviewing', 'Shortlisted', 'Offered', 'Joined'].includes(a.stage)),
      applications: applications.map((a) => ({
        ...a,
        ruleResults: safeJsonParse(a.rule_results_json, []),
      })),
      appeals,
      mockAttempts: mockAttempts.map((m) => ({
        ...m,
        weakTopics: safeJsonParse(m.weak_topics_json, []),
        reasonCodes: safeJsonParse(m.reason_codes_json, []),
      })),
      mockDrivesCount: mockDrives.length,
      mockDrives: mockDrives.map((d) => ({
        id: d.id,
        title: d.title,
        target_role: d.target_role,
        roundsCount: d.rounds_count || 3,
        roundsConfig: safeJsonParse(d.rounds_config_json, ['Aptitude', 'Machine Test', 'Interview']),
        scheduledDate: d.scheduled_date || '2026-12-20',
        isRegistered: regSet.has(d.id),
      })),
      roleCatalog: ROLE_REQUIREMENTS,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S2. Update Profile
router.put('/profile', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const { cgpa, backlogs, branch, batchYear, targetRoles, githubUsername, githubProjectUrl, leetcodeUsername, leetcodeSolved } =
      req.body;

    await query(
      `UPDATE student_profiles
       SET cgpa = COALESCE($1, cgpa),
           backlogs = COALESCE($2, backlogs),
           branch = COALESCE($3, branch),
           batch_year = COALESCE($4, batch_year),
           target_roles_json = COALESCE($5, target_roles_json),
           github_username = COALESCE($6, github_username),
           github_project_url = COALESCE($7, github_project_url),
           github_connected = CASE WHEN COALESCE($6, github_username, '') <> '' OR COALESCE($7, github_project_url, '') <> '' THEN TRUE ELSE github_connected END,
           leetcode_username = COALESCE($8, leetcode_username),
           leetcode_solved = COALESCE($9, leetcode_solved)
       WHERE id = $10`,
      [
        cgpa !== undefined ? Number(cgpa) : null,
        backlogs !== undefined ? Number(backlogs) : null,
        branch || null,
        batchYear || null,
        targetRoles ? JSON.stringify(targetRoles) : null,
        githubUsername !== undefined ? githubUsername : null,
        githubProjectUrl !== undefined ? githubProjectUrl : null,
        leetcodeUsername !== undefined ? leetcodeUsername : null,
        leetcodeSolved !== undefined ? Number(leetcodeSolved) : null,
        student.id,
      ]
    );

    await logAudit({
      collegeId: student.college_id,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: 'student',
      action: 'STUDENT_PROFILE_UPDATED',
      targetType: 'student',
      targetId: String(student.id),
    });

    res.json({ message: 'Profile updated successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S2. Upload Student Resume (PDF or TXT)
router.post('/resume/upload', upload.single('resume'), async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    let extractedText = (req.body.resumeText || '').trim();
    let fileUrl = student.resume_file_url;

    if (req.file) {
      fileUrl = `/uploads/${req.file.filename}`;
      try {
        if (req.file.mimetype === 'application/pdf' || req.file.originalname.toLowerCase().endsWith('.pdf')) {
          const pdfParse = (await import('pdf-parse')).default;
          const parsed = await pdfParse(fs.readFileSync(req.file.path));
          extractedText = (parsed.text || extractedText || `Uploaded PDF: ${req.file.originalname}`).slice(0, 12000);
        } else {
          extractedText = fs.readFileSync(req.file.path, 'utf-8').slice(0, 12000);
        }
      } catch {
        extractedText = extractedText || `Uploaded resume file: ${req.file.originalname}`;
      }
    }

    await query('UPDATE student_profiles SET resume_text = $1, resume_file_url = $2 WHERE id = $3', [
      extractedText,
      fileUrl,
      student.id,
    ]);

    await query(
      `INSERT INTO evidence_items (student_id, college_id, type, title, file_url, status, ai_suggestion)
       VALUES ($1,$2,'resume','Uploaded Student Resume',$3,'Pending','Uploaded resume ready for Groq enhancement')`,
      [student.id, student.college_id, fileUrl]
    );

    res.json({ message: 'Resume uploaded and saved.', resumeText: extractedText, fileUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S2. Generate Resume via Groq Resume API (GROQ_RESUME_API_KEY)
router.post('/resume/generate', async (req, res) => {
  try {
    const { user, student, college } = await getStudentContext(req.user.id);
    const skills = await queryAll('SELECT * FROM skills WHERE student_id = $1', [student.id]);
    const evidence = await queryAll('SELECT * FROM evidence_items WHERE student_id = $1', [student.id]);

    const result = await generateResumeWithGroq({
      student: { ...student, collegeName: college?.name },
      user,
      skills,
      evidence,
      draftResumeText: req.body.draftResumeText || student.resume_text,
      targetRole: req.body.targetRole,
    });

    await query('UPDATE student_profiles SET generated_resume_json = $1 WHERE id = $2', [
      JSON.stringify(result.resume),
      student.id,
    ]);

    await logAudit({
      collegeId: student.college_id,
      actorId: user.id,
      actorName: user.name,
      actorRole: 'student',
      action: 'GROQ_RESUME_GENERATED',
      targetType: 'student',
      targetId: String(student.id),
      details: { provider: result.provider, atsScore: result.resume.atsScore },
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S2. Download Generated Resume as Real PDF
router.get('/resume/pdf', async (req, res) => {
  try {
    const { user, student, college } = await getStudentContext(req.user.id);
    let resume = safeJsonParse(student.generated_resume_json, null);
    if (!resume || !resume.summary) {
      const skills = await queryAll('SELECT * FROM skills WHERE student_id = $1', [student.id]);
      const evidence = await queryAll('SELECT * FROM evidence_items WHERE student_id = $1', [student.id]);
      const gen = await generateResumeWithGroq({
        student: { ...student, collegeName: college?.name },
        user,
        skills,
        evidence,
        draftResumeText: student.resume_text,
      });
      resume = gen.resume;
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${user.name.replace(/\s+/g, '_')}_CampusProof_Resume.pdf"`);

    const doc = new PDFDocument({ margin: 45 });
    doc.pipe(res);

    doc.fontSize(20).fillColor('#1e1b4b').text(user.name, { bold: true });
    doc.fontSize(10).fillColor('#475569').text(`${user.email} | ${college?.name || 'CampusProof IQ'} | Branch: ${student.branch} | CGPA: ${student.cgpa}`);
    if (student.github_username) doc.text(`GitHub: https://github.com/${student.github_username} | LeetCode Solved: ${student.leetcode_solved || 0}`);
    doc.moveDown(0.6);

    doc.fontSize(12).fillColor('#4338ca').text(resume.headline || 'Evidence-Verified Candidate');
    doc.moveDown(0.4);
    doc.fontSize(10).fillColor('#0f172a').text(resume.summary || '');
    doc.moveDown(0.8);

    doc.fontSize(12).fillColor('#1e1b4b').text('VERIFIED SKILLS (EVIDENCE-GATED)');
    doc.fontSize(10).fillColor('#0f172a').text((resume.verifiedSkills || []).join('  •  ') || 'Pending verification');
    doc.moveDown(0.6);

    if (resume.additionalSkills?.length) {
      doc.fontSize(11).fillColor('#1e1b4b').text('ADDITIONAL SKILLS');
      doc.fontSize(10).fillColor('#334155').text(resume.additionalSkills.join('  •  '));
      doc.moveDown(0.6);
    }

    doc.fontSize(12).fillColor('#1e1b4b').text('VERIFIED PROJECTS');
    for (const proj of resume.projects || []) {
      doc.fontSize(11).fillColor('#0f172a').text(`${proj.title} [${proj.verificationBadge || 'Verified'}]`);
      doc.fontSize(9).fillColor('#475569').text(`Stack: ${(proj.techStack || []).join(', ')}`);
      for (const h of proj.highlights || []) {
        doc.fontSize(10).fillColor('#1e293b').text(`• ${h}`);
      }
      doc.moveDown(0.4);
    }

    doc.moveDown(0.4);
    doc.fontSize(12).fillColor('#1e1b4b').text('EDUCATION');
    doc.fontSize(10).fillColor('#0f172a').text(`${resume.education?.degree || student.branch} — ${resume.education?.institution || college?.name}`);
    doc.text(`CGPA: ${resume.education?.cgpa || student.cgpa} | Batch: ${resume.education?.batch || student.batch_year}`);

    doc.moveDown(0.8);
    doc.fontSize(8).fillColor('#64748b').text('Generated by CampusProof IQ & Groq Resume Architect — Every verified skill is backed by auditable evidence.');
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S3 & S11. Evidence Centre, Certificate/Resume/Document Upload & GitHub Repo Submission
router.post('/evidence', upload.single('file'), async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const { type, title, sourceUrl, qrCodeRef, linkedSkills = [], ndaDeclared = false } = req.body;
    if (!type || !title) return res.status(400).json({ error: 'Evidence type and title are required.' });

    let parsedSkills = [];
    if (Array.isArray(linkedSkills)) {
      parsedSkills = linkedSkills;
    } else if (typeof linkedSkills === 'string' && linkedSkills.trim()) {
      const jsonTry = safeJsonParse(linkedSkills, null);
      parsedSkills = Array.isArray(jsonTry)
        ? jsonTry
        : linkedSkills
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
    }

    let githubAnalysis = null;
    let finalSkills = parsedSkills;
    const fileUrl = req.file ? `/uploads/${req.file.filename}` : null;
    let aiSuggestion = req.file
      ? `Uploaded file "${req.file.originalname}" (${Math.max(1, Math.round(req.file.size / 1024))} KB); awaiting College Admin / T&P verification.`
      : 'Submitted by student; awaiting T&P / Mentor verification.';

    if (type === 'resume' && req.file) {
      let extractedText = student.resume_text || '';
      try {
        if (req.file.mimetype === 'application/pdf' || req.file.originalname.toLowerCase().endsWith('.pdf')) {
          const pdfParse = (await import('pdf-parse')).default;
          const parsed = await pdfParse(fs.readFileSync(req.file.path));
          extractedText = (parsed.text || extractedText || `Uploaded PDF: ${req.file.originalname}`).slice(0, 12000);
        } else if (req.file.mimetype.startsWith('text/')) {
          extractedText = fs.readFileSync(req.file.path, 'utf-8').slice(0, 12000);
        }
      } catch {}
      await query('UPDATE student_profiles SET resume_file_url = $1, resume_text = $2 WHERE id = $3', [
        fileUrl,
        extractedText,
        student.id,
      ]);
    }

    if (type === 'github_repo' && sourceUrl) {
      githubAnalysis = await analyzeGitHubRepository(sourceUrl, student.github_username || req.user.name);
      if (!finalSkills.length && githubAnalysis.mappedSkills?.length) {
        finalSkills = githubAnalysis.mappedSkills;
      }
      aiSuggestion = `AI Profiler: ${githubAnalysis.totalMembers} contributor(s), top main committer @${githubAnalysis.topMainBranchCommitter?.username}. Recommended action: Verify linked languages.`;
      await query(
        'UPDATE student_profiles SET github_connected = TRUE, github_project_url = COALESCE(github_project_url, $1) WHERE id = $2',
        [sourceUrl, student.id]
      );
    }

    const evRes = await query(
      `INSERT INTO evidence_items
       (student_id, college_id, type, title, source_url, qr_code_ref, file_url, linked_skills_json, status, ai_suggestion, nda_declared, github_analysis_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Pending',$9,$10,$11) RETURNING id`,
      [
        student.id,
        student.college_id,
        type,
        title,
        sourceUrl || null,
        qrCodeRef || null,
        fileUrl,
        JSON.stringify(finalSkills),
        aiSuggestion,
        ndaDeclared === true || ndaDeclared === 'true',
        JSON.stringify(githubAnalysis || {}),
      ]
    );

    // Link skills as Evidence-linked if not already Verified
    for (const skillName of finalSkills) {
      const existingSkill = await queryOne(
        'SELECT * FROM skills WHERE student_id = $1 AND LOWER(name) = LOWER($2)',
        [student.id, skillName]
      );
      if (!existingSkill) {
        await query(
          `INSERT INTO skills (student_id, college_id, name, state, source, confidence, evidence_summary, explanation)
           VALUES ($1,$2,$3,'Evidence-linked',$4,74,$5,'Evidence submitted; awaiting officer or mentor verification.')`,
          [student.id, student.college_id, skillName, type, `Linked to ${title}`]
        );
      } else if (existingSkill.state === 'Claimed' || existingSkill.state === 'Expired') {
        await query(
          `UPDATE skills SET state = 'Evidence-linked', source = $1, evidence_summary = $2 WHERE id = $3`,
          [type, `Fresh evidence submitted: ${title}`, existingSkill.id]
        );
      }
    }

    await logAudit({
      collegeId: student.college_id,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: 'student',
      action: 'EVIDENCE_SUBMITTED',
      targetType: 'evidence',
      targetId: String(evRes.rows[0].id),
      details: { type, title, sourceUrl },
    });

    res.status(201).json({ id: evRes.rows[0].id, fileUrl, githubAnalysis, message: 'Document / evidence uploaded and sent for verification.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S4. Add Claimed Skill or Request Re-verification
router.post('/skills', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const { name, taxonomyCode = 'ESCO-ICT-2510' } = req.body;
    if (!name) return res.status(400).json({ error: 'Skill name is required.' });

    const r = await query(
      `INSERT INTO skills (student_id, college_id, name, taxonomy_code, state, source, confidence, explanation)
       VALUES ($1,$2,$3,$4,'Claimed','Self-declared',40,'Claimed by student. Attach GitHub, test, or mentor proof to verify.') RETURNING *`,
      [student.id, student.college_id, name.trim(), taxonomyCode]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/skills/:id/reverify', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    await query(
      `UPDATE skills SET state = 'Evidence-linked', explanation = 'Re-verification requested by student.' WHERE id = $1 AND student_id = $2`,
      [Number(req.params.id), student.id]
    );
    await query(
      `INSERT INTO mentor_requests (student_id, college_id, request_type, title, status)
       VALUES ($1,$2,'attestation','Skill Re-Verification Request #' || $3,'pending')`,
      [student.id, student.college_id, req.params.id]
    );
    res.json({ message: 'Re-verification request queued for Mentor/T&P review.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S5 & S6. Learning Path Generation & Submission
router.post('/learning-path/generate', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const { targetRole = 'Backend Developer' } = req.body;
    const reqs = ROLE_REQUIREMENTS[targetRole] || ROLE_REQUIREMENTS['Backend Developer'];
    const skills = await queryAll('SELECT * FROM skills WHERE student_id = $1', [student.id]);
    const verifiedNames = new Set(skills.filter((s) => s.state === 'Verified').map((s) => s.name.toLowerCase()));

    const gaps = [...reqs.mustHave, ...reqs.preferred].filter((s) => !verifiedNames.has(s.toLowerCase()));
    const created = [];
    for (const gapSkill of gaps.slice(0, 3)) {
      const exists = await queryOne(
        `SELECT id FROM learning_tasks WHERE student_id = $1 AND LOWER(skill_name) = LOWER($2) AND status = 'pending'`,
        [student.id, gapSkill]
      );
      if (!exists) {
        const ins = await query(
          `INSERT INTO learning_tasks (student_id, college_id, skill_name, title, description, task_type, due_date, status)
           VALUES ($1,$2,$3,$4,$5,'mini_project','2026-12-29','pending') RETURNING *`,
          [
            student.id,
            student.college_id,
            gapSkill,
            `Build & Push Verified ${gapSkill} Proof Module`,
            `Create a focused project or assessment artifact demonstrating ${gapSkill} for ${targetRole} and submit the repo/link.`,
          ]
        );
        created.push(ins.rows[0]);
      }
    }
    res.json({ message: `Generated ${created.length} evidence-producing task(s) for ${targetRole}.`, created });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/learning-path/:id/submit', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const { submissionUrl, submissionNote } = req.body;
    await query(
      `UPDATE learning_tasks SET status = 'submitted', submission_url = $1, submission_note = $2 WHERE id = $3 AND student_id = $4`,
      [submissionUrl || '', submissionNote || '', Number(req.params.id), student.id]
    );
    res.json({ message: 'Task submitted for mentor/T&P review.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S7 & S8. Mock Drives, Registration & Attempt Submission
router.get('/mock-drives', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const drives = await queryAll('SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC', [student.college_id]);
    const regs = await queryAll('SELECT * FROM mock_registrations WHERE college_id = $1', [student.college_id]);
    const attempts = await queryAll('SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC', [student.id]);
    res.json({
      mockDrives: drives.map((d) => {
        const driveRegs = regs.filter((r) => r.mock_drive_id === d.id);
        return {
          ...d,
          roundsCount: d.rounds_count || 3,
          roundsConfig: safeJsonParse(d.rounds_config_json, ['Aptitude', 'Machine Test', 'Interview']),
          scheduledDate: d.scheduled_date || '2026-12-20',
          isRegistered: driveRegs.some((r) => r.student_id === student.id),
          registeredCount: driveRegs.length,
          aptitudeQuestions: safeJsonParse(d.aptitude_questions_json, []),
          machineQuestions: safeJsonParse(d.machine_questions_json, []),
          interviewQuestions: safeJsonParse(d.interview_questions_json, []),
        };
      }),
      attempts: attempts.map((a) => ({
        ...a,
        weakTopics: safeJsonParse(a.weak_topics_json, []),
        reasonCodes: safeJsonParse(a.reason_codes_json, []),
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/mock-drives/:id/register', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const mockDriveId = Number(req.params.id);
    const mockDrive = await queryOne('SELECT * FROM mock_drives WHERE id = $1 AND college_id = $2', [
      mockDriveId,
      student.college_id,
    ]);
    if (!mockDrive) {
      return res.status(404).json({ error: 'Mock drive not found for your college.' });
    }

    const existing = await queryOne(
      'SELECT id FROM mock_registrations WHERE mock_drive_id = $1 AND student_id = $2',
      [mockDriveId, student.id]
    );
    if (!existing) {
      await query(
        `INSERT INTO mock_registrations (mock_drive_id, student_id, college_id, status)
         VALUES ($1,$2,$3,'registered')`,
        [mockDriveId, student.id, student.college_id]
      );
      await logAudit({
        collegeId: student.college_id,
        actorId: req.user.id,
        actorName: req.user.name,
        actorRole: 'student',
        action: 'MOCK_DRIVE_REGISTERED',
        targetType: 'mock_drive',
        targetId: String(mockDriveId),
        details: { title: mockDrive.title },
      });
    }

    res.json({ registered: true, message: `Registered for "${mockDrive.title}" (${mockDrive.rounds_count || 3} rounds).` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/mock-drives/:id/submit', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const mockDrive = await queryOne('SELECT * FROM mock_drives WHERE id = $1', [Number(req.params.id)]);
    if (!mockDrive) return res.status(404).json({ error: 'Mock drive not found.' });

    const { aptitudeAnswers = {}, machineCode = '', interviewAnswers = [] } = req.body;
    const aptQuestions = safeJsonParse(mockDrive.aptitude_questions_json, []);

    let correct = 0;
    const weakTopics = new Set();
    const reasonCodes = [];

    aptQuestions.forEach((q, idx) => {
      if (Number(aptitudeAnswers[idx]) === Number(q.ans)) {
        correct += 1;
      } else {
        weakTopics.add(q.topic || 'Core Fundamentals');
        reasonCodes.push(`APT-Q${idx + 1}: Incorrect on ${q.topic || 'Concept'}`);
      }
    });

    const aptScore = aptQuestions.length ? Math.round((correct / aptQuestions.length) * 30) : 20;
    const machineScore = machineCode.trim().length > 40 ? 16 : machineCode.trim().length > 10 ? 11 : 6;
    if (machineScore < 14) {
      weakTopics.add('Coding / SQL Optimization');
      reasonCodes.push('MT-01: Solution lacked edge-case handling or full query logic');
    }

    const validInterviewCount = Array.isArray(interviewAnswers)
      ? interviewAnswers.filter((a) => String(a || '').trim().length > 20).length
      : 0;
    const interviewScore = Math.min(20, 8 + validInterviewCount * 4);
    if (interviewScore < 15) {
      weakTopics.add('Technical Articulation');
      reasonCodes.push('INT-02: Expand architectural reasoning with concrete metrics');
    }

    const attemptRes = await query(
      `INSERT INTO mock_attempts
       (mock_drive_id, student_id, college_id, target_role, aptitude_score, aptitude_total,
        machine_score, machine_total, interview_score, interview_total, status, weak_topics_json,
        reason_codes_json, answers_json, feedback)
       VALUES ($1,$2,$3,$4,$5,30,$6,20,$7,20,'Completed',$8,$9,$10,$11) RETURNING *`,
      [
        mockDrive.id,
        student.id,
        student.college_id,
        mockDrive.target_role,
        aptScore,
        machineScore,
        interviewScore,
        JSON.stringify([...weakTopics]),
        JSON.stringify(reasonCodes),
        JSON.stringify({ aptitudeAnswers, machineCode, interviewAnswers }),
        `Mock Drive completed: Aptitude ${aptScore}/30, Machine ${machineScore}/20, Interview ${interviewScore}/20.`,
      ]
    );

    res.status(201).json({ attempt: attemptRes.rows[0], weakTopics: [...weakTopics], reasonCodes });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S9. Register for Campus Drive (runs declarative rule-by-rule eligibility check)
router.post('/drives/:id/register', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const drive = await queryOne('SELECT * FROM drives WHERE id = $1 AND college_id = $2', [
      Number(req.params.id),
      student.college_id,
    ]);
    if (!drive) return res.status(404).json({ error: 'Drive not found.' });

    const policy = drive.eligibility_policy_id
      ? await queryOne('SELECT * FROM eligibility_policies WHERE id = $1', [drive.eligibility_policy_id])
      : null;

    const skills = await queryAll('SELECT * FROM skills WHERE student_id = $1', [student.id]);
    const verifiedSkills = skills.filter((s) => s.state === 'Verified').map((s) => s.name.toLowerCase());
    const mustHave = safeJsonParse(drive.must_have_skills_json, []);

    const ruleResults = [];
    if (policy) {
      const branches = safeJsonParse(policy.allowed_branches_json, []);
      ruleResults.push({ rule: `CGPA >= ${policy.min_cgpa}`, actual: String(student.cgpa), passed: student.cgpa >= policy.min_cgpa });
      ruleResults.push({ rule: `Backlogs <= ${policy.max_backlogs}`, actual: String(student.backlogs), passed: student.backlogs <= policy.max_backlogs });
      ruleResults.push({ rule: `Allowed Branch`, actual: student.branch, passed: !branches.length || branches.includes(student.branch) });
      ruleResults.push({ rule: `Verified Skills >= ${policy.min_verified_skills}`, actual: String(verifiedSkills.length), passed: verifiedSkills.length >= policy.min_verified_skills });
    }
    for (const reqSkill of mustHave) {
      const hasVerified = verifiedSkills.includes(reqSkill.toLowerCase());
      ruleResults.push({
        rule: `Must-Have: ${reqSkill} (Verified)`,
        actual: hasVerified ? 'Verified' : 'Missing / Unverified',
        passed: hasVerified,
      });
    }

    const eligible = ruleResults.every((r) => r.passed);
    const existing = await queryOne('SELECT id FROM drive_applications WHERE drive_id = $1 AND student_id = $2', [
      drive.id,
      student.id,
    ]);
    if (existing) {
      await query(
        `UPDATE drive_applications SET eligible = $1, rule_results_json = $2, policy_version = $3 WHERE id = $4`,
        [eligible, JSON.stringify(ruleResults), policy?.version || 'v1.0', existing.id]
      );
    } else {
      await query(
        `INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage)
         VALUES ($1,$2,$3,$4,$5,$6,'Registered')`,
        [drive.id, student.id, student.college_id, eligible, JSON.stringify(ruleResults), policy?.version || 'v1.0']
      );
    }

    res.json({ eligible, ruleResults, policyVersion: policy?.version || 'v1.0' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S10. Appeals
router.post('/appeals', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const { driveId, decisionRef, reason, supportingEvidenceUrl } = req.body;
    if (!reason) return res.status(400).json({ error: 'Appeal reason is required.' });

    const r = await query(
      `INSERT INTO appeals (student_id, college_id, drive_id, decision_ref, reason, supporting_evidence_url, status, deadline)
       VALUES ($1,$2,$3,$4,$5,$6,'open','2026-12-20') RETURNING *`,
      [student.id, student.college_id, driveId ? Number(driveId) : null, decisionRef || 'ELIG-APPEAL', reason, supportingEvidenceUrl || '']
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/appeals/:id', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    await query('DELETE FROM appeals WHERE id = $1 AND student_id = $2', [Number(req.params.id), student.id]);
    res.json({ message: 'Appeal withdrawn.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S11. Project NDA / Security Fix
router.put('/projects/:id/nda', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const { ndaDeclared, securityScanStatus } = req.body;
    await query(
      `UPDATE evidence_items SET nda_declared = COALESCE($1, nda_declared), security_scan_status = COALESCE($2, security_scan_status)
       WHERE id = $3 AND student_id = $4`,
      [ndaDeclared !== undefined ? Boolean(ndaDeclared) : null, securityScanStatus || null, Number(req.params.id), student.id]
    );
    res.json({ message: 'Project NDA & security status updated.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// S12. Privacy & Consent Centre (DPDP Act 2023)
router.put('/privacy', async (req, res) => {
  try {
    const { student } = await getStudentContext(req.user.id);
    const current = safeJsonParse(student.consent_json, {});
    const updated = { ...current, ...req.body, updatedAt: new Date().toISOString() };

    await query(
      `UPDATE student_profiles SET consent_json = $1, github_connected = COALESCE($2, github_connected) WHERE id = $3`,
      [JSON.stringify(updated), req.body.githubReadOnly !== undefined ? Boolean(req.body.githubReadOnly) : null, student.id]
    );

    await logAudit({
      collegeId: student.college_id,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: 'student',
      action: 'DPDP_CONSENT_UPDATED',
      targetType: 'student',
      targetId: String(student.id),
      details: updated,
    });

    res.json({ consent: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/privacy/export', async (req, res) => {
  try {
    const { user, student } = await getStudentContext(req.user.id);
    const skills = await queryAll('SELECT * FROM skills WHERE student_id = $1', [student.id]);
    const evidence = await queryAll('SELECT * FROM evidence_items WHERE student_id = $1', [student.id]);
    const auditLogs = await queryAll(
      `SELECT * FROM audit_logs WHERE college_id = $1 AND (actor_id = $2 OR target_id = $3) ORDER BY id DESC`,
      [student.college_id, user.id, String(student.id)]
    );
    res.json({ exportedAt: new Date().toISOString(), dpdpCompliance: 'India DPDP Act 2023 Data Principal Export', user, student, skills, evidence, auditLogs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
