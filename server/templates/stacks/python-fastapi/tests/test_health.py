from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_audit_validation():
    bad = client.post("/api/v1/audit", json={"action": ""})
    assert bad.status_code == 422
    ok = client.post("/api/v1/audit", json={"action": "deploy-check"})
    assert ok.status_code == 201
