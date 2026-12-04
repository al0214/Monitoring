import { useEffect, useRef, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type LogEntry = {
  id: number;
  timestamp: string;
  level: string;
  server_id: string;
  service: string;
  message: string;
};

type Summary = { total_logs: number; error_count: number; warning_count: number };
type Page = "dashboard" | "logs" | "servers" | "server-status" | "resources" | "guide";
type Server = {
  id: string;
  name: string;
  hostname: string;
  created_at: string;
  last_log_at: string | null;
  status?: "ONLINE" | "WARNING" | "OFFLINE" | "UNKNOWN";
  last_heartbeat?: string | null;
};
type CreatedServer = Server & { agent_token: string };
type ConnectionCheck = { server: Server; state: "checking" | "connected" | "failed"; attempts: number; messages: string[] };
type LogStat = { time: string; total: number; errors: number };
type HostMetric = {
  timestamp: string;
  cpu_percent: number;
  cpu_count: number;
  memory_percent: number;
  memory_total_bytes: number;
  memory_used_bytes: number;
  memory_available_bytes: number;
  gpu_available: boolean;
  gpus: { name: string; usage_percent: number; memory_total_mb: number; memory_used_mb: number }[];
};
type ResourcePoint = { time: string; cpu: number; memory: number; gpu: number | null };

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function ConnectionStatusPanel({ check, onRetry }: { check: ConnectionCheck; onRetry: () => void }) {
  return (
    <section className={`connection-check ${check.state}`}>
      <h3>{check.state === "checking" ? "연결 확인 중" : check.state === "connected" ? "서버 연결됨" : "1분 동안 응답이 없습니다"}</h3>
      <p>{check.server.name} · {check.attempts}회 확인</p>
      {check.state === "failed" && <p className="help-text">Agent 실행 여부, 서버 주소, 방화벽, 서버 등록 키를 확인한 뒤 다시 시도해 주세요.</p>}
      <ul>{check.messages.map((message, index) => <li key={`${index}-${message}`}>{message}</li>)}</ul>
      {check.state === "failed" && <button className="secondary" onClick={onRetry}>Agent 설치 후 다시 1분 확인</button>}
    </section>
  );
}

export default function App() {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<Page>("dashboard");
  const [servers, setServers] = useState<Server[]>([]);
  const [selectedServer, setSelectedServer] = useState("");
  const [logStats, setLogStats] = useState<LogStat[]>([]);
  const [hostMetric, setHostMetric] = useState<HostMetric | null>(null);
  const [resourceHistory, setResourceHistory] = useState<ResourcePoint[]>([]);
  const [resourceRange, setResourceRange] = useState(300);
  const [resourceError, setResourceError] = useState("");
  const [serverName, setServerName] = useState("");
  const [hostname, setHostname] = useState("");
  const [agentApiUrl, setAgentApiUrl] = useState(window.location.origin);
  const [commandCopied, setCommandCopied] = useState(false);
  const [registrationToken, setRegistrationToken] = useState(import.meta.env.DEV ? "dev-registration-token" : "");
  const [createdServer, setCreatedServer] = useState<CreatedServer | null>(null);
  const [connectionCheck, setConnectionCheck] = useState<ConnectionCheck | null>(null);
  const connectionRunId = useRef(0);
  const [serverError, setServerError] = useState("");
  const [editingServerId, setEditingServerId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editHostname, setEditHostname] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    try {
      const [summaryResponse, logsResponse] = await Promise.all([
        fetch("/api/v1/dashboard/summary"),
        fetch(`/api/v1/logs?limit=100&search=${encodeURIComponent(query)}`),
      ]);
      if (!summaryResponse.ok || !logsResponse.ok) throw new Error("Backend 응답을 확인해 주세요.");
      const [nextSummary, nextLogs] = await Promise.all([
        summaryResponse.json() as Promise<Summary>,
        logsResponse.json() as Promise<{ items: LogEntry[] }>,
      ]);
      setSummary(nextSummary);
      setLogs(nextLogs.items);
      if (page === "dashboard") {
        const statsResponse = await fetch(`/api/v1/dashboard/log-stats?hours=24${selectedServer ? `&server_id=${encodeURIComponent(selectedServer)}` : ""}`);
        if (statsResponse.ok) setLogStats(await statsResponse.json() as LogStat[]);
      }
      setError("");
    } catch {
      setError("서버에 연결할 수 없습니다. Backend가 실행 중인지 확인해 주세요.");
    }
  }

  async function loadServers() {
    try {
      const response = await fetch("/api/v1/servers");
      if (!response.ok) throw new Error("서버 목록을 불러오지 못했습니다.");
      const registeredServers = await response.json() as Server[];
      const nextServers = await Promise.all(registeredServers.map(async (server) => {
        try {
          const statusResponse = await fetch(`/api/v1/servers/${encodeURIComponent(server.id)}/status`);
          if (!statusResponse.ok) return server;
          const status = await statusResponse.json() as { status: Server["status"]; last_heartbeat: string | null };
          return { ...server, status: status.status, last_heartbeat: status.last_heartbeat };
        } catch {
          return server;
        }
      }));
      setServers(nextServers);
      setServerError("");
    } catch {
      setServerError("서버 목록을 불러오지 못했습니다. Backend 상태를 확인해 주세요.");
    }
  }

  async function loadHostMetrics() {
    try {
      const response = await fetch("/api/v1/monitoring-server/metrics/current");
      if (!response.ok) throw new Error("현재 서버 상태를 불러오지 못했습니다.");
      const metric = await response.json() as HostMetric;
      const historyResponse = await fetch(`/api/v1/monitoring-server/metrics?period_seconds=${resourceRange}`);
      if (!historyResponse.ok) throw new Error("리소스 그래프 데이터를 불러오지 못했습니다.");
      const history = await historyResponse.json() as HostMetric[];
      setHostMetric(metric);
      setResourceError("");
      setResourceHistory(history.map((point) => ({
        time: point.timestamp,
        cpu: point.cpu_percent,
        memory: point.memory_percent,
        gpu: point.gpus[0]?.usage_percent ?? null,
      })));
    } catch (cause) {
      setResourceError(cause instanceof Error ? cause.message : "서버 리소스를 불러오지 못했습니다.");
    }
  }

  async function addServer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerError("");
    setCreatedServer(null);
    try {
      const response = await fetch("/api/v1/servers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${registrationToken}`,
        },
        body: JSON.stringify({ name: serverName, hostname }),
      });
      if (!response.ok) {
        const detail = (await response.json() as { detail?: string }).detail;
        throw new Error(response.status === 401 ? "서버 등록 키가 올바르지 않습니다. 등록 키를 확인해 주세요." : detail ?? "서버 등록에 실패했습니다.");
      }
      const created = await response.json() as CreatedServer;
      setCreatedServer(created);
      setServerName("");
      setHostname("");
      await loadServers();
      void checkServerConnection(created);
    } catch (cause) {
      setServerError(cause instanceof Error ? cause.message : "서버 등록에 실패했습니다.");
    }
  }

  async function saveServer(serverId: string) {
    setServerError("");
    try {
      const response = await fetch(`/api/v1/servers/${encodeURIComponent(serverId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${registrationToken}`,
        },
        body: JSON.stringify({ name: editName, hostname: editHostname }),
      });
      if (!response.ok) throw new Error(response.status === 401 ? "서버 등록 키가 올바르지 않습니다. 위 입력칸을 확인해 주세요." : "서버 정보를 저장하지 못했습니다.");
      setEditingServerId(null);
      await loadServers();
    } catch (cause) {
      setServerError(cause instanceof Error ? cause.message : "서버 정보를 저장하지 못했습니다.");
    }
  }

  async function removeServer(server: Server) {
    if (!window.confirm(`'${server.name}' 서버 등록을 해제할까요?\n기존 로그는 삭제되지 않습니다.`)) return;
    setServerError("");
    try {
      const response = await fetch(`/api/v1/servers/${encodeURIComponent(server.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${registrationToken}` },
      });
      if (!response.ok) throw new Error(response.status === 401 ? "서버 등록 키가 올바르지 않습니다. 위 입력칸을 확인해 주세요." : "서버 등록을 해제하지 못했습니다.");
      await loadServers();
    } catch (cause) {
      setServerError(cause instanceof Error ? cause.message : "서버 등록을 해제하지 못했습니다.");
    }
  }

  async function renewAgentToken(server: Server) {
    if (!window.confirm(`'${server.name}' 서버의 Agent 토큰을 재발급할까요?\n기존 토큰은 즉시 사용할 수 없게 됩니다.`)) return;
    setServerError("");
    try {
      const response = await fetch(`/api/v1/servers/${encodeURIComponent(server.id)}/token`, {
        method: "POST",
        headers: { Authorization: `Bearer ${registrationToken}` },
      });
      if (!response.ok) throw new Error(response.status === 401 ? "서버 등록 키가 올바르지 않습니다. 위 입력칸을 확인해 주세요." : "Agent 토큰을 재발급하지 못했습니다.");
      const renewed = await response.json() as CreatedServer;
      setCreatedServer(renewed);
      setPage("servers");
      void checkServerConnection(renewed);
      await loadServers();
    } catch (cause) {
      setServerError(cause instanceof Error ? cause.message : "Agent 토큰을 재발급하지 못했습니다.");
    }
  }

  async function checkServerConnection(server: Server) {
    const runId = ++connectionRunId.current;
    const startedAt = Date.now();
    setConnectionCheck({ server, state: "checking", attempts: 0, messages: [] });
    let attempts = 0;

    while (Date.now() - startedAt < 60_000 && runId === connectionRunId.current) {
      attempts += 1;
      const at = new Date().toLocaleTimeString();
      try {
        const response = await fetch(`/api/v1/servers/${encodeURIComponent(server.id)}/status`, {
          signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) throw new Error(`상태 확인 요청 실패 (${response.status})`);
        const status = await response.json() as { status: string };
        const connected = status.status === "ONLINE";
        setConnectionCheck((current) => current ? {
          ...current,
          state: connected ? "connected" : "checking",
          attempts,
          messages: [...current.messages, `${at} · ${connected ? "Agent 연결을 확인했습니다." : `Agent 응답 대기 중 (${status.status})`}`],
        } : current);
        if (connected) return;
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : "연결 확인 실패";
        setConnectionCheck((current) => current ? {
          ...current,
          attempts,
          messages: [...current.messages, `${at} · ${detail}`],
        } : current);
      }
      const remaining = 60_000 - (Date.now() - startedAt);
      if (remaining > 0) await new Promise((resolve) => window.setTimeout(resolve, Math.min(5000, remaining)));
    }
    if (runId === connectionRunId.current) {
      setConnectionCheck((current) => current ? {
        ...current,
        state: "failed",
        messages: [...current.messages, `${new Date().toLocaleTimeString()} · 1분 동안 Agent 응답이 없어 확인을 종료했습니다.`],
      } : current);
    }
  }

  useEffect(() => {
    void refresh();
  }, [query, page, selectedServer]);
  useEffect(() => {
    if (page === "servers" || page === "server-status" || page === "dashboard") void loadServers();
  }, [page, resourceRange]);
  useEffect(() => {
    if (page !== "resources") return;
    void loadHostMetrics();
    const timer = window.setInterval(() => void loadHostMetrics(), 5000);
    return () => window.clearInterval(timer);
  }, [page]);

  const normalizedAgentApiUrl = agentApiUrl.replace(/\/+$/, "");
  const agentInstallCommand = createdServer
    ? [
      "mkdir -p monitoring-agent",
      "cd monitoring-agent",
      `curl -fL ${shellQuote(`${normalizedAgentApiUrl}/api/v1/agent/package`)} -o monitoring-agent.zip`,
      "python3 -m zipfile -e monitoring-agent.zip .",
      "uv python install 3.12",
      "uv sync",
      `uv run python -m monitoring_agent.heartbeat --api-url ${shellQuote(normalizedAgentApiUrl)} --token ${shellQuote(createdServer.agent_token)} --server-id ${shellQuote(createdServer.id)}`,
    ].join(" &&\n")
    : "";

  return (
    <main className="layout">
      <aside className="sidebar">
        <h1>Monitor<span>ing</span></h1>
        <nav>
          <button className={page === "dashboard" ? "nav-link active" : "nav-link"} onClick={() => setPage("dashboard")}>대시보드</button>
          <button className={page === "logs" ? "nav-link active" : "nav-link"} onClick={() => setPage("logs")}>로그 탐색</button>
          <button className={page === "servers" ? "nav-link active" : "nav-link"} onClick={() => setPage("servers")}>모니터링 서버 관리</button>
          <button className={page === "server-status" ? "nav-link active" : "nav-link"} onClick={() => setPage("server-status")}>모니터링 서버 상태</button>
          <button className={page === "resources" ? "nav-link active" : "nav-link"} onClick={() => setPage("resources")}>CPU · RAM · GPU</button>
          <button className={page === "guide" ? "nav-link active guide-link" : "nav-link guide-link"} onClick={() => setPage("guide")}>도움말 · 사용 안내</button>
        </nav>
        <p className="connection"><i /> API 연결 확인</p>
      </aside>
      <section className="content">
        <header><div><p className="eyebrow">{page === "dashboard" ? "OVERVIEW" : page === "logs" ? "LOG EXPLORER" : page === "guide" ? "HELP CENTER" : "INFRASTRUCTURE"}</p><h2>{page === "dashboard" ? "모니터링 대시보드" : page === "logs" ? "로그 탐색" : page === "servers" ? "모니터링 서버 관리" : page === "server-status" ? "모니터링 서버 상태" : page === "guide" ? "도움말 · 사용 안내" : "현재 서버 리소스"}</h2></div>{page !== "guide" && <button onClick={() => page === "resources" ? void loadHostMetrics() : page === "servers" || page === "server-status" ? void loadServers() : void refresh()}>새로고침</button>}</header>
        {error && <p className="notice">{error}</p>}
        {page === "dashboard" && <div className="cards">
          <article><span>전체 로그</span><strong>{summary?.total_logs ?? "—"}</strong></article>
          <article><span>오류</span><strong className="red">{summary?.error_count ?? "—"}</strong></article>
          <article><span>경고</span><strong className="yellow">{summary?.warning_count ?? "—"}</strong></article>
        </div>}
        {page === "dashboard" && <section className="panel chart-panel">
          <div className="panel-heading"><div><p className="eyebrow">LAST 24 HOURS</p><h3>시간별 로그 발생량</h3></div>
            <label className="server-select">서버 선택
              <select value={selectedServer} onChange={(event) => setSelectedServer(event.target.value)}>
                <option value="">전체 서버</option>
                {servers.map((server) => <option key={server.id} value={server.id}>{server.name}</option>)}
              </select>
            </label>
          </div>
          {logStats.length === 0 ? <div className="empty">선택한 기간에 표시할 로그가 없습니다.</div> : (
            <div className="chart"><ResponsiveContainer width="100%" height="100%">
              <AreaChart data={logStats} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="logColor" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#54d6b5" stopOpacity={0.35} /><stop offset="95%" stopColor="#54d6b5" stopOpacity={0} /></linearGradient>
                  <linearGradient id="errorColor" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#ff647c" stopOpacity={0.3} /><stop offset="95%" stopColor="#ff647c" stopOpacity={0} /></linearGradient>
                </defs>
                <CartesianGrid stroke="#263140" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="time" tickFormatter={(value: string) => new Date(value).toLocaleTimeString([], { hour: "2-digit" })} stroke="#8290a2" fontSize={11} />
                <YAxis allowDecimals={false} stroke="#8290a2" fontSize={11} />
                <Tooltip labelFormatter={(value) => new Date(String(value)).toLocaleString()} contentStyle={{ background: "#131a26", border: "1px solid #303a49", borderRadius: 8 }} />
                <Area type="monotone" dataKey="total" name="전체 로그" stroke="#54d6b5" fill="url(#logColor)" />
                <Area type="monotone" dataKey="errors" name="오류" stroke="#ff647c" fill="url(#errorColor)" />
              </AreaChart>
            </ResponsiveContainer></div>
          )}
        </section>}
        {page === "resources" && <section className="resource-page">
          {resourceError && <p className="notice">{resourceError}</p>}
          {!hostMetric ? <div className="panel empty">서버 상태를 확인하고 있습니다...</div> : <>
            <div className="cards">
              <article><span>CPU 사용률 · {hostMetric.cpu_count} 코어</span><strong>{hostMetric.cpu_percent.toFixed(1)}%</strong></article>
              <article><span>RAM 사용률</span><strong>{hostMetric.memory_percent.toFixed(1)}%</strong><small>{(hostMetric.memory_used_bytes / 1024 ** 3).toFixed(1)} / {(hostMetric.memory_total_bytes / 1024 ** 3).toFixed(1)} GB 사용</small></article>
              <article><span>GPU</span><strong>{hostMetric.gpu_available ? `${hostMetric.gpus.length}개 감지` : "감지되지 않음"}</strong></article>
            </div>
            <section className="panel chart-panel"><div className="panel-heading"><div><p className="eyebrow">5초 간격 수집</p><h3>CPU · RAM · GPU 사용률</h3></div>
              <label className="server-select">조회 범위
                <select value={resourceRange} onChange={(event) => setResourceRange(Number(event.target.value))}>
                  <option value={60}>최근 1분 · 초 단위</option>
                  <option value={300}>최근 5분 · 초 단위</option>
                  <option value={3600}>최근 1시간 · 분 단위</option>
                  <option value={21600}>최근 6시간 · 분 단위</option>
                  <option value={86400}>최근 24시간 · 시간 단위</option>
                </select>
              </label>
            </div>
              <div className="chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={resourceHistory}>
                <CartesianGrid stroke="#263140" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="time" tickFormatter={(value: string) => {
                  const options: Intl.DateTimeFormatOptions = resourceRange <= 300
                    ? { minute: "2-digit", second: "2-digit" }
                    : resourceRange <= 21600
                      ? { hour: "2-digit", minute: "2-digit" }
                      : { hour: "2-digit" };
                  return new Date(value).toLocaleTimeString([], options);
                }} stroke="#8290a2" fontSize={11} />
                <YAxis domain={[0, 100]} unit="%" stroke="#8290a2" fontSize={11} />
                <Tooltip contentStyle={{ background: "#131a26", border: "1px solid #303a49", borderRadius: 8 }} />
                <Area type="monotone" dataKey="cpu" name="CPU" stroke="#54d6b5" fill="#54d6b533" />
                <Area type="monotone" dataKey="memory" name="RAM" stroke="#7da8ff" fill="#7da8ff33" />
                {hostMetric.gpus.length > 0 && <Area type="monotone" dataKey="gpu" name="GPU" stroke="#f2c45d" fill="#f2c45d33" />}
              </AreaChart></ResponsiveContainer></div>
            </section>
            <section className="panel gpu-panel"><h3>GPU 상태</h3>
              {!hostMetric.gpu_available || hostMetric.gpus.length === 0
                ? <p className="help-text">이 서버에서 지원되는 NVIDIA GPU를 감지하지 못했습니다. GPU가 없거나 NVIDIA 관리 도구(nvidia-smi)를 사용할 수 없는 경우 표시되지 않습니다.</p>
                : hostMetric.gpus.map((gpu) => <div className="gpu-card" key={gpu.name}><strong>{gpu.name}</strong><span>사용률 {gpu.usage_percent}%</span><span>메모리 {(gpu.memory_used_mb / 1024).toFixed(1)} / {(gpu.memory_total_mb / 1024).toFixed(1)} GB</span></div>)}
            </section>
          </>}
        </section>}
        {page === "server-status" && <section className="panel">
          <div className="panel-heading"><div><p className="eyebrow">CONNECTION STATUS</p><h3>등록된 모니터링 서버</h3></div></div>
          <p className="help-text">Agent가 실행되면 서버 연결 상태가 갱신됩니다. 서버마다 연결을 다시 확인할 수 있습니다.</p>
          {servers.length === 0 ? <div className="empty">등록된 모니터링 서버가 없습니다.</div> : <div className="table-wrap"><table><thead><tr><th>서버 이름</th><th>주소</th><th>최근 로그</th><th>상태</th><th>연결 확인</th></tr></thead><tbody>
            {servers.map((server) => {
              const label = server.status === "ONLINE" ? "연결됨" : server.status === "WARNING" ? "연결 불안정" : server.status === "OFFLINE" ? "연결 끊김" : "연결 대기 중";
              const badge = server.status === "ONLINE" ? "info" : server.status === "OFFLINE" ? "error" : "warning";
              return <tr key={server.id}><td>{server.name}</td><td>{server.hostname}</td><td>{server.last_log_at ? new Date(server.last_log_at).toLocaleString() : "수신 기록 없음"}</td><td><span className={`badge ${badge}`}>{label}</span></td><td><button className="secondary" onClick={() => void checkServerConnection(server)}>1분 연결 확인</button></td></tr>;
            })}
          </tbody></table></div>}
          {connectionCheck && <ConnectionStatusPanel check={connectionCheck} onRetry={() => void checkServerConnection(connectionCheck.server)} />}
        </section>}
        {page === "guide" && <section className="guide-page">
          <section className="panel guide-intro">
            <p className="eyebrow">ABOUT THIS WEBSITE</p>
            <h3>MonitoringProject란?</h3>
            <p>서버와 프로그램에서 보내온 로그를 한곳에서 검색하고, 이 모니터링 웹사이트가 실행되는 컴퓨터의 CPU·메모리·지원 GPU 상태를 확인하는 도구입니다.</p>
            <p className="help-text">등록한 다른 서버의 로그와 연결 상태도 볼 수 있습니다. 다른 서버의 CPU·메모리·GPU 수집은 아직 제공되지 않습니다.</p>
          </section>
          <section className="panel guide-steps">
            <p className="eyebrow">GET STARTED</p><h3>다른 Linux 서버를 연결하는 방법</h3>
            <ol>
              <li><strong>모니터링 서버 관리</strong>에서 서버 이름과 주소를 입력해 등록합니다.</li>
              <li><strong>모니터링 웹 주소</strong>에는 대상 서버의 터미널에서 접속 가능한 IP 주소나 도메인을 입력합니다. <code>localhost</code>는 사용하지 않습니다.</li>
              <li>등록이 끝나면 Agent 설치 명령이 나타납니다. 복사해서 <strong>모니터링 대상 Linux 서버의 터미널</strong>에 붙여넣습니다.</li>
              <li>명령이 Agent ZIP을 다운로드해 현재 폴더의 <code>monitoring-agent/</code>에 압축을 풀고, 필요한 Python 환경을 준비합니다.</li>
              <li>마지막 단계에서 Agent가 실행되어 10초마다 연결 신호를 보냅니다. 연결 확인은 최대 1분 걸립니다.</li>
            </ol>
            <h4>내려받는 파일</h4>
            <ul>
              <li><code>monitoring-agent/pyproject.toml</code>: Python 패키지와 필요한 라이브러리 목록</li>
              <li><code>monitoring-agent/monitoring_agent/heartbeat.py</code>: 연결 신호 전송 프로그램</li>
              <li><code>monitoring-agent/monitoring_agent/main.py</code> 및 <code>forwarder.py</code>: 로그 전달 프로그램</li>
              <li><code>monitoring-agent/AGENT_README.txt</code>: 대상 서버에 저장되는 빠른 안내</li>
            </ul>
            <p className="help-text">대상 서버에는 Linux, curl, Python 3.12 이상, uv가 필요하고 모니터링 웹 API 주소로 나가는 네트워크 연결이 허용되어야 합니다. 현재 자동 연결 확인은 Heartbeat 확인용이며 CPU·RAM·GPU 수집은 이 웹사이트가 실행되는 서버 기준입니다.</p>
          </section>
          <section className="panel guide-steps">
            <p className="eyebrow">WHAT YOU CAN CHECK</p><h3>현재 확인할 수 있는 정보</h3>
            <ul>
              <li><strong>대시보드:</strong> 전체 로그·오류·경고 요약, 서버별 시간당 로그 그래프</li>
              <li><strong>로그 탐색:</strong> 수집된 로그 검색 및 확인</li>
              <li><strong>모니터링 서버 관리:</strong> 서버 등록, 이름·주소 수정, 등록 해제</li>
              <li><strong>모니터링 서버 상태:</strong> Agent 연결 여부와 최근 로그 수신 확인</li>
              <li><strong>CPU · RAM · GPU:</strong> 이 웹사이트가 실행 중인 서버의 실시간 리소스. 지원 GPU가 감지될 때 GPU 정보를 표시합니다.</li>
            </ul>
          </section>
          <section className="panel guide-steps">
            <p className="eyebrow">TROUBLESHOOTING</p><h3>연결이 되지 않을 때</h3>
            <ul>
              <li>서버 관리 화면에서 등록한 서버의 주소와 Agent 토큰이 맞는지 확인합니다.</li>
              <li>대상 서버에서 Agent 프로세스가 실행 중인지 확인합니다.</li>
              <li>대상 서버가 모니터링 웹 API 주소(기본 포트 8000)에 접속할 수 있는지 확인합니다.</li>
              <li>1분이 지나도 연결되지 않으면 시도 시간과 응답 상태가 기록되고, Agent 실행 여부·주소·방화벽·토큰 점검 안내가 표시됩니다. Agent를 실행한 뒤 다시 확인할 수 있습니다.</li>
              <li>연결 키나 Agent 토큰은 다른 사람에게 공유하지 마세요. 운영 환경에서는 개발용 기본 키를 반드시 변경해야 합니다.</li>
            </ul>
          </section>
        </section>}
        {page === "servers" ? <>
          <section className="panel">
            <div className="panel-heading"><div><p className="eyebrow">ADD A SERVER</p><h3>모니터링할 서버 추가</h3></div></div>
            <p className="help-text">서버 이름은 알아보기 쉽게 적고, 호스트 이름에는 해당 컴퓨터의 이름이나 주소를 입력하세요.</p>
            <form className="server-form" onSubmit={(event) => void addServer(event)}>
              <label>서버 이름<input required value={serverName} onChange={(event) => setServerName(event.target.value)} placeholder="예: 쇼핑몰 웹 서버" /></label>
              <label>컴퓨터 이름 또는 주소<input required value={hostname} onChange={(event) => setHostname(event.target.value)} placeholder="예: web-01 또는 192.168.1.20" /></label>
              <label>모니터링 웹 주소<input required type="url" value={agentApiUrl} onChange={(event) => setAgentApiUrl(event.target.value)} placeholder="예: http://192.168.1.10:5173" /><small>대상 서버에서 접속할 수 있는 주소입니다. localhost는 다른 서버에서 접속할 수 없으니 IP 주소나 도메인을 입력하세요.</small></label>
              <label>서버 등록 키<input required type="password" value={registrationToken} onChange={(event) => setRegistrationToken(event.target.value)} placeholder="관리자에게 받은 등록 키" /><small>별도 설정을 하지 않은 로컬 개발 환경에서는 dev-registration-token을 입력하세요.</small></label>
              {serverError && <p className="notice">{serverError}</p>}
              <button type="submit">서버 등록</button>
            </form>
            {createdServer && <div className="setup-result">
              <h3>{createdServer.name} Agent 연결 정보</h3>
              <p><strong>명령을 실행할 곳:</strong> 모니터링 대상 Linux 서버의 터미널입니다. 이 웹사이트를 실행 중인 서버가 아닙니다.</p>
              <p><strong>서버 ID:</strong> {createdServer.id}</p>
              <p>아래 명령은 Agent 압축 파일을 내려받고, 설치한 뒤, 10초마다 연결 신호를 보내도록 실행합니다.</p>
              <pre>{agentInstallCommand}</pre>
              <button className="secondary" onClick={() => {
                void navigator.clipboard.writeText(agentInstallCommand).then(() => setCommandCopied(true));
              }}>{commandCopied ? "복사했어요" : "설치 명령 복사"}</button>
              <p className="help-text">대상 서버에 Linux, curl, Python 3.12 이상, uv가 필요합니다. 명령 실행 후 최대 1분간 연결을 확인합니다.</p>
            </div>}
            {connectionCheck && <ConnectionStatusPanel check={connectionCheck} onRetry={() => void checkServerConnection(connectionCheck.server)} />}
          </section>
          <section className="panel server-list">
            <div className="panel-heading"><div><p className="eyebrow">REGISTERED SERVERS</p><h3>등록된 서버 {servers.length}대</h3></div><button onClick={() => void loadServers()}>목록 새로고침</button></div>
            {servers.length === 0 ? <div className="empty">아직 등록된 서버가 없습니다. 위 양식에서 첫 서버를 추가하세요.</div> : (
              <div className="table-wrap"><table><thead><tr><th>서버 이름</th><th>컴퓨터 이름</th><th>최근 로그</th><th>연결 상태</th><th>관리</th></tr></thead>
                <tbody>{servers.map((server) => <tr key={server.id}>
                  {editingServerId === server.id ? <>
                    <td><input aria-label="서버 이름 수정" value={editName} onChange={(event) => setEditName(event.target.value)} /></td>
                    <td><input aria-label="컴퓨터 이름 수정" value={editHostname} onChange={(event) => setEditHostname(event.target.value)} /></td>
                    <td>{server.last_log_at ? new Date(server.last_log_at).toLocaleString() : "아직 수신되지 않음"}</td>
                    <td><span className="badge">{server.status === "ONLINE" ? "Agent 연결됨" : server.last_log_at ? "로그 수신됨" : "연결 대기 중"}</span></td>
                    <td className="actions"><button onClick={() => void saveServer(server.id)}>저장</button><button className="secondary" onClick={() => setEditingServerId(null)}>취소</button></td>
                  </> : <>
                    <td>{server.name}</td><td>{server.hostname}</td><td>{server.last_log_at ? new Date(server.last_log_at).toLocaleString() : "아직 수신되지 않음"}</td><td><span className="badge">{server.status === "ONLINE" ? "Agent 연결됨" : server.last_log_at ? "로그 수신됨" : "연결 대기 중"}</span></td>
                    <td className="actions"><button className="secondary" onClick={() => void renewAgentToken(server)}>토큰 재발급</button><button className="secondary" onClick={() => { setEditingServerId(server.id); setEditName(server.name); setEditHostname(server.hostname); }}>수정</button><button className="danger" onClick={() => void removeServer(server)}>삭제</button></td>
                  </>}
                </tr>)}</tbody>
              </table></div>
            )}
          </section>
        </> : page === "logs" && <section className="panel">
          <div className="panel-heading"><div><p className="eyebrow">LOG EXPLORER</p><h3>최근 로그</h3></div><input aria-label="로그 검색" placeholder="메시지 검색..." value={query} onChange={(event) => setQuery(event.target.value)} /></div>
          {logs.length === 0 ? <div className="empty">표시할 로그가 없습니다.</div> : (
            <div className="table-wrap"><table><thead><tr><th>시간</th><th>레벨</th><th>서버</th><th>서비스</th><th>메시지</th></tr></thead>
              <tbody>{logs.map((log) => <tr key={log.id}><td>{new Date(log.timestamp).toLocaleString()}</td><td><span className={`badge ${log.level.toLowerCase()}`}>{log.level}</span></td><td>{log.server_id}</td><td>{log.service}</td><td className="message">{log.message}</td></tr>)}</tbody>
            </table></div>
          )}
        </section>}
      </section>
    </main>
  );
}
