from __future__ import annotations

import hmac
import json
import logging
import os
import platform
import shutil
import subprocess
import threading
import time
from collections import deque
from datetime import datetime, timezone
from typing import Any
from urllib.error import URLError
from urllib.request import Request, urlopen

import psutil
from fastapi import FastAPI, Header, HTTPException

logger = logging.getLogger("monitoring.exporter")


def _collect_http_metrics() -> list[dict[str, Any]]:
    metrics_url = os.getenv("EXPORTER_HTTP_METRICS_URL", "").strip()
    if not metrics_url:
        return []
    token = os.getenv("EXPORTER_HTTP_METRICS_TOKEN") or os.getenv("EXPORTER_SCRAPE_TOKEN", "")
    if not token:
        logger.warning("HTTP metrics URL is configured but its bearer token is missing")
        return []
    request = Request(
        metrics_url,
        headers={"Accept": "application/json", "Authorization": f"Bearer {token}"},
    )
    try:
        with urlopen(request, timeout=2) as response:
            raw = response.read(1_000_001)
        if len(raw) > 1_000_000:
            raise ValueError("HTTP metrics response exceeds 1 MB")
        payload = json.loads(raw)
        if not isinstance(payload, list):
            raise ValueError("HTTP metrics response must be a JSON array")
        result: list[dict[str, Any]] = []
        for item in payload[:5_000]:
            if not isinstance(item, dict):
                continue
            endpoint = str(item.get("endpoint", "/")).split("?", 1)[0].split("#", 1)[0][:512] or "/"
            try:
                status_code = int(item.get("status_code", 200))
                request_count = int(item.get("request_count", 1))
                latency_sum_ms = float(item.get("latency_sum_ms", 0))
                latency_p95_ms = item.get("latency_p95_ms")
                latency_p95_ms = float(latency_p95_ms) if latency_p95_ms is not None else None
            except (TypeError, ValueError):
                continue
            if not 100 <= status_code <= 599 or not 1 <= request_count <= 2_147_483_647:
                continue
            if latency_sum_ms < 0 or (latency_p95_ms is not None and latency_p95_ms < 0):
                continue
            result.append({
                "method": str(item.get("method", "GET"))[:12],
                "endpoint": endpoint,
                "status_code": status_code,
                "request_count": request_count,
                "latency_sum_ms": latency_sum_ms,
                "latency_p95_ms": latency_p95_ms,
            })
        return result
    except (OSError, URLError, TimeoutError, ValueError, json.JSONDecodeError) as error:
        logger.warning("HTTP request metrics are unavailable: %s", type(error).__name__)
        return []


def _cpu_name() -> str:
    name = platform.processor().strip()
    if name:
        return name
    try:
        with open("/proc/cpuinfo", encoding="utf-8") as cpuinfo:
            for line in cpuinfo:
                if line.lower().startswith(("model name", "hardware")):
                    return line.split(":", 1)[1].strip()
    except OSError:
        pass
    return platform.machine() or "Unknown"


def _gpu_metrics() -> dict[str, float | str]:
    if not shutil.which("nvidia-smi"):
        return {}
    try:
        result = subprocess.run(
            [
                "nvidia-smi",
                "--query-gpu=utilization.gpu,memory.used,memory.total,name",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            check=True,
            text=True,
            timeout=2,
        )
        first_gpu = result.stdout.splitlines()[0].split(",", 3)
        if len(first_gpu) != 4:
            return {}
        utilization, used_mb, total_mb, name = first_gpu
        used_bytes, total_bytes = float(used_mb.strip()) * 1024**2, float(total_mb.strip()) * 1024**2
        metrics: dict[str, float | str] = {
            "gpu": float(utilization.strip()),
            "gpu_memory_used": used_bytes,
            "gpu_memory_percent": used_bytes / total_bytes * 100 if total_bytes else 0,
        }
        metrics["gpu_name"] = name.strip()
        metrics["gpu_memory_total_bytes"] = total_bytes
        return metrics
    except (OSError, subprocess.SubprocessError, ValueError, IndexError) as error:
        logger.debug("NVIDIA GPU metrics unavailable: %s", error)
        return {}


def _docker_client():
    if os.getenv("EXPORTER_DOCKER_ENABLED", "true").lower() not in {"1", "true", "yes"}:
        return None
    try:
        import docker

        client = docker.from_env(timeout=3)
        client.ping()
        return client
    except Exception as error:  # Docker is optional; host metrics must still work.
        logger.debug("Docker telemetry unavailable: %s", error)
        return None


class TelemetryCollector:
    """Collect host telemetry and, when available, Docker container telemetry."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._last_host_counters: tuple[float, Any, Any] | None = None
        self._container_counters: dict[str, tuple[float, int, int]] = {}
        self._docker = None
        self._last_log_timestamp = int(time.time())
        self._seen_logs: set[str] = set()
        self._seen_log_order: deque[str] = deque()

    def collect(self) -> dict[str, Any]:
        now = time.monotonic()
        memory = psutil.virtual_memory()
        swap = psutil.swap_memory()
        disk = psutil.disk_usage("/")
        net_counters = psutil.net_io_counters()
        disk_counters = psutil.disk_io_counters()
        with self._lock:
            previous = self._last_host_counters
            self._last_host_counters = (now, net_counters, disk_counters)
        elapsed = max(now - previous[0], 0.001) if previous else 0.0
        metrics: dict[str, float] = {
            "cpu": float(psutil.cpu_percent(interval=0.1)),
            "memory": float(memory.percent),
            "swap": float(swap.percent),
            "network_rx": (net_counters.bytes_recv - previous[1].bytes_recv) / elapsed if previous else 0.0,
            "network_tx": (net_counters.bytes_sent - previous[1].bytes_sent) / elapsed if previous else 0.0,
            "disk_read": (disk_counters.read_bytes - previous[2].read_bytes) / elapsed if previous and disk_counters and previous[2] else 0.0,
            "disk_write": (disk_counters.write_bytes - previous[2].write_bytes) / elapsed if previous and disk_counters and previous[2] else 0.0,
        }
        gpu = _gpu_metrics()
        host: dict[str, Any] = {
            "hostname": platform.node(),
            "os": f"{platform.system()} {platform.release()}",
            "cpu_name": _cpu_name(),
            "cpu_cores": psutil.cpu_count(logical=True) or 1,
            "memory_total_bytes": int(memory.total),
            "disk_total_bytes": int(disk.total),
        }
        for key in ("gpu_name", "gpu_memory_total_bytes"):
            if key in gpu:
                host[key] = gpu[key]
        for key, value in gpu.items():
            if key not in {"gpu_name", "gpu_memory_total_bytes"}:
                metrics[key] = float(value)
        containers = self._collect_containers(now)
        return {
            "collected_at": datetime.now(timezone.utc).isoformat(),
            "host": host,
            "metrics": metrics,
            "containers": containers,
            "logs": getattr(self, "_collected_logs", []),
            "http_metrics": _collect_http_metrics(),
        }

    def _collect_containers(self, now: float) -> list[dict[str, Any]]:
        self._collected_logs = []
        if self._docker is None:
            self._docker = _docker_client()
        if self._docker is None:
            return []
        try:
            docker_containers = self._docker.containers.list(all=True)
        except Exception as error:
            logger.warning("Could not list Docker containers: %s", error)
            self._docker = None
            return []

        result: list[dict[str, Any]] = []
        collected_logs: list[dict[str, Any]] = []
        for container in docker_containers:
            try:
                container.reload()
                attrs = container.attrs
                collected_logs.extend(self._collect_container_logs(container))
                item: dict[str, Any] = {
                    "external_id": container.id,
                    "name": container.name,
                    "image": attrs.get("Config", {}).get("Image", ""),
                    "status": container.status,
                    "restart_count": attrs.get("RestartCount", 0),
                    "restart_policy": attrs.get("HostConfig", {}).get("RestartPolicy", {}).get("Name") or "no",
                }
                if container.status == "running":
                    stats = container.stats(stream=False)
                    cpu = stats.get("cpu_stats", {})
                    previous_cpu = stats.get("precpu_stats", {})
                    cpu_delta = cpu.get("cpu_usage", {}).get("total_usage", 0) - previous_cpu.get("cpu_usage", {}).get("total_usage", 0)
                    system_delta = cpu.get("system_cpu_usage", 0) - previous_cpu.get("system_cpu_usage", 0)
                    cpu_count = cpu.get("online_cpus") or len(cpu.get("cpu_usage", {}).get("percpu_usage", [])) or 1
                    if system_delta > 0 and cpu_delta >= 0:
                        item["cpu_percent"] = cpu_delta / system_delta * cpu_count * 100
                    memory_stats = stats.get("memory_stats", {})
                    memory_bytes = memory_stats.get("usage")
                    if memory_bytes is not None:
                        item["memory_bytes"] = memory_bytes
                    networks = stats.get("networks", {}).values()
                    rx = sum(network.get("rx_bytes", 0) for network in networks)
                    tx = sum(network.get("tx_bytes", 0) for network in stats.get("networks", {}).values())
                    previous = self._container_counters.get(container.id)
                    if previous:
                        elapsed = max(now - previous[0], 0.001)
                        item["network_rx_bytes_sec"] = max(0, rx - previous[1]) / elapsed
                        item["network_tx_bytes_sec"] = max(0, tx - previous[2]) / elapsed
                    else:
                        item["network_rx_bytes_sec"] = 0.0
                        item["network_tx_bytes_sec"] = 0.0
                    self._container_counters[container.id] = (now, rx, tx)
                result.append(item)
            except Exception as error:
                logger.debug("Could not collect container %s: %s", getattr(container, "name", "unknown"), error)
        current_ids = {item["external_id"] for item in result}
        self._container_counters = {
            key: value for key, value in self._container_counters.items() if key in current_ids
        }
        self._last_log_timestamp = max(self._last_log_timestamp, int(time.time()))
        self._collected_logs = collected_logs
        return result

    def _collect_container_logs(self, container: Any) -> list[dict[str, Any]]:
        try:
            raw_logs = container.logs(
                since=self._last_log_timestamp,
                timestamps=True,
                tail=200,
            )
        except Exception as error:
            logger.debug("Could not read logs for container %s: %s", container.name, error)
            return []
        entries: list[dict[str, Any]] = []
        for raw_line in raw_logs.splitlines():
            line = raw_line.decode("utf-8", errors="replace").strip()
            if not line:
                continue
            fingerprint = f"{container.id}:{line}"
            if fingerprint in self._seen_logs:
                continue
            self._seen_logs.add(fingerprint)
            self._seen_log_order.append(fingerprint)
            if len(self._seen_log_order) > 5000:
                self._seen_logs.discard(self._seen_log_order.popleft())
            timestamp_text, separator, message = line.partition(" ")
            try:
                timestamp = datetime.fromisoformat(timestamp_text.replace("Z", "+00:00"))
                if timestamp.tzinfo is None:
                    timestamp = timestamp.replace(tzinfo=timezone.utc)
            except ValueError:
                timestamp, message = datetime.now(timezone.utc), line
            if not separator:
                message = line
            upper_message = message.upper()
            level = "ERROR" if "ERROR" in upper_message else "WARNING" if "WARN" in upper_message else "INFO"
            entries.append({
                "level": level,
                "source": container.name,
                "service": container.name,
                "container_name": container.name,
                "message": message,
                "timestamp": timestamp.isoformat(),
            })
        return entries


app = FastAPI(
    title="Monitoring Host Exporter",
    version="1.0.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)
collector = TelemetryCollector()


@app.get("/health/live")
def health_live() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/v1/telemetry")
def telemetry(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    expected = os.getenv("EXPORTER_SCRAPE_TOKEN", "")
    if not expected:
        raise HTTPException(status_code=503, detail="Exporter scrape token is not configured")
    provided = authorization.removeprefix("Bearer ").strip() if authorization else ""
    if not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=401, detail="Invalid scrape token")
    return collector.collect()
