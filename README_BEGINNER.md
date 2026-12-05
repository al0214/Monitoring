# MonitoringProject 쉬운 설치 안내

이 문서는 개발 경험이 없는 분을 위한 안내입니다. 복잡한 설정 파일을 직접 작성하지 않고, 설치 스크립트로 웹 화면과 데이터베이스를 시작합니다.

## 이 프로그램으로 할 수 있는 일

MonitoringProject는 Linux 서버의 CPU, 메모리, 디스크, 네트워크와 Docker 컨테이너 정보를 웹 화면에 모아 보여줍니다.

웹 화면만 설치하면 아직 서버 정보는 표시되지 않습니다. 실제 서버 정보를 보려면 그 서버에도 Exporter를 설치해야 합니다. 이 과정은 아래 **서버 정보 연결하기**에서 설명합니다.

## 먼저 준비하기

### 내 컴퓨터에서 시험해 보기

1. [Docker Desktop](https://www.docker.com/products/docker-desktop/)을 설치합니다.
   - Windows에서는 WSL 2 사용을 요청할 수 있습니다. 설치 화면의 안내를 따라 주세요.
   - Mac에서는 사용 중인 Mac 종류에 맞는 버전을 선택하세요.
2. Docker Desktop을 실행하고, 상태가 **Running** 또는 실행 중으로 바뀔 때까지 기다립니다.
3. 이 프로젝트 파일을 컴퓨터에 내려받습니다. GitHub에서 **Code → Download ZIP**을 선택해도 됩니다. ZIP 파일은 먼저 압축을 풉니다.

> 실제 운영 서버에 설치하려면 Linux 서버와 보안 설정이 필요합니다. 공개 인터넷에 바로 노출하지 마세요. 서버 운영 안내는 [README_ON_SERVER.md](README_ON_SERVER.md)를 참고하세요.

## 한 번에 설치하기

프로젝트 폴더를 엽니다. `docker-compose.yml`과 `install.sh`가 보이는 폴더가 맞습니다.

### Mac 또는 Linux

터미널을 열고 프로젝트 폴더로 이동한 뒤 실행합니다.

```sh
./install.sh
```

`Permission denied`가 나오면 아래 명령을 한 번 실행하고 다시 시도하세요.

```sh
sh install.sh
```

### Windows

Windows에서는 Docker Desktop을 실행한 뒤, 프로젝트 폴더를 열고 주소창에 `powershell`을 입력해 PowerShell을 실행합니다. 다음을 입력하세요.

```powershell
docker compose up --build -d
```

Windows 명령은 필요한 보안 설정 파일을 자동으로 준비하지 않으므로, 인터넷에 공개하는 용도로 사용하지 마세요. Mac/Linux 설치 스크립트 또는 [서버 운영 안내](README_ON_SERVER.md)를 이용하는 것을 권장합니다.

처음 실행할 때 프로그램 파일을 내려받고 빌드하므로 몇 분 걸릴 수 있습니다. 설치가 끝나면 웹 브라우저에서 다음 주소를 엽니다.

**<http://localhost:5174>**

처음 접속하면 관리자 비밀번호를 만들라는 화면이 나옵니다. 기억할 수 있는 강한 비밀번호를 설정해 주세요. 이 비밀번호는 MonitoringProject 화면에 로그인할 때 사용합니다.

## 프로그램 다시 열기와 종료

- Docker Desktop이 실행 중이면 웹 화면은 <http://localhost:5174>에서 볼 수 있습니다.
- 프로그램을 종료하려면 프로젝트 폴더에서 `docker compose down`을 실행합니다.
- 다시 시작하려면 `docker compose up -d`를 실행합니다.
- `docker compose down -v`는 저장된 데이터를 지울 수 있으므로 실행하지 마세요.

## 서버 정보 연결하기

서버 정보 수집은 조금 더 설정이 필요합니다. 수집할 서버가 Linux여야 하며, MonitoringProject 웹 화면과 통신할 수 있어야 합니다.

1. 웹 화면 왼쪽에서 **Projects**를 눌러 프로젝트를 만듭니다. 예: `내 서버`.
2. **Exporters** 메뉴에서 **Add exporter**를 누르고 서버를 등록합니다.
3. 등록이 끝나면 화면에 한 번 표시되는 등록 키를 복사해 둡니다.
4. Linux 서버에 프로젝트 파일이 있다면 그 폴더에서 다음을 실행합니다.

   ```sh
   sudo ./exporter/install.sh
   ```

5. 설치 질문에 따라 Exporter 비밀 토큰을 입력합니다. Docker 컨테이너 수집을 원하지 않거나 잘 모르겠으면 `N`을 선택해도 됩니다.
6. MonitoringProject 폴더의 `scraper.env`와 `scraper.yml` 설정이 필요합니다. 이 단계는 토큰과 서버 주소를 정확히 입력해야 하므로, [README.md의 Scraper 설정 안내](README.md#4-scraper가-exporter를-읽도록-설정)를 따라 주세요.
7. 수집을 시작한 뒤 1~2분 기다리고 웹 화면을 새로고침합니다.

HTTP 요청 수·응답 코드·응답 시간도 보고 싶다면, 요청을 받는 앱 자체에 계측을 추가해야 합니다. 이 저장소는 FastAPI 앱용 계측 파일을 제공합니다. 자세한 연결 방법은 [README.md의 FastAPI 계측 안내](README.md#fastapi-애플리케이션의-http-요청-메트릭도-수집하기)를 참고하세요. 앱 계측 없이 CPU·메모리·디스크를 수집하는 것만으로는 HTTP 요청 메트릭이 생기지 않습니다.

토큰은 비밀번호와 같은 비밀값입니다. 다른 사람에게 보내거나 GitHub에 올리지 마세요. Exporter의 9100 포트도 인터넷에 공개하지 마세요.

## 문제가 생겼을 때

- 웹 화면이 열리지 않으면 Docker Desktop이 실행 중인지 확인하고, 잠시 기다린 뒤 새로고침하세요.
- 설치 중 오류가 나오면 오류 문구를 복사해 관리자나 도움을 줄 사람에게 전달하세요. 비밀번호와 토큰은 지우고 공유하세요.
- 프로그램과 데이터를 초기화해야 한다면 먼저 관리자에게 문의하세요. 데이터 삭제 명령은 되돌릴 수 없습니다.

## 더 자세한 안내

- [README.md](README.md): 개발자·관리자를 위한 전체 설치 및 설정 방법
- [README_ON_SERVER.md](README_ON_SERVER.md): Linux 서버 한 대에서 운영하는 방법
