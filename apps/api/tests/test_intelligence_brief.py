from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from oceanscope_api.api.routes.intelligence import get_intelligence_service
from oceanscope_api.core.errors import InvalidQueryError, SourceDataUnavailableError
from oceanscope_api.earthquakes.contracts import (
    EarthquakeSearchQuery,
    EarthquakeSearchRecord,
    EarthquakeSearchResult,
)
from oceanscope_api.history.analytics import (
    HistoryAnalyticsFilter,
    HistoryCoverageEnvelope,
    HistoryProvenance,
    HistorySummaryReport,
)
from oceanscope_api.intelligence.service import (
    IntelligenceBriefRequest,
    IntelligenceBriefService,
)
from oceanscope_api.main import create_app
from oceanscope_api.ports.contracts import PortSearchQuery, PortSearchRecord, PortSearchResult
from oceanscope_api.risk.engine import RiskIndicator, RiskIndicatorsReport
from oceanscope_api.status.contracts import FreshnessSnapshot, SourceStatus

NOW = datetime(2026, 9, 20, 12, 0, tzinfo=UTC)


class StubEvidenceProvider:
    def __init__(self, *, offline: bool = False, history_covered: bool = True) -> None:
        self._offline = offline
        self._history_covered = history_covered

    def list_sources(self) -> tuple[SourceStatus, ...]:
        freshness = FreshnessSnapshot(
            age_seconds=30,
            live_ttl_seconds=300,
            delayed_ttl_seconds=900,
            cache_ttl_seconds=3600,
        )
        return (
            SourceStatus(
                slug="unece-unlocode",
                display_name="TEST DATA UN/LOCODE",
                official_url="https://example.test/unlocode",
                terms_url=None,
                attribution_text="TEST DATA",
                license_identifier=None,
                redistribution_status="allowed",
                state="OFFLINE" if self._offline else "LIVE",
                availability="DATA UNAVAILABLE" if self._offline else "AVAILABLE",
                has_usable_data=not self._offline,
                cache_age_seconds=None,
                freshness=freshness,
                latest_run=None,
                latest_usable_run=None,
                latest_version=None,
                quality_issues=(),
            ),
        )

    def search_ports(self, query: PortSearchQuery) -> PortSearchResult:
        if self._offline:
            raise SourceDataUnavailableError("offline")
        return PortSearchResult(
            total=1,
            records=(
                PortSearchRecord(
                    id=UUID("00000000-0000-0000-0000-000000000301"),
                    source_record_id="USMSY",
                    record_type="unlocode",
                    name="New Orleans",
                    country_code="US",
                    un_locode="USMSY",
                    longitude=-90.07,
                    latitude=29.95,
                    coordinate_accuracy="published",
                    function_code="1-------",
                    source_status="AA",
                    source_updated_value="2501",
                    quality_flags=(),
                    normalized_at=NOW,
                    source_slug="unece-unlocode",
                    source_display_name="TEST DATA UN/LOCODE",
                    source_url="https://example.test/unlocode",
                    attribution_text="TEST DATA",
                    data_version="2025-1",
                    schema_version="v1",
                    published_at=NOW,
                    retrieved_at=NOW,
                    ingested_at=NOW,
                    source_state="LIVE",
                    cache_age_seconds=None,
                ),
            ),
        )

    def search_earthquakes(self, query: EarthquakeSearchQuery) -> EarthquakeSearchResult:
        if self._offline:
            raise SourceDataUnavailableError("offline")
        return EarthquakeSearchResult(
            total=1,
            records=(
                EarthquakeSearchRecord(
                    id=UUID("00000000-0000-0000-0000-000000000302"),
                    event_id="TEST-EQ-302",
                    event_time=NOW,
                    provider_updated_at=NOW,
                    longitude=-90.1,
                    latitude=29.2,
                    depth_km=10.0,
                    magnitude=4.1,
                    place="TEST DATA Gulf",
                    event_type="earthquake",
                    provider_status="reviewed",
                    tsunami=False,
                    significance=250,
                    detail_url=None,
                    quality_flags=(),
                    normalized_at=NOW,
                    source_slug="usgs-earthquakes",
                    source_display_name="TEST DATA USGS",
                    source_url="https://example.test/usgs",
                    attribution_text="TEST DATA",
                    data_version="2026",
                    schema_version="v1",
                    published_at=NOW,
                    retrieved_at=NOW,
                    ingested_at=NOW,
                    source_state="LIVE",
                    cache_age_seconds=None,
                ),
            ),
        )

    def summarize_history(self, filters: HistoryAnalyticsFilter) -> HistorySummaryReport:
        if self._offline:
            raise SourceDataUnavailableError("offline")
        cov = HistoryCoverageEnvelope(
            region="U.S. waters (TEST DATA)",
            is_global=False,
            min_longitude=-91.0,
            min_latitude=28.0,
            max_longitude=-89.0,
            max_latitude=30.0,
            earliest_at=NOW,
            latest_at=NOW,
            stored_positions=10,
            stored_vessels=3,
        )
        prov = HistoryProvenance(
            source_slug="noaa-marinecadastre-ais",
            source_display_name="TEST DATA MarineCadastre",
            source_url="https://example.test/ais",
            attribution_text="TEST DATA",
            data_version="2024-01-14",
            schema_version="v1",
            published_at=NOW,
            retrieved_at=NOW,
            ingested_at=NOW,
            source_state="CACHED",
            cache_age_seconds=60,
        )
        return HistorySummaryReport(
            algorithm_version="history-traffic-summary-v1",
            coverage_status="COVERED" if self._history_covered else "NO COVERAGE",
            coverage_note="TEST DATA",
            coverage=cov,
            bucket_minutes=2,
            total_positions=10 if self._history_covered else 0,
            unique_vessels=3 if self._history_covered else 0,
            missing_sog_count=0,
            missing_sog_rate=0.0,
            mean_sog_knots=8.5 if self._history_covered else None,
            max_sog_knots=12.0 if self._history_covered else None,
            denominator_description="TEST DATA denominator",
            buckets=(),
            vessel_types=(),
            provenance=prov,
        )

    def evaluate_risks(self) -> RiskIndicatorsReport:
        return RiskIndicatorsReport(
            engine_version="risk-rules-v1.0",
            generated_at=NOW,
            total_indicators=1,
            counts_by_rule={"ais_high_speed_observation": 1},
            counts_by_severity={"warning": 1},
            counts_by_review_status={"open": 1},
            indicators=(
                RiskIndicator(
                    indicator_id="test-ind-1",
                    rule_id="ais_high_speed_observation",
                    rule_version="v1.0",
                    severity="warning",
                    title="TEST DATA high speed",
                    summary="TEST DATA",
                    observed_at=NOW,
                    window_start=NOW,
                    window_end=NOW,
                    longitude=-90.0,
                    latitude=29.0,
                    source_slug="noaa-marinecadastre-ais",
                    source_state="CACHED",
                    content_label="DERIVED",
                    evidence={"sog_knots": 19.0},
                    disclaimer="TEST DATA disclaimer",
                    review_status="open",
                    review_note=None,
                    reviewed_by=None,
                    review_updated_at=None,
                ),
            ),
        )


def test_intelligence_brief_grounds_claims_with_evidence_refs() -> None:
    service = IntelligenceBriefService(StubEvidenceProvider())
    brief = service.assemble_brief(IntelligenceBriefRequest(preset_id="us-gulf-ais"))

    assert brief.grounding_status == "grounded"
    assert brief.content_label == "DERIVED"
    assert brief.refusal_or_caveat is None
    assert len(brief.findings) == 4
    assert all(len(item.evidence_refs) >= 1 for item in brief.findings)


def test_intelligence_brief_surfaces_no_coverage_and_refuses_when_offline() -> None:
    partial_service = IntelligenceBriefService(StubEvidenceProvider(history_covered=False))
    partial = partial_service.assemble_brief(IntelligenceBriefRequest(preset_id="east-asia"))
    assert partial.grounding_status == "partial_coverage"
    assert partial.refusal_or_caveat is not None
    assert "NO COVERAGE" in partial.refusal_or_caveat

    offline_service = IntelligenceBriefService(StubEvidenceProvider(offline=True))
    refused = offline_service.assemble_brief(
        IntelligenceBriefRequest(preset_id="global", topic="ports")
    )
    assert refused.grounding_status == "insufficient_evidence"
    assert refused.refusal_or_caveat is not None
    assert "Refused" in refused.refusal_or_caveat


def test_intelligence_routes_and_validation() -> None:
    service = IntelligenceBriefService(StubEvidenceProvider())
    app = create_app()
    app.dependency_overrides[get_intelligence_service] = lambda: service
    client = TestClient(app)

    presets = client.get("/intelligence/presets")
    assert presets.status_code == 200
    assert len(presets.json()["presets"]) == 5

    brief = client.post(
        "/intelligence/brief", json={"preset_id": "us-gulf-ais", "topic": "overview"}
    )
    assert brief.status_code == 200
    assert brief.json()["grounding_status"] == "grounded"

    with pytest.raises(InvalidQueryError, match="unknown region preset"):
        service.assemble_brief(IntelligenceBriefRequest(preset_id="mars"))
