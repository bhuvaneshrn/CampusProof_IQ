from fastapi.testclient import TestClient
from app.main import app

with TestClient(app) as c:
    r = c.post("/api/auth/login", json={
        "email": "collegeadmin@spit.edu",
        "password": "College@123",
        "mfaCode": "482915",
    })
    print(r.status_code, r.text[:300])
