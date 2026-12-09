"""Browser compatibility: automated cross-browser test runs, real users' browser mix and their JavaScript errors.

Adds only new tables. Timestamps are ISO-8601 text so the same queries run on PostgreSQL and the SQLite dev database.
"""

from alembic import op

revision = "0009"
down_revision = "0008"


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS browser_check_runs (
        id SERIAL PRIMARY KEY,
        source TEXT NOT NULL,
        commit_sha TEXT,
        started_at TEXT,
        finished_at TEXT,
        summary_json TEXT NOT NULL,
        results_json TEXT NOT NULL,
        uploaded_by INTEGER REFERENCES users(id),
        uploaded_by_name TEXT,
        created_at TEXT NOT NULL)""")

    op.execute("""CREATE TABLE IF NOT EXISTS client_errors (
        id SERIAL PRIMARY KEY,
        fingerprint TEXT NOT NULL,
        browser TEXT NOT NULL,
        kind TEXT NOT NULL,
        message TEXT NOT NULL,
        source TEXT,
        page TEXT,
        browser_version TEXT,
        os TEXT,
        device TEXT,
        role TEXT,
        college_id INTEGER,
        occurrences INTEGER NOT NULL DEFAULT 1,
        first_seen TEXT NOT NULL,
        last_seen TEXT NOT NULL,
        resolved_at TEXT,
        UNIQUE (fingerprint, browser))""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_client_errors_last_seen ON client_errors (last_seen)")

    op.execute("""CREATE TABLE IF NOT EXISTS client_browser_daily (
        day TEXT NOT NULL,
        browser TEXT NOT NULL,
        major TEXT NOT NULL,
        os TEXT NOT NULL,
        device TEXT NOT NULL,
        visits INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, browser, major, os, device))""")


def downgrade():
    for table in ("client_browser_daily", "client_errors", "browser_check_runs"):
        op.execute(f"DROP TABLE IF EXISTS {table}")
