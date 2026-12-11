"""Regression coverage for the migrated application entry points."""

import importlib
import os
import secrets
import sys

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from conftest import ROOT


@pytest.fixture
def runtime(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT))
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_URL", "")
    monkeypatch.setenv("REDIS_URL", "")
    monkeypatch.setenv("CELERY_BROKER_URL", "")
    monkeypatch.setenv("DEMO_MODE", "false")
    monkeypatch.setenv("SEED_DEMO_DATA", "true")
    monkeypatch.setenv("DEMO_ACCOUNT_PASSWORD", secrets.token_urlsafe(24))
    monkeypatch.setenv("PUBLIC_DEMO_ACCESS", "false")
    monkeypatch.setenv("MFA_ENCRYPTION_KEY", Fernet.generate_key().decode())
    for name in list(sys.modules):
        if name == "app" or name.startswith("app."):
            monkeypatch.delitem(sys.modules, name)
    main = importlib.import_module("app.main")
    with TestClient(main.app) as client:
        yield client


@pytest.mark.skip(reason="MFA sign-in and enrollment flows are intentionally disabled; re-enable after an approved end-to-end implementation.")
def test_enrollment_revokes_old_token_and_blocks_code_replay(runtime, monkeypatch):
    from app import mfa

    instant = 1800000000
    monkeypatch.setattr(mfa, "time", type("Clock", (), {"time": staticmethod(lambda: instant)}))
    credentials = {"email": "student01@example.test", "password": os.environ["DEMO_ACCOUNT_PASSWORD"]}
    first = runtime.post("/api/auth/login", json=credentials)
    assert first.status_code == 200, first.text
    old = {"Authorization": "Bearer " + first.json()["token"]}
    setup = runtime.post("/api/auth/mfa/setup", headers=old, json={"password": credentials["password"]})
    assert setup.status_code == 200, setup.text
    assert setup.headers["cache-control"] == "no-store"
    data = setup.json()
    enrollment = runtime.post("/api/auth/toggle-mfa", headers=old, json={
        "enabled": True, "password": credentials["password"], "enrollmentToken": data["enrollmentToken"],
        "code": mfa.totp_at(data["secret"], instant),
    })
    assert enrollment.status_code == 200, enrollment.text
    assert runtime.get("/api/auth/me", headers=old).status_code == 401
    assert runtime.post("/api/auth/login", json=credentials).json()["mfaRequired"]

    instant += 30
    credentials["mfaCode"] = mfa.totp_at(data["secret"], instant)
    assert "token" in runtime.post("/api/auth/login", json=credentials).json()
    assert runtime.post("/api/auth/login", json=credentials).status_code == 401


def test_readiness_and_request_metrics(runtime):
    assert runtime.get("/api/ready").json() == {"ok": True}
    response = runtime.get("/api/auth/colleges")
    assert response.is_success
    assert response.headers["x-request-id"]
    metrics = runtime.get("/metrics")
    assert 'campusproof_http_requests_total{method="GET",route="/api/auth/colleges",status="200"}' in metrics.text
