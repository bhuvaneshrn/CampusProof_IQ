"""Main Admin console: live health, integration connectors, audit search and integrity, security posture.
Every route here is main_admin only. Mount at prefix /api."""
import json
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from .. import observability
from ..auth import PRIVILEGED_ROLES, require_roles
from ..db import query, query_all, query_one
from ..services import health, integrations
from ..services.audit import PLATFORM_CHAIN, log_audit, verify_chain

router = APIRouter()
MAIN_ADMIN = require_roles("main_admin")


def _expected_head() -> Optional[str]:
    try:
        from ..main import migration_head
        return migration_head
    except Exception:
        return None


def _audit_platform(user: dict, action: str, target_type: str, target_id: Any, details: dict) -> None:
    log_audit(action, college_id=None, university_id=user.get("universityId"), actor_id=user["id"], actor_name=user["name"],
              actor_role=user["role"], target_type=target_type, target_id=str(target_id), details=details)


# ------------------------------------------------------------------------------------------ health
@router.get("/main-admin/health")
def system_health(current_user: dict = Depends(MAIN_ADMIN)):
    """Runs every check live (and records the result for uptime history)."""
    result = health.run_checks(_expected_head())
    result["integrations"] = [integrations.connector_summary(cid, live_db_check=False)
                              for cid in integrations.CONNECTORS if cid != "database"]
    return result


@router.get("/main-admin/health/history")
def system_health_history(hours: int = Query(168, ge=1, le=720), current_user: dict = Depends(MAIN_ADMIN)):
    return health.history(hours)


# ------------------------------------------------------------------------------------------ connectors
def _connector_or_404(cid: str) -> dict:
    meta = integrations.CONNECTORS.get(cid)
    if not meta:
        raise HTTPException(status_code=404, detail="Unknown connector.")
    return meta


@router.get("/main-admin/connectors")
def list_connectors(current_user: dict = Depends(MAIN_ADMIN)):
    integrations.flush_events()
    return {"connectors": [integrations.connector_summary(cid) for cid in integrations.CONNECTORS],
            "credentialStorageAvailable": integrations._cipher() is not None}


@router.get("/main-admin/connectors/{cid}/events")
def connector_events(cid: str, failuresOnly: bool = Query(False), limit: int = Query(50, ge=1, le=200),
                     current_user: dict = Depends(MAIN_ADMIN)):
    _connector_or_404(cid)
    integrations.flush_events()
    return {"connector": cid, "events": integrations.recent_events(cid, limit, failuresOnly)}


@router.post("/main-admin/connectors/{cid}/test")
def test_connector(cid: str, current_user: dict = Depends(MAIN_ADMIN)):
    _connector_or_404(cid)
    result = integrations.test_connector(cid)
    _audit_platform(current_user, "INTEGRATION_TESTED", "integration", cid, {"ok": result["ok"], "statusCode": result["statusCode"]})
    return {"result": result, "connector": integrations.connector_summary(cid, live_db_check=False)}


@router.post("/main-admin/connectors/{cid}/reconnect")
def reconnect_connector(cid: str, current_user: dict = Depends(MAIN_ADMIN)):
    _connector_or_404(cid)
    result = integrations.reconnect_connector(cid)
    _audit_platform(current_user, "INTEGRATION_RECONNECTED", "integration", cid,
                    {"ok": result["ok"], "idleConnectionsReset": result.get("idleConnectionsReset", 0)})
    return {"result": result, "connector": integrations.connector_summary(cid, live_db_check=False)}


@router.put("/main-admin/connectors/{cid}/credential")
def update_credential(cid: str, body: Dict[str, Any], current_user: dict = Depends(MAIN_ADMIN)):
    meta = _connector_or_404(cid)
    if not meta.get("secret"):
        raise HTTPException(status_code=400, detail="This connector is configured through the deployment environment (DATABASE_URL).")
    previous_source = integrations.credential_source(meta["secret"])
    try:
        integrations.set_secret(meta["secret"], str(body.get("value") or ""))
    except integrations.CredentialError as err:
        raise HTTPException(status_code=400, detail=str(err))
    result = integrations.test_connector(cid, source="test")
    # The audit records THAT the credential changed and the outcome, never the value.
    _audit_platform(current_user, "INTEGRATION_CREDENTIAL_UPDATED", "integration", cid,
                    {"credential": meta["secret"], "previousSource": previous_source, "newSource": "console",
                     "result": "verified" if result["ok"] else "saved, test failed"})
    return {"result": result, "connector": integrations.connector_summary(cid, live_db_check=False)}


@router.delete("/main-admin/connectors/{cid}/credential")
def clear_credential(cid: str, current_user: dict = Depends(MAIN_ADMIN)):
    meta = _connector_or_404(cid)
    if not meta.get("secret"):
        raise HTTPException(status_code=400, detail="This connector has no console-managed credential.")
    try:
        removed = integrations.clear_secret(meta["secret"])
    except integrations.CredentialError as err:
        raise HTTPException(status_code=400, detail=str(err))
    _audit_platform(current_user, "INTEGRATION_CREDENTIAL_REMOVED", "integration", cid,
                    {"credential": meta["secret"], "removed": removed,
                     "fallback": "environment" if (os.getenv(meta["secret"]) or "").strip() else "none"})
    return {"connector": integrations.connector_summary(cid, live_db_check=False)}


@router.get("/main-admin/github/monitor")
def github_monitor(current_user: dict = Depends(MAIN_ADMIN)):
    """GitHub connector status plus whether repository verification results are actually being stored."""
    integrations.flush_events()
    since = (datetime.now(timezone.utc) - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S")
    repos = query_all("SELECT github_analysis_json, created_at FROM evidence_items WHERE type = 'github_repo' ORDER BY id DESC LIMIT 500")
    analysed = failed = missing = 0
    for r in repos:
        try:
            analysis = json.loads(r.get("github_analysis_json") or "null")
        except Exception:
            analysis = None
        if not analysis:
            missing += 1
        elif analysis.get("analysisFailed") or not analysis.get("live"):
            failed += 1
        else:
            analysed += 1
    last_verified = query_one("SELECT ts, created_at FROM audit_logs WHERE action = 'GITHUB_REPO_VERIFIED' ORDER BY id DESC LIMIT 1")
    recent_verifications = query_one("SELECT COUNT(*) AS cnt FROM audit_logs WHERE action = 'GITHUB_REPO_VERIFIED' AND created_at >= $1", [since])
    return {
        "connector": integrations.connector_summary("github", live_db_check=False),
        "verificationSync": {
            "repositoryEvidence": len(repos), "analysed": analysed, "analysisFailed": failed, "notAnalysed": missing,
            "lastVerificationAt": (last_verified or {}).get("ts") or (str(last_verified["created_at"]) if last_verified else None),
            "verificationsLast7Days": int((recent_verifications or {}).get("cnt") or 0),
            "synchronised": failed == 0 and missing == 0,
        },
    }


# ------------------------------------------------------------------------------------------ audit
AUDIT_CATEGORIES = {
    "configuration": ("INTEGRATION_", "BRANDING_", "COLLEGE_", "UNIVERSITY_POLICIES", "ELIGIBILITY_POLICY", "DEPARTMENT_",
                      "ADMIN_USER", "USER_", "MOCK_DRIVE_", "MOCK_INTERVIEW_", "DRIVE_", "RECRUITER_STATUS", "BULK_MAIL"),
    "assessment": ("MENTOR_", "EVIDENCE_", "SKILL_", "MOCK_", "AI_SUGGESTION_", "INTERVIEW_", "GITHUB_", "APPEAL_", "ELIGIBILITY_"),
    "security": ("LOGIN", "MFA_", "PASSWORD", "ACCOUNT_", "SESSION"),
    "support": ("SUPPORT_TICKET_",),
}


@router.get("/main-admin/audit")
def search_audit(q: Optional[str] = Query(None), category: Optional[str] = Query(None), action: Optional[str] = Query(None),
                 actorRole: Optional[str] = Query(None), collegeId: Optional[int] = Query(None),
                 dateFrom: Optional[str] = Query(None), dateTo: Optional[str] = Query(None),
                 limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
                 current_user: dict = Depends(MAIN_ADMIN)):
    where, params = [], []

    def add(clause, *values):
        for v in values:
            params.append(v)
            clause = clause.replace("?", f"${len(params)}", 1)
        where.append(clause)

    if q:
        term = f"%{q.strip().lower()[:100]}%"
        add("(LOWER(action) LIKE ? OR LOWER(actor_name) LIKE ? OR LOWER(target_id) LIKE ? OR LOWER(details_json) LIKE ?)", term, term, term, term)
    if category:
        prefixes = AUDIT_CATEGORIES.get(category)
        if not prefixes:
            raise HTTPException(status_code=400, detail="Unknown category.")
        ors = []
        for p in prefixes:
            params.append(p + "%")
            ors.append(f"action LIKE ${len(params)}")
        where.append("(" + " OR ".join(ors) + ")")
    if action:
        add("action = ?", action)
    if actorRole:
        add("actor_role = ?", actorRole)
    if collegeId is not None:
        if collegeId == 0:
            where.append("college_id IS NULL")
        else:
            add("college_id = ?", collegeId)
    for value, op in ((dateFrom, ">="), (dateTo, "<")):
        if value:
            try:
                parsed = datetime.fromisoformat(value)
            except ValueError:
                raise HTTPException(status_code=400, detail="Dates must be ISO formatted (YYYY-MM-DD).")
            if op == "<" and len(value) <= 10:
                parsed += timedelta(days=1)                     # dateTo is inclusive of the whole day
            add(f"created_at {op} ?", parsed.strftime("%Y-%m-%d %H:%M:%S"))
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    total = int((query_one(f"SELECT COUNT(*) AS cnt FROM audit_logs{clause}", params) or {}).get("cnt") or 0)
    rows = query_all(
        f"""SELECT a.id, a.college_id, a.actor_id, a.actor_name, a.actor_role, a.action, a.target_type, a.target_id, a.details_json,
                   a.chain_key, a.seq, a.ts, a.created_at, a.entry_hash, a.prev_hash, c.code AS college_code
            FROM (SELECT * FROM audit_logs{clause} ORDER BY id DESC LIMIT {int(limit)} OFFSET {int(offset)}) a
            LEFT JOIN colleges c ON c.id = a.college_id
            ORDER BY a.id DESC""", params)
    for r in rows:
        try:
            r["details"] = json.loads(r.pop("details_json") or "{}")
        except Exception:
            r["details"] = {}
        r["created_at"] = str(r["created_at"]) if r.get("created_at") else None
    actions = [r["action"] for r in query_all("SELECT DISTINCT action FROM audit_logs ORDER BY action")]
    return {"total": total, "limit": limit, "offset": offset, "entries": rows, "actions": actions,
            "categories": list(AUDIT_CATEGORIES)}


ANCHOR_PREFIX = "audit_anchor:"


def _check_anchor(chain_key: int, result: dict) -> dict:
    """Compare the chain with the head recorded at the previous verification. Rewriting or deleting the newest rows
    cannot be seen by the hash chain alone; a mismatch with the stored anchor reveals it."""
    row = query_one("SELECT value FROM system_settings WHERE key = $1", [ANCHOR_PREFIX + str(chain_key)])
    anchor = json.loads(row["value"]) if row and row.get("value") else None
    status = {"anchoredSeq": None, "anchoredAt": None, "matches": None}
    if anchor:
        status.update(anchoredSeq=anchor["seq"], anchoredAt=anchor["at"])
        at_seq = query_one("SELECT entry_hash FROM audit_logs WHERE chain_key = $1 AND seq = $2", [chain_key, anchor["seq"]])
        status["matches"] = bool(at_seq) and at_seq["entry_hash"] == anchor["hash"]
    if result["ok"] and result.get("headSeq") and status["matches"] is not False:
        value = json.dumps({"seq": result["headSeq"], "hash": result["headHash"], "at": datetime.now(timezone.utc).isoformat()})
        query("""INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP""",
              [ANCHOR_PREFIX + str(chain_key), value])
    return status


@router.get("/main-admin/tenancy/check")
def tenancy_check(current_user: dict = Depends(MAIN_ADMIN)):
    """Rows that point across colleges, and whether this database respects its silo setting. Ids and counts only."""
    from ..services import tenancy
    return tenancy.report()


@router.get("/main-admin/authz-matrix")
def authz_matrix(request: Request, current_user: dict = Depends(MAIN_ADMIN)):
    """Which roles can call which routes, read from the running application (not from a document that can go stale)."""
    from ..services import authz
    return {**authz.matrix(request.app), "routes": authz.route_access(request.app)}


@router.get("/main-admin/security/keys")
def key_separation(current_user: dict = Depends(MAIN_ADMIN)):
    """Which secrets are set, whether any two share a value, and the rate-limit configuration. Names and verdicts only, never a key."""
    from ..services import keysep, ratelimit
    return {**keysep.report(), "rateLimits": {"enabled": ratelimit.enabled(), "perMinute": ratelimit.limits(), "store": ratelimit.store()}}


@router.get("/main-admin/security/github-token")
def github_token_scopes(current_user: dict = Depends(MAIN_ADMIN)):
    """Whether the GitHub token the server uses could write to repositories. It should be read-only: the platform only reads public data."""
    from anyio import from_thread
    from ..services import github
    return from_thread.run(github.token_scope_report)


@router.get("/main-admin/rollout")
def rollout_status(current_user: dict = Depends(MAIN_ADMIN)):
    from ..services import rollout
    return rollout.university_rollout()


@router.get("/university/rollout")
def university_rollout_status(current_user: dict = Depends(require_roles("university_admin", "main_admin"))):
    """Go-live readiness of each college in the caller's university (a Main Admin sees every university)."""
    from ..services import rollout
    out = rollout.university_rollout(None if current_user["role"] == "main_admin" else current_user.get("universityId"))
    if current_user["role"] != "main_admin":
        out.pop("keys", None)                          # platform secrets are not a university's business
    return out


@router.get("/main-admin/audit/integrity")
def audit_integrity(current_user: dict = Depends(MAIN_ADMIN)):
    chain_keys = [int(r["chain_key"]) for r in query_all("SELECT DISTINCT chain_key FROM audit_logs WHERE chain_key IS NOT NULL ORDER BY chain_key")]
    colleges = {c["id"]: c for c in query_all("SELECT id, code, name FROM colleges")}
    chains = []
    for key in chain_keys:
        result = verify_chain(key)
        anchor = _check_anchor(key, result)
        tamper = "intact"
        if not result["ok"]:
            tamper = "broken"
        elif anchor["matches"] is False:
            tamper = "anchor_mismatch"
        label = "Platform" if key == PLATFORM_CHAIN else (colleges.get(key) or {}).get("code") or f"College {key}"
        chains.append({**result, "label": label, "anchor": anchor, "tamperStatus": tamper})
    overall = "intact" if all(c["tamperStatus"] == "intact" for c in chains) else "tampering_detected"
    _audit_platform(current_user, "AUDIT_INTEGRITY_VERIFIED", "audit", "all",
                    {"chains": len(chains), "overall": overall, "broken": [c["chainKey"] for c in chains if c["tamperStatus"] != "intact"]})
    return {"overall": overall, "checkedAt": datetime.now(timezone.utc).isoformat(), "chains": chains,
            "note": "Each chain is recomputed from stored rows: sequence gaps, broken links, altered fields and invalid "
                    "timestamps are detected. Deleting or rewriting the newest rows is detected against the head anchored "
                    "at the previous verification."}


# ------------------------------------------------------------------------------------------ security posture
TENANT_TABLES_FOR_CHECK = ("student_profiles", "evidence_items", "skills", "drives", "drive_applications", "appeals", "mock_attempts")
COLLEGE_SCOPED = ("college_admin", "tnp_officer", "dept_coordinator", "mentor", "recruiter", "student")


@router.get("/main-admin/security")
def security_overview(current_user: dict = Depends(MAIN_ADMIN)):
    placeholders = ",".join(f"${i + 1}" for i in range(len(PRIVILEGED_ROLES)))
    privileged_count = int((query_one(f"SELECT COUNT(*) AS cnt FROM users WHERE role IN ({placeholders}) AND status = 'active'",
                                      list(PRIVILEGED_ROLES)) or {}).get("cnt") or 0)
    orphan_rows = {}
    for table in TENANT_TABLES_FOR_CHECK:
        orphan_rows[table] = int((query_one(f"SELECT COUNT(*) AS cnt FROM {table} WHERE college_id IS NULL") or {}).get("cnt") or 0)
    scoped = ",".join(f"${i + 1}" for i in range(len(COLLEGE_SCOPED)))
    unattached = query_all(f"SELECT id, name, role FROM users WHERE role IN ({scoped}) AND college_id IS NULL AND status = 'active'",
                           list(COLLEGE_SCOPED))
    mismatched = query_all(
        """SELECT sp.id, sp.college_id AS profile_college, u.college_id AS user_college FROM student_profiles sp
           JOIN users u ON u.id = sp.user_id WHERE u.college_id IS NOT NULL AND sp.college_id <> u.college_id""")
    denials = observability.recent_denials(500)
    by_route: dict = {}
    for d in denials:
        key = f"{d['status']} {d['method']} {d['route']}"
        by_route[key] = by_route.get(key, 0) + 1
    findings = []
    if any(orphan_rows.values()) or unattached:
        findings.append({"severity": "high", "title": "Records without a tenant",
                         "detail": "Rows or accounts with no college cannot be isolated correctly."})
    if mismatched:
        findings.append({"severity": "high", "title": f"{len(mismatched)} student profile(s) in a different college from their account",
                         "detail": "Profile and account tenants must match."})
    return {
        "checkedAt": datetime.now(timezone.utc).isoformat(),
        "findings": findings,
        # Sign-in currently checks only the password: MFA was removed from login (commit e2f069f) and is an accepted
        # risk for now. Report that plainly instead of per-account findings that would imply MFA is otherwise enforced.
        "mfa": {"enforced": False, "privilegedAccounts": privileged_count,
                "detail": "Multi-factor authentication is turned off platform-wide: every account, including "
                          f"{privileged_count} active privileged account(s), signs in with a password only."},
        "tenantIntegrity": {"rowsWithoutCollege": orphan_rows, "accountsWithoutCollege": unattached,
                            "profileTenantMismatches": mismatched},
        "accessDenials": {"sinceProcessStart": len(denials), "byRoute": sorted(
            ({"route": k, "count": v} for k, v in by_route.items()), key=lambda x: -x["count"])[:20],
            "note": "401/403 responses observed by this API process (failed sign-ins, role and cross-tenant denials)."},
        "enforcement": {
            "tenantScoping": "Database-level PostgreSQL Row-Level Security (app.college_id) plus server-side tenant resolution (resolve_college_id / get_tenant_row); cross-college requests return 403 or 404.",
            "perTenantKeys": "Per-college data-encryption keys derived from MFA_ENCRYPTION_KEY and each college's key_salt.",
            "privilegedRoles": list(PRIVILEGED_ROLES),
        },
    }


@router.get("/main-admin/colleges/{college_id}/limits")
def get_college_limits(college_id: int, current_user: dict = Depends(MAIN_ADMIN)):
    row = query_one("SELECT id, name, code, rate_limit_per_min, quota_max_students, (key_salt IS NOT NULL) AS has_tenant_key FROM colleges WHERE id = $1", [college_id])
    if not row:
        raise HTTPException(status_code=404, detail="College not found.")
    return row


@router.put("/main-admin/colleges/{college_id}/limits")
def update_college_limits(college_id: int, body: dict, current_user: dict = Depends(MAIN_ADMIN)):
    rate_lim = max(10, min(5000, int(body.get("rateLimitPerMin") or 120)))
    quota = max(50, min(100000, int(body.get("quotaMaxStudents") or 5000)))
    row = query_one(
        "UPDATE colleges SET rate_limit_per_min = $1, quota_max_students = $2 WHERE id = $3 RETURNING id, name, code, rate_limit_per_min, quota_max_students",
        [rate_lim, quota, college_id],
    )
    if not row:
        raise HTTPException(status_code=404, detail="College not found.")
    _audit_platform(current_user, "COLLEGE_LIMITS_UPDATED", "college", college_id, {"rateLimitPerMin": rate_lim, "quotaMaxStudents": quota})
    return row
