from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

LogLevel = Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)


class ProjectRead(ORMModel):
    id: int
    name: str
    slug: str
    status: str
    exporter_count: int = 0
    log_count: int = 0


class ExporterCreate(BaseModel):
    project_id: int
    name: str = Field(min_length=1, max_length=160)
    host: str = Field(min_length=1, max_length=255)
    metadata: dict[str, Any] = Field(default_factory=dict)


class ExporterUpdate(BaseModel):
    project_id: int | None = None
    name: str | None = Field(default=None, min_length=1, max_length=160)
    host: str | None = Field(default=None, min_length=1, max_length=255)


class ExporterRead(ORMModel):
    id: int
    project_id: int
    project_name: str | None = None
    name: str
    host: str
    status: str
    last_seen: datetime | None
    metadata: dict[str, Any]
    cpu_percent: float | None = None
    memory_percent: float | None = None


class LogCreate(BaseModel):
    level: LogLevel = "INFO"
    source: str = Field(default="application", min_length=1, max_length=128)
    message: str = Field(min_length=1, max_length=10_000)
    project_id: int | None = None
    exporter_id: int | None = None
    container_name: str | None = Field(default=None, max_length=160)
    service: str | None = Field(default=None, max_length=160)
    request_id: str | None = Field(default=None, max_length=160)
    details: str | None = Field(default=None, max_length=50_000)
    stack_trace: str | None = Field(default=None, max_length=100_000)
    timestamp: datetime | None = None


class LogRead(ORMModel):
    id: int
    level: str
    source: str
    message: str
    timestamp: datetime
    project_id: int | None
    exporter_id: int | None
    container_name: str | None
    service: str | None
    request_id: str | None
    details: str | None
    stack_trace: str | None


class LogPage(BaseModel):
    items: list[LogRead]
    total: int
    next_cursor: int | None = None


class MetricPoint(BaseModel):
    timestamp: datetime
    value: float
    unit: str
    labels: dict[str, Any] = Field(default_factory=dict)


class MetricSeries(BaseModel):
    metric: str
    points: list[MetricPoint]


class TelemetryPayload(BaseModel):
    collected_at: datetime | None = None
    host: dict[str, Any] = Field(default_factory=dict, max_length=256)
    metrics: dict[str, float] = Field(default_factory=dict, max_length=256)
    containers: list[dict[str, Any]] = Field(default_factory=list, max_length=2_000)
    logs: list[LogCreate] = Field(default_factory=list, max_length=5_000)
    http_metrics: list[dict[str, Any]] = Field(default_factory=list, max_length=5_000)


class ContainerActionRequest(BaseModel):
    action: Literal["start", "stop", "restart"]


class RestartPolicyRequest(BaseModel):
    restart_policy: Literal["no", "always", "unless-stopped", "on-failure"]


class AlertRuleCreate(BaseModel):
    project_id: int | None = None
    name: str = Field(min_length=1, max_length=160)
    metric: str = Field(min_length=1, max_length=64)
    operator: Literal[">", ">=", "<", "<="] = ">="
    warning_threshold: float
    critical_threshold: float
    evaluation_window_seconds: int = Field(default=300, ge=10, le=86400)
    consecutive_failures: int = Field(default=1, ge=1, le=100)
    enabled: bool = True


class SettingsUpdate(BaseModel):
    locale: Literal["en", "ko"] | None = None
    menu_order: list[str] | None = None
    collection_interval_seconds: int | None = Field(default=None, ge=5, le=3600)
    metric_retention_days: int | None = Field(default=None, ge=1, le=3650)
    log_retention_days: int | None = Field(default=None, ge=1, le=3650)


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=8, max_length=256)


class LoginRequest(BaseModel):
    password: str = Field(min_length=1, max_length=256)
