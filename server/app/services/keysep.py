"""Encryption and signing key separation (ED-25). Reports which secrets are set, whether any two are the same value, and which
purpose each serves. Names and verdicts only: never a key, never part of one.

A key used for two jobs means that leaking it for one (say, an MFA secret export) also breaks the other (signed credentials, integration
passwords). Each purpose gets its own variable; where an older deployment shared one, the report says so.
"""
import os
from typing import Any, Dict, List

PURPOSES = [
    ("JWT_SECRET", "Signs login tokens", True, 32),
    ("MFA_ENCRYPTION_KEY", "Encrypts authenticator secrets", False, 32),
    ("INTEGRATION_ENCRYPTION_KEY", "Encrypts provider API keys saved in the admin console", False, 32),
    ("CREDENTIAL_SIGNING_KEY", "Derives each college's credential signing key", False, 32),
    ("INBOUND_MAIL_SECRET", "Authenticates inbound mail webhooks", False, 16),
    ("DATABASE_URL", "Database connection (not a key; checked only so it is not reused as one)", False, 0),
]


def report() -> Dict[str, Any]:
    prod = (os.getenv("APP_ENV") or "").strip().lower() == "production"
    values = {name: (os.getenv(name) or "").strip() for name, *_ in PURPOSES}
    findings: List[Dict[str, str]] = []
    rows = []
    for name, purpose, required, min_len in PURPOSES:
        v = values[name]
        row = {"name": name, "purpose": purpose, "set": bool(v), "longEnough": bool(v) and len(v) >= min_len}
        rows.append(row)
        if required and not v:
            findings.append({"severity": "high", "title": f"{name} is not set", "detail": purpose})
        elif v and min_len and len(v) < min_len:
            findings.append({"severity": "high", "title": f"{name} is shorter than {min_len} characters", "detail": purpose})
    seen: Dict[str, str] = {}
    for name, *_ in PURPOSES:
        v = values[name]
        if not v:
            continue
        if v in seen:
            findings.append({"severity": "high" if prod else "medium", "title": f"{name} and {seen[v]} are the same value",
                             "detail": "Each purpose needs its own key so one leak does not break the others."})
        else:
            seen[v] = name
    if values["INTEGRATION_ENCRYPTION_KEY"] == "" and values["MFA_ENCRYPTION_KEY"]:
        findings.append({"severity": "medium", "title": "Integration passwords are encrypted with the MFA key",
                         "detail": "Set INTEGRATION_ENCRYPTION_KEY to a new Fernet key. Existing saved values stay readable and are re-encrypted when next saved."})
    return {"keys": rows, "findings": findings, "separated": not any(f["severity"] == "high" for f in findings) and not any("same value" in f["title"] for f in findings)}
