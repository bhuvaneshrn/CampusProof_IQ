"""Ledger of every automated (agent) action and the human review attached to it (ED-17).

An action with impact 'candidacy' (it could change who is eligible, registered or scheduled) is never final while its
status is 'pending_review'. A named officer confirms or overrides it, with a reason; both outcomes are recorded here.
Inputs and outputs hold ids, counts and rule outcomes only - never names, emails or message text.
"""

from alembic import op

revision = "0017"
down_revision = "0016"


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS agent_actions (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        agent TEXT NOT NULL,
        action TEXT NOT NULL,
        subject_type TEXT,
        subject_id TEXT,
        student_id INTEGER,
        summary TEXT NOT NULL,
        inputs_json TEXT NOT NULL DEFAULT '{}',
        outputs_json TEXT NOT NULL DEFAULT '{}',
        confidence REAL,
        impact TEXT NOT NULL DEFAULT 'none',
        status TEXT NOT NULL DEFAULT 'applied',
        decided_by INTEGER,
        decided_by_name TEXT,
        decided_at TEXT,
        decision_note TEXT,
        created_at TEXT NOT NULL)""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_agent_actions_review ON agent_actions (college_id, status, impact)")
