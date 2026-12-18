"""Server-side clock for the timed rounds of a college mock drive."""

from alembic import op

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS mock_round_sessions (
        mock_drive_id INTEGER NOT NULL REFERENCES mock_drives(id) ON DELETE CASCADE,
        student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
        attempt_no INTEGER NOT NULL DEFAULT 0,
        round_key TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        answers_json TEXT,
        PRIMARY KEY (mock_drive_id, student_id, attempt_no, round_key)
    )""")


def downgrade():
    op.execute("DROP TABLE IF EXISTS mock_round_sessions")
