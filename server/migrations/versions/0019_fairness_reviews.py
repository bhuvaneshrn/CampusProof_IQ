"""Fairness review workflow (ED-21): a flagged group opens a review that a human must decide with a written reason."""

from alembic import op

revision = "0019"
down_revision = "0018"


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS fairness_reviews (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        dimension TEXT NOT NULL,
        outcome TEXT NOT NULL,
        group_name TEXT NOT NULL,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'open',
        decision TEXT,
        decision_note TEXT,
        opened_by INTEGER,
        decided_by INTEGER,
        decided_by_name TEXT,
        decided_at TEXT,
        created_at TEXT NOT NULL)""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_fairness_reviews_open ON fairness_reviews (college_id, status)")


def downgrade():
    op.execute("DROP TABLE IF EXISTS fairness_reviews")
