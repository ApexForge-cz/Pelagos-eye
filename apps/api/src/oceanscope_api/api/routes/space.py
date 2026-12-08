from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict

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
    service: Annotated[CelesTrakSatelliteService, Depends(get_satellite_dependency)],
    refresh: bool = False,
) -> SatellitesSnapshotResponse:
    """Return real-time propagated positions and 3D orbital tracks for active satellites."""
    snapshot = service.get_satellites(force_refresh=refresh)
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
