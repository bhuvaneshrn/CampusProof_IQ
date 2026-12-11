"""Walkthrough integrity record (ED-22): live-modification result, coherence judgement and the basis of an adverse outcome."""

from alembic import op

revision = "0020"
down_revision = "0019"


def upgrade():
    op.execute("ALTER TABLE viva_evaluations ADD COLUMN IF NOT EXISTS live_modification_json TEXT")
    op.execute("ALTER TABLE viva_evaluations ADD COLUMN IF NOT EXISTS coherence_json TEXT")
    op.execute("ALTER TABLE viva_evaluations ADD COLUMN IF NOT EXISTS decision_basis TEXT")
