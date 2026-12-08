from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from oceanscope_api import __version__
from oceanscope_api.core.auth import (
    OperatorPrincipal,
    require_operator_access,
    sanitize_failure_reason,
)
from oceanscope_api.core.errors import RateLimitExceededError, SourceDataUnavailableError
from oceanscope_api.core.http import RefreshCooldown
from oceanscope_api.core.settings import Settings, get_settings
from oceanscope_api.db.session import get_session
from oceanscope_api.earthquakes.artifacts import EarthquakeArtifactStore
from oceanscope_api.earthquakes.contracts import EarthquakeDataError
from oceanscope_api.earthquakes.parser import UsgsEarthquakeParser
from oceanscope_api.earthquakes.provider import UsgsEarthquakeProvider
from oceanscope_api.earthquakes.service import EarthquakeImportReport, EarthquakeImportService
from oceanscope_api.ops.repository import NewAuditLogCommand, record_audit_safe
from oceanscope_api.ports.contracts import PortDataError
from oceanscope_api.ports.download import HttpDownloader
from oceanscope_api.provenance.diagnostics import (
    DEFAULT_DIAGNOSTICS_LIMIT,
    MAX_DIAGNOSTICS_LIMIT,
    IngestionDiagnosticsQuery,
    IngestionDiagnosticsService,
    SqlAlchemyIngestionDiagnosticsRepository,
)
from oceanscope_api.status.repository import SqlAlchemySourceStatusRepository
from oceanscope_api.status.service import SourceStatusService

router = APIRouter(prefix="/data", tags=["data"])
_EARTHQUAKE_REFRESH_COOLDOWN = RefreshCooldown(min_interval_seconds=30.0)


def execute_earthquake_refresh(
    session: Session,
    *,
    feed: Literal["hour", "day"],
    data_directory: Path,
) -> EarthquakeImportReport:
    with HttpDownloader(timeout_seconds=20.0) as downloader:
        return EarthquakeImportService(
            session,
            EarthquakeArtifactStore(data_directory),
            code_revision=f"api-refresh-{__version__}",
        ).import_feed(
            UsgsEarthquakeProvider(downloader, feed=feed),
            UsgsEarthquakeParser(),
        )


class QualityIssueResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    code: str
    severity: Literal["info", "warning", "error"]
    record_count: int
    message: str


class IngestionRunResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID
    status: Literal["running", "succeeded", "partial", "failed"]
    source_state: Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"]
    cache_age_seconds: int | None
    started_at: datetime
    finished_at: datetime | None
    records_received: int
    records_accepted: int
    records_rejected: int


class SourceVersionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    data_version: str
    schema_version: str
    source_url: str
    published_at: datetime | None
    retrieved_at: datetime


class FreshnessResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    age_seconds: int | None
    live_ttl_seconds: int
    delayed_ttl_seconds: int
    cache_ttl_seconds: int | None


class SourceStatusResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    slug: str
    display_name: str
    official_url: str
    terms_url: str | None
    attribution_text: str
    license_identifier: str | None
    redistribution_status: Literal["allowed", "restricted", "prohibited", "unreviewed"]
    state: Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"]
    availability: Literal["AVAILABLE", "DATA UNAVAILABLE"]
    has_usable_data: bool
    cache_age_seconds: int | None
    freshness: FreshnessResponse
    latest_run: IngestionRunResponse | None
    latest_usable_run: IngestionRunResponse | None
    latest_version: SourceVersionResponse | None
    quality_issues: list[QualityIssueResponse]


class SourceCatalogResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    sources: list[SourceStatusResponse]


def get_source_status_service(
    session: Annotated[Session, Depends(get_session)],
) -> SourceStatusService:
    return SourceStatusService(SqlAlchemySourceStatusRepository(session))


def get_ingestion_diagnostics_service(
    session: Annotated[Session, Depends(get_session)],
) -> IngestionDiagnosticsService:
    return IngestionDiagnosticsService(SqlAlchemyIngestionDiagnosticsRepository(session))


class IngestionRunDiagnosticResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    run_id: UUID
    source_slug: str
    source_display_name: str
    data_version: str | None
    schema_version: str | None
    status: Literal["running", "succeeded", "partial", "failed"]
    source_state: Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"]
    cache_age_seconds: int | None
    started_at: datetime
    finished_at: datetime | None
    duration_seconds: float | None
    records_received: int
    records_accepted: int
    records_rejected: int
    acceptance_rate: float | None
    rejection_rate: float | None
    failure_category: str | None
    failure_reason: str | None
    code_revision: str
    quality_issue_count: int
    quality_issues: list[QualityIssueResponse]


class IngestionDiagnosticsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    schema_version: str
    generated_at: datetime
    limit: int
    source_slug: str | None
    status_filter: str | None
    total_matching: int
    truncated: bool
    runs: list[IngestionRunDiagnosticResponse]


@router.get("/sources", response_model=SourceCatalogResponse)
def list_sources(
    service: Annotated[SourceStatusService, Depends(get_source_status_service)],
) -> SourceCatalogResponse:
    """Return source provenance and current/last-usable ingestion states."""
    sources = [SourceStatusResponse.model_validate(source) for source in service.list_sources()]
    return SourceCatalogResponse(generated_at=datetime.now(UTC), sources=sources)


@router.get(
    "/runs",
    response_model=IngestionDiagnosticsResponse,
    dependencies=[Depends(require_operator_access)],
)
def list_ingestion_runs(
    service: Annotated[IngestionDiagnosticsService, Depends(get_ingestion_diagnostics_service)],
    source_slug: Annotated[str | None, Query(min_length=1, max_length=100)] = None,
    status: Annotated[Literal["running", "succeeded", "partial", "failed"] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_DIAGNOSTICS_LIMIT)] = DEFAULT_DIAGNOSTICS_LIMIT,
) -> IngestionDiagnosticsResponse:
    """Return bounded, operator-authorized diagnostics for stored ingestion runs."""
    report = service.summarize(
        IngestionDiagnosticsQuery(source_slug=source_slug, status=status, limit=limit)
    )
    validated = IngestionDiagnosticsResponse.model_validate(report)
    sanitized_runs = [
        run.model_copy(update={"failure_reason": sanitize_failure_reason(run.failure_reason)})
        for run in validated.runs
    ]
    return validated.model_copy(update={"runs": sanitized_runs})


class EarthquakeRefreshResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    feed: Literal["hour", "day"]
    data_version: str
    ingestion_run_id: str
    status: str
    records_received: int
    records_accepted: int
    records_rejected: int
    inserted: int
    updated: int
    unchanged: int
    stale_revisions: int
    artifact_reference: str


@router.post(
    "/refresh/earthquakes",
    response_model=EarthquakeRefreshResponse,
)
def refresh_earthquakes(
    request: Request,
    principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    session: Annotated[Session, Depends(get_session)],
    feed: Annotated[Literal["hour", "day"], Query()] = "day",
) -> EarthquakeRefreshResponse:
    """Trigger a bounded, provenance-recorded import from the official USGS GeoJSON feed."""
    raw_settings = getattr(request.app.state, "settings", None)
    settings = raw_settings if isinstance(raw_settings, Settings) else get_settings()
    cooldown_key = f"usgs:{feed}"
    enforce_cooldown = (
        settings.environment != "test" or request.headers.get("x-test-cooldown") == "1"
    )
    if enforce_cooldown and not _EARTHQUAKE_REFRESH_COOLDOWN.allow(cooldown_key):
        retry_after = _EARTHQUAKE_REFRESH_COOLDOWN.remaining_seconds(cooldown_key)
        raise RateLimitExceededError(
            "Earthquake refresh is cooling down; retry shortly.",
            retry_after_seconds=retry_after,
        )
    client_host = request.client.host if request.client is not None else None
    corr_id = request.headers.get("x-correlation-id")
    try:
        report = execute_earthquake_refresh(
            session,
            feed=feed,
            data_directory=settings.data_directory,
        )
    except (EarthquakeDataError, PortDataError) as error:
        safe_err = sanitize_failure_reason(str(error)) or "USGS refresh failed"
        record_audit_safe(
            session,
            NewAuditLogCommand(
                actor_identity=principal.identity,
                auth_scheme=principal.auth_scheme,
                action="source.refresh",
                resource_type="source",
                resource_id=f"usgs:{feed}",
                outcome="failed",
                http_method=request.method,
                path=request.url.path,
                summary=f"USGS ({feed}) 地震同步失败: {safe_err}",
                details={"feed": feed, "error": safe_err},
                client_host=client_host,
                correlation_id=corr_id,
            ),
        )
        raise SourceDataUnavailableError(f"USGS earthquake refresh failed: {error}") from error
    record_audit_safe(
        session,
        NewAuditLogCommand(
            actor_identity=principal.identity,
            auth_scheme=principal.auth_scheme,
            action="source.refresh",
            resource_type="source",
            resource_id=f"usgs:{feed}",
            outcome="succeeded",
            http_method=request.method,
            path=request.url.path,
            summary=(
                f"USGS ({feed}) 地震同步成功: 接收 {report.records_received}, "
                f"新增 {report.inserted}, 更新 {report.updated}"
            ),
            details={
                "feed": feed,
                "records_received": report.records_received,
                "inserted": report.inserted,
                "updated": report.updated,
            },
            client_host=client_host,
            correlation_id=corr_id,
        ),
    )
    artifact_name = Path(report.artifact_reference).stem
    opaque_artifact_ref = f"sha256:{artifact_name}" if artifact_name else "recorded"
    return EarthquakeRefreshResponse(
        generated_at=datetime.now(UTC),
        feed=feed,
        data_version=report.data_version,
        ingestion_run_id=report.ingestion_run_id,
        status=report.status,
        records_received=report.records_received,
        records_accepted=report.records_accepted,
        records_rejected=report.records_rejected,
        inserted=report.inserted,
        updated=report.updated,
        unchanged=report.unchanged,
        stale_revisions=report.stale_revisions,
        artifact_reference=opaque_artifact_ref,
    )
