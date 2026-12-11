"""The SQLite schema (app/schema.sql, used without DATABASE_URL and by the test suites) must contain everything the
PostgreSQL migrations add, or features built on a new migration fail with "no such table" outside PostgreSQL."""
import importlib.util
import re
import sqlite3
import sys
import types

from conftest import ROOT

# schema.sql was written from migrations up to and including this one; every later migration must be mirrored in it.
SCHEMA_BASE = "0004"


def _migration_statements():
    statements = []
    fake = types.ModuleType("alembic")  # the migrations only call op.execute; no need for Alembic itself here
    fake.op = types.SimpleNamespace(execute=lambda sql: statements.append(str(getattr(sql, 'text', sql))))
    fake.context = types.SimpleNamespace()
    saved = sys.modules.get("alembic")
    sys.modules["alembic"] = fake
    try:
        for path in sorted((ROOT / "migrations" / "versions").glob("*.py")):
            spec = importlib.util.spec_from_file_location(f"migration_{path.stem}", path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            if mod.revision > SCHEMA_BASE:
                mod.upgrade()
    finally:
        if saved is None:
            sys.modules.pop("alembic", None)
        else:
            sys.modules["alembic"] = saved
    return statements


def _sqlite_schema():
    db = sqlite3.connect(":memory:")
    for statement in (ROOT / "app" / "schema.sql").read_text(encoding="utf-8").split(";"):
        if statement.strip():
            sql = statement.replace("SERIAL PRIMARY KEY", "INTEGER PRIMARY KEY AUTOINCREMENT")
            sql = re.sub(r"\bBOOLEAN DEFAULT (TRUE|FALSE)\b", lambda m: "INTEGER DEFAULT " + ("1" if m.group(1) == "TRUE" else "0"), sql)
            db.execute(sql)
    return db


def test_schema_sql_has_every_table_and_column_from_later_migrations():
    db = _sqlite_schema()
    missing = []
    for sql in _migration_statements():
        for table in re.findall(r"CREATE TABLE IF NOT EXISTS (\w+)", sql):
            if not db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [table]).fetchone():
                missing.append(f"table {table}")
        for table, column in re.findall(r"ALTER TABLE (\w+) ADD COLUMN (?:IF NOT EXISTS )?(\w+)", sql):
            if column not in {row[1] for row in db.execute(f"PRAGMA table_info({table})")}:
                missing.append(f"column {table}.{column}")
    assert not missing, "Add these to server/app/schema.sql (SQLite has no ADD COLUMN IF NOT EXISTS): " + ", ".join(missing)
