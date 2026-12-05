import asyncio
import logging
import os
import re
import signal
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import yaml

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("monitoring.scraper")
ENV_PATTERN = re.compile(r"\$\{([A-Z][A-Z0-9_]*)\}")


@dataclass(frozen=True)
class Target:
    project: str
    name: str
    url: str
    ingest_token: str
    scrape_token: str | None
    interval_seconds: int
    timeout_seconds: float


def load_targets(path: str | Path) -> tuple[str, list[Target]]:
    raw = Path(path).read_text(encoding="utf-8")
    expanded = ENV_PATTERN.sub(lambda match: os.getenv(match.group(1), ""), raw)
    config = yaml.safe_load(expanded) or {}
    backend_url = str(os.getenv("BACKEND_URL", config.get("backend_url", "http://localhost:8000"))).rstrip("/")
    targets: list[Target] = []
    for entry in config.get("targets", []):
        required = ("project", "name", "url", "ingest_token")
        missing = [key for key in required if not entry.get(key)]
        if missing:
            raise ValueError(f"Target is missing required fields: {', '.join(missing)}")
        interval = int(entry.get("interval_seconds", 15))
        timeout = float(entry.get("timeout_seconds", 5))
        if interval < 5:
            raise ValueError("Target interval_seconds must be at least 5")
        if timeout <= 0 or timeout > interval:
            raise ValueError("timeout_seconds must be positive and not exceed interval_seconds")
        targets.append(Target(
            project=str(entry["project"]),
            name=str(entry["name"]),
            url=str(entry["url"]).rstrip("/"),
            ingest_token=str(entry["ingest_token"]),
            scrape_token=str(entry.get("scrape_token") or "") or None,
            interval_seconds=interval,
            timeout_seconds=timeout,
        ))
    return backend_url, targets


def telemetry_url(target: Target) -> str:
    return target.url if target.url.endswith("/api/v1/telemetry") else f"{target.url}/api/v1/telemetry"


async def scrape_once(client: httpx.AsyncClient, backend_url: str, target: Target) -> None:
    headers = {"Accept": "application/json"}
    if target.scrape_token:
        headers["Authorization"] = f"Bearer {target.scrape_token}"
    source_response = await client.get(
        telemetry_url(target), headers=headers, timeout=target.timeout_seconds,
    )
    source_response.raise_for_status()
    payload: Any = source_response.json()
    if not isinstance(payload, dict):
        raise ValueError("Exporter telemetry response must be a JSON object")
    if not isinstance(payload.get("metrics", {}), dict):
        raise ValueError("Telemetry metrics must be a JSON object")
    if not isinstance(payload.get("containers", []), list) or not isinstance(payload.get("logs", []), list):
        raise ValueError("Telemetry containers and logs must be arrays")
    response = await client.post(
        f"{backend_url}/api/v1/ingest",
        json=payload,
        headers={"X-Exporter-Token": target.ingest_token},
        timeout=target.timeout_seconds,
    )
    response.raise_for_status()


async def poll_target(client: httpx.AsyncClient, backend_url: str, target: Target, stop: asyncio.Event) -> None:
    backoff = 1.0
    while not stop.is_set():
        started = asyncio.get_running_loop().time()
        try:
            await scrape_once(client, backend_url, target)
            backoff = 1.0
            logger.debug("Collected telemetry for project=%s exporter=%s", target.project, target.name)
            wait = max(0.0, target.interval_seconds - (asyncio.get_running_loop().time() - started))
        except (httpx.HTTPError, ValueError, KeyError) as error:
            logger.warning(
                "Collection failed project=%s exporter=%s error_type=%s",
                target.project, target.name, type(error).__name__,
            )
            wait = min(backoff, target.interval_seconds)
            backoff = min(backoff * 2, target.interval_seconds)
        try:
            await asyncio.wait_for(stop.wait(), timeout=wait)
        except TimeoutError:
            pass


async def run() -> None:
    config_path = os.getenv("SCRAPER_CONFIG", "scraper.yml")
    backend_url, targets = load_targets(config_path)
    logger.info("Starting collection for %d exporter target(s)", len(targets))
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop.set)
        except NotImplementedError:
            pass
    limits = httpx.Limits(max_connections=max(10, len(targets) * 2), max_keepalive_connections=max(5, len(targets)))
    async with httpx.AsyncClient(limits=limits, follow_redirects=False) as client:
        tasks = [asyncio.create_task(poll_target(client, backend_url, target, stop)) for target in targets]
        if not tasks:
            logger.warning("No targets configured; waiting for shutdown")
            await stop.wait()
        else:
            await asyncio.gather(*tasks)


if __name__ == "__main__":
    asyncio.run(run())
