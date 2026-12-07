import os
from pathlib import Path

from alembic import context
from dotenv import load_dotenv
from sqlalchemy import create_engine, pool, text
from sqlalchemy.engine import make_url

root = Path(__file__).resolve().parent.parent
load_dotenv(root / ".env")
url = os.environ.get("MIGRATION_DATABASE_URL") or os.environ.get("DATABASE_URL")
if not url:
    raise RuntimeError("Set MIGRATION_DATABASE_URL or DATABASE_URL before running Alembic.")
url = make_url(url)
if url.drivername == "postgres":
    url = url.set(drivername="postgresql")
if url.get_backend_name() != "postgresql":
    raise RuntimeError("Alembic migrations require PostgreSQL.")
url = url.set(drivername="postgresql+psycopg2")

if context.is_offline_mode():
    context.configure(url=url, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    engine = create_engine(url, poolclass=pool.NullPool)
    with engine.begin() as connection:
        connection.execute(text("SELECT pg_advisory_xact_lock(218786013)"))
        context.configure(connection=connection)
        with context.begin_transaction():
            context.run_migrations()
