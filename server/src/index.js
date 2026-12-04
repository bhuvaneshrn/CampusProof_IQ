import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { seedIfEmpty } from './db/seed.js';
import { getDbMode } from './db/index.js';
import authRoutes from './routes/authRoutes.js';
import studentRoutes from './routes/studentRoutes.js';
import aiRoutes from './routes/aiRoutes.js';
import rolesRoutes from './routes/rolesRoutes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

const uploadDir = path.resolve(__dirname, '../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
app.use('/uploads', express.static(uploadDir));

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    platform: 'CampusProof IQ',
    dbMode: getDbMode(),
    apis: {
      groqResume: Boolean((process.env.GROQ_RESUME_API_KEY || '').trim()),
      groqChat: Boolean((process.env.GROQ_CHAT_API_KEY || '').trim()),
      deepgram: Boolean((process.env.DEEPGRAM_API_KEY || '').trim()),
      githubToken: Boolean((process.env.GITHUB_TOKEN || '').trim()),
    },
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api', rolesRoutes);

// Serve built client in production if present
const clientDist = path.resolve('client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

async function start() {
  await seedIfEmpty();
  app.listen(PORT, () => {
    console.log(`[CampusProof IQ] Server running on http://localhost:${PORT} (DB mode: ${getDbMode()})`);
  });
}

start().catch((err) => {
  console.error('[Startup Error]', err);
  process.exit(1);
});
