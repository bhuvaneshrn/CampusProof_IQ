"""Why a learning task exists, and what the skill looked like when it was created (ED-07).

Lets the platform show whether finishing a task actually moved the skill to Verified, instead of only counting completed tasks.
"""

from alembic import op

revision = "0026"
down_revision = "0025"


def upgrade():
    for col in ("origin_type TEXT", "origin_id INTEGER", "origin_topic TEXT", "skill_state_at_creation TEXT", "skill_confidence_at_creation INTEGER"):
        op.execute(f"ALTER TABLE learning_tasks ADD COLUMN IF NOT EXISTS {col}")


def downgrade():
    for col in ("skill_confidence_at_creation", "skill_state_at_creation", "origin_topic", "origin_id", "origin_type"):
        op.execute(f"ALTER TABLE learning_tasks DROP COLUMN IF EXISTS {col}")
