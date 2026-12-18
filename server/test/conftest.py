"""Loads the patched auth.py against a stub `app.db` so it can be tested without Postgres/psycopg2."""
import contextlib, importlib.util, sys, types, pathlib, pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent
FAKE = {"users": {}, "colleges": {}, "tables": {}}


def fake_query_one(sql, params=None):
    s = " ".join(sql.split())
    if s.startswith("SELECT id, role, college_id"):
        return FAKE["users"].get(params[0])
    if "FROM colleges" in s:
        return FAKE["colleges"].get(params[0])
    for t in ("evidence_items", "drives", "appeals", "ai_approvals"):
        if f"FROM {t} WHERE id" in s:
            return FAKE["tables"].get((t, params[0]))
    return None


def load_auth(env=None):
    for k in list(sys.modules):
        if k == "app" or k.startswith("app."):
            del sys.modules[k]
    pkg = types.ModuleType("app"); pkg.__path__ = [str(ROOT / "app")]
    sys.modules["app"] = pkg
    db = types.ModuleType("app.db"); db.query_one = fake_query_one
    db.transaction = contextlib.nullcontext; db.in_transaction = lambda: False; db.after_commit = lambda fn: fn(); db.transactional = lambda fn: fn; db.set_rls_college_id = lambda college_id: None
    sys.modules["app.db"] = db
    spec = importlib.util.spec_from_file_location("app.auth", ROOT / "app" / "auth.py")
    mod = importlib.util.module_from_spec(spec); sys.modules["app.auth"] = mod
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture
def auth(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "x" * 40)
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.setenv("AUTH_CACHE_TTL_SECONDS", "0")
    FAKE["users"].clear(); FAKE["colleges"].clear(); FAKE["tables"].clear()
    FAKE["colleges"].update({1: {"id": 1, "university_id": 1}, 2: {"id": 2, "university_id": 1}, 3: {"id": 3, "university_id": 2}})
    return load_auth()


def add_user(uid, role, college_id=None, university_id=1, status="active"):
    FAKE["users"][uid] = {"id": uid, "role": role, "college_id": college_id, "university_id": university_id,
                          "department": "CSE", "email": f"u{uid}@x.io", "name": f"U{uid}", "status": status}
    return FAKE["users"][uid]