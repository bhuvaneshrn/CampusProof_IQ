import ast, asyncio, importlib.util, logging, shutil, subprocess, sys, textwrap, time
from pathlib import Path
import httpx, pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from conftest import ROOT, FAKE, add_user


# ============================================================ auth cache (security trade-off is explicit and bounded)
def counting(auth):
    calls = {"n": 0}; real = auth.query_one
    def q(sql, params=None): calls["n"] += 1; return real(sql, params)
    auth.query_one = q; return calls

def test_auth_cache_skips_db_within_ttl_and_expires(auth, monkeypatch):
    monkeypatch.setenv("AUTH_CACHE_TTL_SECONDS", "0.3"); add_user(1, "student", 1); calls = counting(auth)
    for _ in range(5): auth.load_active_user(1)
    assert calls["n"] == 1
    time.sleep(0.35); auth.load_active_user(1); assert calls["n"] == 2

def test_auth_cache_ttl_zero_always_checks_db(auth):
    add_user(1, "student", 1); calls = counting(auth)
    for _ in range(3): auth.load_active_user(1)
    assert calls["n"] == 3

def test_role_change_and_disable_take_effect_within_ttl_or_on_invalidate(auth, monkeypatch):
    monkeypatch.setenv("AUTH_CACHE_TTL_SECONDS", "60"); add_user(1, "tnp_officer", 1)
    assert auth.load_active_user(1)["role"] == "tnp_officer"
    FAKE["users"][1]["role"] = "student"
    assert auth.load_active_user(1)["role"] == "tnp_officer"          # documented window
    auth.invalidate_user(1); assert auth.load_active_user(1)["role"] == "student"
    FAKE["users"][1]["status"] = "disabled"; auth.invalidate_user(1)
    with pytest.raises(Exception) as e: auth.load_active_user(1)
    assert e.value.status_code == 403

def test_disabled_users_are_never_cached_and_copies_are_returned(auth, monkeypatch):
    monkeypatch.setenv("AUTH_CACHE_TTL_SECONDS", "60"); add_user(2, "student", 1, status="disabled"); calls = counting(auth)
    for _ in range(2):
        with pytest.raises(Exception): auth.load_active_user(2)
    assert calls["n"] == 2
    add_user(3, "student", 1); u = auth.load_active_user(3); u["role"] = "main_admin"
    assert auth.load_active_user(3)["role"] == "student"                # caller mutation must not poison the cache


# ============================================================ async -> sync conversion tool
HDR = "from fastapi import APIRouter, Depends\nfrom ..auth import require_roles\n\nrouter = APIRouter()\n\n"
def filler(n, p): return "".join(f'@router.get("/{p}{i}")\ndef {p}{i}():\n    return 1\n\n\n' for i in range(n))

STUDENT = HDR + filler(16, "s") + '@router.get("/dashboard")\nasync def student_dashboard(current_user: dict = Depends(require_roles("student"))):\n    return {"old": True}\n'
AUTH = HDR + filler(6, "a") + '@router.get("/me")\nasync def get_me(current_user: dict = Depends(require_roles("student"))):\n    return {"old": True}\n\n\n@router.get("/colleges")\nasync def get_colleges():\n    return {"old": True}\n'

CONV = textwrap.dedent('''
    import time
    from fastapi import APIRouter, File, UploadFile, Request
    router = APIRouter()

    async def remote(a, b=1, *, c=2):
        return {"a": a, "b": b, "c": c}

    class Svc:
        async def read(self):
            return "svc-read"

    @router.get("/plain")
    async def plain():
        time.sleep(0.2)
        return {"ok": True}

    @router.get("/awaits")
    async def awaits(x: int):
        r1 = await remote(x)
        r2 = await remote(
            x,
            b=5,
            c=x * 2,
        )
        r3 = await Svc().read()
        return {"r1": r1, "r2": r2, "r3": r3, "inline": (await remote(7))["a"]}

    @router.post("/upload")
    async def upload(file: UploadFile = File(...)):
        data = await file.read()
        return {"size": len(data), "name": file.filename}

    @router.post("/json")
    async def js(request: Request):
        body = await request.json()
        return {"echo": body}

    @router.get("/nested")
    async def nested():
        return await remote(await remote(1))

    @router.get("/async-with")
    async def aw():
        async with Svc() as s:
            return 1

    @router.get("/unicode")
    async def uni():
        v = await remote("héllo ✓")
        return {"v": "ünï", "r": v}

    @router.get("/already-sync")
    def already():
        return {"sync": True}
''')

@pytest.fixture
def tree(tmp_path):
    (tmp_path / "tools").mkdir(); r = tmp_path / "app" / "routes"; r.mkdir(parents=True)
    for f in ("apply_fixes.py", "apply_perf.py"): shutil.copy(ROOT / "tools" / f, tmp_path / "tools")
    shutil.copy(ROOT / "app/routes/perf_routes_fixes.py", r)
    (r / "student_routes.py").write_text(STUDENT); (r / "auth_routes.py").write_text(AUTH); (r / "conv_routes.py").write_text(CONV, encoding="utf-8")
    return tmp_path

def run_tool(tree, *a): return subprocess.run([sys.executable, "tools/apply_perf.py", *a], cwd=tree, capture_output=True, text=True)

def load_mod(path):
    spec = importlib.util.spec_from_file_location("conv_mod_" + str(time.time_ns()), path); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m

def test_tool_replaces_target_functions_and_converts_handlers(tree):
    r = run_tool(tree); assert r.returncode == 0, r.stdout + r.stderr
    st = (tree / "app/routes/student_routes.py").read_text(); au = (tree / "app/routes/auth_routes.py").read_text()
    assert "student_dashboard_data" in st and 'return {"old": True}' not in st and "async def" not in st
    assert "me_data" in au and "_COLLEGES_CACHE" in au and "async def" not in au and au.count("@router.get(\"/me\")") == 1
    assert st.count("router = APIRouter()") == 1 and au.count("router = APIRouter()") == 1
    assert (tree / "app/routes/student_routes.py.bak-before-perf").read_text() == STUDENT
    ast.parse(st); ast.parse(au)

def test_converted_handlers_behave_identically(tree):
    # behaviour BEFORE conversion
    before = TestClient(_app(load_mod(tree / "app/routes/conv_routes.py")))
    expected = {p: before.get(p).json() for p in ("/awaits?x=3", "/unicode", "/plain")}
    expected["/upload"] = before.post("/upload", files={"file": ("a.txt", b"12345")}).json()
    expected["/json"] = before.post("/json", json={"k": [1, 2]}).json()
    r = run_tool(tree); assert r.returncode == 0, r.stdout
    assert "LEFT ASYNC" in r.stdout and "nested" in r.stdout and "aw" in r.stdout.split("LEFT ASYNC")[1]          # unsafe ones are reported, not touched
    src = (tree / "app/routes/conv_routes.py").read_text()
    tr = ast.parse(src); kinds = {n.name: type(n).__name__ for n in tr.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
    assert kinds["plain"] == kinds["awaits"] == kinds["upload"] == kinds["js"] == kinds["uni"] == "FunctionDef"
    assert kinds["nested"] == kinds["aw"] == "AsyncFunctionDef"
    after = TestClient(_app(load_mod(tree / "app/routes/conv_routes.py")))
    assert after.get("/awaits?x=3").json() == expected["/awaits?x=3"] == {"r1": {"a": 3, "b": 1, "c": 2}, "r2": {"a": 3, "b": 5, "c": 6}, "r3": "svc-read", "inline": 7}
    assert after.get("/unicode").json() == expected["/unicode"] and after.get("/plain").json() == expected["/plain"]
    assert after.post("/upload", files={"file": ("a.txt", b"12345")}).json() == expected["/upload"] == {"size": 5, "name": "a.txt"}
    assert after.post("/json", json={"k": [1, 2]}).json() == expected["/json"]
    assert "from anyio import from_thread" in src and "from functools import partial" in src

def _app(mod): a = FastAPI(); a.include_router(mod.router); return a

def test_second_run_changes_nothing_and_refuses_damaged_files(tree):
    run_tool(tree); snap = {p.name: p.read_text() for p in (tree / "app/routes").glob("*.py")}
    assert run_tool(tree).returncode == 0 and snap == {p.name: p.read_text() for p in (tree / "app/routes").glob("*.py")}
    shutil.copy(tree / "app/routes/perf_routes_fixes.py", tree / "app/routes/student_routes.py")
    r = run_tool(tree); assert r.returncode == 1 and "REFUSED" in r.stdout and "Nothing was changed" in r.stdout

def test_dry_run_writes_nothing(tree):
    r = run_tool(tree, "--dry-run"); assert r.returncode == 0 and "no files written" in r.stdout
    assert (tree / "app/routes/student_routes.py").read_text() == STUDENT and not list((tree / "app/routes").glob("*.bak*"))


# ============================================================ the event-loop blocking problem, measured
def timed_burst(mod, n=12):
    async def go():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=_app(mod)), base_url="http://t") as c:
            t0 = time.perf_counter(); rs = await asyncio.gather(*[c.get("/plain") for _ in range(n)])
            assert all(r.status_code == 200 for r in rs); return time.perf_counter() - t0
    return asyncio.run(go())

def test_converted_handlers_no_longer_serialise_requests(tree):
    blocking = timed_burst(load_mod(tree / "app/routes/conv_routes.py"))          # async def + blocking call (current code)
    run_tool(tree)
    threaded = timed_burst(load_mod(tree / "app/routes/conv_routes.py"))          # def (converted)
    print(f"\n12 concurrent requests, each does 0.2s of blocking work: async-def {blocking:.2f}s -> def {threaded:.2f}s")
    assert blocking > 2.0 and threaded < blocking / 3


# ============================================================ monitoring middleware
def test_perf_middleware_headers_route_keys_and_no_secrets(auth, caplog):
    perf_spec = importlib.util.spec_from_file_location("perf_t", ROOT / "app/perf.py"); perf = importlib.util.module_from_spec(perf_spec); perf_spec.loader.exec_module(perf)
    perf.LOG_ALL_REQUESTS = True
    app = FastAPI(); app.middleware("http")(perf.perf_middleware)
    @app.get("/api/student/appeals/{aid}")
    def a(aid: int): return {"aid": aid}
    @app.get("/api/files/{name}")
    def f(name: str): return {"n": name}
    @app.get("/boom")
    def boom(): raise RuntimeError("x")
    c = TestClient(app, raise_server_exceptions=False)
    with caplog.at_level(logging.INFO, logger="campusproof.perf"):
        r = c.get("/api/student/appeals/42?t=SECRET-JWT&email=a@b.io"); c.get("/api/files/9f8e7d6c5b4a.pdf?t=SECRET-JWT"); assert c.get("/boom").status_code == 500
    assert "dur=" in r.headers["server-timing"] and r.headers["x-db-queries"] == "0"
    assert "SECRET-JWT" not in caplog.text and "a@b.io" not in caplog.text and "9f8e7d6c5b4a" not in caplog.text
    s = perf.summary()["routes"]
    assert "GET /api/student/appeals/{id}" in s and "GET /api/files/{name}" in s and s["GET /boom"]["errors5xx"] == 1


# ============================================================ token validity + account switching with the cache on
def test_expired_and_forged_tokens_rejected_even_with_cache(auth, monkeypatch):
    import jwt as pyjwt, datetime as dt
    monkeypatch.setenv("AUTH_CACHE_TTL_SECONDS", "60"); add_user(1, "student", 1)
    app = FastAPI()
    @app.get("/who")
    def who(u: dict = __import__("fastapi").Depends(auth.get_current_user)): return {"id": u["id"]}
    c = TestClient(app)
    good = auth.sign_token(FAKE["users"][1]); assert c.get("/who", headers={"Authorization": f"Bearer {good}"}).json() == {"id": 1}   # populates cache
    expired = pyjwt.encode({"id": 1, "exp": dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=5)}, auth.JWT_SECRET, algorithm="HS256")
    forged = pyjwt.encode({"id": 1, "exp": dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=1)}, "wrong-secret-" + "x" * 30, algorithm="HS256")
    for tok in (expired, forged, "garbage", ""):
        assert c.get("/who", headers={"Authorization": f"Bearer {tok}"}).status_code == 401           # cached user does NOT bypass token validation
    assert c.get("/who").status_code == 401

def test_switching_accounts_never_returns_the_previous_users_identity(auth, monkeypatch):
    monkeypatch.setenv("AUTH_CACHE_TTL_SECONDS", "60"); add_user(1, "student", 1); add_user(2, "tnp_officer", 2)
    app = FastAPI()
    @app.get("/who")
    def who(u: dict = __import__("fastapi").Depends(auth.get_current_user)): return {"id": u["id"], "role": u["role"], "college": u["collegeId"]}
    c = TestClient(app); H = lambda uid: {"Authorization": "Bearer " + auth.sign_token(FAKE["users"][uid])}   # noqa: E731
    for _ in range(3):                                                                  # logout/login/alternate repeatedly
        assert c.get("/who", headers=H(1)).json() == {"id": 1, "role": "student", "college": 1}
        assert c.get("/who", headers=H(2)).json() == {"id": 2, "role": "tnp_officer", "college": 2}