import { createContext, useContext, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from "recharts";
import {
  navigation, type Exporter, type LogRecord, type PageId,
} from "./navigation";
import { apiRequest, queryString } from "./api";

const pageTitles: Record<PageId, string> = {
  dashboard: "Dashboard",
  exporters: "Exporters",
  metrics: "Infrastructure",
  logs: "Logs",
  containers: "Containers",
  alerts: "Alerts",
  projects: "Projects",
  http: "HTTP Metrics",
  settings: "Settings",
};

type Language = "en" | "ko";
const LanguageContext = createContext<Language>("en");
const ErrorNoticeContext = createContext<(message: string) => void>(() => {});
const useErrorNotice = () => useContext(ErrorNoticeContext);
type ApiContainer = {
  id: number; name: string; image: string; exporter: string; status: string; cpu: string; memory: string;
  networkRx: string; networkTx: string; restarts: number; gpuUsage: string; gpuMemoryUsage: string;
  restartPolicy: string;
};
type ApiProject = { id: number; name: string; exporters: number; status: string; logs: number };
type ApiAlert = { id: number; severity: string; title: string; target: string; time: string; state: string };
type ApiAlertRule = { id: number; name: string; metric: string; warning_threshold: number; critical_threshold: number; enabled: boolean };
type ApiHttpProject = {
  id: number; project: string; totalRequests: number; requestsPerSecond: number; latencyMs: number;
  p95LatencyMs: number; connection: string; statusCodes: Record<string, number>;
  endpoints: { method: string; path: string; requests: number; status: number; latency: number }[];
  requestSeries: number[]; latencySeries: number[];
};
type ChartPoint = Record<string, string | number>;
type DashboardSummary = {
  cpu_percent: number | null; memory_percent: number | null; network_rx_bytes_sec: number | null;
  error_count: number; exporters: { online: number; warning: number; offline: number; total: number };
};
type ApiSettings = { locale: Language; menu_order: PageId[]; collection_interval_seconds: number; metric_retention_days: number; log_retention_days: number };
type MonitoringData = {
  exporters: Exporter[]; logs: LogRecord[]; containers: ApiContainer[]; alerts: ApiAlert[]; alertRules: ApiAlertRule[];
  projects: ApiProject[]; httpProjectMetrics: ApiHttpProject[]; chartData: ChartPoint[];
  summary: DashboardSummary | null; settings: ApiSettings | null; loading: boolean;
  refresh: () => void; saveSettings: (patch: Partial<ApiSettings>) => Promise<void>;
};
const MonitoringDataContext = createContext<MonitoringData>({
  exporters: [], logs: [], containers: [], alerts: [], alertRules: [], projects: [], httpProjectMetrics: [],
  chartData: [], summary: null, settings: null, loading: true, refresh: () => {},
  saveSettings: async () => {},
});
const useMonitoringData = () => useContext(MonitoringDataContext);
const translations: Record<string, string> = {
  "System overview": "시스템 개요", "Monitor your infrastructure health in real time.": "인프라 상태를 실시간으로 모니터링하세요.",
  "Add exporter": "Exporter 추가", "Active Exporters": "활성 Exporter", "Avg. CPU Usage": "평균 CPU 사용률",
  "Memory Usage": "메모리 사용량", "Network Traffic": "네트워크 트래픽", "Errors (24h)": "오류 (24시간)", "vs. last week": "지난주 대비",
  "vs. previous hour": "이전 시간 대비", "of 12.8 GB total": "총 12.8 GB 중", "needs attention": "확인이 필요합니다",
  "Resource utilization": "리소스 사용률", "CPU and memory across all exporters": "전체 Exporter의 CPU 및 메모리",
  "CPU, RAM, GPU and GPU memory utilization": "CPU, RAM, GPU 및 GPU 메모리 사용률",
  "Last 1 hour": "최근 1시간", "Last 6 hours": "최근 6시간", "Last 24 hours": "최근 24시간",
  "Exporter health": "Exporter 상태", "Current status by host": "호스트별 현재 상태", "View all exporters": "전체 Exporter 보기",
  "Recent logs": "최근 로그", "Latest events from your infrastructure": "인프라에서 발생한 최신 이벤트", "View all logs": "전체 로그 보기",
  "Manage the agents collecting data from your hosts.": "호스트 데이터를 수집하는 Agent를 관리합니다.",
  "Search exporters...": "Exporter 검색...", "All status": "전체 상태", "exporters": "개",
  "Edit": "수정", "Delete": "삭제", "Save changes": "변경 사항 저장", "Cancel": "취소",
  "Edit exporter": "Exporter 수정", "Delete exporter?": "Exporter를 삭제할까요?",
  "This also removes its stored metrics and containers.": "저장된 메트릭과 컨테이너 정보도 함께 삭제됩니다.",
  "No exporters match your search.": "검색 결과가 없습니다.", "Search and inspect events collected from your infrastructure.": "인프라에서 수집된 이벤트를 검색하고 확인합니다.",
  "Search messages, projects...": "메시지, 프로젝트 검색...", "All levels": "전체 중요도", "events": "개 이벤트",
  "No logs match your filters.": "필터에 맞는 로그가 없습니다.", "Review and manage": "다음을 확인하고 관리합니다:",
  "Average across monitored hosts": "모니터링 중인 호스트 평균", "CPU utilization": "CPU 사용률", "Memory utilization": "메모리 사용률",
  "Collection settings": "수집 설정", "Configure how often monitoring data is collected and retained.": "모니터링 데이터의 수집 주기와 보관 기간을 설정합니다.",
  "Metrics collection interval": "메트릭 수집 주기", "Metrics retention": "메트릭 보관 기간", "Log retention": "로그 보관 기간",
  "5 seconds": "5초", "15 seconds": "15초", "30 seconds": "30초", "1 minute": "1분", "7 days": "7일", "14 days": "14일", "30 days": "30일", "90 days": "90일",
  "Save settings": "설정 저장", "Saved": "저장됨", "NEW EXPORTER": "새 Exporter", "Connect a host": "호스트 연결",
  "Done": "완료", "Project": "프로젝트", "Status": "상태", "CPU": "CPU", "Memory": "메모리",
  "Online": "온라인", "Warning": "주의", "Offline": "오프라인", "Healthy": "정상", "Critical": "위험", "Running": "실행 중", "Stopped": "중지됨",
  "TIME": "시간", "LEVEL": "중요도", "PROJECT": "프로젝트", "EXPORTER": "EXPORTER", "MESSAGE": "메시지",
  "INFRASTRUCTURE": "인프라", "EVENT EXPLORER": "이벤트 탐색", "OVERVIEW": "개요", "MONITORING": "모니터링",
  "WORKSPACE": "워크스페이스", "Workspace": "워크스페이스", "Free plan": "무료 플랜",
  "All systems operational": "모든 시스템 정상", "Updated just now": "방금 업데이트", "Admin": "관리자",
  "Search anything...": "전체 검색...", "Prototype data · Not connected to live servers": "시안 데이터 · 실제 서버에 연결되지 않음",
  "Search exporters": "Exporter 검색", "Filter exporter status": "Exporter 상태 필터", "Search logs": "로그 검색", "Filter log level": "로그 중요도 필터",
  "Create project": "프로젝트 생성", "No projects yet": "아직 프로젝트가 없습니다", "Create a project to organize monitored hosts.": "모니터링할 서버를 정리할 프로젝트를 만들어 보세요.", "Project name": "프로젝트 이름",
  "Chart time range": "차트 기간", "Metric time range": "메트릭 기간", "Main navigation": "주 메뉴",
  "View": "보기", "Copy": "복사", "Copied": "복사됨", "Acknowledge": "확인 처리",
  "Dashboard": "대시보드", "Exporters": "Exporter", "Metrics": "메트릭", "Infrastructure": "인프라", "Logs": "로그", "Containers": "컨테이너",
  "Alerts": "알림", "Projects": "프로젝트", "Settings": "설정", "LAST SEEN": "마지막 확인",
  "More exporter actions": "Exporter 추가 작업",
  "Search anything": "전체 검색", "Help": "도움말", "Notifications": "알림", "Export": "내보내기",
  "Metric summary": "호스트별 메트릭 추이를 확인합니다.", "Container summary": "수집된 컨테이너 상태와 리소스를 확인합니다.",
  "Alert summary": "현재 발생한 장애 및 알림을 확인합니다.", "Project summary": "프로젝트별 모니터링 현황을 확인합니다.",
  "Alert criteria": "알림 기준", "Detection item": "감지 항목",
  "Warning condition": "경고 조건", "Critical condition": "심각 조건",
  "Service status": "서비스 상태", "P95 response time": "P95 응답 시간",
  "5xx error rate": "5xx 오류율",
  "SSL expiration": "SSL 만료", "Docker": "Docker",
  "1 failure": "1회 실패", "3 consecutive failures": "3회 연속 실패",
  "500 ms or more": "500ms 이상", "2 seconds or more": "2초 이상",
  "1% or more": "1% 이상", "5% or more": "5% 이상",
  "80% or more": "80% 이상", "95% or more": "95% 이상",
  "Within 30 days": "30일 이내", "Within 7 days": "7일 이내",
  "Restart detected": "재시작 발생", "Persistent abnormal termination": "비정상 종료 지속",
  "Monitoring": "모니터링", "Monitoring access": "Monitoring 접속",
  "Enter your password to continue": "계속하려면 비밀번호를 입력하세요",
  "Password": "비밀번호", "Enter password": "비밀번호를 입력하세요", "Continue": "계속",
  "Settings summary": "모니터링 설정을 관리합니다.",
  "Live Tail": "실시간 로그", "Search": "검색", "Regex Search": "정규식 검색",
  "Project Filter": "프로젝트 필터", "Container Filter": "컨테이너 필터", "Time Range": "시간 범위",
  "Auto Scroll": "자동 스크롤", "Pause": "일시정지", "Resume": "재개", "Log Detail": "로그 상세 정보",
  "Log Statistics": "로그 통계", "Error frequency": "오류 발생 빈도", "Total events": "전체 로그",
  "Errors": "오류", "Error rate": "오류 비율", "All projects": "전체 프로젝트", "All containers": "전체 컨테이너",
  "All time": "전체 기간", "Last 15 minutes": "최근 15분", "Download": "다운로드",
  "Invalid regular expression": "정규표현식이 올바르지 않습니다.",
  "DETAIL": "상세", "SOURCE": "출처", "CONTAINER": "컨테이너", "DETAILS": "상세 내용",
  "Close": "닫기", "Following latest logs": "최신 로그를 따라가는 중", "Live tail is paused": "실시간 출력이 일시정지되었습니다.",
  "Export format": "내보내기 형식", "Level Filter": "로그 레벨 필터",
  "HTTP Metrics": "HTTP 메트릭", "Select project": "프로젝트 선택", "HTTP REQUEST": "HTTP 요청",
  "HTTP STATUS CODE": "HTTP 상태 코드", "TOTAL REQUEST": "전체 요청 수", "LATENCY": "지연 시간",
  "Connection": "연결 상태", "Requests per second": "초당 요청 수", "Successful responses": "성공 응답",
  "Error responses": "오류 응답", "Average latency": "평균 지연 시간", "P95 latency": "P95 지연 시간",
  "Request volume": "요청량", "HTTP status code distribution": "HTTP 상태 코드 분포",
  "Top HTTP endpoints": "주요 HTTP 엔드포인트", "All HTTP endpoints": "전체 HTTP 엔드포인트",
  "Endpoint": "엔드포인트", "METHOD": "방식", "endpoints": "개 엔드포인트",
  "REQUESTS": "요청 수", "AVG LATENCY": "평균 지연 시간", "Connected": "연결됨",
  "Degraded": "연결 불안정", "Disconnected": "연결 끊김", "of requests": "요청 중",
  "Graph endpoints": "그래프 엔드포인트", "Top 4 by request volume": "요청량 기준 상위 4개",
  "Choose endpoints to plot": "그래프에 표시할 엔드포인트 선택", "Selected": "선택됨",
  "HTTP status scatter plot": "HTTP 상태 코드 산점도",
  "Latency scatter plot": "지연 시간 산점도",
  "Latency trend": "지연 시간 추이",
  "Server Resources": "서버 리소스", "Disk": "디스크", "Swap": "스왑",
  "Host Information": "호스트 정보", "Hostname": "호스트명", "OS": "운영체제",
  "CPU Name": "CPU 모델명", "CPU Cores": "CPU 코어 수", "GPU Name": "GPU 모델명",
  "GPU Memory": "GPU 메모리", "Total Disk": "전체 디스크", "Total RAM": "전체 RAM",
  "No GPU detected": "GPU 감지되지 않음", "cores": "코어",
  "GPU Memory Usage": "GPU 메모리 사용량", "Used": "사용 중",
  "GPU utilization": "GPU 사용률", "utilization": "사용률",
  "Network RX": "네트워크 수신", "Network TX": "네트워크 송신",
  "Receive": "수신", "Transmit": "송신", "Current utilization": "현재 사용률",
  "Latency distribution": "지연 시간 추이",
  "Latency Distribution": "지연 시간 분포",
  "Latency scatter by endpoint": "엔드포인트별 지연 시간 산점도",
  "Selected project latency metrics": "선택한 프로젝트의 지연 시간 지표",
  "Average": "평균", "Min": "최소", "Max": "최대", "P50": "P50", "P95": "P95", "P99": "P99",
  "Average response time across all requests": "전체 요청의 평균 응답 시간",
  "Fastest response time": "가장 빠른 응답 시간",
  "Slowest response time": "가장 느린 응답 시간",
  "50% of requests responded within this time": "전체 요청의 50%가 이 시간 이내에 응답",
  "95% of requests responded within this time": "전체 요청의 95%가 이 시간 이내에 응답",
  "99% of requests responded within this time": "전체 요청의 99%가 이 시간 이내에 응답",
  "Disk I/O": "디스크 I/O", "Read and write throughput": "읽기 및 쓰기 처리량", "Swap utilization": "스왑 사용률",
  "Input": "입력", "Output": "출력",
  "Container Status": "컨테이너 상태", "Select a container to inspect its resources.": "컨테이너를 선택해 리소스 정보를 확인하세요.",
  "IMAGE": "이미지", "STATUS": "상태",
  "RESTARTS": "재시작", "CONTAINER DETAILS": "컨테이너 상세", "RAM": "RAM",
  "Network I/O": "네트워크 I/O", "Execution Status": "실행 상태", "Restart Count": "재시작 횟수",
  "GPU Usage": "GPU 사용률", "GPU Memory Utilization": "GPU 메모리 사용률",
  "Current GPU compute utilization": "현재 GPU 연산 사용률",
  "GPU memory used / total": "사용 중 / 전체 GPU 메모리",
  "GPU utilization history": "GPU 사용률 추이", "GPU memory trend": "GPU 메모리 사용 추이",
  "Toggle graph": "그래프 전환", "Container RAM usage": "컨테이너 RAM 사용량",
  "Start": "시작", "Stop": "중지", "Restart": "재시작",
  "Always restart": "항상 다시 시작", "Restart policy": "재시작 정책",
  "Could not copy the command.": "명령어를 복사하지 못했습니다.",
  "Workspace menu order": "워크스페이스 메뉴 순서", "Move up": "위로 이동", "Move down": "아래로 이동",
  "Choose the order of items in the workspace menu.": "워크스페이스 메뉴에 표시할 순서를 선택하세요.",
  "Could not save the menu order.": "메뉴 순서를 저장하지 못했습니다.",
  "Account": "계정", "Change password": "비밀번호 변경", "Current password": "현재 비밀번호",
  "New password": "새 비밀번호", "Confirm new password": "새 비밀번호 확인",
  "Save password": "비밀번호 저장", "Password updated": "비밀번호를 변경했습니다.",
  "Passwords do not match.": "새 비밀번호가 일치하지 않습니다.",
  "Current password is incorrect.": "현재 비밀번호가 올바르지 않습니다.",
  "Password must be at least 8 characters.": "비밀번호는 8자 이상이어야 합니다.",
  "Password storage requires a secure browser context.": "보안 브라우저 환경에서만 비밀번호를 저장할 수 있습니다.",
  "Monitoring guide": "모니터링 안내", "This workspace": "이 워크스페이스",
  "Dashboard: service health and key metrics at a glance.": "대시보드: 서비스 상태와 주요 지표를 한눈에 확인합니다.",
  "HTTP Metrics: request volume, status codes, and latency across projects or for an individual project.": "HTTP 메트릭: 전체 프로젝트 또는 개별 프로젝트의 요청량, 상태 코드, 지연 시간을 확인합니다.",
  "Logs: search, filter, and inspect application events.": "로그: 애플리케이션 이벤트를 검색하고 필터링하며 상세 내용을 확인합니다.",
  "Infrastructure: host CPU, memory, GPU, disk, swap, and network metrics.": "인프라: 호스트 CPU, 메모리, GPU, 디스크, 스왑, 네트워크 지표를 확인합니다.",
  "Containers: inspect resource usage, toggle charts, and manage sample container actions.": "컨테이너: 리소스를 확인하고 그래프를 열며 예시 컨테이너 동작을 관리합니다.",
  "Exporter, alerts, projects, and settings provide supporting configuration and monitoring views.": "Exporter, 알림, 프로젝트, 설정에서 관련 모니터링 및 구성을 확인합니다.",
  "Container CPU usage": "컨테이너 CPU 사용량", "Container memory usage": "컨테이너 메모리 사용량",
  "Current container state": "현재 컨테이너 상태", "Total restarts": "누적 재시작 횟수",
  "SERVICE": "서비스", "REQUEST ID": "요청 ID", "Service Filter": "서비스 필터",
  "All services": "전체 서비스", "Stack Trace": "스택 트레이스",
  "Logs older than the selected retention period are excluded from the log view.": "선택한 보관 기간보다 오래된 로그는 로그 화면에서 제외됩니다.",
};

function useT() {
  const language = useContext(LanguageContext);
  return (text: string) => language === "ko" ? translations[text] ?? text : text;
}

function StatusBadge({ status }: { status: string }) {
  const t = useT();
  return <span className={`status-badge ${status.toLowerCase()}`}><i />{t(status)}</span>;
}

function maskSensitive(value: string) {
  return value.replace(/\b(password|passwd|token|secret|api[_-]?key)\s*([=:])\s*([^\s,;]+)/gi, "$1$2[REDACTED]");
}

function readLogRetentionDays() {
  try {
    const value = Number(window.localStorage.getItem("log-retention-days"));
    return [7, 14, 30].includes(value) ? value : 14;
  } catch {
    return 14;
  }
}

function MetricChart({ metric }: { metric: "cpu" | "memory" | "disk" | "swap" | "networkRx" | "networkTx" | "gpu" | "gpuMemory" }) {
  const t = useT();
  const { chartData } = useMonitoringData();
  const chartConfig = {
    cpu: { color: "#6ee7c8", unit: "%", domain: [0, 100] as [number, number] },
    memory: { color: "#8aaeff", unit: "%", domain: [0, 100] as [number, number] },
    disk: { color: "#e5bd66", unit: " MB/s", domain: ["auto", "auto"] as ["auto", "auto"] },
    swap: { color: "#ed8796", unit: "%", domain: [0, 100] as [number, number] },
    networkRx: { color: "#edab72", unit: " MB/s", domain: ["auto", "auto"] as ["auto", "auto"] },
    networkTx: { color: "#d087c9", unit: " KB/s", domain: ["auto", "auto"] as ["auto", "auto"] },
    gpu: { color: "#c49bfa", unit: "%", domain: [0, 100] as [number, number] },
    gpuMemory: { color: "#71cbe0", unit: " GB", domain: ["auto", "auto"] as ["auto", "auto"] },
  }[metric];
  const { color, unit, domain } = chartConfig;
  if (!chartData.length) return <div className="empty-state">{t("No data available yet.")}</div>;
  return (
    <div className="chart-wrap">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 10, right: 4, left: -22, bottom: 0 }}>
          <defs><linearGradient id={`fill-${metric}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.22} />
            <stop offset="95%" stopColor={color} stopOpacity={0} />
          </linearGradient></defs>
          <CartesianGrid stroke="#253141" strokeDasharray="3 5" vertical={false} />
          <XAxis dataKey="time" tick={{ fill: "#75849a", fontSize: 10 }} axisLine={false} tickLine={false} interval={5} />
          <YAxis domain={domain} tick={{ fill: "#75849a", fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(value) => `${value}${unit}`} />
          <Tooltip contentStyle={{ background: "#151e2a", border: "1px solid #2b394b", borderRadius: 8, color: "#e9eff7", fontSize: 12 }} />
          {metric === "disk" ? <>
            <Area type="monotone" dataKey="diskInput" name={t("Input")} stroke="#e5bd66" strokeWidth={2} fill="none" />
            <Area type="monotone" dataKey="diskOutput" name={t("Output")} stroke="#edab72" strokeWidth={2} fill="none" />
          </> : <Area type="monotone" dataKey={metric} stroke={color} strokeWidth={2} fill={`url(#fill-${metric})`} />}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function DashboardResourceChart() {
  const t = useT();
  const { chartData, containers } = useMonitoringData();
  const hasGpu = containers.some((container) => container.gpuUsage !== "—");
  if (!chartData.length) return <div className="empty-state">{t("No data available yet.")}</div>;
  return <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData} margin={{ top: 10, right: 4, left: -22, bottom: 0 }}>
    <CartesianGrid stroke="#253141" strokeDasharray="3 5" vertical={false} />
    <XAxis dataKey="time" tick={{ fill: "#75849a", fontSize: 10 }} axisLine={false} tickLine={false} interval={5} />
    <YAxis domain={[0, 100]} tick={{ fill: "#75849a", fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(value) => `${value}%`} />
    <Tooltip contentStyle={{ background: "#151e2a", border: "1px solid #2b394b", borderRadius: 8, color: "#e9eff7", fontSize: 12 }} formatter={(value, name) => [`${value}%`, name]} />
    <Line type="monotone" dataKey="cpu" name="CPU" stroke="#6ee7c8" strokeWidth={2} dot={false} isAnimationActive={false} />
    <Line type="monotone" dataKey="memory" name="RAM" stroke="#8aaeff" strokeWidth={2} dot={false} isAnimationActive={false} />
    {hasGpu && <><Line type="monotone" dataKey="gpu" name="GPU" stroke="#c49bfa" strokeWidth={2} dot={false} isAnimationActive={false} /><Line type="monotone" dataKey="gpuMemoryPercent" name="GPU Memory" stroke="#71cbe0" strokeWidth={2} dot={false} isAnimationActive={false} /></>}
  </LineChart></ResponsiveContainer></div>;
}

function LogsTable({ entries, onSelect }: { entries: LogRecord[]; onSelect?: (entry: LogRecord) => void }) {
  const t = useT();
  return <div className="table-scroll"><table><thead><tr><th>{t("TIME")}</th><th>{t("LEVEL")}</th><th>{t("SERVICE")}</th><th>{t("REQUEST ID")}</th><th>{t("CONTAINER")}</th><th>{t("MESSAGE")}</th>{onSelect && <th>{t("DETAIL")}</th>}</tr></thead>
    <tbody>{entries.map((log) => <tr key={log.id} className={log.level === "ERROR" || log.level === "CRITICAL" ? "error-log-row" : ""}>
      <td className="muted-cell">{log.time}</td><td><span className={`level-badge ${log.level.toLowerCase()}`}>{log.level}</span></td>
      <td>{log.exporter}</td><td className="request-id-cell">{log.requestId}</td><td className="muted-cell">{log.container}</td><td className="message-cell">{maskSensitive(log.message)}</td>
      {onSelect && <td><button className="text-button detail-button" onClick={() => onSelect(log)}>{t("View")}</button></td>}
    </tr>)}</tbody></table></div>;
}

function Dashboard({ onNavigate }: { onNavigate: (page: PageId) => void }) {
  const t = useT();
  const { summary, logs, exporters, containers } = useMonitoringData();
  const [range, setRange] = useState("Last 1 hour");
  const errorCount = summary?.error_count ?? 0;
  const stat = (value: number | null | undefined, unit: string) => value == null ? "—" : `${value.toFixed(1)}${unit}`;
  return <>
    <div className="welcome-row"><div><p className="eyebrow">{t("OVERVIEW")}</p><h2>{t("System overview")}</h2><p className="subheading">{t("Monitor your infrastructure health in real time.")}</p></div>
      <button className="outline-button" onClick={() => onNavigate("exporters")}><span>＋</span> {t("Add exporter")}</button></div>
    <section className="stat-grid">
      <article className="stat-card"><div className="stat-top"><span>{t("Avg. CPU Usage")}</span><span className="stat-icon violet">⌁</span></div><strong>{stat(summary?.cpu_percent, "%")}</strong><p>{t("Average across monitored hosts")}</p></article>
      <article className="stat-card"><div className="stat-top"><span>{t("Memory Usage")}</span><span className="stat-icon blue">▤</span></div><strong>{stat(summary?.memory_percent, "%")}</strong><p>{t("Average across monitored hosts")}</p></article>
      <article className="stat-card"><div className="stat-top"><span>{t("Network Traffic")}</span><span className="stat-icon mint">⇅</span></div><strong>{summary?.network_rx_bytes_sec == null ? "—" : (summary.network_rx_bytes_sec / 1_000_000).toFixed(2)}<small>{summary?.network_rx_bytes_sec == null ? "" : " MB/s"}</small></strong><p>{t("Network RX")}</p></article>
      <article className="stat-card"><div className="stat-top"><span>{t("Errors (24h)")}</span><span className="stat-icon red">⚠</span></div><strong>{errorCount}<small> {t("events")}</small></strong><p>{t("Latest events from your infrastructure")}</p></article>
    </section>
    <section className="charts-grid">
      <article className="panel chart-panel"><div className="panel-title"><div><h3>{t("Resource utilization")}</h3><p>{t("CPU, RAM, GPU and GPU memory utilization")}</p></div><select aria-label={t("Chart time range")} value={range} onChange={(event) => setRange(event.target.value)}><option value="Last 1 hour">{t("Last 1 hour")}</option><option value="Last 6 hours">{t("Last 6 hours")}</option><option value="Last 24 hours">{t("Last 24 hours")}</option></select></div>
        <div className="chart-legend"><span><i className="legend-cpu" />CPU</span><span><i className="legend-memory" />RAM</span>{containers.some((container) => container.gpuUsage !== "—") && <><span><i className="legend-gpu" />GPU</span><span><i className="legend-gpu-memory" />GPU Memory</span></>}</div><DashboardResourceChart />
      </article>
      <article className="panel health-panel"><div className="panel-title"><div><h3>{t("Exporter health")}</h3><p>{t("Current status by host")}</p></div><button className="icon-button" aria-label={t("More exporter actions")}>···</button></div>
        <div className="health-list">{exporters.slice(0, 4).map((item) => <div className="health-item" key={item.id}><span className={`host-icon ${item.status.toLowerCase()}`}>⌘</span><span className="health-name"><b>{item.name}</b><small>{item.host}</small></span><StatusBadge status={item.status} /></div>)}</div>
        <button className="view-all" onClick={() => onNavigate("exporters")}>{t("View all exporters")} <span>→</span></button>
      </article>
    </section>
     <section className="panel activity-panel"><div className="panel-title"><div><h3>{t("Recent logs")}</h3><p>{t("Latest events from your infrastructure")}</p></div><button className="text-button" onClick={() => onNavigate("logs")}>{t("View all logs")} <span>→</span></button></div>{logs.length ? <LogsTable entries={logs.slice(0, 5)} /> : <div className="empty-state">{t("No data available yet.")}</div>}</section>
  </>;
}

function ExportersPage({ onAdd }: { onAdd: () => void }) {
  const t = useT();
  const { exporters, projects, refresh } = useMonitoringData();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All status");
  const [selected, setSelected] = useState<Exporter | null>(null);
  const [editing, setEditing] = useState<Exporter | null>(null);
  const [editName, setEditName] = useState("");
  const [editHost, setEditHost] = useState("");
  const [editProjectId, setEditProjectId] = useState("");
  const [saving, setSaving] = useState(false);
  const showError = useErrorNotice();
  const openEdit = (item: Exporter) => {
    setSelected(null);
    setEditing(item);
    setEditName(item.name);
    setEditHost(item.host);
    setEditProjectId(String(item.projectId ?? projects.find((project) => project.name === item.project)?.id ?? ""));
  };
  const saveEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await apiRequest(`/exporters/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: editName.trim(), host: editHost.trim(), project_id: Number(editProjectId) }),
      });
      setEditing(null);
      refresh();
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not update exporter.");
    } finally {
      setSaving(false);
    }
  };
  const deleteExporter = async (item: Exporter) => {
    if (!window.confirm(`${t("Delete exporter?")} ${item.name}\n${t("This also removes its stored metrics and containers.")}`)) return;
    try {
      await apiRequest(`/exporters/${item.id}`, { method: "DELETE" });
      setSelected(null);
      refresh();
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not delete exporter.");
    }
  };
  const visible = useMemo(() => exporters.filter((item) =>
    (filter === "All status" || item.status === filter) &&
    `${item.name} ${item.host} ${item.project}`.toLowerCase().includes(query.toLowerCase()),
  ), [filter, query]);
  return <><div className="welcome-row"><div><p className="eyebrow">{t("INFRASTRUCTURE")}</p><h2>Exporters</h2><p className="subheading">{t("Manage the agents collecting data from your hosts.")}</p></div><button className="primary-button" onClick={onAdd}>＋ {t("Add exporter")}</button></div>
    <div className="filter-row"><label className="search-box"><span>⌕</span><input aria-label={t("Search exporters")} placeholder={t("Search exporters...")} value={query} onChange={(event) => setQuery(event.target.value)} /></label><select aria-label={t("Filter exporter status")} value={filter} onChange={(event) => setFilter(event.target.value)}><option value="All status">{t("All status")}</option><option>Online</option><option>Warning</option><option>Offline</option></select><span className="result-count">{visible.length} {t("exporters")}</span></div>
    <section className="panel"><div className="table-scroll"><table><thead><tr><th>{t("EXPORTER")}</th><th>{t("PROJECT")}</th><th>{t("STATUS")}</th><th>{t("CPU")}</th><th>{t("MEMORY")}</th><th>{t("LAST SEEN")}</th><th /></tr></thead><tbody>{visible.map((item) => <tr key={item.id}><td><div className="table-primary">{item.name}<small>{item.host}</small></div></td><td>{item.project}</td><td><StatusBadge status={item.status} /></td><td>{item.cpu}%</td><td>{item.memory}%</td><td className="muted-cell">{item.lastSeen}</td><td><button className="icon-button" aria-label={`${t("View")} ${item.name}`} onClick={() => setSelected(item)}>···</button></td></tr>)}</tbody></table>{visible.length === 0 && <div className="empty-state">{t("No exporters match your search.")}</div>}</div></section>
     {selected && <div className="modal-backdrop" onClick={() => setSelected(null)}><section className="modal-card" role="dialog" aria-modal="true" aria-label={`${selected.name} details`} onClick={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setSelected(null)} aria-label="Close">×</button><p className="eyebrow">EXPORTER DETAILS</p><h3>{selected.name}</h3><p>{selected.host} · {selected.project}</p><div className="detail-grid"><span>Status<strong><StatusBadge status={selected.status} /></strong></span><span>CPU<strong>{selected.cpu}%</strong></span><span>Memory<strong>{selected.memory}%</strong></span></div><div className="modal-actions"><button type="button" className="outline-button" onClick={() => openEdit(selected)}>{t("Edit")}</button><button type="button" className="outline-button danger-button" onClick={() => void deleteExporter(selected)}>{t("Delete")}</button><button type="button" className="primary-button" onClick={() => setSelected(null)}>Done</button></div></section></div>}
     {editing && <div className="modal-backdrop" onClick={() => setEditing(null)}><form className="modal-card exporter-edit-modal" role="dialog" aria-modal="true" aria-label={t("Edit exporter")} onClick={(event) => event.stopPropagation()} onSubmit={(event) => void saveEdit(event)}><button type="button" className="modal-close" onClick={() => setEditing(null)} aria-label="Close">×</button><p className="eyebrow">{t("INFRASTRUCTURE")}</p><h3>{t("Edit exporter")}</h3><label>{t("Project")}<select required value={editProjectId} onChange={(event) => setEditProjectId(event.target.value)}><option value="">{t("Select project")}</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label><label className="input-label">{t("Name")}<input required value={editName} onChange={(event) => setEditName(event.target.value)} /></label><label className="input-label">{t("Hostname")}<input required value={editHost} onChange={(event) => setEditHost(event.target.value)} /></label><div className="modal-actions"><button type="button" className="outline-button" onClick={() => setEditing(null)}>{t("Cancel")}</button><button type="submit" className="primary-button" disabled={saving}>{t(saving ? "Saving..." : "Save changes")}</button></div></form></div>}
  </>;
}

function LogsPage() {
  const t = useT();
  const { logs, projects, exporters, containers, settings } = useMonitoringData();
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("All levels");
  const [project, setProject] = useState("All projects");
  const [container, setContainer] = useState("All containers");
  const [service, setService] = useState("All services");
  const [timeRange, setTimeRange] = useState("All time");
  const [regexSearch, setRegexSearch] = useState(false);
  const [liveTail, setLiveTail] = useState(true);
  const [paused, setPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [selectedLog, setSelectedLog] = useState<LogRecord | null>(null);
  const [exportFormat, setExportFormat] = useState<"TXT" | "CSV" | "JSON">("TXT");
  const [retentionDays] = useState(() => settings?.log_retention_days ?? readLogRetentionDays());
  const tableEndRef = useRef<HTMLDivElement>(null);
  const newestTimestamp = logs.length ? Math.max(...logs.map((log) => new Date(log.timestamp).getTime())) : Date.now();
  const searchMatches = (log: LogRecord) => {
    const text = `${log.message} ${log.project} ${log.exporter} ${log.container} ${log.details} ${log.requestId} ${log.stackTrace ?? ""}`;
    if (!query) return true;
    if (!regexSearch) return text.toLowerCase().includes(query.toLowerCase());
    try { return new RegExp(query, "i").test(text); } catch { return false; }
  };
  const invalidRegex = regexSearch && Boolean(query) && (() => {
    try { new RegExp(query); return false; } catch { return true; }
  })();
  const visible = logs.filter((log) => {
    const age = newestTimestamp - new Date(log.timestamp).getTime();
    const retained = age <= retentionDays * 24 * 60 * 60_000;
    const withinRange = timeRange === "All time" ||
      (timeRange === "Last 15 minutes" && age <= 15 * 60_000) ||
      (timeRange === "Last 1 hour" && age <= 60 * 60_000) ||
      (timeRange === "Last 24 hours" && age <= 24 * 60 * 60_000);
    return (level === "All levels" || log.level === level) &&
      (project === "All projects" || log.project === project) &&
      (service === "All services" || log.exporter === service) &&
      (container === "All containers" || log.container === container) &&
      retained && withinRange && searchMatches(log);
  });
  const errorCount = visible.filter((log) => log.level === "ERROR" || log.level === "CRITICAL").length;
  const frequency = useMemo(() => {
    const buckets = new Map<string, number>();
    visible.filter((log) => log.level === "ERROR" || log.level === "CRITICAL").forEach((log) => {
      const date = new Date(log.timestamp);
      date.setMinutes(Math.floor(date.getMinutes() / 5) * 5, 0, 0);
      const key = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    });
    return [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([time, count]) => ({ time, count }));
  }, [visible]);
  const downloadLogs = () => {
    const safeLogs = visible.map((log) => ({ ...log, message: maskSensitive(log.message), details: maskSensitive(log.details), stackTrace: log.stackTrace ? maskSensitive(log.stackTrace) : undefined }));
    const content = exportFormat === "JSON"
      ? JSON.stringify(safeLogs, null, 2)
      : exportFormat === "CSV"
        ? ["time,level,service,request_id,container,message", ...safeLogs.map((log) =>
          [log.time, log.level, log.exporter, log.requestId, log.container, log.message].map((value) => `"${value.replace(/"/g, '""')}"`).join(","))]
          .join("\n")
        : safeLogs.map((log) => `[${log.time}] ${log.level} ${log.exporter}/${log.container} request_id=${log.requestId} ${log.message}`).join("\n");
    const blob = new Blob([content], { type: exportFormat === "JSON" ? "application/json" : exportFormat === "CSV" ? "text/csv" : "text/plain" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `monitoring-logs.${exportFormat.toLowerCase()}`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  useEffect(() => {
    if (autoScroll && liveTail && !paused) tableEndRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [autoScroll, liveTail, paused, visible.length]);
  return <>
    <div className="welcome-row"><div><p className="eyebrow">{t("EVENT EXPLORER")}</p><h2>Logs</h2><p className="subheading">{t("Search and inspect events collected from your infrastructure.")}</p></div>
      <div className="log-header-actions"><button className={`live-pill ${liveTail ? "active" : ""}`} onClick={() => setLiveTail((value) => !value)}><i />{t("Live Tail")}</button><select aria-label={t("Export format")} value={exportFormat} onChange={(event) => setExportFormat(event.target.value as "TXT" | "CSV" | "JSON")}><option>TXT</option><option>CSV</option><option>JSON</option></select><button className="outline-button" onClick={downloadLogs}>↓ {t("Export")}</button></div>
    </div>
    <section className="log-stat-grid">
      <article className="log-stat-card"><span>{t("Total events")}</span><strong>{visible.length}</strong></article>
      <article className="log-stat-card"><span>{t("Errors")}</span><strong className="log-error-number">{errorCount}</strong></article>
      <article className="log-stat-card"><span>{t("Error rate")}</span><strong>{visible.length ? Math.round(errorCount / visible.length * 100) : 0}%</strong></article>
      <article className="log-stat-card"><span>{t("Log Statistics")}</span><strong>{logs.length}</strong><small>{t("Logs")}</small></article>
    </section>
    <section className="panel log-frequency-panel"><div className="panel-title"><div><h3>{t("Log Statistics")}</h3><p>{t("Error frequency")}</p></div><span className="frequency-total">{errorCount} {t("Errors")}</span></div>
      <div className="frequency-chart" aria-label={t("Error frequency")}>{frequency.length ? frequency.map((bucket) => <div className="frequency-column" key={bucket.time}><span>{bucket.count}</span><i style={{ height: `${Math.max(10, bucket.count * 13)}px` }} /><small>{bucket.time}</small></div>) : <div className="empty-state">{t("No data available yet.")}</div>}</div>
    </section>
    <section className="panel log-explorer">
      <div className="log-toolbar"><label className="search-box"><span>⌕</span><input aria-label={t("Search")} placeholder={t("Search messages, projects...")} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <label className="toggle-control"><input type="checkbox" checked={regexSearch} onChange={(event) => setRegexSearch(event.target.checked)} />{t("Regex Search")}</label>
        <select aria-label={t("Level Filter")} value={level} onChange={(event) => setLevel(event.target.value)}><option value="All levels">{t("All levels")}</option>{["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"].map((item) => <option key={item}>{item}</option>)}</select>
        <select aria-label={t("Project Filter")} value={project} onChange={(event) => setProject(event.target.value)}><option value="All projects">{t("All projects")}</option>{projects.map((item) => <option key={item.id}>{item.name}</option>)}</select>
        <select aria-label={t("Service Filter")} value={service} onChange={(event) => setService(event.target.value)}><option value="All services">{t("All services")}</option>{exporters.map((item) => <option key={item.id}>{item.name}</option>)}</select>
        <select aria-label={t("Container Filter")} value={container} onChange={(event) => setContainer(event.target.value)}><option value="All containers">{t("All containers")}</option>{containers.map((item) => <option key={item.name}>{item.name}</option>)}</select>
        <select aria-label={t("Time Range")} value={timeRange} onChange={(event) => setTimeRange(event.target.value)}><option value="All time">{t("All time")}</option><option value="Last 15 minutes">{t("Last 15 minutes")}</option><option value="Last 1 hour">{t("Last 1 hour")}</option><option value="Last 24 hours">{t("Last 24 hours")}</option></select>
      </div>
      {invalidRegex && <p className="regex-error" role="alert">{t("Invalid regular expression")}</p>}
      <div className="log-controls"><span className="log-result-count">{visible.length} {t("events")}</span><label className="toggle-control"><input type="checkbox" checked={autoScroll} onChange={(event) => setAutoScroll(event.target.checked)} />{t("Auto Scroll")}</label>
        {liveTail && <><span className="tail-status"><i />{paused ? t("Live tail is paused") : t("Following latest logs")}</span><button className="text-button" onClick={() => setPaused((value) => !value)}>{paused ? t("Resume") : t("Pause")}</button></>}
      </div>
      <LogsTable entries={visible} onSelect={setSelectedLog} />
      {visible.length === 0 && !invalidRegex && <div className="empty-state">{t("No logs match your filters.")}</div>}
      <div ref={tableEndRef} />
    </section>
    {selectedLog && <div className="modal-backdrop" onClick={() => setSelectedLog(null)}><section className="modal-card log-detail-modal" role="dialog" aria-modal="true" aria-label={t("Log Detail")} onClick={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setSelectedLog(null)} aria-label={t("Close")}>×</button><p className="eyebrow">{t("Log Detail")}</p><h3>{maskSensitive(selectedLog.message)}</h3><div className="detail-grid"><span>{t("TIME")}<strong>{selectedLog.timestamp}</strong></span><span>{t("LEVEL")}<strong><span className={`level-badge ${selectedLog.level.toLowerCase()}`}>{selectedLog.level}</span></strong></span><span>{t("PROJECT")}<strong>{selectedLog.project}</strong></span><span>{t("CONTAINER")}<strong>{selectedLog.container}</strong></span><span>{t("SOURCE")}<strong>{selectedLog.exporter}</strong></span><span>{t("REQUEST ID")}<strong>{selectedLog.requestId}</strong></span></div><h4>{t("DETAILS")}</h4><pre>{maskSensitive(selectedLog.details)}</pre>{selectedLog.stackTrace && <><h4>{t("Stack Trace")}</h4><pre>{maskSensitive(selectedLog.stackTrace)}</pre></>}<button className="primary-button" onClick={() => setSelectedLog(null)}>{t("Close")}</button></section></div>}
  </>;
}

function HttpMetricsPage() {
  const t = useT();
  const { httpProjectMetrics } = useMonitoringData();
  const [selectedProject, setSelectedProject] = useState("");
  useEffect(() => {
    if (!httpProjectMetrics.some((item) => item.project === selectedProject)) {
      setSelectedProject(httpProjectMetrics[0]?.project ?? "");
    }
  }, [httpProjectMetrics, selectedProject]);
  const metrics = httpProjectMetrics.find((item) => item.project === selectedProject) ?? {
    id: 0, project: "", totalRequests: 0, requestsPerSecond: 0, latencyMs: 0, p95LatencyMs: 0,
    connection: "Disconnected", statusCodes: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0 },
    endpoints: [], requestSeries: [], latencySeries: [],
  };
  const endpointKey = (endpoint: { method: string; path: string }) => `${endpoint.method}:${endpoint.path}`;
  const [selectedEndpointPaths, setSelectedEndpointPaths] = useState<string[]>([]);
  useEffect(() => {
    setSelectedEndpointPaths(metrics.endpoints.slice(0, 4).map(endpointKey));
  }, [selectedProject]);
  const selectedEndpoints = metrics.endpoints.filter((item) => selectedEndpointPaths.includes(endpointKey(item)));
  const chart = metrics.requestSeries.map((requests, index) => ({
    time: `${String(index).padStart(2, "0")}:00`,
    requests,
    latency: metrics.latencySeries[index],
  }));
  const endpointScatterSeries = selectedEndpoints.map((endpoint, index) => ({
    name: `${endpoint.method} ${endpoint.path}`,
    color: ["#91aaff", "#68dfbe", "#e5bd66", "#ed8796", "#c49bfa", "#71cbe0", "#edab72", "#9fd082"][index % 8],
    points: [] as { time: string; latency: number }[],
  }));
  const latencyDistributionSeries = [
    { key: "p95", label: "P95", description: "95% of requests responded within this time", color: "#c49bfa", factor: 1 },
  ];
  const latencyDistributionData = chart.filter((point) => point.latency > 0).map((point) => ({ time: point.time, p95: point.latency }));
  const statusTotal = Object.values(metrics.statusCodes).reduce((sum, value) => sum + value, 0);
  const statusGroups = [
    { label: "2xx", count: metrics.statusCodes["2xx"], color: "status-2xx", stroke: "#6bd9b7" },
    { label: "3xx", count: metrics.statusCodes["3xx"], color: "status-3xx", stroke: "#8aaeff" },
    { label: "4xx", count: metrics.statusCodes["4xx"], color: "status-4xx", stroke: "#e8c567" },
    { label: "5xx", count: metrics.statusCodes["5xx"], color: "status-5xx", stroke: "#f27e8e" },
  ];
  const statusScatterSeries = statusGroups.map((group) => ({
    ...group,
    points: [] as { time: string; requests: number }[],
  }));
  return <>
    <div className="welcome-row http-page-heading">
      <div><p className="eyebrow">{t("MONITORING")}</p><h2>{t("HTTP Metrics")}</h2><p className="subheading">{t("HTTP Metrics")}</p></div>
      <label className="project-picker"><span>{t("Select project")}</span><select aria-label={t("Select project")} value={selectedProject} onChange={(event) => { setSelectedProject(event.target.value); }}>{httpProjectMetrics.map((item) => <option key={item.id} value={item.project}>{item.project === "All projects" ? t(item.project) : item.project}</option>)}</select></label>
    </div>
    <section className="http-kpi-grid">
      <article className="http-kpi-card"><div>{t("HTTP REQUEST")}<span className="stat-icon mint">⇄</span></div><strong>{metrics.requestsPerSecond}<small> req/s</small></strong><p>{t("Requests per second")}</p></article>
      <article className="http-kpi-card status-kpi-card"><div>{t("HTTP STATUS CODE")}<span className="stat-icon blue">#</span></div>
        <div className="http-status-mini-chart" role="img" aria-label={`${t("HTTP STATUS CODE")}: ${statusGroups.map((group) => `${group.label} ${(statusTotal ? Math.round(group.count / statusTotal * 100) : 0)}%`).join(", ")}`}>
          {statusGroups.map((group) => {
            const percentage = statusTotal ? group.count / statusTotal * 100 : 0;
            return <div className="mini-status-bar" key={group.label} title={`${group.label}: ${group.count.toLocaleString()} (${percentage.toFixed(1)}%)`}><span>{percentage.toFixed(percentage < 1 ? 1 : 0)}%</span><i className={group.color} style={{ height: `${Math.max(4, percentage * 0.34)}px` }} /><small>{group.label}</small></div>;
          })}
        </div>
        <p>{t("HTTP status code distribution")}</p>
      </article>
      <article className="http-kpi-card"><div>{t("TOTAL REQUEST")}<span className="stat-icon violet">↗</span></div><strong>{metrics.totalRequests.toLocaleString()}</strong><p>{t("of requests")} · 24h</p></article>
      <article className="http-kpi-card"><div>{t("LATENCY")}<span className="stat-icon amber">◷</span></div><strong>{metrics.latencyMs}<small> ms</small></strong><p>{t("P95 latency")} · {metrics.p95LatencyMs} ms</p></article>
      <article className={`http-kpi-card connection-card ${metrics.connection.toLowerCase()}`}><div>{t("Connection")}<span className="stat-icon mint">⌁</span></div><strong><i />{t(metrics.connection)}</strong><p>{metrics.project}</p></article>
    </section>
    <section className="panel status-code-panel status-code-overview"><div className="panel-title"><div><h3>{t("HTTP status code distribution")}</h3><p>{statusTotal.toLocaleString()} {t("TOTAL REQUEST").toLowerCase()}</p></div></div>
      <div className="status-scatter-legend">{statusGroups.map((group) => <span key={group.label}><i style={{ background: group.stroke }} />{group.label} · {group.count.toLocaleString()} ({(statusTotal ? Math.round(group.count / statusTotal * 100) : 0)}%)</span>)}</div>
      <div className="status-scatter-chart" role="img" aria-label={t("HTTP status scatter plot")}><ResponsiveContainer width="100%" height="100%"><ScatterChart margin={{ top: 10, right: 10, left: -18, bottom: 0 }}><CartesianGrid stroke="#253141" strokeDasharray="3 5" vertical={false} /><XAxis dataKey="time" type="category" name="Time" ticks={chart.map((point) => point.time)} tick={{ fill: "#75849a", fontSize: 9 }} axisLine={false} tickLine={false} interval={2} allowDuplicatedCategory={false} /><YAxis dataKey="requests" type="number" name={t("Requests per second")} tick={{ fill: "#75849a", fontSize: 9 }} axisLine={false} tickLine={false} /><Tooltip cursor={{ strokeDasharray: "3 3" }} formatter={(value, name) => [`${value} req/s`, name]} contentStyle={{ background: "#151e2a", border: "1px solid #2b394b", borderRadius: 8, color: "#e9eff7", fontSize: 11 }} />{statusScatterSeries.map((series) => <Scatter key={series.label} name={series.label} data={series.points} dataKey="requests" fill={series.stroke} shape="circle" />)}</ScatterChart></ResponsiveContainer></div>
    </section>
    <section className="panel http-chart-panel request-volume-panel"><div className="panel-title"><div><h3>{t("Request volume")}</h3><p>{metrics.project} · {t("Requests per second")}</p></div><span className="chart-current">{metrics.requestsPerSecond} req/s</span></div>
        <div className="http-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={chart} margin={{ top: 12, right: 8, left: -20, bottom: 0 }}><defs><linearGradient id="http-request-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#68dfbe" stopOpacity={0.24} /><stop offset="95%" stopColor="#68dfbe" stopOpacity={0} /></linearGradient></defs><CartesianGrid stroke="#253141" strokeDasharray="3 5" vertical={false} /><XAxis dataKey="time" tick={{ fill: "#75849a", fontSize: 9 }} axisLine={false} tickLine={false} interval={2} /><YAxis tick={{ fill: "#75849a", fontSize: 9 }} axisLine={false} tickLine={false} /><Tooltip contentStyle={{ background: "#151e2a", border: "1px solid #2b394b", borderRadius: 8, color: "#e9eff7", fontSize: 11 }} /><Area type="monotone" dataKey="requests" name="HTTP requests" stroke="#68dfbe" strokeWidth={2} fill="url(#http-request-fill)" /></AreaChart></ResponsiveContainer></div>
    </section>
    <section className="panel latency-trend-panel combined-latency-panel"><div className="panel-title"><div><h3>{t("Latency Distribution")}</h3><p>{metrics.project} · {t("Selected project latency metrics")}</p></div><div className="latency-summary"><span>{t("Average latency")} <b>{metrics.latencyMs} ms</b></span><span>{t("P95 latency")} <b>{metrics.p95LatencyMs} ms</b></span></div></div>
      <div className="latency-percentile-legend">{latencyDistributionSeries.map((series) => <span key={series.key} title={t(series.description)}><i style={{ background: series.color }} /> <b>{t(series.label)}</b><small>{t(series.description)}</small></span>)}</div>
      <div className="latency-distribution-chart" role="img" aria-label={t("Latency distribution")}><ResponsiveContainer width="100%" height="100%"><ScatterChart margin={{ top: 12, right: 12, left: -18, bottom: 0 }}><CartesianGrid stroke="#253141" strokeDasharray="3 5" vertical={false} /><XAxis dataKey="time" type="category" name="Time" ticks={chart.map((point) => point.time)} tick={{ fill: "#75849a", fontSize: 9 }} axisLine={false} tickLine={false} interval={2} allowDuplicatedCategory={false} /><YAxis dataKey="latency" type="number" name={t("LATENCY")} tick={{ fill: "#75849a", fontSize: 9 }} axisLine={false} tickLine={false} tickFormatter={(value) => `${value} ms`} /><Tooltip cursor={{ strokeDasharray: "3 3" }} formatter={(value, name) => [`${value} ms`, t(String(name))]} contentStyle={{ background: "#151e2a", border: "1px solid #2b394b", borderRadius: 8, color: "#e9eff7", fontSize: 11 }} />{latencyDistributionSeries.map((series) => <Scatter key={series.key} name={series.label} data={latencyDistributionData.map((point) => ({ time: point.time, latency: point.p95 }))} dataKey="latency" fill={series.color} line={{ stroke: series.color, strokeWidth: 1.5 }} shape="circle" />)}</ScatterChart></ResponsiveContainer></div>
      <details className="endpoint-picker"><summary>{t("Graph endpoints")} · {selectedEndpoints.length} {t("Selected")} <small>{t("Top 4 by request volume")}</small></summary><div className="endpoint-picker-options"><strong>{t("Choose endpoints to plot")}</strong>{metrics.endpoints.map((endpoint) => <label key={endpointKey(endpoint)}><input type="checkbox" checked={selectedEndpointPaths.includes(endpointKey(endpoint))} onChange={(event) => setSelectedEndpointPaths((current) => event.target.checked ? [...current, endpointKey(endpoint)] : current.filter((key) => key !== endpointKey(endpoint)))} /><span className={`method-badge ${endpoint.method.toLowerCase()}`}>{endpoint.method}</span><code>{endpoint.path}</code><small>{endpoint.requests.toLocaleString()} req</small></label>)}</div></details>
      <div className="endpoint-legend">{selectedEndpoints.map((endpoint, index) => <span key={`${endpoint.method}-${endpoint.path}`}><i style={{ background: ["#91aaff", "#68dfbe", "#e5bd66", "#ed8796", "#c49bfa", "#71cbe0", "#edab72", "#9fd082"][index % 8] }} />{endpoint.method} {endpoint.path}</span>)}</div>
      <div className="latency-chart" role="img" aria-label={t("Latency scatter plot")}><ResponsiveContainer width="100%" height="100%"><ScatterChart margin={{ top: 12, right: 8, left: -18, bottom: 0 }}><CartesianGrid stroke="#253141" strokeDasharray="3 5" vertical={false} /><XAxis dataKey="time" type="category" name="Time" tick={{ fill: "#75849a", fontSize: 9 }} axisLine={false} tickLine={false} interval={2} allowDuplicatedCategory={false} /><YAxis dataKey="latency" type="number" name={t("LATENCY")} tick={{ fill: "#75849a", fontSize: 9 }} axisLine={false} tickLine={false} tickFormatter={(value) => `${value} ms`} /><Tooltip cursor={{ strokeDasharray: "3 3" }} formatter={(value) => [`${value} ms`, t("LATENCY")]} contentStyle={{ background: "#151e2a", border: "1px solid #2b394b", borderRadius: 8, color: "#e9eff7", fontSize: 11 }} />{endpointScatterSeries.map((series) => <Scatter key={series.name} name={series.name} data={series.points} dataKey="latency" fill={series.color} line={{ stroke: series.color, strokeWidth: 1.5 }} shape="circle" />)}</ScatterChart></ResponsiveContainer></div>
    </section>
    <section className="panel endpoint-panel"><div className="panel-title"><div><h3>{t("All HTTP endpoints")}</h3><p>{metrics.project} · {metrics.endpoints.length} {t("endpoints")}</p></div><span className={`connection-badge ${metrics.connection.toLowerCase()}`}><i />{t(metrics.connection)}</span></div>
      <div className="table-scroll"><table><thead><tr><th>{t("METHOD")}</th><th>{t("Endpoint")}</th><th>{t("REQUESTS")}</th><th>{t("HTTP STATUS CODE")}</th><th>{t("AVG LATENCY")}</th></tr></thead><tbody>{metrics.endpoints.map((endpoint) => <tr key={`${endpoint.method}-${endpoint.path}`}><td><span className={`method-badge ${endpoint.method.toLowerCase()}`}>{endpoint.method}</span></td><td className="endpoint-path">{endpoint.path}</td><td>{endpoint.requests.toLocaleString()}</td><td><span className={`http-code ${endpoint.status >= 500 ? "failure" : endpoint.status >= 400 ? "warning" : "success"}`}>{endpoint.status}</span></td><td>{endpoint.latency} ms</td></tr>)}</tbody></table></div>
    </section>
  </>;
}

function ContainersPage() {
  const t = useT();
  const showError = useErrorNotice();
  const { containers: containerRecords, refresh } = useMonitoringData();
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [expandedMetrics, setExpandedMetrics] = useState<string[]>([]);
  const [restartPolicies, setRestartPolicies] = useState<Record<string, boolean>>({});
  const selected = containerRecords.find((container) => container.name === selectedName);
  const runningCount = containerRecords.filter((container) => container.status === "Running").length;
  const [containerHistory, setContainerHistory] = useState<ChartPoint[]>([]);
  useEffect(() => {
    if (!selected) return;
    apiRequest<{ series: Record<string, { timestamp: string; value: number }[]> }>(`/containers/${selected.id}/metrics`)
      .then((result) => {
        const byTime = new Map<string, ChartPoint>();
        const keyMap: Record<string, string> = {
          "container.cpu": "cpu", "container.memory": "ram", "container.gpu": "gpu",
          "container.gpu_memory": "gpuMemory", "container.network_rx": "networkRx",
          "container.network_tx": "networkTx",
        };
        Object.entries(result.series).forEach(([metric, points]) => points.forEach((point) => {
          const time = new Date(point.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          byTime.set(time, { ...(byTime.get(time) ?? { time }), [keyMap[`container.${metric}`] ?? keyMap[`container.${metric}`] ?? metric]: point.value });
        }));
        setContainerHistory([...byTime.values()]);
      })
      .catch(() => setContainerHistory([]));
  }, [selected?.id]);
  const toggleMetric = (metric: string) => setExpandedMetrics((current) =>
    current.includes(metric) ? current.filter((item) => item !== metric) : [...current, metric],
  );
  const updateSelectedContainer = async (action: "start" | "stop" | "restart") => {
    if (!selected) return;
    try {
      await apiRequest(`/containers/${selected.id}/actions`, { method: "POST", body: JSON.stringify({ action }) });
      refresh();
    } catch (error) {
      showError(error instanceof Error ? error.message : "Container action failed");
    }
  };
  const updateRestartPolicy = async (enabled: boolean) => {
    if (!selected) return;
    try {
      await apiRequest(`/containers/${selected.id}/restart-policy`, {
        method: "PATCH", body: JSON.stringify({ restart_policy: enabled ? "always" : "no" }),
      });
      refresh();
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not update restart policy");
    }
  };
  return <>
    <div className="welcome-row"><div><p className="eyebrow">{t("MONITORING")}</p><h2>{t("Containers")}</h2><p className="subheading">{t("Container summary")}</p></div><span className="container-running-summary"><i />{runningCount} / {containerRecords.length} {t("Running")}</span></div>
     <section className="panel container-list-panel"><div className="panel-title"><div><h3>{t("Container Status")}</h3><p>{t("Select a container to inspect its resources.")}</p></div></div>
        {containerRecords.length ? <div className="table-scroll"><table><thead><tr><th>{t("CONTAINER")}</th><th>{t("IMAGE")}</th><th>{t("EXPORTER")}</th><th>{t("STATUS")}</th><th>{t("CPU")}</th><th>{t("Memory")}</th><th>{t("GPU Usage")}</th><th>{t("GPU Memory Utilization")}</th><th>{t("RESTARTS")}</th></tr></thead><tbody>{containerRecords.map((item) => <tr key={item.id} className={selectedName === item.name ? "selected-container-row" : ""}><td><button className="container-select-button" onClick={() => { setSelectedName(item.name); setExpandedMetrics([]); }}>{item.name}</button></td><td className="muted-cell">{item.image}</td><td>{item.exporter}</td><td><StatusBadge status={item.status} /></td><td>{item.cpu}</td><td>{item.memory}</td><td className={item.gpuUsage === "—" ? "muted-cell" : "gpu-metric-cell"}>{item.gpuUsage}</td><td className={item.gpuMemoryUsage === "—" ? "muted-cell" : "gpu-metric-cell"}>{item.gpuMemoryUsage}</td><td>{item.restarts}</td></tr>)}</tbody></table></div> : <div className="empty-state">{t("No data available yet.")}</div>}
    </section>
      {selected && <section className="panel selected-container-panel"><div className="panel-title"><div><p className="eyebrow">{t("CONTAINER DETAILS")}</p><h3>{selected.name}</h3><p>{selected.image} · {selected.exporter}</p></div><StatusBadge status={selected.status} /></div>
        <div className="container-control-row"><div className="container-action-buttons"><button type="button" className="container-action start" disabled={selected.status === "Running"} onClick={() => void updateSelectedContainer("start")}>{t("Start")}</button><button type="button" className="container-action stop" disabled={selected.status !== "Running"} onClick={() => void updateSelectedContainer("stop")}>{t("Stop")}</button><button type="button" className="container-action restart" onClick={() => void updateSelectedContainer("restart")}>{t("Restart")}</button></div><label className="restart-policy-toggle"><input type="checkbox" checked={selected.restartPolicy === "always"} onChange={(event) => void updateRestartPolicy(event.target.checked)} /><span><b>{t("Always restart")}</b><small>{t("Restart policy")}</small></span></label></div>
       <div className="container-resource-grid">
         {[
           { key: "cpu", label: "CPU", value: selected.cpu, note: "Container CPU usage", color: "#6ee7c8" },
           { key: "ram", label: "RAM", value: selected.memory, note: "Container RAM usage", color: "#8aaeff" },
           ...(selected.gpuUsage !== "—" ? [
             { key: "gpu", label: "GPU Usage", value: selected.gpuUsage, note: "Current GPU compute utilization", color: "#c49bfa" },
             { key: "gpuMemory", label: "GPU Memory Utilization", value: selected.gpuMemoryUsage, note: "GPU memory used / total", color: "#71cbe0" },
           ] : []),
           { key: "network", label: "Network I/O", value: `${selected.networkRx} / ${selected.networkTx}`, note: "Receive / Transmit", color: "#edab72" },
         ].map((metric) => <button type="button" key={metric.key} className={`container-resource-card metric-toggle-card ${expandedMetrics.includes(metric.key) ? "expanded" : ""}`} aria-label={`${t(metric.label)} ${t("Toggle graph")}`} aria-expanded={expandedMetrics.includes(metric.key)} onClick={() => toggleMetric(metric.key)}>
           <span>{t(metric.label)}</span><strong style={{ color: expandedMetrics.includes(metric.key) ? metric.color : undefined }}>{metric.value}</strong><small>{t(metric.note)}</small>
         </button>)}
         <article className="container-resource-card"><span>{t("Execution Status")}</span><strong className={`container-state-text ${selected.status.toLowerCase()}`}>{t(selected.status)}</strong><small>{t("Current container state")}</small></article>
         <article className="container-resource-card"><span>{t("Restart Count")}</span><strong>{selected.restarts}</strong><small>{t("Total restarts")}</small></article>
       </div>
       {expandedMetrics.length > 0 && <div className="container-metric-charts">{expandedMetrics.map((key) => {
         const metric = key === "cpu" ? { title: "CPU", series: [{ dataKey: "cpu", name: "CPU", color: "#6ee7c8" }], unit: "%" }
           : key === "ram" ? { title: "RAM", series: [{ dataKey: "ram", name: "RAM", color: "#8aaeff" }], unit: "%" }
             : key === "gpu" ? { title: "GPU Usage", series: [{ dataKey: "gpu", name: "GPU Usage", color: "#c49bfa" }], unit: "%" }
               : key === "gpuMemory" ? { title: "GPU Memory Utilization", series: [{ dataKey: "gpuMemory", name: "GPU Memory Utilization", color: "#71cbe0" }], unit: " GB" }
                 : { title: "Network I/O", series: [{ dataKey: "networkRx", name: "RX", color: "#edab72" }, { dataKey: "networkTx", name: "TX", color: "#e88bc2" }], unit: " MB/s" };
         return <article className="container-metric-chart" key={key}><h4>{t(metric.title)}</h4><div role="img" aria-label={`${selected.name} ${t(metric.title)} graph`}><ResponsiveContainer width="100%" height="100%"><LineChart data={containerHistory} margin={{ top: 7, right: 8, bottom: 0, left: 0 }}><CartesianGrid stroke="#253141" strokeDasharray="3 5" vertical={false} /><XAxis dataKey="time" hide /><YAxis hide domain={metric.unit === "%" ? [0, 100] : ["auto", "auto"]} /><Tooltip formatter={(value) => [`${value}${metric.unit}`, ""]} contentStyle={{ background: "#151e2a", border: "1px solid #2b394b", borderRadius: 6, color: "#e9eff7", fontSize: 9 }} />{metric.series.map((series) => <Line key={series.dataKey} type="monotone" dataKey={series.dataKey} name={series.name} stroke={series.color} strokeWidth={2} dot={false} isAnimationActive={false} />)}</LineChart></ResponsiveContainer></div></article>;
       })}</div>}
     </section>}
  </>;
}

const defaultNavigationOrder: PageId[] = ["dashboard", "http", "logs", "metrics", "containers", "exporters", "alerts", "projects", "settings"];
function normalizeNavigationOrder(stored: unknown): PageId[] {
  if (!Array.isArray(stored)) return defaultNavigationOrder;
  const valid = stored.filter((id): id is PageId => navigation.some((item) => item.id === id));
  return [...new Set(valid), ...defaultNavigationOrder.filter((id) => !valid.includes(id))];
}
function readNavigationOrder(): PageId[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem("workspace-menu-order") ?? "null");
    return normalizeNavigationOrder(stored);
  } catch {
    return defaultNavigationOrder;
  }
}

function GenericPage({ page, navOrder, onMoveNavItem }: {
  page: Exclude<PageId, "dashboard" | "exporters" | "logs" | "http" | "containers">;
  navOrder: PageId[];
  onMoveNavItem: (id: PageId, offset: number) => void;
}) {
  const t = useT();
  const data = useMonitoringData();
  const [range, setRange] = useState("Last 1 hour");
  const [logRetention, setLogRetention] = useState(() => String(data.settings?.log_retention_days ?? readLogRetentionDays()));
  const [interval, setInterval] = useState(data.settings?.collection_interval_seconds ?? 15);
  const [metricRetention, setMetricRetention] = useState(data.settings?.metric_retention_days ?? 30);
  const [newProjectName, setNewProjectName] = useState("");
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const showError = useErrorNotice();
  useEffect(() => {
    if (!data.settings) return;
    setInterval(data.settings.collection_interval_seconds);
    setMetricRetention(data.settings.metric_retention_days);
    setLogRetention(String(data.settings.log_retention_days));
  }, [data.settings]);
  const selectedExporter = data.exporters[0];
  const current = data.chartData[data.chartData.length - 1];
  const gpu = typeof current?.gpu === "number" ? current.gpu : null;
  const gpuMemoryPercent = typeof current?.gpuMemoryPercent === "number" ? current.gpuMemoryPercent : null;
  const metadata = selectedExporter?.metadata ?? {};
  const gpuMetrics = gpu === null ? null : { utilization: gpu, memoryUsedGb: Number(current?.gpuMemory ?? 0), memoryTotalGb: Number(metadata.gpu_memory_total_bytes ?? 0) / 1024 ** 3 };
  const titles: Record<typeof page, string> = { metrics: "Infrastructure", alerts: "Alerts", projects: "Projects", settings: "Settings" };
  return <><div className="welcome-row"><div><p className="eyebrow">{t("MONITORING")}</p><h2>{t(titles[page])}</h2><p className="subheading">{t(page === "metrics" ? "Host metrics reported by connected exporters." : page === "alerts" ? "Alert summary" : page === "projects" ? "Project summary" : "Settings summary")}</p></div>{page === "metrics" && <select aria-label={t("Metric time range")} value={range} onChange={(event) => setRange(event.target.value)}><option value="Last 1 hour">{t("Last 1 hour")}</option><option value="Last 6 hours">{t("Last 6 hours")}</option><option value="Last 24 hours">{t("Last 24 hours")}</option></select>}{page === "projects" && <button className="primary-button" onClick={() => setProjectModalOpen(true)}>＋ {t("Create project")}</button>}</div>
    {page === "metrics" && <>
       <section className="panel host-information-panel"><div className="panel-title"><div><h3>{t("Host Information")}</h3><p>{selectedExporter?.name ?? t("No data available yet.")}</p></div></div>
        <div className="host-information-grid">{[
          { label: "Hostname", value: String(metadata.hostname ?? selectedExporter?.host ?? "—") },
          { label: "OS", value: String(metadata.os ?? "—") },
          { label: "CPU Name", value: String(metadata.cpu_name ?? "—") },
          { label: "CPU Cores", value: metadata.cpu_cores == null ? "—" : `${metadata.cpu_cores} ${t("cores")}` },
          ...(gpuMetrics ? [{ label: "GPU Name", value: String(metadata.gpu_name ?? "GPU") }, { label: "GPU Memory", value: `${gpuMetrics.memoryTotalGb.toFixed(1)} GB` }] : []),
          { label: "Total Disk", value: metadata.disk_total_bytes == null ? "—" : formatBytes(Number(metadata.disk_total_bytes)) },
          { label: "Total RAM", value: metadata.memory_total_bytes == null ? "—" : formatBytes(Number(metadata.memory_total_bytes)) },
        ].map((item) => <article className="host-information-item" key={item.label}><span>{t(item.label)}</span><strong>{item.value}</strong></article>)}</div>
      </section>
      <section className="panel server-resources-panel"><div className="panel-title"><div><h3>{t("Server Resources")}</h3><p>{t("Current utilization")}</p></div></div><div className="resource-card-grid">{[
        { label: "CPU", value: Number(current?.cpu ?? 0), display: typeof current?.cpu === "number" ? `${Number(current.cpu).toFixed(1)}%` : "—", color: "cpu-resource", bar: Number(current?.cpu ?? 0) },
        ...(gpuMetrics ? [
          { label: "GPU", value: gpuMetrics.utilization, display: `${gpuMetrics.utilization}%`, color: "gpu-resource", bar: gpuMetrics.utilization },
          { label: "GPU Memory Usage", value: gpuMemoryPercent ?? 0, display: gpuMemoryPercent === null ? "—" : `${gpuMemoryPercent.toFixed(1)}%`, color: "gpu-memory-resource", bar: gpuMemoryPercent ?? 0 },
        ] : []),
        { label: "Memory", value: Number(current?.memory ?? 0), display: typeof current?.memory === "number" ? `${Number(current.memory).toFixed(1)}%` : "—", color: "memory-resource", bar: Number(current?.memory ?? 0) },
        { label: "Disk", value: Number(current?.diskInput ?? 0), display: typeof current?.diskInput === "number" ? formatRate(Number(current.diskInput)) : "—", color: "disk-resource", bar: 0 },
        { label: "Swap", value: Number(current?.swap ?? 0), display: typeof current?.swap === "number" ? `${Number(current.swap).toFixed(1)}%` : "—", color: "swap-resource", bar: Number(current?.swap ?? 0) },
        { label: "Network RX", value: Number(current?.networkRx ?? 0), display: typeof current?.networkRx === "number" ? `↓ ${formatRate(Number(current.networkRx))}` : "—", color: "network-rx-resource", bar: 0 },
        { label: "Network TX", value: Number(current?.networkTx ?? 0), display: typeof current?.networkTx === "number" ? `↑ ${formatRate(Number(current.networkTx))}` : "—", color: "network-tx-resource", bar: 0 },
      ].map((resource) => <article className="resource-card" key={resource.label}><div><span>{t(resource.label)}</span><strong>{resource.display}</strong></div><i><span className={resource.color} style={{ width: `${resource.bar}%` }} /></i></article>)}</div></section>
      <section className="charts-grid"><article className="panel chart-panel"><div className="panel-title"><div><h3>{t("CPU utilization")}</h3><p>{t("Average across monitored hosts")}</p></div><span className="chart-current">{typeof current?.cpu === "number" ? `${Number(current.cpu).toFixed(1)}%` : "—"}</span></div><MetricChart metric="cpu" /></article><article className="panel chart-panel"><div className="panel-title"><div><h3>{t("Memory utilization")}</h3><p>{t("Average across monitored hosts")}</p></div><span className="chart-current blue-text">{typeof current?.memory === "number" ? `${Number(current.memory).toFixed(1)}%` : "—"}</span></div><MetricChart metric="memory" /></article></section>
      {gpuMetrics && <section className="charts-grid gpu-chart-row"><article className="panel chart-panel"><div className="panel-title"><div><h3>{t("GPU utilization")}</h3><p>{String(metadata.gpu_name ?? "GPU")} · {t("utilization")}</p></div><span className="chart-current gpu-text">{gpuMetrics.utilization.toFixed(1)}%</span></div><MetricChart metric="gpu" /></article><article className="panel chart-panel"><div className="panel-title"><div><h3>{t("GPU Memory Usage")}</h3><p>{t("GPU memory used / total")}</p></div><span className="chart-current gpu-memory-text">{gpuMetrics.memoryUsedGb.toFixed(1)} / {gpuMetrics.memoryTotalGb.toFixed(1)} GB</span></div><MetricChart metric="gpuMemory" /></article></section>}
      <section className="charts-grid"><article className="panel chart-panel"><div className="panel-title"><div><h3>{t("Disk I/O")}</h3><p>{t("Read and write throughput")}</p></div></div><div className="disk-io-legend"><span><i className="disk-input-key" />{t("Input")}</span><span><i className="disk-output-key" />{t("Output")}</span></div><MetricChart metric="disk" /></article><article className="panel chart-panel"><div className="panel-title"><div><h3>{t("Swap")}</h3><p>{t("Swap utilization")}</p></div><span className="chart-current">{typeof current?.swap === "number" ? `${Number(current.swap).toFixed(1)}%` : "—"}</span></div><MetricChart metric="swap" /></article></section>
      <section className="charts-grid network-chart-row"><article className="panel chart-panel"><div className="panel-title"><div><h3>{t("Network RX")}</h3><p>{t("Receive")}</p></div><span className="chart-current">{typeof current?.networkRx === "number" ? `↓ ${formatRate(Number(current.networkRx))}` : "—"}</span></div><MetricChart metric="networkRx" /></article><article className="panel chart-panel"><div className="panel-title"><div><h3>{t("Network TX")}</h3><p>{t("Transmit")}</p></div><span className="chart-current blue-text">{typeof current?.networkTx === "number" ? `↑ ${formatRate(Number(current.networkTx))}` : "—"}</span></div><MetricChart metric="networkTx" /></article></section>
    </>}
     {page === "alerts" && <>
        <section className="alert-list">{data.alerts.map((item) => <article className="panel alert-card" key={item.id}><span className={`alert-severity ${item.severity.toLowerCase()}`}>● {t(item.severity)}</span><div><h3>{item.title}</h3><p>{item.target} · {item.time}</p></div><span className="alert-state">{item.state}</span>{item.state === "Open" && <button className="outline-button" onClick={() => void apiRequest(`/alerts/${item.id}/acknowledge`, { method: "POST" }).then(() => data.refresh()).catch((error) => showError(error instanceof Error ? error.message : "Could not acknowledge alert."))}>{t("Acknowledge")}</button>}</article>)}</section>
        <section className="panel alert-criteria-panel"><div className="panel-title"><div><h3>{t("Alert criteria")}</h3><p>{t("Alert summary")}</p></div></div>
          {data.alertRules.length ? <div className="table-scroll"><table><thead><tr><th>{t("Detection item")}</th><th>{t("Warning condition")}</th><th>{t("Critical condition")}</th></tr></thead><tbody>{data.alertRules.map((rule) => <tr key={rule.id}><td><strong>{rule.name} · {rule.metric}</strong></td><td><span className="alert-severity warning">≥ {rule.warning_threshold}</span></td><td><span className="alert-severity critical">≥ {rule.critical_threshold}</span></td></tr>)}</tbody></table></div> : <div className="empty-state">{t("No data available yet.")}</div>}
       </section>
     </>}
      {page === "projects" && <><section className="project-grid">{data.projects.length ? data.projects.map((project) => <article className="panel project-card" key={project.id}><div className="project-symbol">◇</div><StatusBadge status={project.status} /><h3>{project.name}</h3><p>Project monitoring overview</p><div className="project-stats"><span><b>{project.exporters}</b> exporters</span><span><b>{project.logs}</b> logs</span></div></article>) : <article className="panel project-card project-empty-card"><div className="project-symbol">◇</div><h3>{t("No projects yet")}</h3><p>{t("Create a project to organize monitored hosts.")}</p></article>}</section>{projectModalOpen && <div className="modal-backdrop" onClick={() => setProjectModalOpen(false)}><form className="modal-card project-create-modal" role="dialog" aria-modal="true" aria-label={t("Create project")} onClick={(event) => event.stopPropagation()} onSubmit={async (event) => { event.preventDefault(); try { await apiRequest("/projects", { method: "POST", body: JSON.stringify({ name: newProjectName }) }); setNewProjectName(""); setProjectModalOpen(false); data.refresh(); } catch (error) { showError(error instanceof Error ? error.message : "Could not create project."); } }}><button type="button" className="modal-close" onClick={() => setProjectModalOpen(false)} aria-label={t("Close")}>×</button><p className="eyebrow">{t("Projects")}</p><h3>{t("Create project")}</h3><label className="input-label">{t("Project name")}<input autoFocus required value={newProjectName} onChange={(event) => setNewProjectName(event.target.value)} /></label><button className="primary-button" type="submit">{t("Create project")}</button></form></div>}</>}
     {page === "settings" && <><section className="panel settings-panel"><h3>Collection settings</h3><p>Configure how often monitoring data is collected and retained.</p><label>Metrics collection interval<select value={interval} onChange={(event) => setInterval(Number(event.target.value))}><option value={5}>5 seconds</option><option value={15}>15 seconds</option><option value={30}>30 seconds</option><option value={60}>1 minute</option></select></label><label>Metrics retention<select value={metricRetention} onChange={(event) => setMetricRetention(Number(event.target.value))}><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></select></label><label>{t("Log retention")}<select aria-label={t("Log retention")} value={logRetention} onChange={(event) => setLogRetention(event.target.value)}><option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></label><p className="retention-note">{t("Logs older than the selected retention period are excluded from the log view.")}</p><button className="primary-button" onClick={() => void data.saveSettings({ collection_interval_seconds: interval, metric_retention_days: metricRetention, log_retention_days: Number(logRetention) }).then(data.refresh).catch((error) => showError(error instanceof Error ? error.message : "Could not save settings."))}>{t("Save settings")}</button></section><section className="panel workspace-order-panel"><h3>{t("Workspace menu order")}</h3><p>{t("Choose the order of items in the workspace menu.")}</p><ol>{navOrder.map((id, index) => { const item = navigation.find((entry) => entry.id === id)!; return <li key={id}><span className="workspace-order-index">{index + 1}</span><span className="workspace-order-label"><i>{item.icon}</i>{t(item.label)}</span><div><button type="button" aria-label={`${t("Move up")} ${t(item.label)}`} disabled={index === 0} onClick={() => void onMoveNavItem(id, -1)}>↑</button><button type="button" aria-label={`${t("Move down")} ${t(item.label)}`} disabled={index === navOrder.length - 1} onClick={() => void onMoveNavItem(id, 1)}>↓</button></div></li>; })}</ol></section></>}
  </>;
}

function AddExporterModal({ onClose }: { onClose: () => void }) {
  const t = useT();
  const showError = useErrorNotice();
  const { projects, refresh } = useMonitoringData();
  const [copied, setCopied] = useState(false);
  const [projectId, setProjectId] = useState("");
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [token, setToken] = useState("");
  const register = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const result = await apiRequest<{ registration_token: string }>("/exporters", {
        method: "POST", body: JSON.stringify({ project_id: Number(projectId), name, host }),
      });
      setToken(result.registration_token);
      refresh();
    } catch (error) { showError(error instanceof Error ? error.message : "Could not register exporter."); }
  };
  const copyToken = async () => {
    try { await navigator.clipboard.writeText(token); setCopied(true); }
    catch { showError(t("Could not copy the command.")); }
  };
  return <div className="modal-backdrop" onClick={onClose}><form className="modal-card install-modal" role="dialog" aria-modal="true" aria-label={t("Add exporter")} onClick={(event) => event.stopPropagation()} onSubmit={register}><button type="button" className="modal-close" onClick={onClose} aria-label={t("Close")}>×</button><p className="eyebrow">{t("NEW EXPORTER")}</p><h3>{t("Connect a host")}</h3><p>{t("Register a host and use its token with a Collector or Scraper target.")}</p>{!token ? <><label>{t("Project")}<select required value={projectId} onChange={(event) => setProjectId(event.target.value)}><option value="">{t("Select project")}</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label><label className="input-label">{t("Name")}<input required value={name} onChange={(event) => setName(event.target.value)} /></label><label className="input-label">{t("Hostname")}<input required value={host} onChange={(event) => setHost(event.target.value)} /></label><button className="primary-button" type="submit">{t("Add exporter")}</button></> : <><div className="install-command"><code>{token}</code><button type="button" onClick={() => void copyToken()}>{t(copied ? "Copied" : "Copy")}</button></div><div className="notice">{t("Save this token now. It will not be shown again.")}</div><button type="button" className="primary-button" onClick={onClose}>{t("Done")}</button></>}</form></div>;
}

function GuideModal({ onClose }: { onClose: () => void }) {
  const t = useT();
  return <div className="modal-backdrop" onClick={onClose}><section className="modal-card guide-modal" role="dialog" aria-modal="true" aria-label={t("Monitoring guide")} onClick={(event) => event.stopPropagation()}><button className="modal-close" onClick={onClose} aria-label={t("Close")}>×</button><p className="eyebrow">{t("HELP")}</p><h3>{t("Monitoring guide")}</h3><p>{t("This workspace")}</p><ul>{["Dashboard: service health and key metrics at a glance.", "HTTP Metrics: request volume, status codes, and latency across projects or for an individual project.", "Logs: search, filter, and inspect application events.", "Infrastructure: host CPU, memory, GPU, disk, swap, and network metrics.", "Containers: inspect resource usage, toggle charts, and manage sample container actions.", "Exporter, alerts, projects, and settings provide supporting configuration and monitoring views."].map((item) => <li key={item}>{t(item)}</li>)}</ul><button className="primary-button" onClick={onClose}>{t("Close")}</button></section></div>;
}

function PasswordModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const showError = useErrorNotice();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (newPassword.length < 8) return showError(t("Password must be at least 8 characters."));
    if (newPassword !== confirmPassword) return showError(t("Passwords do not match."));
    setSaving(true);
    try {
      await apiRequest("/auth/password", {
        method: "PUT",
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      onSaved();
      onClose();
    } catch (error) {
      showError(error instanceof Error ? error.message : t("Current password is incorrect."));
    } finally {
      setSaving(false);
    }
  }
  return <div className="modal-backdrop" onClick={onClose}><form className="modal-card password-change-modal" role="dialog" aria-modal="true" aria-label={t("Change password")} onClick={(event) => event.stopPropagation()} onSubmit={savePassword}><button type="button" className="modal-close" onClick={onClose} aria-label={t("Close")}>×</button><p className="eyebrow">{t("Account")}</p><h3>{t("Change password")}</h3><label>{t("Current password")}<input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></label><label>{t("New password")}<input type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={8} required /></label><label>{t("Confirm new password")}<input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={8} required /></label><button className="primary-button" type="submit" disabled={saving}>{t("Save password")}</button></form></div>;
}

function formatBytes(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let amount = value / 1024;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) { amount /= 1024; index += 1; }
  return `${amount.toFixed(1)} ${units[index]}`;
}
function formatRate(value: number): string {
  return `${formatBytes(value)}/s`;
}
function relativeTime(value: string | null): string {
  if (!value) return "—";
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return `${seconds} sec ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  return `${Math.floor(seconds / 3600)} hr ago`;
}

async function loadMonitoringData(): Promise<Omit<MonitoringData, "loading" | "refresh" | "saveSettings">> {
  const safe = async <T,>(path: string, fallback: T): Promise<T> => {
    try { return await apiRequest<T>(path); } catch { return fallback; }
  };
  const [rawProjects, rawExporters, rawLogs, rawContainers, rawAlerts, rawAlertRules, summary, settings] = await Promise.all([
    safe<any[]>("/projects", []), safe<any[]>("/exporters", []),
    safe<{ items: any[]; total: number }>("/logs?limit=200", { items: [], total: 0 }),
    safe<any[]>("/containers", []), safe<any[]>("/alerts", []), safe<ApiAlertRule[]>("/alerts/rules", []),
    safe<DashboardSummary>("/dashboard/summary", { cpu_percent: null, memory_percent: null, network_rx_bytes_sec: null, error_count: 0, exporters: { online: 0, warning: 0, offline: 0, total: 0 } }),
    safe<ApiSettings | null>("/settings", null),
  ]);
  const projects: ApiProject[] = rawProjects.map((item) => ({
    id: item.id, name: item.name, exporters: item.exporter_count ?? 0, status: item.status ?? "Healthy", logs: item.log_count ?? 0,
  }));
  const exporters: Exporter[] = rawExporters.map((item) => ({
    id: String(item.id), projectId: item.project_id, name: item.name, host: item.host,
    project: item.project_name ?? "—", status: item.status ?? "Offline",
    cpu: item.cpu_percent ?? 0, memory: item.memory_percent ?? 0,
    lastSeen: relativeTime(item.last_seen), metadata: item.metadata ?? {},
  }));
  const exporterById = new Map(rawExporters.map((item) => [item.id, item.name]));
  const projectById = new Map(rawProjects.map((item) => [item.id, item.name]));
  const logs: LogRecord[] = (rawLogs.items ?? []).map((item) => ({
    id: String(item.id), time: new Date(item.timestamp).toLocaleTimeString(),
    timestamp: item.timestamp, level: item.level, project: projectById.get(item.project_id) ?? "—",
    exporter: exporterById.get(item.exporter_id) ?? item.service ?? item.source ?? "—",
    container: item.container_name ?? "—", requestId: item.request_id ?? "—",
    message: item.message, details: item.details ?? "", stackTrace: item.stack_trace ?? undefined,
  }));
  const containers: ApiContainer[] = rawContainers.map((item) => {
    const gpuPercent = item.gpu_percent;
    const gpuUsed = item.gpu_memory_used_bytes;
    const gpuTotal = item.gpu_memory_total_bytes;
    return {
      id: item.id, name: item.name, image: item.image ?? "—",
      exporter: exporterById.get(item.exporter_id) ?? "—",
      status: item.status ? item.status[0].toUpperCase() + item.status.slice(1) : "Unknown",
      cpu: item.cpu_percent == null ? "—" : `${Number(item.cpu_percent).toFixed(1)}%`,
      memory: formatBytes(item.memory_bytes),
      networkRx: item.network_rx_bytes_sec == null ? "—" : formatRate(item.network_rx_bytes_sec),
      networkTx: item.network_tx_bytes_sec == null ? "—" : formatRate(item.network_tx_bytes_sec),
      restarts: item.restart_count ?? 0,
      gpuUsage: gpuPercent == null ? "—" : `${Number(gpuPercent).toFixed(1)}%`,
      gpuMemoryUsage: gpuUsed == null ? "—" : `${formatBytes(gpuUsed)} / ${formatBytes(gpuTotal)}${gpuTotal ? ` · ${(gpuUsed / gpuTotal * 100).toFixed(1)}%` : ""}`,
      restartPolicy: item.restart_policy ?? "no",
    };
  });
  const alerts: ApiAlert[] = rawAlerts.map((item) => ({
    id: item.id, severity: item.severity, title: item.title, target: item.target,
    time: new Date(item.opened_at).toLocaleString(), state: item.state,
  }));
  const metricNames = ["cpu", "memory", "gpu", "gpu_memory_used", "gpu_memory_percent", "disk_read", "disk_write", "swap", "network_rx", "network_tx"];
  const metricSeries = await Promise.all(metricNames.map((name) => safe<{ points: { timestamp: string; value: number }[] }>(`/metrics/series${queryString({ metric: name, limit: 500 })}`, { points: [] })));
  const chartMap = new Map<string, ChartPoint>();
  const metricKey: Record<string, string> = {
    cpu: "cpu", memory: "memory", gpu: "gpu", gpu_memory_used: "gpuMemory",
    gpu_memory_percent: "gpuMemoryPercent", disk_read: "diskInput", disk_write: "diskOutput",
    swap: "swap", network_rx: "networkRx", network_tx: "networkTx",
  };
  metricSeries.forEach((series, index) => {
    const source = metricNames[index];
    series.points.forEach((point) => {
      const date = new Date(point.timestamp);
      const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const value = source === "gpu_memory_used" ? point.value / 1024 ** 3
        : source === "disk_read" || source === "disk_write" || source === "network_rx" || source === "network_tx" ? point.value / 1024 ** 2
          : point.value;
      chartMap.set(point.timestamp, { ...(chartMap.get(point.timestamp) ?? { time }), [metricKey[source]]: value });
    });
  });
  const chartData = [...chartMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, point]) => point);
  const projectHttpMetrics: ApiHttpProject[] = await Promise.all(rawProjects.map(async (project) => {
    const query = queryString({ project_id: project.id });
    const [httpSummary, endpoints, series] = await Promise.all([
      safe<any>(`/http-metrics/summary${query}`, {}),
      safe<any[]>(`/http-metrics/endpoints${query}`, []),
      safe<any[]>(`/http-metrics/series${query}`, []),
    ]);
    const statusCodes: Record<string, number> = { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0 };
    Object.entries(httpSummary.status_codes ?? {}).forEach(([key, value]) => { statusCodes[key] = Number(value); });
    const httpRows = series as any[];
    const timestamps = new Map<string, { requests: number; latency: number[] }>();
    httpRows.forEach((row) => {
      const time = new Date(row.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const bucket = timestamps.get(time) ?? { requests: 0, latency: [] };
      bucket.requests += row.request_count ?? 0;
      if (row.latency_p95_ms != null) bucket.latency.push(row.latency_p95_ms);
      timestamps.set(time, bucket);
    });
    const chart = [...timestamps.values()];
    return {
      id: project.id, project: project.name, totalRequests: httpSummary.total_requests ?? 0,
      requestsPerSecond: httpSummary.requests_per_second ?? 0, latencyMs: httpSummary.average_latency_ms ?? 0,
      p95LatencyMs: httpSummary.p95_latency_ms ?? 0,
      connection: httpRows.length ? "Connected" : "Disconnected", statusCodes,
      endpoints: endpoints.map((item) => {
        const status = Object.entries(item.status_codes ?? {}).sort((a, b) => Number(b[1]) - Number(a[1]))[0]?.[0];
        return { method: item.method, path: item.path, requests: item.requests, status: Number(status ?? 0), latency: item.average_latency_ms ?? 0 };
      }),
      requestSeries: chart.map((item) => item.requests),
      latencySeries: chart.map((item) => item.latency.length ? Math.max(...item.latency) : 0),
    };
  }));
  const allEndpoints = new Map<string, ApiHttpProject["endpoints"][number]>();
  projectHttpMetrics.forEach((project) => project.endpoints.forEach((endpoint) => {
    const key = `${endpoint.method}:${endpoint.path}`;
    const existing = allEndpoints.get(key);
    if (existing) {
      const requests = existing.requests + endpoint.requests;
      existing.latency = requests ? (existing.latency * existing.requests + endpoint.latency * endpoint.requests) / requests : 0;
      existing.requests = requests;
      if (endpoint.status > existing.status) existing.status = endpoint.status;
    } else {
      allEndpoints.set(key, { ...endpoint });
    }
  }));
  const totalHttpRequests = projectHttpMetrics.reduce((sum, item) => sum + item.totalRequests, 0);
  const allStatusCodes = projectHttpMetrics.reduce((counts, item) => {
    Object.entries(item.statusCodes).forEach(([code, count]) => { counts[code] = (counts[code] ?? 0) + count; });
    return counts;
  }, { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0 } as Record<string, number>);
  const maxSeriesLength = Math.max(0, ...projectHttpMetrics.map((item) => item.requestSeries.length));
  const allRequestsSeries = Array.from({ length: maxSeriesLength }, (_, index) =>
    projectHttpMetrics.reduce((sum, item) => sum + (item.requestSeries[index] ?? 0), 0));
  const allLatencySeries = Array.from({ length: maxSeriesLength }, (_, index) => {
    const values = projectHttpMetrics.map((item) => item.latencySeries[index] ?? 0).filter((value) => value > 0);
    return values.length ? Math.max(...values) : 0;
  });
  const httpProjectMetrics: ApiHttpProject[] = [{
    id: -1, project: "All projects", totalRequests: totalHttpRequests,
    requestsPerSecond: projectHttpMetrics.reduce((sum, item) => sum + item.requestsPerSecond, 0),
    latencyMs: totalHttpRequests
      ? projectHttpMetrics.reduce((sum, item) => sum + item.latencyMs * item.totalRequests, 0) / totalHttpRequests
      : 0,
    p95LatencyMs: Math.max(0, ...projectHttpMetrics.map((item) => item.p95LatencyMs)),
    connection: projectHttpMetrics.some((item) => item.connection === "Connected") ? "Connected" : "Disconnected",
    statusCodes: allStatusCodes,
    endpoints: [...allEndpoints.values()].sort((a, b) => b.requests - a.requests),
    requestSeries: allRequestsSeries, latencySeries: allLatencySeries,
  }, ...projectHttpMetrics];
  return { exporters, logs, containers, alerts, alertRules: rawAlertRules, projects, httpProjectMetrics, chartData, summary, settings };
}

export default function App() {
  const [page, setPage] = useState<PageId>("dashboard");
  const [navOrder, setNavOrder] = useState<PageId[]>(readNavigationOrder);
  const [addOpen, setAddOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [language, setLanguage] = useState<Language>(() => {
    try {
      return window.localStorage?.getItem("monitoring-language") === "ko" ? "ko" : "en";
    } catch {
      return "en";
    }
  });
  const [authState, setAuthState] = useState<"checking" | "bootstrap" | "login" | "ready">("checking");
  const [password, setPassword] = useState("");
  const [passwordGateError, setPasswordGateError] = useState("");
  const [workspace, setWorkspace] = useState<Omit<MonitoringData, "loading" | "refresh" | "saveSettings">>({
    exporters: [], logs: [], containers: [], alerts: [], alertRules: [], projects: [], httpProjectMetrics: [],
    chartData: [], summary: null, settings: null,
  });
  const [dataLoading, setDataLoading] = useState(true);
  const [errorNotice, setErrorNotice] = useState("");
  const errorTimer = useRef<number | undefined>(undefined);
  const t = (text: string) => language === "ko" ? translations[text] ?? text : text;
  const showErrorNotice = (message: string) => {
    setErrorNotice(message);
    window.clearTimeout(errorTimer.current);
    errorTimer.current = window.setTimeout(() => setErrorNotice(""), 3600);
  };
  const refresh = async () => {
    setDataLoading(true);
    try {
      const next = await loadMonitoringData();
      setWorkspace(next);
      if (next.settings) {
        setNavOrder(normalizeNavigationOrder(next.settings.menu_order));
        setLanguage(next.settings.locale);
      }
    } catch (error) {
      showErrorNotice(error instanceof Error ? error.message : "Could not load monitoring data.");
    } finally {
      setDataLoading(false);
    }
  };
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        await apiRequest("/auth/me");
        if (alive) setAuthState("ready");
      } catch {
        try {
          const status = await apiRequest<{ required: boolean }>("/auth/bootstrap-status");
          if (alive) setAuthState(status.required ? "bootstrap" : "login");
        } catch {
          if (alive) {
            setAuthState("login");
            setPasswordGateError("Cannot connect to the monitoring API.");
          }
        }
      }
    };
    void check();
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (authState !== "ready") return;
    let alive = true;
    const load = async () => {
      setDataLoading(true);
      try {
        const next = await loadMonitoringData();
        if (alive) {
          setWorkspace(next);
          if (next.settings) {
            setNavOrder(normalizeNavigationOrder(next.settings.menu_order));
            setLanguage(next.settings.locale);
            try { window.localStorage.setItem("monitoring-language", next.settings.locale); } catch { /* Ignore disabled storage. */ }
          }
        }
      } catch (error) {
        if (alive) showErrorNotice(error instanceof Error ? error.message : "Could not load monitoring data.");
      } finally {
        if (alive) setDataLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(load, 30_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [authState]);
  const refreshWorkspace = () => {
    if (authState === "ready") {
      void loadMonitoringData().then(setWorkspace).catch((error) => showErrorNotice(error.message));
    }
  };
  const saveSettings = async (patch: Partial<ApiSettings>) => {
    const updated = await apiRequest<ApiSettings>("/settings", { method: "PATCH", body: JSON.stringify(patch) });
    setWorkspace((current) => ({ ...current, settings: updated }));
    setNavOrder(normalizeNavigationOrder(updated.menu_order));
    if (patch.locale) setLanguage(patch.locale);
  };
  async function moveNavItem(id: PageId, offset: number) {
    const index = navOrder.indexOf(id);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= navOrder.length) return;
    const next = [...navOrder];
    [next[index], next[target]] = [next[target], next[index]];
    setNavOrder(next);
    try { await saveSettings({ menu_order: next }); }
    catch (error) { showErrorNotice(error instanceof Error ? error.message : t("Could not save the menu order.")); }
  }
  async function changeLanguage(next: Language) {
    try {
      window.localStorage?.setItem("monitoring-language", next);
    } catch {
      // The preference is also stored server-side.
    }
    setLanguage(next);
    if (authState === "ready") {
      try { await saveSettings({ locale: next }); }
      catch (error) { showErrorNotice(error instanceof Error ? error.message : "Could not save language."); }
    }
  }
  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await apiRequest(authState === "bootstrap" ? "/auth/bootstrap" : "/auth/login", {
        method: "POST", body: JSON.stringify({ password }),
      });
      setPasswordGateError("");
      setPassword("");
      setAuthState("ready");
    } catch (error) {
      setPasswordGateError(error instanceof Error ? error.message : "Authentication failed.");
    }
  }
  if (authState === "checking") return <LanguageContext.Provider value={language}><main className="password-screen"><p>{t("Loading…")}</p></main></LanguageContext.Provider>;
  if (authState !== "ready") return <LanguageContext.Provider value={language}><main className="password-screen"><form className="password-card" onSubmit={submitPassword}><div className="password-brand"><span className="brand-mark">M</span><span className="brand-word">Monitor<span className="brand-accent">ing</span></span></div><h1>{t(authState === "bootstrap" ? "Create administrator" : "Monitoring access")}</h1><p>{t(authState === "bootstrap" ? "Create the administrator password" : "Enter your password to continue")}</p><label htmlFor="entry-password">{t("Password")}</label><input id="entry-password" aria-label={t("Password")} type="password" autoComplete={authState === "bootstrap" ? "new-password" : "current-password"} placeholder={t("Enter password")} value={password} minLength={8} required onChange={(event) => setPassword(event.target.value)} />{passwordGateError && <p role="alert" className="password-gate-error">{passwordGateError}</p>}<button type="submit">{t(authState === "bootstrap" ? "Create administrator" : "Continue")}</button></form><button className="password-language" aria-label="Language" onClick={() => void changeLanguage(language === "en" ? "ko" : "en")}>{language === "en" ? "한국어" : "English"}</button></main></LanguageContext.Provider>;
  const data: MonitoringData = { ...workspace, loading: dataLoading, refresh: refreshWorkspace, saveSettings };
  const logout = async () => {
    try { await apiRequest("/auth/logout", { method: "POST" }); } catch { /* Session is cleared locally either way. */ }
    setAuthState("login");
  };
  return <LanguageContext.Provider value={language}><ErrorNoticeContext.Provider value={showErrorNotice}><MonitoringDataContext.Provider value={data}><main className="app-shell"><aside className="sidebar"><a className="brand" href="#dashboard" onClick={(event) => { event.preventDefault(); setPage("dashboard"); }}><span className="brand-mark">M</span><span className="brand-word">Monitor<span className="brand-accent">ing</span></span></a>
     <p className="nav-label">{t("WORKSPACE")}</p><nav aria-label={t("Main navigation")}>{navOrder.map((id) => { const item = navigation.find((entry) => entry.id === id)!; return <button key={item.id} className={`nav-item ${page === item.id ? "active" : ""}`} onClick={() => setPage(item.id)}><span className="nav-icon">{item.icon}</span>{t(item.label)}{item.id === "alerts" && workspace.alerts.filter((alert) => alert.state === "Open").length > 0 && <span className="nav-count">{workspace.alerts.filter((alert) => alert.state === "Open").length}</span>}</button>; })}</nav>
    <div className="sidebar-bottom"><div className="system-status"><span className="status-dot" /><span><b>{t("All systems operational")}</b><small>{t("Updated just now")}</small></span></div></div>
  </aside>
   <section className="main-area"><header className="topbar"><div className="breadcrumbs"><span>{t("Monitoring")}</span><b>/</b><strong>{t(pageTitles[page])}</strong></div><div className="topbar-actions"><label className="global-search"><span>⌕</span><input placeholder={t("Search anything...")} aria-label={t("Search anything")} /><kbd>⌘ K</kbd></label><button className="language-switch" aria-label="Language" onClick={() => void changeLanguage(language === "en" ? "ko" : "en")}>{language === "en" ? "한국어" : "English"}</button><button className="top-icon help-button" aria-label={t("Help")} onClick={() => setHelpOpen(true)}>?</button><button className="top-icon notification-button" aria-label={t("Notifications")} onClick={() => setPage("alerts")}>♧<i /></button><button className="account-button" aria-label={t("Account")} onClick={() => setAccountOpen(true)}><span className="top-avatar">AD</span><span>{t("Admin")}</span></button><button className="text-button" onClick={() => void logout()}>{t("Sign out")}</button></div></header>
     <div className="page-content">{page === "dashboard" ? <Dashboard onNavigate={setPage} /> : page === "http" ? <HttpMetricsPage /> : page === "containers" ? <ContainersPage /> : page === "exporters" ? <ExportersPage onAdd={() => setAddOpen(true)} /> : page === "logs" ? <LogsPage /> : <GenericPage page={page} navOrder={navOrder} onMoveNavItem={moveNavItem} />}
       <footer className="prototype-footer"><span><i /> {dataLoading ? t("Loading…") : t("Updated just now")}</span><span>Monitoring <b>v0.1</b></span></footer>
     </div></section>{addOpen && <AddExporterModal onClose={() => setAddOpen(false)} />}{helpOpen && <GuideModal onClose={() => setHelpOpen(false)} />}{accountOpen && <PasswordModal onClose={() => setAccountOpen(false)} onSaved={() => { setAccountOpen(false); showErrorNotice(t("Password updated")); setAuthState("login"); }} />}
   {errorNotice && <div className="error-island" role="alert"><span className="error-island-icon">!</span><span>{errorNotice}</span><button type="button" aria-label={t("Close")} onClick={() => setErrorNotice("")}>×</button></div>}
   </main></MonitoringDataContext.Provider></ErrorNoticeContext.Provider></LanguageContext.Provider>;
}
