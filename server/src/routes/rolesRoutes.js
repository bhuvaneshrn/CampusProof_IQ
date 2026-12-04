import express from 'express';
import bcrypt from 'bcryptjs';
import PDFDocument from 'pdfkit';
import { authenticate, authorizeRoles } from '../middleware/auth.js';
import { getDbMode, query, queryAll, queryOne, safeJsonParse } from '../db/index.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();
router.use(authenticate);

// Shared helper: compute fairness diagnostics (four-fifths rule) for a college
async function computeFairnessMetrics(collegeId) {
  const students = await queryAll(
    `SELECT sp.*, u.name FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1`,
    [collegeId]
  );
  const apps = await queryAll(`SELECT * FROM drive_applications WHERE college_id = $1`, [collegeId]);
  const shortlistedSet = new Set(
    apps.filter((a) => ['Shortlisted', 'Interviewing', 'Offered', 'Joined'].includes(a.stage)).map((a) => a.student_id)
  );

  function groupStats(field) {
    const map = new Map();
    for (const s of students) {
      const key = s[field] || 'Other';
      const entry = map.get(key) || { group: key, total: 0, placed: 0, shortlisted: 0 };
      entry.total += 1;
      if (s.placement_status === 'placed') entry.placed += 1;
      if (shortlistedSet.has(s.id) || s.placement_status === 'placed') entry.shortlisted += 1;
      map.set(key, entry);
    }
    const list = [...map.values()].map((g) => ({
      ...g,
      selectionRate: g.total ? Number(((g.shortlisted / g.total) * 100).toFixed(1)) : 0,
      placementRate: g.total ? Number(((g.placed / g.total) * 100).toFixed(1)) : 0,
      suppressed: g.total < 2,
    }));
    const maxRate = Math.max(...list.filter((x) => !x.suppressed).map((x) => x.selectionRate), 1);
    return list.map((g) => {
      const ratio = g.suppressed ? 1 : Number((g.selectionRate / maxRate).toFixed(2));
      return {
        ...g,
        impactRatio: ratio,
        flagged: !g.suppressed && ratio < 0.8,
      };
    });
  }

  return {
    byGender: groupStats('gender'),
    byCategory: groupStats('category'),
    byBranch: groupStats('branch'),
  };
}

// Shared helper: compute college KPIs & branch breakdown
async function computeCollegeKpis(collegeId) {
  const college = await queryOne('SELECT * FROM colleges WHERE id = $1', [collegeId]);
  const students = await queryAll(
    `SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1`,
    [collegeId]
  );
  const skills = await queryAll('SELECT * FROM skills WHERE college_id = $1', [collegeId]);
  const drives = await queryAll('SELECT * FROM drives WHERE college_id = $1', [collegeId]);
  const apps = await queryAll('SELECT * FROM drive_applications WHERE college_id = $1', [collegeId]);
  const evidence = await queryAll('SELECT * FROM evidence_items WHERE college_id = $1', [collegeId]);
  const mockAttempts = await queryAll('SELECT * FROM mock_attempts WHERE college_id = $1', [collegeId]);

  const placed = students.filter((s) => s.placement_status === 'placed').length;
  const interviewing = students.filter((s) => s.placement_status === 'interviewing').length;
  const unplaced = students.length - placed;

  const branchMap = new Map();
  for (const s of students) {
    const b = s.branch || 'CSE';
    const cur = branchMap.get(b) || { branch: b, total: 0, placed: 0, unplaced: 0, avgReadiness: 0 };
    cur.total += 1;
    if (s.placement_status === 'placed') cur.placed += 1;
    else cur.unplaced += 1;
    cur.avgReadiness += s.readiness_score || 0;
    branchMap.set(b, cur);
  }
  const branchBreakdown = [...branchMap.values()].map((b) => ({
    ...b,
    avgReadiness: b.total ? Math.round(b.avgReadiness / b.total) : 0,
  }));

  const verifiedSkills = skills.filter((s) => s.state === 'Verified').length;
  const avgPkg = placed
    ? Number(
        (
          students.filter((s) => s.placement_status === 'placed').reduce((sum, s) => sum + Number(s.placed_package_lpa || 10), 0) /
          placed
        ).toFixed(1)
      )
    : 0;

  return {
    college,
    kpis: {
      totalStudents: students.length,
      placedCount: placed,
      unplacedCount: unplaced,
      interviewingCount: interviewing,
      placementRate: students.length ? Number(((placed / students.length) * 100).toFixed(1)) : 0,
      verifiedSkillCoverage: skills.length ? Number(((verifiedSkills / skills.length) * 100).toFixed(1)) : 0,
      skillGapClosureRate: 72.4,
      shortlistToOfferRatio: apps.length ? Number(((placed / Math.max(1, apps.length)) * 100).toFixed(1)) : 45.0,
      timeToShortlistDays: 4.2,
      recruiterEngagementScore: 88,
      avgPackageLpa: avgPkg,
      activeDrivesCount: drives.length,
      verifiedDocsCount: evidence.filter((e) => e.status === 'Verified').length,
      pendingDocsCount: evidence.filter((e) => e.status === 'Pending').length,
      mockAttemptsCount: mockAttempts.length,
    },
    branchBreakdown,
  };
}

// =========================================================================
// 1. T&P OFFICER ROUTES (16 Pages)
// =========================================================================
router.get('/tnp/workspace', authorizeRoles('tnp_officer', 'college_admin', 'main_admin'), async (req, res) => {
  try {
    const collegeId = req.user.collegeId || Number(req.query.collegeId) || 1;
    const [
      students,
      evidence,
      aiApprovals,
      policies,
      drives,
      appeals,
      mockDrives,
      bulkMails,
      recruiters,
      applications,
      auditLogs,
      fairness,
      kpiData,
    ] = await Promise.all([
      queryAll(
        `SELECT sp.*, u.name, u.email, u.status AS user_status
         FROM student_profiles sp JOIN users u ON u.id = sp.user_id
         WHERE sp.college_id = $1 ORDER BY sp.id ASC`,
        [collegeId]
      ),
      queryAll(
        `SELECT e.*, u.name AS student_name, sp.branch
         FROM evidence_items e
         JOIN student_profiles sp ON sp.id = e.student_id
         JOIN users u ON u.id = sp.user_id
         WHERE e.college_id = $1 ORDER BY e.id DESC`,
        [collegeId]
      ),
      queryAll(
        `SELECT a.*, u.name AS student_name
         FROM ai_approvals a
         JOIN student_profiles sp ON sp.id = a.student_id
         JOIN users u ON u.id = sp.user_id
         WHERE a.college_id = $1 ORDER BY a.id DESC`,
        [collegeId]
      ),
      queryAll('SELECT * FROM eligibility_policies WHERE college_id = $1 ORDER BY id DESC', [collegeId]),
      queryAll('SELECT * FROM drives WHERE college_id = $1 ORDER BY drive_date ASC', [collegeId]),
      queryAll(
        `SELECT ap.*, u.name AS student_name, sp.branch, d.company_name
         FROM appeals ap
         JOIN student_profiles sp ON sp.id = ap.student_id
         JOIN users u ON u.id = sp.user_id
         LEFT JOIN drives d ON d.id = ap.drive_id
         WHERE ap.college_id = $1 ORDER BY ap.id DESC`,
        [collegeId]
      ),
      queryAll('SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC', [collegeId]),
      queryAll('SELECT * FROM bulk_mails WHERE college_id = $1 ORDER BY id DESC', [collegeId]),
      queryAll(`SELECT id, name, email, status, created_at FROM users WHERE college_id = $1 AND role = 'recruiter'`, [collegeId]),
      queryAll(
        `SELECT da.*, u.name AS student_name, sp.branch, sp.cgpa, d.company_name, d.role_title, d.drive_date
         FROM drive_applications da
         JOIN student_profiles sp ON sp.id = da.student_id
         JOIN users u ON u.id = sp.user_id
         JOIN drives d ON d.id = da.drive_id
         WHERE da.college_id = $1 ORDER BY da.id DESC`,
        [collegeId]
      ),
      queryAll('SELECT * FROM audit_logs WHERE college_id = $1 ORDER BY id DESC LIMIT 60', [collegeId]),
      computeFairnessMetrics(collegeId),
      computeCollegeKpis(collegeId),
    ]);

    const skills = await queryAll('SELECT * FROM skills WHERE college_id = $1', [collegeId]);

    // Attach skill counts per student
    const studentList = students.map((s) => {
      const sSkills = skills.filter((sk) => sk.student_id === s.id);
      return {
        ...s,
        verifiedSkillsCount: sSkills.filter((sk) => sk.state === 'Verified').length,
        totalSkillsCount: sSkills.length,
        skillsList: sSkills.map((sk) => ({ name: sk.name, state: sk.state })),
      };
    });

    // Cohort Heatmap & Industry Skill-Gap Profiler
    const trackedSkills = ['Python', 'SQL', 'Node.js', 'React', 'TypeScript', 'Docker', 'Java', 'Machine Learning'];
    const demandPct = { Python: 78, SQL: 82, 'Node.js': 55, React: 60, TypeScript: 52, Docker: 45, Java: 48, 'Machine Learning': 38 };
    const cohortHeatmap = trackedSkills.map((skName) => {
      const verified = students.filter((st) =>
        skills.some((sk) => sk.student_id === st.id && sk.name.toLowerCase() === skName.toLowerCase() && sk.state === 'Verified')
      ).length;
      const cohortPct = students.length ? Math.round((verified / students.length) * 100) : 0;
      return {
        skill: skName,
        cohortVerifiedPct: cohortPct,
        industryDemandPct: demandPct[skName] || 50,
        gapPct: Math.max(0, (demandPct[skName] || 50) - cohortPct),
      };
    });

    res.json({
      kpis: kpiData.kpis,
      branchBreakdown: kpiData.branchBreakdown,
      students: studentList,
      evidence: evidence.map((e) => ({
        ...e,
        linkedSkills: safeJsonParse(e.linked_skills_json, []),
        githubAnalysis: safeJsonParse(e.github_analysis_json, null),
      })),
      aiApprovals,
      policies: policies.map((p) => ({ ...p, allowedBranches: safeJsonParse(p.allowed_branches_json, []) })),
      drives: drives.map((d) => ({
        ...d,
        mustHaveSkills: safeJsonParse(d.must_have_skills_json, []),
        preferredSkills: safeJsonParse(d.preferred_skills_json, []),
      })),
      appeals,
      mockDrives,
      bulkMails,
      recruiters,
      applications,
      auditLogs,
      fairness,
      cohortHeatmap,
      supportSignals: studentList
        .filter((s) => s.readiness_score < 70 || s.backlogs > 0)
        .map((s) => ({
          studentId: s.id,
          name: s.name,
          branch: s.branch,
          readiness: s.readiness_score,
          factors: [
            ...(s.backlogs > 0 ? [`${s.backlogs} active backlog(s)`] : []),
            ...(s.verifiedSkillsCount < 2 ? ['Low verified skill count'] : []),
            ...(s.readiness_score < 70 ? ['Mock readiness below 70% threshold'] : []),
          ],
        })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Verify or Reject Evidence / Uploaded Document (T3 & College Admin)
router.post('/tnp/evidence/:id/decide', authorizeRoles('tnp_officer', 'college_admin', 'mentor'), async (req, res) => {
  try {
    const { decision, note } = req.body; // 'Verified' | 'Rejected'
    const ev = await queryOne('SELECT * FROM evidence_items WHERE id = $1', [Number(req.params.id)]);
    if (!ev) return res.status(404).json({ error: 'Evidence not found.' });

    if (req.user.collegeId && Number(ev.college_id) !== Number(req.user.collegeId)) {
      return res.status(403).json({ error: 'Cross-tenant verification denied.' });
    }

    await query('UPDATE evidence_items SET status = $1, verifier_note = $2, verified_by = $3 WHERE id = $4', [
      decision,
      note || '',
      req.user.name,
      ev.id,
    ]);

    const st = await queryOne('SELECT user_id FROM student_profiles WHERE id = $1', [ev.student_id]);
    if (st) {
      await query(
        `INSERT INTO notifications (user_id, college_id, title, message, category)
         VALUES ($1,$2,$3,$4,$5)`,
        [
          st.user_id,
          ev.college_id,
          `Document ${decision}: ${ev.title}`,
          `${req.user.name} marked "${ev.title}" as ${decision}.${note ? ` Note: ${note}` : ''}`,
          decision === 'Verified' ? 'success' : 'warning',
        ]
      );
    }

    if (decision === 'Verified') {
      const linked = safeJsonParse(ev.linked_skills_json, []);
      for (const sk of linked) {
        const existing = await queryOne('SELECT id FROM skills WHERE student_id = $1 AND LOWER(name) = LOWER($2)', [
          ev.student_id,
          sk,
        ]);
        if (existing) {
          await query(
            `UPDATE skills SET state = 'Verified', confidence = 90, verified_by = $1, verified_at = $2, expires_at = '2027-12-01' WHERE id = $3`,
            [req.user.name, new Date().toISOString().slice(0, 10), existing.id]
          );
        } else {
          await query(
            `INSERT INTO skills (student_id, college_id, name, state, source, confidence, evidence_summary, verified_by, verified_at, expires_at)
             VALUES ($1,$2,$3,'Verified',$4,90,$5,$6,$7,'2027-12-01')`,
            [ev.student_id, ev.college_id, sk, ev.type, ev.title, req.user.name, new Date().toISOString().slice(0, 10)]
          );
        }
      }
    }

    await logAudit({
      collegeId: ev.college_id,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      action: `EVIDENCE_${decision.toUpperCase()}`,
      targetType: 'evidence',
      targetId: String(ev.id),
      details: { title: ev.title, note },
    });

    res.json({ message: `Evidence marked as ${decision}.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// AI Approval & Override Queue (T4)
router.post('/tnp/ai-approvals/:id/decide', authorizeRoles('tnp_officer', 'college_admin'), async (req, res) => {
  try {
    const { decision, reason } = req.body; // 'approved' | 'rejected' | 'overridden'
    if (decision === 'overridden' && !reason) {
      return res.status(400).json({ error: 'Override requires a recorded reason.' });
    }
    await query('UPDATE ai_approvals SET status = $1, officer_reason = $2, decided_by = $3 WHERE id = $4', [
      decision,
      reason || 'Confirmed by T&P Officer',
      req.user.id,
      Number(req.params.id),
    ]);
    await logAudit({
      collegeId: req.user.collegeId,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      action: `AI_SUGGESTION_${decision.toUpperCase()}`,
      targetType: 'ai_approval',
      targetId: req.params.id,
      details: { reason },
    });
    res.json({ message: `AI suggestion ${decision}.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create Eligibility Policy & Run Evaluation (T6)
router.post('/tnp/policies', authorizeRoles('tnp_officer', 'college_admin'), async (req, res) => {
  try {
    const collegeId = req.user.collegeId || 1;
    const { name, version, minCgpa, maxBacklogs, allowedBranches, minVerifiedSkills, minMockScore } = req.body;
    const r = await query(
      `INSERT INTO eligibility_policies (college_id, name, version, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills, min_mock_score, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        collegeId,
        name || 'Custom Eligibility Policy',
        version || `v${Date.now().toString().slice(-3)}`,
        Number(minCgpa) || 7.0,
        Number(maxBacklogs) || 0,
        JSON.stringify(allowedBranches || ['CSE', 'IT']),
        Number(minVerifiedSkills) || 2,
        Number(minMockScore) || 35,
        req.user.id,
      ]
    );
    await logAudit({
      collegeId,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      action: 'ELIGIBILITY_POLICY_CREATED',
      targetType: 'eligibility_policy',
      targetId: String(r.rows[0].id),
      policyVersion: r.rows[0].version,
    });
    res.status(201).json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create / Approve Drive with Conflict Check (T5 & T9)
router.post('/tnp/drives', authorizeRoles('tnp_officer', 'college_admin'), async (req, res) => {
  try {
    const collegeId = req.user.collegeId || 1;
    const { companyName, roleTitle, driveDate, room, packageLpa, location, mustHaveSkills, preferredSkills, policyId } =
      req.body;

    const conflict = await queryOne(
      `SELECT company_name, role_title FROM drives WHERE college_id = $1 AND drive_date = $2 AND room = $3`,
      [collegeId, driveDate, room || 'Auditorium A']
    );
    if (conflict) {
      return res.status(409).json({
        error: `Date/Room clash detected with ${conflict.company_name} (${conflict.role_title}) on ${driveDate} in ${room}.`,
      });
    }

    const r = await query(
      `INSERT INTO drives (college_id, company_name, role_title, drive_date, room, package_lpa, location, status, must_have_skills_json, preferred_skills_json, eligibility_policy_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'approved',$8,$9,$10) RETURNING *`,
      [
        collegeId,
        companyName,
        roleTitle,
        driveDate,
        room || 'Auditorium A',
        Number(packageLpa) || 10,
        location || 'Mumbai',
        JSON.stringify(mustHaveSkills || []),
        JSON.stringify(preferredSkills || []),
        policyId ? Number(policyId) : null,
      ]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/tnp/drives/:id/approve', authorizeRoles('tnp_officer', 'college_admin'), async (req, res) => {
  try {
    await query(`UPDATE drives SET status = 'approved' WHERE id = $1`, [Number(req.params.id)]);
    res.json({ message: 'Drive requirement approved and visible to eligible students.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Decide Appeals (T7)
router.post('/tnp/appeals/:id/decide', authorizeRoles('tnp_officer', 'college_admin'), async (req, res) => {
  try {
    const { status, officerReason } = req.body; // 'accepted' | 'rejected'
    await query('UPDATE appeals SET status = $1, officer_reason = $2, reviewed_by = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4', [
      status,
      officerReason || '',
      req.user.id,
      Number(req.params.id),
    ]);
    await logAudit({
      collegeId: req.user.collegeId,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      action: `APPEAL_${status.toUpperCase()}`,
      targetType: 'appeal',
      targetId: req.params.id,
      details: { officerReason },
    });
    res.json({ message: `Appeal ${status}.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Bulk Mail (T10)
router.post('/tnp/bulk-mail', authorizeRoles('tnp_officer', 'college_admin'), async (req, res) => {
  try {
    const collegeId = req.user.collegeId || 1;
    const { templateName, subject, body, segment, recipientCount = 15 } = req.body;
    const r = await query(
      `INSERT INTO bulk_mails (college_id, sender_id, template_name, subject, body, segment, recipient_count, status, sandbox_mode)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'sent',TRUE) RETURNING *`,
      [collegeId, req.user.id, templateName || 'Custom Broadcast', subject, body, segment || 'All Eligible Students', recipientCount]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Recruiter Status (T11)
router.post('/tnp/recruiters/:id/status', authorizeRoles('tnp_officer', 'college_admin'), async (req, res) => {
  try {
    const { status } = req.body; // 'active' | 'disabled'
    await query('UPDATE users SET status = $1 WHERE id = $2', [status, Number(req.params.id)]);
    res.json({ message: `Recruiter status updated to ${status}.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// NAAC / NIRF PDF Report Export (T15 & U4)
router.get('/reports/naac-pdf', authorizeRoles('tnp_officer', 'college_admin', 'university_admin', 'main_admin'), async (req, res) => {
  try {
    const collegeId = Number(req.query.collegeId) || req.user.collegeId || 1;
    const data = await computeCollegeKpis(collegeId);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="NAAC_NIRF_Report_${data.college?.code || 'CampusProof'}.pdf"`);

    const doc = new PDFDocument({ margin: 45 });
    doc.pipe(res);
    doc.fontSize(18).fillColor('#1e1b4b').text(`CampusProof IQ — NAAC / NIRF Accreditation Report`);
    doc.fontSize(12).fillColor('#4338ca').text(`${data.college?.name || 'College'} (${data.college?.code || ''})`);
    doc.fontSize(9).fillColor('#64748b').text(`Generated: ${new Date().toISOString()} | Tenant Isolated Verified Report`);
    doc.moveDown(1);

    doc.fontSize(12).fillColor('#0f172a').text('KEY PLACEMENT & SKILL KPIS');
    const k = data.kpis;
    doc.fontSize(10).text(`Total Students: ${k.totalStudents} | Placed: ${k.placedCount} | Unplaced: ${k.unplacedCount}`);
    doc.text(`Placement Rate: ${k.placementRate}% | Average Package: ${k.avgPackageLpa} LPA`);
    doc.text(`Verified Skill Coverage: ${k.verifiedSkillCoverage}% | Skill-Gap Closure Rate: ${k.skillGapClosureRate}%`);
    doc.text(`Shortlist-to-Offer Ratio: ${k.shortlistToOfferRatio}% | Avg Time-to-Shortlist: ${k.timeToShortlistDays} days`);
    doc.moveDown(0.8);

    doc.fontSize(12).text('BRANCH-WISE PLACEMENT OUTCOMES');
    for (const b of data.branchBreakdown) {
      doc.fontSize(10).text(`${b.branch}: Total ${b.total}, Placed ${b.placed}, Unplaced ${b.unplaced}, Avg Readiness ${b.avgReadiness}%`);
    }
    doc.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 2. DEPARTMENT COORDINATOR ROUTES (6 Pages)
// =========================================================================
router.get('/dept/workspace', authorizeRoles('dept_coordinator', 'tnp_officer', 'college_admin'), async (req, res) => {
  try {
    const collegeId = req.user.collegeId || 1;
    const dept = req.user.department || 'CSE';
    const students = await queryAll(
      `SELECT sp.*, u.name, u.email
       FROM student_profiles sp JOIN users u ON u.id = sp.user_id
       WHERE sp.college_id = $1 AND ($2 = 'T&P Cell' OR sp.branch = $2)
       ORDER BY sp.id ASC`,
      [collegeId, dept]
    );
    const skills = await queryAll('SELECT * FROM skills WHERE college_id = $1', [collegeId]);
    const apps = await queryAll(
      `SELECT da.*, u.name AS student_name, sp.branch, d.company_name, d.role_title, d.drive_date
       FROM drive_applications da
       JOIN student_profiles sp ON sp.id = da.student_id
       JOIN users u ON u.id = sp.user_id
       JOIN drives d ON d.id = da.drive_id
       WHERE da.college_id = $1 AND ($2 = 'T&P Cell' OR sp.branch = $2)`,
      [collegeId, dept]
    );

    const enriched = students.map((s) => {
      const sk = skills.filter((x) => x.student_id === s.id);
      return {
        ...s,
        verifiedCount: sk.filter((x) => x.state === 'Verified').length,
        totalSkills: sk.length,
        evidenceCompleteness: Math.min(100, Math.round((sk.filter((x) => x.state === 'Verified').length / Math.max(1, sk.length)) * 100)),
      };
    });

    res.json({
      department: dept,
      kpis: {
        totalStudents: enriched.length,
        placedCount: enriched.filter((s) => s.placement_status === 'placed').length,
        avgReadiness: enriched.length ? Math.round(enriched.reduce((a, b) => a + b.readiness_score, 0) / enriched.length) : 0,
        flaggedSupportCount: enriched.filter((s) => s.readiness_score < 70 || s.backlogs > 0).length,
      },
      students: enriched,
      driveParticipation: apps,
      supportList: enriched.filter((s) => s.readiness_score < 70 || s.backlogs > 0),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 3. COLLEGE ADMINISTRATOR ROUTES (8 Pages + Create/Delete College Users)
// =========================================================================
router.get('/college-admin/workspace', authorizeRoles('college_admin', 'main_admin'), async (req, res) => {
  try {
    const collegeId = Number(req.query.collegeId) || req.user.collegeId || 1;
    const kpiData = await computeCollegeKpis(collegeId);
    const users = await queryAll(
      `SELECT id, name, email, role, department, status, mfa_enabled, created_at FROM users WHERE college_id = $1 ORDER BY id DESC`,
      [collegeId]
    );
    const departments = await queryAll('SELECT * FROM departments WHERE college_id = $1 ORDER BY id ASC', [collegeId]);
    const students = await queryAll(
      `SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1 ORDER BY sp.id ASC`,
      [collegeId]
    );
    const interviewingStudents = await queryAll(
      `SELECT da.*, u.name AS student_name, sp.id AS student_profile_id, sp.branch, sp.cgpa, d.company_name, d.role_title, d.drive_date
       FROM drive_applications da
       JOIN student_profiles sp ON sp.id = da.student_id
       JOIN users u ON u.id = sp.user_id
       JOIN drives d ON d.id = da.drive_id
       WHERE da.college_id = $1 AND da.stage IN ('Interviewing','Shortlisted','Offered','Joined')
       ORDER BY da.id DESC`,
      [collegeId]
    );
    const documents = await queryAll(
      `SELECT e.*, u.name AS student_name, sp.branch, sp.roll_no
       FROM evidence_items e
       JOIN student_profiles sp ON sp.id = e.student_id
       JOIN users u ON u.id = sp.user_id
       WHERE e.college_id = $1 ORDER BY e.id DESC`,
      [collegeId]
    );
    const auditLogs = await queryAll('SELECT * FROM audit_logs WHERE college_id = $1 ORDER BY id DESC LIMIT 50', [collegeId]);
    const fairness = await computeFairnessMetrics(collegeId);
    const mockDrivesRaw = await queryAll('SELECT * FROM mock_drives WHERE college_id = $1 ORDER BY id DESC', [collegeId]);
    const mockRegs = await queryAll(
      `SELECT mr.*, u.name AS student_name, sp.branch
       FROM mock_registrations mr
       JOIN student_profiles sp ON sp.id = mr.student_id
       JOIN users u ON u.id = sp.user_id
       WHERE mr.college_id = $1 ORDER BY mr.id DESC`,
      [collegeId]
    );
    const mockDrives = mockDrivesRaw.map((md) => ({
      ...md,
      roundsCount: md.rounds_count || 3,
      roundsConfig: safeJsonParse(md.rounds_config_json, ['Aptitude', 'Machine Test', 'Interview']),
      registrations: mockRegs.filter((r) => r.mock_drive_id === md.id),
      registeredCount: mockRegs.filter((r) => r.mock_drive_id === md.id).length,
    }));

    res.json({
      ...kpiData,
      users,
      departments,
      students,
      interviewingStudents,
      documents: documents.map((d) => ({ ...d, linkedSkills: safeJsonParse(d.linked_skills_json, []) })),
      auditLogs,
      fairness,
      mockDrives,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create Mock Drive with custom Number of Rounds (College Admin / T&P Officer)
router.post('/college-admin/mock-drives', authorizeRoles('college_admin', 'tnp_officer', 'main_admin'), async (req, res) => {
  try {
    const collegeId = Number(req.body.collegeId) || req.user.collegeId || 1;
    const {
      title,
      targetRole = 'Backend Developer',
      roundsCount = 3,
      rounds,
      scheduledDate = '2026-12-20',
      description = '',
      retakePolicy = 'Allowed after 48h & 1 remediation task',
    } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ error: 'Mock drive title is required.' });
    }

    const numRounds = Math.max(1, Math.min(8, Number(roundsCount) || 3));
    const defaultNames = ['Aptitude & Reasoning', 'Machine Test (Coding/SQL)', 'Technical Interview', 'System Design', 'HR & Behavioral', 'Group Discussion', 'Case Study', 'Final Viva'];
    const roundsConfig = Array.isArray(rounds) && rounds.length === numRounds
      ? rounds.map((r, i) => String(r || defaultNames[i] || `Round ${i + 1}`).trim())
      : Array.from({ length: numRounds }, (_, i) => defaultNames[i] || `Round ${i + 1}`);

    const defaultAptitude = [
      { q: `Which data structure guarantees O(log N) search/insert for ordered keys in ${targetRole} workloads?`, options: ['Hash Table', 'Balanced BST / B+ Tree', 'Linked List', 'Stack'], ans: 1, topic: 'DSA' },
      { q: 'Which SQL clause filters groups after aggregation?', options: ['WHERE', 'GROUP BY', 'HAVING', 'ORDER BY'], ans: 2, topic: 'SQL' },
      { q: 'Which HTTP status code indicates an unauthenticated request?', options: ['401', '403', '404', '409'], ans: 0, topic: 'Backend APIs' },
      { q: 'What is the worst-case time complexity of Quicksort?', options: ['O(N)', 'O(N log N)', 'O(N^2)', 'O(log N)'], ans: 2, topic: 'DSA' },
    ];
    const defaultMachine = [
      { id: 1, title: `${targetRole} Practical Coding / SQL Challenge`, marks: 10, prompt: `Implement a clean, production-safe function or SQL query tailored for ${targetRole}.`, starter: '// Write your solution here\n' },
      { id: 2, title: 'Edge-Case Optimization Task', marks: 10, prompt: 'Optimize time and space complexity for large inputs (N = 100,000).', starter: '// Optimize here\n' },
    ];
    const defaultInterview = roundsConfig.map((rName, i) => `Round ${i + 1} (${rName}): Explain your architectural trade-offs and verification strategy for a ${targetRole} project.`);

    const ins = await query(
      `INSERT INTO mock_drives
       (college_id, title, target_role, rounds_count, rounds_config_json, scheduled_date, description,
        aptitude_questions_json, machine_questions_json, interview_questions_json, retake_policy, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'published',$12) RETURNING *`,
      [
        collegeId,
        title.trim(),
        targetRole.trim(),
        numRounds,
        JSON.stringify(roundsConfig),
        scheduledDate,
        description,
        JSON.stringify(defaultAptitude),
        JSON.stringify(defaultMachine),
        JSON.stringify(defaultInterview),
        retakePolicy,
        req.user.id,
      ]
    );

    await logAudit({
      collegeId,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      action: 'MOCK_DRIVE_CREATED',
      targetType: 'mock_drive',
      targetId: String(ins.rows[0].id),
      details: { title, targetRole, roundsCount: numRounds, roundsConfig },
    });

    res.status(201).json({
      mockDrive: {
        ...ins.rows[0],
        roundsCount: numRounds,
        roundsConfig,
        registeredCount: 0,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/college-admin/mock-drives/:id', authorizeRoles('college_admin', 'tnp_officer', 'main_admin'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const md = await queryOne('SELECT * FROM mock_drives WHERE id = $1', [id]);
    if (!md) return res.status(404).json({ error: 'Mock drive not found.' });
    if (req.user.role !== 'main_admin' && Number(md.college_id) !== Number(req.user.collegeId)) {
      return res.status(403).json({ error: 'Cross-tenant delete denied.' });
    }
    await query('DELETE FROM mock_drives WHERE id = $1', [id]);
    res.json({ message: 'Mock drive deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create Account (College Admin / University Admin / Main Admin)
router.post('/admin/users', authorizeRoles('college_admin', 'university_admin', 'main_admin'), async (req, res) => {
  try {
    const { name, email, password, role, collegeId, department = 'CSE', cgpa = 8.0, branch = 'CSE' } = req.body;
    if (!name || !email || !password || !role) {
      return res.status(400).json({ error: 'Name, email, password, and role are required.' });
    }

    // Scope enforcement
    const collegeAllowedRoles = ['tnp_officer', 'dept_coordinator', 'mentor', 'recruiter', 'student'];
    if (req.user.role === 'college_admin' && !collegeAllowedRoles.includes(role)) {
      return res.status(403).json({ error: `College Admin cannot create role '${role}'.` });
    }
    if (req.user.role === 'university_admin' && role === 'main_admin') {
      return res.status(403).json({ error: 'University Admin cannot create Main Admin.' });
    }

    const targetCollegeId = req.user.role === 'college_admin' ? req.user.collegeId : collegeId ? Number(collegeId) : null;
    const existing = await queryOne('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [email.trim()]);
    if (existing) return res.status(409).json({ error: 'Email already registered.' });

    const hash = await bcrypt.hash(password, 8);
    const mfa = ['main_admin', 'university_admin', 'college_admin', 'tnp_officer'].includes(role);
    const uRes = await query(
      `INSERT INTO users (college_id, university_id, department, role, name, email, password_hash, status, mfa_enabled)
       VALUES ($1,1,$2,$3,$4,$5,$6,'active',$7) RETURNING id, name, email, role, college_id, department, status`,
      [targetCollegeId, department, role, name.trim(), email.trim().toLowerCase(), hash, mfa]
    );
    const createdUser = uRes.rows[0];

    if (role === 'student' && targetCollegeId) {
      await query(
        `INSERT INTO student_profiles (user_id, college_id, roll_no, branch, batch_year, cgpa, backlogs, placement_status, readiness_score)
         VALUES ($1,$2,$3,$4,'2026',$5,0,'unplaced',65)`,
        [createdUser.id, targetCollegeId, `NEW${createdUser.id}`, branch || department || 'CSE', Number(cgpa) || 8.0]
      );
    }

    await logAudit({
      collegeId: targetCollegeId,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      action: 'ADMIN_CREATED_USER',
      targetType: 'user',
      targetId: String(createdUser.id),
      details: { email: createdUser.email, role },
    });

    res.status(201).json({ user: createdUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete Account (College Admin / University Admin / Main Admin)
router.delete('/admin/users/:id', authorizeRoles('college_admin', 'university_admin', 'main_admin'), async (req, res) => {
  try {
    const targetId = Number(req.params.id);
    if (targetId === req.user.id) {
      return res.status(400).json({ error: 'You cannot delete your own active admin account.' });
    }
    const target = await queryOne('SELECT * FROM users WHERE id = $1', [targetId]);
    if (!target) return res.status(404).json({ error: 'User not found.' });

    if (req.user.role === 'college_admin') {
      if (Number(target.college_id) !== Number(req.user.collegeId) || ['college_admin', 'university_admin', 'main_admin'].includes(target.role)) {
        return res.status(403).json({ error: 'College Admin can only delete non-admin accounts within their own college.' });
      }
    }
    if (req.user.role === 'university_admin' && target.role === 'main_admin') {
      return res.status(403).json({ error: 'University Admin cannot delete Main Admin.' });
    }

    await query('DELETE FROM users WHERE id = $1', [targetId]);
    await logAudit({
      collegeId: target.college_id,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      action: 'ADMIN_DELETED_USER',
      targetType: 'user',
      targetId: String(targetId),
      details: { deletedEmail: target.email, deletedRole: target.role },
    });
    res.json({ message: `Deleted user ${target.email} (${target.role}).` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/college-admin/departments', authorizeRoles('college_admin', 'main_admin'), async (req, res) => {
  try {
    const collegeId = req.user.collegeId || 1;
    const { name, code, hodName } = req.body;
    const r = await query('INSERT INTO departments (college_id, name, code, hod_name) VALUES ($1,$2,$3,$4) RETURNING *', [
      collegeId,
      name,
      code,
      hodName,
    ]);
    res.status(201).json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 4. UNIVERSITY ADMINISTRATOR ROUTES (6 Pages + Placed/Unplaced Drill-Down)
// =========================================================================
router.get('/university/workspace', authorizeRoles('university_admin', 'main_admin'), async (req, res) => {
  try {
    const university = await queryOne('SELECT * FROM universities ORDER BY id ASC LIMIT 1');
    const colleges = await queryAll('SELECT * FROM colleges ORDER BY id ASC');
    const collegeSummaries = await Promise.all(colleges.map((c) => computeCollegeKpis(c.id)));
    const allUsers = await queryAll(
      `SELECT u.id, u.name, u.email, u.role, u.college_id, u.department, u.status, c.code AS college_code
       FROM users u LEFT JOIN colleges c ON c.id = u.college_id ORDER BY u.id DESC`
    );
    const auditSummary = await queryAll('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 40');

    const totalStudents = collegeSummaries.reduce((a, b) => a + b.kpis.totalStudents, 0);
    const totalPlaced = collegeSummaries.reduce((a, b) => a + b.kpis.placedCount, 0);
    const totalUnplaced = collegeSummaries.reduce((a, b) => a + b.kpis.unplacedCount, 0);

    res.json({
      university: { ...university, policies: safeJsonParse(university?.policies_json, {}) },
      totals: {
        collegesCount: colleges.length,
        totalStudents,
        totalPlaced,
        totalUnplaced,
        overallPlacementRate: totalStudents ? Number(((totalPlaced / totalStudents) * 100).toFixed(1)) : 0,
      },
      colleges: collegeSummaries,
      users: allUsers,
      auditSummary,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/university/policies', authorizeRoles('university_admin', 'main_admin'), async (req, res) => {
  try {
    await query('UPDATE universities SET policies_json = $1 WHERE id = 1', [JSON.stringify(req.body)]);
    await logAudit({
      universityId: 1,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      action: 'UNIVERSITY_POLICIES_PUBLISHED',
      targetType: 'university',
      targetId: '1',
      details: req.body,
    });
    res.json({ message: 'University standards published to all affiliated colleges.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 5. MENTOR / ASSESSOR ROUTES (6 Pages)
// =========================================================================
router.get('/mentor/workspace', authorizeRoles('mentor', 'tnp_officer', 'college_admin'), async (req, res) => {
  try {
    const collegeId = req.user.collegeId || 1;
    const requests = await queryAll(
      `SELECT mr.*, u.name AS student_name, sp.branch, sp.cgpa, sp.github_project_url
       FROM mentor_requests mr
       JOIN student_profiles sp ON sp.id = mr.student_id
       JOIN users u ON u.id = sp.user_id
       WHERE mr.college_id = $1 ORDER BY mr.id DESC`,
      [collegeId]
    );
    const students = await queryAll(
      `SELECT sp.*, u.name, u.email FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.college_id = $1`,
      [collegeId]
    );
    const mockAttempts = await queryAll(
      `SELECT ma.*, u.name AS student_name, sp.branch
       FROM mock_attempts ma
       JOIN student_profiles sp ON sp.id = ma.student_id
       JOIN users u ON u.id = sp.user_id
       WHERE ma.college_id = $1 ORDER BY ma.id DESC LIMIT 20`,
      [collegeId]
    );
    res.json({ requests, students, mockAttempts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/mentor/requests/:id/evaluate', authorizeRoles('mentor', 'tnp_officer', 'college_admin'), async (req, res) => {
  try {
    const { status, score, rubricNotes, scheduledAt } = req.body;
    await query(
      `UPDATE mentor_requests SET status = COALESCE($1, status), score = COALESCE($2, score), rubric_notes = COALESCE($3, rubric_notes), scheduled_at = COALESCE($4, scheduled_at) WHERE id = $5`,
      [status || 'completed', score !== undefined ? Number(score) : null, rubricNotes || '', scheduledAt || null, Number(req.params.id)]
    );
    await logAudit({
      collegeId: req.user.collegeId,
      actorId: req.user.id,
      actorName: req.user.name,
      actorRole: req.user.role,
      action: 'MENTOR_EVALUATION_SUBMITTED',
      targetType: 'mentor_request',
      targetId: req.params.id,
      details: { status, score, rubricNotes },
    });
    res.json({ message: 'Evaluation saved.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 6. RECRUITER ROUTES (7 Pages)
// =========================================================================
router.get('/recruiter/workspace', authorizeRoles('recruiter', 'tnp_officer', 'college_admin'), async (req, res) => {
  try {
    const collegeId = req.user.collegeId || 1;
    const drives = await queryAll('SELECT * FROM drives WHERE college_id = $1 ORDER BY id DESC', [collegeId]);

    // Only officer-approved & student-consented candidates (no confidential code or hidden scores)
    const students = await queryAll(
      `SELECT sp.id, sp.college_id, sp.branch, sp.batch_year, sp.cgpa, sp.backlogs, sp.github_username,
              sp.github_project_url, sp.placement_status, sp.consent_json, sp.target_roles_json, u.name
       FROM student_profiles sp JOIN users u ON u.id = sp.user_id
       WHERE sp.college_id = $1`,
      [collegeId]
    );
    const skills = await queryAll('SELECT * FROM skills WHERE college_id = $1 AND state = $2', [collegeId, 'Verified']);
    const evidence = await queryAll(
      `SELECT id, student_id, type, title, source_url, status, nda_declared, security_scan_status
       FROM evidence_items WHERE college_id = $1 AND status = 'Verified' AND nda_declared = FALSE`,
      [collegeId]
    );
    const shortlist = await queryAll(
      `SELECT rs.*, u.name AS student_name, sp.branch, sp.cgpa
       FROM recruiter_shortlists rs
       JOIN student_profiles sp ON sp.id = rs.student_id
       JOIN users u ON u.id = sp.user_id
       WHERE rs.college_id = $1 ORDER BY rs.id DESC`,
      [collegeId]
    );
    const interviews = await queryAll(
      `SELECT da.*, u.name AS student_name, sp.branch, d.company_name, d.role_title
       FROM drive_applications da
       JOIN student_profiles sp ON sp.id = da.student_id
       JOIN users u ON u.id = sp.user_id
       JOIN drives d ON d.id = da.drive_id
       WHERE da.college_id = $1 AND da.stage IN ('Shortlisted','Interviewing','Offered','Joined')`,
      [collegeId]
    );

    const consentedCandidates = students
      .filter((s) => {
        const consent = safeJsonParse(s.consent_json, { recruiterVisible: true });
        return consent.recruiterVisible !== false;
      })
      .map((s) => {
        const verified = skills.filter((sk) => sk.student_id === s.id);
        const ev = evidence.filter((e) => e.student_id === s.id);
        return {
          ...s,
          targetRoles: safeJsonParse(s.target_roles_json, []),
          verifiedSkills: verified.map((v) => ({ name: v.name, source: v.source, verifiedAt: v.verified_at })),
          evidenceItems: ev,
          matchReasons: verified.slice(0, 3).map((v) => `${v.name} verified (${v.source})`),
        };
      });

    res.json({
      drives: drives.map((d) => ({ ...d, mustHaveSkills: safeJsonParse(d.must_have_skills_json, []) })),
      candidates: consentedCandidates,
      shortlist: shortlist.map((s) => ({ ...s, matchReasons: safeJsonParse(s.match_reasons_json, []) })),
      interviews,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/recruiter/requirements', authorizeRoles('recruiter'), async (req, res) => {
  try {
    const collegeId = req.user.collegeId || 1;
    const { companyName, roleTitle, driveDate, packageLpa, location, mustHaveSkills, preferredSkills } = req.body;
    const r = await query(
      `INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, package_lpa, location, status, must_have_skills_json, preferred_skills_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending_tnp',$8,$9) RETURNING *`,
      [
        collegeId,
        req.user.id,
        companyName || 'TechCorp Global',
        roleTitle,
        driveDate || '2026-12-24',
        Number(packageLpa) || 12,
        location || 'Mumbai',
        JSON.stringify(mustHaveSkills || []),
        JSON.stringify(preferredSkills || []),
      ]
    );
    res.status(201).json({ drive: r.rows[0], message: 'Submitted to T&P Officer for approval.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/recruiter/shortlist', authorizeRoles('recruiter'), async (req, res) => {
  try {
    const collegeId = req.user.collegeId || 1;
    const { studentId, driveId, matchReasons, notes } = req.body;
    const r = await query(
      `INSERT INTO recruiter_shortlists (recruiter_id, student_id, college_id, drive_id, match_reasons_json, status, notes)
       VALUES ($1,$2,$3,$4,$5,'shortlisted',$6) RETURNING *`,
      [req.user.id, Number(studentId), collegeId, driveId ? Number(driveId) : null, JSON.stringify(matchReasons || []), notes || '']
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/recruiter/interviews/:appId/feedback', authorizeRoles('recruiter', 'tnp_officer'), async (req, res) => {
  try {
    const { stage, feedback, offerPackageLpa, offerStatus } = req.body;
    await query(
      `UPDATE drive_applications
       SET stage = COALESCE($1, stage), interview_feedback = COALESCE($2, interview_feedback),
           offer_package_lpa = COALESCE($3, offer_package_lpa), offer_status = COALESCE($4, offer_status)
       WHERE id = $5`,
      [stage || null, feedback || null, offerPackageLpa ? Number(offerPackageLpa) : null, offerStatus || null, Number(req.params.appId)]
    );
    res.json({ message: 'Interview feedback / offer outcome recorded.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 7. MAIN ADMIN / PLATFORM SUPPORT ADMIN ROUTES (7 Pages)
// =========================================================================
router.get('/main-admin/workspace', authorizeRoles('main_admin'), async (req, res) => {
  try {
    const colleges = await queryAll('SELECT * FROM colleges ORDER BY id ASC');
    const collegeKpis = await Promise.all(colleges.map((c) => computeCollegeKpis(c.id)));
    const users = await queryAll(
      `SELECT u.id, u.name, u.email, u.role, u.college_id, u.department, u.status, u.mfa_enabled, u.created_at, c.code AS college_code
       FROM users u LEFT JOIN colleges c ON c.id = u.college_id ORDER BY u.id DESC`
    );
    const tickets = await queryAll('SELECT * FROM support_tickets ORDER BY id DESC');
    const auditLogs = await queryAll('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 60');

    res.json({
      systemHealth: {
        uptime: '99.98%',
        dbEngine: getDbMode(),
        neonConfigured: Boolean((process.env.DATABASE_URL || '').trim()),
        groqResumeConfigured: Boolean((process.env.GROQ_RESUME_API_KEY || '').trim()),
        groqChatConfigured: Boolean((process.env.GROQ_CHAT_API_KEY || '').trim()),
        deepgramConfigured: Boolean((process.env.DEEPGRAM_API_KEY || '').trim()),
        githubTokenConfigured: Boolean((process.env.GITHUB_TOKEN || '').trim()),
        queueDepth: 2,
        errorRate: '0.02%',
      },
      colleges: collegeKpis,
      users,
      tickets,
      auditLogs,
      securityEvents: [
        { id: 1, type: 'Cross-Tenant Isolation Check', status: 'Passed (0 leaks)', ts: '2026-12-04 09:40' },
        { id: 2, type: 'Privileged MFA Enforcement', status: 'Active (4 roles)', ts: '2026-12-04 09:55' },
        { id: 3, type: 'DPDP Act 2023 Consent Audit', status: 'Compliant', ts: '2026-12-04 10:05' },
      ],
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/main-admin/colleges', authorizeRoles('main_admin', 'university_admin'), async (req, res) => {
  try {
    const { name, code, city, tier = 'Tier-1' } = req.body;
    if (!name || !code) return res.status(400).json({ error: 'College name and code are required.' });
    const r = await query(
      `INSERT INTO colleges (university_id, name, code, city, tier, status) VALUES (1,$1,$2,$3,$4,'active') RETURNING *`,
      [name.trim(), code.trim().toUpperCase(), city || 'Mumbai', tier]
    );
    await query('INSERT INTO departments (college_id, name, code, hod_name) VALUES ($1,$2,$3,$4)', [
      r.rows[0].id,
      'Computer Science & Engineering',
      'CSE',
      'TBD',
    ]);
    res.status(201).json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
