"""FastAPI request metrics consumed by the MonitoringProject Host Exporter."""

from __future__ import annotations

import hmac
import math
import threading
import time
from typing import Any

from fastapi import FastAPI, Header, HTTPException
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

METRICS_PATH = "/internal/monitoring/http-metrics"
IGNORED_PATHS = {
    METRICS_PATH, "/health", "/health/live", "/health/ready",
    "/docs", "/openapi.json", "/redoc",
}


class _RequestMetrics:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._items: dict[tuple[str, str, int], dict[str, Any]] = {}

    def observe(self, method: str, endpoint: str, status_code: int, latency_ms: float) -> None:
        key = (method[:12], endpoint[:512], status_code)
        with self._lock:
            item = self._items.setdefault(
                key, {"request_count": 0, "latency_sum_ms": 0.0, "samples": []},
            )
            item["request_count"] += 1
            item["latency_sum_ms"] += latency_ms
            samples = item["samples"]
            samples.append(latency_ms)
            if len(samples) > 1000:
                del samples[0]

    def drain(self) -> list[dict[str, Any]]:
        with self._lock:
            pending, self._items = self._items, {}
        result = []
        for (method, endpoint, status_code), values in pending.items():
            samples = sorted(values["samples"])
            p95 = samples[max(0, math.ceil(len(samples) * 0.95) - 1)] if samples else None
            result.append({
                "method": method,
                "endpoint": endpoint,
                "status_code": status_code,
                "request_count": values["request_count"],
                "latency_sum_ms": values["latency_sum_ms"],
                "latency_p95_ms": p95,
            })
        return result


class _HttpMetricsMiddleware(BaseHTTPMiddleware):
    def __init__(self, app: Any, metrics: _RequestMetrics) -> None:
        super().__init__(app)
        self.metrics = metrics

    async def dispatch(self, request: Request, call_next) -> Response:
        started = time.perf_counter()
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
            return response
        finally:
            path = request.url.path
            if path not in IGNORED_PATHS and not path.startswith(("/docs/", "/openapi")):
                route = request.scope.get("route")
                endpoint = getattr(route, "path", path).split("?", 1)[0]
                self.metrics.observe(
                    request.method,
                    endpoint,
                    status_code,
                    (time.perf_counter() - started) * 1000,
                )


def install_http_metrics(app: FastAPI, scrape_token: str) -> None:
    """Install route-level aggregation and a bearer-token-protected drain endpoint."""
    if not scrape_token:
        raise ValueError("scrape_token must not be empty")
    metrics = _RequestMetrics()
    app.add_middleware(_HttpMetricsMiddleware, metrics=metrics)

    def read_http_metrics(authorization: str | None = Header(default=None)) -> list[dict[str, Any]]:
        expected = f"Bearer {scrape_token}"
        if not authorization or not hmac.compare_digest(authorization, expected):
            raise HTTPException(status_code=401, detail="Invalid bearer token")
        return metrics.drain()

    app.add_api_route(
        METRICS_PATH,
        read_http_metrics,
        methods=["GET"],
        include_in_schema=False,
    )
