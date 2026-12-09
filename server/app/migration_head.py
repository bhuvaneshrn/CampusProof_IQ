"""The Alembic head revision, read straight from server/migrations/versions.

The API refuses to start against a database that is not at this revision. Reading it from the migration
files themselves (rather than from a setting) means the check can never fall out of step with the code.
Plain parsing keeps it free of SQLAlchemy, which some development machines cannot load.
"""

import re
from pathlib import Path

VERSIONS_DIR = Path(__file__).resolve().parent.parent / "migrations" / "versions"

_REVISION = re.compile(r"""^revision\s*(?::\s*\w+\s*)?=\s*["']([^"']+)["']""", re.M)
_DOWN = re.compile(r"""^down_revision\s*(?::[^=]+)?=\s*(None|["'][^"']*["'])""", re.M)


def find_head(versions_dir: Path = VERSIONS_DIR) -> str:
    revisions, parents = set(), set()
    for path in versions_dir.glob("*.py"):
        text = path.read_text(encoding="utf-8")
        rev = _REVISION.search(text)
        if not rev:
            continue
        revisions.add(rev.group(1))
        down = _DOWN.search(text)
        if down and down.group(1) != "None":
            parents.add(down.group(1).strip("\"'"))
    heads = revisions - parents
    if len(heads) != 1:
        raise RuntimeError(f"Expected exactly one Alembic head in {versions_dir}, found {sorted(heads) or 'none'}.")
    return heads.pop()
