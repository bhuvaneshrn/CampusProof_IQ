import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from conftest import FAKE, add_user, load_auth


def make_client(auth):
    app = FastAPI()

    # Mirrors the PATCHED college_admin_workspace / approve_drive patterns from PATCH_NOTES.md
    @app.get("/college-admin/workspace")
    def ws(collegeId: int | None = None, u: dict = Depends(auth.require_roles("college_admin", "main_admin", "university_admin"))):
        return {"college": auth.resolve_college_id(u, collegeId)}

    @app.post("/tnp/drives/{drive_id}/approve")
    def approve(drive_id: int, u: dict = Depends(auth.require_roles("tnp_officer"))):
        return {"drive": auth.get_tenant_row(u, "drives", drive_id)["id"]}

    return TestClient(app)


def hdr(auth, uid):
    return {"Authorization": "Bearer " + auth.sign_token(FAKE["users"][uid])}


# ---- secret handling -------------------------------------------------------
def test_production_requires_strong_secret(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production"); monkeypatch.delenv("JWT_SECRET", raising=False)
    with pytest.raises(RuntimeError):
        load_auth()

def test_production_rejects_legacy_default_secret(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("JWT_SECRET", "campusproof_iq_super_secret_jwt_key_change_in_prod")
    with pytest.raises(RuntimeError):
        load_auth()

def test_dev_without_secret_gets_random_not_default(monkeypatch):
    monkeypatch.delenv("APP_ENV", raising=False); monkeypatch.delenv("JWT_SECRET", raising=False)
    a = load_auth()
    assert a.JWT_SECRET != "campusproof_iq_super_secret_jwt_key_change_in_prod" and len(a.JWT_SECRET) >= 32


# ---- tenant resolution (the college_admin ?collegeId= IDOR) -------------------
def test_college_admin_cannot_read_other_college_via_query_param(auth):
    add_user(10, "college_admin", college_id=2)
    c = make_client(auth)
    assert c.get("/college-admin/workspace?collegeId=1", headers=hdr(auth, 10)).status_code == 403
    assert c.get("/college-admin/workspace?collegeId=2", headers=hdr(auth, 10)).json() == {"college": 2}
    assert c.get("/college-admin/workspace", headers=hdr(auth, 10)).json() == {"college": 2}

def test_main_admin_must_name_college_and_it_must_exist(auth):
    add_user(1, "main_admin", college_id=None)
    c = make_client(auth)
    assert c.get("/college-admin/workspace", headers=hdr(auth, 1)).status_code == 400
    assert c.get("/college-admin/workspace?collegeId=99", headers=hdr(auth, 1)).status_code == 404
    assert c.get("/college-admin/workspace?collegeId=3", headers=hdr(auth, 1)).json() == {"college": 3}

def test_university_admin_limited_to_own_university(auth):
    add_user(2, "university_admin", college_id=None, university_id=1)
    c = make_client(auth)
    assert c.get("/college-admin/workspace?collegeId=2", headers=hdr(auth, 2)).status_code == 200
    assert c.get("/college-admin/workspace?collegeId=3", headers=hdr(auth, 2)).status_code == 403

def test_non_integer_college_id_is_400_not_500(auth):
    add_user(1, "main_admin", college_id=None)
    u = {"role": "main_admin"}
    with pytest.raises(Exception) as e:
        auth.resolve_college_id(u, "abc")
    assert getattr(e.value, "status_code", None) == 400


# ---- stale / disabled tokens ------------------------------------------------
def test_demoted_user_loses_role_immediately(auth):
    add_user(20, "tnp_officer", college_id=1)
    c = make_client(auth)
    FAKE["tables"][("drives", 5)] = {"id": 5, "college_id": 1}
    token = hdr(auth, 20)
    assert c.post("/tnp/drives/5/approve", headers=token).status_code == 200
    FAKE["users"][20]["role"] = "student"          # token still says tnp_officer
    assert c.post("/tnp/drives/5/approve", headers=token).status_code == 403

def test_moved_user_gets_new_college_not_token_college(auth):
    add_user(21, "college_admin", college_id=1)
    c = make_client(auth); token = hdr(auth, 21)
    FAKE["users"][21]["college_id"] = 2
    assert c.get("/college-admin/workspace", headers=token).json() == {"college": 2}

def test_disabled_user_rejected(auth):
    add_user(22, "tnp_officer", college_id=1, status="disabled")
    assert make_client(auth).post("/tnp/drives/5/approve", headers=hdr(auth, 22)).status_code == 403

def test_missing_or_bad_token(auth):
    c = make_client(auth)
    assert c.get("/college-admin/workspace").status_code == 401
    assert c.get("/college-admin/workspace", headers={"Authorization": "Bearer junk"}).status_code == 401


# ---- row-level tenant proof (approve_drive / decide_* / feedback pattern) -----
def test_cross_tenant_row_is_404_same_tenant_ok(auth):
    add_user(30, "tnp_officer", college_id=2)
    FAKE["tables"][("drives", 7)] = {"id": 7, "college_id": 1}
    FAKE["tables"][("drives", 8)] = {"id": 8, "college_id": 2}
    c = make_client(auth)
    assert c.post("/tnp/drives/7/approve", headers=hdr(auth, 30)).status_code == 404
    assert c.post("/tnp/drives/8/approve", headers=hdr(auth, 30)).json() == {"drive": 8}
    assert c.post("/tnp/drives/999/approve", headers=hdr(auth, 30)).status_code == 404

def test_get_tenant_row_rejects_unlisted_table(auth):
    with pytest.raises(ValueError):
        auth.get_tenant_row({"role": "main_admin"}, "users; DROP TABLE users", 1)