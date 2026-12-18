# CampusProof IQ

CampusProof IQ is a campus placement platform for students, placement teams, administrators, mentors, and recruiters. It uses Next.js, TypeScript, Tailwind CSS v4, FastAPI, and PostgreSQL. It can run against Neon PostgreSQL or a standard PostgreSQL instance.

For role-by-role features, navigation buttons, and safe demo credential setup, see the [CampusProof IQ Feature Guide](docs/CampusProof_IQ_Feature_Guide.pdf).

## Project layout

| Path | Contents |
|---|---|
| `client/` | Next.js frontend: `src/portals/` (one portal per role), `src/components/`, `e2e/` (Playwright) |
| `server/app/` | FastAPI API: `routes/`, `services/` (AI, GitHub, audit), auth, MFA, database, Celery worker |
| `server/migrations/` | Alembic revisions (PostgreSQL schema source of truth) |
| `server/test/` | pytest suite; `bench_simulated.py` is a manual benchmark |
| `server/tools/` | Operator scripts: `check_apis.py` (verifies database and API keys; seeds demo data if empty), `db_latency.py` |
| `monitoring/` | Prometheus configuration |
| `docs/` | Feature guide, implementation summary, and security patch history |

## Docker deployment

1. Copy [.env.example](.env.example) to `.env` at the repository root and fill in `DATABASE_URL`, `JWT_SECRET`, `MFA_ENCRYPTION_KEY`, and a unique `DEMO_ACCOUNT_PASSWORD` of at least 16 characters for seeded demo accounts. For Neon, set `MIGRATION_DATABASE_URL` to the direct connection when the runtime uses a pooled endpoint. The migration credentials need permission to create and alter schema objects.
2. Generate independent signing and encryption keys with these commands and store the outputs in `.env`.

   ```bash
   python -c "import secrets; print(secrets.token_urlsafe(48))"
   python -c "import secrets,base64; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())"
   python -c "import secrets; print(secrets.token_urlsafe(32))"
   ```

3. Set the integration keys you use. Groq reads `GROQ_RESUME_API_KEY`, `GROQ_CHAT_API_KEY`, and optionally `GROQ_INTERVIEW_API_KEY`. Voice uses `DEEPGRAM_API_KEY`. GitHub accepts `GITHUB_TOKEN` for authenticated API limits.
4. Start the services.

   ```bash
   docker compose up --build -d
   docker compose ps
   ```

If your existing settings are in `server/.env`, add `MFA_ENCRYPTION_KEY` there and use `docker compose --env-file server/.env up --build -d`. Apply the same `--env-file server/.env` option to subsequent Compose commands.

Open http://localhost:3000. The migration container upgrades PostgreSQL before the API starts. The web and worker services start after the API is ready. Redis uses separate logical databases for cache and authentication state, the Celery broker, and task results. Named volumes persist Redis and uploads. Only the web port is published by default, bound to loopback. For remote access, route HTTPS traffic to that port through your host's reverse proxy.

Before upgrading an existing deployment, take a database backup and retain its upload files. The baseline adopts existing tables and adds the known missing columns, performance indexes, and audit trigger. Index creation can lock writes while building. Run migrations during a planned deployment window for large databases. The revisions are forward-only. Restore a backup if an earlier database state is needed. Move existing uploaded files from `server/uploads` to the Compose upload volume if the old deployment stored them locally.

### MFA status

MFA is currently disabled for sign-in by design: all accounts, including privileged roles, authenticate with a password only. The Main Admin Security page reports this state. The repository contains MFA schema and helper code, but the login and Account Settings flows do not enforce or manage enrollment; `app.enroll_mfa` does not make sign-in require an authenticator. Do not treat the MFA encryption key or an enrolled secret as a second factor. Reintroducing MFA requires an end-to-end login challenge and supported enrollment/recovery flows.

## Local development

```bash
python -m pip install -r server/requirements.txt pytest
npm ci --prefix client
```

Copy `.env.example` to `server/.env` and set a unique `DEMO_ACCOUNT_PASSWORD` before enabling `SEED_DEMO_DATA=true`; all seeded demo accounts share that password. Set `PUBLIC_DEMO_ACCESS=true` only on an isolated, non-production instance with synthetic data and no live integration credentials. This intentionally displays the shared password and provides sign-in buttons for every demo role, including main admin. Production refuses to start with public demo access enabled. For PostgreSQL, run `python -m alembic -c server/alembic.ini upgrade head` before starting the API. With an empty `DATABASE_URL`, development uses a temporary SQLite database.

Run `npm run dev:server` and `npm run dev:client` in separate terminals and open http://localhost:5173. Next.js forwards relative API requests to port 5000. To use a different backend, set `API_ORIGIN` before launching Next.js or building its production output.

For local queued analysis, set `REDIS_URL`, `CELERY_BROKER_URL`, and `CELERY_RESULT_BACKEND` in `server/.env` to your Redis instance and start the worker from `server` with `celery -A app.worker:queue worker --loglevel=INFO`. For a Windows local worker use `--pool=solo`. The GitHub Inspector queues jobs when the broker is configured, then polls the owner-scoped status endpoint. Existing API clients can still request synchronous analysis. Login and registration GitHub linking, Groq, and interactive Deepgram calls keep their current request/response behavior.

## Confirmed backend gaps

- **MFA is intentionally not enforced.** Sign-in checks passwords only; the schema/helper code and `app.enroll_mfa` do not make login require an authenticator. The Security page reports MFA as off. If policy changes, complete the login challenge, enrollment and recovery flows, session enforcement, and regression tests together before claiming MFA protection.
- **Code execution is optional.** Without `CODE_RUNNER_URL`, coding assessments contain concept questions only and code answers are not machine-scored. Configure a reachable Piston-compatible sandbox and set `CODE_RUNNER_URL`; do not run untrusted code inside the API process. With Compose: `docker compose --profile coderunner up -d`, set `CODE_RUNNER_URL=http://coderunner:2000` in `.env`, run `python scripts/install_code_runtimes.py` once (it installs Python, Node, Java and GCC and test-runs each), then `docker compose up -d api worker`. Needs a host that allows privileged containers; never publish the sandbox port publicly.
- **Real PostgreSQL coverage is environment-dependent.** `server/test/test_perf_pg.py` skips when neither `pgserver` nor `CAMPUSPROOF_TEST_PG_URL` is available. Install `pgserver` for local disposable test databases or set that variable to a disposable PostgreSQL instance; the suite resets its public schema.
- **AI, voice, and GitHub integrations require external credentials.** Configure the relevant `GROQ_*_API_KEY`, `DEEPGRAM_API_KEY`, and optionally `GITHUB_TOKEN` values, then verify them with the operator health/API checks. Unconfigured AI features may use built-in question banks or be unavailable.
- **Queued analysis is optional outside Compose.** Without Redis/Celery configuration, GitHub analysis runs synchronously in API requests. Configure Redis, the Celery broker/result backend, and a running worker when queued processing is required.
- **CI and alerting are not checked in.** Add a CI workflow that runs the client build, backend SQLite tests, PostgreSQL tests against a disposable service, and a Chrome smoke suite; add Prometheus alert rules and a notification target for production operations.

## Tests and monitoring

```bash
python -m pytest server/test
npx --prefix client playwright install chromium firefox webkit
npm run test:e2e        # Chrome only, quick
npm run test:browsers   # every supported browser and screen size
```

Playwright runs Next.js and a disposable, seeded FastAPI instance, and gives the two seeded colleges distinct brand colours first. `test:browsers` runs the same checks in Google Chrome, Microsoft Edge, Firefox, WebKit (Safari's engine), and on Android phone, iPhone and iPad sizes. The checks cover login and authentication, dashboard loading for all eight roles, navigation and menus, forms and buttons, charts and reports, file uploads and downloads, responsive layouts, college branding, and browser console errors on every page of every portal. Chrome and Edge must be installed; set `PLAYWRIGHT_CHANNEL=chromium` to use Playwright's bundled Chromium instead of Chrome.

Results are written to `client/test-results/browser-checks.json`. Import that file on the Main Admin **Browser Compatibility** page, or set `BROWSER_CHECKS_API` (the platform's address), `BROWSER_CHECKS_EMAIL` and `BROWSER_CHECKS_PASSWORD` (a Main Admin account) to upload the run automatically. The same page shows which browsers real users run and the JavaScript errors they hit. Production builds report these without personal data.

College brand colours apply across the whole portal through CSS variables (`client/src/lib/brand.ts`, `client/src/index.css`). For anything brand-coloured, use the Tailwind colours `brand`, `brand-strong`, `brand-ink`, `brand-on` and their `brand-accent-*` counterparts. Never use a literal hex value, or that element will not follow the college's branding.

The separate PostgreSQL performance suite uses `pgserver` when installed. It also accepts `CAMPUSPROOF_TEST_PG_URL` for an explicitly disposable PostgreSQL database. The suite resets the public schema in that database.

```bash
docker compose --profile monitoring up -d
docker compose logs -f api worker
```

Prometheus at http://localhost:9090 scrapes internal API metrics. Query `campusproof_http_requests_total` and `campusproof_http_duration_seconds_bucket` for traffic and latency by route template. `/api/health` reports liveness and `/api/ready` checks PostgreSQL migration state and configured Redis connectivity. JSON request logs include a request ID, route template, status, and duration. Check worker health with `docker compose ps`.
