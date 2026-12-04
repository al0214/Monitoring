# MonitoringProject Backend 구현 요구사항

## 1. 목적 및 범위

현재 React + TypeScript 프론트엔드의 목업 화면을 실제 API로 교체하기 위해 필요한 백엔드 기능과 운영 환경을 정의한다. API는 **FastAPI**, 의존성 및 가상환경 관리는 **Poetry**, 실행 환경은 **Docker / Docker Compose**를 기준으로 한다.

저장소에는 이미 FastAPI, SQLAlchemy 기반의 간단한 API와 SQLite 설정이 있다. 로그 CRUD 일부와 `/api/v1/dashboard` 요약 API는 구현되어 있으나, 화면 전체 연동, 인증, 운영용 DB, 마이그레이션, 컨테이너 제어 등은 추가 작업이 필요하다. 기존 `backend/` 코드를 살펴 단계적으로 확장하고, 기존 SQLite 데이터가 필요하면 PostgreSQL로 이전한다.

## 2. 권장 아키텍처와 기술 선택

### 기술 스택

| 영역 | 권장 기술 |
|---|---|
| HTTP API | FastAPI + Pydantic v2 |
| Python 의존성 | Poetry (`pyproject.toml`, `poetry.lock`) |
| ORM / 마이그레이션 | SQLAlchemy 2.x + Alembic |
| DB (로컬 개발/테스트) | SQLite |
| DB (Docker Compose/운영) | PostgreSQL |
| 인증 비밀번호 | Argon2id 해시 (예: `pwdlib[argon2]`) |
| API 테스트 | pytest + FastAPI `TestClient` / HTTPX |
| 컨테이너 실행 | Dockerfile + Docker Compose |

### DB 선택

**SQLite와 PostgreSQL을 환경에 맞게 함께 지원한다.** 기존 백엔드와 같이 SQLite는 별도 DB 서버 없이 빠르게 시작하는 로컬 개발 및 단순 테스트용으로 사용하고, Docker Compose 통합 환경과 운영 환경은 PostgreSQL을 사용한다. 저장소의 `README.md`도 PostgreSQL을 목표 DB로 명시한다.

- `DATABASE_URL` 설정으로 DB를 선택한다. 로컬 간편 실행은 `sqlite:///./monitoring.db`, Compose/운영은 PostgreSQL URL을 주입한다. 자격증명은 URL에 하드코딩하거나 Git에 커밋하지 않는다.
- 두 DB는 같은 SQLAlchemy 모델과 Alembic migration을 사용하되, SQLite 전용 SQL 및 PostgreSQL 전용 SQL 사용을 최소화한다. SQLite에서 지원되지 않는 운영 기능은 PostgreSQL 통합 테스트에서 검증한다.
- SQLite는 단일 프로세스/개발 규모의 쓰기 부하에 적합한 간편 모드로 한정한다. 여러 worker, 동시 쓰기, 운영 로그/메트릭 보관 용도로는 사용하지 않는다.
- 처음에는 PostgreSQL 테이블과 인덱스로 시작한다. 메트릭 저장량이 커지면 TimescaleDB 확장을 추가하고 hypertable 및 retention/compression 정책을 검토한다. 초기부터 별도 시계열 DB를 운영하지 않는다.
- 로그와 메트릭은 보관 기간·조회 패턴을 고려한 인덱스, 페이지네이션, 정리 작업이 필요하다.
- 스키마 변경은 `create_all()`에 의존하지 않고 Alembic migration으로 관리한다.

### 구성 요소 경계

1. **Monitoring Backend**: 인증/권한, 프로젝트와 Exporter 관리, 데이터 조회, 설정, 알림 및 컨테이너 작업 API.
2. **Exporter**: 모니터링 대상 호스트에서 CPU/RAM/GPU/Disk/Network, Docker 컨테이너와 로그를 수집하고 제한된 데이터 API를 제공한다.
3. **Scraper/Worker**: 별도 프로세스로 Exporter를 주기적으로 조회하고 검증한 후 선택된 DB에 저장한다. Compose/운영에서는 PostgreSQL을 사용하며, 수집 루프를 API 요청 처리 프로세스에 넣지 않는다.
4. 프론트엔드는 Backend API만 호출한다. 브라우저가 DB, Docker Socket, Exporter 관리 비밀정보에 직접 접근하지 않도록 한다.

## 3. 프론트엔드 기능별 백엔드 요구사항

### Dashboard

- 사용자 권한으로 접근 가능한 전체 프로젝트/Exporter의 요약을 제공한다.
- CPU, RAM, Network, 최근 오류 수, Exporter 상태와 최근 이벤트를 조회한다.
- 리소스 사용률 시계열은 CPU, RAM, GPU 연산 사용률, GPU 메모리 사용률을 지원한다. GPU 미탑재 호스트는 GPU 값을 임의로 0으로 채우기보다 지원 여부/데이터 부재를 명시한다.
- 선택 기간(최근 1시간/6시간/24시간 등), 시간 버킷, 시간대 및 단위를 명확히 정의한다.
- 대시보드 카드, Exporter health, 최근 로그용 응답은 불필요한 전체 테이블 조회 없이 집계한다.

### Exporters

- Exporter 목록, 상태, 마지막 수신 시각, 호스트, 프로젝트, CPU/RAM 요약 및 검색/상태 필터를 제공한다.
- Exporter 등록·수정·삭제, 토큰 재발급/폐기, 상세 조회를 지원한다.
- 새 Exporter 등록 화면의 예시 설치 명령 대신 프로젝트에 한정된 일회성 등록 토큰 또는 만료 토큰을 발급한다. 토큰 원문은 필요한 시점에만 반환하고 저장 시 해시한다.
- `Online`, `Warning`, `Offline` 기준과 heartbeat 만료 시간을 서버에서 일관되게 계산한다.
- Exporter API 인증, TLS 설정, 요청 서명/토큰 회전 및 rate limit을 적용한다.

### Infrastructure

- 호스트별 시계열 API에서 다음 항목을 조회할 수 있어야 한다.
  - CPU 사용률, RAM 사용률
  - GPU 연산 사용률, GPU 메모리 사용률
  - Disk read/write I/O
  - Swap 사용률
  - Network RX/TX
- 각 metric에 단위, 샘플 시각, host/exporter 식별자, GPU 장치 식별자와 수집 상태를 포함한다.
- 기간·해상도·프로젝트·Exporter 필터를 받으며, 응답 크기와 최대 기간을 제한한다.
- GPU가 없는 장치와 수집 실패/누락을 구분한다.

### Logs

- 로그 수집/조회, 시간 역순 정렬, 검색, 프로젝트·Exporter·컨테이너·서비스·레벨·기간 필터를 지원한다.
- 페이지네이션은 cursor 기반을 권장하며 최대 page size를 제한한다. total count는 비용을 고려해 선택 응답 또는 별도 집계로 제공할 수 있다.
- 상세 조회에 timestamp, level, source, project, exporter, container, request ID, message, details, 선택적 stack trace를 반환한다.
- 로그 내용은 저장 전/응답 전 민감정보 마스킹 규칙을 적용하고, 토큰·비밀번호·API key를 애플리케이션 로그에 기록하지 않는다.
- TXT/CSV/JSON 내보내기는 현재 검색 조건을 적용하고 대용량은 streaming 응답으로 처리한다.
- 보관 기간이 지난 로그의 삭제/아카이빙 작업과 관련 설정을 제공한다.
- 실시간 Tail은 초기 버전에서는 polling을 허용하고, 이후 SSE 또는 WebSocket으로 확장 가능하게 한다.

### Containers

- 프로젝트/Exporter별 컨테이너 목록과 상세 정보를 제공한다: 이름, image, status, CPU, RAM, Network RX/TX, restart count, GPU 사용률 및 GPU 메모리 사용량.
- 특정 컨테이너 선택 시 CPU, RAM, GPU, GPU memory, Network I/O 시계열을 조회할 수 있어야 한다.
- 컨테이너가 GPU를 할당받지 않은 경우 GPU 관련 값은 `null` 또는 `available: false`로 표현한다. 화면 표시 문자열 `—`는 프론트엔드에서 만든다.
- 시작/중지/재시작과 restart policy(`always` 포함)는 API 작업으로 정의하고, 성공/실패 및 최종 상태를 반환한다. 비동기 제어가 필요하면 operation ID와 상태 조회 API를 둔다.
- **보안 제한**: 브라우저 요청으로 임의 Docker 명령, Docker Socket 경로, 컨테이너 ID를 실행하지 않는다. 권한 검증 후 등록된 Exporter의 제한된 작업 API를 통해 허용된 컨테이너에만 명령하고, 모든 작업을 감사 로그에 남긴다.
- 실제 컨테이너 제어가 연결되기 전에는 API를 mock mode로 두고 UI가 실제 작업 성공으로 오인하지 않도록 한다.

### HTTP Metrics

- 프로젝트별 초당 요청 수, 전체 요청 수, 평균/P95 지연, 성공/오류 응답, 상태 코드 분포, endpoint 목록 및 시계열을 제공한다.
- 데이터는 애플리케이션 계측(OpenTelemetry/Prometheus 형식 등) 또는 Exporter가 수집한 값으로 채운다. Backend 자체 API 트래픽만으로 서비스별 지표를 추정하지 않는다.
- 프로젝트 선택, 기간, endpoint 선택을 지원하고 metric 집계 기준을 API 계약에 문서화한다.

### Alerts

- Alert rule CRUD: 이름, 대상(project/exporter/container/metric), 조건, Warning/Critical threshold, 평가 구간, 연속 위반 횟수, 활성 상태.
- 규칙 평가 결과로 Alert instance를 생성하고 상태(Open/Acknowledged/Resolved), 발생/복구 시각, 최근 값, 대상 정보를 제공한다.
- Acknowledge 동작은 사용자와 시각을 기록한다. 실제 rule evaluation은 별도 Worker에서 실행한다.
- 현재 UI의 고정 임계값 표는 저장된 rule 데이터와 연결한다.

### Projects

- 프로젝트 CRUD, 멤버/권한, Exporter 연결 수, 로그 수 및 상태 요약 API.
- 프로젝트 단위 접근 권한을 모든 목록/상세/시계열 API에서 검증한다.
- 프로젝트 삭제는 연결된 데이터 처리(soft delete 또는 보존/삭제 정책)를 명시한다.

### Settings / Account / Navigation

- 사용자별 collection interval, metric/log retention, UI 언어, Workspace 메뉴 순서를 저장한다.
- 메뉴 기본 순서: Dashboard → HTTP Metrics → Logs → Infrastructure → Containers; 나머지 메뉴도 유지하며 순서 변경을 지원한다.
- 비밀번호는 **브라우저가 아니라 Backend에서 Argon2id로 해시**해 저장한다. 프론트엔드 PBKDF2는 프로토타입 기능이므로 실제 인증 연동 시 API에 평문 비밀번호를 HTTPS로 전송하고 서버에서 검증/해시한다.
- 비밀번호 변경은 현재 비밀번호 확인, 새 비밀번호 정책, 인증 세션 무효화/회전을 지원한다. 비밀번호 원문이나 복호화 가능한 형태는 DB에 저장하지 않는다.

## 4. 제안 API 계약

공통 prefix는 `/api/v1`로 하고, OpenAPI 문서와 Pydantic request/response schema를 유지한다. 아래는 구현 단위 제안이며 실제 response schema는 별도 문서/테스트로 고정한다.

| Method | Path | 기능 |
|---|---|---|
| `GET` | `/health/live`, `/health/ready` | 프로세스 생존 및 DB 연결 readiness |
| `POST` | `/auth/login` | 로그인 및 세션 발급 |
| `POST` | `/auth/logout` | 세션 종료 |
| `GET` | `/auth/me` | 현재 사용자 |
| `PUT` | `/auth/password` | 비밀번호 변경 |
| `GET` | `/dashboard/summary` | Dashboard 요약 |
| `GET` | `/metrics/series` | Infrastructure/Dashboard 시계열 |
| `GET` | `/projects` / `/projects/{id}` | 프로젝트 목록/상세 |
| `GET, POST` | `/exporters` | Exporter 목록/등록 |
| `GET, PATCH, DELETE` | `/exporters/{id}` | Exporter 상세/수정/삭제 |
| `POST` | `/exporters/{id}/rotate-token` | Exporter 인증 토큰 회전 |
| `GET` | `/logs` / `/logs/{id}` | 필터된 로그 목록 및 상세 |
| `GET` | `/logs/export` | 현재 조건 로그 다운로드 |
| `GET` | `/http-metrics/summary` | 프로젝트 HTTP 요약/상태 코드 |
| `GET` | `/http-metrics/series` | 요청/지연 시계열 |
| `GET` | `/http-metrics/endpoints` | endpoint 목록과 지표 |
| `GET` | `/containers` / `/containers/{id}` | 컨테이너 목록 및 상세 |
| `GET` | `/containers/{id}/metrics` | 컨테이너 resource 시계열 |
| `POST` | `/containers/{id}/actions` | allowlist된 start/stop/restart |
| `PATCH` | `/containers/{id}/restart-policy` | 재시작 정책 변경 |
| `GET, POST` | `/alerts/rules` | Alert rule 목록/생성 |
| `GET, PATCH, DELETE` | `/alerts/rules/{id}` | Alert rule 상세/수정/삭제 |
| `GET` | `/alerts` | Alert instance 목록/필터 |
| `POST` | `/alerts/{id}/acknowledge` | 사용자 확인 처리 |
| `GET, PATCH` | `/settings` | 사용자/워크스페이스 설정 조회 및 변경 |

목록 API의 공통 필터는 프로젝트, 시간 범위, 페이지 크기, 정렬을 명시한다. 잘못된 필터는 일관된 `422` 형식으로 반환한다. 인증 오류 `401`, 권한 부족 `403`, 대상 없음 `404`, 충돌 `409`, 내부/외부 의존성 오류 `5xx`를 구분하고 오류 응답에 추적용 `request_id`를 포함한다.

## 5. 데이터 모델 초안

- `users`: 이메일/로그인 ID, Argon2id password hash, 역할, 활성 여부, 생성/수정 시각.
- `sessions` 또는 refresh token 저장소: 해시된 refresh token, 만료 및 폐기 시각, 기기 정보.
- `projects`: 이름, slug, 상태, 소유자, 생성/수정 시각.
- `project_members`: 사용자, 프로젝트, 역할.
- `exporters`: project ID, 고유 이름/host, token hash, 상태, 마지막 heartbeat, metadata.
- `metric_samples`: exporter/host, metric name, value, unit, timestamp, labels JSONB. 시계열 조회용 복합 인덱스 `(exporter_id, metric_name, timestamp)`.
- `gpu_devices`: exporter, 장치 식별자/model, 메모리 총량 및 지원 capability.
- `logs`: 프로젝트/exporter/container, timestamp, level, service, request ID, message/details/stack trace. `(project_id, timestamp)`, `(exporter_id, timestamp)`, level 등의 조회 인덱스를 둔다.
- `containers`: exporter, 외부 container ID, name/image/status, resource snapshot, restart count, restart policy, last seen. 외부 식별자는 exporter 범위에서 unique.
- `container_actions`: 요청 사용자, container, action, 결과, 오류 요약, 요청/완료 시각.
- `http_metric_samples` 또는 공통 metric sample: project, endpoint/method/status class, request count, latency aggregates, timestamp.
- `alert_rules`, `alert_instances`, `alert_events`: 규칙 정의와 평가 이력 분리.
- `user_settings`: 사용자별 locale, menu order JSONB, collection/retention 등 허용된 설정.
- 일반 테이블은 `created_at`, `updated_at`을 UTC로 저장하고 FK 및 삭제 정책을 명시한다.

## 6. 인증 및 보안 필수 조건

- 공개 CORS origin을 개발/운영 환경별로 제한하고 production에서 wildcard를 금지한다.
- HTTPS 전제, 비밀번호 최소 정책, login rate limit, brute-force 방어, 안전한 세션 만료/폐기, CSRF 고려 및 보안 헤더를 적용한다.
- Browser storage에 인증 비밀정보를 보관하는 것을 기본 설계로 삼지 않는다. 웹 클라이언트 인증은 HttpOnly/Secure/SameSite cookie 기반을 우선 검토한다.
- API에서 모든 리소스에 대해 project scope/role 권한을 검증한다. ID 추측만으로 다른 프로젝트 데이터에 접근할 수 없어야 한다.
- Exporter token, refresh token, 비밀번호, 설치 토큰, 로그 민감정보를 평문 로그에 쓰지 않는다.
- Docker Engine/Socket은 인터넷이나 브라우저에 노출하지 않는다. 컨테이너 작업은 최소 권한의 통제된 Adapter로 제한한다.
- 비밀값은 `.env`로 주입하고 `.env` 파일을 Git에 커밋하지 않는다. production secret은 Secret Manager로 이전 가능하게 한다.

## 7. Poetry 및 Docker 구현 요구사항

### Poetry

- `backend/pyproject.toml`을 Poetry 형식으로 전환/정리하고 `backend/poetry.lock`을 커밋한다.
- 런타임/개발 의존성 그룹을 구분한다. 최소 런타임: FastAPI, Uvicorn, SQLAlchemy, Alembic, PostgreSQL driver (예: `psycopg`), Pydantic Settings, Argon2/JWT 관련 안전한 라이브러리. SQLite driver는 Python 기본 `sqlite3`를 사용한다.
- 개발 그룹: pytest, HTTPX, Ruff 및 type checker 등.
- CI와 개발 환경 모두 lock file 기준 재현 설치를 사용한다.

### Docker / Docker Compose

- `backend/Dockerfile`: Poetry lock 기반 설치, slim Python base image, non-root 사용자, 단일 Uvicorn 실행 명령, health check.
- root `docker-compose.yml` 또는 backend 전용 Compose 파일:
  - `api`: FastAPI 서비스, 환경변수, DB dependency/readiness, 포트 매핑.
  - `db`: PostgreSQL image, named volume, health check, 초기 DB/user 환경변수. Compose API는 PostgreSQL을 사용한다.
  - SQLite용 Compose 서비스는 만들지 않는다. SQLite 간편 로컬 실행이 필요한 경우 API만 실행하고 로컬 파일 경로를 `DATABASE_URL`로 지정한다.
  - 이후 `scraper`는 별도 서비스로 추가한다. API와 수집 worker의 생명주기/스케일을 분리한다.
- DB 포트 및 관리자 계정은 로컬 개발에 필요한 경우에만 노출한다. 운영에서는 인증·네트워크 경계를 적용한다.
- 컨테이너 재시작 정책, persistent volume, migration 실행 절차, 로그/백업/복구 방법을 README에 기록한다.
- `docker compose up --build`로 API와 DB가 실행되고 `/health/ready`가 정상 응답해야 한다.

## 8. 구현 순서

1. **기반 정비**: Poetry/lock, 설정 관리, Dockerfile/Compose, SQLite 및 PostgreSQL URL 구성, Alembic, health endpoint.
2. **인증과 기본 엔티티**: User/Project/Exporter, 로그인/권한, exporter token 인증.
3. **수집 파이프라인**: 데이터 계약 확정, Scraper 분리, PostgreSQL metric/log 저장 및 retention.
4. **프론트 핵심 연동**: Dashboard, Infrastructure, Logs, Containers 목록/상세 및 지표 API.
5. **기능 확장**: HTTP Metrics, Alerts, Projects, 사용자 Settings 및 메뉴 순서.
6. **제어·운영 보강**: 제한된 컨테이너 action adapter, 감사 로그, pagination/query 최적화, 백업/관측성.

각 단계에서 API schema 및 성공/실패/권한 테스트를 작성하고, 프론트엔드 목업을 API 응답으로 바꿀 때 로딩·빈 결과·오류 상태도 연결한다.

## 9. 완료 조건

- Poetry lock만으로 새 환경에서 설치 및 테스트가 재현된다.
- SQLite 로컬 간편 실행과 PostgreSQL Docker Compose 실행이 모두 가능하고, 두 설정에서 migration 및 API 테스트가 검증된다.
- API가 위 프론트엔드 기능의 실제 데이터/상태/필터 동작을 지원한다.
- 프로젝트 간 데이터 격리, 인증/권한, 비밀번호 해시, Exporter token 보호가 테스트된다.
- GPU 미지원과 수집 누락을 구분하며 컨테이너 action 실패가 명확한 오류로 반환된다.
- 메트릭/로그 retention, DB migration, 백업/복구, 개발 실행 방법이 문서화된다.
