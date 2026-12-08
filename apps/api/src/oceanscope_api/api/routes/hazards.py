from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict

from oceanscope_api.core.auth import can_force_refresh
from oceanscope_api.hazards.eonet import NasaEonetService, get_eonet_service
from oceanscope_api.hazards.gdacs import GdacsHazardService, get_gdacs_hazard_service

router = APIRouter(prefix="/hazards", tags=["hazards"])


class CoordinatePointResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    latitude: float
    longitude: float


class GdacsHazardEventResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    event_uid: str
    event_type: str
    event_type_label: str
    event_id: int
    episode_id: int | None
    name: str
    alert_level: Literal["Green", "Orange", "Red"]
    alert_score: float | None
    country: str | None
    latitude: float
    longitude: float
    from_date: str | None
    to_date: str | None
    severity_value: float | None
    severity_unit: str | None
    severity_text: str | None
    description: str | None
    report_url: str | None
    track_points: list[CoordinatePointResponse]
    impact_polygon: list[CoordinatePointResponse]


class GdacsHazardSnapshotResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: list[str]
    total_events: int
    cyclone_count: int
    events: list[GdacsHazardEventResponse]


def get_gdacs_dependency() -> GdacsHazardService:
    return get_gdacs_hazard_service()


@router.get("/gdacs", response_model=GdacsHazardSnapshotResponse)
def get_gdacs_hazards(
    request: Request,
    service: Annotated[GdacsHazardService, Depends(get_gdacs_dependency)],
    refresh: bool = False,
) -> GdacsHazardSnapshotResponse:
    """Return active global GDACS tropical cyclones, tsunamis, volcanoes, and flood alerts."""
    force_refresh = refresh and can_force_refresh(request, cooldown_key="hazards:gdacs")
    snapshot = service.get_active_hazards(force_refresh=force_refresh)
    return GdacsHazardSnapshotResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        attribution_text=snapshot.attribution_text,
        coverage=snapshot.coverage,
        warning=snapshot.warning,
        source_urls=list(snapshot.source_urls),
        total_events=snapshot.total_events,
        cyclone_count=snapshot.cyclone_count,
        events=[GdacsHazardEventResponse.model_validate(item) for item in snapshot.events],
    )


class EonetTrackPointResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    latitude: float
    longitude: float
    date: str | None


class EonetEventResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    event_id: str
    title: str
    category_id: str
    category_title: str
    latitude: float
    longitude: float
    latest_date: str | None
    magnitude_value: float | None
    magnitude_unit: str | None
    source_url: str | None
    eonet_link: str | None
    track_points: list[EonetTrackPointResponse]


class EonetSnapshotResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: list[str]
    total_events: int
    iceberg_count: int
    volcano_count: int
    storm_count: int
    wildfire_count: int
    events: list[EonetEventResponse]


def get_eonet_dependency() -> NasaEonetService:
    return get_eonet_service()


@router.get("/eonet", response_model=EonetSnapshotResponse)
def get_nasa_eonet_events(
    request: Request,
    service: Annotated[NasaEonetService, Depends(get_eonet_dependency)],
    refresh: bool = False,
) -> EonetSnapshotResponse:
    """Return open global NASA EONET natural events (icebergs, volcanoes, storms, wildfires)."""
    force_refresh = refresh and can_force_refresh(request, cooldown_key="hazards:eonet")
    snapshot = service.get_events(force_refresh=force_refresh)
    return EonetSnapshotResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        attribution_text=snapshot.attribution_text,
        coverage=snapshot.coverage,
        warning=snapshot.warning,
        source_urls=list(snapshot.source_urls),
        total_events=snapshot.total_events,
        iceberg_count=snapshot.iceberg_count,
        volcano_count=snapshot.volcano_count,
        storm_count=snapshot.storm_count,
        wildfire_count=snapshot.wildfire_count,
        events=[EonetEventResponse.model_validate(item) for item in snapshot.events],
    )
