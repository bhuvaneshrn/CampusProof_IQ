"""Companies a student is aiming for (ED-05); the skill gap for each is computed live from the student's own verified skills."""

from alembic import op

revision = "0025"
down_revision = "0024"


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS student_target_companies (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        company_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (student_id, company_name))""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_target_companies_student ON student_target_companies (student_id)")


def downgrade():
    op.execute("DROP TABLE IF EXISTS student_target_companies")
