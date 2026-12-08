"""Business logic for Operations & Governance console: sync, jobs, storage, batch review, audit."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from sqlalchemy.orm import Session

from oceanscope_api import __version__
from oceanscope_api.core.auth import sanitize_failure_reason
from oceanscope_api.core.errors import (
    InvalidQueryError,
    RateLimitExceededError,
    ResourceNotFoundError,
    SourceDataUnavailableError,
)
from oceanscope_api.core.http import RefreshCooldown
from oceanscope_api.core.settings import Settings, get_settings
from oceanscope_api.earthquakes.artifacts import EarthquakeArtifactStore
from oceanscope_api.earthquakes.contracts import EarthquakeDataError
from oceanscope_api.earthquakes.parser import UsgsEarthquakeParser
from oceanscope_api.earthquakes.provider import UsgsEarthquakeProvider
from oceanscope_api.earthquakes.service import EarthquakeImportService
from oceanscope_api.fintraffic.service import get_fintraffic_ais_service
from oceanscope_api.hazards.eonet import get_eonet_service
from oceanscope_api.hazards.gdacs import get_gdacs_hazard_service
from oceanscope_api.ocean.artifacts import MarineForecastArtifactStore
from oceanscope_api.ocean.buoys import get_ndbc_buoy_service
from oceanscope_api.ocean.contracts import MarineDataError, MarineForecastRequest
from oceanscope_api.ocean.parser import OpenMeteoMarineParser
from oceanscope_api.ocean.provider import OpenMeteoMarineProvider
from oceanscope_api.ocean.service import MarineForecastImportService
from oceanscope_api.ocean.weather_field import get_weather_field_service
from oceanscope_api.ops.cache_manager import (
    CacheClearResult,
    ProviderCacheStatus,
    RedisStatusSnapshot,
    clear_caches,
    inspect_provider_caches,
    inspect_redis_status,
)
from oceanscope_api.ops.repository import (
    AuditLogEntry,
    AuditOutcome,
    NewAuditLogCommand,
    OpsRepository,
    ScheduledJobRecord,
    TableStorageStat,
)
from oceanscope_api.ports.contracts import PortDataError
from oceanscope_api.ports.download import HttpDownloader
from oceanscope_api.risk.engine import ReviewStatus, RiskEngineService, StoredReviewState
from oceanscope_api.space.aurora import get_aurora_service
from oceanscope_api.space.celestrak import get_satellite_service

RefreshTarget = Literal[
    "earthquakes_day",
    "earthquakes_hour",
    "marine_ref",
    "gdacs",
    "eonet",
    "buoys",
    "satellites",
    "aurora",
    "fintraffic",
    "weather_grid",
]

VALID_REFRESH_TARGETS: frozenset[str] = frozenset(
    {
        "earthquakes_day",
        "earthquakes_hour",
        "marine_ref",
        "gdacs",
        "eonet",
        "buoys",
        "satellites",
        "aurora",
        "fintraffic",
        "weather_grid",
    }
)

JOB_KEY_TO_REFRESH_TARGET: dict[str, RefreshTarget] = {
    "usgs_earthquakes_day": "earthquakes_day",
    "open_meteo_marine_ref": "marine_ref",
    "gdacs_hazards_warm": "gdacs",
    "celestrak_orbits_warm": "satellites",
}

_OPS_REFRESH_COOLDOWN = RefreshCooldown(min_interval_seconds=20.0)
_JOB_RUN_LOCKS: dict[str, threading.Lock] = {}
_JOB_RUN_LOCKS_GUARD = threading.Lock()
_PROCESS_STARTED_AT = datetime.now(UTC)


def _get_job_lock(job_key: str) -> threading.Lock:
    with _JOB_RUN_LOCKS_GUARD:
        lock = _JOB_RUN_LOCKS.get(job_key)
        if lock is None:
            lock = threading.Lock()
            _JOB_RUN_LOCKS[job_key] = lock
        return lock


@dataclass(frozen=True, slots=True)
class RefreshExecutionResult:
    target: RefreshTarget
    source_slug: str
    status: Literal["succeeded"]
    duration_seconds: float
    records_observed: int
    summary: str
    executed_at: datetime


@dataclass(frozen=True, slots=True)
class BatchReviewItemInput:
    indicator_id: str
    rule_id: str


@dataclass(frozen=True, slots=True)
class BatchReviewResult:
    updated_count: int
    review_status: ReviewStatus
    items: tuple[StoredReviewState, ...]


@dataclass(frozen=True, slots=True)
class OpsOverviewSnapshot:
    generated_at: datetime
    service: str
    version: str
    environment: str
    uptime_seconds: int
    token_configured: bool
    rate_limit_enabled: bool
    rate_limit_per_minute: int
    database_state: Literal["LIVE", "OFFLINE"]
    table_stats: tuple[TableStorageStat, ...]
    total_stored_rows: int
    total_database_bytes: int | None
    redis: RedisStatusSnapshot
    provider_caches: tuple[ProviderCacheStatus, ...]
    total_memory_cache_entries: int
    scheduled_jobs_total: int
    scheduled_jobs_enabled: int
    audit_events_24h: int
    audit_failures_24h: int
    live_ais_worker_configured: bool
    live_ais_active_clients: int


TargetExecutor = Callable[[RefreshTarget, Session | None, Path], RefreshExecutionResult]


def default_execute_refresh_target(
    target: RefreshTarget,
    session: Session | None,
    data_directory: Path,
) -> RefreshExecutionResult:
    """Execute a real official-source refresh or live-provider cache warm."""
    started = time.monotonic()
    now = datetime.now(UTC)

    if target in ("earthquakes_day", "earthquakes_hour"):
        if session is None:
            raise SourceDataUnavailableError("database session is required for earthquake import")
        feed: Literal["hour", "day"] = "hour" if target == "earthquakes_hour" else "day"
        try:
            with HttpDownloader(timeout_seconds=20.0) as downloader:
                report = EarthquakeImportService(
                    session,
                    EarthquakeArtifactStore(data_directory),
                    code_revision=f"ops-sync-{__version__}",
                ).import_feed(
                    UsgsEarthquakeProvider(downloader, feed=feed),
                    UsgsEarthquakeParser(),
                )
        except (EarthquakeDataError, PortDataError) as error:
            raise SourceDataUnavailableError(f"USGS refresh failed: {error}") from error
        duration = round(time.monotonic() - started, 3)
        return RefreshExecutionResult(
            target=target,
            source_slug="usgs-earthquakes",
            status="succeeded",
            duration_seconds=duration,
            records_observed=report.records_accepted,
            summary=(
                f"USGS ({feed}) 同步完成: 接收 {report.records_received} 条, "
                f"新增 {report.inserted}, 更新 {report.updated}, 未变 {report.unchanged}"
            ),
            executed_at=now,
        )

    if target == "marine_ref":
        if session is None:
            raise SourceDataUnavailableError("database session is required for marine import")
        request = MarineForecastRequest(latitude=59.95, longitude=25.00, forecast_hours=24)
        try:
            with HttpDownloader(timeout_seconds=20.0) as downloader:
                marine_report = MarineForecastImportService(
                    session,
                    MarineForecastArtifactStore(data_directory),
                    code_revision=f"ops-sync-{__version__}",
                ).import_forecast(
                    OpenMeteoMarineProvider(downloader),
                    OpenMeteoMarineParser(),
                    request,
                )
        except (MarineDataError, PortDataError) as error:
            raise SourceDataUnavailableError(f"Open-Meteo marine import failed: {error}") from error
        duration = round(time.monotonic() - started, 3)
        return RefreshExecutionResult(
            target=target,
            source_slug="open-meteo-marine",
            status="succeeded",
            duration_seconds=duration,
            records_observed=marine_report.records_accepted,
            summary=(
                f"Open-Meteo 参考海况 (59.95N, 25.00E) 同步完成: "
                f"入库 {marine_report.records_accepted} 条预报时次"
            ),
            executed_at=now,
        )

    if target == "gdacs":
        gdacs_snap = get_gdacs_hazard_service().get_active_hazards(force_refresh=True)
        duration = round(time.monotonic() - started, 3)
        return RefreshExecutionResult(
            target=target,
            source_slug="gdacs-hazards",
            status="succeeded",
            duration_seconds=duration,
            records_observed=gdacs_snap.total_events,
            summary=(
                f"GDACS 多灾预警已刷新: {gdacs_snap.total_events} 起预警 "
                f"(含热带气旋 {gdacs_snap.cyclone_count} 起, 状态 {gdacs_snap.source_state})"
            ),
            executed_at=now,
        )

    if target == "eonet":
        eonet_snap = get_eonet_service().get_events(force_refresh=True)
        duration = round(time.monotonic() - started, 3)
        return RefreshExecutionResult(
            target=target,
            source_slug="nasa-eonet",
            status="succeeded",
            duration_seconds=duration,
            records_observed=eonet_snap.total_events,
            summary=(
                f"NASA EONET 自然事件已刷新: {eonet_snap.total_events} 起事件 "
                f"(冰山 {eonet_snap.iceberg_count}, 状态 {eonet_snap.source_state})"
            ),
            executed_at=now,
        )

    if target == "buoys":
        buoy_snap = get_ndbc_buoy_service().get_buoys(force_refresh=True)
        duration = round(time.monotonic() - started, 3)
        return RefreshExecutionResult(
            target=target,
            source_slug="noaa-ndbc-buoys",
            status="succeeded",
            duration_seconds=duration,
            records_observed=buoy_snap.returned_stations,
            summary=(
                f"NOAA NDBC 实体浮标已刷新: 返回 {buoy_snap.returned_stations} 座实测浮标 "
                f"(状态 {buoy_snap.source_state})"
            ),
            executed_at=now,
        )

    if target == "satellites":
        sat_snap = get_satellite_service().get_satellites(force_refresh=True)
        duration = round(time.monotonic() - started, 3)
        return RefreshExecutionResult(
            target=target,
            source_slug="celestrak-gp",
            status="succeeded",
            duration_seconds=duration,
            records_observed=sat_snap.total_satellites,
            summary=(
                f"CelesTrak 卫星星历已刷新: {sat_snap.total_satellites} 颗在轨目标 "
                f"(状态 {sat_snap.source_state})"
            ),
            executed_at=now,
        )

    if target == "aurora":
        aurora_snap = get_aurora_service().get_aurora(force_refresh=True)
        duration = round(time.monotonic() - started, 3)
        return RefreshExecutionResult(
            target=target,
            source_slug="noaa-swpc-aurora",
            status="succeeded",
            duration_seconds=duration,
            records_observed=aurora_snap.total_points,
            summary=(
                f"NOAA SWPC 极光已刷新: {aurora_snap.total_points} 个网格点, "
                f"地磁级别 {aurora_snap.storm_scale} (状态 {aurora_snap.source_state})"
            ),
            executed_at=now,
        )

    if target == "fintraffic":
        ft_snap = get_fintraffic_ais_service().get_snapshot(force_refresh=True, limit=400)
        duration = round(time.monotonic() - started, 3)
        return RefreshExecutionResult(
            target=target,
            source_slug="fintraffic-ais",
            status="succeeded",
            duration_seconds=duration,
            records_observed=ft_snap.total_live_vessels,
            summary=(
                f"Fintraffic 波罗的海 AIS 已刷新: 实时在航 {ft_snap.total_live_vessels} 艘 "
                f"(状态 {ft_snap.source_state})"
            ),
            executed_at=now,
        )

    if target == "weather_grid":
        grid_snap = get_weather_field_service().get_global_grid(force_refresh=True)
        duration = round(time.monotonic() - started, 3)
        return RefreshExecutionResult(
            target=target,
            source_slug="open-meteo-global-grid",
            status="succeeded",
            duration_seconds=duration,
            records_observed=len(grid_snap.cells),
            summary=(
                f"Open-Meteo 全球气象/洋流网格已刷新: {len(grid_snap.cells)} 个格点 "
                f"(状态 {grid_snap.source_state})"
            ),
            executed_at=now,
        )

    raise InvalidQueryError(f"Unsupported refresh target: {target}")


class OpsService:
    """Orchestrates real telemetry, cache control, scheduled sync, batch review, and audit."""

    def __init__(
        self,
        repository: OpsRepository,
        *,
        settings: Settings | None = None,
        session: Session | None = None,
        target_executor: TargetExecutor | None = None,
    ) -> None:
        self._repository = repository
        self._settings = settings or get_settings()
        self._session = session
        self._execute_target = target_executor or default_execute_refresh_target

    def get_overview(
        self,
        *,
        database_live: bool,
        live_ais_worker_configured: bool,
        live_ais_active_clients: int,
    ) -> OpsOverviewSnapshot:
        now = datetime.now(UTC)
        table_stats = self._repository.get_table_storage_stats() if database_live else ()
        total_rows = sum(item.row_count for item in table_stats)
        byte_values = [item.total_bytes for item in table_stats if item.total_bytes is not None]
        total_bytes = sum(byte_values) if byte_values else None

        redis_snapshot = inspect_redis_status(self._settings)
        provider_caches = inspect_provider_caches(now)
        total_mem_entries = sum(item.cached_entries for item in provider_caches)

        jobs = self._repository.list_jobs() if database_live else ()
        enabled_jobs = sum(1 for job in jobs if job.enabled)
        audit_24h, audit_fail_24h = (
            self._repository.count_audit_logs_last_24h() if database_live else (0, 0)
        )

        return OpsOverviewSnapshot(
            generated_at=now,
            service="oceanscope-api",
            version=__version__,
            environment=self._settings.environment,
            uptime_seconds=max(0, int((now - _PROCESS_STARTED_AT).total_seconds())),
            token_configured=self._settings.operator_token is not None,
            rate_limit_enabled=self._settings.rate_limit_enabled,
            rate_limit_per_minute=self._settings.rate_limit_per_minute,
            database_state="LIVE" if database_live else "OFFLINE",
            table_stats=table_stats,
            total_stored_rows=total_rows,
            total_database_bytes=total_bytes,
            redis=redis_snapshot,
            provider_caches=provider_caches,
            total_memory_cache_entries=total_mem_entries,
            scheduled_jobs_total=len(jobs),
            scheduled_jobs_enabled=enabled_jobs,
            audit_events_24h=audit_24h,
            audit_failures_24h=audit_fail_24h,
            live_ais_worker_configured=live_ais_worker_configured,
            live_ais_active_clients=live_ais_active_clients,
        )

    def clear_cache_scope(
        self,
        scope: str,
        *,
        audit_actor: str,
        auth_scheme: str,
        http_method: str,
        path: str,
        client_host: str | None,
        correlation_id: str | None,
    ) -> CacheClearResult:
        result = clear_caches(scope, settings=self._settings)
        self.record_audit(
            NewAuditLogCommand(
                actor_identity=audit_actor,
                auth_scheme=auth_scheme,
                action="cache.clear",
                resource_type="cache",
                resource_id=result.scope,
                outcome="succeeded",
                http_method=http_method,
                path=path,
                summary=(
                    f"清理缓存范围 [{result.scope}]: 内存条目 {result.cleared_memory_entries}, "
                    f"Redis 键 {result.cleared_redis_keys}"
                ),
                details={
                    "scope": result.scope,
                    "cleared_memory_entries": result.cleared_memory_entries,
                    "cleared_redis_keys": result.cleared_redis_keys,
                    "affected_modules": list(result.affected_modules),
                },
                client_host=client_host,
                correlation_id=correlation_id,
            )
        )
        return result

    def trigger_refresh(
        self,
        target: str,
        *,
        enforce_cooldown: bool,
        audit_actor: str,
        auth_scheme: str,
        http_method: str,
        path: str,
        client_host: str | None,
        correlation_id: str | None,
    ) -> RefreshExecutionResult:
        cleaned = target.strip().lower()
        if cleaned not in VALID_REFRESH_TARGETS:
            allowed = ", ".join(sorted(VALID_REFRESH_TARGETS))
            raise InvalidQueryError(f"Unsupported refresh target '{target}'. Allowed: {allowed}")
        typed_target: RefreshTarget = cleaned  # type: ignore[assignment]

        cooldown_key = f"ops-refresh:{typed_target}"
        if enforce_cooldown and not _OPS_REFRESH_COOLDOWN.allow(cooldown_key):
            retry_after = _OPS_REFRESH_COOLDOWN.remaining_seconds(cooldown_key)
            raise RateLimitExceededError(
                f"Refresh target '{typed_target}' is cooling down; retry shortly.",
                retry_after_seconds=retry_after,
            )

        try:
            result = self._execute_target(
                typed_target,
                self._session,
                self._settings.data_directory,
            )
        except Exception as error:
            safe_msg = sanitize_failure_reason(str(error)) or "upstream source unavailable"
            self.record_audit(
                NewAuditLogCommand(
                    actor_identity=audit_actor,
                    auth_scheme=auth_scheme,
                    action="source.refresh",
                    resource_type="source",
                    resource_id=typed_target,
                    outcome="failed",
                    http_method=http_method,
                    path=path,
                    summary=f"手动刷新 [{typed_target}] 失败: {safe_msg}",
                    details={"target": typed_target, "error": safe_msg},
                    client_host=client_host,
                    correlation_id=correlation_id,
                )
            )
            if isinstance(error, (SourceDataUnavailableError, InvalidQueryError)):
                raise
            raise SourceDataUnavailableError(
                f"Refresh for '{typed_target}' failed: {safe_msg}"
            ) from error

        self.record_audit(
            NewAuditLogCommand(
                actor_identity=audit_actor,
                auth_scheme=auth_scheme,
                action="source.refresh",
                resource_type="source",
                resource_id=typed_target,
                outcome="succeeded",
                http_method=http_method,
                path=path,
                summary=result.summary,
                details={
                    "target": typed_target,
                    "source_slug": result.source_slug,
                    "records_observed": result.records_observed,
                    "duration_seconds": result.duration_seconds,
                },
                client_host=client_host,
                correlation_id=correlation_id,
            )
        )
        return result

    def list_jobs(self) -> tuple[ScheduledJobRecord, ...]:
        return self._repository.list_jobs()

    def update_job(
        self,
        job_key: str,
        *,
        enabled: bool | None,
        interval_minutes: int | None,
        audit_actor: str,
        auth_scheme: str,
        http_method: str,
        path: str,
        client_host: str | None,
        correlation_id: str | None,
    ) -> ScheduledJobRecord:
        existing = self._repository.get_job(job_key)
        if existing is None:
            raise ResourceNotFoundError(f"Scheduled job '{job_key}' was not found.")
        if interval_minutes is not None and (
            interval_minutes < existing.min_interval_minutes or interval_minutes > 1440
        ):
            raise InvalidQueryError(
                f"interval_minutes must be between {existing.min_interval_minutes} and 1440."
            )
        updated = self._repository.update_job_config(
            job_key, enabled=enabled, interval_minutes=interval_minutes
        )
        if updated is None:
            raise ResourceNotFoundError(f"Scheduled job '{job_key}' was not found.")

        self.record_audit(
            NewAuditLogCommand(
                actor_identity=audit_actor,
                auth_scheme=auth_scheme,
                action="job.update",
                resource_type="scheduled_job",
                resource_id=job_key,
                outcome="succeeded",
                http_method=http_method,
                path=path,
                summary=(
                    f"更新定时任务 [{job_key}]: "
                    f"{'已启用' if updated.enabled else '已停用'}, "
                    f"周期 {updated.interval_minutes} 分钟"
                ),
                details={
                    "enabled": updated.enabled,
                    "interval_minutes": updated.interval_minutes,
                },
                client_host=client_host,
                correlation_id=correlation_id,
            )
        )
        return updated

    def run_job_now(
        self,
        job_key: str,
        *,
        audit_actor: str,
        auth_scheme: str,
        http_method: str,
        path: str,
        client_host: str | None,
        correlation_id: str | None,
        enforce_cooldown: bool = True,
    ) -> ScheduledJobRecord:
        job = self._repository.get_job(job_key)
        if job is None:
            raise ResourceNotFoundError(f"Scheduled job '{job_key}' was not found.")
        target = JOB_KEY_TO_REFRESH_TARGET.get(job_key)
        if target is None:
            raise InvalidQueryError(f"Scheduled job '{job_key}' has no registered executor.")

        cooldown_key = f"ops-job:{job_key}"
        if enforce_cooldown and not _OPS_REFRESH_COOLDOWN.allow(cooldown_key):
            retry_after = _OPS_REFRESH_COOLDOWN.remaining_seconds(cooldown_key)
            raise RateLimitExceededError(
                f"Job '{job_key}' was triggered recently; retry shortly.",
                retry_after_seconds=retry_after,
            )

        lock = _get_job_lock(job_key)
        if not lock.acquire(blocking=False):
            raise RateLimitExceededError(
                f"Scheduled job '{job_key}' is already running.",
                retry_after_seconds=5,
            )

        started_mono = time.monotonic()
        started_at = datetime.now(UTC)
        try:
            self._repository.mark_job_running(job_key, started_at)
            result = self._execute_target(target, self._session, self._settings.data_directory)
            finished_at = datetime.now(UTC)
            duration = round(time.monotonic() - started_mono, 3)
            updated = self._repository.record_job_result(
                job_key,
                status="succeeded",
                finished_at=finished_at,
                duration_seconds=duration,
                summary=result.summary,
                error_message=None,
            )
            self.record_audit(
                NewAuditLogCommand(
                    actor_identity=audit_actor,
                    auth_scheme=auth_scheme,
                    action="job.run",
                    resource_type="scheduled_job",
                    resource_id=job_key,
                    outcome="succeeded",
                    http_method=http_method,
                    path=path,
                    summary=f"执行任务 [{job_key}] 成功: {result.summary}",
                    details={
                        "job_key": job_key,
                        "target": target,
                        "duration_seconds": duration,
                        "records_observed": result.records_observed,
                    },
                    client_host=client_host,
                    correlation_id=correlation_id,
                )
            )
            assert updated is not None
            return updated
        except Exception as error:
            finished_at = datetime.now(UTC)
            duration = round(time.monotonic() - started_mono, 3)
            safe_error = sanitize_failure_reason(str(error)) or "job execution failed"
            updated_err = self._repository.record_job_result(
                job_key,
                status="failed",
                finished_at=finished_at,
                duration_seconds=duration,
                summary=None,
                error_message=safe_error,
            )
            self.record_audit(
                NewAuditLogCommand(
                    actor_identity=audit_actor,
                    auth_scheme=auth_scheme,
                    action="job.run",
                    resource_type="scheduled_job",
                    resource_id=job_key,
                    outcome="failed",
                    http_method=http_method,
                    path=path,
                    summary=f"执行任务 [{job_key}] 失败: {safe_error}",
                    details={"job_key": job_key, "error": safe_error},
                    client_host=client_host,
                    correlation_id=correlation_id,
                )
            )
            if updated_err is not None and not isinstance(error, InvalidQueryError):
                return updated_err
            raise
        finally:
            lock.release()

    def batch_review_indicators(
        self,
        *,
        risk_service: RiskEngineService,
        items: list[BatchReviewItemInput],
        review_status: ReviewStatus,
        review_note: str | None,
        reviewed_by: str | None,
        audit_actor: str,
        auth_scheme: str,
        http_method: str,
        path: str,
        client_host: str | None,
        correlation_id: str | None,
    ) -> BatchReviewResult:
        if not items or len(items) > 100:
            raise InvalidQueryError("batch review requires between 1 and 100 indicator items")
        saved_items: list[StoredReviewState] = []
        for item in items:
            saved = risk_service.update_review(
                indicator_id=item.indicator_id,
                rule_id=item.rule_id,
                review_status=review_status,
                review_note=review_note,
                reviewed_by=reviewed_by,
            )
            saved_items.append(saved)

        self.record_audit(
            NewAuditLogCommand(
                actor_identity=audit_actor,
                auth_scheme=auth_scheme,
                action="risk.batch_review",
                resource_type="risk_indicator",
                resource_id=f"{len(saved_items)}_items",
                outcome="succeeded",
                http_method=http_method,
                path=path,
                summary=f"批量复核 {len(saved_items)} 条风险告警 -> {review_status}",
                details={
                    "count": len(saved_items),
                    "review_status": review_status,
                    "indicator_ids": [item.indicator_id for item in saved_items[:25]],
                },
                client_host=client_host,
                correlation_id=correlation_id,
            )
        )
        return BatchReviewResult(
            updated_count=len(saved_items),
            review_status=review_status,
            items=tuple(saved_items),
        )

    def record_audit(self, command: NewAuditLogCommand) -> AuditLogEntry:
        return self._repository.append_audit_log(command)

    def list_audit_logs(
        self,
        *,
        action: str | None = None,
        outcome: AuditOutcome | None = None,
        resource_type: str | None = None,
        search: str | None = None,
        limit: int = 50,
    ) -> tuple[tuple[AuditLogEntry, ...], int]:
        return self._repository.list_audit_logs(
            action=action,
            outcome=outcome,
            resource_type=resource_type,
            search=search,
            limit=limit,
        )
