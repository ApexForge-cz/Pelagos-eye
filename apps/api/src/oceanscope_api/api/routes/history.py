from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from oceanscope_api.db.session import get_session
from oceanscope_api.history.analytics import (
    HistoryAnalyticsFilter,
    HistoryAnalyticsService,
    SqlAlchemyHistoryAnalyticsRepository,
)
from oceanscope_api.status.repository import SqlAlchemySourceStatusRepository
from oceanscope_api.status.service import SourceStatusService

router = APIRouter(prefix="/history", tags=["history"])


class HistoryProvenanceResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    source_slug: str
    source_display_name: str
    source_url: str
    attribution_text: str
    data_version: str
    schema_version: str
    published_at: datetime | None
    retrieved_at: datetime
    ingested_at: datetime
    source_state: Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"]
    cache_age_seconds: int | None


class HistoryCoverageResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    region: str
    is_global: bool
    min_longitude: float
    min_latitude: float
    max_longitude: float
    max_latitude: float
    earliest_at: datetime
    latest_at: datetime
    stored_positions: int
    stored_vessels: int


class HistoryTimeBucketResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    bucket_start: datetime
    bucket_end: datetime
    position_count: int
    unique_vessels: int
    mean_sog_knots: float | None


class HistoryVesselTypeResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    vessel_type: int | None
    label: str
    position_count: int
    unique_vessels: int
    share: float


class HistorySummaryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    content_label: Literal["DERIVED"] = "DERIVED"
    algorithm_version: str
    coverage_status: Literal["COVERED", "NO COVERAGE"]
    coverage_note: str
    coverage: HistoryCoverageResponse
    bucket_minutes: int
    total_positions: int
    unique_vessels: int
    missing_sog_count: int
    missing_sog_rate: float | None
    mean_sog_knots: float | None
    max_sog_knots: float | None
    denominator_description: str
    buckets: list[HistoryTimeBucketResponse]
    vessel_types: list[HistoryVesselTypeResponse]
    provenance: HistoryProvenanceResponse


class TrackPointResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    observed_at: datetime
    longitude: float
    latitude: float
    sog_knots: float | None
    cog_deg: float | None
    heading_deg: float | None


class VesselTrackResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    mmsi: str
    vessel_name: str | None
    vessel_type: int | None
    point_count: int
    segment_count: int
    gap_count: int
    total_distance_nm: float
    mean_sog_knots: float | None
    max_sog_knots: float | None
    start_at: datetime
    end_at: datetime
    segments: list[list[TrackPointResponse]]


class HistoryTracksResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    content_label: Literal["DERIVED"] = "DERIVED"
    algorithm_version: str
    coverage_status: Literal["COVERED", "NO COVERAGE"]
    coverage_note: str
    coverage: HistoryCoverageResponse
    gap_split_seconds: int
    max_vessels: int
    max_points_per_vessel: int
    truncated: bool
    sampling_disclosure: str
    tracks: list[VesselTrackResponse]
    provenance: HistoryProvenanceResponse


class HistoryCorridorCellResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    cell_id: str
    center_longitude: float
    center_latitude: float
    min_longitude: float
    min_latitude: float
    max_longitude: float
    max_latitude: float
    position_count: int
    unique_vessels: int
    mean_sog_knots: float | None
    density_share: float


class HistoryCorridorsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    content_label: Literal["DERIVED"] = "DERIVED"
    algorithm_version: str
    coverage_status: Literal["COVERED", "NO COVERAGE"]
    coverage_note: str
    coverage: HistoryCoverageResponse
    grid_resolution_deg: float
    total_positions: int
    cells: list[HistoryCorridorCellResponse]
    provenance: HistoryProvenanceResponse


def get_history_analytics_service(
    session: Annotated[Session, Depends(get_session)],
) -> HistoryAnalyticsService:
    return HistoryAnalyticsService(
        SqlAlchemyHistoryAnalyticsRepository(session),
        SourceStatusService(SqlAlchemySourceStatusRepository(session)),
    )


@router.get("/summary", response_model=HistorySummaryResponse)
def get_history_summary(
    service: Annotated[HistoryAnalyticsService, Depends(get_history_analytics_service)],
    min_longitude: Annotated[float | None, Query(ge=-180, le=180)] = None,
    min_latitude: Annotated[float | None, Query(ge=-90, le=90)] = None,
    max_longitude: Annotated[float | None, Query(ge=-180, le=180)] = None,
    max_latitude: Annotated[float | None, Query(ge=-90, le=90)] = None,
    start_at: datetime | None = None,
    end_at: datetime | None = None,
    vessel_type: Annotated[int | None, Query(ge=0, le=9999)] = None,
    bucket_minutes: Annotated[int, Query(ge=1, le=60)] = 2,
) -> HistorySummaryResponse:
    """Return bounded, derived traffic summary over ingested U.S.-water historical AIS."""
    report = service.summarize(
        HistoryAnalyticsFilter(
            min_longitude=min_longitude,
            min_latitude=min_latitude,
            max_longitude=max_longitude,
            max_latitude=max_latitude,
            start_at=start_at,
            end_at=end_at,
            vessel_type=vessel_type,
        ),
        bucket_minutes=bucket_minutes,
    )
    return HistorySummaryResponse(
        generated_at=datetime.now(UTC),
        algorithm_version=report.algorithm_version,
        coverage_status=report.coverage_status,
        coverage_note=report.coverage_note,
        coverage=HistoryCoverageResponse.model_validate(report.coverage),
        bucket_minutes=report.bucket_minutes,
        total_positions=report.total_positions,
        unique_vessels=report.unique_vessels,
        missing_sog_count=report.missing_sog_count,
        missing_sog_rate=report.missing_sog_rate,
        mean_sog_knots=report.mean_sog_knots,
        max_sog_knots=report.max_sog_knots,
        denominator_description=report.denominator_description,
        buckets=[HistoryTimeBucketResponse.model_validate(b) for b in report.buckets],
        vessel_types=[HistoryVesselTypeResponse.model_validate(v) for v in report.vessel_types],
        provenance=HistoryProvenanceResponse.model_validate(report.provenance),
    )


@router.get("/tracks", response_model=HistoryTracksResponse)
def get_history_tracks(
    service: Annotated[HistoryAnalyticsService, Depends(get_history_analytics_service)],
    mmsi: Annotated[str | None, Query(min_length=9, max_length=9)] = None,
    min_longitude: Annotated[float | None, Query(ge=-180, le=180)] = None,
    min_latitude: Annotated[float | None, Query(ge=-90, le=90)] = None,
    max_longitude: Annotated[float | None, Query(ge=-180, le=180)] = None,
    max_latitude: Annotated[float | None, Query(ge=-90, le=90)] = None,
    start_at: datetime | None = None,
    end_at: datetime | None = None,
    gap_split_seconds: Annotated[int, Query(ge=60, le=7200)] = 900,
    max_vessels: Annotated[int, Query(ge=1, le=50)] = 20,
    max_points_per_vessel: Annotated[int, Query(ge=2, le=200)] = 100,
) -> HistoryTracksResponse:
    """Return bounded, gap-segmented historical vessel tracks for playback."""
    report = service.build_tracks(
        HistoryAnalyticsFilter(
            mmsi=mmsi,
            min_longitude=min_longitude,
            min_latitude=min_latitude,
            max_longitude=max_longitude,
            max_latitude=max_latitude,
            start_at=start_at,
            end_at=end_at,
        ),
        gap_split_seconds=gap_split_seconds,
        max_vessels=max_vessels,
        max_points_per_vessel=max_points_per_vessel,
    )
    return HistoryTracksResponse(
        generated_at=datetime.now(UTC),
        algorithm_version=report.algorithm_version,
        coverage_status=report.coverage_status,
        coverage_note=report.coverage_note,
        coverage=HistoryCoverageResponse.model_validate(report.coverage),
        gap_split_seconds=report.gap_split_seconds,
        max_vessels=report.max_vessels,
        max_points_per_vessel=report.max_points_per_vessel,
        truncated=report.truncated,
        sampling_disclosure=report.sampling_disclosure,
        tracks=[VesselTrackResponse.model_validate(track) for track in report.tracks],
        provenance=HistoryProvenanceResponse.model_validate(report.provenance),
    )


@router.get("/corridors", response_model=HistoryCorridorsResponse)
def get_history_corridors(
    service: Annotated[HistoryAnalyticsService, Depends(get_history_analytics_service)],
    min_longitude: Annotated[float | None, Query(ge=-180, le=180)] = None,
    min_latitude: Annotated[float | None, Query(ge=-90, le=90)] = None,
    max_longitude: Annotated[float | None, Query(ge=-180, le=180)] = None,
    max_latitude: Annotated[float | None, Query(ge=-90, le=90)] = None,
    start_at: datetime | None = None,
    end_at: datetime | None = None,
    grid_resolution_deg: Annotated[float, Query(ge=0.05, le=1.0)] = 0.15,
    limit: Annotated[int, Query(ge=1, le=250)] = 60,
) -> HistoryCorridorsResponse:
    """Return bounded spatial grid density cells derived from U.S.-water historical AIS."""
    report = service.build_corridors(
        HistoryAnalyticsFilter(
            min_longitude=min_longitude,
            min_latitude=min_latitude,
            max_longitude=max_longitude,
            max_latitude=max_latitude,
            start_at=start_at,
            end_at=end_at,
        ),
        grid_resolution_deg=grid_resolution_deg,
        limit=limit,
    )
    return HistoryCorridorsResponse(
        generated_at=datetime.now(UTC),
        algorithm_version=report.algorithm_version,
        coverage_status=report.coverage_status,
        coverage_note=report.coverage_note,
        coverage=HistoryCoverageResponse.model_validate(report.coverage),
        grid_resolution_deg=report.grid_resolution_deg,
        total_positions=report.total_positions,
        cells=[HistoryCorridorCellResponse.model_validate(cell) for cell in report.cells],
        provenance=HistoryProvenanceResponse.model_validate(report.provenance),
    )
