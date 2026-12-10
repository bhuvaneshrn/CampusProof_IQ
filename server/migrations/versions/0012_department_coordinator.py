"""Department Coordinator workspace: structured interventions (category, objectives, expected outcomes, flags and the
assessment figure at the start and end) and scheduled intervention follow-ups.

Timestamps on the new table are ISO-8601 text so the same queries run on PostgreSQL and the SQLite dev database.
"""

from alembic import op

revision = "0012"
down_revision = "0011"


def upgrade():
    for col in ("category TEXT", "objectives TEXT", "expected_outcomes TEXT", "flags_json TEXT DEFAULT '[]'",
                "assessment_before REAL", "assessment_after REAL"):
        op.execute(f"ALTER TABLE student_interventions ADD COLUMN IF NOT EXISTS {col}")
    op.execute("""CREATE TABLE IF NOT EXISTS intervention_followups (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        intervention_id INTEGER REFERENCES student_interventions(id) ON DELETE CASCADE,
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        scheduled_date TEXT NOT NULL,
        mode TEXT,
        agenda TEXT,
        status TEXT NOT NULL DEFAULT 'scheduled',
        notes TEXT,
        readiness_at REAL,
        created_by INTEGER,
        created_by_name TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL)""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_intervention_followups_iv ON intervention_followups (intervention_id, scheduled_date)")


def downgrade():
    op.execute("DROP TABLE IF EXISTS intervention_followups")
    for col in ("category", "objectives", "expected_outcomes", "flags_json", "assessment_before", "assessment_after"):
        op.execute(f"ALTER TABLE student_interventions DROP COLUMN IF EXISTS {col}")
