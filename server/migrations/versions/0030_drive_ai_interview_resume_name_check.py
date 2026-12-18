"""AI mock interview becomes a round of a mock drive; resume name-consistency check on student profiles."""

from alembic import op

revision = "0030"
down_revision = "0029"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE mock_interview_tests ADD COLUMN IF NOT EXISTS mock_drive_id INTEGER REFERENCES mock_drives(id) ON DELETE CASCADE")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_mock_interview_tests_drive ON mock_interview_tests (mock_drive_id)")
    op.execute("ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS resume_name_check_json TEXT")


def downgrade():
    op.execute("DROP INDEX IF EXISTS uq_mock_interview_tests_drive")
    op.execute("ALTER TABLE mock_interview_tests DROP COLUMN IF EXISTS mock_drive_id")
    op.execute("ALTER TABLE student_profiles DROP COLUMN IF EXISTS resume_name_check_json")
