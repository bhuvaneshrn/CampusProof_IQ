import re
from pathlib import Path

import pytest
from test_admin_ops import app_env  # noqa: F401  (fixture: imports app.main with a test environment)

VERSIONS_DIR = Path(__file__).resolve().parent.parent / "migrations" / "versions"


def test_head_is_the_newest_revision_in_the_chain(app_env):
    from app.migration_head import find_head

    numbers = [int(m.group(1)) for p in VERSIONS_DIR.glob("*.py") if (m := re.match(r"(\d{4})_", p.name))]
    assert find_head() == f"{max(numbers):04d}"


def test_branched_history_is_refused(app_env, tmp_path: Path):
    from app.migration_head import find_head

    (tmp_path / "a.py").write_text('revision = "0001"\ndown_revision = None\n')
    (tmp_path / "b.py").write_text('revision = "0002"\ndown_revision = "0001"\n')
    (tmp_path / "c.py").write_text('revision = "0003"\ndown_revision = "0001"\n')
    with pytest.raises(RuntimeError, match="exactly one"):
        find_head(tmp_path)


@pytest.mark.parametrize(
    "applied, ok",
    [(["HEAD"], True), (["0004"], False), ([], False), (["HEAD", "0004"], False)],
)
def test_startup_check_needs_the_database_at_the_code_head(app_env, monkeypatch, applied, ok):
    import app.main as main

    applied = [main.migration_head if v == "HEAD" else v for v in applied]
    monkeypatch.setattr(main, "get_db_mode", lambda: "neon-postgres")
    monkeypatch.setattr(main, "query", lambda sql, params=None: [{"version_num": v} for v in applied])
    monkeypatch.setenv("EXPECTED_MIGRATION_HEAD", "0001")  # a stale setting must not matter
    if ok:
        main.check_database()
    else:
        with pytest.raises(RuntimeError, match=f"needs {main.migration_head}"):
            main.check_database()
