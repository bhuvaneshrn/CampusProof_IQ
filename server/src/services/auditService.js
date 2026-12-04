import crypto from 'crypto';
import { query, queryOne } from '../db/index.js';

export async function logAudit({
  collegeId = null,
  universityId = 1,
  actorId = null,
  actorName = 'System',
  actorRole = 'system',
  action,
  targetType = 'system',
  targetId = '',
  details = {},
  policyVersion = null,
}) {
  try {
    const lastLog = await queryOne('SELECT entry_hash FROM audit_logs ORDER BY id DESC LIMIT 1');
    const prevHash = lastLog?.entry_hash || 'GENESIS_0000000000000000';
    const payload = JSON.stringify({
      prevHash,
      collegeId,
      actorId,
      actorRole,
      action,
      targetType,
      targetId: String(targetId),
      details,
      policyVersion,
      ts: new Date().toISOString(),
    });
    const entryHash = crypto.createHash('sha256').update(payload).digest('hex').slice(0, 32);

    await query(
      `INSERT INTO audit_logs
       (college_id, university_id, actor_id, actor_name, actor_role, action, target_type, target_id, details_json, policy_version, prev_hash, entry_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        collegeId,
        universityId,
        actorId,
        actorName,
        actorRole,
        action,
        targetType,
        String(targetId),
        JSON.stringify(details),
        policyVersion,
        prevHash,
        entryHash,
      ]
    );
  } catch (err) {
    console.error('[AuditLog] Failed to record audit log:', err.message);
  }
}
