from backend.app.http_metrics import install_http_metrics
from fastapi import FastAPI
from fastapi.testclient import TestClient


def test_fastapi_integration_counts_requests_by_route_and_protects_metrics_endpoint():
    app = FastAPI()
    install_http_metrics(app, "shared-secret")

    @app.get("/orders/{order_id}")
    def get_order(order_id: int):
        return {"id": order_id}

    client = TestClient(app)
    client.get("/orders/1")
    client.get("/orders/2")

    assert client.get("/internal/monitoring/http-metrics").status_code == 401
    response = client.get(
        "/internal/monitoring/http-metrics",
        headers={"Authorization": "Bearer shared-secret"},
    )
    assert response.status_code == 200
    batch = response.json()
    assert len(batch) == 1
    assert batch[0]["method"] == "GET"
    assert batch[0]["endpoint"] == "/orders/{order_id}"
    assert batch[0]["status_code"] == 200
    assert batch[0]["request_count"] == 2
    assert batch[0]["latency_sum_ms"] > 0
    assert batch[0]["latency_p95_ms"] > 0
    assert client.get(
        "/internal/monitoring/http-metrics",
        headers={"Authorization": "Bearer shared-secret"},
    ).json() == []
