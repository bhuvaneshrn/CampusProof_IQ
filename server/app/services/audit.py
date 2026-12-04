import hashlib
import json
from datetime import datetime, timezone
from typing import Any, Optional

from ..db import query, query_one


def log_audit(
    action: str,
    college_id: Optional[int] = None,
    university_id: Optional[int] = 1,
    actor_id: Optional[int] = None,
    actor_name: str = "System",
    actor_role: str = "system",
    target_type: str = "system",
    target_id: Any = "",
    details: Optional[dict] = None,
    policy_version: Optional[str] = None,
):
    try:
        last_log = query_one("SELECT entry_hash FROM audit_logs ORDER BY id DESC LIMIT 1")
        prev_hash = (last_log or {}).get("entry_hash") or "GENESIS_0000000000000000"
        payload = json.dumps(
            {
                "prevHash": prev_hash,
                "collegeId": college_id,
                "actorId": actor_id,
                "actorRole": actor_role,
                "action": action,
                "targetType": target_type,
                "targetId": str(target_id),
                "details": details or {},
                "policyVersion": policy_version,
                "ts": datetime.now(timezone.utc).isoformat(),
            },
            sort_keys=True,
        )
        entry_hash = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:32]

        query(
            """INSERT INTO audit_logs
               (college_id, university_id, actor_id, actor_name, actor_role, action, target_type, target_id, details_json, policy_version, prev_hash, entry_hash)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)""",
            [
                college_id,
                university_id,
                actor_id,
                actor_name,
                actor_role,
                action,
                target_type,
                str(target_id),
                json.dumps(details or {}),
                policy_version,
                prev_hash,
                entry_hash,
            ],
        )
    except Exception as err:
        print(f"[AuditLog] Failed to record audit log: {err}")
