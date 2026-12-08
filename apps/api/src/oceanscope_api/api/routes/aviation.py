from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict

from oceanscope_api.aviation.service import (
    AviationFlightService,
    get_aviation_flight_service,
)
from oceanscope_api.core.auth import can_force_refresh

router = APIRouter(prefix="/aviation", tags=["aviation"])


class FlightRouteResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    callsign_iata: str | None
    airline_name: str | None
    airline_iata: str | None
    airline_icao: str | None
    origin_iata: str | None
    origin_icao: str | None
    origin_name: str
    origin_country: str | None
    origin_latitude: float
    origin_longitude: float
    destination_iata: str | None
    destination_icao: str | None
    destination_name: str
    destination_country: str | None
    destination_latitude: float
    destination_longitude: float


class LiveAircraftResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    icao_hex: str
    callsign: str | None
    registration: str | None
    aircraft_type: str | None
    hub_id: str
    hub_name: str
    latitude: float
    longitude: float
    altitude_ft: int | None
    altitude_m: int | None
    ground_speed_kn: float | None
    track_deg: float | None
    vertical_rate_fpm: int | None
    squawk: str | None
    seen_seconds: float | None
    route: FlightRouteResponse | None


class LiveFlightsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    generated_at: datetime
    retrieved_at: datetime
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: list[str]
    hub_count: int
    total_aircraft: int
    routed_count: int
    flights: list[LiveAircraftResponse]


def get_aviation_dependency() -> AviationFlightService:
    return get_aviation_flight_service()


@router.get("/flights", response_model=LiveFlightsResponse)
def get_live_flights(
    request: Request,
    service: Annotated[AviationFlightService, Depends(get_aviation_dependency)],
    refresh: bool = False,
) -> LiveFlightsResponse:
    """Return bounded real live ADS-B aircraft positions and verified callsign routes."""
    force_refresh = refresh and can_force_refresh(request, cooldown_key="aviation:flights")
    snapshot = service.get_live_flights(force_refresh=force_refresh)
    return LiveFlightsResponse(
        generated_at=snapshot.generated_at,
        retrieved_at=snapshot.retrieved_at,
        source_state=snapshot.source_state,
        cache_age_seconds=snapshot.cache_age_seconds,
        attribution_text=snapshot.attribution_text,
        coverage=snapshot.coverage,
        warning=snapshot.warning,
        source_urls=list(snapshot.source_urls),
        hub_count=snapshot.hub_count,
        total_aircraft=snapshot.total_aircraft,
        routed_count=snapshot.routed_count,
        flights=[LiveAircraftResponse.model_validate(item) for item in snapshot.flights],
    )
