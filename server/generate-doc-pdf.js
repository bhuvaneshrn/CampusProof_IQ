import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';

const outPath = path.resolve('CampusProof_IQ_Documentation_and_Credentials.pdf');
const doc = new PDFDocument({ margin: 45, size: 'A4' });
doc.pipe(fs.createWriteStream(outPath));

function sectionHeader(title) {
  doc.moveDown(0.7);
  doc.fontSize(13).fillColor('#312e81').text(title, { underline: true });
  doc.moveDown(0.3);
  doc.fillColor('#0f172a').fontSize(10);
}

// Cover Header
doc.rect(0, 0, doc.page.width, 95).fill('#1e1b4b');
doc.fillColor('#ffffff').fontSize(22).text('CampusProof IQ', 45, 25);
doc.fontSize(11).fillColor('#c7d2fe').text('Agentic Placement Intelligence Platform — Complete Technical Documentation & Credentials', 45, 53);
doc.fontSize(9).fillColor('#a5b4fc').text('Multi-Tenant EdTech • Evidence-Verified Skill Graphs • Neon PostgreSQL • Groq • Deepgram • GitHub API', 45, 70);

doc.y = 115;
doc.fillColor('#0f172a').fontSize(10);

sectionHeader('1. Platform Overview & Architecture');
doc.text(
  'CampusProof IQ replaces static PDF resumes and manual eligibility spreadsheets with an auditable, multi-tenant placement intelligence system. Every skill carries an evidence trail and state (Claimed, Observed, Evidence-linked, Verified, Expired). AI agents suggest profiles, gap-bridging paths, and resume drafts, while T&P Officers retain final approval authority.'
);

sectionHeader('2. Technology Stack & External APIs Used');
const stack = [
  ['Frontend', 'React 18, TypeScript, Vite 6, Tailwind CSS v4, Recharts (KPI & Fairness Charts), Lucide Icons'],
  ['Backend', 'Node.js, Express.js, JWT Authentication, bcryptjs Password Hashing, Multer File Uploads, PDFKit, pdf-parse'],
  ['Database', 'PostgreSQL (Neon DB ready via DATABASE_URL in server/.env) + built-in pg-mem PostgreSQL engine for zero-config demo mode (23 tables in schema.sql)'],
  ['Groq API #1 (Resume)', 'GROQ_RESUME_API_KEY — Powers Student AI Resume Generation & Enhancement + Admin Student Overview & Skill Proficiency % Breakdown'],
  ['Groq API #2 (Chat)', 'GROQ_CHAT_API_KEY — Powers Student AI Study Chatbot & Voice Consultant Advisory Answers'],
  ['Deepgram API', 'DEEPGRAM_API_KEY — Powers Voice Consultant Speech-to-Text (Nova-2) & Text-to-Speech (Aura Asteria)'],
  ['GitHub REST API', 'GITHUB_TOKEN (optional) — Live verification of repo owner/username, total contributors, languages %, name-wise commits, top committer on main branch, student languages & project overview'],
];
for (const [k, v] of stack) {
  doc.font('Helvetica-Bold').text(`• ${k}: `, { continued: true }).font('Helvetica').text(v);
}

sectionHeader('3. All 8 Roles, Portals & Key Implemented Capabilities');
const roles = [
  ['1. Student (12 Pages + 2 AI Assistants)', 'Self-registration (with GitHub link & Resume upload), Login GitHub link, Profile & Groq Resume Builder + PDF download, Evidence Centre (GitHub + QR Cert/Lab/Competition/Private Project), My Skills (5 states + re-verification), Target Role & Gap, Learning Path, 3-Round Mock Drive Simulator, Reports Trend, Drives & Eligibility (rule-by-rule + recent college interviews), Appeals, My Projects (GitHub Live Inspector + NDA), DPDP Privacy & Consent, AI Study Chatbot, Deepgram Voice Consultant.'],
  ['2. T&P Officer (16 Pages)', 'KPI Dashboard, Student Directory (tap for Groq Overview), Verification Queue (+ GitHub Inspector), AI Approval & Override Queue, Role Requirements, Declarative Eligibility Rules, Appeals Review, Mock Drive Setup, Drives & Calendar (clash detection + interviewing students), Bulk Mail, Recruiter Access, Cohort Heatmap & Industry Skill-Gap Profiler, Support Signals, Fairness Four-Fifths Diagnostic, NAAC/NIRF PDF Report Export, Tamper-Evident Audit Flight Recorder.'],
  ['3. Department Coordinator (6 Pages)', 'Department Readiness Dashboard, Students List (+ Student Overview), Skill Heatmap (+ GitHub Inspector), Drive Participation, Support List, Department Reports.'],
  ['4. College Administrator (8 Pages)', 'College Dashboard (Students Appearing for Interviews + Document Verification + Student Roster Overview), Create & Delete non-admin accounts in college, Departments & Batches, Policies & ESCO/O*NET/NSQF Taxonomy, College Analytics, Fairness Overview, Audit Logs, Settings & Integrations.'],
  ['5. University Administrator (6 Pages)', 'University Dashboard with Placed vs Unplaced Graph across both seeded colleges (VPPCOE & SPIT), Tap any college for full College KPI Graph Analysis, Cross-College Analytics, Create & Delete Accounts across colleges, Accreditation NAAC PDF Reports, University Policies, Audit Summary.'],
  ['6. Mentor / Assessor (6 Pages)', 'Assigned Students Dashboard, Attestation Requests (+ GitHub Inspector), Walkthrough/Viva Verification, Assessment Evaluation, Interview Rubric Review, History.'],
  ['7. Recruiter (7 Pages)', 'Dashboard, Post Requirement (T&P approval workflow), Consented Candidate Search (with match reasons, no hidden scores/NDA code), GitHub Verification, Shortlist, Interviews & Feedback, Offers & Outcomes.'],
  ['8. Main Admin / Platform Support (7 Pages)', 'Platform Health & DB/API status, Tenant Onboarding (create colleges), Global Create & Delete ANY account of ANY role, System Health, Connectors, Support Tickets, Security Events, Audit Access.'],
];
for (const [r, desc] of roles) {
  doc.font('Helvetica-Bold').text(r).font('Helvetica').text(`  ${desc}`);
  doc.moveDown(0.2);
}

doc.addPage();
sectionHeader('4. Configuration Guide (Neon PostgreSQL & API Keys)');
doc.text('Edit c:\\Users\\shyam\\OneDrive\\Desktop\\edtech\\server\\.env and supply your credentials:');
doc.moveDown(0.2);
doc.font('Courier').fontSize(9).text(
`PORT=5000
JWT_SECRET=your_secret_key
DATABASE_URL=postgresql://user:password@ep-xxx.aws.neon.tech/campusproof?sslmode=require
GROQ_RESUME_API_KEY=gsk_...
GROQ_CHAT_API_KEY=gsk_...
DEEPGRAM_API_KEY=...
GITHUB_TOKEN=ghp_... (optional, raises rate limit to 5000/hr)`
);
doc.font('Helvetica').fontSize(10);
doc.moveDown(0.3);
doc.text('Run Commands from project root:');
doc.font('Courier').fontSize(9).text('npm run build          # Builds client/dist\nnpm start              # Starts Express API + serves built UI on http://localhost:5000');
doc.font('Helvetica').fontSize(10);

sectionHeader('5. All Demo Login Credentials (Privileged MFA Demo OTP: 123456)');
const creds = [
  ['Main Admin (Platform)', 'mainadmin@campusproof.edu', 'Admin@123', 'MFA: 123456'],
  ['University Admin (MTU)', 'univadmin@mtu.edu', 'Univ@123', 'MFA: 123456'],
  ['College Admin (VPPCOE)', 'collegeadmin@vppcoe.edu', 'College@123', 'MFA: 123456'],
  ['College Admin (SPIT)', 'collegeadmin@spit.edu', 'College@123', 'MFA: 123456'],
  ['T&P Officer (VPPCOE)', 'tnp@vppcoe.edu', 'Tnp@123', 'MFA: 123456'],
  ['T&P Officer (SPIT)', 'tnp@spit.edu', 'Tnp@123', 'MFA: 123456'],
  ['Dept Coordinator (VPPCOE CSE)', 'dept@vppcoe.edu', 'Dept@123', 'No MFA'],
  ['Mentor / Assessor (VPPCOE)', 'mentor@vppcoe.edu', 'Mentor@123', 'No MFA'],
  ['Recruiter (TechCorp)', 'recruiter@techcorp.io', 'Recruiter@123', 'No MFA'],
  ['Student (VPPCOE - Rahul)', 'rahul.sharma@vppcoe.edu', 'Student@123', 'Self-Register Enabled'],
  ['Student (SPIT - Aditya)', 'aditya.joshi@spit.edu', 'Student@123', 'Self-Register Enabled'],
];

for (const [role, email, pass, mfa] of creds) {
  doc.font('Helvetica-Bold').text(`${role}: `, { continued: true })
     .font('Courier').text(`${email}  |  ${pass}  |  ${mfa}`);
}

doc.moveDown(0.6);
doc.font('Helvetica').fontSize(9).fillColor('#475569').text(
  'Note: All 8 roles include "Portal Settings (Password)" in the sidebar and top bar to change passwords anytime. Students can also create new accounts via the "Student Self-Register" tab.'
);

doc.end();
console.log('Generated PDF:', outPath);
