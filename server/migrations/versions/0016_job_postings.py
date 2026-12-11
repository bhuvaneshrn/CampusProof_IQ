"""Ingested job descriptions for the Industry Skill-Gap Profiler (ED-06).

job_postings holds each JD an officer pasted or fetched from a public URL, with the skills extracted from it and the
timestamps that make demand trends meaningful: posted_at (when the employer published it, if known) and ingested_at.
Unique per college on a hash of the normalised text so the same JD cannot inflate demand twice.
"""

from alembic import op

revision = "0016"
down_revision = "0015"


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS job_postings (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        title TEXT NOT NULL,
        company TEXT,
        source TEXT NOT NULL,
        source_url TEXT,
        content_hash TEXT NOT NULL,
        body TEXT NOT NULL,
        must_skills_json TEXT NOT NULL DEFAULT '[]',
        preferred_skills_json TEXT NOT NULL DEFAULT '[]',
        posted_at TEXT,
        ingested_at TEXT NOT NULL,
        ingested_by INTEGER,
        UNIQUE (college_id, content_hash))""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_job_postings_time ON job_postings (college_id, ingested_at)")
