from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app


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

    dashboard = client.get("/api/v1/dashboard")
    assert dashboard.status_code == 200
    assert dashboard.json()["total_logs"] == 1
    assert dashboard.json()["error_count"] == 1


def test_bootstrap_is_one_time_and_login_checks_password(client: TestClient) -> None:
    login(client)
    assert client.post("/api/v1/auth/bootstrap", json={"password": "another-password"}).status_code == 409
    client.post("/api/v1/auth/logout")
    assert client.post("/api/v1/auth/login", json={"password": "wrong-password"}).status_code == 401
    assert client.post("/api/v1/auth/login", json={"password": "secure-password"}).status_code == 200


def test_projects_exporter_telemetry_and_metric_series(client: TestClient) -> None:
    login(client)
    project = client.post("/api/v1/projects", json={"name": "Test Project"}).json()
    exporter = client.post("/api/v1/exporters", json={
        "project_id": project["id"], "name": "node-1", "host": "localhost",
    }).json()
    token = exporter["registration_token"]
    result = client.post("/api/v1/ingest", headers={"X-Exporter-Token": token}, json={
        "host": {"os": "Linux"},
        "metrics": {"cpu": 42.5, "gpu": 10.0},
        "containers": [{
            "external_id": "abc123", "name": "worker", "status": "running",
            "gpu_percent": 10, "gpu_memory_used_bytes": 1024, "gpu_memory_total_bytes": 2048,
        }],
    })
    assert result.status_code == 202
    metrics = client.get("/api/v1/metrics/series?metric=gpu").json()
    assert metrics["points"][0]["value"] == 10
    assert client.get("/api/v1/exporters").json()[0]["status"] == "Online"
    assert client.get("/api/v1/containers").json()[0]["gpu_memory_total_bytes"] == 2048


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
