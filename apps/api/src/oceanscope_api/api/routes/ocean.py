from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from oceanscope_api.core.auth import can_force_refresh
from oceanscope_api.db.session import get_session
from oceanscope_api.hazards.eonet import NasaEonetService, get_eonet_service
from oceanscope_api.ocean.buoys import NoaaNdbcBuoyService, get_ndbc_buoy_service
from oceanscope_api.ocean.cables import SubmarineCableService, get_submarine_cable_service
from oceanscope_api.ocean.contracts import MarineForecastQuery
from oceanscope_api.ocean.corridors import build_maritime_corridors_snapshot
from oceanscope_api.ocean.repository import SqlAlchemyMarineForecastRepository
from oceanscope_api.ocean.route_planner import build_great_circle_route_plan
from oceanscope_api.ocean.service import MarineForecastQueryService
from oceanscope_api.ocean.weather_field import (
    MarineWeatherFieldService,
    get_weather_field_service,
)
from oceanscope_api.status.repository import SqlAlchemySourceStatusRepository
from oceanscope_api.status.service import SourceStatusService

router = APIRouter(prefix="/ocean", tags=["ocean"])

FORECAST_WARNING = (
    "Model forecast with coastal limitations; not for navigation, collision avoidance, "
    "or emergency decisions."
)


class MarineForecastProvenanceResponse(BaseModel):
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
    normalized_at: datetime
    source_state: Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"]
    cache_age_seconds: int | None


class MarineForecastRecordResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    requested_latitude: float
    requested_longitude: float
    grid_latitude: float
    grid_longitude: float
    valid_at: datetime
    model: str
    wave_height_m: float | None
    wave_direction_deg: float | None
    wave_period_s: float | None
    sea_surface_temperature_c: float | None
    ocean_current_velocity_kmh: float | None
    ocean_current_direction_deg: float | None
    sea_level_height_msl_m: float | None
    units: dict[str, str]
    quality_flags: list[str]
    provenance: MarineForecastProvenanceResponse


class MarineForecastQueryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    coverage: str
    warning: str
    total: int
    limit: int
    offset: int
    records: list[MarineForecastRecordResponse]


def get_marine_forecast_query_service(
    session: Annotated[Session, Depends(get_session)],
) -> MarineForecastQueryService:
    return MarineForecastQueryService(
        SqlAlchemyMarineForecastRepository(session),
        SourceStatusService(SqlAlchemySourceStatusRepository(session)),
    )


@router.get("/forecast", response_model=MarineForecastQueryResponse)
def query_marine_forecast(
    service: Annotated[MarineForecastQueryService, Depends(get_marine_forecast_query_service)],
    latitude: Annotated[float, Query(ge=-90, le=90)],
    longitude: Annotated[float, Query(ge=-180, le=180)],
    start_at: datetime,
    end_at: datetime,
    limit: Annotated[int, Query(ge=1, le=168)] = 168,
    offset: Annotated[int, Query(ge=0, le=1000)] = 0,
) -> MarineForecastQueryResponse:
    """Return the latest stored forecast for a requested point and bounded time window."""
    result = service.query(
        MarineForecastQuery(
            latitude=latitude,
            longitude=longitude,
            start_at=start_at,
            end_at=end_at,
            limit=limit,
            offset=offset,
        )
    )
    return MarineForecastQueryResponse(
        generated_at=datetime.now(UTC),
        coverage="Latest stored Open-Meteo forecast matching the requested coordinate",
        warning=FORECAST_WARNING,
        total=result.total,
        limit=limit,
        offset=offset,
        records=[
            MarineForecastRecordResponse(
                id=record.id,
                requested_latitude=record.requested_latitude,
                requested_longitude=record.requested_longitude,
                grid_latitude=record.grid_latitude,
                grid_longitude=record.grid_longitude,
                valid_at=record.valid_at,
                model=record.model,
                wave_height_m=record.wave_height_m,
                wave_direction_deg=record.wave_direction_deg,
                wave_period_s=record.wave_period_s,
                sea_surface_temperature_c=record.sea_surface_temperature_c,
                ocean_current_velocity_kmh=record.ocean_current_velocity_kmh,
                ocean_current_direction_deg=record.ocean_current_direction_deg,
                sea_level_height_msl_m=record.sea_level_height_msl_m,
                units=dict(record.units),
                quality_flags=list(record.quality_flags),
                provenance=MarineForecastProvenanceResponse.model_validate(record),
            )
            for record in result.records
        ],
    )


class WeatherFieldStationResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    station_id: str
    name: str
    region: str
    latitude: float
    longitude: float
    grid_latitude: float | None
    grid_longitude: float | None
    observed_at: str | None
    wind_speed_kn: float | None
    wind_direction_deg: float | None
    wind_gusts_kn: float | None
    pressure_hpa: float | None
    air_temperature_c: float | None
    wave_height_m: float | None
    wave_direction_deg: float | None
    wave_period_s: float | None
    sea_surface_temperature_c: float | None
    ocean_current_velocity_kmh: float | None
    ocean_current_direction_deg: float | None


class WeatherFieldResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    content_label: Literal["MODEL DATA"]
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    warning: str
    source_urls: list[str]
    stations: list[WeatherFieldStationResponse]


class PointWeatherHourResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    valid_at: str
    wind_speed_kn: float | None
    wind_direction_deg: float | None
    wind_gusts_kn: float | None
    pressure_hpa: float | None
    air_temperature_c: float | None
    wave_height_m: float | None
    wave_direction_deg: float | None
    wave_period_s: float | None
    sea_surface_temperature_c: float | None
    ocean_current_velocity_kmh: float | None
    ocean_current_direction_deg: float | None


class PointWeatherResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    requested_latitude: float
    requested_longitude: float
    grid_latitude: float | None
    grid_longitude: float | None
    content_label: Literal["MODEL DATA"]
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    marine_coverage: Literal["COVERED", "NO COVERAGE", "DATA UNAVAILABLE"]
    attribution_text: str
    warning: str
    source_urls: list[str]
    hours: list[PointWeatherHourResponse]


def get_weather_field_dependency() -> MarineWeatherFieldService:
    return get_weather_field_service()


@router.get("/weather-field", response_model=WeatherFieldResponse)
def get_weather_field(
    request: Request,
    service: Annotated[MarineWeatherFieldService, Depends(get_weather_field_dependency)],
    refresh: bool = False,
) -> WeatherFieldResponse:
    """Return real Open-Meteo marine wind, wave, and ocean current vectors for 18 global lanes."""
    force_refresh = refresh and can_force_refresh(request, cooldown_key="ocean:weather-field")
    snapshot = service.get_weather_field(force_refresh=force_refresh)
    return WeatherFieldResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        content_label=snapshot.content_label,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        attribution_text=snapshot.attribution_text,
        warning=snapshot.warning,
        source_urls=list(snapshot.source_urls),
        stations=[WeatherFieldStationResponse.model_validate(item) for item in snapshot.stations],
    )


@router.get("/point", response_model=PointWeatherResponse)
def get_point_weather(
    service: Annotated[MarineWeatherFieldService, Depends(get_weather_field_dependency)],
    latitude: Annotated[float, Query(ge=-90, le=90)],
    longitude: Annotated[float, Query(ge=-180, le=180)],
) -> PointWeatherResponse:
    """Return bounded 24-hour Open-Meteo wind and marine model forecast for one WGS 84 point."""
    snapshot = service.get_point_weather(latitude=latitude, longitude=longitude)
    return PointWeatherResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        requested_latitude=snapshot.requested_latitude,
        requested_longitude=snapshot.requested_longitude,
        grid_latitude=snapshot.grid_latitude,
        grid_longitude=snapshot.grid_longitude,
        content_label=snapshot.content_label,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        marine_coverage=snapshot.marine_coverage,
        attribution_text=snapshot.attribution_text,
        warning=snapshot.warning,
        source_urls=list(snapshot.source_urls),
        hours=[PointWeatherHourResponse.model_validate(hour) for hour in snapshot.hours],
    )


class GlobalGridCellResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    latitude: float
    longitude: float
    observed_at: str | None
    temperature_2m_c: float | None
    wind_speed_kn: float | None
    wind_direction_deg: float | None
    pressure_hpa: float | None
    cloud_cover_pct: float | None
    sea_surface_temperature_c: float | None
    wave_height_m: float | None
    wave_direction_deg: float | None
    ocean_current_velocity_kmh: float | None
    ocean_current_direction_deg: float | None


class GlobalWeatherGridResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    content_label: Literal["MODEL DATA"]
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    warning: str
    source_urls: list[str]
    latitudes: list[float]
    longitudes: list[float]
    cells: list[GlobalGridCellResponse]


@router.get("/global-grid", response_model=GlobalWeatherGridResponse)
def get_global_weather_grid(
    request: Request,
    service: Annotated[MarineWeatherFieldService, Depends(get_weather_field_dependency)],
    refresh: bool = False,
) -> GlobalWeatherGridResponse:
    """Return a uniform 9x18 global Open-Meteo temperature, wind, and ocean current grid."""
    force_refresh = refresh and can_force_refresh(request, cooldown_key="ocean:global-grid")
    snapshot = service.get_global_grid(force_refresh=force_refresh)
    return GlobalWeatherGridResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        content_label=snapshot.content_label,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        attribution_text=snapshot.attribution_text,
        warning=snapshot.warning,
        source_urls=list(snapshot.source_urls),
        latitudes=list(snapshot.latitudes),
        longitudes=list(snapshot.longitudes),
        cells=[GlobalGridCellResponse.model_validate(cell) for cell in snapshot.cells],
    )


class CorridorWaypointResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    latitude: float
    longitude: float


class MaritimeCorridorResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    corridor_id: str
    name: str
    region: str
    origin_locode: str
    origin_name: str
    destination_locode: str
    destination_name: str
    chokepoints: list[str]
    distance_nm: int
    waypoints: list[CorridorWaypointResponse]
    nearest_station_name: str | None
    wind_speed_kn: float | None
    wave_height_m: float | None
    ocean_current_velocity_kmh: float | None
    sea_state_summary: str


class MaritimeCorridorsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    content_label: Literal["DERIVED"]
    corridor_kind: Literal["REFERENCE MARITIME CORRIDOR"]
    weather_source_state: Literal["LIVE", "CACHED", "OFFLINE"]
    attribution_text: str
    warning: str
    total_corridors: int
    corridors: list[MaritimeCorridorResponse]


@router.get("/maritime-corridors", response_model=MaritimeCorridorsResponse)
def get_maritime_corridors(
    service: Annotated[MarineWeatherFieldService, Depends(get_weather_field_dependency)],
) -> MaritimeCorridorsResponse:
    """Return reference global shipping corridors enriched with live Open-Meteo sea state."""
    snapshot = build_maritime_corridors_snapshot(service)
    return MaritimeCorridorsResponse(
        generated_at=snapshot.generated_at,
        content_label=snapshot.content_label,
        corridor_kind=snapshot.corridor_kind,
        weather_source_state=snapshot.weather_source_state,
        attribution_text=snapshot.attribution_text,
        warning=snapshot.warning,
        total_corridors=snapshot.total_corridors,
        corridors=[MaritimeCorridorResponse.model_validate(item) for item in snapshot.corridors],
    )


class CablePointResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    latitude: float
    longitude: float


class SubmarineCableResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    cable_id: str
    name: str
    color: str
    length_km_est: int
    segments: list[list[CablePointResponse]]


class SubmarineCablesResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    warning: str
    source_urls: list[str]
    total_catalog_cables: int
    returned_cables: int
    cables: list[SubmarineCableResponse]


def get_submarine_cable_dependency() -> SubmarineCableService:
    return get_submarine_cable_service()


@router.get("/submarine-cables", response_model=SubmarineCablesResponse)
def get_submarine_cables(
    request: Request,
    service: Annotated[SubmarineCableService, Depends(get_submarine_cable_dependency)],
    refresh: bool = False,
) -> SubmarineCablesResponse:
    """Return downsampled official TeleGeography global submarine fiber-optic cables."""
    force_refresh = refresh and can_force_refresh(request, cooldown_key="ocean:submarine-cables")
    snapshot = service.get_cables(force_refresh=force_refresh)
    return SubmarineCablesResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        attribution_text=snapshot.attribution_text,
        warning=snapshot.warning,
        source_urls=list(snapshot.source_urls),
        total_catalog_cables=snapshot.total_catalog_cables,
        returned_cables=snapshot.returned_cables,
        cables=[SubmarineCableResponse.model_validate(item) for item in snapshot.cables],
    )


class NdbcBuoyResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    station_id: str
    latitude: float
    longitude: float
    observed_at: str
    wind_direction_deg: int | None
    wind_speed_kn: float | None
    wind_gust_kn: float | None
    wave_height_m: float | None
    dominant_wave_period_s: float | None
    pressure_hpa: float | None
    air_temp_c: float | None
    water_temp_c: float | None
    station_url: str


class NdbcBuoysSnapshotResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: list[str]
    total_catalog_stations: int
    returned_stations: int
    buoys: list[NdbcBuoyResponse]


def get_ndbc_buoy_dependency() -> NoaaNdbcBuoyService:
    return get_ndbc_buoy_service()


@router.get("/buoys", response_model=NdbcBuoysSnapshotResponse)
def get_live_ndbc_buoys(
    request: Request,
    service: Annotated[NoaaNdbcBuoyService, Depends(get_ndbc_buoy_dependency)],
    refresh: bool = False,
) -> NdbcBuoysSnapshotResponse:
    """Return live in-situ NOAA NDBC physical ocean buoy measurements."""
    force_refresh = refresh and can_force_refresh(request, cooldown_key="ocean:buoys")
    snapshot = service.get_buoys(force_refresh=force_refresh)
    return NdbcBuoysSnapshotResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        attribution_text=snapshot.attribution_text,
        coverage=snapshot.coverage,
        warning=snapshot.warning,
        source_urls=list(snapshot.source_urls),
        total_catalog_stations=snapshot.total_catalog_stations,
        returned_stations=snapshot.returned_stations,
        buoys=[NdbcBuoyResponse.model_validate(item) for item in snapshot.buoys],
    )


class RouteWaypointResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    latitude: float
    longitude: float
    cumulative_nm: int


class SpeedEtaEstimateResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    label: str
    speed_kn: float
    hours: float
    days: float


class RouteHazardHitResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    source: str
    title: str
    distance_km: int
    latitude: float
    longitude: float


class RoutePlanResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    content_label: Literal["DERIVED"]
    weather_source_state: Literal["LIVE", "CACHED", "OFFLINE"]
    from_label: str
    to_label: str
    from_latitude: float
    from_longitude: float
    to_latitude: float
    to_longitude: float
    distance_nm: int
    distance_km: int
    initial_bearing_deg: float
    requested_speed_kn: float
    eta_estimates: list[SpeedEtaEstimateResponse]
    max_wind_kn: float | None
    max_wave_m: float | None
    max_current_kmh: float | None
    min_temp_c: float | None
    max_temp_c: float | None
    nearby_cable_names: list[str]
    nearby_hazards: list[RouteHazardHitResponse]
    waypoints: list[RouteWaypointResponse]
    attribution_text: str
    warning: str


def get_eonet_for_route() -> NasaEonetService:
    return get_eonet_service()


@router.get("/route-plan", response_model=RoutePlanResponse)
def get_route_plan(
    weather_service: Annotated[MarineWeatherFieldService, Depends(get_weather_field_service)],
    cable_service: Annotated[SubmarineCableService, Depends(get_submarine_cable_dependency)],
    eonet_service: Annotated[NasaEonetService, Depends(get_eonet_for_route)],
    from_lat: Annotated[float, Query(ge=-90, le=90)],
    from_lon: Annotated[float, Query(ge=-180, le=180)],
    to_lat: Annotated[float, Query(ge=-90, le=90)],
    to_lon: Annotated[float, Query(ge=-180, le=180)],
    from_label: Annotated[str | None, Query(max_length=120)] = None,
    to_label: Annotated[str | None, Query(max_length=120)] = None,
    speed_kn: Annotated[float, Query(ge=5, le=40)] = 18.0,
) -> RoutePlanResponse:
    """Compute a WGS 84 great-circle reference route with ETA and corridor weather/risk screen."""
    plan = build_great_circle_route_plan(
        from_lat=from_lat,
        from_lon=from_lon,
        to_lat=to_lat,
        to_lon=to_lon,
        from_label=from_label,
        to_label=to_label,
        speed_kn=speed_kn,
        weather_service=weather_service,
        cable_service=cable_service,
        eonet_service=eonet_service,
    )
    return RoutePlanResponse(
        generated_at=plan.generated_at,
        content_label=plan.content_label,
        weather_source_state=plan.weather_source_state,
        from_label=plan.from_label,
        to_label=plan.to_label,
        from_latitude=plan.from_latitude,
        from_longitude=plan.from_longitude,
        to_latitude=plan.to_latitude,
        to_longitude=plan.to_longitude,
        distance_nm=plan.distance_nm,
        distance_km=plan.distance_km,
        initial_bearing_deg=plan.initial_bearing_deg,
        requested_speed_kn=plan.requested_speed_kn,
        eta_estimates=[SpeedEtaEstimateResponse.model_validate(e) for e in plan.eta_estimates],
        max_wind_kn=plan.max_wind_kn,
        max_wave_m=plan.max_wave_m,
        max_current_kmh=plan.max_current_kmh,
        min_temp_c=plan.min_temp_c,
        max_temp_c=plan.max_temp_c,
        nearby_cable_names=list(plan.nearby_cable_names),
        nearby_hazards=[RouteHazardHitResponse.model_validate(h) for h in plan.nearby_hazards],
        waypoints=[RouteWaypointResponse.model_validate(w) for w in plan.waypoints],
        attribution_text=plan.attribution_text,
        warning=plan.warning,
    )
