# MonitoringProject

Linux 서버의 CPU·메모리·디스크·네트워크 사용량과 Docker 컨테이너 상태를 모아 웹 화면에서 보여주는 모니터링 도구입니다.

비전공자를 위한 쉬운 설치 방법은 [README_BEGINNER.md](README_BEGINNER.md)를 참고하세요. 이 문서는 전체 설치·설정 과정을 설명하는 기술 안내입니다.

## 먼저 알아둘 것

데이터를 모으려면 두 프로그램이 함께 동작해야 합니다.

1. **Exporter**: 모니터링할 Linux 서버에 설치합니다. 그 서버의 자원과 컨테이너 정보를 읽습니다.
2. **Scraper**: Monitoring 서버에서 실행합니다. Exporter가 제공한 정보를 가져와 데이터베이스에 저장합니다.

웹 화면만 실행하면 실제 모니터링 데이터는 표시되지 않습니다. 현재 HTTP 요청 지표는 애플리케이션을 별도로 계측해야 들어옵니다.

## 준비물

- Monitoring 서버: Docker와 Docker Compose v2.24 이상
- 화면 개발 실행: Node.js와 npm
- 모니터링할 서버: Linux, Python 3.12 이상
- Docker 컨테이너까지 확인하려면: 모니터링할 서버에 Docker 설치

## 1. Monitoring 서버 실행

저장소를 내려받아 프로젝트 폴더로 이동합니다. 프로젝트 루트는 `docker-compose.yml` 파일이 있는 폴더입니다.

웹 화면, Backend와 데이터베이스를 시작합니다.

```bash
docker compose up --build -d
```

데이터베이스 비밀번호는 첫 실행 시 임의로 생성되어 DB와 Backend만 연결된 별도 Docker 볼륨에 저장됩니다. 인터넷에 공개하는 운영 서버라면 HTTPS를 설정하고 `.env`에 강한 `ACTION_SIGNING_SECRET`과 `COOKIE_SECURE=true`를 설정하세요. 기존 DB를 업그레이드할 때는 이전에 사용한 `.env`의 `POSTGRES_PASSWORD`를 보존하세요. 예전 설치 때 비밀번호를 별도로 지정하지 않았다면 DB 볼륨을 삭제하지 말고 먼저 이전 설정을 확인하세요.

브라우저에서 <http://localhost:5174>을 엽니다. 다른 기기에서 접속하려면 `localhost` 대신 서버 IP 주소를 사용하세요. 처음 접속할 때 관리자 비밀번호를 만듭니다. 비밀번호는 8자 이상이어야 합니다. Backend API 문서는 서버 안에서 <http://localhost:8001/docs>로 볼 수 있습니다.

## 2. 웹에서 프로젝트와 Exporter 추가

1. 웹 화면 왼쪽 메뉴에서 **Projects**를 누릅니다.
2. 프로젝트 이름을 입력하고 **Create project**를 눌러 프로젝트를 만듭니다.
3. 왼쪽 메뉴에서 **Exporters**를 누른 다음 **Add exporter**를 누릅니다.
4. 방금 만든 프로젝트를 선택하고 서버 이름과 IP 주소를 입력합니다.
5. 등록이 완료되면 화면에 나온 등록 토큰을 복사해 둡니다. 다음 단계에서 필요합니다.

프로젝트는 모니터링 대상을 묶는 이름표입니다. Exporter는 실제 서버를 등록하는 항목입니다.

## 3. 모니터링할 Linux 서버에 Exporter 설치

이 단계는 **데이터를 가져오고 싶은 Linux 서버에서** 실행합니다. Monitoring 서버와 다른 컴퓨터라면 그 Linux 서버에서 명령을 입력하세요.

저장소를 서버에 내려받습니다. 주소를 본인 저장소 주소로 바꾸세요.

```bash
git clone https://github.com/내계정/저장소이름.git
cd 저장소이름
```

그 다음 **명령 하나**로 설치합니다.

```bash
sudo ./exporter/install.sh
```

설치 도중 Scraper와 공유할 비밀 토큰을 입력하고, Docker 컨테이너도 수집할지 선택합니다. 설치 프로그램이 필요한 패키지를 설치하고 Exporter를 자동 실행합니다. Docker 수집을 켜면 Docker 그룹 권한이 필요합니다. 이 권한은 서버 관리자 권한과 같으므로 필요한 경우에만 켜세요.

정상 실행 여부를 확인합니다.

```bash
curl http://localhost:9100/health/live
```

`{"status":"ok"}`가 나오면 Exporter가 실행 중입니다. 9100 포트는 Monitoring 서버에서만 접근할 수 있게 방화벽을 설정하세요. 이 주소는 암호화되지 않은 HTTP이므로 인터넷에 공개하지 마세요.

설치 때 입력한 토큰은 Scraper 설정의 `NODE1_SCRAPE_TOKEN`으로 입력합니다.

### FastAPI 애플리케이션의 HTTP 요청 메트릭도 수집하기

HTTP 메트릭은 서버 Exporter가 네트워크 트래픽만 보고 알아낼 수 없습니다. 요청을 받는 FastAPI 앱 안에 계측을 추가하고, Exporter가 앱의 보호된 메트릭 경로를 주기적으로 읽도록 설정합니다. 이후 메트릭은 기존 경로인 **Exporter → Scraper → Backend**로 전달됩니다.

#### MonitoringProject Backend 자체의 요청을 수집하는 경우

1. Exporter 설치 때 사용할 Bearer 토큰을 정합니다.
2. MonitoringProject 루트의 `.env`에 다음 값을 추가합니다. `HTTP_METRICS_SCRAPE_TOKEN`은 Exporter 설치 때 입력하는 scrape token과 반드시 같아야 합니다.

   ```dotenv
   HTTP_METRICS_SCRAPE_TOKEN=여기에_비밀_토큰
   ```

3. Exporter 설치 프로그램이 물어보는 URL에 `http://127.0.0.1:8001/internal/monitoring/http-metrics`를 입력합니다. `API_PORT`를 바꿨다면 그 포트를 사용합니다. Backend도 다시 시작합니다.

#### 별도의 FastAPI 앱 요청을 수집하는 경우

1. 이 저장소의 `backend/app/http_metrics.py` 파일을 모니터링할 FastAPI 앱 프로젝트에 복사합니다. 추가 Python 패키지는 필요하지 않습니다.
2. 앱의 FastAPI 객체를 만드는 코드에 아래 내용을 추가합니다. `EXPORTER_SCRAPE_TOKEN`은 앞서 Exporter 설치 때 입력한 값과 같아야 합니다.

   ```python
   import os
   from http_metrics import install_http_metrics

   install_http_metrics(app, scrape_token=os.environ["EXPORTER_SCRAPE_TOKEN"])
   ```

3. 대상 앱 환경에 `EXPORTER_SCRAPE_TOKEN`을 설정하고, 앱을 다시 시작합니다.
4. 모니터링 대상 서버에서 Exporter를 설치하거나 다시 실행할 때, 질문에 나오는 **FastAPI HTTP-metrics URL**에 앱 주소를 입력합니다. 앱이 다른 포트를 사용한다면 `8000`을 바꿉니다.

   ```text
   http://127.0.0.1:8000/internal/monitoring/http-metrics
   ```

   Exporter 설치가 이미 끝났다면 `/etc/monitoring-exporter.env`에 `EXPORTER_HTTP_METRICS_URL` 값을 추가하고 `sudo systemctl restart monitoring-exporter`를 실행할 수 있습니다.

계측은 URL 경로 템플릿(예: `/orders/{order_id}`), HTTP 메서드, 응답 코드, 요청 수, 총 지연 시간, 근사 P95를 모읍니다. 메트릭 조회 경로와 일반 health 경로는 집계에서 제외합니다. 조회 URL은 Bearer 토큰으로 보호되며, 앱은 메트릭을 Exporter가 읽을 때까지 메모리에 보관합니다. Exporter가 읽은 배치는 기존 Scraper가 `/api/v1/ingest`로 보내므로 별도 Scraper 설정이나 Backend 저장 코드는 필요하지 않습니다.

## 4. Scraper가 Exporter를 읽도록 설정

다음 단계는 다시 **Monitoring 서버의 프로젝트 폴더**에서 진행합니다.

설정 파일을 복사합니다.

```bash
cp scraper.example.yml scraper.yml
cp scraper.env.example scraper.env
```

`scraper.env` 파일을 열어 다음 두 값을 채웁니다.

- `NODE1_SCRAPE_TOKEN`: Linux 서버의 `/etc/monitoring-exporter.env`에 넣은 것과 같은 값
- `NODE1_INGEST_TOKEN`: 앞 단계에서 Exporter 등록 후 복사한 `registration_token`

`scraper.yml` 파일을 열어 `targets: []` 부분을 아래처럼 바꿉니다.

```yaml
targets:
  - project: 내 서버
    name: linux-server-1
    url: http://서버_IP_주소:9100
    scrape_token: ${NODE1_SCRAPE_TOKEN}
    ingest_token: ${NODE1_INGEST_TOKEN}
    interval_seconds: 15
    timeout_seconds: 5
```

`내 서버`는 프로젝트 이름과 똑같이 쓰고, `서버_IP_주소`는 실제 Linux 서버의 IP 주소로 바꾸세요. Scraper를 실행합니다.

```bash
SCRAPER_CONFIG_PATH=./scraper.yml \
SCRAPER_ENV_FILE=./scraper.env \
docker compose --profile collector up --build -d scraper
```

이 명령은 처음 실행한 Compose 프로젝트와 같은 이름(`monitoringproject`)을 사용하므로 기존 Backend와 데이터베이스를 재사용합니다. 프로젝트 폴더에서 실행하세요.

잠시 기다린 뒤 웹 화면을 새로고침하면 수집된 정보가 표시됩니다. `scraper.yml`과 `scraper.env`에는 비밀값이 있으니 GitHub에 올리지 마세요. 두 파일은 `.gitignore`에 등록되어 있습니다.

## 테스트

프로젝트 루트에서 Frontend 테스트를 실행합니다.

```bash
cd frontend
npm test
npm run lint
npm run build
```

Backend와 Exporter 테스트는 프로젝트 루트에서 실행합니다.

```bash
cd backend
poetry install
poetry run pytest -q
PYTHONPATH=.. poetry run pytest ../exporter/tests -q
```

## 폴더 안내

- `frontend/` — 웹 화면
- `backend/` — API와 데이터 저장
- `exporter/` — Linux 서버에서 정보를 모으는 프로그램
- `backend/scraper/` — Exporter에서 정보를 가져오는 프로그램
- `scraper.example.yml`, `scraper.env.example` — Scraper 설정 예시
