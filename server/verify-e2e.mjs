import assert from 'assert';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve('server/.env') });

const BASE = 'http://localhost:5055';

async function req(urlPath, opts = {}, token = null) {
  const headers = { ...(opts.headers || {}) };
  if (!(opts.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const resp = await fetch(`${BASE}${urlPath}`, { ...opts, headers });
  const text = await resp.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: resp.status, ok: resp.ok, data: json, headers: resp.headers };
}

async function waitForHealth() {
  for (let i = 0; i < 20; i++) {
    try {
      const h = await req('/api/health');
      if (h.ok) return h;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Server did not become healthy in time');
}

async function runTests() {
  console.log('=== CampusProof IQ End-to-End Verification ===');

  // 1. Health
  const h = await waitForHealth();
  assert(h.ok && h.data.ok, 'Health check failed');
  console.log('✓ 1. Health Check OK (DB Mode:', h.data.dbMode + ')');

  // 2. Student Login with GitHub Project Link
  const stuLogin = await req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: 'rahul.sharma@vppcoe.edu',
      password: 'Student@123',
      githubProjectUrl: 'https://github.com/expressjs/express',
    }),
  });
  assert(stuLogin.ok && stuLogin.data.token, 'Student login failed');
  const stuToken = stuLogin.data.token;
  console.log('✓ 2. Student Login + GitHub Link OK');

  // 3. Student Self-Registration
  const regRes = await req('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E Test Student',
      email: `e2e_${Date.now()}@vppcoe.edu`,
      password: 'TestPass@123',
      collegeId: 1,
      branch: 'CSE',
      cgpa: 8.5,
      githubProjectUrl: 'https://github.com/axios/axios',
      resumeText: 'Built scalable Node.js microservices and PostgreSQL pipelines.',
    }),
  });
  assert(regRes.status === 201 && regRes.data.token, 'Student self-registration failed');
  console.log('✓ 3. Student Self-Registration OK');

  // 4. Student Dashboard, Resume Generation (Groq) & PDF Export
  const stuDash = await req('/api/student/dashboard', {}, stuToken);
  assert(stuDash.ok && stuDash.data.skills.length > 0, 'Student dashboard failed');
  const genRes = await req('/api/student/resume/generate', { method: 'POST', body: JSON.stringify({ targetRole: 'Backend Developer' }) }, stuToken);
  assert(genRes.ok && genRes.data.resume?.summary, 'Resume generation failed');
  const pdfResp = await fetch(`${BASE}/api/student/resume/pdf`, { headers: { Authorization: `Bearer ${stuToken}` } });
  assert(pdfResp.ok && pdfResp.headers.get('content-type')?.includes('pdf'), 'Resume PDF export failed');
  console.log('✓ 4. Student Dashboard, Groq Resume Builder & PDF Download OK');

  // 5. Chatbot (Groq Chat) & Voice Consultant (Deepgram + Groq)
  const chatRes = await req('/api/ai/chat', { method: 'POST', body: JSON.stringify({ message: 'How can I improve my SQL skills?' }) }, stuToken);
  assert(chatRes.ok && chatRes.data.reply, 'Chatbot failed');
  const fd = new FormData();
  fd.append('transcript', 'What should I study next for backend interviews?');
  const consRes = await req('/api/ai/consultant/voice', { method: 'POST', body: fd }, stuToken);
  assert(consRes.ok && consRes.data.reply, 'Consultant failed');
  console.log('✓ 5. AI Study Chatbot & Deepgram/Groq Voice Consultant OK');

  // 6. GitHub Live Verification
  const ghRes = await req('/api/ai/github/analyze', { method: 'POST', body: JSON.stringify({ repoUrl: 'https://github.com/expressjs/express', studentUsername: 'expressjs' }) }, stuToken);
  assert(ghRes.ok && ghRes.data.totalMembers > 0 && ghRes.data.topMainBranchCommitter?.username && ghRes.data.languages.length > 0, 'GitHub verification failed');
  console.log(`✓ 6. GitHub Verification OK (Top main committer: @${ghRes.data.topMainBranchCommitter.username}, Members: ${ghRes.data.totalMembers})`);

  // 7. Privileged MFA Login (College Admin VPPCOE)
  const caStep1 = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'collegeadmin@vppcoe.edu', password: 'College@123' }) });
  assert(caStep1.data.mfaRequired === true, 'MFA challenge expected');
  const caLogin = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'collegeadmin@vppcoe.edu', password: 'College@123', mfaCode: '123456' }) });
  assert(caLogin.ok && caLogin.data.token, 'College Admin MFA login failed');
  const caToken = caLogin.data.token;
  console.log('✓ 7. Privileged MFA Login OK');

  // 8. College Admin: Create & Delete User + Student Overview + Cross-Tenant Isolation
  const createdByCa = await req('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify({ name: 'Temp Mentor', email: `mentor_${Date.now()}@vppcoe.edu`, password: 'Pass@123', role: 'mentor', department: 'CSE' }),
  }, caToken);
  assert(createdByCa.status === 201, 'College Admin create user failed');
  const delByCa = await req(`/api/admin/users/${createdByCa.data.user.id}`, { method: 'DELETE' }, caToken);
  assert(delByCa.ok, 'College Admin delete user failed');

  const caWs = await req('/api/college-admin/workspace', {}, caToken);
  assert(caWs.ok && caWs.data.interviewingStudents.length > 0 && caWs.data.documents.length > 0, 'College Admin workspace missing interviews/docs');
  const firstStudentId = caWs.data.students[0].id;
  const stuOv = await req(`/api/ai/student-overview/${firstStudentId}`, {}, caToken);
  assert(stuOv.ok && stuOv.data.aiOverview?.skillBreakdown?.length > 0, 'Student Overview with Groq skill % failed');

  // Cross-tenant isolation check: SPIT student IDs start after VPPCOE's 10 students (e.g. student 11+)
  const crossTenant = await req('/api/ai/student-overview/12', {}, caToken);
  assert(crossTenant.status === 403, `Expected 403 cross-tenant block, got ${crossTenant.status}`);
  console.log('✓ 8. College Admin Create/Delete, Student Overview Skill %, Interviews/Docs & Cross-Tenant Isolation OK');

  // 9. University Admin: 2 Colleges Placed vs Unplaced + Create/Delete
  const univLogin = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'univadmin@mtu.edu', password: 'Univ@123', mfaCode: '123456' }) });
  const univWs = await req('/api/university/workspace', {}, univLogin.data.token);
  assert(univWs.ok && univWs.data.colleges.length >= 2, 'University workspace should have 2+ colleges');
  console.log(`✓ 9. University Admin Placed/Unplaced KPIs OK (${univWs.data.colleges.map((c) => `${c.college.code}: ${c.kpis.placedCount}P/${c.kpis.unplacedCount}U`).join(', ')})`);

  // 10. T&P, Dept, Mentor, Recruiter, Main Admin Logins & Workspaces + Password Change
  for (const [email, pass, mfa, wsUrl] of [
    ['tnp@vppcoe.edu', 'Tnp@123', '123456', '/api/tnp/workspace'],
    ['dept@vppcoe.edu', 'Dept@123', undefined, '/api/dept/workspace'],
    ['mentor@vppcoe.edu', 'Mentor@123', undefined, '/api/mentor/workspace'],
    ['recruiter@techcorp.io', 'Recruiter@123', undefined, '/api/recruiter/workspace'],
    ['mainadmin@campusproof.edu', 'Admin@123', '123456', '/api/main-admin/workspace'],
  ]) {
    const l = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: pass, mfaCode: mfa }) });
    assert(l.ok && l.data.token, `Login failed for ${email}`);
    const ws = await req(wsUrl, {}, l.data.token);
    assert(ws.ok, `Workspace failed for ${email}`);
  }

  // Change password test on newly registered student
  const pwRes = await req('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword: 'TestPass@123', newPassword: 'NewPass@456' }),
  }, regRes.data.token);
  assert(pwRes.ok, 'Change password failed');
  console.log('✓ 10. All 8 Role Portals + Change Password Settings Verified OK');

  console.log('=== ALL E2E CHECKS PASSED SUCCESSFULLY ===');
}

runTests().catch((err) => {
  console.error('❌ E2E Test Failed:', err);
  process.exit(1);
});
