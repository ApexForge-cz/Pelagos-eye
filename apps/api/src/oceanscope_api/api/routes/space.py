from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict

from oceanscope_api.core.auth import can_force_refresh
from oceanscope_api.space.aurora import NoaaAuroraService, get_aurora_service
from oceanscope_api.space.celestrak import (
    CelesTrakSatelliteService,
    get_satellite_service,
)

router = APIRouter(prefix="/space", tags=["space"])


class OrbitPointResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    latitude: float
    longitude: float
    altitude_km: float


class SatelliteOrbitResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    norad_id: int
    object_name: str
    display_name: str
    object_id: str | None
    category: Literal["station", "ocean", "weather"]
    epoch: str
    latitude: float
    longitude: float
    altitude_km: float
    velocity_kms: float
    inclination_deg: float
    period_minutes: float
    mean_motion_rev_day: float
    orbit_points: list[OrbitPointResponse]


class SatellitesSnapshotResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    content_label: Literal["MODEL DATA"]
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: list[str]
    total_satellites: int
    satellites: list[SatelliteOrbitResponse]


def get_satellite_dependency() -> CelesTrakSatelliteService:
    return get_satellite_service()


@router.get("/satellites", response_model=SatellitesSnapshotResponse)
def get_live_satellites(
    request: Request,
    service: Annotated[CelesTrakSatelliteService, Depends(get_satellite_dependency)],
    refresh: bool = False,
) -> SatellitesSnapshotResponse:
    """Return real-time propagated positions and 3D orbital tracks for active satellites."""
    force_refresh = refresh and can_force_refresh(request, cooldown_key="space:satellites")
    snapshot = service.get_satellites(force_refresh=force_refresh)
    return SatellitesSnapshotResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        content_label=snapshot.content_label,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        attribution_text=snapshot.attribution_text,
        coverage=snapshot.coverage,
        warning=snapshot.warning,
        source_urls=list(snapshot.source_urls),
        total_satellites=snapshot.total_satellites,
        satellites=[SatelliteOrbitResponse.model_validate(item) for item in snapshot.satellites],
    )


class AuroraPointResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    latitude: float
    longitude: float
    probability: int


class AuroraSnapshotResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    observation_time: str | None
    forecast_time: str | None
    content_label: Literal["MODEL DATA"]
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    warning: str
    source_urls: list[str]
    kp_index: float | None
    kp_observed_at: str | None
    storm_scale: str
    max_probability_north: int
    max_probability_south: int
    total_points: int
    points: list[AuroraPointResponse]


def get_aurora_dependency() -> NoaaAuroraService:
    return get_aurora_service()


@router.get("/aurora", response_model=AuroraSnapshotResponse)
def get_live_aurora(
    request: Request,
    service: Annotated[NoaaAuroraService, Depends(get_aurora_dependency)],
    refresh: bool = False,
) -> AuroraSnapshotResponse:
    """Return real-time NOAA SWPC OVATION polar aurora oval and planetary Kp index."""
    force_refresh = refresh and can_force_refresh(request, cooldown_key="space:aurora")
    snapshot = service.get_aurora(force_refresh=force_refresh)
    return AuroraSnapshotResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        observation_time=snapshot.observation_time,
        forecast_time=snapshot.forecast_time,
        content_label=snapshot.content_label,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        attribution_text=snapshot.attribution_text,
        warning=snapshot.warning,
        source_urls=list(snapshot.source_urls),
        kp_index=snapshot.kp_index,
        kp_observed_at=snapshot.kp_observed_at,
        storm_scale=snapshot.storm_scale,
        max_probability_north=snapshot.max_probability_north,
        max_probability_south=snapshot.max_probability_south,
        total_points=snapshot.total_points,
        points=[AuroraPointResponse.model_validate(pt) for pt in snapshot.points],
    )


class SatellitePassResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    norad_id: int
    object_name: str
    display_name: str
    category: Literal["station", "ocean", "weather"]
    rise_at: datetime
    max_elevation_at: datetime
    set_at: datetime
    duration_seconds: int
    max_elevation_deg: float
    min_slant_range_km: float
    arc_points: list[OrbitPointResponse]


class SatellitePassesSnapshotResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    observer_latitude: float
    observer_longitude: float
    horizon_hours: int
    min_elevation_deg: float
    content_label: Literal["MODEL DATA"]
    source_state: Literal["LIVE", "CACHED"]
    attribution_text: str
    warning: str
    total_passes: int
    passes: list[SatellitePassResponse]


@router.get("/passes", response_model=SatellitePassesSnapshotResponse)
def get_satellite_passes(
    service: Annotated[CelesTrakSatelliteService, Depends(get_satellite_dependency)],
    latitude: Annotated[float, Query(ge=-90, le=90)],
    longitude: Annotated[float, Query(ge=-180, le=180)],
    hours: Annotated[int, Query(ge=1, le=48)] = 24,
    min_elevation_deg: Annotated[float, Query(ge=5, le=60)] = 10.0,
) -> SatellitePassesSnapshotResponse:
    """Predict upcoming overhead satellite passes for a ground location."""
    snapshot = service.predict_passes(
        latitude=latitude,
        longitude=longitude,
        hours=hours,
        min_elevation_deg=min_elevation_deg,
    )
    return SatellitePassesSnapshotResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        observer_latitude=snapshot.observer_latitude,
        observer_longitude=snapshot.observer_longitude,
        horizon_hours=snapshot.horizon_hours,
        min_elevation_deg=snapshot.min_elevation_deg,
        content_label=snapshot.content_label,
        source_state=snapshot.source_state,
        attribution_text=snapshot.attribution_text,
        warning=snapshot.warning,
        total_passes=snapshot.total_passes,
        passes=[SatellitePassResponse.model_validate(item) for item in snapshot.passes],
    )
