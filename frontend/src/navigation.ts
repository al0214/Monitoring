export type ExporterStatus = "Online" | "Warning" | "Offline";

export type Exporter = {
  id: string;
  name: string;
  host: string;
  project: string;
  status: ExporterStatus;
  cpu: number;
  memory: number;
  lastSeen: string;
  projectId?: number;
  metadata?: Record<string, unknown>;
};

export type LogRecord = {
  id: string;
  time: string;
  timestamp: string;
  level: "DEBUG" | "INFO" | "WARNING" | "ERROR" | "CRITICAL";
  project: string;
  exporter: string;
  container: string;
  requestId: string;
  message: string;
  details: string;
  stackTrace?: string;
};

export const navigation = [
  { id: "dashboard", label: "Dashboard", icon: "▦" },
  { id: "http", label: "HTTP Metrics", icon: "⇄" },
  { id: "exporters", label: "Exporters", icon: "◉" },
  { id: "metrics", label: "Infrastructure", icon: "⌁" },
  { id: "logs", label: "Logs", icon: "≡" },
  { id: "containers", label: "Containers", icon: "▣" },
  { id: "alerts", label: "Alerts", icon: "△" },
  { id: "projects", label: "Projects", icon: "◇" },
  { id: "settings", label: "Settings", icon: "⚙" },
] as const;

export type PageId = (typeof navigation)[number]["id"];
