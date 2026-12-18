"""Roles students typed that are not in the built-in catalog, with the skills suggested for them."""

from alembic import op

revision = "0032"
down_revision = "0031"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS custom_roles (
        role_key TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        must_json TEXT NOT NULL DEFAULT '[]',
        preferred_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'estimate',
        created_by INTEGER,
        created_at TEXT
    )""")


def downgrade():
    op.execute("DROP TABLE IF EXISTS custom_roles")
