import csv
import hashlib
import hmac
import io
import json
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any
from urllib.parse import quote, urlparse, urlsplit

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pwdlib import PasswordHash
from sqlalchemy import func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.http_metrics import install_http_metrics
from app.models import (
    AlertInstance,
    AlertRule,
    ContainerAction,
    ContainerRecord,
    Exporter,
    HttpMetricSample,
    LogEntry,
    MetricSample,
    Project,
    User,
    UserSession,
    UserSetting,
    utc_now,
)
from app.schemas import (
    AlertRuleCreate,
    ContainerActionRequest,
    ExporterCreate,
    ExporterUpdate,
    LogCreate,
    LoginRequest,
    PasswordChange,
    ProjectCreate,
    RestartPolicyRequest,
    SettingsUpdate,
    TelemetryPayload,
)

password_hasher = PasswordHash.recommended()
SESSION_COOKIE = "monitoring_session"
SESSION_DAYS = 7
DbSession = Annotated[Session, Depends(get_db)]

app = FastAPI(title="MonitoringProject API", version="1.0.0")
http_metrics_scrape_token = os.getenv("HTTP_METRICS_SCRAPE_TOKEN", "")
if http_metrics_scrape_token:
    install_http_metrics(app, http_metrics_scrape_token)
origins = [item.strip() for item in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if item.strip()]
if "*" in origins:
    raise RuntimeError("CORS_ORIGINS cannot contain '*' when credentialed sessions are enabled")
app.add_middleware(
    CORSMiddleware, allow_origins=origins, allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"], allow_headers=["*"],
)


def authenticated_user(request: Request, db: DbSession) -> User:
    token = request.cookies.get(SESSION_COOKIE) or request.headers.get("X-Session-Token")
    if not token:
        raise HTTPException(status_code=401, detail="Authentication required")
    session_hash = hashlib.sha256(token.encode()).hexdigest()
    user_session = db.scalar(select(UserSession).where(
        UserSession.token_hash == session_hash,
        UserSession.revoked_at.is_(None),
        UserSession.expires_at > utc_now(),
    ))
    user = db.get(User, user_session.user_id) if user_session else None
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    return user


@app.middleware("http")
async def protect_cookie_mutations_and_sensitive_responses(request: Request, call_next):
    if request.method not in {"GET", "HEAD", "OPTIONS"} and SESSION_COOKIE in request.cookies:
        if request.headers.get("sec-fetch-site", "").lower() == "cross-site":
            return JSONResponse({"detail": "Cross-site request blocked"}, status_code=403)
        origin = request.headers.get("origin")
        if origin:
            parsed_origin = urlsplit(origin)
            host = request.headers.get("host", "")
            expected_scheme = request.headers.get("x-forwarded-proto", request.url.scheme).split(",", 1)[0].strip()
            if parsed_origin.netloc.lower() != host.lower() or parsed_origin.scheme.lower() != expected_scheme.lower():
                return JSONResponse({"detail": "Request origin is not allowed"}, status_code=403)
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > 10 * 1024 * 1024:
                return JSONResponse({"detail": "Request body is too large"}, status_code=413)
        except ValueError:
            return JSONResponse({"detail": "Invalid Content-Length"}, status_code=400)
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
    return response


AuthedUser = Annotated[User, Depends(authenticated_user)]


def slugify(value: str) -> str:
    slug = "".join(char.lower() if char.isalnum() else "-" for char in value).strip("-")
    return "-".join(part for part in slug.split("-") if part)[:180] or "project"


def mask_secrets(value: str | None) -> str | None:
    if not value:
        return value
    import re
    value = re.sub(
        r"\b(authorization\s*[:=]\s*)(?:bearer|basic)\s+[^\s,;]+",
        r"\1[REDACTED]", value, flags=re.IGNORECASE,
    )
    value = re.sub(
        r"\bBearer\s+[A-Za-z0-9._~+/-]+=*",
        "Bearer [REDACTED]", value, flags=re.IGNORECASE,
    )
    return re.sub(
        r"([\"']?(?:password|passwd|token|secret|api[_-]?key)[\"']?\s*[:=]\s*)([\"']?)[^\s,;\"'}]+",
        r"\1\2[REDACTED]", value, flags=re.IGNORECASE,
    )


def exporter_status(last_seen: datetime | None) -> str:
    if last_seen is None:
        return "Offline"
    age = (utc_now() - last_seen.replace(tzinfo=timezone.utc) if last_seen.tzinfo is None else utc_now() - last_seen).total_seconds()
    return "Offline" if age > 120 else "Warning" if age > 30 else "Online"


def metric_value(db: Session, exporter_id: int, name: str) -> float | None:
    return db.scalar(select(MetricSample.value).where(
        MetricSample.exporter_id == exporter_id, MetricSample.metric == name,
    ).order_by(MetricSample.timestamp.desc()).limit(1))


def exporter_payload(db: Session, exporter: Exporter) -> dict[str, Any]:
    project = db.get(Project, exporter.project_id)
    return {
        "id": exporter.id, "project_id": exporter.project_id,
        "project_name": project.name if project else None,
        "name": exporter.name, "host": exporter.host,
        "status": exporter_status(exporter.last_seen), "last_seen": exporter.last_seen,
        "metadata": exporter.metadata_json or {},
        "cpu_percent": metric_value(db, exporter.id, "cpu"),
        "memory_percent": metric_value(db, exporter.id, "memory"),
    }


def list_logs_query(
    db: Session, *, project_id: int | None = None, exporter_id: int | None = None,
    container: str | None = None, service: str | None = None, level: str | None = None,
    search: str | None = None, start: datetime | None = None, end: datetime | None = None,
):
    query = select(LogEntry)
    if project_id is not None:
        query = query.where(LogEntry.project_id == project_id)
    if exporter_id is not None:
        query = query.where(LogEntry.exporter_id == exporter_id)
    if container:
        query = query.where(LogEntry.container_name == container)
    if service:
        query = query.where(LogEntry.service == service)
    if level:
        query = query.where(LogEntry.level == level.upper())
    if search:
        pattern = f"%{search}%"
        query = query.where(or_(LogEntry.message.ilike(pattern), LogEntry.details.ilike(pattern), LogEntry.source.ilike(pattern)))
    if start:
        query = query.where(LogEntry.timestamp >= start)
    if end:
        query = query.where(LogEntry.timestamp <= end)
    return query


@app.get("/health")
@app.get("/health/live")
def health_live() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/health/ready")
def health_ready(db: DbSession) -> dict[str, str]:
    db.execute(text("SELECT 1"))
    return {"status": "ready", "database": "ok"}


@app.get("/api/v1/auth/bootstrap-status")
def bootstrap_status(db: DbSession) -> dict[str, bool]:
    return {"required": (db.scalar(select(func.count()).select_from(User)) or 0) == 0}


@app.post("/api/v1/auth/bootstrap", status_code=201)
def bootstrap(payload: LoginRequest, db: DbSession, response: Response) -> dict[str, Any]:
    if (db.scalar(select(func.count()).select_from(User)) or 0) != 0:
        raise HTTPException(status_code=409, detail="Initial account has already been created")
    user = User(email="admin@localhost", password_hash=password_hasher.hash(payload.password), role="admin")
    db.add(user)
    try:
        db.flush()
        db.add(UserSetting(user_id=user.id))
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Initial account has already been created") from exc
    db.refresh(user)
    issue_session(user, db, response)
    return {"id": user.id, "email": user.email, "role": user.role}


@app.post("/api/v1/auth/login")
def login(payload: LoginRequest, db: DbSession, response: Response) -> dict[str, Any]:
    user = db.scalar(select(User).where(User.role == "admin", User.is_active.is_(True)).order_by(User.id).limit(1))
    if not user or not password_hasher.verify(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Password is incorrect")
    issue_session(user, db, response)
    return {"id": user.id, "email": user.email, "role": user.role}


def issue_session(user: User, db: Session, response: Response) -> None:
    raw_token = secrets.token_urlsafe(48)
    db.add(UserSession(
        user_id=user.id, token_hash=hashlib.sha256(raw_token.encode()).hexdigest(),
        expires_at=utc_now() + timedelta(days=SESSION_DAYS),
    ))
    db.commit()
    response.set_cookie(
        SESSION_COOKIE, raw_token, httponly=True, secure=os.getenv("COOKIE_SECURE", "false").lower() == "true",
        samesite="strict", max_age=SESSION_DAYS * 86400, path="/",
    )


@app.post("/api/v1/auth/logout", status_code=204)
def logout(request: Request, response: Response, db: DbSession) -> Response:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        record = db.scalar(select(UserSession).where(UserSession.token_hash == hashlib.sha256(token.encode()).hexdigest()))
        if record:
            record.revoked_at = utc_now()
            db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.status_code = 204
    return response


@app.get("/api/v1/auth/me")
def me(user: AuthedUser) -> dict[str, Any]:
    return {"id": user.id, "email": user.email, "role": user.role}


@app.put("/api/v1/auth/password", status_code=204)
def change_password(payload: PasswordChange, user: AuthedUser, db: DbSession, response: Response) -> Response:
    if not password_hasher.verify(payload.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    user.password_hash = password_hasher.hash(payload.new_password)
    db.query(UserSession).filter(UserSession.user_id == user.id).update({UserSession.revoked_at: utc_now()})
    db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.status_code = 204
    return response


@app.get("/api/v1/dashboard/summary")
@app.get("/api/v1/dashboard")
def dashboard(db: DbSession, user: AuthedUser) -> dict[str, Any]:
    total_logs = db.scalar(select(func.count()).select_from(LogEntry)) or 0
    errors = db.scalar(select(func.count()).select_from(LogEntry).where(LogEntry.level.in_(("ERROR", "CRITICAL")))) or 0
    exporter_rows = list(db.scalars(select(Exporter)))
    statuses = [exporter_status(item.last_seen) for item in exporter_rows]
    cpu_values = [value for item in exporter_rows if (value := metric_value(db, item.id, "cpu")) is not None]
    memory_values = [value for item in exporter_rows if (value := metric_value(db, item.id, "memory")) is not None]
    latest_logs = list(db.scalars(select(LogEntry).order_by(LogEntry.timestamp.desc()).limit(8)))
    return {
        "cpu_percent": round(sum(cpu_values) / len(cpu_values), 1) if cpu_values else None,
        "memory_percent": round(sum(memory_values) / len(memory_values), 1) if memory_values else None,
        "network_rx_bytes_sec": metric_value(db, exporter_rows[0].id, "network_rx") if exporter_rows else None,
        "total_logs": total_logs, "error_count": errors,
        "exporters": {"online": statuses.count("Online"), "warning": statuses.count("Warning"), "offline": statuses.count("Offline"), "total": len(exporter_rows)},
        "recent_logs": [log_payload(row) for row in latest_logs],
    }


@app.get("/api/v1/projects")
def projects(db: DbSession, user: AuthedUser) -> list[dict[str, Any]]:
    rows = list(db.scalars(select(Project).where(Project.is_deleted.is_(False)).order_by(Project.name)))
    return [{
        "id": item.id, "name": item.name, "slug": item.slug, "status": item.status,
        "exporter_count": db.scalar(select(func.count()).select_from(Exporter).where(Exporter.project_id == item.id)) or 0,
        "log_count": db.scalar(select(func.count()).select_from(LogEntry).where(LogEntry.project_id == item.id)) or 0,
    } for item in rows]


@app.post("/api/v1/projects", status_code=201)
def create_project(payload: ProjectCreate, db: DbSession, user: AuthedUser) -> dict[str, Any]:
    slug = slugify(payload.name)
    if db.scalar(select(Project).where(or_(Project.name == payload.name, Project.slug == slug))):
        raise HTTPException(status_code=409, detail="Project already exists")
    project = Project(name=payload.name, slug=slug)
    db.add(project)
    db.commit()
    db.refresh(project)
    return {"id": project.id, "name": project.name, "slug": project.slug, "status": project.status, "exporter_count": 0, "log_count": 0}


@app.delete("/api/v1/projects/{project_id}", status_code=204)
def delete_project(project_id: int, db: DbSession, user: AuthedUser) -> Response:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    project.is_deleted = True
    db.commit()
    return Response(status_code=204)


@app.get("/api/v1/exporters")
def exporters(
    db: DbSession, user: AuthedUser, query: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"), project_id: int | None = None,
) -> list[dict[str, Any]]:
    statement = select(Exporter).join(Project).where(Project.is_deleted.is_(False))
    if project_id:
        statement = statement.where(Exporter.project_id == project_id)
    if query:
        pattern = f"%{query}%"
        statement = statement.where(or_(Exporter.name.ilike(pattern), Exporter.host.ilike(pattern)))
    rows = list(db.scalars(statement.order_by(Exporter.name)))
    result = [exporter_payload(db, row) for row in rows]
    return [item for item in result if not status_filter or item["status"] == status_filter]


@app.post("/api/v1/exporters", status_code=201)
def create_exporter(payload: ExporterCreate, db: DbSession, user: AuthedUser) -> dict[str, Any]:
    if not db.get(Project, payload.project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    raw_token = secrets.token_urlsafe(36)
    row = Exporter(
        project_id=payload.project_id, name=payload.name, host=payload.host,
        token_hash=hashlib.sha256(raw_token.encode()).hexdigest(), metadata_json=payload.metadata,
    )
    db.add(row)
    try:
        db.commit()
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Exporter name already exists in this project") from exc
    db.refresh(row)
    return {**exporter_payload(db, row), "registration_token": raw_token}


@app.patch("/api/v1/exporters/{exporter_id}")
def update_exporter(
    exporter_id: int, payload: ExporterUpdate, db: DbSession, user: AuthedUser,
) -> dict[str, Any]:
    row = db.get(Exporter, exporter_id)
    if not row:
        raise HTTPException(status_code=404, detail="Exporter not found")
    changes = payload.model_dump(exclude_unset=True)
    if "project_id" in changes:
        project = db.get(Project, changes["project_id"])
        if not project or project.is_deleted:
            raise HTTPException(status_code=404, detail="Project not found")
        row.project_id = project.id
    if "name" in changes:
        row.name = changes["name"].strip()
    if "host" in changes:
        row.host = changes["host"].strip()
    if not row.name or not row.host:
        raise HTTPException(status_code=422, detail="Exporter name and host cannot be empty")
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Exporter name already exists in this project") from exc
    db.refresh(row)
    return exporter_payload(db, row)


@app.post("/api/v1/exporters/{exporter_id}/rotate-token")
def rotate_exporter_token(exporter_id: int, db: DbSession, user: AuthedUser) -> dict[str, str]:
    row = db.get(Exporter, exporter_id)
    if not row:
        raise HTTPException(status_code=404, detail="Exporter not found")
    token = secrets.token_urlsafe(36)
    row.token_hash = hashlib.sha256(token.encode()).hexdigest()
    db.commit()
    return {"registration_token": token}


@app.delete("/api/v1/exporters/{exporter_id}", status_code=204)
def delete_exporter(exporter_id: int, db: DbSession, user: AuthedUser) -> Response:
    row = db.get(Exporter, exporter_id)
    if not row:
        raise HTTPException(status_code=404, detail="Exporter not found")
    db.delete(row)
    db.commit()
    return Response(status_code=204)


def log_payload(row: LogEntry) -> dict[str, Any]:
    return {
        "id": row.id, "level": row.level, "source": row.source, "message": mask_secrets(row.message),
        "timestamp": row.timestamp, "project_id": row.project_id, "exporter_id": row.exporter_id,
        "container_name": row.container_name, "service": row.service, "request_id": row.request_id,
        "details": mask_secrets(row.details), "stack_trace": mask_secrets(row.stack_trace),
    }


def sanitize_log_values(values: dict[str, Any]) -> dict[str, Any]:
    for field in ("message", "details", "stack_trace"):
        if field in values:
            values[field] = mask_secrets(values[field])
    return values


@app.get("/api/v1/logs")
def logs(
    db: DbSession, user: AuthedUser, project_id: int | None = None, exporter_id: int | None = None,
    container: str | None = None, service: str | None = None, level: str | None = None,
    search: str | None = None, start: datetime | None = None, end: datetime | None = None,
    cursor: int | None = None, limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    statement = list_logs_query(db, project_id=project_id, exporter_id=exporter_id, container=container, service=service, level=level, search=search, start=start, end=end)
    if cursor is not None:
        statement = statement.where(LogEntry.id < cursor)
    rows = list(db.scalars(statement.order_by(LogEntry.timestamp.desc(), LogEntry.id.desc()).limit(limit + 1)))
    has_more = len(rows) > limit
    rows = rows[:limit]
    total = db.scalar(select(func.count()).select_from(list_logs_query(db, project_id=project_id, exporter_id=exporter_id, container=container, service=service, level=level, search=search, start=start, end=end).subquery())) or 0
    return {"items": [log_payload(item) for item in rows], "total": total, "next_cursor": rows[-1].id if has_more and rows else None}


@app.post("/api/v1/logs", response_model=None, status_code=201)
def create_log(payload: LogCreate, db: DbSession, user: AuthedUser) -> dict[str, Any]:
    values = sanitize_log_values(payload.model_dump(exclude_none=True))
    row = LogEntry(**values)
    db.add(row)
    db.commit()
    db.refresh(row)
    return log_payload(row)


@app.get("/api/v1/logs/export")
def export_logs(
    db: DbSession, user: AuthedUser, format: str = Query(default="json", pattern="^(json|csv|txt)$"),
    project_id: int | None = None, exporter_id: int | None = None, level: str | None = None, search: str | None = None,
) -> StreamingResponse:
    rows = list(db.scalars(list_logs_query(db, project_id=project_id, exporter_id=exporter_id, level=level, search=search).order_by(LogEntry.timestamp.desc()).limit(10_000)))
    items = [log_payload(row) for row in rows]
    if format == "json":
        import json
        content = json.dumps(items, default=str)
        mime = "application/json"
    elif format == "csv":
        output = io.StringIO()
        writer = csv.DictWriter(output, fieldnames=list(items[0]) if items else ["timestamp", "level", "source", "message"])
        writer.writeheader()
        writer.writerows(items)
        content, mime = output.getvalue(), "text/csv"
    else:
        content = "\n".join(f"[{item['timestamp']}] {item['level']} {item['source']} {item['message']}" for item in items)
        mime = "text/plain"
    return StreamingResponse(iter([content]), media_type=mime, headers={"Content-Disposition": f'attachment; filename="monitoring-logs.{format}"'})


@app.post("/api/v1/ingest", status_code=202)
def ingest(payload: TelemetryPayload, db: DbSession, x_exporter_token: Annotated[str, Header()]) -> dict[str, Any]:
    exporter = db.scalar(select(Exporter).where(Exporter.token_hash == hashlib.sha256(x_exporter_token.encode()).hexdigest()))
    if not exporter:
        raise HTTPException(status_code=401, detail="Invalid exporter token")
    stamp = payload.collected_at or utc_now()
    exporter.last_seen = stamp
    if payload.host:
        exporter.metadata_json = {**(exporter.metadata_json or {}), **payload.host}
    unit_by_metric = {"network_rx": "bytes/s", "network_tx": "bytes/s", "disk_read": "bytes/s", "disk_write": "bytes/s", "gpu_memory_used": "bytes"}
    for name, value in payload.metrics.items():
        db.add(MetricSample(exporter_id=exporter.id, metric=name, value=value, unit=unit_by_metric.get(name, "%"), timestamp=stamp))
    for container in payload.containers:
        external_id = str(container.get("external_id", ""))
        name = str(container.get("name", ""))
        if not external_id or not name:
            continue
        row = db.scalar(select(ContainerRecord).where(ContainerRecord.exporter_id == exporter.id, ContainerRecord.external_id == external_id))
        if not row:
            row = ContainerRecord(exporter_id=exporter.id, external_id=external_id, name=name)
            db.add(row)
        for field in ("name", "image", "status", "cpu_percent", "memory_bytes", "network_rx_bytes_sec", "network_tx_bytes_sec", "gpu_percent", "gpu_memory_used_bytes", "gpu_memory_total_bytes", "restart_count", "restart_policy"):
            if field in container:
                setattr(row, field, container[field])
        row.last_seen = stamp
        for metric_name, metric_value_ in {
            "container.cpu": container.get("cpu_percent"),
            "container.memory": container.get("memory_bytes"),
            "container.network_rx": container.get("network_rx_bytes_sec"),
            "container.network_tx": container.get("network_tx_bytes_sec"),
            "container.gpu": container.get("gpu_percent"),
            "container.gpu_memory": container.get("gpu_memory_used_bytes"),
        }.items():
            if metric_value_ is not None:
                db.add(MetricSample(
                    exporter_id=exporter.id, metric=metric_name, value=float(metric_value_),
                    unit="bytes" if metric_name in {"container.memory", "container.gpu_memory"} else "%",
                    timestamp=stamp, labels={"container_external_id": external_id},
                ))
    for entry in payload.logs:
        values = sanitize_log_values(entry.model_dump(exclude_none=True))
        values.pop("project_id", None)
        values.pop("exporter_id", None)
        db.add(LogEntry(**values, project_id=exporter.project_id, exporter_id=exporter.id))
    for http in payload.http_metrics:
        raw_endpoint = str(http.get("endpoint", "/"))
        endpoint = raw_endpoint.split("?", 1)[0].split("#", 1)[0][:512] or "/"
        db.add(HttpMetricSample(
            project_id=exporter.project_id, exporter_id=exporter.id,
            endpoint=endpoint, method=str(http.get("method", "GET"))[:12],
            status_code=int(http.get("status_code", 200)), request_count=int(http.get("request_count", 1)),
            latency_sum_ms=float(http.get("latency_sum_ms", 0)), latency_p95_ms=http.get("latency_p95_ms"),
            timestamp=stamp,
        ))
    db.commit()
    return {"accepted": True, "collected_at": stamp}


@app.get("/api/v1/metrics/series")
def metric_series(
    db: DbSession, user: AuthedUser, metric: str = Query(min_length=1, max_length=64),
    start: datetime | None = None, end: datetime | None = None,
    project_id: int | None = None, exporter_id: int | None = None, container_id: int | None = None,
    limit: int = Query(default=500, ge=1, le=5000),
) -> dict[str, Any]:
    query = select(MetricSample).join(Exporter).where(MetricSample.metric == metric)
    if project_id:
        query = query.where(Exporter.project_id == project_id)
    if exporter_id:
        query = query.where(Exporter.id == exporter_id)
    if container_id:
        selected_container = db.get(ContainerRecord, container_id)
        if not selected_container:
            raise HTTPException(status_code=404, detail="Container not found")
        query = query.where(MetricSample.labels["container_external_id"].as_string() == selected_container.external_id)
    if start:
        query = query.where(MetricSample.timestamp >= start)
    if end:
        query = query.where(MetricSample.timestamp <= end)
    rows = list(db.scalars(query.order_by(MetricSample.timestamp.desc()).limit(limit)))
    rows.reverse()
    return {"metric": metric, "points": [{"timestamp": row.timestamp, "value": row.value, "unit": row.unit, "labels": row.labels} for row in rows]}


@app.get("/api/v1/containers")
def containers(
    db: DbSession, user: AuthedUser, project_id: int | None = None, exporter_id: int | None = None,
) -> list[dict[str, Any]]:
    query = select(ContainerRecord).join(Exporter)
    if project_id:
        query = query.where(Exporter.project_id == project_id)
    if exporter_id:
        query = query.where(ContainerRecord.exporter_id == exporter_id)
    return [{
        "id": row.id, "external_id": row.external_id, "name": row.name, "image": row.image,
        "exporter_id": row.exporter_id, "status": row.status, "cpu_percent": row.cpu_percent,
        "memory_bytes": row.memory_bytes, "network_rx_bytes_sec": row.network_rx_bytes_sec,
        "network_tx_bytes_sec": row.network_tx_bytes_sec, "gpu_percent": row.gpu_percent,
        "gpu_memory_used_bytes": row.gpu_memory_used_bytes, "gpu_memory_total_bytes": row.gpu_memory_total_bytes,
        "restart_count": row.restart_count, "restart_policy": row.restart_policy, "last_seen": row.last_seen,
    } for row in db.scalars(query.order_by(ContainerRecord.name))]


@app.get("/api/v1/containers/{container_id}")
def container_detail(container_id: int, db: DbSession, user: AuthedUser) -> dict[str, Any]:
    row = db.get(ContainerRecord, container_id)
    if not row:
        raise HTTPException(status_code=404, detail="Container not found")
    return next(item for item in containers(db, user) if item["id"] == row.id)


@app.get("/api/v1/containers/{container_id}/metrics")
def container_metrics(
    container_id: int, db: DbSession, user: AuthedUser,
    start: datetime | None = None, end: datetime | None = None,
    limit: int = Query(default=500, ge=1, le=5000),
) -> dict[str, Any]:
    row = db.get(ContainerRecord, container_id)
    if not row:
        raise HTTPException(status_code=404, detail="Container not found")
    metrics = ("container.cpu", "container.memory", "container.network_rx", "container.network_tx", "container.gpu", "container.gpu_memory")
    series: dict[str, list[dict[str, Any]]] = {}
    for metric in metrics:
        query = select(MetricSample).where(
            MetricSample.exporter_id == row.exporter_id,
            MetricSample.metric == metric,
            MetricSample.labels["container_external_id"].as_string() == row.external_id,
        )
        if start:
            query = query.where(MetricSample.timestamp >= start)
        if end:
            query = query.where(MetricSample.timestamp <= end)
        points = list(db.scalars(query.order_by(MetricSample.timestamp.desc()).limit(limit)))
        points.reverse()
        series[metric.removeprefix("container.")] = [
            {"timestamp": point.timestamp, "value": point.value, "unit": point.unit} for point in points
        ]
    return {"container_id": row.id, "series": series}


def send_container_command(exporter: Exporter, row: ContainerRecord, action: str, parameters: dict[str, Any] | None = None) -> None:
    base_url = (exporter.metadata_json or {}).get("api_url")
    if not base_url:
        raise HTTPException(status_code=503, detail="Exporter does not have a configured control API")
    parsed = urlparse(base_url)
    configured_host = exporter.host.split(":")[0].strip("[]").lower()
    if not parsed.hostname or parsed.hostname.lower() != configured_host:
        raise HTTPException(status_code=400, detail="Exporter control URL must match its registered host")
    if parsed.scheme != "https" and parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise HTTPException(status_code=400, detail="Exporter control API must use HTTPS")
    secret = os.getenv("ACTION_SIGNING_SECRET", "")
    if len(secret) < 32:
        raise HTTPException(status_code=503, detail="Container action signing is not configured")
    body = {"action": action, **(parameters or {})}
    timestamp = str(int(utc_now().timestamp()))
    body_text = json.dumps(body, separators=(",", ":"), sort_keys=True)
    signature = hmac.new(secret.encode(), f"{timestamp}.{body_text}".encode(), hashlib.sha256).hexdigest()
    try:
        response = httpx.post(
            f"{base_url.rstrip('/')}/api/v1/containers/{quote(row.external_id, safe='')}/actions",
            content=body_text,
            headers={"Content-Type": "application/json", "X-Action-Timestamp": timestamp, "X-Action-Signature": signature, "X-Exporter-Id": str(exporter.id)},
            timeout=5.0,
        )
        response.raise_for_status()
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="Exporter container action failed") from exc


@app.post("/api/v1/containers/{container_id}/actions")
def container_action(container_id: int, payload: ContainerActionRequest, db: DbSession, user: AuthedUser) -> dict[str, Any]:
    row = db.get(ContainerRecord, container_id)
    if not row:
        raise HTTPException(status_code=404, detail="Container not found")
    action_row = ContainerAction(container_id=row.id, user_id=user.id, action=payload.action)
    db.add(action_row)
    db.flush()
    exporter = db.get(Exporter, row.exporter_id)
    try:
        send_container_command(exporter, row, payload.action)
        action_row.status = "succeeded"
        action_row.completed_at = utc_now()
    except HTTPException as exc:
        action_row.status, action_row.error, action_row.completed_at = "failed", str(exc.detail), utc_now()
        db.commit()
        raise
    db.commit()
    return {"id": action_row.id, "status": action_row.status, "action": action_row.action}


@app.patch("/api/v1/containers/{container_id}/restart-policy")
def container_restart_policy(container_id: int, payload: RestartPolicyRequest, db: DbSession, user: AuthedUser) -> dict[str, Any]:
    row = db.get(ContainerRecord, container_id)
    if not row:
        raise HTTPException(status_code=404, detail="Container not found")
    exporter = db.get(Exporter, row.exporter_id)
    send_container_command(exporter, row, "restart-policy", {"restart_policy": payload.restart_policy})
    row.restart_policy = payload.restart_policy
    db.commit()
    return {"id": row.id, "restart_policy": row.restart_policy}


@app.get("/api/v1/http-metrics/summary")
def http_summary(db: DbSession, user: AuthedUser, project_id: int, start: datetime | None = None, end: datetime | None = None) -> dict[str, Any]:
    query = select(HttpMetricSample).where(HttpMetricSample.project_id == project_id)
    if start:
        query = query.where(HttpMetricSample.timestamp >= start)
    if end:
        query = query.where(HttpMetricSample.timestamp <= end)
    rows = list(db.scalars(query))
    total = sum(row.request_count for row in rows)
    errors = sum(row.request_count for row in rows if row.status_code >= 500)
    counts: dict[str, int] = {}
    for row in rows:
        key = f"{row.status_code // 100}xx"
        counts[key] = counts.get(key, 0) + row.request_count
    latency_samples = [row.latency_p95_ms for row in rows if row.latency_p95_ms is not None]
    avg_latency = sum(row.latency_sum_ms for row in rows) / total if total else None
    return {"total_requests": total, "requests_per_second": total / max(((end or utc_now()) - (start or utc_now() - timedelta(hours=1))).total_seconds(), 1), "error_count": errors, "error_rate": errors / total if total else None, "average_latency_ms": avg_latency, "p95_latency_ms": max(latency_samples) if latency_samples else None, "status_codes": counts}


@app.get("/api/v1/http-metrics/endpoints")
def http_endpoints(db: DbSession, user: AuthedUser, project_id: int, start: datetime | None = None, end: datetime | None = None) -> list[dict[str, Any]]:
    query = select(HttpMetricSample).where(HttpMetricSample.project_id == project_id)
    if start:
        query = query.where(HttpMetricSample.timestamp >= start)
    if end:
        query = query.where(HttpMetricSample.timestamp <= end)
    aggregate: dict[tuple[str, str], dict[str, Any]] = {}
    for row in db.scalars(query):
        item = aggregate.setdefault((row.method, row.endpoint), {"method": row.method, "path": row.endpoint, "requests": 0, "status_codes": {}, "latency_sum": 0.0, "p95_values": []})
        item["requests"] += row.request_count
        item["latency_sum"] += row.latency_sum_ms
        if row.latency_p95_ms is not None:
            item["p95_values"].append(row.latency_p95_ms)
        code = str(row.status_code)
        item["status_codes"][code] = item["status_codes"].get(code, 0) + row.request_count
    return [{"method": value["method"], "path": value["path"], "requests": value["requests"], "average_latency_ms": value["latency_sum"] / value["requests"] if value["requests"] else None, "p95_latency_ms": max(value["p95_values"]) if value["p95_values"] else None, "status_codes": value["status_codes"]} for value in aggregate.values()]


@app.get("/api/v1/http-metrics/series")
def http_series(
    db: DbSession, user: AuthedUser, project_id: int,
    start: datetime | None = None, end: datetime | None = None,
    endpoint: str | None = None, limit: int = Query(default=500, ge=1, le=5000),
) -> list[dict[str, Any]]:
    query = select(HttpMetricSample).where(HttpMetricSample.project_id == project_id)
    if start:
        query = query.where(HttpMetricSample.timestamp >= start)
    if end:
        query = query.where(HttpMetricSample.timestamp <= end)
    if endpoint:
        query = query.where(HttpMetricSample.endpoint == endpoint)
    rows = list(db.scalars(query.order_by(HttpMetricSample.timestamp.desc()).limit(limit)))
    rows.reverse()
    return [{
        "timestamp": row.timestamp, "endpoint": row.endpoint, "method": row.method,
        "status_code": row.status_code, "request_count": row.request_count,
        "latency_sum_ms": row.latency_sum_ms, "latency_p95_ms": row.latency_p95_ms,
    } for row in rows]


@app.get("/api/v1/alerts")
def alerts(db: DbSession, user: AuthedUser, state: str | None = None) -> list[dict[str, Any]]:
    query = select(AlertInstance)
    if state:
        query = query.where(AlertInstance.state == state)
    return [{"id": row.id, "severity": row.severity, "title": row.title, "target": row.target, "state": row.state, "current_value": row.current_value, "opened_at": row.opened_at, "acknowledged_at": row.acknowledged_at} for row in db.scalars(query.order_by(AlertInstance.opened_at.desc()))]


@app.post("/api/v1/alerts/rules", status_code=201)
def create_alert_rule(payload: AlertRuleCreate, db: DbSession, user: AuthedUser) -> dict[str, Any]:
    row = AlertRule(**payload.model_dump())
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": row.id, **payload.model_dump()}


@app.get("/api/v1/alerts/rules")
def alert_rules(db: DbSession, user: AuthedUser) -> list[dict[str, Any]]:
    return [{"id": row.id, "project_id": row.project_id, "name": row.name, "metric": row.metric, "operator": row.operator, "warning_threshold": row.warning_threshold, "critical_threshold": row.critical_threshold, "evaluation_window_seconds": row.evaluation_window_seconds, "consecutive_failures": row.consecutive_failures, "enabled": row.enabled} for row in db.scalars(select(AlertRule))]


@app.patch("/api/v1/alerts/rules/{rule_id}")
def update_alert_rule(rule_id: int, payload: AlertRuleCreate, db: DbSession, user: AuthedUser) -> dict[str, Any]:
    row = db.get(AlertRule, rule_id)
    if not row:
        raise HTTPException(status_code=404, detail="Alert rule not found")
    for key, value in payload.model_dump().items():
        setattr(row, key, value)
    db.commit()
    db.refresh(row)
    return {"id": row.id, **payload.model_dump()}


@app.delete("/api/v1/alerts/rules/{rule_id}", status_code=204)
def delete_alert_rule(rule_id: int, db: DbSession, user: AuthedUser) -> Response:
    row = db.get(AlertRule, rule_id)
    if not row:
        raise HTTPException(status_code=404, detail="Alert rule not found")
    db.delete(row)
    db.commit()
    return Response(status_code=204)


@app.post("/api/v1/alerts/{alert_id}/acknowledge")
def acknowledge_alert(alert_id: int, db: DbSession, user: AuthedUser) -> dict[str, Any]:
    row = db.get(AlertInstance, alert_id)
    if not row:
        raise HTTPException(status_code=404, detail="Alert not found")
    row.state = "Acknowledged"
    row.acknowledged_by = user.id
    row.acknowledged_at = utc_now()
    db.commit()
    return {"id": row.id, "state": row.state, "acknowledged_at": row.acknowledged_at}


@app.get("/api/v1/settings")
def get_settings(db: DbSession, user: AuthedUser) -> dict[str, Any]:
    row = db.scalar(select(UserSetting).where(UserSetting.user_id == user.id))
    if not row:
        row = UserSetting(user_id=user.id)
        db.add(row)
        db.commit()
        db.refresh(row)
    return {"locale": row.locale, "menu_order": row.menu_order, "collection_interval_seconds": row.collection_interval_seconds, "metric_retention_days": row.metric_retention_days, "log_retention_days": row.log_retention_days}


@app.patch("/api/v1/settings")
def update_settings(payload: SettingsUpdate, db: DbSession, user: AuthedUser) -> dict[str, Any]:
    row = db.scalar(select(UserSetting).where(UserSetting.user_id == user.id))
    if not row:
        row = UserSetting(user_id=user.id)
        db.add(row)
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(row, key, value)
    db.commit()
    db.refresh(row)
    return {"locale": row.locale, "menu_order": row.menu_order, "collection_interval_seconds": row.collection_interval_seconds, "metric_retention_days": row.metric_retention_days, "log_retention_days": row.log_retention_days}
