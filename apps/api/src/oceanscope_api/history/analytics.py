from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal, Protocol

from geoalchemy2 import Geometry
from sqlalchemy import ColumnElement, cast, func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from oceanscope_api.core.errors import (
    DatabaseUnavailableError,
    InvalidQueryError,
    SourceDataUnavailableError,
)
from oceanscope_api.history.models import HistoricalAisPosition
from oceanscope_api.provenance.models import (
    DataSource,
    IngestionRun,
    IngestionStatus,
    SourceVersion,
)
from oceanscope_api.status.contracts import SourceAvailabilityLookup

HISTORY_SOURCE_SLUG = "noaa-marinecadastre-ais"
HISTORY_COVERAGE_REGION = "U.S. waters (NOAA MarineCadastre bounded archive; not global)"
EARTH_RADIUS_METERS = 6_371_008.8
METERS_PER_NAUTICAL_MILE = 1_852.0
MAX_TRACK_SCAN_ROWS = 10_000


@dataclass(frozen=True)
class HistoryProvenance:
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


@dataclass(frozen=True)
class HistoryCoverageEnvelope:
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


@dataclass(frozen=True)
class HistoryAnalyticsFilter:
    min_longitude: float | None = None
    min_latitude: float | None = None
    max_longitude: float | None = None
    max_latitude: float | None = None
    start_at: datetime | None = None
    end_at: datetime | None = None
    vessel_type: int | None = None
    mmsi: str | None = None


@dataclass(frozen=True)
class HistoryStoredPoint:
    mmsi: str
    observed_at: datetime
    longitude: float
    latitude: float
    sog_knots: float | None
    cog_deg: float | None
    heading_deg: float | None
    vessel_name: str | None
    vessel_type: int | None


@dataclass(frozen=True)
class HistoryTimeBucket:
    bucket_start: datetime
    bucket_end: datetime
    position_count: int
    unique_vessels: int
    mean_sog_knots: float | None


@dataclass(frozen=True)
class HistoryVesselTypeCount:
    vessel_type: int | None
    label: str
    position_count: int
    unique_vessels: int
    share: float


@dataclass(frozen=True)
class HistorySummaryReport:
    algorithm_version: str
    coverage_status: Literal["COVERED", "NO COVERAGE"]
    coverage_note: str
    coverage: HistoryCoverageEnvelope
    bucket_minutes: int
    total_positions: int
    unique_vessels: int
    missing_sog_count: int
    missing_sog_rate: float | None
    mean_sog_knots: float | None
    max_sog_knots: float | None
    denominator_description: str
    buckets: tuple[HistoryTimeBucket, ...]
    vessel_types: tuple[HistoryVesselTypeCount, ...]
    provenance: HistoryProvenance


@dataclass(frozen=True)
class TrackPoint:
    observed_at: datetime
    longitude: float
    latitude: float
    sog_knots: float | None
    cog_deg: float | None
    heading_deg: float | None


@dataclass(frozen=True)
class VesselTrackSummary:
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
    segments: tuple[tuple[TrackPoint, ...], ...]


@dataclass(frozen=True)
class HistoryTracksReport:
    algorithm_version: str
    coverage_status: Literal["COVERED", "NO COVERAGE"]
    coverage_note: str
    coverage: HistoryCoverageEnvelope
    gap_split_seconds: int
    max_vessels: int
    max_points_per_vessel: int
    truncated: bool
    sampling_disclosure: str
    tracks: tuple[VesselTrackSummary, ...]
    provenance: HistoryProvenance


@dataclass(frozen=True)
class HistoryCorridorCell:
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


@dataclass(frozen=True)
class HistoryCorridorsReport:
    algorithm_version: str
    coverage_status: Literal["COVERED", "NO COVERAGE"]
    coverage_note: str
    coverage: HistoryCoverageEnvelope
    grid_resolution_deg: float
    total_positions: int
    cells: tuple[HistoryCorridorCell, ...]
    provenance: HistoryProvenance


class HistoryAnalyticsRepository(Protocol):
    def get_metadata(
        self,
    ) -> tuple[HistoryCoverageEnvelope, HistoryProvenance] | None: ...

    def list_positions(
        self,
        filters: HistoryAnalyticsFilter,
        *,
        limit: int,
    ) -> tuple[tuple[HistoryStoredPoint, ...], int]: ...


class SqlAlchemyHistoryAnalyticsRepository:
    """Bounded analytical queries over ingested MarineCadastre U.S.-water AIS positions."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def get_metadata(self) -> tuple[HistoryCoverageEnvelope, HistoryProvenance] | None:
        try:
            source_row = self._session.execute(
                select(
                    DataSource.slug,
                    DataSource.display_name,
                    DataSource.attribution_text,
                    SourceVersion.source_url,
                    SourceVersion.data_version,
                    SourceVersion.schema_version,
                    SourceVersion.published_at,
                    SourceVersion.retrieved_at,
                    IngestionRun.finished_at,
                    IngestionRun.source_state,
                    IngestionRun.cache_age_seconds,
                )
                .join(IngestionRun, IngestionRun.data_source_id == DataSource.id)
                .join(SourceVersion, SourceVersion.id == IngestionRun.source_version_id)
                .where(
                    DataSource.slug == HISTORY_SOURCE_SLUG,
                    IngestionRun.status.in_(
                        (IngestionStatus.SUCCEEDED.value, IngestionStatus.PARTIAL.value)
                    ),
                )
                .order_by(IngestionRun.started_at.desc(), IngestionRun.id.desc())
                .limit(1)
            ).one_or_none()
            if source_row is None or source_row.finished_at is None:
                return None

            stats = self._session.execute(
                select(
                    func.count(HistoricalAisPosition.id).label("cnt"),
                    func.count(func.distinct(HistoricalAisPosition.mmsi)).label("vessels"),
                    func.min(HistoricalAisPosition.longitude).label("min_lon"),
                    func.max(HistoricalAisPosition.longitude).label("max_lon"),
                    func.min(HistoricalAisPosition.latitude).label("min_lat"),
                    func.max(HistoricalAisPosition.latitude).label("max_lat"),
                    func.min(HistoricalAisPosition.observed_at).label("earliest_at"),
                    func.max(HistoricalAisPosition.observed_at).label("latest_at"),
                )
                .join(IngestionRun, IngestionRun.id == HistoricalAisPosition.ingestion_run_id)
                .join(DataSource, DataSource.id == IngestionRun.data_source_id)
                .where(
                    DataSource.slug == HISTORY_SOURCE_SLUG,
                    IngestionRun.status.in_(
                        (IngestionStatus.SUCCEEDED.value, IngestionStatus.PARTIAL.value)
                    ),
                )
            ).one()
        except SQLAlchemyError as error:
            raise DatabaseUnavailableError(
                "historical AIS metadata query failed because the database is unavailable"
            ) from error

        if not stats.cnt or stats.earliest_at is None or stats.latest_at is None:
            return None

        envelope = HistoryCoverageEnvelope(
            region=HISTORY_COVERAGE_REGION,
            is_global=False,
            min_longitude=float(stats.min_lon),
            min_latitude=float(stats.min_lat),
            max_longitude=float(stats.max_lon),
            max_latitude=float(stats.max_lat),
            earliest_at=stats.earliest_at.astimezone(UTC),
            latest_at=stats.latest_at.astimezone(UTC),
            stored_positions=int(stats.cnt),
            stored_vessels=int(stats.vessels or 0),
        )
        provenance = HistoryProvenance(
            source_slug=source_row.slug,
            source_display_name=source_row.display_name,
            source_url=source_row.source_url,
            attribution_text=source_row.attribution_text,
            data_version=source_row.data_version,
            schema_version=source_row.schema_version,
            published_at=source_row.published_at,
            retrieved_at=source_row.retrieved_at,
            ingested_at=source_row.finished_at,
            source_state=source_row.source_state,
            cache_age_seconds=source_row.cache_age_seconds,
        )
        return envelope, provenance

    def list_positions(
        self,
        filters: HistoryAnalyticsFilter,
        *,
        limit: int,
    ) -> tuple[tuple[HistoryStoredPoint, ...], int]:
        conditions: list[ColumnElement[bool]] = []
        if filters.min_longitude is not None:
            envelope = func.ST_MakeEnvelope(
                filters.min_longitude,
                filters.min_latitude,
                filters.max_longitude,
                filters.max_latitude,
                4326,
            )
            conditions.append(
                func.ST_Intersects(
                    cast(
                        HistoricalAisPosition.location,
                        Geometry(geometry_type="POINT", srid=4326),
                    ),
                    envelope,
                )
            )
        if filters.start_at is not None:
            conditions.append(HistoricalAisPosition.observed_at >= filters.start_at)
        if filters.end_at is not None:
            conditions.append(HistoricalAisPosition.observed_at <= filters.end_at)
        if filters.vessel_type is not None:
            conditions.append(HistoricalAisPosition.vessel_type == filters.vessel_type)
        if filters.mmsi is not None:
            conditions.append(HistoricalAisPosition.mmsi == filters.mmsi)

        try:
            total = int(
                self._session.scalar(
                    select(func.count(HistoricalAisPosition.id)).where(*conditions)
                )
                or 0
            )
            if total == 0:
                return (), 0

            rows = self._session.execute(
                select(
                    HistoricalAisPosition.mmsi,
                    HistoricalAisPosition.observed_at,
                    HistoricalAisPosition.longitude,
                    HistoricalAisPosition.latitude,
                    HistoricalAisPosition.sog_knots,
                    HistoricalAisPosition.cog_deg,
                    HistoricalAisPosition.heading_deg,
                    HistoricalAisPosition.vessel_name,
                    HistoricalAisPosition.vessel_type,
                )
                .where(*conditions)
                .order_by(HistoricalAisPosition.observed_at.asc(), HistoricalAisPosition.mmsi.asc())
                .limit(limit)
            ).all()
        except SQLAlchemyError as error:
            raise DatabaseUnavailableError(
                "historical AIS analytical query failed because the database is unavailable"
            ) from error

        points = tuple(
            HistoryStoredPoint(
                mmsi=row.mmsi,
                observed_at=row.observed_at.astimezone(UTC),
                longitude=float(row.longitude),
                latitude=float(row.latitude),
                sog_knots=float(row.sog_knots) if row.sog_knots is not None else None,
                cog_deg=float(row.cog_deg) if row.cog_deg is not None else None,
                heading_deg=float(row.heading_deg) if row.heading_deg is not None else None,
                vessel_name=row.vessel_name,
                vessel_type=row.vessel_type,
            )
            for row in rows
        )
        return points, total


class HistoryAnalyticsService:
    """Compute reproducible, coverage-aware historical AIS traffic analytics and tracks."""

    def __init__(
        self,
        repository: HistoryAnalyticsRepository,
        source_availability: SourceAvailabilityLookup | None = None,
    ) -> None:
        self._repository = repository
        self._source_availability = source_availability

    def summarize(
        self,
        filters: HistoryAnalyticsFilter,
        *,
        bucket_minutes: int = 2,
    ) -> HistorySummaryReport:
        _validate_filter(filters)
        if not 1 <= bucket_minutes <= 60:
            raise InvalidQueryError("bucket_minutes must be between 1 and 60")
        coverage, provenance = self._require_metadata()
        covered = _intersects_coverage(filters, coverage)
        if not covered:
            return HistorySummaryReport(
                algorithm_version="history-traffic-summary-v1",
                coverage_status="NO COVERAGE",
                coverage_note=(
                    "Requested spatial or temporal window does not intersect the stored "
                    "U.S.-water MarineCadastre archive."
                ),
                coverage=coverage,
                bucket_minutes=bucket_minutes,
                total_positions=0,
                unique_vessels=0,
                missing_sog_count=0,
                missing_sog_rate=None,
                mean_sog_knots=None,
                max_sog_knots=None,
                denominator_description="No stored observations in requested scope (NO COVERAGE).",
                buckets=(),
                vessel_types=(),
                provenance=provenance,
            )

        points, total_matching = self._repository.list_positions(filters, limit=MAX_TRACK_SCAN_ROWS)
        unique_mmsis = {p.mmsi for p in points}
        sog_values = [p.sog_knots for p in points if p.sog_knots is not None]
        missing_sog = len(points) - len(sog_values)
        missing_rate = round(missing_sog / len(points), 4) if points else None
        mean_sog = round(sum(sog_values) / len(sog_values), 2) if sog_values else None
        max_sog = round(max(sog_values), 2) if sog_values else None

        bucket_seconds = bucket_minutes * 60
        bucket_groups: dict[datetime, list[HistoryStoredPoint]] = defaultdict(list)
        for point in points:
            epoch_sec = int(point.observed_at.timestamp())
            floored = (epoch_sec // bucket_seconds) * bucket_seconds
            bucket_groups[datetime.fromtimestamp(floored, tz=UTC)].append(point)

        buckets: list[HistoryTimeBucket] = []
        for bucket_start in sorted(bucket_groups):
            group = bucket_groups[bucket_start]
            group_sogs = [p.sog_knots for p in group if p.sog_knots is not None]
            buckets.append(
                HistoryTimeBucket(
                    bucket_start=bucket_start,
                    bucket_end=bucket_start + timedelta(minutes=bucket_minutes),
                    position_count=len(group),
                    unique_vessels=len({p.mmsi for p in group}),
                    mean_sog_knots=(
                        round(sum(group_sogs) / len(group_sogs), 2) if group_sogs else None
                    ),
                )
            )

        type_groups: dict[int | None, list[HistoryStoredPoint]] = defaultdict(list)
        for point in points:
            type_groups[point.vessel_type].append(point)
        total_for_share = max(len(points), 1)
        vessel_types = tuple(
            HistoryVesselTypeCount(
                vessel_type=vtype,
                label=_vessel_type_label(vtype),
                position_count=len(group),
                unique_vessels=len({p.mmsi for p in group}),
                share=round(len(group) / total_for_share, 4),
            )
            for vtype, group in sorted(
                type_groups.items(), key=lambda pair: (-len(pair[1]), pair[0] or -1)
            )[:8]
        )

        sampled_note = (
            f"Sampled first {len(points)} of {total_matching} matching records."
            if total_matching > len(points)
            else f"Complete count over all {len(points)} stored U.S.-water positions in scope."
        )
        return HistorySummaryReport(
            algorithm_version="history-traffic-summary-v1",
            coverage_status="COVERED",
            coverage_note=(
                f"{HISTORY_COVERAGE_REGION}. Window {coverage.earliest_at.isoformat()} "
                f"to {coverage.latest_at.isoformat()}."
            ),
            coverage=coverage,
            bucket_minutes=bucket_minutes,
            total_positions=len(points),
            unique_vessels=len(unique_mmsis),
            missing_sog_count=missing_sog,
            missing_sog_rate=missing_rate,
            mean_sog_knots=mean_sog,
            max_sog_knots=max_sog,
            denominator_description=sampled_note,
            buckets=tuple(buckets),
            vessel_types=vessel_types,
            provenance=provenance,
        )

    def build_tracks(
        self,
        filters: HistoryAnalyticsFilter,
        *,
        gap_split_seconds: int = 900,
        max_vessels: int = 20,
        max_points_per_vessel: int = 100,
    ) -> HistoryTracksReport:
        _validate_filter(filters)
        if not 60 <= gap_split_seconds <= 7_200:
            raise InvalidQueryError("gap_split_seconds must be between 60 and 7200")
        if not 1 <= max_vessels <= 50:
            raise InvalidQueryError("max_vessels must be between 1 and 50")
        if not 2 <= max_points_per_vessel <= 200:
            raise InvalidQueryError("max_points_per_vessel must be between 2 and 200")

        coverage, provenance = self._require_metadata()
        if not _intersects_coverage(filters, coverage):
            return HistoryTracksReport(
                algorithm_version="history-track-segmentation-v1",
                coverage_status="NO COVERAGE",
                coverage_note=(
                    "Requested window lies outside the stored U.S.-water MarineCadastre archive."
                ),
                coverage=coverage,
                gap_split_seconds=gap_split_seconds,
                max_vessels=max_vessels,
                max_points_per_vessel=max_points_per_vessel,
                truncated=False,
                sampling_disclosure="No stored observations in requested scope (NO COVERAGE).",
                tracks=(),
                provenance=provenance,
            )

        points, total_matching = self._repository.list_positions(filters, limit=MAX_TRACK_SCAN_ROWS)
        by_mmsi: dict[str, list[HistoryStoredPoint]] = defaultdict(list)
        for point in points:
            by_mmsi[point.mmsi].append(point)

        # Prioritize vessels with the richest multi-point tracks (at least 2 observations)
        ranked_mmsis = sorted(
            by_mmsi.keys(),
            key=lambda mmsi: (-len(by_mmsi[mmsi]), mmsi),
        )
        selected_mmsis = ranked_mmsis[:max_vessels]
        truncated = len(ranked_mmsis) > max_vessels or total_matching > len(points)

        tracks: list[VesselTrackSummary] = []
        for mmsi in selected_mmsis:
            ordered = sorted(by_mmsi[mmsi], key=lambda item: item.observed_at)
            if len(ordered) > max_points_per_vessel:
                ordered = ordered[:max_points_per_vessel]
                truncated = True
            segments, gap_count, distance_m = _segment_vessel_track(ordered, gap_split_seconds)
            sogs = [item.sog_knots for item in ordered if item.sog_knots is not None]
            name = next((item.vessel_name for item in ordered if item.vessel_name), None)
            vtype = next(
                (item.vessel_type for item in ordered if item.vessel_type is not None), None
            )
            tracks.append(
                VesselTrackSummary(
                    mmsi=mmsi,
                    vessel_name=name,
                    vessel_type=vtype,
                    point_count=len(ordered),
                    segment_count=len(segments),
                    gap_count=gap_count,
                    total_distance_nm=round(distance_m / METERS_PER_NAUTICAL_MILE, 3),
                    mean_sog_knots=round(sum(sogs) / len(sogs), 2) if sogs else None,
                    max_sog_knots=round(max(sogs), 2) if sogs else None,
                    start_at=ordered[0].observed_at,
                    end_at=ordered[-1].observed_at,
                    segments=segments,
                )
            )

        disclosure = (
            f"Showing {len(tracks)} of {len(ranked_mmsis)} vessels (cap {max_vessels}, "
            f"{max_points_per_vessel} points/vessel); segments split at >{gap_split_seconds}s "
            "observation gap without interpolating unobserved intermediate positions."
        )
        return HistoryTracksReport(
            algorithm_version="history-track-segmentation-v1",
            coverage_status="COVERED",
            coverage_note=HISTORY_COVERAGE_REGION,
            coverage=coverage,
            gap_split_seconds=gap_split_seconds,
            max_vessels=max_vessels,
            max_points_per_vessel=max_points_per_vessel,
            truncated=truncated,
            sampling_disclosure=disclosure,
            tracks=tuple(tracks),
            provenance=provenance,
        )

    def build_corridors(
        self,
        filters: HistoryAnalyticsFilter,
        *,
        grid_resolution_deg: float = 0.15,
        limit: int = 60,
    ) -> HistoryCorridorsReport:
        _validate_filter(filters)
        if not 0.05 <= grid_resolution_deg <= 1.0:
            raise InvalidQueryError("grid_resolution_deg must be between 0.05 and 1.0")
        if not 1 <= limit <= 250:
            raise InvalidQueryError("limit must be between 1 and 250")

        coverage, provenance = self._require_metadata()
        if not _intersects_coverage(filters, coverage):
            return HistoryCorridorsReport(
                algorithm_version="history-grid-density-v1",
                coverage_status="NO COVERAGE",
                coverage_note=(
                    "Requested window lies outside the stored U.S.-water MarineCadastre archive."
                ),
                coverage=coverage,
                grid_resolution_deg=grid_resolution_deg,
                total_positions=0,
                cells=(),
                provenance=provenance,
            )

        points, total_matching = self._repository.list_positions(filters, limit=MAX_TRACK_SCAN_ROWS)
        grid: dict[tuple[int, int], list[HistoryStoredPoint]] = defaultdict(list)
        for point in points:
            ix = math.floor(point.longitude / grid_resolution_deg)
            iy = math.floor(point.latitude / grid_resolution_deg)
            grid[(ix, iy)].append(point)

        total_positions = len(points)
        denominator = max(total_positions, 1)
        ranked = sorted(grid.items(), key=lambda item: (-len(item[1]), item[0]))[:limit]
        cells: list[HistoryCorridorCell] = []
        for (ix, iy), group in ranked:
            min_lon = round(ix * grid_resolution_deg, 4)
            max_lon = round((ix + 1) * grid_resolution_deg, 4)
            min_lat = round(iy * grid_resolution_deg, 4)
            max_lat = round((iy + 1) * grid_resolution_deg, 4)
            sogs = [p.sog_knots for p in group if p.sog_knots is not None]
            cells.append(
                HistoryCorridorCell(
                    cell_id=f"cell_{ix}_{iy}",
                    center_longitude=round((min_lon + max_lon) / 2, 4),
                    center_latitude=round((min_lat + max_lat) / 2, 4),
                    min_longitude=min_lon,
                    min_latitude=min_lat,
                    max_longitude=max_lon,
                    max_latitude=max_lat,
                    position_count=len(group),
                    unique_vessels=len({p.mmsi for p in group}),
                    mean_sog_knots=round(sum(sogs) / len(sogs), 2) if sogs else None,
                    density_share=round(len(group) / denominator, 4),
                )
            )

        note = HISTORY_COVERAGE_REGION
        if total_matching > total_positions:
            note = (
                f"{HISTORY_COVERAGE_REGION} (truncated: analyzed earliest "
                f"{total_positions} of {total_matching} matching positions)"
            )
        return HistoryCorridorsReport(
            algorithm_version="history-grid-density-v1",
            coverage_status="COVERED",
            coverage_note=note,
            coverage=coverage,
            grid_resolution_deg=grid_resolution_deg,
            total_positions=total_positions,
            cells=tuple(cells),
            provenance=provenance,
        )

    def _require_metadata(self) -> tuple[HistoryCoverageEnvelope, HistoryProvenance]:
        availability = None
        if self._source_availability is not None:
            availability = self._source_availability.get_source_availability(HISTORY_SOURCE_SLUG)
            if availability is None or not availability.has_usable_data:
                raise SourceDataUnavailableError(
                    "NOAA MarineCadastre historical AIS data is unavailable"
                )
        metadata = self._repository.get_metadata()
        if metadata is None:
            raise SourceDataUnavailableError(
                "NOAA MarineCadastre historical AIS archive has not been ingested"
            )
        envelope, provenance = metadata
        if availability is not None:
            provenance = HistoryProvenance(
                source_slug=provenance.source_slug,
                source_display_name=provenance.source_display_name,
                source_url=provenance.source_url,
                attribution_text=provenance.attribution_text,
                data_version=provenance.data_version,
                schema_version=provenance.schema_version,
                published_at=provenance.published_at,
                retrieved_at=provenance.retrieved_at,
                ingested_at=provenance.ingested_at,
                source_state=availability.state,
                cache_age_seconds=availability.cache_age_seconds,
            )
        return envelope, provenance


def haversine_meters(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    """Compute great-circle distance in meters on WGS 84 mean Earth sphere."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    sin_dphi = math.sin(dphi / 2.0)
    sin_dlambda = math.sin(dlambda / 2.0)
    a = sin_dphi * sin_dphi + math.cos(phi1) * math.cos(phi2) * sin_dlambda * sin_dlambda
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return EARTH_RADIUS_METERS * c


def _segment_vessel_track(
    points: list[HistoryStoredPoint],
    gap_split_seconds: int,
) -> tuple[tuple[tuple[TrackPoint, ...], ...], int, float]:
    segments: list[list[TrackPoint]] = []
    current: list[TrackPoint] = []
    gap_count = 0
    total_distance_m = 0.0
    previous: HistoryStoredPoint | None = None

    for point in points:
        track_point = TrackPoint(
            observed_at=point.observed_at,
            longitude=point.longitude,
            latitude=point.latitude,
            sog_knots=point.sog_knots,
            cog_deg=point.cog_deg,
            heading_deg=point.heading_deg,
        )
        if previous is not None:
            delta_s = (point.observed_at - previous.observed_at).total_seconds()
            if delta_s > gap_split_seconds:
                gap_count += 1
                segments.append(current)
                current = [track_point]
            else:
                total_distance_m += haversine_meters(
                    previous.longitude, previous.latitude, point.longitude, point.latitude
                )
                current.append(track_point)
        else:
            current.append(track_point)
        previous = point

    if current:
        segments.append(current)
    return tuple(tuple(seg) for seg in segments), gap_count, total_distance_m


def _validate_filter(filters: HistoryAnalyticsFilter) -> None:
    bounds = (
        filters.min_longitude,
        filters.min_latitude,
        filters.max_longitude,
        filters.max_latitude,
    )
    if any(value is not None for value in bounds) and not all(
        value is not None for value in bounds
    ):
        raise InvalidQueryError("all four viewport bounds must be provided together")
    if all(value is not None for value in bounds):
        min_lon, min_lat, max_lon, max_lat = bounds
        assert min_lon is not None and min_lat is not None
        assert max_lon is not None and max_lat is not None
        if min_lon >= max_lon:
            raise InvalidQueryError("min_longitude must be less than max_longitude")
        if min_lat >= max_lat:
            raise InvalidQueryError("min_latitude must be less than max_latitude")
    if filters.start_at is not None and (
        filters.start_at.tzinfo is None or filters.start_at.utcoffset() is None
    ):
        raise InvalidQueryError("start_at must include an explicit UTC/timezone offset")
    if filters.end_at is not None and (
        filters.end_at.tzinfo is None or filters.end_at.utcoffset() is None
    ):
        raise InvalidQueryError("end_at must include an explicit UTC/timezone offset")
    if (
        filters.start_at is not None
        and filters.end_at is not None
        and filters.start_at.astimezone(UTC) > filters.end_at.astimezone(UTC)
    ):
        raise InvalidQueryError("start_at cannot be after end_at")
    if filters.mmsi is not None:
        mmsi = filters.mmsi.strip()
        if len(mmsi) != 9 or not mmsi.isdigit():
            raise InvalidQueryError("mmsi must be a nine-digit string")


def _intersects_coverage(
    filters: HistoryAnalyticsFilter,
    coverage: HistoryCoverageEnvelope,
) -> bool:
    if filters.min_longitude is not None:
        assert filters.max_longitude is not None
        assert filters.min_latitude is not None
        assert filters.max_latitude is not None
        if (
            filters.max_longitude < coverage.min_longitude
            or filters.min_longitude > coverage.max_longitude
            or filters.max_latitude < coverage.min_latitude
            or filters.min_latitude > coverage.max_latitude
        ):
            return False
    if filters.start_at is not None and filters.start_at.astimezone(UTC) > coverage.latest_at:
        return False
    return not (
        filters.end_at is not None and filters.end_at.astimezone(UTC) < coverage.earliest_at
    )


def _vessel_type_label(vessel_type: int | None) -> str:
    if vessel_type is None:
        return "Unspecified"
    if 70 <= vessel_type <= 79:
        return "Cargo"
    if 80 <= vessel_type <= 89:
        return "Tanker"
    if 60 <= vessel_type <= 69:
        return "Passenger"
    if 30 <= vessel_type <= 39:
        return "Fishing / Towing"
    if 50 <= vessel_type <= 59:
        return "Special Craft / Tug"
    return f"AIS Type {vessel_type}"
