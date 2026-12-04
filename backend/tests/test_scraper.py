from pathlib import Path

import pytest

from scraper.worker import load_targets, telemetry_url


def test_loads_targets_for_multiple_projects(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config = tmp_path / "scraper.yml"
    config.write_text(
        """
backend_url: http://monitoring:8000
targets:
  - project: production
    name: api-1
    url: https://api-1.internal
    ingest_token: token-one
  - project: staging
    name: worker-2
    url: http://worker-2.internal/api/v1/telemetry
    ingest_token: ${WORKER_TOKEN}
    interval_seconds: 30
    timeout_seconds: 10
""",
        encoding="utf-8",
    )
    monkeypatch.setenv("WORKER_TOKEN", "token-two")

    backend_url, targets = load_targets(config)

    assert backend_url == "http://monitoring:8000"
    assert [target.project for target in targets] == ["production", "staging"]
    assert targets[1].ingest_token == "token-two"
    assert telemetry_url(targets[0]) == "https://api-1.internal/api/v1/telemetry"
    assert telemetry_url(targets[1]) == "http://worker-2.internal/api/v1/telemetry"


def test_rejects_invalid_scrape_interval(tmp_path: Path) -> None:
    config = tmp_path / "scraper.yml"
    config.write_text(
        """
targets:
  - project: production
    name: api-1
    url: https://api-1.internal
    ingest_token: token
    interval_seconds: 1
""",
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="at least 5"):
        load_targets(config)
