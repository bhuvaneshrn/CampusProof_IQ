"""Start the local embedded Postgres (never the remote Neon DB), migrate it to the code's head, print its DATABASE_URL.

Run with the project venv:  .venv\\Scripts\\python scripts/dev_local_db.py
Then start the API with:    $env:DATABASE_URL = '<printed url>'; npm run dev:server
Neon is deliberately never touched: migrations there are a manual decision.
"""
import os
import subprocess
import sys
from pathlib import Path

import pgserver

ROOT = Path(__file__).resolve().parent.parent
DATA = Path.home() / "campusproof_uiux_pgdata"
DB = "campusproof_uiux"

srv = pgserver.get_server(DATA, cleanup_mode=None)  # keep running after this script exits
try:
    srv.psql(f"CREATE DATABASE {DB};")
except Exception:
    pass  # already exists
url = srv.get_uri(DB)
env = {**os.environ, "DATABASE_URL": url}
subprocess.run([sys.executable, "-m", "alembic", "-c", str(ROOT / "server" / "alembic.ini"), "upgrade", "head"], check=True, env=env, cwd=ROOT)
print("DATABASE_URL=" + url)
