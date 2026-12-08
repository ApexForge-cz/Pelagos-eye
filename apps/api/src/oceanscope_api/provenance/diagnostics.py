from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Protocol
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from oceanscope_api.core.errors import DatabaseUnavailableError, InvalidQueryError
from oceanscope_api.provenance.models import (
    DataSource,
    IngestionRun,
    IngestionStatus,
    QualityIssue,
    SourceVersion,
)

DIAGNOSTICS_SCHEMA_VERSION = "oceanscope-ingestion-diagnostics-v1"
DEFAULT_DIAGNOSTICS_LIMIT = 20
MAX_DIAGNOSTICS_LIMIT = 100
VALID_STATUSES = frozenset(status.value for status in IngestionStatus)


@dataclass(frozen=True)
class IngestionDiagnosticsQuery:
    source_slug: str | None = None
    status: str | None = None
    limit: int = DEFAULT_DIAGNOSTICS_LIMIT


@dataclass(frozen=True)
class QualityIssueBreakdown:
    code: str
    severity: str
    record_count: int
    message: str


@dataclass(frozen=True)
class StoredIngestionRunDiagnostic:
    run_id: UUID
    source_slug: str
    source_display_name: str
    data_version: str | None
    schema_version: str | None
    status: str
    source_state: str
    cache_age_seconds: int | None
    started_at: datetime
    finished_at: datetime | None
    records_received: int
    records_accepted: int
    records_rejected: int
    code_revision: str
    failure_reason: str | None
    quality_issues: tuple[QualityIssueBreakdown, ...]


@dataclass(frozen=True)
class IngestionRunDiagnosticSummary:
    run_id: UUID
    source_slug: str
    source_display_name: str
    data_version: str | None
    schema_version: str | None
    status: str
    source_state: str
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
    quality_issues: tuple[QualityIssueBreakdown, ...]


@dataclass(frozen=True)
class IngestionDiagnosticsReport:
    schema_version: str
    generated_at: datetime
    limit: int
    source_slug: str | None
    status_filter: str | None
    total_matching: int
    truncated: bool
    runs: tuple[IngestionRunDiagnosticSummary, ...]


class IngestionDiagnosticsRepository(Protocol):
    def list_runs(
        self, query: IngestionDiagnosticsQuery
    ) -> tuple[tuple[StoredIngestionRunDiagnostic, ...], int]: ...


class SqlAlchemyIngestionDiagnosticsRepository:
    """Bounded, read-only diagnostics queries over stored provenance tables."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def list_runs(
        self, query: IngestionDiagnosticsQuery
    ) -> tuple[tuple[StoredIngestionRunDiagnostic, ...], int]:
        conditions = []
        if query.source_slug is not None:
            conditions.append(DataSource.slug == query.source_slug)
        if query.status is not None:
            conditions.append(IngestionRun.status == query.status)

        try:
            total_stmt = (
                select(func.count(IngestionRun.id))
                .select_from(IngestionRun)
                .join(DataSource, DataSource.id == IngestionRun.data_source_id)
                .where(*conditions)
            )
            total_matching = int(self._session.scalar(total_stmt) or 0)
            if total_matching == 0:
                return (), 0

            rows = self._session.execute(
                select(
                    IngestionRun,
                    DataSource.slug,
                    DataSource.display_name,
                    SourceVersion.data_version,
                    SourceVersion.schema_version,
                )
                .join(DataSource, DataSource.id == IngestionRun.data_source_id)
                .outerjoin(SourceVersion, SourceVersion.id == IngestionRun.source_version_id)
                .where(*conditions)
                .order_by(IngestionRun.started_at.desc(), IngestionRun.id.desc())
                .limit(query.limit)
            ).all()

            run_ids = [row[0].id for row in rows]
            issues_by_run: dict[UUID, list[QualityIssueBreakdown]] = {
                run_id: [] for run_id in run_ids
            }
            if run_ids:
                issue_rows = self._session.scalars(
                    select(QualityIssue)
                    .where(QualityIssue.ingestion_run_id.in_(run_ids))
                    .order_by(QualityIssue.ingestion_run_id, QualityIssue.code)
                )
                for issue in issue_rows:
                    issues_by_run[issue.ingestion_run_id].append(
                        QualityIssueBreakdown(
                            code=issue.code,
                            severity=issue.severity,
                            record_count=issue.record_count,
                            message=issue.message,
                        )
                    )
        except SQLAlchemyError as error:
            raise DatabaseUnavailableError(
                "ingestion diagnostics query failed because the database is unavailable"
            ) from error

        stored: list[StoredIngestionRunDiagnostic] = []
        for row in rows:
            run: IngestionRun = row[0]
            stored.append(
                StoredIngestionRunDiagnostic(
                    run_id=run.id,
                    source_slug=row[1],
                    source_display_name=row[2],
                    data_version=row[3],
                    schema_version=row[4],
                    status=run.status,
                    source_state=run.source_state,
                    cache_age_seconds=run.cache_age_seconds,
                    started_at=run.started_at.astimezone(UTC),
                    finished_at=run.finished_at.astimezone(UTC) if run.finished_at else None,
                    records_received=run.records_received,
                    records_accepted=run.records_accepted,
                    records_rejected=run.records_rejected,
                    code_revision=run.code_revision,
                    failure_reason=run.failure_reason,
                    quality_issues=tuple(issues_by_run.get(run.id, ())),
                )
            )
        return tuple(stored), total_matching


class IngestionDiagnosticsService:
    """Compute bounded, truthful diagnostic summaries for ingestion runs."""

    def __init__(self, repository: IngestionDiagnosticsRepository) -> None:
        self._repository = repository

    def summarize(self, query: IngestionDiagnosticsQuery) -> IngestionDiagnosticsReport:
        if not 1 <= query.limit <= MAX_DIAGNOSTICS_LIMIT:
            raise InvalidQueryError(f"limit must be between 1 and {MAX_DIAGNOSTICS_LIMIT}")
        normalized_slug: str | None = None
        if query.source_slug is not None:
            normalized_slug = query.source_slug.strip().lower()
            if not normalized_slug:
                raise InvalidQueryError("source_slug cannot be blank")
        normalized_status: str | None = None
        if query.status is not None:
            normalized_status = query.status.strip().lower()
            if normalized_status not in VALID_STATUSES:
                raise InvalidQueryError(
                    f"status must be one of: {', '.join(sorted(VALID_STATUSES))}"
                )

        normalized_query = IngestionDiagnosticsQuery(
            source_slug=normalized_slug,
            status=normalized_status,
            limit=query.limit,
        )
        stored_runs, total_matching = self._repository.list_runs(normalized_query)
        summaries = tuple(_build_summary(item) for item in stored_runs)
        return IngestionDiagnosticsReport(
            schema_version=DIAGNOSTICS_SCHEMA_VERSION,
            generated_at=datetime.now(UTC),
            limit=normalized_query.limit,
            source_slug=normalized_slug,
            status_filter=normalized_status,
            total_matching=total_matching,
            truncated=total_matching > len(summaries),
            runs=summaries,
        )


def _build_summary(item: StoredIngestionRunDiagnostic) -> IngestionRunDiagnosticSummary:
    duration_seconds: float | None = None
    if item.finished_at is not None:
        duration_seconds = round(max(0.0, (item.finished_at - item.started_at).total_seconds()), 3)
    acceptance_rate: float | None = None
    rejection_rate: float | None = None
    if item.records_received > 0:
        acceptance_rate = round(item.records_accepted / item.records_received, 4)
        rejection_rate = round(item.records_rejected / item.records_received, 4)

    return IngestionRunDiagnosticSummary(
        run_id=item.run_id,
        source_slug=item.source_slug,
        source_display_name=item.source_display_name,
        data_version=item.data_version,
        schema_version=item.schema_version,
        status=item.status,
        source_state=item.source_state,
        cache_age_seconds=item.cache_age_seconds,
        started_at=item.started_at,
        finished_at=item.finished_at,
        duration_seconds=duration_seconds,
        records_received=item.records_received,
        records_accepted=item.records_accepted,
        records_rejected=item.records_rejected,
        acceptance_rate=acceptance_rate,
        rejection_rate=rejection_rate,
        failure_category=_classify_failure(item.status, item.failure_reason, item.quality_issues),
        failure_reason=item.failure_reason,
        code_revision=item.code_revision,
        quality_issue_count=sum(issue.record_count for issue in item.quality_issues),
        quality_issues=item.quality_issues,
    )


def _classify_failure(
    status: str,
    failure_reason: str | None,
    quality_issues: tuple[QualityIssueBreakdown, ...],
) -> str | None:
    if status == IngestionStatus.SUCCEEDED.value:
        return None
    if status == IngestionStatus.RUNNING.value:
        return "in_progress"
    reason_lower = (failure_reason or "").lower()
    if any(
        token in reason_lower for token in ("timeout", "connect", "http", "download", "network")
    ):
        return "upstream_transport"
    if any(token in reason_lower for token in ("schema", "column", "decode", "parse", "json")):
        return "schema_or_decode"
    if status == IngestionStatus.PARTIAL.value:
        if any(
            issue.code in {"invalid_coordinate", "invalid_timestamp"} for issue in quality_issues
        ):
            return "record_validation"
        if any(issue.code == "duplicate" for issue in quality_issues):
            return "duplicate_records"
        return "partial_quality"
    return "ingestion_failure"
