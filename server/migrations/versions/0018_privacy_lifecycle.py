"""Student privacy lifecycle: consent proof, data-principal requests, breach register, age and guardian consent (ED-20).

- consent_events: one row each time a purpose is granted or withdrawn, with the notice version shown (proof of consent).
- privacy_requests: erasure, correction and grievance requests with a cooling-off / response deadline and the officer's answer.
- breach_incidents: register of personal-data breaches with the notification deadlines and what has been done.
- student_profiles.date_of_birth / guardian_json: age check and verified guardian consent for students under 18.
- consent default: new students start with every optional purpose OFF. Existing rows are not changed.
Timestamps are ISO-8601 text so the same queries run on PostgreSQL and SQLite.
"""

import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS consent_events (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL,
        granted BOOLEAN NOT NULL,
        notice_version TEXT NOT NULL,
        via TEXT NOT NULL,
        created_at TEXT NOT NULL)""")
    op.execute("""CREATE TABLE IF NOT EXISTS privacy_requests (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        request_type TEXT NOT NULL,
        details TEXT,
        status TEXT NOT NULL DEFAULT 'requested',
        executable_after TEXT,
        due_at TEXT,
        resolved_by INTEGER,
        resolved_at TEXT,
        resolution_note TEXT,
        created_at TEXT NOT NULL)""")
    op.execute("""CREATE TABLE IF NOT EXISTS breach_incidents (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        detected_at TEXT NOT NULL,
        data_categories_json TEXT NOT NULL DEFAULT '[]',
        affected_ids_json TEXT NOT NULL DEFAULT '[]',
        affected_all BOOLEAN NOT NULL DEFAULT FALSE,
        containment TEXT,
        status TEXT NOT NULL DEFAULT 'reported',
        board_deadline TEXT NOT NULL,
        contained_at TEXT,
        board_notified_at TEXT,
        principals_notified_at TEXT,
        closed_at TEXT,
        created_by INTEGER,
        created_at TEXT NOT NULL)""")
    op.execute("ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS date_of_birth TEXT")
    op.execute("ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS guardian_json TEXT DEFAULT '{}'")
    op.execute(sa.text(r"""ALTER TABLE student_profiles ALTER COLUMN consent_json SET DEFAULT '{"githubReadOnly"\:false,"recruiterVisible"\:false,"aiProfiling"\:false,"dpdpAccepted"\:false}'"""))
    op.execute("CREATE INDEX IF NOT EXISTS idx_consent_events_student ON consent_events (student_id, purpose)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_privacy_requests_open ON privacy_requests (college_id, status)")
