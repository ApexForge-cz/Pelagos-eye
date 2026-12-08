from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from oceanscope_api.api.routes.history import get_history_analytics_service
from oceanscope_api.core.errors import InvalidQueryError, SourceDataUnavailableError
from oceanscope_api.history.analytics import (
    HistoryAnalyticsFilter,
    HistoryAnalyticsService,
    HistoryCoverageEnvelope,
    HistoryProvenance,
    HistoryStoredPoint,
    haversine_meters,
)
from oceanscope_api.main import create_app

BASE = datetime(2024, 1, 14, 0, 0, tzinfo=UTC)


def _metadata() -> tuple[HistoryCoverageEnvelope, HistoryProvenance]:
    return (
        HistoryCoverageEnvelope(
            region="U.S. waters (TEST DATA)",
            is_global=False,
            min_longitude=-91.0,
            min_latitude=28.0,
            max_longitude=-89.0,
            max_latitude=30.0,
            earliest_at=BASE,
            latest_at=BASE + timedelta(minutes=30),
            stored_positions=5,
            stored_vessels=2,
        ),
        HistoryProvenance(
            source_slug="noaa-marinecadastre-ais",
            source_display_name="TEST DATA MarineCadastre",
            source_url="https://example.test/ais",
            attribution_text="TEST DATA NOAA",
            data_version="2024-01-14",
            schema_version="marinecadastre-csv-v1",
            published_at=BASE,
            retrieved_at=BASE,
            ingested_at=BASE,
            source_state="CACHED",
            cache_age_seconds=120,
        ),
    )


def _sample_points() -> tuple[HistoryStoredPoint, ...]:
    return (
        HistoryStoredPoint(
            mmsi="366000001",
            observed_at=BASE,
            longitude=-90.0,
            latitude=29.0,
            sog_knots=10.0,
            cog_deg=90.0,
            heading_deg=90.0,
            vessel_name="TEST DATA CARGO",
            vessel_type=70,
        ),
        HistoryStoredPoint(
            mmsi="366000001",
            observed_at=BASE + timedelta(minutes=2),
            longitude=-89.9,
            latitude=29.0,
            sog_knots=12.0,
            cog_deg=90.0,
            heading_deg=90.0,
            vessel_name="TEST DATA CARGO",
            vessel_type=70,
        ),
        HistoryStoredPoint(
            mmsi="366000001",
            observed_at=BASE + timedelta(minutes=22),  # 20 min gap -> new segment
            longitude=-89.8,
            latitude=29.0,
            sog_knots=None,
            cog_deg=None,
            heading_deg=None,
            vessel_name="TEST DATA CARGO",
            vessel_type=70,
        ),
        HistoryStoredPoint(
            mmsi="366000002",
            observed_at=BASE + timedelta(minutes=1),
            longitude=-90.2,
            latitude=28.8,
            sog_knots=6.0,
            cog_deg=180.0,
            heading_deg=180.0,
            vessel_name="TEST DATA TUG",
            vessel_type=52,
        ),
    )


class StubHistoryRepo:
    def __init__(
        self,
        metadata: tuple[HistoryCoverageEnvelope, HistoryProvenance] | None,
        points: tuple[HistoryStoredPoint, ...],
    ) -> None:
        self._metadata = metadata
        self._points = points

    def get_metadata(self) -> tuple[HistoryCoverageEnvelope, HistoryProvenance] | None:
        return self._metadata

    def list_positions(
        self,
        filters: HistoryAnalyticsFilter,
        *,
        limit: int,
    ) -> tuple[tuple[HistoryStoredPoint, ...], int]:
        filtered = tuple(
            p
            for p in self._points
            if (filters.mmsi is None or p.mmsi == filters.mmsi)
            and (filters.vessel_type is None or p.vessel_type == filters.vessel_type)
        )
        return filtered[:limit], len(filtered)


def test_history_summary_computes_buckets_missing_rates_and_denominator() -> None:
    service = HistoryAnalyticsService(StubHistoryRepo(_metadata(), _sample_points()))
    report = service.summarize(HistoryAnalyticsFilter(), bucket_minutes=5)

    assert report.coverage_status == "COVERED"
    assert report.coverage.is_global is False
    assert report.total_positions == 4
    assert report.unique_vessels == 2
    assert report.missing_sog_count == 1
    assert report.missing_sog_rate == 0.25
    assert report.mean_sog_knots == 9.33
    assert report.max_sog_knots == 12.0
    assert len(report.buckets) == 2
    assert sum(b.position_count for b in report.buckets) == 4


def test_history_summary_marks_out_of_region_as_no_coverage() -> None:
    service = HistoryAnalyticsService(StubHistoryRepo(_metadata(), _sample_points()))
    report = service.summarize(
        HistoryAnalyticsFilter(
            min_longitude=20.0,
            min_latitude=58.0,
            max_longitude=28.0,
            max_latitude=62.0,
        )
    )

    assert report.coverage_status == "NO COVERAGE"
    assert report.total_positions == 0
    assert report.buckets == ()


def test_history_tracks_splits_on_gap_and_computes_geodesic_nm() -> None:
    service = HistoryAnalyticsService(StubHistoryRepo(_metadata(), _sample_points()))
    report = service.build_tracks(HistoryAnalyticsFilter(), gap_split_seconds=600)

    assert report.coverage_status == "COVERED"
    assert len(report.tracks) == 2
    cargo = next(track for track in report.tracks if track.mmsi == "366000001")
    assert cargo.segment_count == 2
    assert cargo.gap_count == 1
    # 0.1 deg lon at lat 29 deg is ~9.73 km = ~5.25 nm (only first segment counted, not gap jump)
    expected_nm = haversine_meters(-90.0, 29.0, -89.9, 29.0) / 1852.0
    assert abs(cargo.total_distance_nm - round(expected_nm, 3)) < 0.01


def test_history_corridors_and_routes_enforce_validation_and_derived_label() -> None:
    service = HistoryAnalyticsService(StubHistoryRepo(_metadata(), _sample_points()))
    corridors = service.build_corridors(HistoryAnalyticsFilter(), grid_resolution_deg=0.25)
    assert corridors.total_positions == 4
    assert len(corridors.cells) >= 1
    assert abs(sum(c.density_share for c in corridors.cells) - 1.0) < 0.01

    with pytest.raises(InvalidQueryError, match="mmsi"):
        service.build_tracks(HistoryAnalyticsFilter(mmsi="bad"))

    with pytest.raises(SourceDataUnavailableError):
        HistoryAnalyticsService(StubHistoryRepo(None, ())).summarize(HistoryAnalyticsFilter())

    app = create_app()
    app.dependency_overrides[get_history_analytics_service] = lambda: service
    client = TestClient(app)
    res = client.get("/history/summary?bucket_minutes=5")
    assert res.status_code == 200
    body = res.json()
    assert body["content_label"] == "DERIVED"
    assert body["coverage"]["is_global"] is False
    assert body["provenance"]["source_slug"] == "noaa-marinecadastre-ais"

    tracks_res = client.get("/history/tracks?max_vessels=5")
    assert tracks_res.status_code == 200
    assert tracks_res.json()["content_label"] == "DERIVED"

    corridors_res = client.get("/history/corridors?grid_resolution_deg=0.2")
    assert corridors_res.status_code == 200
    assert corridors_res.json()["content_label"] == "DERIVED"
