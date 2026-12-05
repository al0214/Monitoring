#!/usr/bin/env bash
set -euo pipefail

if [[ ${EUID} -ne 0 ]]; then
  echo "Run this installer with sudo: sudo $0" >&2
  exit 1
fi

SOURCE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_ROOT="/opt/monitoring-project"
SERVICE_NAME="monitoring-exporter"
ENV_FILE="/etc/monitoring-exporter.env"

if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 is required. Install Python 3.12 or newer and run this again." >&2
  exit 1
fi
PYTHON_VERSION="$(python3 -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")')"
if [[ "$(printf '%s\n' "3.12" "$PYTHON_VERSION" | sort -V | head -n1)" != "3.12" ]]; then
  echo "Python 3.12 or newer is required; found Python ${PYTHON_VERSION}." >&2
  exit 1
fi
if ! python3 -m venv --help >/dev/null 2>&1; then
  echo "Python venv support is missing. Install your OS package for python3-venv." >&2
  exit 1
fi

read -r -s -p "Paste the scrape token for this Exporter: " SCRAPE_TOKEN
echo
if [[ -z "$SCRAPE_TOKEN" ]]; then
  echo "The scrape token cannot be empty." >&2
  exit 1
fi

read -r -p "Collect Docker containers and logs? [y/N] " DOCKER_ANSWER
DOCKER_ENABLED=false
if [[ "$DOCKER_ANSWER" =~ ^[Yy]$ ]]; then
  DOCKER_ENABLED=true
  if ! getent group docker >/dev/null; then
    echo "Docker group not found. Install Docker first, or rerun and answer N." >&2
    exit 1
  fi
fi

read -r -p "FastAPI HTTP-metrics URL (optional, e.g. http://127.0.0.1:8000/internal/monitoring/http-metrics): " HTTP_METRICS_URL

if [[ "$SOURCE_ROOT" != "$INSTALL_ROOT" ]]; then
  install -d -m 755 "$INSTALL_ROOT"
  cp -R "$SOURCE_ROOT/exporter" "$INSTALL_ROOT/"
fi

if ! getent group monitoring-exporter >/dev/null; then
  groupadd --system monitoring-exporter
fi
if ! id monitoring-exporter >/dev/null 2>&1; then
  useradd --system --no-create-home --gid monitoring-exporter \
    --shell /usr/sbin/nologin monitoring-exporter
fi
if [[ "$DOCKER_ENABLED" == true ]]; then
  usermod -aG docker monitoring-exporter
fi

python3 -m venv "$INSTALL_ROOT/.venv-exporter"
"$INSTALL_ROOT/.venv-exporter/bin/pip" install \
  --disable-pip-version-check \
  -r "$INSTALL_ROOT/exporter/requirements.txt"

umask 077
printf 'EXPORTER_SCRAPE_TOKEN=%s\nEXPORTER_DOCKER_ENABLED=%s\nEXPORTER_HTTP_METRICS_URL=%s\n' \
  "$SCRAPE_TOKEN" "$DOCKER_ENABLED" "$HTTP_METRICS_URL" > "$ENV_FILE"
unset SCRAPE_TOKEN
chmod 600 "$ENV_FILE"

install -m 644 "$INSTALL_ROOT/exporter/systemd/monitoring-exporter.service" \
  "/etc/systemd/system/${SERVICE_NAME}.service"
if [[ "$DOCKER_ENABLED" == true ]]; then
  sed -i.bak 's/^# SupplementaryGroups=docker/SupplementaryGroups=docker/' \
    "/etc/systemd/system/${SERVICE_NAME}.service"
  rm -f "/etc/systemd/system/${SERVICE_NAME}.service.bak"
fi

systemctl daemon-reload
systemctl enable --now "$SERVICE_NAME"

echo
echo "Exporter installed and started."
echo "Check status: sudo systemctl status ${SERVICE_NAME}"
echo "Health check: curl http://127.0.0.1:9100/health/live"
echo "Scrape token is saved in ${ENV_FILE}; add the same token to the Scraper config."
if [[ -n "$HTTP_METRICS_URL" ]]; then
  echo "Exporter will also collect request metrics from ${HTTP_METRICS_URL}."
fi
