"""Progression to higher education (ED-27): needed for NAAC 5.2.2 and the NIRF 'selected for higher studies' column.

Nothing recorded this before, so the accreditation report could not show it. An entry counts only once an officer has verified it against proof.
"""

from alembic import op

revision = "0022"
down_revision = "0021"


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS higher_studies (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        programme TEXT NOT NULL,
        institution TEXT NOT NULL,
        admission_year TEXT,
        proof_url TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        recorded_by INTEGER,
        recorded_at TEXT,
        reviewed_by INTEGER,
        reviewed_at TEXT,
        review_note TEXT)""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_higher_studies_college ON higher_studies (college_id, status)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_higher_studies_student ON higher_studies (student_id)")


def downgrade():
    op.execute("DROP TABLE IF EXISTS higher_studies")
