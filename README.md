# CampusProof IQ

CampusProof IQ is a campus placement platform for students, placement teams, administrators, mentors, and recruiters. It uses Next.js, TypeScript, Tailwind CSS v4, FastAPI, and PostgreSQL. It can run against Neon PostgreSQL or a standard PostgreSQL instance.

## Docker deployment

1. Copy [.env.example](.env.example) to `.env` at the repository root and fill in `DATABASE_URL`, `JWT_SECRET`, and `MFA_ENCRYPTION_KEY`. For Neon, set `MIGRATION_DATABASE_URL` to the direct connection when the runtime uses a pooled endpoint. The migration credentials need permission to create and alter schema objects.
2. Generate independent signing and encryption keys with these commands and store the outputs in `.env`.

   ```bash
   python -c "import secrets; print(secrets.token_urlsafe(48))"
   python -c "import secrets,base64; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())"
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

### Privileged MFA enrollment

Accounts with a privileged role require an authenticator. For an existing active account, an operator runs the enrollment command in a private terminal and confirms a code from the account holder's authenticator.

```bash
docker compose exec api python -m app.enroll_mfa admin@example.com
```

The setup URI contains a secret. Treat it like a password. Use the subsequent code to sign in because enrollment consumes the confirmation code. Other users can enable or disable MFA from Account Settings with their password and an authenticator code. Store the encryption key durably because existing enrollments depend on it.

## Local development

```bash
python -m pip install -r server/requirements.txt pytest
npm ci --prefix client
```

Copy `.env.example` to `server/.env`. For PostgreSQL, run `python -m alembic -c server/alembic.ini upgrade head` before starting the API. With an empty `DATABASE_URL`, development uses a temporary SQLite database. Set `SEED_DEMO_DATA=true` for demo accounts and use `DEMO_MODE=true` with a locally chosen `DEMO_MFA_CODE` only when testing the demo's privileged login.

Run `npm run dev:server` and `npm run dev:client` in separate terminals and open http://localhost:5173. Next.js forwards relative API requests to port 5000. To use a different backend, set `API_ORIGIN` before launching Next.js or building its production output.

For local queued analysis, set `REDIS_URL`, `CELERY_BROKER_URL`, and `CELERY_RESULT_BACKEND` in `server/.env` to your Redis instance and start the worker from `server` with `celery -A app.worker:queue worker --loglevel=INFO`. For a Windows local worker use `--pool=solo`. The GitHub Inspector queues jobs when the broker is configured, then polls the owner-scoped status endpoint. Existing API clients can still request synchronous analysis. Login and registration GitHub linking, Groq, and interactive Deepgram calls keep their current request/response behavior.

## Tests and monitoring

```bash
python -m pytest server/test
npx --prefix client playwright install chromium
npm run test:e2e
```

Playwright runs Next.js and a disposable, seeded FastAPI instance. It checks same-origin API routing, student sign-in, session restoration, and invalid credentials. The separate PostgreSQL performance suite uses `pgserver` when installed. It also accepts `CAMPUSPROOF_TEST_PG_URL` for an explicitly disposable PostgreSQL database. The suite resets the public schema in that database.

```bash
docker compose --profile monitoring up -d
docker compose logs -f api worker
```

Prometheus at http://localhost:9090 scrapes internal API metrics. Query `campusproof_http_requests_total` and `campusproof_http_duration_seconds_bucket` for traffic and latency by route template. `/api/health` reports liveness and `/api/ready` checks PostgreSQL migration state and configured Redis connectivity. JSON request logs include a request ID, route template, status, and duration. Check worker health with `docker compose ps`.
