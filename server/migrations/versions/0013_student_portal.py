"""Student workspace: evidence versions and corrections, evidence appeals, recorded eligibility decisions and
machine-scored coding assessments.

- evidence_items gains a description, the original file name, a version number, the project it supports and update /
  decision times; every replaced file or link is kept in evidence_versions.
- appeals can now be raised against an evidence decision (evidence_id, appeal_type) with extra information.
- eligibility_decisions keeps each eligibility outcome a student was shown (mock and company drives) with the rules and
  the mock result it was based on, so an outcome can always be explained later.
- coding_assessments holds AI-generated (or question-bank) coding and concept tests. Scores come only from executing the
  submitted code against test cases and from the answer key; AI feedback is stored separately and never changes a score.

Timestamps on the new tables are ISO-8601 text so the same queries run on PostgreSQL and the SQLite dev database.
"""

from alembic import op

revision = "0013"
down_revision = "0012"

EVIDENCE_COLUMNS = ("description TEXT", "file_name TEXT", "version_no INTEGER DEFAULT 1", "linked_project_id INTEGER",
                    "updated_at TEXT", "decided_at TEXT")
APPEAL_COLUMNS = ("evidence_id INTEGER", "appeal_type TEXT DEFAULT 'eligibility'", "additional_info TEXT", "decided_at TEXT")


def upgrade():
    for col in EVIDENCE_COLUMNS:
        op.execute(f"ALTER TABLE evidence_items ADD COLUMN IF NOT EXISTS {col}")
    for col in APPEAL_COLUMNS:
        op.execute(f"ALTER TABLE appeals ADD COLUMN IF NOT EXISTS {col}")
    op.execute("""CREATE TABLE IF NOT EXISTS evidence_versions (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        evidence_id INTEGER REFERENCES evidence_items(id) ON DELETE CASCADE,
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        version_no INTEGER NOT NULL,
        title TEXT,
        description TEXT,
        file_url TEXT,
        file_name TEXT,
        source_url TEXT,
        linked_skills_json TEXT DEFAULT '[]',
        status TEXT,
        verifier_note TEXT,
        verified_by TEXT,
        change_note TEXT,
        created_at TEXT NOT NULL)""")
    op.execute("""CREATE TABLE IF NOT EXISTS eligibility_decisions (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        drive_kind TEXT NOT NULL,
        drive_id INTEGER NOT NULL,
        eligible BOOLEAN NOT NULL,
        rules_json TEXT DEFAULT '[]',
        mock_attempt_id INTEGER,
        mock_source_month TEXT,
        mock_pct REAL,
        trigger TEXT,
        created_at TEXT NOT NULL)""")
    op.execute("""CREATE TABLE IF NOT EXISTS coding_assessments (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        language TEXT NOT NULL,
        topic TEXT,
        difficulty TEXT,
        source TEXT NOT NULL,
        questions_json TEXT NOT NULL DEFAULT '{}',
        drafts_json TEXT DEFAULT '{}',
        results_json TEXT DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'pending',
        machine_score REAL,
        machine_max REAL,
        score_pct REAL,
        ai_feedback_json TEXT,
        ai_provider TEXT,
        evaluation_error TEXT,
        time_limit_minutes INTEGER DEFAULT 45,
        run_count INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        started_at TEXT,
        submitted_at TEXT,
        completed_at TEXT,
        updated_at TEXT)""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_evidence_versions_evidence ON evidence_versions (evidence_id, version_no)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_eligibility_decisions_student ON eligibility_decisions (student_id, drive_kind, drive_id, id)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_coding_assessments_student ON coding_assessments (student_id, id)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_appeals_evidence ON appeals (evidence_id)")


def downgrade():
    for table in ("coding_assessments", "eligibility_decisions", "evidence_versions"):
        op.execute(f"DROP TABLE IF EXISTS {table}")
    for col in EVIDENCE_COLUMNS:
        op.execute(f"ALTER TABLE evidence_items DROP COLUMN IF EXISTS {col.split()[0]}")
    for col in APPEAL_COLUMNS:
        op.execute(f"ALTER TABLE appeals DROP COLUMN IF EXISTS {col.split()[0]}")
