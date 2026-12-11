"""Immutable eligibility-policy versions and replayable decisions (ED-11).

A policy is revised by adding a new row in the same lineage (policy_key); the old row is kept so earlier decisions can be reproduced.
min_readiness is added because the college-admin form and the rule engine already used it but the column did not exist.
Decisions now store the policy row and the exact input snapshot they were evaluated on.
"""

from alembic import op

revision = "0027"
down_revision = "0026"

POLICY_COLS = ("policy_key INTEGER", "version_no INTEGER NOT NULL DEFAULT 1", "min_readiness INTEGER NOT NULL DEFAULT 0",
               "status TEXT NOT NULL DEFAULT 'active'", "superseded_at TEXT", "change_note TEXT")
DECISION_COLS = ("policy_id INTEGER", "input_snapshot_json TEXT")


def upgrade():
    for c in POLICY_COLS:
        op.execute(f"ALTER TABLE eligibility_policies ADD COLUMN IF NOT EXISTS {c}")
    for c in DECISION_COLS:
        op.execute(f"ALTER TABLE eligibility_decisions ADD COLUMN IF NOT EXISTS {c}")
    op.execute("UPDATE eligibility_policies SET policy_key = id WHERE policy_key IS NULL")


def downgrade():
    for c in ("input_snapshot_json", "policy_id"):
        op.execute(f"ALTER TABLE eligibility_decisions DROP COLUMN IF EXISTS {c}")
    for c in ("change_note", "superseded_at", "status", "min_readiness", "version_no", "policy_key"):
        op.execute(f"ALTER TABLE eligibility_policies DROP COLUMN IF EXISTS {c}")
