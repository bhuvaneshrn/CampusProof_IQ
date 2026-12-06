# Patch 1 - Tenant isolation + auth hardening

Files: `server/app/auth.py` (replace whole file), edits below. Tested: `cd server && pytest tests` (13 passed, helper + toy-route level).
NOT yet run against the real routes (roles_routes.py / student_routes.py were supplied as text, not as a runnable repo).

Add to every routes file:  `from ..auth import require_roles, resolve_college_id, get_tenant_row`
Set in .env:  `APP_ENV=production` and `JWT_SECRET=<python -c "import secrets;print(secrets.token_urlsafe(48))">`  (rotate - the old default is public in this repo)

## roles_routes.py

| Endpoint | Current defect | Replace with |
|---|---|---|
| `GET /college-admin/workspace` | `collegeId or current_user["collegeId"]` -> query param wins; any college_admin reads any college (users, docs, audit) | `college_id = resolve_college_id(current_user, collegeId)` |
| `GET /reports/naac-pdf` | same pattern; any T&P downloads another college's report | `target_college_id = resolve_college_id(current_user, collegeId)` |
| `GET /tnp/workspace` | `... or collegeId or 1` | `college_id = resolve_college_id(current_user, collegeId)` |
| `POST /college-admin/mock-drives` | body `collegeId` wins -> create in any college | `college_id = resolve_college_id(current_user, body.get("collegeId"))` |
| every `... or 1` (dept/mentor/recruiter workspace, create_policy, create_drive, create_department, bulk-mail, mock-interviews, recruiter requirements/shortlist) | null college silently becomes college 1 | `college_id = resolve_college_id(current_user)` (platform roles must pass an explicit id) |
| `POST /tnp/drives/{id}/approve` | no tenant check, no status check | `d = get_tenant_row(current_user,"drives",drive_id)`; 409 unless `d["status"]=="pending_tnp"`; add `log_audit("DRIVE_APPROVED",...)` |
| `POST /tnp/ai-approvals/{id}/decide` | UPDATE by id only; any status string | `a = get_tenant_row(current_user,"ai_approvals",approval_id)`; whitelist decision in `{"approved","rejected","overridden"}`; require reason for rejected+overridden |
| `POST /tnp/appeals/{id}/decide` | UPDATE by id only; any status | `get_tenant_row(...,"appeals",...)`; whitelist `{"accepted","rejected"}`; require reason |
| `POST /tnp/evidence/{id}/decide` | tenant check OK but `decision` is any string | whitelist `{"Verified","Rejected","Needs Info"}`; replace manual check with `get_tenant_row(...,"evidence_items",ev_id)` |
| `POST /tnp/recruiters/{id}/status` | **can set ANY user (incl. main_admin) to any status, any tenant** | load target `SELECT id,role,college_id FROM users`; require `role=="recruiter"` and `college_id==resolve_college_id(current_user)`; whitelist `{"active","disabled"}`; audit |
| `POST /mentor/requests/{id}/evaluate` | no tenant check; `COALESCE($3,...)` with "" wipes notes; score unbounded | `get_tenant_row(...,"mentor_requests",...)`; `0<=score<=100` |
| `POST /recruiter/interviews/{id}/feedback` | any recruiter edits any application in any college; free-text stage/offer | `get_tenant_row(...,"drive_applications",...)`; recruiter must own the drive (`drives.recruiter_id==user.id`); whitelist stages/offer_status; audit |
| `POST /recruiter/shortlist` | `studentId` not checked: cross-college link, ignores consent | student must be in same college (`get_tenant_row(...,"student_profiles",studentId)`), consent `recruiterVisible` must be explicitly true, drive must belong to this recruiter; audit |
| `DELETE /admin/users/{id}` | hard delete cascades student evidence/profile (breaks DPDP retention + audit refs) | soft-disable (`status='deleted'`) + anonymise PII; keep audit rows |

## student_routes.py

| Endpoint | Defect | Fix |
|---|---|---|
| `GET /privacy/export` | returns `SELECT * FROM users` -> **includes password_hash**; audit filter `target_id = student.id` matches other tables' ids -> leaks other users' audit rows | select explicit user columns; filter audit by `target_type='student' AND target_id=...` OR `actor_id=user.id` |
| `GET /mock-drives`, dashboard | sends `aptitudeQuestions` with the answer key (`ans`) to the browser | strip `ans` before returning; grade server-side only |
| `POST /mock-drives/{id}/submit` | no college/registration check; machine score = code length (`>40 chars => 16`); interview score = answer length; no-questions => 20/30 | verify college + registration; mark machine/interview as `ungraded` until a real evaluator (AI recommendation + mentor confirm) scores them |
| `PUT /projects/{id}/nda` | student can set own `security_scan_status` = "Passed" | accept only `ndaDeclared` from student; scan status written only by the scanner service |
| `POST /skills/{id}/reverify` | moves Claimed/Expired skills to Evidence-linked with NO evidence | require >=1 linked evidence row for that skill; 404 if skill not found |
| `POST /drives/{id}/register` | registers for non-approved drives; empty rule list => `all([])` = eligible (fail-open); `min_mock_score` never evaluated; overwrites previous decision; not audited | require `status=='approved'`; no policy => ineligible/needs-policy; evaluate mock score; INSERT a decision snapshot (inputs+rules+policy version+result) and `log_audit("ELIGIBILITY_EVALUATED")` |
| `PUT /profile` | student sets own CGPA/backlogs, which drive eligibility | mark academic fields `unverified` until T&P confirms; eligibility uses confirmed values only |
| `PUT /privacy` | merges arbitrary body keys into consent | Pydantic model with 4 booleans only; store history row per change |
| `DELETE /appeals/{id}` | student can hard-delete decided appeals | allow withdraw only while `status=='open'`, and set `withdrawn` instead of deleting |

# Patch 2 - Close the open doors (MFA, uploads, GitHub evidence)

New/replaced files (cumulative with Patch 1; tests: `cd server && python -m pytest tests` -> 30 passed)
- `server/app/auth.py`            REPLACE (adds `load_active_user`)
- `server/app/security.py`        NEW  (TOTP MFA, login throttle, upload validation, `pdf_safe`)
- `server/app/routes/files_routes.py` NEW (authenticated file access + 10-min signed links)
- `server/app/services/github.py` REPLACE (no fabricated fallback, no owner-defaulting, strict URL parse)

Migration (Postgres + SQLite-safe): `ALTER TABLE users ADD COLUMN mfa_secret TEXT;`
(put it in a migration step like the existing `mock_migrations` block; `CREATE TABLE IF NOT EXISTS` will not add it)

## main.py
```python
# 1. REMOVE:  app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")
# 2. ADD:
from .routes import files_routes
app.include_router(files_routes.router, prefix="/api")
# 3. CORS: replace allow_origins=["*"]
ORIGINS = [o.strip() for o in (os.getenv("CORS_ORIGINS") or "http://localhost:5173").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_credentials=True, allow_methods=["*"], allow_headers=["*"])
# 4. Seed only on explicit opt-in (never silently in production):
if os.getenv("SEED_DEMO_DATA", "").lower() == "true" and os.getenv("APP_ENV") != "production":
    seed_if_empty()
# 5. Hide API docs in production:
app = FastAPI(..., docs_url=None if PROD else "/docs", redoc_url=None, openapi_url=None if PROD else "/openapi.json")
# 6. /api/health: return only {"ok": True}; move key-configured flags behind main_admin.
```
Also in `db.py`: when `APP_ENV=production` and the Postgres connect fails, **raise** instead of falling back to in-memory SQLite.

## auth_routes.py  (login)
Replace the MFA block and add throttling:
```python
from ..security import check_mfa, login_throttle, demo_mode
...
key = f"{request.client.host}:{body.email.strip().lower()}"        # add `request: Request` param
login_throttle.check(key)
... # user lookup / password verify: on any failure -> login_throttle.fail(key) then raise 401
if user["role"] in PRIVILEGED_ROLES or user.get("mfa_enabled"):
    if not body.mfaCode:
        return {"mfaRequired": True, "role": user["role"], "name": user["name"],
                **({"demoOtpHint": os.getenv("DEMO_MFA_CODE")} if demo_mode() else {})}   # hint ONLY in demo mode
    result = check_mfa(user, body.mfaCode)
    if result == "not_enrolled":
        raise HTTPException(403, "MFA is not enrolled for this account. Contact your administrator.")
    if result != "ok":
        login_throttle.fail(key); log_audit("LOGIN_MFA_FAILED", ...); raise HTTPException(401, "Invalid MFA code.")
login_throttle.reset(key)
```
- `details={"mfaPassed": ...}` in the USER_LOGIN audit currently logs `role in PRIVILEGED_ROLES`, not whether MFA actually passed - log the real result. Audit failed logins too.
- `/toggle-mfa`: audit it; privileged roles must not be able to turn it off.
- `/register`: still open to anyone for ANY college, with self-declared CGPA/backlogs. Needs a product decision: invite code / roster match / T&P approval. Until then mark new accounts `status='pending'`.
- `/login` + `/register` GitHub block: **stop** setting `github_username = repo owner` and stop auto-creating skills/evidence from login. Use the new fields: only create evidence if `not analysis["analysisFailed"]`; link `mappedSkills` (already empty unless `contributionVerified`).
- bcrypt `rounds=8` -> 12; password min length 10; `int(collegeId)` -> catch ValueError (currently 500).

## student_routes.py / auth_routes.py  (uploads - 3 places: resume/upload, evidence, register, mock-interview start)
```python
from ..security import read_validated_upload, store_upload
raw, ext = await read_validated_upload(resume, allowed=(".pdf", ".txt", ".md"))      # resumes
raw, ext = await read_validated_upload(uploaded_file)                                 # evidence (pdf/png/jpg/txt/md)
name = store_upload(raw, ext, UPLOAD_DIR)
file_url = f"/api/files/{name}"
```
`submit_evidence`, with GitHub:
```python
github_analysis = await analyze_github_repository(source_url, student.get("github_username") or "")   # NOT current_user["name"]
if github_analysis["analysisFailed"]:
    ai_suggestion = f"Repository could not be analysed ({github_analysis['unverifiedReason']}). Needs manual mentor review."
    final_skills = parsed_skills_only_if_student_provided   # nothing auto-mapped
elif not github_analysis["contributionVerified"]:
    ai_suggestion = "Student not found among repository contributors - do NOT verify without mentor attestation."
```
`ai_routes.student_overview`: `analyze_github_repository` never raises, so the old `except` never fired and T&P saw fabricated data; show `analysisFailed` / `contributionVerified` in the UI.

## PDF generation (resume/pdf in student_routes, naac-pdf in roles_routes)
Wrap EVERY dynamic string in `Paragraph(...)` with `pdf_safe(...)` (names, titles, LLM text, college name). ReportLab parses markup such as `<img src=...>`.

## Frontend (not in the files I received - required)
- Replace direct `<a href={file_url}>` / `<img src={file_url}>` with: `GET /api/files/{name}/link` (with bearer token) -> use returned `url`.
- Show `analysisFailed` / `contributionVerified` / `identityProof` badges on GitHub evidence.
- MFA screen: accept 6 digits; remove the demo hint unless the API returns one.

## Still NOT fixed by this patch (deliberate - separate tasks)
1. Real MFA *enrollment UI/flow* (secret generation helper exists: `new_totp_secret`, `provisioning_uri`). Until enrolled, set `DEMO_MODE=true` + `DEMO_MFA_CODE=<random>` for the demo.
2. GitHub **account-ownership proof** (OAuth or gist/file challenge). A username string is still self-declared.
3. Consent (`aiProfiling`) is not checked before sending student data to Groq (ai_routes + services/ai.py).
4. Audit-chain rebuild, eligibility decision snapshots, recruiter T&P gate, AI-approval generation (see audit).
# Patch 3 - route fixes (roles_routes.py + student_routes.py) and main.py

Tests: `cd server && python -m pytest tests -q` -> 42 passed (mutation-checked: breaking a fix makes tests fail).
Logic is tested against a FAKE database. Run the smoke tests below against your real server.

## Files
- `server/app/main.py`                            REPLACE (already applied & verified by you)
- `server/app/routes/roles_routes_fixes.py`       REFERENCE: copy functions into roles_routes.py (see below)
- `server/app/routes/student_routes_fixes.py`     REFERENCE: copy functions into student_routes.py
(Do NOT leave the *_fixes.py files registered as routers - they are source to copy from; deleting them afterwards is fine.)

## roles_routes.py - how to apply
1. Top import: `from ..auth import require_roles, resolve_college_id, get_tenant_row`
2. DELETE these existing functions and paste the version from roles_routes_fixes.py (keep the decorator line from the new one):
   approve_drive, decide_ai_approval, decide_appeal, update_recruiter_status, evaluate_mentor_request,
   record_interview_feedback, add_shortlist
3. Add near the top (used by record_interview_feedback):  STAGES = ("Registered","Shortlisted","Interviewing","Offered","Joined","Rejected","Withdrawn")
   -> if your frontend sends another stage name you will get a 400; add that name to STAGES.
4. Replace remaining college lookups (search the file for `or 1`):
   `college_id = current_user.get("collegeId") or 1`            ->  `college_id = resolve_college_id(current_user)`
   `college_id = collegeId or current_user.get("collegeId") or 1` ->  `college_id = resolve_college_id(current_user, collegeId)`
   (naac_pdf: `target_college_id = resolve_college_id(current_user, collegeId)`; create_mock_drive: `resolve_college_id(current_user, body.get("collegeId"))`)
   Main admin MUST now pass collegeId (400 otherwise) - the UI needs a college selector for main_admin calls.

## student_routes.py - how to apply
1. Replace export_privacy, update_project_nda, reverify_skill, delete_appeal with the new versions.
   (They use `query_one("SELECT id, college_id FROM student_profiles WHERE user_id = $1")` instead of `_get_student_context` - fine to keep either.)
2. get_mock_drives: wrap each dict with `public_mock_drive(d, {...extra keys...})` (copy the helper function in too), so the answer key never reaches the browser.
3. submit_mock_drive: change the lookup to
   `mock_drive = query_one("SELECT * FROM mock_drives WHERE id = $1 AND college_id = $2", [mock_drive_id, student["college_id"]])`
   (the old query let a student submit to another college's drive).

## Behaviour changes your frontend may notice
- Appeals can only be withdrawn while `open`; withdrawing sets status `withdrawn` (row is kept).
- Skill re-verify only for Claimed/Expired skills that already have linked evidence.
- Students can no longer send `securityScanStatus`.
- AI-approval / appeal decisions require a reason when rejecting/overriding; decisions on already-decided items return 409.
- Shortlisting requires explicit student consent (`recruiterVisible: true`), same college, and a drive owned by that recruiter.

## Smoke tests (PowerShell; log in first and keep $token for each role)
```powershell
# T&P of college 1 trying to disable the MAIN ADMIN (user id of mainadmin@campusproof.edu): expect 404
Invoke-RestMethod "$base/api/tnp/recruiters/<MAIN_ADMIN_USER_ID>/status" -Method POST -ContentType application/json -Body '{"status":"disabled"}' -Headers @{Authorization="Bearer $tnpToken"}
# Student privacy export must not contain a password hash: expect False
(Invoke-RestMethod "$base/api/student/privacy/export" -Headers @{Authorization="Bearer $studentToken"} | ConvertTo-Json -Depth 6) -match "password_hash"
# Mock drives list must not contain the answer key: expect False
(Invoke-RestMethod "$base/api/student/mock-drives" -Headers @{Authorization="Bearer $studentToken"} | ConvertTo-Json -Depth 8) -match '"ans"'
```

## Still open after this patch
Audit-chain rebuild; eligibility decision snapshots + fail-closed rules; consent check before AI calls; AI approvals are never generated;
fake KPI constants; real MFA enrolment; GitHub account-ownership proof; recruiter visibility gated by T&P approval; frontend file-link change.
# Patch 4 - Verifiable audit trail + Placement Flight Recorder (Blueprint rule 7)

Tests: `cd server && python -m pytest tests -q` -> 56 passed (13 audit tests on a REAL SQLite DB; mutation-checked:
removing hash coverage of the actor, or removing the write-conflict retry, makes tests fail).
NOT tested here: the Postgres branch (trigger DDL). Verify it on Neon with the smoke test below.

## Files
- `server/app/services/audit.py`        REPLACE (same `log_audit()` signature + optional `student_id`)
- `server/app/routes/audit_routes.py`   NEW
- `server/tests/test_audit.py`          NEW

## main.py (two small edits)
```python
from .routes import ai_routes, audit_routes, auth_routes, files_routes, roles_routes, student_routes
from .services.audit import ensure_audit_schema
...
# lifespan: right after init_db() / seed block
ensure_audit_schema()
...
app.include_router(audit_routes.router, prefix="/api")
```
(`log_audit` also calls `ensure_audit_schema()` lazily, so nothing breaks if you forget the lifespan line.)

## What the first start does to your database (idempotent, no data deleted)
- adds columns: chain_key, seq, ts, student_id, hash_version
- unique index (chain_key, seq)  - forks become impossible; index (college_id, student_id)
- append-only triggers (UPDATE/DELETE on audit_logs raise)
Old rows are kept but have no seq: they are reported as `legacyUnverifiedRows` (they cannot be verified - say so in the demo).
New entries start a fresh chain per college.

## New behaviour
- Hash now covers every stored field, including the stored timestamp -> `GET /api/audit/verify` recomputes it from the table.
- One chain per college (+ platform chain 0). Concurrent writers retry instead of forking.
- Audit failures are never silent: written to `server/audit_failures.log`; with `AUDIT_STRICT=true` (default when APP_ENV=production)
  the request returns 500. NOTE the business action has already been committed at that point (routes audit after acting) -
  that is why failures must be loud; moving to "audit in the same DB transaction" needs transaction support in db.py (later task).
- `GET /api/audit/verify[?collegeId=N]` (T&P, college admin, univ admin, main admin; collegeId=0 = platform chain, main admin only)
  -> `{ok, entriesChecked, headSeq, headHash, firstBadSeq, reason, legacyUnverifiedRows}`
- `GET /api/audit/student/{id}/timeline` (T&P, college admin, mentor, dept coordinator, main admin) = Flight Recorder.

## Make the Flight Recorder complete: pass `student_id=` at these existing call sites
`log_audit(..., student_id=<student_profiles.id>)` in: submit_evidence, decide_evidence (ev["student_id"]), STUDENT_PROFILE_UPDATED,
DPDP_CONSENT_UPDATED, MOCK_* (student routes), mentor/appeal/AI-approval decisions (item["student_id"]), RECRUITER_SHORTLISTED (already target=student).
Until then the timeline only shows events with target_type='student' plus any call that passes student_id.
STILL NOT AUDITED AT ALL: eligibility decisions (register_campus_drive), skill state changes, create_drive/create_policy edits, bulk mail -> next task.

## Smoke tests
```powershell
# 1) chain verifies (log in as T&P first -> $tnpToken)
Invoke-RestMethod "$base/api/audit/verify" -Headers @{Authorization="Bearer $tnpToken"}
#   expect ok=True, legacyUnverifiedRows = number of old rows, entriesChecked grows as you use the app
# 2) other college blocked
Invoke-RestMethod "$base/api/audit/verify?collegeId=2" -Headers @{Authorization="Bearer $tnpToken"}   # expect 403
# 3) append-only (Neon SQL editor / psql): expect ERROR: audit_logs is append-only
#    UPDATE audit_logs SET action = 'HACK' WHERE seq = 1;
# 4) tamper-evidence demo (as DB owner): DROP TRIGGER audit_logs_no_change ON audit_logs; edit one row's details_json;
#    re-run verify -> ok=False, firstBadSeq=<that row>, reason=hash_mismatch.  Then re-run the app once to recreate the trigger.
```

## Honest limits (say these out loud, do not oversell)
- Tamper-EVIDENT, not tamper-proof: a DB owner can drop triggers and recompute the whole chain. For real assurance, periodically
  publish/store `headHash` outside the database (email to registrar, WORM bucket) and REVOKE UPDATE/DELETE from the app's DB role.
- Deleting the NEWEST rows is only detectable against a previously recorded headSeq/headHash.