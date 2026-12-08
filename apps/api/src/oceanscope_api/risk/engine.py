from __future__ import annotations

import hashlib
import math
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime
from itertools import pairwise
from typing import Any, Literal, Protocol
from uuid import UUID, uuid4

from geoalchemy2.elements import WKTElement
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import ProgrammingError, SQLAlchemyError
from sqlalchemy.orm import Session

from oceanscope_api.core.errors import (
    ConflictError,
    DatabaseUnavailableError,
    InvalidQueryError,
    ResourceNotFoundError,
)
from oceanscope_api.earthquakes.models import EarthquakeEvent
from oceanscope_api.history.models import HistoricalAisPosition
from oceanscope_api.ocean.models import MarineForecastPoint
from oceanscope_api.ports.models import PortSourceRecord
from oceanscope_api.provenance.models import (
    DataSource,
    IngestionRun,
    IngestionStatus,
    RedistributionStatus,
)
from oceanscope_api.risk.models import REVIEW_STATUSES, MaritimeGeofence, RiskIndicatorReview
from oceanscope_api.status.contracts import SourceAvailabilityLookup

RISK_ENGINE_VERSION = "risk-rules-v1.0"
REVIEW_DISCLAIMER = (
    "Analytical indicator for human review only; not evidence of intent, wrongdoing, "
    "collision risk, regulatory violation, or navigational emergency."
)

Severity = Literal["info", "warning", "elevated"]
ReviewStatus = Literal["open", "acknowledged", "dismissed"]
ContentLabel = Literal["DERIVED", "MODEL DATA"]


@dataclass(frozen=True)
class RiskRuleDefinition:
    rule_id: str
    rule_version: str
    title: str
    category: Literal["seismic", "ais_motion", "ais_coverage", "marine_environment"]
    source_slug: str
    content_label: ContentLabel
    default_severity: Severity
    parameters: dict[str, Any]
    description: str
    disclaimer: str = REVIEW_DISCLAIMER


RISK_RULE_REGISTRY: tuple[RiskRuleDefinition, ...] = (
    RiskRuleDefinition(
        rule_id="seismic_port_proximity",
        rule_version="v1.0",
        title="Seismic Event Near Public Port",
        category="seismic",
        source_slug="usgs-earthquakes",
        content_label="DERIVED",
        default_severity="elevated",
        parameters={"min_magnitude": 3.5, "radius_km": 250.0},
        description=(
            "Flags USGS earthquake events of magnitude >= 3.5 within 250 km geodesic "
            "distance (PostGIS WGS 84 geography) of a publishable UN/LOCODE port."
        ),
    ),
    RiskRuleDefinition(
        rule_id="ais_high_speed_observation",
        rule_version="v1.0",
        title="High Speed Over Ground Observation (U.S. Historical AIS)",
        category="ais_motion",
        source_slug="noaa-marinecadastre-ais",
        content_label="DERIVED",
        default_severity="warning",
        parameters={"speed_threshold_knots": 18.0, "coverage": "U.S. waters archive"},
        description=(
            "Identifies vessels reporting SOG >= 18.0 knots in the bounded U.S.-water "
            "MarineCadastre archive for analyst review; AIS fields can be erroneous."
        ),
    ),
    RiskRuleDefinition(
        rule_id="ais_course_deviation",
        rule_version="v1.0",
        title="Rapid Course Over Ground Change (U.S. Historical AIS)",
        category="ais_motion",
        source_slug="noaa-marinecadastre-ais",
        content_label="DERIVED",
        default_severity="warning",
        parameters={
            "course_delta_deg": 60.0,
            "min_sog_knots": 3.0,
            "max_window_seconds": 600,
        },
        description=(
            "Computes shortest circular angular delta between consecutive COG reports "
            "while underway (>= 3.0 kt) within 10 minutes; sharp turns may reflect normal "
            "channel maneuvers or sensor jitter."
        ),
    ),
    RiskRuleDefinition(
        rule_id="ais_observation_gap",
        rule_version="v1.0",
        title="AIS Observation Gap in Track Window (U.S. Historical AIS)",
        category="ais_coverage",
        source_slug="noaa-marinecadastre-ais",
        content_label="DERIVED",
        default_severity="info",
        parameters={"gap_threshold_seconds": 300},
        description=(
            "Highlights consecutive reports for one MMSI separated by >= 300 seconds. "
            "Gaps frequently reflect receiver coverage, AIS reporting intervals, or "
            "archive bounds rather than transponder tampering."
        ),
    ),
    RiskRuleDefinition(
        rule_id="marine_wave_advisory",
        rule_version="v1.0",
        title="Elevated Modeled Wave Height or Ocean Current",
        category="marine_environment",
        source_slug="open-meteo-marine",
        content_label="MODEL DATA",
        default_severity="warning",
        parameters={"wave_height_m": 1.5, "current_velocity_kmh": 3.0},
        description=(
            "Highlights stored Open-Meteo Marine numerical model points meeting wave "
            ">= 1.5 m or ocean current >= 3.0 km/h thresholds. Output is MODEL DATA, not "
            "in-situ buoy observation."
        ),
    ),
)

VALID_RULE_IDS = frozenset(rule.rule_id for rule in RISK_RULE_REGISTRY)


@dataclass(frozen=True)
class SeismicPortMatch:
    event_id: str
    place: str | None
    magnitude: float
    depth_km: float
    tsunami: bool
    event_time: datetime
    longitude: float
    latitude: float
    port_id: UUID
    port_name: str
    port_un_locode: str | None
    port_country_code: str
    distance_km: float


@dataclass(frozen=True)
class AisObservationRow:
    mmsi: str
    vessel_name: str | None
    observed_at: datetime
    longitude: float
    latitude: float
    sog_knots: float | None
    cog_deg: float | None


@dataclass(frozen=True)
class MarinePointRow:
    request_key: str
    valid_at: datetime
    grid_longitude: float
    grid_latitude: float
    model: str
    wave_height_m: float | None
    wave_period_s: float | None
    ocean_current_velocity_kmh: float | None
    sea_surface_temperature_c: float | None


@dataclass(frozen=True)
class StoredReviewState:
    indicator_id: str
    review_status: ReviewStatus
    review_note: str | None
    reviewed_by: str | None
    updated_at: datetime


@dataclass(frozen=True)
class RiskIndicator:
    indicator_id: str
    rule_id: str
    rule_version: str
    severity: Severity
    title: str
    summary: str
    observed_at: datetime
    window_start: datetime
    window_end: datetime
    longitude: float
    latitude: float
    source_slug: str
    source_state: Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"]
    content_label: ContentLabel
    evidence: dict[str, Any]
    disclaimer: str
    review_status: ReviewStatus
    review_note: str | None
    reviewed_by: str | None
    review_updated_at: datetime | None


@dataclass(frozen=True)
class RiskIndicatorsReport:
    engine_version: str
    generated_at: datetime
    total_indicators: int
    counts_by_rule: dict[str, int]
    counts_by_severity: dict[str, int]
    counts_by_review_status: dict[str, int]
    indicators: tuple[RiskIndicator, ...]


@dataclass(frozen=True)
class CreateGeofenceCommand:
    name: str
    description: str | None
    min_longitude: float
    min_latitude: float
    max_longitude: float
    max_latitude: float


@dataclass(frozen=True)
class GeofenceSummary:
    id: UUID
    name: str
    description: str | None
    min_longitude: float
    min_latitude: float
    max_longitude: float
    max_latitude: float
    created_at: datetime
    historical_ais_positions: int
    historical_ais_vessels: int
    public_ports_inside: int


class RiskRepository(Protocol):
    def find_seismic_port_matches(
        self, *, min_magnitude: float, radius_km: float, limit: int
    ) -> tuple[SeismicPortMatch, ...]: ...

    def list_historical_ais_observations(self, *, limit: int) -> tuple[AisObservationRow, ...]: ...

    def list_marine_advisory_points(
        self,
        *,
        min_wave_height_m: float,
        min_current_kmh: float,
        limit: int,
    ) -> tuple[MarinePointRow, ...]: ...

    def get_reviews(self, indicator_ids: tuple[str, ...]) -> dict[str, StoredReviewState]: ...

    def upsert_review(
        self,
        *,
        indicator_id: str,
        rule_id: str,
        rule_version: str,
        review_status: ReviewStatus,
        review_note: str | None,
        reviewed_by: str | None,
    ) -> StoredReviewState: ...

    def list_geofences(self, *, limit: int = 50) -> tuple[GeofenceSummary, ...]: ...

    def create_geofence(self, command: CreateGeofenceCommand) -> GeofenceSummary: ...

    def delete_geofence(self, geofence_id: UUID) -> bool: ...


class SqlAlchemyRiskRepository:
    """PostGIS-backed deterministic evidence queries and review persistence."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def find_seismic_port_matches(
        self, *, min_magnitude: float, radius_km: float, limit: int
    ) -> tuple[SeismicPortMatch, ...]:
        radius_meters = radius_km * 1000.0
        latest_port_run = (
            select(IngestionRun.id)
            .join(DataSource, DataSource.id == IngestionRun.data_source_id)
            .where(
                DataSource.redistribution_status == RedistributionStatus.ALLOWED.value,
                DataSource.slug == "unece-unlocode",
                IngestionRun.status.in_(
                    (IngestionStatus.SUCCEEDED.value, IngestionStatus.PARTIAL.value)
                ),
                IngestionRun.source_version_id.is_not(None),
            )
            .order_by(IngestionRun.started_at.desc(), IngestionRun.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        latest_quake_run = (
            select(IngestionRun.id)
            .join(DataSource, DataSource.id == IngestionRun.data_source_id)
            .where(
                DataSource.slug == "usgs-earthquakes",
                DataSource.redistribution_status == RedistributionStatus.ALLOWED.value,
                IngestionRun.status.in_(
                    (IngestionStatus.SUCCEEDED.value, IngestionStatus.PARTIAL.value)
                ),
            )
            .order_by(IngestionRun.started_at.desc(), IngestionRun.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        distance_expr = func.ST_Distance(EarthquakeEvent.location, PortSourceRecord.location)
        # Deduplicate closest port per earthquake in SQL BEFORE applying LIMIT so dense coastlines
        # cannot starve other global earthquakes.
        per_event = (
            select(
                EarthquakeEvent.event_id.label("event_id"),
                EarthquakeEvent.place.label("place"),
                EarthquakeEvent.magnitude.label("magnitude"),
                EarthquakeEvent.depth_km.label("depth_km"),
                EarthquakeEvent.tsunami.label("tsunami"),
                EarthquakeEvent.event_time.label("event_time"),
                EarthquakeEvent.longitude.label("longitude"),
                EarthquakeEvent.latitude.label("latitude"),
                PortSourceRecord.id.label("port_id"),
                PortSourceRecord.name.label("port_name"),
                PortSourceRecord.un_locode.label("un_locode"),
                PortSourceRecord.country_code.label("country_code"),
                (distance_expr / 1000.0).label("distance_km"),
            )
            .distinct(EarthquakeEvent.event_id)
            .join(
                PortSourceRecord,
                func.ST_DWithin(EarthquakeEvent.location, PortSourceRecord.location, radius_meters),
            )
            .where(
                EarthquakeEvent.ingestion_run_id == latest_quake_run,
                EarthquakeEvent.magnitude.is_not(None),
                EarthquakeEvent.magnitude >= min_magnitude,
                PortSourceRecord.location.is_not(None),
                PortSourceRecord.ingestion_run_id == latest_port_run,
            )
            .order_by(EarthquakeEvent.event_id, distance_expr.asc())
            .subquery()
        )
        try:
            rows = self._session.execute(
                select(per_event)
                .order_by(per_event.c.magnitude.desc(), per_event.c.distance_km.asc())
                .limit(limit)
            ).all()
        except SQLAlchemyError as error:
            raise DatabaseUnavailableError(
                "seismic proximity query failed because the database is unavailable"
            ) from error

        return tuple(
            SeismicPortMatch(
                event_id=row.event_id,
                place=row.place,
                magnitude=float(row.magnitude),
                depth_km=float(row.depth_km),
                tsunami=bool(row.tsunami),
                event_time=row.event_time.astimezone(UTC),
                longitude=float(row.longitude),
                latitude=float(row.latitude),
                port_id=row.port_id,
                port_name=row.port_name,
                port_un_locode=row.un_locode,
                port_country_code=row.country_code,
                distance_km=round(float(row.distance_km), 2),
            )
            for row in rows
        )

    def list_historical_ais_observations(self, *, limit: int) -> tuple[AisObservationRow, ...]:
        try:
            rows = self._session.execute(
                select(
                    HistoricalAisPosition.mmsi,
                    HistoricalAisPosition.vessel_name,
                    HistoricalAisPosition.observed_at,
                    HistoricalAisPosition.longitude,
                    HistoricalAisPosition.latitude,
                    HistoricalAisPosition.sog_knots,
                    HistoricalAisPosition.cog_deg,
                )
                .order_by(HistoricalAisPosition.mmsi.asc(), HistoricalAisPosition.observed_at.asc())
                .limit(limit)
            ).all()
        except SQLAlchemyError as error:
            raise DatabaseUnavailableError(
                "historical AIS risk scan failed because the database is unavailable"
            ) from error
        return tuple(
            AisObservationRow(
                mmsi=row.mmsi,
                vessel_name=row.vessel_name,
                observed_at=row.observed_at.astimezone(UTC),
                longitude=float(row.longitude),
                latitude=float(row.latitude),
                sog_knots=float(row.sog_knots) if row.sog_knots is not None else None,
                cog_deg=float(row.cog_deg) if row.cog_deg is not None else None,
            )
            for row in rows
        )

    def list_marine_advisory_points(
        self,
        *,
        min_wave_height_m: float,
        min_current_kmh: float,
        limit: int,
    ) -> tuple[MarinePointRow, ...]:
        latest_marine_run = (
            select(IngestionRun.id)
            .join(DataSource, DataSource.id == IngestionRun.data_source_id)
            .where(
                DataSource.slug == "open-meteo-marine",
                DataSource.redistribution_status == RedistributionStatus.ALLOWED.value,
                IngestionRun.status.in_(
                    (IngestionStatus.SUCCEEDED.value, IngestionStatus.PARTIAL.value)
                ),
            )
            .order_by(IngestionRun.started_at.desc(), IngestionRun.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        per_key = (
            select(
                MarineForecastPoint.request_key.label("request_key"),
                MarineForecastPoint.valid_at.label("valid_at"),
                MarineForecastPoint.grid_longitude.label("grid_longitude"),
                MarineForecastPoint.grid_latitude.label("grid_latitude"),
                MarineForecastPoint.model.label("model"),
                MarineForecastPoint.wave_height_m.label("wave_height_m"),
                MarineForecastPoint.wave_period_s.label("wave_period_s"),
                MarineForecastPoint.ocean_current_velocity_kmh.label("ocean_current_velocity_kmh"),
                MarineForecastPoint.sea_surface_temperature_c.label("sea_surface_temperature_c"),
            )
            .distinct(MarineForecastPoint.request_key)
            .where(
                MarineForecastPoint.ingestion_run_id == latest_marine_run,
                (MarineForecastPoint.wave_height_m >= min_wave_height_m)
                | (MarineForecastPoint.ocean_current_velocity_kmh >= min_current_kmh),
            )
            .order_by(
                MarineForecastPoint.request_key,
                MarineForecastPoint.wave_height_m.desc().nullslast(),
                MarineForecastPoint.ocean_current_velocity_kmh.desc().nullslast(),
                MarineForecastPoint.valid_at.desc(),
            )
            .subquery()
        )
        try:
            rows = self._session.execute(
                select(per_key)
                .order_by(
                    per_key.c.wave_height_m.desc().nullslast(),
                    per_key.c.ocean_current_velocity_kmh.desc().nullslast(),
                    per_key.c.valid_at.desc(),
                )
                .limit(limit)
            ).all()
        except SQLAlchemyError as error:
            raise DatabaseUnavailableError(
                "marine advisory query failed because the database is unavailable"
            ) from error
        return tuple(
            MarinePointRow(
                request_key=row.request_key,
                valid_at=row.valid_at.astimezone(UTC),
                grid_longitude=float(row.grid_longitude),
                grid_latitude=float(row.grid_latitude),
                model=row.model,
                wave_height_m=float(row.wave_height_m) if row.wave_height_m is not None else None,
                wave_period_s=float(row.wave_period_s) if row.wave_period_s is not None else None,
                ocean_current_velocity_kmh=(
                    float(row.ocean_current_velocity_kmh)
                    if row.ocean_current_velocity_kmh is not None
                    else None
                ),
                sea_surface_temperature_c=(
                    float(row.sea_surface_temperature_c)
                    if row.sea_surface_temperature_c is not None
                    else None
                ),
            )
            for row in rows
        )

    def get_reviews(self, indicator_ids: tuple[str, ...]) -> dict[str, StoredReviewState]:
        if not indicator_ids:
            return {}
        try:
            # Savepoint ensures a missing review table never poisons the session.
            with self._session.begin_nested():
                rows = self._session.scalars(
                    select(RiskIndicatorReview).where(
                        RiskIndicatorReview.indicator_id.in_(indicator_ids)
                    )
                ).all()
        except ProgrammingError as error:
            orig_code = getattr(getattr(error, "orig", None), "sqlstate", None)
            if orig_code == "42P01" or "does not exist" in str(error).lower():
                return {}
            raise DatabaseUnavailableError("failed to read risk indicator review states") from error
        except SQLAlchemyError as error:
            raise DatabaseUnavailableError("failed to read risk indicator review states") from error
        return {
            row.indicator_id: StoredReviewState(
                indicator_id=row.indicator_id,
                review_status=_as_review_status(row.review_status),
                review_note=row.review_note,
                reviewed_by=row.reviewed_by,
                updated_at=row.updated_at.astimezone(UTC),
            )
            for row in rows
        }

    def upsert_review(
        self,
        *,
        indicator_id: str,
        rule_id: str,
        rule_version: str,
        review_status: ReviewStatus,
        review_note: str | None,
        reviewed_by: str | None,
    ) -> StoredReviewState:
        now = datetime.now(UTC)
        try:
            stmt = (
                pg_insert(RiskIndicatorReview)
                .values(
                    indicator_id=indicator_id,
                    rule_id=rule_id,
                    rule_version=rule_version,
                    review_status=review_status,
                    review_note=review_note,
                    reviewed_by=reviewed_by,
                    updated_at=now,
                )
                .on_conflict_do_update(
                    index_elements=[RiskIndicatorReview.indicator_id],
                    set_={
                        "review_status": review_status,
                        "review_note": review_note,
                        "reviewed_by": reviewed_by,
                        "updated_at": now,
                    },
                )
            )
            self._session.execute(stmt)
            self._session.commit()
        except SQLAlchemyError as error:
            self._session.rollback()
            raise DatabaseUnavailableError(
                "failed to persist risk review state because the database is unavailable"
            ) from error
        return StoredReviewState(
            indicator_id=indicator_id,
            review_status=review_status,
            review_note=review_note,
            reviewed_by=reviewed_by,
            updated_at=now,
        )

    def list_geofences(self, *, limit: int = 50) -> tuple[GeofenceSummary, ...]:
        try:
            fences = list(
                self._session.scalars(
                    select(MaritimeGeofence)
                    .order_by(MaritimeGeofence.created_at.desc())
                    .limit(limit)
                ).all()
            )
            return self._hydrate_geofences(fences)
        except SQLAlchemyError as error:
            raise DatabaseUnavailableError(
                "geofence listing failed because the database is unavailable"
            ) from error

    def create_geofence(self, command: CreateGeofenceCommand) -> GeofenceSummary:
        polygon_wkt = (
            f"POLYGON(("
            f"{command.min_longitude} {command.min_latitude}, "
            f"{command.max_longitude} {command.min_latitude}, "
            f"{command.max_longitude} {command.max_latitude}, "
            f"{command.min_longitude} {command.max_latitude}, "
            f"{command.min_longitude} {command.min_latitude}))"
        )
        fence = MaritimeGeofence(
            id=uuid4(),
            name=command.name.strip(),
            description=command.description.strip() if command.description else None,
            min_longitude=command.min_longitude,
            min_latitude=command.min_latitude,
            max_longitude=command.max_longitude,
            max_latitude=command.max_latitude,
            boundary=WKTElement(polygon_wkt, srid=4326),
            created_at=datetime.now(UTC),
        )
        try:
            self._session.add(fence)
            self._session.commit()
            return self._hydrate_geofence(fence)
        except SQLAlchemyError as error:
            self._session.rollback()
            raise DatabaseUnavailableError(
                "geofence creation failed because the database is unavailable"
            ) from error

    def delete_geofence(self, geofence_id: UUID) -> bool:
        try:
            result = self._session.execute(
                delete(MaritimeGeofence).where(MaritimeGeofence.id == geofence_id)
            )
            self._session.commit()
            return bool(getattr(result, "rowcount", 0))
        except SQLAlchemyError as error:
            self._session.rollback()
            raise DatabaseUnavailableError(
                "geofence deletion failed because the database is unavailable"
            ) from error

    def _hydrate_geofence(self, fence: MaritimeGeofence) -> GeofenceSummary:
        return self._hydrate_geofences([fence])[0]

    def _hydrate_geofences(self, fences: list[MaritimeGeofence]) -> tuple[GeofenceSummary, ...]:
        if not fences:
            return ()
        fence_ids = [fence.id for fence in fences]
        ais_rows = self._session.execute(
            select(
                MaritimeGeofence.id.label("fence_id"),
                func.count(HistoricalAisPosition.id).label("positions"),
                func.count(func.distinct(HistoricalAisPosition.mmsi)).label("vessels"),
            )
            .join(
                HistoricalAisPosition,
                func.ST_Intersects(HistoricalAisPosition.location, MaritimeGeofence.boundary),
            )
            .where(MaritimeGeofence.id.in_(fence_ids))
            .group_by(MaritimeGeofence.id)
        ).all()
        ais_by_fence = {
            row.fence_id: (int(row.positions or 0), int(row.vessels or 0)) for row in ais_rows
        }

        latest_usable_port_run = (
            select(IngestionRun.id)
            .where(
                IngestionRun.data_source_id == DataSource.id,
                IngestionRun.status.in_(
                    (IngestionStatus.SUCCEEDED.value, IngestionStatus.PARTIAL.value)
                ),
                IngestionRun.source_version_id.is_not(None),
            )
            .order_by(IngestionRun.started_at.desc(), IngestionRun.id.desc())
            .limit(1)
            .correlate(DataSource)
            .scalar_subquery()
        )
        port_rows = self._session.execute(
            select(
                MaritimeGeofence.id.label("fence_id"),
                func.count(PortSourceRecord.id).label("ports"),
            )
            .join(
                PortSourceRecord,
                func.ST_Intersects(PortSourceRecord.location, MaritimeGeofence.boundary),
            )
            .join(IngestionRun, IngestionRun.id == PortSourceRecord.ingestion_run_id)
            .join(DataSource, DataSource.id == IngestionRun.data_source_id)
            .where(
                MaritimeGeofence.id.in_(fence_ids),
                DataSource.redistribution_status == RedistributionStatus.ALLOWED.value,
                IngestionRun.id == latest_usable_port_run,
                PortSourceRecord.location.is_not(None),
            )
            .group_by(MaritimeGeofence.id)
        ).all()
        ports_by_fence = {row.fence_id: int(row.ports or 0) for row in port_rows}

        return tuple(
            GeofenceSummary(
                id=fence.id,
                name=fence.name,
                description=fence.description,
                min_longitude=float(fence.min_longitude),
                min_latitude=float(fence.min_latitude),
                max_longitude=float(fence.max_longitude),
                max_latitude=float(fence.max_latitude),
                created_at=fence.created_at.astimezone(UTC),
                historical_ais_positions=ais_by_fence.get(fence.id, (0, 0))[0],
                historical_ais_vessels=ais_by_fence.get(fence.id, (0, 0))[1],
                public_ports_inside=ports_by_fence.get(fence.id, 0),
            )
            for fence in fences
        )


class RiskEngineService:
    """Deterministic maritime risk and anomaly indicator evaluator."""

    def __init__(
        self,
        repository: RiskRepository,
        source_availability: SourceAvailabilityLookup | None = None,
    ) -> None:
        self._repository = repository
        self._source_availability = source_availability

    def list_rules(self) -> tuple[RiskRuleDefinition, ...]:
        return RISK_RULE_REGISTRY

    def evaluate(
        self,
        *,
        rule_id: str | None = None,
        severity: Severity | None = None,
        review_status: ReviewStatus | None = None,
        limit: int = 50,
    ) -> RiskIndicatorsReport:
        if not 1 <= limit <= 100:
            raise InvalidQueryError("limit must be between 1 and 100")
        if rule_id is not None and rule_id not in VALID_RULE_IDS:
            raise InvalidQueryError(f"unsupported rule_id: {rule_id}")

        states = {
            slug: self._source_state(slug)
            for slug in (
                "usgs-earthquakes",
                "noaa-marinecadastre-ais",
                "open-meteo-marine",
            )
        }

        candidates: list[RiskIndicator] = []
        if rule_id in (None, "seismic_port_proximity"):
            candidates.extend(self._evaluate_seismic(states["usgs-earthquakes"], max_items=30))
        if rule_id in (
            None,
            "ais_high_speed_observation",
            "ais_course_deviation",
            "ais_observation_gap",
        ):
            candidates.extend(
                self._evaluate_ais_rules(
                    states["noaa-marinecadastre-ais"],
                    selected_rule=rule_id,
                    max_per_rule=25,
                )
            )
        if rule_id in (None, "marine_wave_advisory"):
            candidates.extend(self._evaluate_marine(states["open-meteo-marine"], max_items=20))

        reviews = self._repository.get_reviews(tuple(item.indicator_id for item in candidates))
        hydrated = [_apply_review(item, reviews.get(item.indicator_id)) for item in candidates]
        hydrated.sort(
            key=lambda item: (
                {"elevated": 0, "warning": 1, "info": 2}[item.severity],
                -item.observed_at.timestamp(),
                item.indicator_id,
            )
        )

        counts_by_rule: dict[str, int] = defaultdict(int)
        counts_by_severity: dict[str, int] = defaultdict(int)
        counts_by_review: dict[str, int] = defaultdict(int)
        filtered: list[RiskIndicator] = []
        for item in hydrated:
            counts_by_rule[item.rule_id] += 1
            counts_by_severity[item.severity] += 1
            counts_by_review[item.review_status] += 1
            if severity is not None and item.severity != severity:
                continue
            if review_status is not None and item.review_status != review_status:
                continue
            filtered.append(item)

        return RiskIndicatorsReport(
            engine_version=RISK_ENGINE_VERSION,
            generated_at=datetime.now(UTC),
            total_indicators=len(filtered),
            counts_by_rule=dict(counts_by_rule),
            counts_by_severity=dict(counts_by_severity),
            counts_by_review_status=dict(counts_by_review),
            indicators=tuple(filtered[:limit]),
        )

    def update_review(
        self,
        *,
        indicator_id: str,
        rule_id: str,
        review_status: ReviewStatus,
        review_note: str | None = None,
        reviewed_by: str | None = None,
    ) -> StoredReviewState:
        cleaned_id = indicator_id.strip()
        if (
            not cleaned_id
            or len(cleaned_id) > 64
            or not all(ch.isalnum() or ch in ":._-" for ch in cleaned_id)
        ):
            raise InvalidQueryError("indicator_id must be 1..64 safe identifier characters")
        if rule_id not in VALID_RULE_IDS:
            raise InvalidQueryError(f"unsupported rule_id: {rule_id}")
        if review_status not in REVIEW_STATUSES:
            raise InvalidQueryError("review_status must be open, acknowledged, or dismissed")
        rule_version = next(
            rule.rule_version for rule in RISK_RULE_REGISTRY if rule.rule_id == rule_id
        )
        return self._repository.upsert_review(
            indicator_id=cleaned_id,
            rule_id=rule_id,
            rule_version=rule_version,
            review_status=review_status,
            review_note=review_note.strip() if review_note else None,
            reviewed_by=reviewed_by.strip() if reviewed_by else None,
        )

    def list_geofences(self) -> tuple[GeofenceSummary, ...]:
        return self._repository.list_geofences(limit=50)

    def create_geofence(self, command: CreateGeofenceCommand) -> GeofenceSummary:
        if not command.name.strip() or len(command.name.strip()) > 120:
            raise InvalidQueryError("geofence name must be 1..120 characters")
        coords = (
            command.min_longitude,
            command.min_latitude,
            command.max_longitude,
            command.max_latitude,
        )
        if not all(math.isfinite(val) for val in coords):
            raise InvalidQueryError("geofence coordinates must be finite")
        if not -180 <= command.min_longitude < command.max_longitude <= 180:
            raise InvalidQueryError("geofence longitude bounds must be ordered within [-180, 180]")
        if not -90 <= command.min_latitude < command.max_latitude <= 90:
            raise InvalidQueryError("geofence latitude bounds must be ordered within [-90, 90]")
        if command.max_longitude - command.min_longitude > 30:
            raise InvalidQueryError("geofence longitude span cannot exceed 30 degrees")
        if command.max_latitude - command.min_latitude > 30:
            raise InvalidQueryError("geofence latitude span cannot exceed 30 degrees")
        if len(self._repository.list_geofences(limit=50)) >= 50:
            raise ConflictError("maximum number of stored geofences (50) reached")
        return self._repository.create_geofence(command)

    def delete_geofence(self, geofence_id: UUID) -> None:
        if not self._repository.delete_geofence(geofence_id):
            raise ResourceNotFoundError(f"geofence {geofence_id} was not found")

    def _source_state(self, slug: str) -> Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"]:
        if self._source_availability is None:
            return "CACHED"
        snapshot = self._source_availability.get_source_availability(slug)
        return snapshot.state if snapshot is not None else "OFFLINE"

    def _evaluate_seismic(
        self,
        source_state: Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"],
        *,
        max_items: int,
    ) -> list[RiskIndicator]:
        matches = self._repository.find_seismic_port_matches(
            min_magnitude=3.5, radius_km=250.0, limit=max_items
        )
        results: list[RiskIndicator] = []
        for match in matches:
            severity: Severity = (
                "elevated" if match.magnitude >= 4.5 or match.tsunami else "warning"
            )
            indicator_id = deterministic_indicator_id(
                "seismic_port_proximity", "v1.0", match.event_id, str(match.port_id)
            )
            locode = match.port_un_locode or match.port_name
            results.append(
                RiskIndicator(
                    indicator_id=indicator_id,
                    rule_id="seismic_port_proximity",
                    rule_version="v1.0",
                    severity=severity,
                    title=f"M{match.magnitude:.1f} earthquake near {match.port_name} ({locode})",
                    summary=(
                        f"USGS event {match.event_id} occurred {match.distance_km:.1f} km "
                        f"(PostGIS geodesic distance) from {match.port_name} at depth "
                        f"{match.depth_km:.1f} km."
                    ),
                    observed_at=match.event_time,
                    window_start=match.event_time,
                    window_end=match.event_time,
                    longitude=match.longitude,
                    latitude=match.latitude,
                    source_slug="usgs-earthquakes",
                    source_state=source_state,
                    content_label="DERIVED",
                    evidence={
                        "event_id": match.event_id,
                        "place": match.place,
                        "magnitude": match.magnitude,
                        "depth_km": match.depth_km,
                        "tsunami_flag": match.tsunami,
                        "nearest_port_id": str(match.port_id),
                        "nearest_port_name": match.port_name,
                        "nearest_port_un_locode": match.port_un_locode,
                        "nearest_port_country": match.port_country_code,
                        "geodesic_distance_km": match.distance_km,
                        "distance_method": "PostGIS WGS 84 Geography ST_Distance",
                    },
                    disclaimer=REVIEW_DISCLAIMER,
                    review_status="open",
                    review_note=None,
                    reviewed_by=None,
                    review_updated_at=None,
                )
            )
        return results

    def _evaluate_ais_rules(
        self,
        source_state: Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"],
        *,
        selected_rule: str | None,
        max_per_rule: int,
    ) -> list[RiskIndicator]:
        rows = self._repository.list_historical_ais_observations(limit=6_000)
        by_mmsi: dict[str, list[AisObservationRow]] = defaultdict(list)
        for row in rows:
            by_mmsi[row.mmsi].append(row)

        high_speed: list[RiskIndicator] = []
        course_dev: list[RiskIndicator] = []
        obs_gaps: list[RiskIndicator] = []

        for mmsi in sorted(by_mmsi):
            track = sorted(by_mmsi[mmsi], key=lambda item: item.observed_at)
            # Rule 2: High speed observation (max one indicator per MMSI for highest SOG)
            if selected_rule in (None, "ais_high_speed_observation"):
                fast = [obs for obs in track if obs.sog_knots is not None and obs.sog_knots >= 18.0]
                if fast:
                    peak = max(fast, key=lambda obs: obs.sog_knots or 0.0)
                    assert peak.sog_knots is not None
                    indicator_id = deterministic_indicator_id(
                        "ais_high_speed_observation",
                        "v1.0",
                        mmsi,
                        peak.observed_at.isoformat(),
                    )
                    label = peak.vessel_name or f"MMSI {mmsi}"
                    high_speed.append(
                        RiskIndicator(
                            indicator_id=indicator_id,
                            rule_id="ais_high_speed_observation",
                            rule_version="v1.0",
                            severity="elevated" if peak.sog_knots >= 25.0 else "warning",
                            title=f"High SOG observation: {label} ({peak.sog_knots:.1f} kt)",
                            summary=(
                                f"MMSI {mmsi} reported SOG {peak.sog_knots:.1f} kt (threshold "
                                "18.0 kt) in the bounded U.S.-water historical archive; verify "
                                "transponder quality before drawing conclusions."
                            ),
                            observed_at=peak.observed_at,
                            window_start=track[0].observed_at,
                            window_end=track[-1].observed_at,
                            longitude=peak.longitude,
                            latitude=peak.latitude,
                            source_slug="noaa-marinecadastre-ais",
                            source_state=source_state,
                            content_label="DERIVED",
                            evidence={
                                "mmsi": mmsi,
                                "vessel_name": peak.vessel_name,
                                "sog_knots": peak.sog_knots,
                                "threshold_knots": 18.0,
                                "coverage": "U.S. waters (MarineCadastre bounded archive)",
                            },
                            disclaimer=REVIEW_DISCLAIMER,
                            review_status="open",
                            review_note=None,
                            reviewed_by=None,
                            review_updated_at=None,
                        )
                    )

            # Consecutive pair checks (Rule 3: Course deviation, Rule 4: Observation gap)
            best_turn: tuple[float, AisObservationRow, AisObservationRow] | None = None
            best_gap: tuple[float, AisObservationRow, AisObservationRow] | None = None
            for prev, curr in pairwise(track):
                delta_s = (curr.observed_at - prev.observed_at).total_seconds()
                if (
                    selected_rule in (None, "ais_course_deviation")
                    and 0 < delta_s <= 600
                    and prev.cog_deg is not None
                    and curr.cog_deg is not None
                    and (prev.sog_knots or 0.0) >= 3.0
                    and (curr.sog_knots or 0.0) >= 3.0
                ):
                    delta_deg = circular_angle_delta_deg(prev.cog_deg, curr.cog_deg)
                    if delta_deg >= 60.0 and (best_turn is None or delta_deg > best_turn[0]):
                        best_turn = (delta_deg, prev, curr)

                if (
                    selected_rule in (None, "ais_observation_gap")
                    and delta_s >= 300.0
                    and (best_gap is None or delta_s > best_gap[0])
                ):
                    best_gap = (delta_s, prev, curr)

            if best_turn is not None:
                delta_deg, prev, curr = best_turn
                indicator_id = deterministic_indicator_id(
                    "ais_course_deviation", "v1.0", mmsi, curr.observed_at.isoformat()
                )
                label = curr.vessel_name or f"MMSI {mmsi}"
                course_dev.append(
                    RiskIndicator(
                        indicator_id=indicator_id,
                        rule_id="ais_course_deviation",
                        rule_version="v1.0",
                        severity="warning",
                        title=f"Course change: {label} (delta {delta_deg:.1f} deg)",
                        summary=(
                            f"MMSI {mmsi} changed COG from {prev.cog_deg:.1f} deg to "
                            f"{curr.cog_deg:.1f} deg (circular delta {delta_deg:.1f} deg) in "
                            f"{(curr.observed_at - prev.observed_at).total_seconds():.0f} s; "
                            "may reflect routine channel navigation or sensor jitter."
                        ),
                        observed_at=curr.observed_at,
                        window_start=prev.observed_at,
                        window_end=curr.observed_at,
                        longitude=curr.longitude,
                        latitude=curr.latitude,
                        source_slug="noaa-marinecadastre-ais",
                        source_state=source_state,
                        content_label="DERIVED",
                        evidence={
                            "mmsi": mmsi,
                            "vessel_name": curr.vessel_name,
                            "previous_cog_deg": prev.cog_deg,
                            "current_cog_deg": curr.cog_deg,
                            "circular_delta_deg": round(delta_deg, 2),
                            "elapsed_seconds": round(
                                (curr.observed_at - prev.observed_at).total_seconds(), 1
                            ),
                            "sog_knots": curr.sog_knots,
                        },
                        disclaimer=REVIEW_DISCLAIMER,
                        review_status="open",
                        review_note=None,
                        reviewed_by=None,
                        review_updated_at=None,
                    )
                )

            if best_gap is not None:
                gap_s, prev, curr = best_gap
                indicator_id = deterministic_indicator_id(
                    "ais_observation_gap", "v1.0", mmsi, curr.observed_at.isoformat()
                )
                label = curr.vessel_name or f"MMSI {mmsi}"
                obs_gaps.append(
                    RiskIndicator(
                        indicator_id=indicator_id,
                        rule_id="ais_observation_gap",
                        rule_version="v1.0",
                        severity="info",
                        title=f"AIS observation gap: {label} ({gap_s / 60:.1f} min)",
                        summary=(
                            f"Consecutive historical observations for MMSI {mmsi} were separated "
                            f"by {gap_s:.0f} s (threshold 300 s). Gaps often reflect receiver "
                            "coverage, reporting interval, or archive bounds rather than intent."
                        ),
                        observed_at=curr.observed_at,
                        window_start=prev.observed_at,
                        window_end=curr.observed_at,
                        longitude=curr.longitude,
                        latitude=curr.latitude,
                        source_slug="noaa-marinecadastre-ais",
                        source_state=source_state,
                        content_label="DERIVED",
                        evidence={
                            "mmsi": mmsi,
                            "vessel_name": curr.vessel_name,
                            "gap_seconds": round(gap_s, 1),
                            "threshold_seconds": 300,
                            "coverage_caveat": (
                                "Observation gap may reflect receiver coverage or archive limits."
                            ),
                        },
                        disclaimer=REVIEW_DISCLAIMER,
                        review_status="open",
                        review_note=None,
                        reviewed_by=None,
                        review_updated_at=None,
                    )
                )

        high_speed.sort(key=lambda item: -(item.evidence.get("sog_knots") or 0.0))
        course_dev.sort(key=lambda item: -(item.evidence.get("circular_delta_deg") or 0.0))
        obs_gaps.sort(key=lambda item: -(item.evidence.get("gap_seconds") or 0.0))
        return high_speed[:max_per_rule] + course_dev[:max_per_rule] + obs_gaps[:max_per_rule]

    def _evaluate_marine(
        self,
        source_state: Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"],
        *,
        max_items: int,
    ) -> list[RiskIndicator]:
        rows = self._repository.list_marine_advisory_points(
            min_wave_height_m=1.5, min_current_kmh=3.0, limit=max_items * 2
        )
        # Keep the highest-wave timestamp per forecast grid request_key to stay concise
        best_by_key: dict[str, MarinePointRow] = {}
        for row in rows:
            if row.request_key not in best_by_key:
                best_by_key[row.request_key] = row
        results: list[RiskIndicator] = []
        for point in list(best_by_key.values())[:max_items]:
            indicator_id = deterministic_indicator_id(
                "marine_wave_advisory",
                "v1.0",
                point.request_key,
                point.valid_at.isoformat(),
            )
            wave = point.wave_height_m
            current = point.ocean_current_velocity_kmh
            severity: Severity = "elevated" if (wave or 0.0) >= 2.5 else "warning"
            results.append(
                RiskIndicator(
                    indicator_id=indicator_id,
                    rule_id="marine_wave_advisory",
                    rule_version="v1.0",
                    severity=severity,
                    title=(
                        f"Modeled wave advisory: {wave:.2f} m"
                        if wave is not None and wave >= 1.5
                        else f"Modeled ocean current advisory: {current:.2f} km/h"
                        if current is not None
                        else "Modeled marine sea-state advisory"
                    ),
                    summary=(
                        f"Open-Meteo Marine ({point.model}) grid cell "
                        f"({point.grid_latitude:.2f} deg, {point.grid_longitude:.2f} deg) at "
                        f"{point.valid_at.isoformat()} met sea-state threshold (MODEL DATA)."
                    ),
                    observed_at=point.valid_at,
                    window_start=point.valid_at,
                    window_end=point.valid_at,
                    longitude=point.grid_longitude,
                    latitude=point.grid_latitude,
                    source_slug="open-meteo-marine",
                    source_state=source_state,
                    content_label="MODEL DATA",
                    evidence={
                        "model": point.model,
                        "valid_at": point.valid_at.isoformat(),
                        "wave_height_m": point.wave_height_m,
                        "wave_period_s": point.wave_period_s,
                        "ocean_current_velocity_kmh": point.ocean_current_velocity_kmh,
                        "sea_surface_temperature_c": point.sea_surface_temperature_c,
                        "data_nature": "MODEL DATA (not in-situ buoy measurement)",
                    },
                    disclaimer=REVIEW_DISCLAIMER,
                    review_status="open",
                    review_note=None,
                    reviewed_by=None,
                    review_updated_at=None,
                )
            )
        return results


def circular_angle_delta_deg(angle_a: float, angle_b: float) -> float:
    """Return shortest unsigned circular angular difference in degrees within [0, 180]."""
    signed = ((angle_b - angle_a + 180.0) % 360.0) - 180.0
    return abs(signed)


def deterministic_indicator_id(*parts: str) -> str:
    payload = "|".join(parts).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()[:32]


def _apply_review(indicator: RiskIndicator, review: StoredReviewState | None) -> RiskIndicator:
    if review is None:
        return indicator
    return RiskIndicator(
        indicator_id=indicator.indicator_id,
        rule_id=indicator.rule_id,
        rule_version=indicator.rule_version,
        severity=indicator.severity,
        title=indicator.title,
        summary=indicator.summary,
        observed_at=indicator.observed_at,
        window_start=indicator.window_start,
        window_end=indicator.window_end,
        longitude=indicator.longitude,
        latitude=indicator.latitude,
        source_slug=indicator.source_slug,
        source_state=indicator.source_state,
        content_label=indicator.content_label,
        evidence=indicator.evidence,
        disclaimer=indicator.disclaimer,
        review_status=review.review_status,
        review_note=review.review_note,
        reviewed_by=review.reviewed_by,
        review_updated_at=review.updated_at,
    )


def _as_review_status(value: str) -> ReviewStatus:
    if value == "acknowledged":
        return "acknowledged"
    if value == "dismissed":
        return "dismissed"
    return "open"
