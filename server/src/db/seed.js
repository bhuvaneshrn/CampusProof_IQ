import bcrypt from 'bcryptjs';
import { initDb, query, queryOne } from './index.js';
import { logAudit } from '../services/auditService.js';

export async function seedIfEmpty() {
  await initDb();
  const existing = await queryOne('SELECT COUNT(*) AS cnt FROM universities');
  if (Number(existing?.cnt || 0) > 0) {
    return { seeded: false };
  }

  console.log('[Seed] Populating CampusProof IQ with 2 colleges, 8 roles, and rich placement data...');

  // 1. University
  const univRes = await query(
    `INSERT INTO universities (name, code, location, policies_json)
     VALUES ($1,$2,$3,$4) RETURNING id`,
    [
      'Mumbai Technological University',
      'MTU',
      'Mumbai, Maharashtra',
      JSON.stringify({
        defaultTaxonomy: 'ESCO + O*NET + NSQF v2.4',
        skillExpiryDays: 365,
        dpdpRetentionDays: 1095,
        fairnessThresholdRatio: 0.8,
      }),
    ]
  );
  const universityId = univRes.rows[0].id;

  // 2. Two Colleges (Tenants)
  const vppRes = await query(
    `INSERT INTO colleges (university_id, name, code, city, tier, branding_json, policies_json, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [
      universityId,
      "Vasantdada Patil Pratishthan's College of Engineering (VPPCOE)",
      'VPPCOE',
      'Mumbai',
      'Tier-1',
      JSON.stringify({ primaryColor: '#6366f1', motto: 'Evidence-Verified Excellence' }),
      JSON.stringify({ requireMentorForPrivateRepos: true, allowNonRepoProofs: true, retentionDays: 1095 }),
      'active',
    ]
  );
  const vppcoeId = vppRes.rows[0].id;

  const spitRes = await query(
    `INSERT INTO colleges (university_id, name, code, city, tier, branding_json, policies_json, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [
      universityId,
      'Sardar Patel Institute of Technology (SPIT)',
      'SPIT',
      'Mumbai',
      'Tier-1',
      JSON.stringify({ primaryColor: '#10b981', motto: 'Skill Graph & Career Outcomes' }),
      JSON.stringify({ requireMentorForPrivateRepos: true, allowNonRepoProofs: true, retentionDays: 1095 }),
      'active',
    ]
  );
  const spitId = spitRes.rows[0].id;

  // 3. Departments
  const vppDepts = [
    ['Computer Science & Engineering', 'CSE', 'Dr. A. Deshmukh'],
    ['Information Technology', 'IT', 'Prof. S. Kulkarni'],
    ['AI & Data Science', 'AIDS', 'Dr. R. Nair'],
    ['Electronics & Telecom', 'EXTC', 'Prof. M. Joshi'],
  ];
  for (const [name, code, hod] of vppDepts) {
    await query('INSERT INTO departments (college_id, name, code, hod_name) VALUES ($1,$2,$3,$4)', [
      vppcoeId,
      name,
      code,
      hod,
    ]);
  }
  const spitDepts = [
    ['Computer Engineering', 'CSE', 'Dr. K. Mehta'],
    ['Information Technology', 'IT', 'Dr. P. Shah'],
    ['Electronics & Computer', 'ECE', 'Prof. V. Rao'],
  ];
  for (const [name, code, hod] of spitDepts) {
    await query('INSERT INTO departments (college_id, name, code, hod_name) VALUES ($1,$2,$3,$4)', [
      spitId,
      name,
      code,
      hod,
    ]);
  }

  // Helper to create user
  async function createUser({ collegeId = null, department = null, role, name, email, password, mfa = false }) {
    const hash = await bcrypt.hash(password, 8);
    const res = await query(
      `INSERT INTO users (college_id, university_id, department, role, name, email, password_hash, status, mfa_enabled)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8) RETURNING id`,
      [collegeId, universityId, department, role, name, email, hash, mfa]
    );
    return res.rows[0].id;
  }

  // 4. Core Role Accounts
  const mainAdminId = await createUser({
    collegeId: null,
    role: 'main_admin',
    name: 'Vikramaditya Rao (Main Admin)',
    email: 'mainadmin@campusproof.edu',
    password: 'Admin@123',
    mfa: true,
  });
  const univAdminId = await createUser({
    collegeId: null,
    role: 'university_admin',
    name: 'Dr. Sunita Patil (Univ Admin)',
    email: 'univadmin@mtu.edu',
    password: 'Univ@123',
    mfa: true,
  });

  const vppCollegeAdminId = await createUser({
    collegeId: vppcoeId,
    role: 'college_admin',
    name: 'Dr. Rajesh Sawant (VPPCOE Admin)',
    email: 'collegeadmin@vppcoe.edu',
    password: 'College@123',
    mfa: true,
  });
  const spitCollegeAdminId = await createUser({
    collegeId: spitId,
    role: 'college_admin',
    name: 'Dr. Meera Iyer (SPIT Admin)',
    email: 'collegeadmin@spit.edu',
    password: 'College@123',
    mfa: true,
  });

  const vppTnpId = await createUser({
    collegeId: vppcoeId,
    department: 'T&P Cell',
    role: 'tnp_officer',
    name: 'Prof. Arvind Kulkarni (T&P Officer)',
    email: 'tnp@vppcoe.edu',
    password: 'Tnp@123',
    mfa: true,
  });
  const spitTnpId = await createUser({
    collegeId: spitId,
    department: 'T&P Cell',
    role: 'tnp_officer',
    name: 'Prof. Neha Gokhale (SPIT T&P)',
    email: 'tnp@spit.edu',
    password: 'Tnp@123',
    mfa: true,
  });

  const vppDeptId = await createUser({
    collegeId: vppcoeId,
    department: 'CSE',
    role: 'dept_coordinator',
    name: 'Prof. Sneha Joshi (CSE Coordinator)',
    email: 'dept@vppcoe.edu',
    password: 'Dept@123',
  });
  const vppMentorId = await createUser({
    collegeId: vppcoeId,
    department: 'CSE',
    role: 'mentor',
    name: 'Ananya Verma (Industry Mentor)',
    email: 'mentor@vppcoe.edu',
    password: 'Mentor@123',
  });
  const vppRecruiterId = await createUser({
    collegeId: vppcoeId,
    department: 'Talent Acquisition',
    role: 'recruiter',
    name: 'Karan Malhotra (TechCorp Recruiter)',
    email: 'recruiter@techcorp.io',
    password: 'Recruiter@123',
  });

  // 5. Students in VPPCOE (10 students) + SPIT (8 students)
  const vppStudentsSeed = [
    {
      name: 'Rahul Sharma',
      email: 'rahul.sharma@vppcoe.edu',
      roll: 'VPP2026CSE01',
      branch: 'CSE',
      cgpa: 8.6,
      backlogs: 0,
      github: 'expressjs',
      repoUrl: 'https://github.com/expressjs/express',
      leetcode: 215,
      status: 'interviewing',
      company: '',
      pkg: 0,
      readiness: 84,
      gender: 'Male',
      category: 'General',
      roles: ['Backend Developer', 'Full Stack Engineer'],
      skills: [
        ['Node.js', 'Verified', 'GitHub Repo + Assessment', 92, 'ESCO-ICT-2512', false],
        ['TypeScript', 'Verified', 'GitHub Repo', 88, 'ESCO-ICT-2514', false],
        ['Python', 'Verified', 'GitHub + Certificate', 85, 'ESCO-ICT-2511', false],
        ['SQL', 'Expired', 'Lab Assessment (14 mo ago)', 62, 'ESCO-ICT-2521', true],
        ['Docker', 'Claimed', 'Self-declared', 40, 'ESCO-ICT-2519', false],
        ['React', 'Evidence-linked', 'Portfolio Project', 78, 'ESCO-ICT-2513', false],
      ],
    },
    {
      name: 'Priya Nair',
      email: 'priya.nair@vppcoe.edu',
      roll: 'VPP2026CSE02',
      branch: 'CSE',
      cgpa: 9.1,
      backlogs: 0,
      github: 'pallets',
      repoUrl: 'https://github.com/pallets/flask',
      leetcode: 310,
      status: 'placed',
      company: 'CloudScale Systems',
      pkg: 14.5,
      readiness: 93,
      gender: 'Female',
      category: 'General',
      roles: ['Cloud Backend Engineer', 'ML Engineer'],
      skills: [
        ['Python', 'Verified', 'GitHub Repo + Viva', 95, 'ESCO-ICT-2511', false],
        ['SQL', 'Verified', 'Machine Test 19/20', 91, 'ESCO-ICT-2521', false],
        ['Docker', 'Verified', 'DevOps Lab + GitHub', 89, 'ESCO-ICT-2519', false],
        ['Kubernetes', 'Evidence-linked', 'Cloud Certification', 80, 'ESCO-ICT-2520', false],
      ],
    },
    {
      name: 'Aarav Patel',
      email: 'aarav.patel@vppcoe.edu',
      roll: 'VPP2026IT03',
      branch: 'IT',
      cgpa: 8.2,
      backlogs: 0,
      github: 'axios',
      repoUrl: 'https://github.com/axios/axios',
      leetcode: 180,
      status: 'placed',
      company: 'FinTech Labs',
      pkg: 11.2,
      readiness: 86,
      gender: 'Male',
      category: 'OBC',
      roles: ['Full Stack Engineer'],
      skills: [
        ['JavaScript', 'Verified', 'GitHub Repo', 90, 'ESCO-ICT-2513', false],
        ['React', 'Verified', 'Capstone Project', 87, 'ESCO-ICT-2513', false],
        ['PostgreSQL', 'Verified', 'Mentor Attestation', 82, 'ESCO-ICT-2521', false],
      ],
    },
    {
      name: 'Sneha Kulkarni',
      email: 'sneha.kulkarni@vppcoe.edu',
      roll: 'VPP2026AIDS04',
      branch: 'AIDS',
      cgpa: 8.9,
      backlogs: 0,
      github: 'scikit-learn',
      repoUrl: 'https://github.com/fastapi/fastapi',
      leetcode: 195,
      status: 'placed',
      company: 'DataPulse AI',
      pkg: 13.0,
      readiness: 89,
      gender: 'Female',
      category: 'General',
      roles: ['AI / ML Engineer', 'Data Engineer'],
      skills: [
        ['Python', 'Verified', 'GitHub + Competition', 94, 'ESCO-ICT-2511', false],
        ['Machine Learning', 'Verified', 'Hackathon Winner', 88, 'ESCO-ICT-2518', false],
        ['SQL', 'Verified', 'Assessment', 85, 'ESCO-ICT-2521', false],
      ],
    },
    {
      name: 'Rohan Deshpande',
      email: 'rohan.deshpande@vppcoe.edu',
      roll: 'VPP2026CSE05',
      branch: 'CSE',
      cgpa: 7.1,
      backlogs: 1,
      github: 'rohan-d',
      repoUrl: 'https://github.com/expressjs/express',
      leetcode: 64,
      status: 'unplaced',
      company: '',
      pkg: 0,
      readiness: 54,
      gender: 'Male',
      category: 'SC',
      roles: ['Backend Developer'],
      skills: [
        ['Java', 'Evidence-linked', 'Lab Assignment', 68, 'ESCO-ICT-2512', false],
        ['SQL', 'Claimed', 'Self-declared', 42, 'ESCO-ICT-2521', false],
        ['Spring Boot', 'Expired', 'Old Coursework', 50, 'ESCO-ICT-2512', true],
      ],
    },
    {
      name: 'Ishita Verma',
      email: 'ishita.verma@vppcoe.edu',
      roll: 'VPP2026IT06',
      branch: 'IT',
      cgpa: 8.4,
      backlogs: 0,
      github: 'ishita-v',
      repoUrl: 'https://github.com/vitejs/vite',
      leetcode: 142,
      status: 'interviewing',
      company: '',
      pkg: 0,
      readiness: 79,
      gender: 'Female',
      category: 'OBC',
      roles: ['Frontend Developer', 'Full Stack Engineer'],
      skills: [
        ['React', 'Verified', 'GitHub Repo', 89, 'ESCO-ICT-2513', false],
        ['TypeScript', 'Verified', 'Mentor Viva', 84, 'ESCO-ICT-2514', false],
        ['SQL', 'Observed', 'Mock Test', 68, 'ESCO-ICT-2521', false],
      ],
    },
    {
      name: 'Kabir Shaikh',
      email: 'kabir.shaikh@vppcoe.edu',
      roll: 'VPP2026EXTC07',
      branch: 'EXTC',
      cgpa: 7.4,
      backlogs: 0,
      github: 'kabir-iot',
      repoUrl: 'https://github.com/pallets/flask',
      leetcode: 88,
      status: 'unplaced',
      company: '',
      pkg: 0,
      readiness: 61,
      gender: 'Male',
      category: 'General',
      roles: ['Embedded Systems', 'Backend Developer'],
      skills: [
        ['C++', 'Verified', 'Embedded Lab', 82, 'ESCO-ICT-2511', false],
        ['Python', 'Evidence-linked', 'IoT Project', 74, 'ESCO-ICT-2511', false],
        ['Docker', 'Claimed', 'Self-declared', 35, 'ESCO-ICT-2519', false],
      ],
    },
    {
      name: 'Anjali More',
      email: 'anjali.more@vppcoe.edu',
      roll: 'VPP2026AIDS08',
      branch: 'AIDS',
      cgpa: 8.7,
      backlogs: 0,
      github: 'anjali-ai',
      repoUrl: 'https://github.com/fastapi/fastapi',
      leetcode: 165,
      status: 'placed',
      company: 'QuantAnalytics',
      pkg: 10.5,
      readiness: 87,
      gender: 'Female',
      category: 'ST',
      roles: ['Data Analyst', 'ML Engineer'],
      skills: [
        ['Python', 'Verified', 'GitHub + Certificate', 90, 'ESCO-ICT-2511', false],
        ['SQL', 'Verified', 'Mock Drive 18/20', 88, 'ESCO-ICT-2521', false],
        ['PowerBI', 'Verified', 'Capstone Report', 85, 'ESCO-ICT-2522', false],
      ],
    },
    {
      name: 'Siddharth Gupta',
      email: 'siddharth.gupta@vppcoe.edu',
      roll: 'VPP2026CSE09',
      branch: 'CSE',
      cgpa: 7.8,
      backlogs: 0,
      github: 'sid-gupta',
      repoUrl: 'https://github.com/axios/axios',
      leetcode: 112,
      status: 'unplaced',
      company: '',
      pkg: 0,
      readiness: 67,
      gender: 'Male',
      category: 'General',
      roles: ['Backend Developer'],
      skills: [
        ['Node.js', 'Evidence-linked', 'GitHub Repo', 76, 'ESCO-ICT-2512', false],
        ['MongoDB', 'Verified', 'Project Viva', 80, 'ESCO-ICT-2521', false],
        ['Docker', 'Claimed', 'Self-declared', 40, 'ESCO-ICT-2519', false],
      ],
    },
    {
      name: 'Tanvi Sawant',
      email: 'tanvi.sawant@vppcoe.edu',
      roll: 'VPP2026IT10',
      branch: 'IT',
      cgpa: 8.5,
      backlogs: 0,
      github: 'tanvi-s',
      repoUrl: 'https://github.com/expressjs/express',
      leetcode: 190,
      status: 'placed',
      company: 'TechCorp Global',
      pkg: 12.0,
      readiness: 88,
      gender: 'Female',
      category: 'OBC',
      roles: ['Full Stack Engineer'],
      skills: [
        ['React', 'Verified', 'GitHub Repo', 91, 'ESCO-ICT-2513', false],
        ['Node.js', 'Verified', 'Assessment', 87, 'ESCO-ICT-2512', false],
        ['SQL', 'Verified', 'Mock Drive', 84, 'ESCO-ICT-2521', false],
      ],
    },
  ];

  const spitStudentsSeed = [
    {
      name: 'Aditya Joshi',
      email: 'aditya.joshi@spit.edu',
      roll: 'SPIT2026CSE01',
      branch: 'CSE',
      cgpa: 9.3,
      backlogs: 0,
      github: 'aditya-spit',
      repoUrl: 'https://github.com/vitejs/vite',
      leetcode: 340,
      status: 'placed',
      company: 'CloudScale Systems',
      pkg: 18.0,
      readiness: 95,
      gender: 'Male',
      category: 'General',
      roles: ['SDE-1', 'Distributed Systems'],
      skills: [
        ['Go', 'Verified', 'GitHub + Assessment', 94, 'ESCO-ICT-2511', false],
        ['Docker', 'Verified', 'Open Source PR', 92, 'ESCO-ICT-2519', false],
        ['SQL', 'Verified', 'Mock Drive', 90, 'ESCO-ICT-2521', false],
      ],
    },
    {
      name: 'Nandini Rao',
      email: 'nandini.rao@spit.edu',
      roll: 'SPIT2026IT02',
      branch: 'IT',
      cgpa: 8.8,
      backlogs: 0,
      github: 'nandini-r',
      repoUrl: 'https://github.com/fastapi/fastapi',
      leetcode: 250,
      status: 'placed',
      company: 'FinTech Labs',
      pkg: 15.0,
      readiness: 90,
      gender: 'Female',
      category: 'General',
      roles: ['Backend Developer'],
      skills: [
        ['Python', 'Verified', 'GitHub Repo', 91, 'ESCO-ICT-2511', false],
        ['PostgreSQL', 'Verified', 'Assessment', 88, 'ESCO-ICT-2521', false],
      ],
    },
    {
      name: 'Vikram Menon',
      email: 'vikram.menon@spit.edu',
      roll: 'SPIT2026CSE03',
      branch: 'CSE',
      cgpa: 8.6,
      backlogs: 0,
      github: 'vikram-m',
      repoUrl: 'https://github.com/expressjs/express',
      leetcode: 220,
      status: 'placed',
      company: 'TechCorp Global',
      pkg: 14.0,
      readiness: 88,
      gender: 'Male',
      category: 'OBC',
      roles: ['Full Stack Engineer'],
      skills: [
        ['TypeScript', 'Verified', 'GitHub', 89, 'ESCO-ICT-2514', false],
        ['React', 'Verified', 'Project Viva', 86, 'ESCO-ICT-2513', false],
      ],
    },
    {
      name: 'Riya Chatterjee',
      email: 'riya.chatterjee@spit.edu',
      roll: 'SPIT2026ECE04',
      branch: 'ECE',
      cgpa: 8.1,
      backlogs: 0,
      github: 'riya-c',
      repoUrl: 'https://github.com/pallets/flask',
      leetcode: 145,
      status: 'placed',
      company: 'EdgeSilicon',
      pkg: 11.5,
      readiness: 83,
      gender: 'Female',
      category: 'General',
      roles: ['Embedded AI Engineer'],
      skills: [
        ['C++', 'Verified', 'Lab + GitHub', 87, 'ESCO-ICT-2511', false],
        ['Python', 'Verified', 'Certificate', 82, 'ESCO-ICT-2511', false],
      ],
    },
    {
      name: 'Omkar Kulkarni',
      email: 'omkar.kulkarni@spit.edu',
      roll: 'SPIT2026IT05',
      branch: 'IT',
      cgpa: 7.5,
      backlogs: 0,
      github: 'omkar-k',
      repoUrl: 'https://github.com/axios/axios',
      leetcode: 95,
      status: 'unplaced',
      company: '',
      pkg: 0,
      readiness: 65,
      gender: 'Male',
      category: 'General',
      roles: ['Backend Developer'],
      skills: [
        ['Node.js', 'Evidence-linked', 'Project', 72, 'ESCO-ICT-2512', false],
        ['SQL', 'Claimed', 'Self-declared', 45, 'ESCO-ICT-2521', false],
      ],
    },
    {
      name: 'Zoya Khan',
      email: 'zoya.khan@spit.edu',
      roll: 'SPIT2026CSE06',
      branch: 'CSE',
      cgpa: 8.9,
      backlogs: 0,
      github: 'zoya-k',
      repoUrl: 'https://github.com/fastapi/fastapi',
      leetcode: 270,
      status: 'placed',
      company: 'DataPulse AI',
      pkg: 16.0,
      readiness: 91,
      gender: 'Female',
      category: 'General',
      roles: ['AI Engineer'],
      skills: [
        ['Python', 'Verified', 'GitHub + Viva', 93, 'ESCO-ICT-2511', false],
        ['Docker', 'Verified', 'Lab', 85, 'ESCO-ICT-2519', false],
      ],
    },
    {
      name: 'Harshvardhan Singh',
      email: 'harsh.singh@spit.edu',
      roll: 'SPIT2026ECE07',
      branch: 'ECE',
      cgpa: 7.2,
      backlogs: 1,
      github: 'harsh-s',
      repoUrl: 'https://github.com/pallets/flask',
      leetcode: 75,
      status: 'unplaced',
      company: '',
      pkg: 0,
      readiness: 58,
      gender: 'Male',
      category: 'SC',
      roles: ['Software Engineer'],
      skills: [
        ['Python', 'Observed', 'Lab', 64, 'ESCO-ICT-2511', false],
        ['SQL', 'Expired', 'Old Course', 48, 'ESCO-ICT-2521', true],
      ],
    },
    {
      name: 'Kavya Nair',
      email: 'kavya.nair@spit.edu',
      roll: 'SPIT2026IT08',
      branch: 'IT',
      cgpa: 8.4,
      backlogs: 0,
      github: 'kavya-n',
      repoUrl: 'https://github.com/vitejs/vite',
      leetcode: 175,
      status: 'placed',
      company: 'TechCorp Global',
      pkg: 12.5,
      readiness: 86,
      gender: 'Female',
      category: 'OBC',
      roles: ['Frontend Engineer'],
      skills: [
        ['React', 'Verified', 'GitHub Repo', 90, 'ESCO-ICT-2513', false],
        ['TypeScript', 'Verified', 'Assessment', 85, 'ESCO-ICT-2514', false],
      ],
    },
  ];

  const insertedStudents = [];

  async function seedCollegeStudents(collegeId, list) {
    for (const s of list) {
      const uid = await createUser({
        collegeId,
        department: s.branch,
        role: 'student',
        name: s.name,
        email: s.email,
        password: 'Student@123',
        mfa: false,
      });
      const spRes = await query(
        `INSERT INTO student_profiles
         (user_id, college_id, roll_no, branch, batch_year, cgpa, backlogs, target_roles_json,
          github_username, github_project_url, github_connected, leetcode_username, leetcode_solved,
          placement_status, placed_company, placed_package_lpa, readiness_score, profile_completeness,
          gender, category, resume_text)
         VALUES ($1,$2,$3,$4,'2026',$5,$6,$7,$8,$9,TRUE,$10,$11,$12,$13,$14,$15,88,$16,$17,$18)
         RETURNING id`,
        [
          uid,
          collegeId,
          s.roll,
          s.branch,
          s.cgpa,
          s.backlogs,
          JSON.stringify(s.roles),
          s.github,
          s.repoUrl,
          s.github,
          s.leetcode,
          s.status,
          s.company,
          s.pkg,
          s.readiness,
          s.gender,
          s.category,
          `${s.name} — ${s.branch} Undergraduate (CGPA ${s.cgpa}). Target: ${s.roles.join(', ')}. GitHub: ${s.repoUrl}. LeetCode Solved: ${s.leetcode}.`,
        ]
      );
      const studentId = spRes.rows[0].id;
      insertedStudents.push({ studentId, userId: uid, collegeId, ...s });

      for (const [skillName, state, source, conf, tax, isExp] of s.skills) {
        await query(
          `INSERT INTO skills
           (student_id, college_id, name, taxonomy_code, state, source, confidence, evidence_summary, explanation, verified_by, verified_at, expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            studentId,
            collegeId,
            skillName,
            tax,
            state,
            source,
            conf,
            `Linked to ${source} (${s.repoUrl})`,
            state === 'Verified'
              ? `Verified with ${conf}% confidence via ${source}.`
              : state === 'Expired'
              ? `Proof is older than 12 months and needs fresh verification.`
              : state === 'Claimed'
              ? `Self-declared by student; awaiting code or assessment proof.`
              : `Linked to submitted project/assessment evidence.`,
            state === 'Verified' ? 'T&P Verification Engine' : null,
            state === 'Verified' ? '2026-09-15' : null,
            isExp ? '2025-10-01' : '2027-09-15',
          ]
        );
      }

      // Seed evidence item (GitHub Repo + Certificate)
      await query(
        `INSERT INTO evidence_items
         (student_id, college_id, type, title, source_url, linked_skills_json, status, ai_suggestion, verified_by, security_scan_status)
         VALUES ($1,$2,'github_repo',$3,$4,$5,$6,$7,$8,'Passed (0 secrets leaked)')`,
        [
          studentId,
          collegeId,
          `${s.name.split(' ')[0]}'s Production Repository`,
          s.repoUrl,
          JSON.stringify(s.skills.slice(0, 3).map((x) => x[0])),
          s.readiness > 70 ? 'Verified' : 'Pending',
          `AI Profiler recommends VERIFY (Confidence ${s.readiness}%): Consistent commits on main branch and clean modular structure.`,
          s.readiness > 70 ? 'Prof. Arvind Kulkarni' : null,
        ]
      );

      await query(
        `INSERT INTO evidence_items
         (student_id, college_id, type, title, source_url, qr_code_ref, linked_skills_json, status, ai_suggestion)
         VALUES ($1,$2,'certificate',$3,$4,$5,$6,$7,$8)`,
        [
          studentId,
          collegeId,
          `${s.roles[0]} Specialization Certificate`,
          'https://credentials.campusproof.edu/verify/cert-2026',
          `QR-MTU-${studentId}-2026`,
          JSON.stringify([s.skills[0]?.[0] || 'Python']),
          'Pending',
          'QR issuer signature valid; awaiting T&P officer confirmation.',
        ]
      );
    }
  }

  await seedCollegeStudents(vppcoeId, vppStudentsSeed);
  await seedCollegeStudents(spitId, spitStudentsSeed);

  const rahul = insertedStudents.find((s) => s.email === 'rahul.sharma@vppcoe.edu');
  const rohan = insertedStudents.find((s) => s.email === 'rohan.deshpande@vppcoe.edu');
  const ishita = insertedStudents.find((s) => s.email === 'ishita.verma@vppcoe.edu');

  // 6. Learning Tasks for Rahul
  if (rahul) {
    const tasks = [
      ['SQL', 'Window Functions & Query Optimization Set (15 Queries)', 'Complete 15 advanced SQL joins, CTEs, and indexing exercises to refresh expired SQL proof.', 'practice', '2026-12-18', 'pending'],
      ['SQL', 'Build Normalized E-Commerce Ledger Mini-Project', 'Design a 3NF PostgreSQL schema with transaction locks and push to GitHub for verification.', 'mini_project', '2026-12-22', 'pending'],
      ['Docker', 'Containerize Node.js + Postgres API with Multi-Stage Dockerfile', 'Publish Dockerfile & compose YAML to earn Verified Docker competency.', 'mini_project', '2026-12-28', 'submitted'],
    ];
    for (const [skill, title, desc, ttype, due, st] of tasks) {
      await query(
        `INSERT INTO learning_tasks (student_id, college_id, skill_name, title, description, task_type, due_date, status, submission_url)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [rahul.studentId, vppcoeId, skill, title, desc, ttype, due, st, st === 'submitted' ? 'https://github.com/expressjs/express' : null]
      );
    }
  }

  // 7. Mock Drives & Attempts
  const sampleAptitude = [
    { q: 'If a SQL query joins two tables of 10k rows without an index, what is the worst-case scan complexity?', options: ['O(1)', 'O(log N)', 'O(N * M)', 'O(N + M)'], ans: 2, topic: 'SQL' },
    { q: 'Which HTTP status code indicates a request conflicts with the current state of the server?', options: ['400', '403', '409', '422'], ans: 2, topic: 'Backend APIs' },
    { q: 'In a B+ Tree index, where are actual data record pointers stored?', options: ['Root node only', 'Internal nodes', 'Leaf nodes only', 'Hash buckets'], ans: 2, topic: 'SQL' },
    { q: 'What is the time complexity of finding shortest path in an unweighted graph using BFS?', options: ['O(V + E)', 'O(V^2)', 'O(E log V)', 'O(V log V)'], ans: 0, topic: 'DSA' },
    { q: 'Which isolation level prevents dirty reads and non-repeatable reads in PostgreSQL?', options: ['Read Uncommitted', 'Read Committed', 'Repeatable Read', 'None'], ans: 2, topic: 'SQL' },
  ];
  const sampleMachine = [
    { id: 1, title: 'Top 2 Salaries Per Department (SQL)', marks: 10, prompt: 'Write a PostgreSQL query using DENSE_RANK() to return the top 2 highest-paid employees per department.', starter: 'SELECT dept_id, emp_name, salary\nFROM (\n  -- your window function here\n) t\nWHERE rnk <= 2;' },
    { id: 2, title: 'Rate Limiter Sliding Window (JS/Python)', marks: 10, prompt: 'Implement allowRequest(userId, timestampSec) permitting max 5 requests per 60 seconds.', starter: 'function allowRequest(userId, timestampSec) {\n  // implement sliding window\n  return true;\n}' },
  ];
  const sampleInterview = [
    'Explain how connection pooling improves PostgreSQL throughput under high concurrency.',
    'Walk through a bug you solved in your GitHub project and how you verified the fix.',
    'How would you design an auditable eligibility engine without black-box scoring?',
  ];

  const md1Res = await query(
    `INSERT INTO mock_drives (college_id, title, target_role, aptitude_questions_json, machine_questions_json, interview_questions_json, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [
      vppcoeId,
      'Backend Developer Readiness Mock Drive #4',
      'Backend Developer',
      JSON.stringify(sampleAptitude),
      JSON.stringify(sampleMachine),
      JSON.stringify(sampleInterview),
      vppTnpId,
    ]
  );
  const md1Id = md1Res.rows[0].id;

  await query(
    `INSERT INTO mock_drives (college_id, title, target_role, aptitude_questions_json, machine_questions_json, interview_questions_json, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      vppcoeId,
      'Full Stack & Cloud Mock Drive #2',
      'Full Stack Engineer',
      JSON.stringify(sampleAptitude),
      JSON.stringify(sampleMachine),
      JSON.stringify(sampleInterview),
      vppTnpId,
    ]
  );

  if (rahul) {
    await query(
      `INSERT INTO mock_attempts (mock_drive_id, student_id, college_id, target_role, aptitude_score, aptitude_total, machine_score, machine_total, interview_score, interview_total, status, weak_topics_json, reason_codes_json, feedback)
       VALUES ($1,$2,$3,'Backend Developer',21,30,12,20,14,20,'Completed',$4,$5,$6)`,
      [
        md1Id,
        rahul.studentId,
        vppcoeId,
        JSON.stringify(['SQL Joins & Indexing', 'Problem Solving Edge Cases']),
        JSON.stringify(['APT-SQL-04: Missed B+ Tree & Isolation Qs', 'MT-SQL-02: Window function tie-handling']),
        'Strong API fundamentals; weak in SQL indexing and edge-case complexity analysis.',
      ]
    );
    await query(
      `INSERT INTO mock_attempts (mock_drive_id, student_id, college_id, target_role, aptitude_score, aptitude_total, machine_score, machine_total, interview_score, interview_total, status, weak_topics_json, reason_codes_json, feedback)
       VALUES ($1,$2,$3,'Backend Developer',18,30,10,20,12,20,'Completed',$4,$5,$6)`,
      [
        md1Id,
        rahul.studentId,
        vppcoeId,
        JSON.stringify(['SQL', 'System Design']),
        JSON.stringify(['APT-DSA-02: Graph traversal time complexity']),
        'Baseline attempt before GitHub Node.js verification.',
      ]
    );
  }

  // 8. Eligibility Policies & Campus Drives (VPPCOE + SPIT)
  const pol1Res = await query(
    `INSERT INTO eligibility_policies (college_id, name, version, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills, min_mock_score, created_by)
     VALUES ($1,$2,'v2.1',7.5,0,$3,2,40,$4) RETURNING id`,
    [vppcoeId, 'Tier-1 Product Engineering Policy', JSON.stringify(['CSE', 'IT', 'AIDS']), vppTnpId]
  );
  const pol1Id = pol1Res.rows[0].id;

  const pol2Res = await query(
    `INSERT INTO eligibility_policies (college_id, name, version, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills, min_mock_score, created_by)
     VALUES ($1,$2,'v1.4',6.8,1,$3,1,30,$4) RETURNING id`,
    [vppcoeId, 'Core & Associate Developer Policy', JSON.stringify(['CSE', 'IT', 'AIDS', 'EXTC']), vppTnpId]
  );
  const pol2Id = pol2Res.rows[0].id;

  const d1Res = await query(
    `INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, room, package_lpa, location, status, must_have_skills_json, preferred_skills_json, eligibility_policy_id, jd_version)
     VALUES ($1,$2,'TechCorp Global','Backend Developer','2026-12-12','Auditorium A (Slot 10:00 AM)',12.5,'Mumbai / Hybrid','approved',$3,$4,$5,'JD-TC-v2.0') RETURNING id`,
    [vppcoeId, vppRecruiterId, JSON.stringify(['Node.js', 'SQL']), JSON.stringify(['TypeScript', 'Docker']), pol1Id]
  );
  const d1Id = d1Res.rows[0].id;

  const d2Res = await query(
    `INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, room, package_lpa, location, status, must_have_skills_json, preferred_skills_json, eligibility_policy_id, jd_version)
     VALUES ($1,$2,'CloudScale Systems','Cloud Platform Associate','2026-12-16','Seminar Hall 2 (Slot 2:00 PM)',14.5,'Bengaluru','approved',$3,$4,$5,'JD-CS-v1.2') RETURNING id`,
    [vppcoeId, vppRecruiterId, JSON.stringify(['Python', 'Docker']), JSON.stringify(['Kubernetes', 'SQL']), pol1Id]
  );
  const d2Id = d2Res.rows[0].id;

  const d3Res = await query(
    `INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, room, package_lpa, location, status, must_have_skills_json, preferred_skills_json, eligibility_policy_id, jd_version)
     VALUES ($1,$2,'FinTech Labs','Junior Full Stack Engineer','2026-12-08','Lab 304 (Completed / Recent Interview)',11.0,'Mumbai','approved',$3,$4,$5,'JD-FT-v1.0') RETURNING id`,
    [vppcoeId, vppRecruiterId, JSON.stringify(['React', 'Node.js']), JSON.stringify(['SQL']), pol2Id]
  );
  const d3Id = d3Res.rows[0].id;

  // SPIT Drive
  await query(
    `INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, room, package_lpa, location, status, must_have_skills_json, preferred_skills_json, jd_version)
     VALUES ($1,$2,'CloudScale Systems','SDE-1 Distributed Systems','2026-12-14','SPIT Main Hall',18.0,'Bengaluru','approved',$3,$4,'JD-SPIT-v1.0')`,
    [spitId, vppRecruiterId, JSON.stringify(['Go', 'Docker', 'SQL']), JSON.stringify(['Kubernetes'])]
  );

  // 9. Drive Applications & Recent Interviews (visible to students appearing for interviews & college admin!)
  if (rahul) {
    await query(
      `INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage, interview_slot, interview_feedback)
       VALUES ($1,$2,$3,TRUE,$4,'v2.1','Interviewing','2026-12-12 10:30 AM — Panel 2','Strong Node.js architecture; SQL indexing round scheduled.')`,
      [
        d1Id,
        rahul.studentId,
        vppcoeId,
        JSON.stringify([
          { rule: 'CGPA >= 7.5', actual: '8.6', passed: true },
          { rule: 'Backlogs <= 0', actual: '0', passed: true },
          { rule: 'Branch in [CSE, IT, AIDS]', actual: 'CSE', passed: true },
          { rule: 'Verified Skills >= 2', actual: '3', passed: true },
        ]),
      ]
    );
    await query(
      `INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage, interview_slot, interview_feedback)
       VALUES ($1,$2,$3,FALSE,$4,'v2.1','Registered',NULL,'Blocked on Expired SQL & Unverified Docker proof')`,
      [
        d2Id,
        rahul.studentId,
        vppcoeId,
        JSON.stringify([
          { rule: 'CGPA >= 7.5', actual: '8.6', passed: true },
          { rule: 'Must-Have: Python (Verified)', actual: 'Verified', passed: true },
          { rule: 'Must-Have: Docker (Verified)', actual: 'Claimed (Not Verified)', passed: false },
        ]),
      ]
    );
    await query(
      `INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage, interview_slot, interview_feedback)
       VALUES ($1,$2,$3,TRUE,$4,'v1.4','Shortlisted','2026-12-08 02:15 PM — Panel 1','Cleared Technical Round 1; awaiting HR slot.')`,
      [
        d3Id,
        rahul.studentId,
        vppcoeId,
        JSON.stringify([{ rule: 'CGPA >= 6.8', actual: '8.6', passed: true }]),
      ]
    );
  }
  if (ishita) {
    await query(
      `INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage, interview_slot, interview_feedback)
       VALUES ($1,$2,$3,TRUE,$4,'v1.4','Interviewing','2026-12-08 03:00 PM — Panel 1','Excellent React & TypeScript live coding.')`,
      [d3Id, ishita.studentId, vppcoeId, JSON.stringify([{ rule: 'CGPA >= 6.8', actual: '8.4', passed: true }])]
    );
  }
  if (rohan) {
    await query(
      `INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage)
       VALUES ($1,$2,$3,FALSE,$4,'v2.1','Rejected')`,
      [
        d1Id,
        rohan.studentId,
        vppcoeId,
        JSON.stringify([
          { rule: 'CGPA >= 7.5', actual: '7.1', passed: false },
          { rule: 'Backlogs <= 0', actual: '1', passed: false },
        ]),
      ]
    );
  }

  // 10. Appeals, AI Approvals, Mentor Requests, Recruiter Shortlist, Bulk Mails, Support Tickets
  if (rahul) {
    await query(
      `INSERT INTO appeals (student_id, college_id, drive_id, decision_ref, reason, supporting_evidence_url, status, deadline)
       VALUES ($1,$2,$3,'ELIG-CS-2026-09','Submitted Docker multi-stage repo & PostgreSQL schema; requesting re-evaluation for CloudScale Systems drive.','https://github.com/expressjs/express','open','2026-12-14')`,
      [rahul.studentId, vppcoeId, d2Id]
    );
    await query(
      `INSERT INTO ai_approvals (college_id, student_id, suggestion_type, title, ai_suggestion, evidence_summary, confidence, impact_summary, status)
       VALUES ($1,$2,'skill_verification','Verify Docker Competency via Multi-Stage Repo','Approve Docker as Evidence-linked / Verified','Student submitted working Dockerfile & compose configuration in Learning Path.',86,'Unlocks eligibility for CloudScale Systems (14.5 LPA)','pending')`,
      [vppcoeId, rahul.studentId]
    );
    await query(
      `INSERT INTO mentor_requests (student_id, mentor_id, college_id, request_type, title, artifact_url, status, scheduled_at)
       VALUES ($1,$2,$3,'attestation','Attest Backend Express API Contribution & Code Quality','https://github.com/expressjs/express','pending','2026-12-10 04:00 PM')`,
      [rahul.studentId, vppMentorId, vppcoeId]
    );
    await query(
      `INSERT INTO recruiter_shortlists (recruiter_id, student_id, college_id, drive_id, match_reasons_json, status, notes)
       VALUES ($1,$2,$3,$4,$5,'shortlisted','Matched Node.js (Verified) + TypeScript (Verified) + 215 LeetCode problems')`,
      [vppRecruiterId, rahul.studentId, vppcoeId, d1Id, JSON.stringify(['Node.js Verified (92%)', 'TypeScript Verified (88%)', 'CGPA 8.6 >= 7.5'])]
    );
  }
  if (rohan) {
    await query(
      `INSERT INTO ai_approvals (college_id, student_id, suggestion_type, title, ai_suggestion, evidence_summary, confidence, impact_summary, status)
       VALUES ($1,$2,'support_flag','Flag Rohan Deshpande for Pre-Placement Mentor Support','Assign Mentor + SQL Workshop (Advisory Only)','Readiness 54%, 1 active backlog, 0 verified SQL proofs.',81,'Advisory support nudge — hidden from recruiters','pending')`,
      [vppcoeId, rohan.studentId]
    );
  }

  await query(
    `INSERT INTO bulk_mails (college_id, sender_id, template_name, subject, body, segment, recipient_count, status, sandbox_mode)
     VALUES ($1,$2,'Recruiter Drive Invitation 2026','Invitation: VPPCOE Campus Hiring Season 2026-27 (Evidence-Verified Talent)','Dear Partner, Explore verified skill graphs and zero-fabrication portfolios for our Class of 2026 cohort.','Approved Recruiters (18 companies)',18,'sent',TRUE)`,
    [vppcoeId, vppTnpId]
  );

  await query(
    `INSERT INTO support_tickets (college_id, user_id, subject, category, priority, status, metadata_json)
     VALUES ($1,$2,'Configure GitHub App Webhook for Cohort Auto-Refresh','Integrations','Medium','open',$3)`,
    [vppcoeId, vppCollegeAdminId, JSON.stringify({ tenantCode: 'VPPCOE', affectedModule: 'Evidence Centre' })]
  );

  // Notifications
  if (rahul) {
    await query(
      `INSERT INTO notifications (user_id, college_id, title, message, category)
       VALUES ($1,$2,'SQL Proof Expired','Your SQL lab proof is over 12 months old. Complete the 15-query practice set to re-verify.','warning')`,
      [rahul.userId, vppcoeId]
    );
    await query(
      `INSERT INTO notifications (user_id, college_id, title, message, category)
       VALUES ($1,$2,'Interview Slot Confirmed — TechCorp Global','Your interview is scheduled for Dec 12 at 10:30 AM (Panel 2).','success')`,
      [rahul.userId, vppcoeId]
    );
  }

  // Initial Audit Log entries
  await logAudit({
    collegeId: vppcoeId,
    universityId,
    actorId: vppTnpId,
    actorName: 'Prof. Arvind Kulkarni',
    actorRole: 'tnp_officer',
    action: 'ELIGIBILITY_POLICY_PUBLISHED',
    targetType: 'eligibility_policy',
    targetId: String(pol1Id),
    details: { name: 'Tier-1 Product Engineering Policy', minCgpa: 7.5, maxBacklogs: 0 },
    policyVersion: 'v2.1',
  });
  await logAudit({
    collegeId: vppcoeId,
    universityId,
    actorId: vppTnpId,
    actorName: 'Prof. Arvind Kulkarni',
    actorRole: 'tnp_officer',
    action: 'SKILL_EVIDENCE_VERIFIED',
    targetType: 'student',
    targetId: String(rahul?.studentId || 1),
    details: { skill: 'Node.js', source: 'GitHub Repo + Assessment', confidence: 92 },
    policyVersion: 'v2.1',
  });

  console.log('[Seed] CampusProof IQ database seeded successfully.');
  return { seeded: true };
}

if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  seedIfEmpty()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
