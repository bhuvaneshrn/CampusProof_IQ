import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDb, getDbMode } from './src/db/index.js';
import { seedIfEmpty } from './src/db/seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env') });

async function check() {
  console.log('=== Checking Configured APIs & Neon DB ===');
  const results = {};

  // 1. Neon PostgreSQL
  try {
    await initDb();
    await seedIfEmpty();
    results.neonPostgres = { ok: true, mode: getDbMode() };
    console.log(`✓ Neon PostgreSQL: Connected & Seeded (mode: ${getDbMode()})`);
  } catch (err) {
    results.neonPostgres = { ok: false, error: err.message };
    console.error(`✗ Neon PostgreSQL Failed:`, err.message);
  }

  // 2. Groq Resume API
  const resumeKey = (process.env.GROQ_RESUME_API_KEY || '').trim();
  if (!resumeKey) {
    console.log('✗ GROQ_RESUME_API_KEY: Not set in server/.env');
  } else {
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resumeKey}` },
        body: JSON.stringify({
          model: process.env.GROQ_RESUME_MODEL || 'openai/gpt-oss-120b',
          messages: [{ role: 'user', content: 'Reply with OK' }],
          max_tokens: 10,
        }),
      });
      const j = await r.json();
      if (r.ok) console.log(`✓ GROQ_RESUME_API_KEY: Working (${j.model || 'ok'})`);
      else console.error(`✗ GROQ_RESUME_API_KEY Error ${r.status}:`, j.error?.message || j);
    } catch (e) {
      console.error(`✗ GROQ_RESUME_API_KEY Failed:`, e.message);
    }
  }

  // 3. Groq Chat API
  const chatKey = (process.env.GROQ_CHAT_API_KEY || '').trim();
  if (!chatKey) {
    console.log('✗ GROQ_CHAT_API_KEY: Not set in server/.env');
  } else {
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chatKey}` },
        body: JSON.stringify({
          model: process.env.GROQ_CHAT_MODEL || 'openai/gpt-oss-20b',
          messages: [{ role: 'user', content: 'Reply with OK' }],
          max_tokens: 10,
        }),
      });
      const j = await r.json();
      if (r.ok) console.log(`✓ GROQ_CHAT_API_KEY: Working (${j.model || 'ok'})`);
      else console.error(`✗ GROQ_CHAT_API_KEY Error ${r.status}:`, j.error?.message || j);
    } catch (e) {
      console.error(`✗ GROQ_CHAT_API_KEY Failed:`, e.message);
    }
  }

  // 4. Deepgram API
  const dgKey = (process.env.DEEPGRAM_API_KEY || '').trim();
  if (!dgKey) {
    console.log('✗ DEEPGRAM_API_KEY: Not set in server/.env');
  } else {
    try {
      const r = await fetch('https://api.deepgram.com/v1/speak?model=aura-asteria-en', {
        method: 'POST',
        headers: { Authorization: `Token ${dgKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'CampusProof IQ voice check.' }),
      });
      if (r.ok) {
        console.log(`✓ DEEPGRAM_API_KEY: Working (TTS Aura audio generated)`);
      } else {
        const txt = await r.text();
        console.error(`✗ DEEPGRAM_API_KEY Error ${r.status}:`, txt.slice(0, 150));
      }
    } catch (e) {
      console.error(`✗ DEEPGRAM_API_KEY Failed:`, e.message);
    }
  }

  // 5. GitHub API
  const ghToken = (process.env.GITHUB_TOKEN || '').trim();
  try {
    const headers = { 'User-Agent': 'CampusProof-IQ' };
    if (ghToken) headers.Authorization = `Bearer ${ghToken}`;
    const r = await fetch('https://api.github.com/rate_limit', { headers });
    const j = await r.json();
    if (r.ok) {
      console.log(`✓ GitHub API: Working (Remaining: ${j.rate?.remaining}/${j.rate?.limit}, Token set: ${Boolean(ghToken)})`);
    } else {
      console.error(`✗ GitHub API Error ${r.status}:`, j.message);
    }
  } catch (e) {
    console.error(`✗ GitHub API Failed:`, e.message);
  }

  process.exit(0);
}

check();
