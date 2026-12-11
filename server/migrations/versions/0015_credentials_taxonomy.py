"""Portable skill credentials and per-college taxonomy mappings (ED-04).

- credentials: one signed Open Badges 3.0 / W3C VC 2.0 document per issued skill credential. The signed JSON is stored
  verbatim so it can be re-served byte-for-byte. status_index is the credential's position in the college's
  Bitstring Status List (unique per college); revoking flips status and the list is regenerated on request.
- taxonomy_mappings: officer-added mappings from a platform skill to a standard (ESCO, NSQF, O*NET) with the source
  note that justifies it. Built-in ESCO mappings live in app/data/taxonomy_map.json.

Timestamps are ISO-8601 text so the same queries run on PostgreSQL and SQLite.
"""

from alembic import op

revision = "0015"
down_revision = "0014"


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS credentials (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        skill_id INTEGER,
        credential_id TEXT NOT NULL UNIQUE,
        status_index INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'valid',
        issuer_did TEXT NOT NULL,
        issued_at TEXT NOT NULL,
        valid_until TEXT,
        revoked_at TEXT,
        revoked_reason TEXT,
        revoked_by INTEGER,
        document_json TEXT NOT NULL,
        UNIQUE (college_id, status_index))""")
    op.execute("""CREATE TABLE IF NOT EXISTS taxonomy_mappings (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        skill_key TEXT NOT NULL,
        standard TEXT NOT NULL,
        code TEXT NOT NULL,
        label TEXT NOT NULL,
        relation TEXT NOT NULL,
        source_note TEXT NOT NULL,
        created_by INTEGER,
        created_at TEXT NOT NULL,
        UNIQUE (college_id, skill_key, standard, code))""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_credentials_student ON credentials (college_id, student_id, skill_id)")
