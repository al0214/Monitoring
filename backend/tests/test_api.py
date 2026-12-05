from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app, mask_secrets


@pytest.fixture()
def client() -> Generator[TestClient, None, None]:
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestSession = sessionmaker(bind=test_engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(bind=test_engine)

    def override_get_db():
        db = TestSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=test_engine)


def test_health_endpoint(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert client.get("/health/ready").json()["database"] == "ok"


def login(client: TestClient) -> None:
    response = client.post("/api/v1/auth/bootstrap", json={"password": "secure-password"})
    assert response.status_code == 201
    assert client.get("/api/v1/auth/me").json()["role"] == "admin"


def test_logs_are_saved_and_returned(client: TestClient) -> None:
    login(client)
    created = client.post(
        "/api/v1/logs",
        json={"level": "ERROR", "source": "api", "message": "Request failed"},
    )
    assert created.status_code == 201
    assert created.json()["message"] == "Request failed"

    logs = client.get("/api/v1/logs")
    assert logs.status_code == 200
    assert logs.json()["total"] == 1
    assert logs.json()["items"][0]["level"] == "ERROR"

    secret_log = client.post("/api/v1/logs", json={
        "level": "INFO",
        "message": "Authorization: Bearer secret-token",
    })
    assert secret_log.status_code == 201
    assert "secret-token" not in secret_log.json()["message"]

    dashboard = client.get("/api/v1/dashboard")
    assert dashboard.status_code == 200
    assert dashboard.json()["total_logs"] == 2
    assert dashboard.json()["error_count"] == 1


def test_bootstrap_is_one_time_and_login_checks_password(client: TestClient) -> None:
    login(client)
    assert client.post("/api/v1/auth/bootstrap", json={"password": "another-password"}).status_code == 409
    client.post("/api/v1/auth/logout")
    assert client.post("/api/v1/auth/login", json={"password": "wrong-password"}).status_code == 401
    assert client.post("/api/v1/auth/login", json={"password": "secure-password"}).status_code == 200


def test_session_cookie_is_strict_and_mutations_reject_foreign_origins(client: TestClient) -> None:
    response = client.post("/api/v1/auth/bootstrap", json={"password": "secure-password"})
    cookie = response.headers["set-cookie"].lower()
    assert "httponly" in cookie
    assert "samesite=strict" in cookie
    assert response.headers["cache-control"] == "no-store"
    blocked = client.put(
        "/api/v1/auth/password",
        headers={"Origin": "https://attacker.example"},
        json={"current_password": "secure-password", "new_password": "another-secure-password"},
    )
    assert blocked.status_code == 403


def test_secret_masking_redacts_bearer_and_json_values() -> None:
    assert mask_secrets('Authorization: Bearer abc123') == "Authorization: [REDACTED]"
    assert mask_secrets('{"api_key":"private-value"}') == '{"api_key":"[REDACTED]"}'


def test_projects_exporter_telemetry_and_metric_series(client: TestClient) -> None:
    login(client)
    project = client.post("/api/v1/projects", json={"name": "Test Project"}).json()
    other_project = client.post("/api/v1/projects", json={"name": "Other Project"}).json()
    exporter = client.post("/api/v1/exporters", json={
        "project_id": project["id"], "name": "node-1", "host": "localhost",
    }).json()
    token = exporter["registration_token"]
    result = client.post("/api/v1/ingest", headers={"X-Exporter-Token": token}, json={
        "host": {"os": "Linux"},
        "metrics": {"cpu": 42.5, "gpu": 10.0},
        "logs": [{"message": "test log", "project_id": other_project["id"]}],
        "http_metrics": [{"endpoint": "/health?api_key=private-value", "status_code": 200}],
        "containers": [{
            "external_id": "abc123", "name": "worker", "status": "running",
            "gpu_percent": 10, "gpu_memory_used_bytes": 1024, "gpu_memory_total_bytes": 2048,
        }],
    })
    assert result.status_code == 202
    metrics = client.get("/api/v1/metrics/series?metric=gpu").json()
    assert metrics["points"][0]["value"] == 10
    assert client.get("/api/v1/exporters").json()[0]["status"] == "Online"
    assert client.get("/api/v1/logs").json()["items"][0]["project_id"] == project["id"]
    assert client.get(
        "/api/v1/http-metrics/endpoints",
        params={"project_id": project["id"]},
    ).json()[0]["path"] == "/health"
    assert client.get("/api/v1/containers").json()[0]["gpu_memory_total_bytes"] == 2048


def test_exporter_can_be_updated_and_deleted(client: TestClient) -> None:
    login(client)
    project = client.post("/api/v1/projects", json={"name": "Exporter project"}).json()
    another_project = client.post("/api/v1/projects", json={"name": "Another project"}).json()
    created = client.post("/api/v1/exporters", json={
        "project_id": project["id"], "name": "node-before", "host": "10.0.0.1",
    })
    assert created.status_code == 201
    exporter_id = created.json()["id"]

    updated = client.patch(f"/api/v1/exporters/{exporter_id}", json={
        "project_id": another_project["id"], "name": "node-after", "host": "10.0.0.2",
    })
    assert updated.status_code == 200
    assert updated.json()["name"] == "node-after"
    assert updated.json()["host"] == "10.0.0.2"
    assert updated.json()["project_name"] == "Another project"

    deleted = client.delete(f"/api/v1/exporters/{exporter_id}")
    assert deleted.status_code == 204
    assert client.get("/api/v1/exporters").json() == []


def test_settings_projects_logs_and_alert_acknowledgement(client: TestClient) -> None:
    login(client)
    project = client.post("/api/v1/projects", json={"name": "Commerce"}).json()
    update = client.patch("/api/v1/settings", json={"locale": "ko", "menu_order": ["dashboard", "logs"]})
    assert update.status_code == 200 and update.json()["locale"] == "ko"
    assert client.get("/api/v1/settings").json()["menu_order"] == ["dashboard", "logs"]
    rule = client.post("/api/v1/alerts/rules", json={
        "project_id": project["id"], "name": "CPU warning", "metric": "cpu",
        "warning_threshold": 80, "critical_threshold": 95,
    })
    assert rule.status_code == 201
    # Instances are created by the evaluator/ingestion worker, not by the rule CRUD endpoint.
    assert client.get("/api/v1/alerts").json() == []
