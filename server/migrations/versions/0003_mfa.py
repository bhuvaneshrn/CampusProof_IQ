"""Store MFA enrollment, replay counters, and session versions."""

from alembic import op

revision = "0003"
down_revision = "0002"


def upgrade():
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret TEXT")
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_last_step BIGINT")
    op.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0")


def downgrade():
    raise RuntimeError("Downgrading would remove MFA and session state.")
