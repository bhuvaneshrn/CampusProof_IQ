import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import { newDb } from 'pg-mem';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

let pool = null;
let dbMode = 'pg-mem';

export function getDbMode() {
  return dbMode;
}

export async function initDb() {
  if (pool) return pool;

  const databaseUrl = (process.env.DATABASE_URL || '').trim();

  if (databaseUrl) {
    try {
      console.log('[DB] Connecting to Neon / External PostgreSQL...');
      const { Pool } = pg;
      const pgPool = new Pool({
        connectionString: databaseUrl,
        ssl: databaseUrl.includes('localhost') ? false : { rejectUnauthorized: false },
        connectionTimeoutMillis: 8000,
      });
      await pgPool.query('SELECT 1');
      pool = pgPool;
      dbMode = 'neon-postgres';
      console.log('[DB] Connected to PostgreSQL successfully.');
    } catch (err) {
      console.warn(`[DB] Could not reach Neon PostgreSQL (${err.message}). Falling back to built-in pg-mem PostgreSQL.`);
      const memDb = newDb({ autoCreateForeignKeyIndices: true });
      const { Pool } = memDb.adapters.createPg();
      pool = new Pool();
      dbMode = 'pg-mem-fallback';
    }
  } else {
    console.log('[DB] No DATABASE_URL found. Starting built-in PostgreSQL (pg-mem) with seeded demo data...');
    const memDb = newDb({ autoCreateForeignKeyIndices: true });
    const { Pool } = memDb.adapters.createPg();
    pool = new Pool();
    dbMode = 'pg-mem-demo';
  }

  const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf-8');
  const statements = schemaSql
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const stmt of statements) {
    await pool.query(stmt);
  }

  // Safe idempotent column migrations for pre-existing Neon PostgreSQL databases
  const mockMigrations = [
    "ALTER TABLE mock_drives ADD COLUMN rounds_count INTEGER DEFAULT 3",
    "ALTER TABLE mock_drives ADD COLUMN rounds_config_json TEXT DEFAULT '[\"Aptitude\",\"Machine Test\",\"Interview\"]'",
    "ALTER TABLE mock_drives ADD COLUMN scheduled_date TEXT DEFAULT '2026-12-20'",
    "ALTER TABLE mock_drives ADD COLUMN description TEXT DEFAULT ''",
  ];
  try {
    await pool.query('SELECT rounds_count FROM mock_drives LIMIT 1');
  } catch {
    for (const m of mockMigrations) {
      await pool.query(m).catch(() => {});
    }
  }

  return pool;
}

export async function query(text, params = []) {
  const p = await initDb();
  return p.query(text, params);
}

export async function queryOne(text, params = []) {
  const res = await query(text, params);
  return res.rows[0] || null;
}

export async function queryAll(text, params = []) {
  const res = await query(text, params);
  return res.rows;
}

export function safeJsonParse(str, fallback = null) {
  if (str === null || str === undefined) return fallback;
  if (typeof str === 'object') return str;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}
