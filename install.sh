#!/usr/bin/env sh
set -eu

PROJECT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$PROJECT_DIR"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker가 설치되어 있지 않습니다."
  echo "초보자 안내서의 Docker 설치 방법을 먼저 따라 주세요: README_BEGINNER.md"
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "Docker가 실행 중이 아닙니다. Docker Desktop을 실행한 뒤 다시 시도해 주세요."
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose를 찾을 수 없습니다. Docker Desktop을 업데이트해 주세요."
  exit 1
fi

if [ ! -f .env ]; then
  umask 077
  : > .env
fi

if ! grep -q '^ACTION_SIGNING_SECRET=' .env; then
  if command -v openssl >/dev/null 2>&1; then
    signing_secret=$(openssl rand -hex 32)
  elif command -v python3 >/dev/null 2>&1; then
    signing_secret=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
  else
    echo "보안 키를 만들려면 openssl 또는 Python 3가 필요합니다."
    exit 1
  fi
  printf '\nACTION_SIGNING_SECRET=%s\n' "$signing_secret" >> .env
  chmod 600 .env
fi

echo "MonitoringProject를 시작합니다. 첫 실행은 몇 분 걸릴 수 있습니다."
docker compose up --build -d

echo
echo "설치가 끝났습니다."
echo "웹 화면: http://localhost:5174"
echo "처음 열면 관리자 비밀번호를 만들어 주세요."
echo "종료할 때는 이 폴더에서 'docker compose down'을 실행하면 됩니다."
echo "데이터를 지우지 않으려면 'docker compose down -v'는 실행하지 마세요."
