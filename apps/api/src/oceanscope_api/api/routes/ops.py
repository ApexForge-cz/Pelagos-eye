"""Thin FastAPI routes for the OceanScope Operations & Governance console (/ops/*)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from oceanscope_api import __version__
from oceanscope_api.api.routes.risk import ReviewStateResponse, get_risk_engine_service
from oceanscope_api.core.auth import OperatorPrincipal, require_operator_access
from oceanscope_api.core.errors import (
    DatabaseUnavailableError,
    ForbiddenError,
    UnauthorizedError,
)
from oceanscope_api.core.settings import Settings, get_settings
from oceanscope_api.db.session import database_is_available, get_engine, get_session
from oceanscope_api.live_ais.gateway import LiveAisGateway
from oceanscope_api.ops.cache_manager import inspect_provider_caches, inspect_redis_status
from oceanscope_api.ops.repository import (
    AuditOutcome,
    JobStatus,
    NewAuditLogCommand,
    SqlAlchemyOpsRepository,
    record_audit_safe,
)
from oceanscope_api.ops.service import (
    _PROCESS_STARTED_AT,
    BatchReviewItemInput,
    OpsService,
)
from oceanscope_api.risk.engine import ReviewStatus, RiskEngineService

router = APIRouter(prefix="/ops", tags=["ops"])


def _resolve_settings(request: Request) -> Settings:
    raw = getattr(request.app.state, "settings", None)
    return raw if isinstance(raw, Settings) else get_settings()


def _client_host(request: Request) -> str | None:
    return request.client.host if request.client is not None else None


def _correlation_id(request: Request) -> str | None:
    return request.headers.get("x-correlation-id") or getattr(request.state, "correlation_id", None)


def get_optional_session() -> Iterator[Session | None]:
    try:
        engine = get_engine()
    except DatabaseUnavailableError:
        yield None
        return
    try:
        with Session(engine) as session:
            yield session
    except Exception:
        yield None


def get_ops_service(
    request: Request,
    session: Annotated[Session, Depends(get_session)],
) -> OpsService:
    return OpsService(
        SqlAlchemyOpsRepository(session),
        settings=_resolve_settings(request),
        session=session,
    )


class AuthStatusResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    environment: Literal["development", "test", "production"]
    token_configured: bool
    auth_required: bool
    authorized: bool
    identity: str | None
    auth_scheme: str | None
    detail: str


class TableStorageStatResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    table_name: str
    display_name: str
    row_count: int
    total_bytes: int | None


class RedisStatusResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    state: Literal["LIVE", "OFFLINE"]
    configured: bool
    db_size: int | None
    oceanscope_keys: int | None
    used_memory_bytes: int | None
    used_memory_human: str | None
    uptime_seconds: int | None
    detail: str


class ProviderCacheStatusResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    module: str
    display_name: str
    cached_entries: int
    last_retrieved_at: datetime | None
    age_seconds: int | None


class OpsOverviewResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    generated_at: datetime
    service: str
    version: str
    environment: str
    uptime_seconds: int
    token_configured: bool
    rate_limit_enabled: bool
    rate_limit_per_minute: int
    database_state: Literal["LIVE", "OFFLINE"]
    table_stats: list[TableStorageStatResponse]
    total_stored_rows: int
    total_database_bytes: int | None
    redis: RedisStatusResponse
    provider_caches: list[ProviderCacheStatusResponse]
    total_memory_cache_entries: int
    scheduled_jobs_total: int
    scheduled_jobs_enabled: int
    audit_events_24h: int
    audit_failures_24h: int
    live_ais_worker_configured: bool
    live_ais_active_clients: int


class ClearCacheRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scope: str = Field(default="all", min_length=1, max_length=60)


class ClearCacheResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    scope: str
    cleared_memory_entries: int
    cleared_redis_keys: int
    affected_modules: list[str]
    cleared_at: datetime


class RefreshExecutionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    target: str
    source_slug: str
    status: Literal["succeeded"]
    duration_seconds: float
    records_observed: int
    summary: str
    executed_at: datetime


class ScheduledJobResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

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


class ScheduledJobListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    jobs: list[ScheduledJobResponse]


class UpdateScheduledJobRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool | None = None
    interval_minutes: int | None = Field(default=None, ge=5, le=1440)


class BatchReviewItemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    indicator_id: str = Field(min_length=1, max_length=64)
    rule_id: str = Field(min_length=1, max_length=80)


class BatchReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[BatchReviewItemRequest] = Field(min_length=1, max_length=100)
    review_status: ReviewStatus
    review_note: str | None = Field(default=None, max_length=500)
    reviewed_by: str | None = Field(default=None, max_length=100)


class BatchReviewResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    updated_count: int
    review_status: ReviewStatus
    items: list[ReviewStateResponse]


class AuditLogEntryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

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


class AuditLogListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    total_matching: int
    limit: int
    entries: list[AuditLogEntryResponse]


@router.get("/auth/status", response_model=AuthStatusResponse)
def ops_auth_status(request: Request) -> AuthStatusResponse:
    """Report non-sensitive operator auth mode and whether the current caller is authorized."""
    settings = _resolve_settings(request)
    token_configured = settings.operator_token is not None
    auth_required = token_configured or settings.environment == "production"
    try:
        principal = require_operator_access(request)
        return AuthStatusResponse(
            environment=settings.environment,
            token_configured=token_configured,
            auth_required=auth_required,
            authorized=True,
            identity=principal.identity,
            auth_scheme=principal.auth_scheme,
            detail=(
                "Operator token verified."
                if principal.authenticated
                else "Local development loopback operator mode active (no token configured)."
            ),
        )
    except (UnauthorizedError, ForbiddenError) as error:
        return AuthStatusResponse(
            environment=settings.environment,
            token_configured=token_configured,
            auth_required=auth_required,
            authorized=False,
            identity=None,
            auth_scheme=None,
            detail=str(error),
        )


@router.post("/auth/verify", response_model=AuthStatusResponse)
def ops_auth_verify(
    request: Request,
    session: Annotated[Session | None, Depends(get_optional_session)],
) -> AuthStatusResponse:
    """Verify operator credentials and record an audit log entry for success or denial."""
    settings = _resolve_settings(request)
    token_configured = settings.operator_token is not None
    auth_required = token_configured or settings.environment == "production"
    try:
        principal = require_operator_access(request)
    except (UnauthorizedError, ForbiddenError) as error:
        err_text = str(error)
        record_audit_safe(
            session,
            NewAuditLogCommand(
                actor_identity="anonymous",
                auth_scheme="rejected",
                action="auth.verify",
                resource_type="auth",
                resource_id=None,
                outcome="denied",
                http_method=request.method,
                path=request.url.path,
                summary=f"后台令牌校验被拒绝: {err_text}",
                details={"reason": err_text},
                client_host=_client_host(request),
                correlation_id=_correlation_id(request),
            ),
        )
        raise

    record_audit_safe(
        session,
        NewAuditLogCommand(
            actor_identity=principal.identity,
            auth_scheme=principal.auth_scheme,
            action="auth.verify",
            resource_type="auth",
            resource_id=None,
            outcome="succeeded",
            http_method=request.method,
            path=request.url.path,
            summary=f"后台操作员会话校验通过 ({principal.auth_scheme})",
            details={"authenticated": principal.authenticated},
            client_host=_client_host(request),
            correlation_id=_correlation_id(request),
        ),
    )
    return AuthStatusResponse(
        environment=settings.environment,
        token_configured=token_configured,
        auth_required=auth_required,
        authorized=True,
        identity=principal.identity,
        auth_scheme=principal.auth_scheme,
        detail=(
            "Operator token verified."
            if principal.authenticated
            else "Local development loopback operator mode verified."
        ),
    )


@router.get("/overview", response_model=OpsOverviewResponse)
def ops_overview(
    request: Request,
    _principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    session: Annotated[Session | None, Depends(get_optional_session)],
) -> OpsOverviewResponse:
    """Return real PostGIS storage, Redis, in-memory cache, Live AIS, and audit telemetry."""
    settings = _resolve_settings(request)
    db_live = session is not None and database_is_available()
    gateway = getattr(request.app.state, "live_ais_gateway", None)
    active_clients = gateway.client_count if isinstance(gateway, LiveAisGateway) else 0
    if session is not None and db_live:
        service = OpsService(
            SqlAlchemyOpsRepository(session),
            settings=settings,
            session=session,
        )
        snapshot = service.get_overview(
            database_live=True,
            live_ais_worker_configured=settings.pelyr_api_key is not None,
            live_ais_active_clients=active_clients,
        )
        return OpsOverviewResponse.model_validate(snapshot)

    # Graceful degraded overview when database is offline (still reports real Redis & caches).
    now = datetime.now(UTC)
    provider_caches = inspect_provider_caches(now)
    return OpsOverviewResponse(
        generated_at=now,
        service="oceanscope-api",
        version=__version__,
        environment=settings.environment,
        uptime_seconds=max(0, int((now - _PROCESS_STARTED_AT).total_seconds())),
        token_configured=settings.operator_token is not None,
        rate_limit_enabled=settings.rate_limit_enabled,
        rate_limit_per_minute=settings.rate_limit_per_minute,
        database_state="OFFLINE",
        table_stats=[],
        total_stored_rows=0,
        total_database_bytes=None,
        redis=RedisStatusResponse.model_validate(inspect_redis_status(settings)),
        provider_caches=[
            ProviderCacheStatusResponse.model_validate(item) for item in provider_caches
        ],
        total_memory_cache_entries=sum(item.cached_entries for item in provider_caches),
        scheduled_jobs_total=0,
        scheduled_jobs_enabled=0,
        audit_events_24h=0,
        audit_failures_24h=0,
        live_ais_worker_configured=settings.pelyr_api_key is not None,
        live_ais_active_clients=active_clients,
    )


@router.post("/cache/clear", response_model=ClearCacheResponse)
def ops_clear_cache(
    request: Request,
    payload: ClearCacheRequest,
    principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    service: Annotated[OpsService, Depends(get_ops_service)],
) -> ClearCacheResponse:
    """Clear targeted in-memory provider caches and/or scoped Redis `oceanscope:*` keys."""
    result = service.clear_cache_scope(
        payload.scope,
        audit_actor=principal.identity,
        auth_scheme=principal.auth_scheme,
        http_method=request.method,
        path=request.url.path,
        client_host=_client_host(request),
        correlation_id=_correlation_id(request),
    )
    return ClearCacheResponse.model_validate(result)


@router.post("/refresh/{target}", response_model=RefreshExecutionResponse)
def ops_trigger_refresh(
    request: Request,
    target: str,
    principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    service: Annotated[OpsService, Depends(get_ops_service)],
) -> RefreshExecutionResponse:
    """Trigger an authorized, cooldown-protected refresh for a real official source."""
    settings = _resolve_settings(request)
    enforce_cooldown = (
        settings.environment != "test" or request.headers.get("x-test-cooldown") == "1"
    )
    result = service.trigger_refresh(
        target,
        enforce_cooldown=enforce_cooldown,
        audit_actor=principal.identity,
        auth_scheme=principal.auth_scheme,
        http_method=request.method,
        path=request.url.path,
        client_host=_client_host(request),
        correlation_id=_correlation_id(request),
    )
    return RefreshExecutionResponse.model_validate(result)


@router.get("/jobs", response_model=ScheduledJobListResponse)
def ops_list_jobs(
    _principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    service: Annotated[OpsService, Depends(get_ops_service)],
) -> ScheduledJobListResponse:
    """List persisted periodic official-source sync jobs and their real run telemetry."""
    return ScheduledJobListResponse(
        jobs=[ScheduledJobResponse.model_validate(job) for job in service.list_jobs()]
    )


@router.patch("/jobs/{job_key}", response_model=ScheduledJobResponse)
def ops_update_job(
    request: Request,
    job_key: str,
    payload: UpdateScheduledJobRequest,
    principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    service: Annotated[OpsService, Depends(get_ops_service)],
) -> ScheduledJobResponse:
    """Enable, disable, or change the bounded sync interval of a scheduled job."""
    updated = service.update_job(
        job_key,
        enabled=payload.enabled,
        interval_minutes=payload.interval_minutes,
        audit_actor=principal.identity,
        auth_scheme=principal.auth_scheme,
        http_method=request.method,
        path=request.url.path,
        client_host=_client_host(request),
        correlation_id=_correlation_id(request),
    )
    return ScheduledJobResponse.model_validate(updated)


@router.post("/jobs/{job_key}/run", response_model=ScheduledJobResponse)
def ops_run_job_now(
    request: Request,
    job_key: str,
    principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    service: Annotated[OpsService, Depends(get_ops_service)],
) -> ScheduledJobResponse:
    """Execute one scheduled sync job immediately and record its run telemetry."""
    settings = _resolve_settings(request)
    enforce_cooldown = (
        settings.environment != "test" or request.headers.get("x-test-cooldown") == "1"
    )
    updated = service.run_job_now(
        job_key,
        audit_actor=principal.identity,
        auth_scheme=principal.auth_scheme,
        http_method=request.method,
        path=request.url.path,
        client_host=_client_host(request),
        correlation_id=_correlation_id(request),
        enforce_cooldown=enforce_cooldown,
    )
    return ScheduledJobResponse.model_validate(updated)


@router.post("/risk/reviews/batch", response_model=BatchReviewResponse)
def ops_batch_review_indicators(
    request: Request,
    payload: BatchReviewRequest,
    principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    service: Annotated[OpsService, Depends(get_ops_service)],
    risk_service: Annotated[RiskEngineService, Depends(get_risk_engine_service)],
) -> BatchReviewResponse:
    """Batch-record human review decisions for up to 100 risk indicators."""
    effective_reviewer = principal.identity if principal.authenticated else payload.reviewed_by
    result = service.batch_review_indicators(
        risk_service=risk_service,
        items=[
            BatchReviewItemInput(indicator_id=item.indicator_id, rule_id=item.rule_id)
            for item in payload.items
        ],
        review_status=payload.review_status,
        review_note=payload.review_note,
        reviewed_by=effective_reviewer,
        audit_actor=principal.identity,
        auth_scheme=principal.auth_scheme,
        http_method=request.method,
        path=request.url.path,
        client_host=_client_host(request),
        correlation_id=_correlation_id(request),
    )
    return BatchReviewResponse(
        updated_count=result.updated_count,
        review_status=result.review_status,
        items=[ReviewStateResponse.model_validate(item) for item in result.items],
    )


@router.get("/audit-logs", response_model=AuditLogListResponse)
def ops_list_audit_logs(
    _principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    service: Annotated[OpsService, Depends(get_ops_service)],
    action: Annotated[str | None, Query(min_length=1, max_length=80)] = None,
    outcome: Annotated[AuditOutcome | None, Query()] = None,
    resource_type: Annotated[str | None, Query(min_length=1, max_length=60)] = None,
    search: Annotated[str | None, Query(min_length=1, max_length=120)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> AuditLogListResponse:
    """List persisted operator audit log entries with optional filtering."""
    entries, total = service.list_audit_logs(
        action=action,
        outcome=outcome,
        resource_type=resource_type,
        search=search,
        limit=limit,
    )
    return AuditLogListResponse(
        total_matching=total,
        limit=limit,
        entries=[AuditLogEntryResponse.model_validate(entry) for entry in entries],
    )
