from exporter import agent
from fastapi.testclient import TestClient


def test_health_is_available_without_scrape_token():
    client = TestClient(agent.app)
    assert client.get("/health/live").json() == {"status": "ok"}
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404


def test_telemetry_requires_valid_bearer_token(monkeypatch):
    monkeypatch.setenv("EXPORTER_SCRAPE_TOKEN", "test-secret")
    monkeypatch.setattr(agent.collector, "collect", lambda: {"metrics": {"cpu": 12.5}})
    client = TestClient(agent.app)

    assert client.get("/api/v1/telemetry").status_code == 401
    assert client.get(
        "/api/v1/telemetry", headers={"Authorization": "Bearer wrong"}
    ).status_code == 401
    response = client.get(
        "/api/v1/telemetry", headers={"Authorization": "Bearer test-secret"}
    )
    assert response.status_code == 200
    assert response.json() == {"metrics": {"cpu": 12.5}}


def test_host_payload_contains_backend_metric_keys(monkeypatch):
    monkeypatch.delenv("EXPORTER_HTTP_METRICS_URL", raising=False)
    monkeypatch.delenv("EXPORTER_HTTP_METRICS_TOKEN", raising=False)
    monkeypatch.setattr(agent, "_gpu_metrics", lambda: {})
    monkeypatch.setattr(agent, "_docker_client", lambda: None)
    payload = agent.TelemetryCollector().collect()

    assert {"cpu", "memory", "swap", "network_rx", "network_tx", "disk_read", "disk_write"} <= payload["metrics"].keys()
    assert {"hostname", "os", "cpu_name", "cpu_cores", "memory_total_bytes", "disk_total_bytes"} <= payload["host"].keys()
    assert payload["containers"] == []
    assert payload["logs"] == []
    assert payload["http_metrics"] == []


def test_http_metrics_are_collected_from_configured_fastapi_endpoint(monkeypatch):
    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def read(self, _limit):
            return b'[{"method":"GET","endpoint":"/orders/{order_id}?secret=x","status_code":200,"request_count":2,"latency_sum_ms":18.0,"latency_p95_ms":11.0}]'

    def fake_urlopen(request, timeout):
        assert request.full_url == "http://127.0.0.1:8000/internal/monitoring/http-metrics"
        assert request.get_header("Authorization") == "Bearer shared-secret"
        assert timeout == 2
        return FakeResponse()

    monkeypatch.setenv(
        "EXPORTER_HTTP_METRICS_URL",
        "http://127.0.0.1:8000/internal/monitoring/http-metrics",
    )
    monkeypatch.setenv("EXPORTER_SCRAPE_TOKEN", "shared-secret")
    monkeypatch.setattr(agent, "urlopen", fake_urlopen)
    assert agent._collect_http_metrics() == [{
        "method": "GET", "endpoint": "/orders/{order_id}", "status_code": 200,
        "request_count": 2, "latency_sum_ms": 18.0, "latency_p95_ms": 11.0,
    }]
