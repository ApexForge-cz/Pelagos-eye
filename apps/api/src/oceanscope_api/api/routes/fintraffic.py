from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from oceanscope_api.core.auth import can_force_refresh
from oceanscope_api.db.session import get_session
from oceanscope_api.fintraffic.service import (
    FintrafficAisService,
    get_fintraffic_ais_service,
)
from oceanscope_api.fintraffic.voyages import build_real_ship_voyages_snapshot

router = APIRouter(prefix="/ais", tags=["fintraffic-ais"])


class FintrafficVesselResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    mmsi: str
    name: str | None
    imo: int | None
    call_sign: str | None
    ship_type_code: int | None
    ship_type_label: str | None
    destination: str | None
    draught_m: float | None
    latitude: float
    longitude: float
    sog_kn: float | None
    cog_deg: float | None
    heading_deg: int | None
    nav_status_code: int | None
    nav_status_label: str | None
    position_timestamp: datetime | None


class FintrafficPortCallResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    port_call_id: int
    mmsi: str | None
    imo: int | None
    vessel_name: str
    nationality: str | None
    port_to_visit: str
    prev_port: str | None
    next_port: str | None
    port_call_timestamp: str | None
    arrival_with_cargo: bool | None


class FintrafficSnapshotResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    data_updated_at: str | None
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: list[str]
    total_live_vessels: int
    returned_vessels: int
    total_port_calls: int
    vessels: list[FintrafficVesselResponse]
    port_calls: list[FintrafficPortCallResponse]


def get_fintraffic_dependency() -> FintrafficAisService:
    return get_fintraffic_ais_service()


@router.get("/fintraffic", response_model=FintrafficSnapshotResponse)
def get_fintraffic_live_ais(
    request: Request,
    service: Annotated[FintrafficAisService, Depends(get_fintraffic_dependency)],
    refresh: bool = False,
    limit: Annotated[int, Query(ge=1, le=1000)] = 400,
) -> FintrafficSnapshotResponse:
    """Return official keyless Fintraffic live Baltic/Finland AIS vessels and active port calls."""
    force_refresh = refresh and can_force_refresh(request, cooldown_key="ais:fintraffic")
    snapshot = service.get_snapshot(force_refresh=force_refresh, limit=limit)
    return FintrafficSnapshotResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        data_updated_at=snapshot.data_updated_at,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        attribution_text=snapshot.attribution_text,
        coverage=snapshot.coverage,
        warning=snapshot.warning,
        source_urls=list(snapshot.source_urls),
        total_live_vessels=snapshot.total_live_vessels,
        returned_vessels=snapshot.returned_vessels,
        total_port_calls=snapshot.total_port_calls,
        vessels=[FintrafficVesselResponse.model_validate(item) for item in snapshot.vessels],
        port_calls=[
            FintrafficPortCallResponse.model_validate(item) for item in snapshot.port_calls
        ],
    )


class PortStopPointResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    un_locode: str
    name: str
    country_code: str
    latitude: float
    longitude: float
    role: Literal["previous", "visiting", "next"]


class VoyageWaypointResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    latitude: float
    longitude: float


class RealShipVoyageResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    voyage_id: str
    vessel_name: str
    mmsi: str | None
    imo: int | None
    nationality: str | None
    ship_type_label: str | None
    sog_kn: float | None
    cog_deg: float | None
    live_latitude: float | None
    live_longitude: float | None
    port_call_timestamp: str | None
    stops: list[PortStopPointResponse]
    waypoints: list[VoyageWaypointResponse]
    distance_nm: int


class RealShipVoyagesResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    content_label: Literal["DERIVED"]
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    total_voyages: int
    voyages: list[RealShipVoyageResponse]


@router.get("/voyages", response_model=RealShipVoyagesResponse)
def get_real_ship_voyages(
    request: Request,
    service: Annotated[FintrafficAisService, Depends(get_fintraffic_dependency)],
    session: Annotated[Session, Depends(get_session)],
    refresh: bool = False,
) -> RealShipVoyagesResponse:
    """Return real active single-ship multi-port voyages joined with UN/LOCODE ports."""
    force_refresh = refresh and can_force_refresh(request, cooldown_key="ais:voyages")
    snapshot = build_real_ship_voyages_snapshot(
        fintraffic_service=service,
        session=session,
        force_refresh=force_refresh,
    )
    return RealShipVoyagesResponse(
        generated_at=snapshot.generated_at,
        content_label=snapshot.content_label,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        attribution_text=snapshot.attribution_text,
        coverage=snapshot.coverage,
        warning=snapshot.warning,
        total_voyages=snapshot.total_voyages,
        voyages=[RealShipVoyageResponse.model_validate(item) for item in snapshot.voyages],
    )
