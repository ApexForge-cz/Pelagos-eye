from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from oceanscope_api.api.routes.data import get_ingestion_diagnostics_service
from oceanscope_api.core.errors import DatabaseUnavailableError, InvalidQueryError
from oceanscope_api.main import create_app
from oceanscope_api.provenance.diagnostics import (
    DIAGNOSTICS_SCHEMA_VERSION,
    MAX_DIAGNOSTICS_LIMIT,
    IngestionDiagnosticsQuery,
    IngestionDiagnosticsService,
    QualityIssueBreakdown,
    StoredIngestionRunDiagnostic,
)

RUN_OK = UUID("00000000-0000-0000-0000-000000000101")
RUN_PARTIAL = UUID("00000000-0000-0000-0000-000000000102")
RUN_FAIL = UUID("00000000-0000-0000-0000-000000000103")
BASE_TIME = datetime(2026, 9, 20, 12, 0, tzinfo=UTC)


def _sample_runs() -> tuple[StoredIngestionRunDiagnostic, ...]:
    return (
        StoredIngestionRunDiagnostic(
            run_id=RUN_OK,
            source_slug="unece-unlocode",
            source_display_name="TEST DATA UN/LOCODE",
            data_version="2025-1",
            schema_version="unlocode-csv-v1",
            status="succeeded",
            source_state="LIVE",
            cache_age_seconds=None,
            started_at=BASE_TIME,
            finished_at=BASE_TIME + timedelta(seconds=12.5),
            records_received=100,
            records_accepted=100,
            records_rejected=0,
            code_revision="TEST-DATA-rev1",
            failure_reason=None,
            quality_issues=(),
        ),
        StoredIngestionRunDiagnostic(
            run_id=RUN_PARTIAL,
            source_slug="noaa-marinecadastre-ais",
            source_display_name="TEST DATA MarineCadastre",
            data_version="2024-01-14",
            schema_version="marinecadastre-csv-v1",
            status="partial",
            source_state="CACHED",
            cache_age_seconds=3600,
            started_at=BASE_TIME - timedelta(minutes=10),
            finished_at=BASE_TIME - timedelta(minutes=9, seconds=30),
            records_received=200,
            records_accepted=190,
            records_rejected=10,
            code_revision="TEST-DATA-rev1",
            failure_reason=None,
            quality_issues=(
                QualityIssueBreakdown(
                    code="invalid_coordinate",
                    severity="warning",
                    record_count=10,
                    message="TEST DATA rejected invalid coordinates",
                ),
            ),
        ),
        StoredIngestionRunDiagnostic(
            run_id=RUN_FAIL,
            source_slug="usgs-earthquakes",
            source_display_name="TEST DATA USGS",
            data_version=None,
            schema_version=None,
            status="failed",
            source_state="OFFLINE",
            cache_age_seconds=None,
            started_at=BASE_TIME - timedelta(hours=1),
            finished_at=BASE_TIME - timedelta(hours=1) + timedelta(seconds=4),
            records_received=0,
            records_accepted=0,
            records_rejected=0,
            code_revision="TEST-DATA-rev1",
            failure_reason="HTTP timeout contacting upstream feed",
            quality_issues=(),
        ),
    )


class StubDiagnosticsRepository:
    def __init__(
        self,
        runs: tuple[StoredIngestionRunDiagnostic, ...],
        *,
        total: int | None = None,
        error: Exception | None = None,
    ) -> None:
        self._runs = runs
        self._total = len(runs) if total is None else total
        self._error = error
        self.last_query: IngestionDiagnosticsQuery | None = None

    def list_runs(
        self, query: IngestionDiagnosticsQuery
    ) -> tuple[tuple[StoredIngestionRunDiagnostic, ...], int]:
        self.last_query = query
        if self._error is not None:
            raise self._error
        filtered = tuple(
            item
            for item in self._runs
            if (query.source_slug is None or item.source_slug == query.source_slug)
            and (query.status is None or item.status == query.status)
        )
        limited = filtered[: query.limit]
        total = (
            self._total if (query.source_slug is None and query.status is None) else len(filtered)
        )
        return limited, total


def test_diagnostics_service_computes_rates_durations_and_failure_categories() -> None:
    repo = StubDiagnosticsRepository(_sample_runs(), total=5)
    report = IngestionDiagnosticsService(repo).summarize(IngestionDiagnosticsQuery(limit=3))

    assert report.schema_version == DIAGNOSTICS_SCHEMA_VERSION
    assert report.total_matching == 5
    assert report.truncated is True
    assert len(report.runs) == 3

    ok, partial, failed = report.runs
    assert ok.duration_seconds == 12.5
    assert ok.acceptance_rate == 1.0
    assert ok.rejection_rate == 0.0
    assert ok.failure_category is None

    assert partial.duration_seconds == 30.0
    assert partial.acceptance_rate == 0.95
    assert partial.rejection_rate == 0.05
    assert partial.failure_category == "record_validation"
    assert partial.quality_issue_count == 10

    assert failed.acceptance_rate is None
    assert failed.failure_category == "upstream_transport"


def test_diagnostics_service_returns_explicit_empty_result() -> None:
    repo = StubDiagnosticsRepository(())
    report = IngestionDiagnosticsService(repo).summarize(IngestionDiagnosticsQuery(limit=10))

    assert report.total_matching == 0
    assert report.truncated is False
    assert report.runs == ()


@pytest.mark.parametrize(
    "query",
    [
        IngestionDiagnosticsQuery(limit=0),
        IngestionDiagnosticsQuery(limit=MAX_DIAGNOSTICS_LIMIT + 1),
        IngestionDiagnosticsQuery(source_slug="   "),
        IngestionDiagnosticsQuery(status="unknown"),
    ],
)
def test_diagnostics_service_rejects_invalid_queries(query: IngestionDiagnosticsQuery) -> None:
    with pytest.raises(InvalidQueryError):
        IngestionDiagnosticsService(StubDiagnosticsRepository(())).summarize(query)


def test_diagnostics_route_returns_bounded_summaries_and_handles_db_outage() -> None:
    app = create_app()
    app.dependency_overrides[get_ingestion_diagnostics_service] = lambda: (
        IngestionDiagnosticsService(StubDiagnosticsRepository(_sample_runs()))
    )
    client = TestClient(app)

    response = client.get("/data/runs?source_slug=usgs-earthquakes&status=failed&limit=5")
    assert response.status_code == 200
    body = response.json()
    assert body["total_matching"] == 1
    assert body["runs"][0]["failure_category"] == "upstream_transport"

    app.dependency_overrides[get_ingestion_diagnostics_service] = lambda: (
        IngestionDiagnosticsService(
            StubDiagnosticsRepository((), error=DatabaseUnavailableError("db down"))
        )
    )
    outage = client.get("/data/runs")
    assert outage.status_code == 503
    assert outage.headers["content-type"] == "application/problem+json"
