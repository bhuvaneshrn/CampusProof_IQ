"""Where the LeetCode count came from (ED-01): fetched from the public profile, or typed in by the student."""

from alembic import op

revision = "0023"
down_revision = "0022"


def upgrade():
    op.execute("ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS leetcode_source TEXT")
    op.execute("ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS leetcode_synced_at TEXT")


def downgrade():
    op.execute("ALTER TABLE student_profiles DROP COLUMN IF EXISTS leetcode_synced_at")
    op.execute("ALTER TABLE student_profiles DROP COLUMN IF EXISTS leetcode_source")
