"""Company invitation campaigns with delivery and reply tracking (ED-15).

- mail_templates: reusable invitation text with a fixed set of {{variables}}.
- mail_contacts: company contacts a college may email. Each has a declared lawful basis, and a status that suppresses
  it for good once it opts out, bounces hard or complains. Unique per college on a normalised address (no duplicates).
- mail_campaigns / mail_messages: one campaign, one row per recipient with its own Message-ID and reply token, so every
  delivery failure and reply can be traced back to the exact message.
- mail_replies: inbound replies and bounces, matched to a message by header, token or sender (with the method and
  confidence recorded) or kept unmatched for an officer to triage.

Timestamps are ISO-8601 text so the same queries run on PostgreSQL and the SQLite development database.
"""

from alembic import op

revision = "0014"
down_revision = "0013"


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS mail_templates (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        name TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        created_by INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT,
        UNIQUE (college_id, name))""")
    op.execute("""CREATE TABLE IF NOT EXISTS mail_contacts (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        company_name TEXT NOT NULL,
        contact_name TEXT,
        email TEXT NOT NULL,
        dedupe_key TEXT NOT NULL,
        basis TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'manual',
        user_id INTEGER,
        status TEXT NOT NULL DEFAULT 'active',
        status_reason TEXT,
        status_at TEXT,
        created_by INTEGER,
        created_at TEXT NOT NULL,
        UNIQUE (college_id, dedupe_key))""")
    op.execute("""CREATE TABLE IF NOT EXISTS mail_campaigns (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        name TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        template_id INTEGER,
        status TEXT NOT NULL DEFAULT 'draft',
        sandbox BOOLEAN DEFAULT TRUE,
        created_by INTEGER,
        created_at TEXT NOT NULL,
        sent_at TEXT,
        cancelled_at TEXT)""")
    op.execute("""CREATE TABLE IF NOT EXISTS mail_messages (
        id SERIAL PRIMARY KEY,
        campaign_id INTEGER REFERENCES mail_campaigns(id) ON DELETE CASCADE,
        college_id INTEGER REFERENCES colleges(id),
        contact_id INTEGER REFERENCES mail_contacts(id),
        email TEXT NOT NULL,
        company_name TEXT,
        message_id TEXT NOT NULL UNIQUE,
        reply_token TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'queued',
        skip_reason TEXT,
        error TEXT,
        attempts INTEGER DEFAULT 0,
        subject TEXT,
        body TEXT,
        sent_at TEXT,
        delivered_at TEXT,
        bounced_at TEXT,
        updated_at TEXT)""")
    op.execute("""CREATE TABLE IF NOT EXISTS mail_replies (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        campaign_id INTEGER,
        message_row_id INTEGER,
        from_email TEXT NOT NULL,
        subject TEXT,
        body TEXT,
        received_at TEXT,
        match_method TEXT NOT NULL,
        match_confidence REAL,
        classification TEXT NOT NULL,
        reviewed BOOLEAN DEFAULT FALSE,
        dedupe_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (college_id, dedupe_hash))""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_mail_messages_campaign ON mail_messages (campaign_id, status)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_mail_messages_contact ON mail_messages (contact_id, sent_at)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_mail_replies_campaign ON mail_replies (college_id, campaign_id)")


def downgrade():
    for table in ("mail_replies", "mail_messages", "mail_campaigns", "mail_contacts", "mail_templates"):
        op.execute(f"DROP TABLE IF EXISTS {table}")
