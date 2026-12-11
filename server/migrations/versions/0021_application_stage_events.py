"""Stage-change history for drive applications (ED-26): who moved a candidate to which stage and when.

Needed to measure time-to-shortlist and recruiter engagement, which cannot be derived from the current stage alone.
History starts when this is applied; earlier changes were never timestamped and are not reconstructed.
"""

from alembic import op

revision = "0021"
down_revision = "0020"


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS application_stage_events (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        application_id INTEGER REFERENCES drive_applications(id) ON DELETE CASCADE,
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        drive_id INTEGER REFERENCES drives(id) ON DELETE CASCADE,
        from_stage TEXT,
        to_stage TEXT NOT NULL,
        actor_id INTEGER,
        actor_role TEXT,
        at TEXT NOT NULL)""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_stage_events_app ON application_stage_events (application_id, id)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_stage_events_college ON application_stage_events (college_id, to_stage)")


def downgrade():
    op.execute("DROP TABLE IF EXISTS application_stage_events")
