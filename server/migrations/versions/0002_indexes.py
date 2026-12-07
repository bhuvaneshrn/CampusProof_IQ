"""Version the existing performance indexes."""

from pathlib import Path

from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade():
    for statement in Path(__file__).with_name("0002_indexes.sql").read_text().split(";"):
        if statement.strip():
            op.execute(statement)


def downgrade():
    raise RuntimeError("These indexes may predate Alembic. Preserve them on existing databases.")
