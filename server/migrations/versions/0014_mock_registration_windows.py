"""Registration windows and AI mock interview rosters."""

from alembic import op

revision = "0014"
down_revision = "0013"


def upgrade():
    for table in ("mock_drives", "mock_interview_tests"):
        op.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS registration_starts_at TEXT")
        op.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS registration_ends_at TEXT")
    op.execute("""CREATE TABLE IF NOT EXISTS mock_interview_registrations (
        test_id INTEGER NOT NULL REFERENCES mock_interview_tests(id) ON DELETE CASCADE,
        student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
        registered_at TEXT NOT NULL,
        PRIMARY KEY (test_id, student_id)
    )""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_mock_interview_registrations_student ON mock_interview_registrations (student_id)")
