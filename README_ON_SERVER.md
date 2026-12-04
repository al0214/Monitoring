# 한 대의 서버에서 전부 실행하기

Monitoring 웹 화면, Backend, 데이터베이스, Scraper, Exporter를 **Linux 서버 한 대**에서 실행하는 방법입니다.

## 필요한 것

- Linux 서버
- Docker와 Docker Compose
- Git
- Python 3.12 이상
- 웹 화면을 실행할 때는 Node.js와 npm도 필요합니다

## 1. 프로젝트 내려받기

서버 터미널에서 저장소를 내려받고 프로젝트 폴더로 이동합니다. 주소는 본인 저장소 주소로 바꾸세요.

```bash
git clone https://github.com/내계정/저장소이름.git
cd 저장소이름
```

## 2. Backend와 데이터베이스 시작하기

프로젝트 폴더에서 아래 명령 하나를 실행하면 Backend와 데이터베이스가 시작됩니다. 비밀번호 파일을 미리 만들 필요가 없습니다.

```bash
docker compose up --build -d
```

이 기본 설정은 한 대의 서버에서 시험하거나 개인적으로 사용할 때 편리하도록 되어 있습니다. 데이터베이스 포트는 외부에 공개되지 않습니다. 인터넷에 공개하거나 여러 사람이 사용하는 운영 서버라면 실행 전에 프로젝트 폴더에 `.env` 파일을 만들고, 아래처럼 긴 임의의 비밀번호를 설정하세요.

```bash
cat > .env <<EOF
POSTGRES_PASSWORD=$(openssl rand -hex 32)
ACTION_SIGNING_SECRET=$(openssl rand -hex 32)
EOF
```

`.env` 파일은 비밀값을 담으므로 다른 사람과 공유하거나 GitHub에 올리지 마세요.

## 3. 같은 서버에 Exporter 설치하기

Exporter가 이 Linux 서버의 CPU, 메모리, 디스크 정보를 읽습니다. 프로젝트 폴더에서 아래 명령을 실행하세요.

```bash
sudo ./exporter/install.sh
```

설치 중:

1. Scraper와 공유할 비밀 토큰을 입력합니다. 이 값을 복사해 두세요.
2. Docker 컨테이너 정보도 모을지 선택합니다. Docker를 쓰지 않거나 잘 모르겠다면 `N`을 선택해도 됩니다.

설치가 끝나면 동작을 확인합니다.

```bash
curl http://localhost:9100/health/live
```

`{"status":"ok"}`가 나오면 정상입니다.

## 4. 웹 화면 열기

프로젝트 폴더에서 다음 명령을 실행합니다.

```bash
cd frontend
npm install
npm run dev -- --host 0.0.0.0
```

웹 브라우저에서 `http://서버_IP_주소:5173`을 엽니다. 서버 안에서 직접 브라우저를 쓰는 경우에는 `http://localhost:5173`을 열면 됩니다.

화면을 계속 사용하려면 이 명령을 실행한 터미널을 켜 둡니다. `Ctrl+C`를 누르면 웹 화면 서버가 종료됩니다.

## 5. 웹에서 프로젝트와 Exporter 등록하기

1. 웹 화면에 처음 접속하면 관리자 비밀번호를 만듭니다.
2. 왼쪽의 **Projects** 메뉴에서 프로젝트를 만듭니다. 예: `내 서버`
3. 왼쪽의 **Exporters** 메뉴에서 **Add exporter**를 누릅니다.
4. 프로젝트를 선택하고 서버 이름과 서버 IP 주소를 입력합니다.
5. 등록이 끝나면 표시되는 등록 토큰을 복사해 둡니다. Scraper 설정에 필요합니다.

## 6. Scraper 설정하기

아래 단계는 프로젝트 폴더에서 실행합니다. `frontend` 폴더 안에 있다면 먼저 `cd ..`로 프로젝트 폴더로 돌아오세요.

예시 설정 파일을 복사합니다.

```bash
cp scraper.example.yml scraper.yml
cp scraper.env.example scraper.env
```

`scraper.env` 파일을 엽니다.

```bash
nano scraper.env
```

다음 두 값을 실제 값으로 바꾸고 저장합니다.

- `NODE1_SCRAPE_TOKEN`: Exporter 설치 중 입력한 토큰
- `NODE1_INGEST_TOKEN`: 웹에서 Exporter를 등록한 뒤 복사한 등록 토큰

`nano`에서 저장은 `Ctrl+O`, Enter, 종료는 `Ctrl+X`입니다.

이제 Scraper 설정 파일을 엽니다.

```bash
nano scraper.yml
```

`targets: []`를 지우고 아래 내용을 넣습니다. `내 서버`는 앞에서 만든 프로젝트 이름과 똑같이 쓰세요.

```yaml
targets:
  - project: 내 서버
    name: linux-server-1
    url: http://host.docker.internal:9100
    scrape_token: ${NODE1_SCRAPE_TOKEN}
    ingest_token: ${NODE1_INGEST_TOKEN}
    interval_seconds: 15
    timeout_seconds: 5
```

`host.docker.internal`은 Docker 안에서 같은 Linux 서버의 Exporter에 접속하기 위한 주소입니다. 이 프로젝트의 Compose 설정이 해당 주소를 준비합니다.

Scraper를 시작합니다.

```bash
SCRAPER_CONFIG_PATH=./scraper.yml \
SCRAPER_ENV_FILE=./scraper.env \
docker compose --profile collector up --build -d scraper
```

## 7. 데이터 확인하기

1~2분 기다린 뒤 웹 화면을 새로고침합니다. CPU와 메모리 등 서버 정보가 표시됩니다.

Scraper에 문제가 있는지 확인하려면 다음 명령을 실행합니다.

```bash
docker compose logs --tail=50 scraper
```

Exporter 상태는 다음처럼 확인할 수 있습니다.

```bash
sudo systemctl status monitoring-exporter
```

## 서버를 다시 켰을 때

Backend, 데이터베이스, Scraper, Exporter는 자동으로 다시 시작됩니다. 웹 화면 개발 서버는 자동 시작되지 않으므로, 다시 보려면 `frontend` 폴더에서 다음 명령을 실행하세요.

```bash
npm run dev -- --host 0.0.0.0
```

## 비밀값과 네트워크 주의사항

- `scraper.env`에는 비밀 토큰이 있습니다. 다른 사람에게 보내거나 GitHub에 올리지 마세요.
- Exporter의 9100 포트는 외부 인터넷에 공개하지 마세요. 필요한 경우 같은 서버 안에서만 접근하도록 방화벽을 제한하세요.
- 웹 화면 개발 서버는 운영용 웹 서버가 아닙니다. 실제 서비스로 공개할 때는 HTTPS를 제공하는 웹 서버를 별도로 설정하세요.
