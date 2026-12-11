"""Proof that a student owns the GitHub account they declared (ED-02): a one-time code placed in the profile bio.

Without it a username is only self-declared, and anyone could claim another person's commits.
"""

from alembic import op

revision = "0024"
down_revision = "0023"


def upgrade():
    op.execute("ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS github_verify_code TEXT")
    op.execute("ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS github_verify_issued_at TEXT")
    op.execute("ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS github_verified_username TEXT")
    op.execute("ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS github_verified_at TEXT")


def downgrade():
    for c in ("github_verified_at", "github_verified_username", "github_verify_issued_at", "github_verify_code"):
        op.execute(f"ALTER TABLE student_profiles DROP COLUMN IF EXISTS {c}")
