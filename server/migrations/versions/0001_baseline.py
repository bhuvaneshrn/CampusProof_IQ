"""Adopt the existing CampusProof schema and audit chain."""

from pathlib import Path

from alembic import context, op

revision = "0001"
down_revision = None


def upgrade():
    schema = Path(__file__).with_name("0001_schema.sql").read_text(encoding="utf-8")
    for statement in schema.split(";"):
        if statement.strip():
            if context.is_offline_mode():
                op.execute(statement.replace(":", r"\:"))
            else:
                op.get_bind().exec_driver_sql(statement)

    for definition in (
        "rounds_count INTEGER DEFAULT 3",
        """rounds_config_json TEXT DEFAULT '["Aptitude","Machine Test","Interview"]'""",
        "scheduled_date TEXT DEFAULT '2026-12-20'",
        "description TEXT DEFAULT ''",
    ):
        op.execute(f"ALTER TABLE mock_drives ADD COLUMN IF NOT EXISTS {definition}")

    for definition in (
        "chain_key INTEGER", "seq INTEGER", "ts TEXT", "student_id INTEGER", "hash_version INTEGER",
    ):
        op.execute(f"ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS {definition}")

    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS audit_chain_seq_uq ON audit_logs (chain_key, seq)")
    op.execute("CREATE INDEX IF NOT EXISTS audit_student_idx ON audit_logs (college_id, student_id)")
    op.execute("""CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $fn$
                  BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END; $fn$ LANGUAGE plpgsql""")
    op.execute("DROP TRIGGER IF EXISTS audit_logs_no_change ON audit_logs")
    op.execute("CREATE TRIGGER audit_logs_no_change BEFORE UPDATE OR DELETE ON audit_logs "
               "FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable()")


def downgrade():
    raise RuntimeError("The baseline adopts existing data and cannot be downgraded.")
