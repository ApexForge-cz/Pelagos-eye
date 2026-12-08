"""Database repositories for PostGIS storage stats, operator audit logs, and scheduled jobs."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, Protocol
from uuid import UUID, uuid4

from sqlalchemy import desc, func, or_, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from oceanscope_api.core.errors import DatabaseUnavailableError
from oceanscope_api.ops.models import OperatorAuditLog, ScheduledSyncJob

AuditOutcome = Literal["succeeded", "failed", "denied"]
JobStatus = Literal["idle", "running", "succeeded", "failed"]


@dataclass(frozen=True, slots=True)
class TableStorageStat:
    table_name: str
    display_name: str
    row_count: int
    total_bytes: int | None


@dataclass(frozen=True, slots=True)
class AuditLogEntry:
    id: UUID
    occurred_at: datetime
    actor_identity: str
    auth_scheme: str
    action: str
    resource_type: str
    resource_id: str | None
    outcome: AuditOutcome
    http_method: str
    path: str
    summary: str
    details: dict[str, Any]
    client_host: str | None
    correlation_id: str | None


@dataclass(frozen=True, slots=True)
class NewAuditLogCommand:
    actor_identity: str
    auth_scheme: str
    action: str
    resource_type: str
    resource_id: str | None
    outcome: AuditOutcome
    http_method: str
    path: str
    summary: str
    details: dict[str, Any]
    client_host: str | None
    correlation_id: str | None


@dataclass(frozen=True, slots=True)
class ScheduledJobRecord:
    job_key: str
    display_name: str
    source_slug: str
    description: str
    enabled: bool
    interval_minutes: int
    min_interval_minutes: int
    last_run_at: datetime | None
    next_run_at: datetime | None
    last_status: JobStatus
    last_duration_seconds: float | None
    last_summary: str | None
    last_error: str | None
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class DefaultJobSpec:
    job_key: str
    display_name: str
    source_slug: str
    description: str
    interval_minutes: int
    min_interval_minutes: int


DEFAULT_SCHEDULED_JOBS: tuple[DefaultJobSpec, ...] = (
    DefaultJobSpec(
        job_key="usgs_earthquakes_day",
        display_name="USGS 24h 全球地震自动入库",
        source_slug="usgs-earthquakes",
        description="定时拉取官方 USGS 24 小时全球地震 GeoJSON 并写入 PostGIS 与溯源记录。",
        interval_minutes=15,
        min_interval_minutes=5,
    ),
    DefaultJobSpec(
        job_key="open_meteo_marine_ref",
        display_name="Open-Meteo 芬兰湾参考海况入库",
        source_slug="open-meteo-marine",
        description="定时同步芬兰湾参考点 (59.95°N, 25.00°E) 24 小时海洋波浪与海况数值预报。",
        interval_minutes=60,
        min_interval_minutes=15,
    ),
    DefaultJobSpec(
        job_key="gdacs_hazards_warm",
        display_name="GDACS 热带气旋与多灾预警保鲜",
        source_slug="gdacs-hazards",
        description="定期刷新联合国/欧盟 GDACS 全球热带气旋、洪水与海啸多灾预警缓存。",
        interval_minutes=30,
        min_interval_minutes=10,
    ),
    DefaultJobSpec(
        job_key="celestrak_orbits_warm",
        display_name="CelesTrak 空间站与海洋卫星星历保鲜",
        source_slug="celestrak-gp",
        description="定期拉取 CelesTrak 官方 GP 轨道星历, 刷新空间站与海洋遥感卫星过境预测.",
        interval_minutes=120,
        min_interval_minutes=30,
    ),
)

# Static allow-list of core OceanScope tables for storage telemetry (never from user input).
ALLOWLISTED_STORAGE_TABLES: tuple[tuple[str, str], ...] = (
    ("data_source", "官方数据源目录 (data_source)"),
    ("source_version", "数据源版本记录 (source_version)"),
    ("ingestion_run", "入库作业记录 (ingestion_run)"),
    ("quality_issue", "数据质量问题 (quality_issue)"),
    ("port_source_record", "全球公开港口 (port_source_record)"),
    ("earthquake_event", "USGS 地震事件 (earthquake_event)"),
    ("marine_forecast_point", "海洋预报网格点 (marine_forecast_point)"),
    ("historical_ais_position", "历史 AIS 轨迹点 (historical_ais_position)"),
    ("risk_indicator_review", "风险告警复核记录 (risk_indicator_review)"),
    ("maritime_geofence", "自定义电子围栏 (maritime_geofence)"),
    ("operator_audit_log", "后台操作审计日志 (operator_audit_log)"),
    ("scheduled_sync_job", "定时采集任务表 (scheduled_sync_job)"),
)


class OpsRepository(Protocol):
    def get_table_storage_stats(self) -> tuple[TableStorageStat, ...]: ...

    def append_audit_log(self, command: NewAuditLogCommand) -> AuditLogEntry: ...

    def list_audit_logs(
        self,
        *,
        action: str | None = None,
        outcome: AuditOutcome | None = None,
        resource_type: str | None = None,
        search: str | None = None,
        limit: int = 50,
    ) -> tuple[tuple[AuditLogEntry, ...], int]: ...

    def count_audit_logs_last_24h(self) -> tuple[int, int]: ...

    def ensure_default_jobs(self) -> None: ...

    def list_jobs(self) -> tuple[ScheduledJobRecord, ...]: ...

    def get_job(self, job_key: str) -> ScheduledJobRecord | None: ...

    def update_job_config(
        self,
        job_key: str,
        *,
        enabled: bool | None = None,
        interval_minutes: int | None = None,
    ) -> ScheduledJobRecord | None: ...

    def mark_job_running(self, job_key: str, started_at: datetime) -> ScheduledJobRecord | None: ...

    def record_job_result(
        self,
        job_key: str,
        *,
        status: Literal["succeeded", "failed"],
        finished_at: datetime,
        duration_seconds: float,
        summary: str | None,
        error_message: str | None,
    ) -> ScheduledJobRecord | None: ...


def _to_audit_entry(row: OperatorAuditLog) -> AuditLogEntry:
    outcome_val: AuditOutcome = (
        row.outcome if row.outcome in ("succeeded", "failed", "denied") else "succeeded"  # type: ignore[assignment]
    )
    return AuditLogEntry(
        id=row.id,
        occurred_at=row.occurred_at,
        actor_identity=row.actor_identity,
        auth_scheme=row.auth_scheme,
        action=row.action,
        resource_type=row.resource_type,
        resource_id=row.resource_id,
        outcome=outcome_val,
        http_method=row.http_method,
        path=row.path,
        summary=row.summary,
        details=dict(row.details_json or {}),
        client_host=row.client_host,
        correlation_id=row.correlation_id,
    )


def _to_job_record(row: ScheduledSyncJob) -> ScheduledJobRecord:
    status_val: JobStatus = (
        row.last_status if row.last_status in ("idle", "running", "succeeded", "failed") else "idle"  # type: ignore[assignment]
    )
    return ScheduledJobRecord(
        job_key=row.job_key,
        display_name=row.display_name,
        source_slug=row.source_slug,
        description=row.description,
        enabled=row.enabled,
        interval_minutes=row.interval_minutes,
        min_interval_minutes=row.min_interval_minutes,
        last_run_at=row.last_run_at,
        next_run_at=row.next_run_at,
        last_status=status_val,
        last_duration_seconds=row.last_duration_seconds,
        last_summary=row.last_summary,
        last_error=row.last_error,
        updated_at=row.updated_at,
    )


class SqlAlchemyOpsRepository:
    """PostgreSQL/PostGIS repository backing the Ops & Governance console."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def get_table_storage_stats(self) -> tuple[TableStorageStat, ...]:
        dialect_name = self._session.bind.dialect.name if self._session.bind is not None else ""
        stats: list[TableStorageStat] = []
        for table_name, display_name in ALLOWLISTED_STORAGE_TABLES:
            try:
                with self._session.begin_nested():
                    count_raw = self._session.execute(
                        text(f'SELECT COUNT(*) FROM "{table_name}"')
                    ).scalar_one()
                    total_bytes: int | None = None
                    if dialect_name == "postgresql":
                        size_raw = self._session.execute(
                            text("SELECT pg_total_relation_size(:tbl)"),
                            {"tbl": table_name},
                        ).scalar_one_or_none()
                        if size_raw is not None:
                            total_bytes = int(size_raw)
                    stats.append(
                        TableStorageStat(
                            table_name=table_name,
                            display_name=display_name,
                            row_count=int(count_raw),
                            total_bytes=total_bytes,
                        )
                    )
            except SQLAlchemyError:
                # Table may not exist yet if a migration has not run; skip safely.
                continue
        return tuple(stats)

    def append_audit_log(self, command: NewAuditLogCommand) -> AuditLogEntry:
        row = OperatorAuditLog(
            id=uuid4(),
            occurred_at=datetime.now(UTC),
            actor_identity=command.actor_identity[:120],
            auth_scheme=command.auth_scheme[:40],
            action=command.action[:80],
            resource_type=command.resource_type[:60],
            resource_id=command.resource_id[:120] if command.resource_id else None,
            outcome=command.outcome,
            http_method=command.http_method[:10],
            path=command.path[:200],
            summary=command.summary[:400],
            details_json=command.details,
            client_host=command.client_host[:100] if command.client_host else None,
            correlation_id=command.correlation_id[:64] if command.correlation_id else None,
        )
        try:
            self._session.add(row)
            self._session.commit()
            self._session.refresh(row)
            return _to_audit_entry(row)
        except SQLAlchemyError as error:
            self._session.rollback()
            raise DatabaseUnavailableError("failed to record operator audit log") from error

    def list_audit_logs(
        self,
        *,
        action: str | None = None,
        outcome: AuditOutcome | None = None,
        resource_type: str | None = None,
        search: str | None = None,
        limit: int = 50,
    ) -> tuple[tuple[AuditLogEntry, ...], int]:
        try:
            filters = []
            if action:
                filters.append(OperatorAuditLog.action == action.strip())
            if outcome:
                filters.append(OperatorAuditLog.outcome == outcome)
            if resource_type:
                filters.append(OperatorAuditLog.resource_type == resource_type.strip())
            if search and search.strip():
                pattern = f"%{search.strip()}%"
                filters.append(
                    or_(
                        OperatorAuditLog.summary.ilike(pattern),
                        OperatorAuditLog.action.ilike(pattern),
                        OperatorAuditLog.actor_identity.ilike(pattern),
                        OperatorAuditLog.resource_id.ilike(pattern),
                    )
                )

            count_stmt = select(func.count(OperatorAuditLog.id)).where(*filters)
            total = int(self._session.execute(count_stmt).scalar_one())

            rows_stmt = (
                select(OperatorAuditLog)
                .where(*filters)
                .order_by(desc(OperatorAuditLog.occurred_at))
                .limit(limit)
            )
            rows = self._session.execute(rows_stmt).scalars().all()
            return tuple(_to_audit_entry(row) for row in rows), total
        except SQLAlchemyError as error:
            raise DatabaseUnavailableError("failed to query operator audit logs") from error

    def count_audit_logs_last_24h(self) -> tuple[int, int]:
        cutoff = datetime.now(UTC) - timedelta(hours=24)
        try:
            with self._session.begin_nested():
                total = int(
                    self._session.execute(
                        select(func.count(OperatorAuditLog.id)).where(
                            OperatorAuditLog.occurred_at >= cutoff
                        )
                    ).scalar_one()
                )
                denied_or_failed = int(
                    self._session.execute(
                        select(func.count(OperatorAuditLog.id)).where(
                            OperatorAuditLog.occurred_at >= cutoff,
                            OperatorAuditLog.outcome.in_(("failed", "denied")),
                        )
                    ).scalar_one()
                )
                return total, denied_or_failed
        except SQLAlchemyError:
            return 0, 0

    def ensure_default_jobs(self) -> None:
        now = datetime.now(UTC)
        try:
            existing_keys = set(
                self._session.execute(select(ScheduledSyncJob.job_key)).scalars().all()
            )
            created = False
            for spec in DEFAULT_SCHEDULED_JOBS:
                if spec.job_key in existing_keys:
                    continue
                self._session.add(
                    ScheduledSyncJob(
                        job_key=spec.job_key,
                        display_name=spec.display_name,
                        source_slug=spec.source_slug,
                        description=spec.description,
                        enabled=False,
                        interval_minutes=spec.interval_minutes,
                        min_interval_minutes=spec.min_interval_minutes,
                        last_status="idle",
                        updated_at=now,
                    )
                )
                created = True
            if created:
                self._session.commit()
        except SQLAlchemyError as error:
            self._session.rollback()
            raise DatabaseUnavailableError("failed to initialize scheduled sync jobs") from error

    def list_jobs(self) -> tuple[ScheduledJobRecord, ...]:
        self.ensure_default_jobs()
        try:
            rows = (
                self._session.execute(
                    select(ScheduledSyncJob).order_by(ScheduledSyncJob.job_key.asc())
                )
                .scalars()
                .all()
            )
            return tuple(_to_job_record(row) for row in rows)
        except SQLAlchemyError as error:
            raise DatabaseUnavailableError("failed to list scheduled sync jobs") from error

    def get_job(self, job_key: str) -> ScheduledJobRecord | None:
        self.ensure_default_jobs()
        try:
            row = self._session.get(ScheduledSyncJob, job_key)
            return _to_job_record(row) if row is not None else None
        except SQLAlchemyError as error:
            raise DatabaseUnavailableError("failed to fetch scheduled sync job") from error

    def update_job_config(
        self,
        job_key: str,
        *,
        enabled: bool | None = None,
        interval_minutes: int | None = None,
    ) -> ScheduledJobRecord | None:
        self.ensure_default_jobs()
        try:
            row = self._session.get(ScheduledSyncJob, job_key)
            if row is None:
                return None
            now = datetime.now(UTC)
            if interval_minutes is not None:
                row.interval_minutes = interval_minutes
            if enabled is not None:
                row.enabled = enabled
            if row.enabled:
                base = row.last_run_at or now
                next_due = base + timedelta(minutes=row.interval_minutes)
                row.next_run_at = next_due if next_due > now else now + timedelta(seconds=30)
            else:
                row.next_run_at = None
            row.updated_at = now
            self._session.commit()
            self._session.refresh(row)
            return _to_job_record(row)
        except SQLAlchemyError as error:
            self._session.rollback()
            raise DatabaseUnavailableError("failed to update scheduled sync job") from error

    def mark_job_running(self, job_key: str, started_at: datetime) -> ScheduledJobRecord | None:
        try:
            row = self._session.get(ScheduledSyncJob, job_key)
            if row is None:
                return None
            row.last_status = "running"
            row.updated_at = started_at
            self._session.commit()
            self._session.refresh(row)
            return _to_job_record(row)
        except SQLAlchemyError as error:
            self._session.rollback()
            raise DatabaseUnavailableError("failed to mark scheduled job running") from error

    def record_job_result(
        self,
        job_key: str,
        *,
        status: Literal["succeeded", "failed"],
        finished_at: datetime,
        duration_seconds: float,
        summary: str | None,
        error_message: str | None,
    ) -> ScheduledJobRecord | None:
        try:
            row = self._session.get(ScheduledSyncJob, job_key)
            if row is None:
                return None
            row.last_run_at = finished_at
            row.last_status = status
            row.last_duration_seconds = round(max(0.0, duration_seconds), 3)
            row.last_summary = summary[:400] if summary else None
            row.last_error = error_message[:400] if error_message else None
            row.next_run_at = (
                finished_at + timedelta(minutes=row.interval_minutes) if row.enabled else None
            )
            row.updated_at = finished_at
            self._session.commit()
            self._session.refresh(row)
            return _to_job_record(row)
        except SQLAlchemyError as error:
            self._session.rollback()
            raise DatabaseUnavailableError("failed to persist scheduled job result") from error


def record_audit_safe(session: Session | None, command: NewAuditLogCommand) -> None:
    """Best-effort audit log insert using a SAVEPOINT so stub/unmigrated tests never crash."""
    if not isinstance(session, Session):
        return
    try:
        with session.begin_nested():
            row = OperatorAuditLog(
                id=uuid4(),
                occurred_at=datetime.now(UTC),
                actor_identity=command.actor_identity[:120],
                auth_scheme=command.auth_scheme[:40],
                action=command.action[:80],
                resource_type=command.resource_type[:60],
                resource_id=command.resource_id[:120] if command.resource_id else None,
                outcome=command.outcome,
                http_method=command.http_method[:10],
                path=command.path[:200],
                summary=command.summary[:400],
                details_json=command.details,
                client_host=command.client_host[:100] if command.client_host else None,
                correlation_id=command.correlation_id[:64] if command.correlation_id else None,
            )
            session.add(row)
        session.commit()
    except SQLAlchemyError:
        session.rollback()
