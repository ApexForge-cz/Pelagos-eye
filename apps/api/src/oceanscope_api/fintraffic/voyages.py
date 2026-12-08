from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal

from sqlalchemy import text
from sqlalchemy.orm import Session

from oceanscope_api.fintraffic.service import (
    FINTRAFFIC_ATTRIBUTION,
    FintrafficAisService,
    FintrafficPortCallRecord,
    FintrafficVesselRecord,
)

VOYAGES_ATTRIBUTION = (
    f"{FINTRAFFIC_ATTRIBUTION}; port stop coordinates from UNECE UN/LOCODE public catalog."
)
VOYAGES_COVERAGE = (
    "Active single-ship multi-port voyages derived from Fintraffic live port calls "
    "(prevPort -> portToVisit -> nextPort), PostGIS UN/LOCODE ports, and live AIS; "
    "NO COVERAGE outside Baltic/Finnish port-call declarations."
)
VOYAGES_WARNING = (
    "DERIVED: declared port calls joined with reference Skagerrak/Baltic sea waypoints; "
    "not verbatim vessel tracks and not for navigation."
)

MAX_VOYAGES = 45


@dataclass(frozen=True)
class PortStopPoint:
    un_locode: str
    name: str
    country_code: str
    latitude: float
    longitude: float
    role: Literal["previous", "visiting", "next"]


@dataclass(frozen=True)
class VoyageWaypoint:
    latitude: float
    longitude: float


@dataclass(frozen=True)
class RealShipVoyageRecord:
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
    stops: tuple[PortStopPoint, ...]
    waypoints: tuple[VoyageWaypoint, ...]
    distance_nm: int


@dataclass(frozen=True)
class RealShipVoyagesSnapshot:
    generated_at: datetime
    content_label: Literal["DERIVED"]
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    total_voyages: int
    voyages: tuple[RealShipVoyageRecord, ...]


def _haversine_nm(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r_nm = 3440.065
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r_nm * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _sea_leg_waypoints(
    lat1: float, lon1: float, lat2: float, lon2: float
) -> list[tuple[float, float]]:
    """Insert Danish Straits / Skagerrak / Channel waypoints for North Sea <-> Baltic legs."""
    pts: list[tuple[float, float]] = [(lat1, lon1)]

    # Baltic <-> North Sea transit via Sound & Skagerrak (avoids cutting across Denmark)
    is_baltic_1 = lon1 >= 13.0 and lat1 >= 54.0
    is_baltic_2 = lon2 >= 13.0 and lat2 >= 54.0
    is_west_1 = lon1 < 10.5
    is_west_2 = lon2 < 10.5

    if is_baltic_1 and is_west_2:
        pts.extend([(55.35, 12.75), (57.75, 10.65), (57.45, 7.60)])
        if lat2 < 50.5 and lon2 < 1.5:
            pts.extend([(51.10, 1.45), (49.70, -3.80)])
        if lat2 < 43.0:
            pts.extend([(43.80, -9.80), (36.50, -9.50)])
    elif is_west_1 and is_baltic_2:
        if lat1 < 43.0:
            pts.extend([(36.50, -9.50), (43.80, -9.80)])
        if lat1 < 50.5 and lon1 < 1.5:
            pts.extend([(49.70, -3.80), (51.10, 1.45)])
        pts.extend([(57.45, 7.60), (57.75, 10.65), (55.35, 12.75)])

    pts.append((lat2, lon2))
    return pts


def _resolve_port_coordinates(
    session: Session, codes: set[str]
) -> dict[str, tuple[str, str, float, float]]:
    if not codes:
        return {}
    stmt = text(
        "SELECT un_locode, name, country_code, latitude, longitude "
        "FROM port_source_record "
        "WHERE un_locode = ANY(:codes) "
        "AND latitude IS NOT NULL AND longitude IS NOT NULL"
    )
    rows = session.execute(stmt, {"codes": sorted(codes)}).fetchall()
    resolved: dict[str, tuple[str, str, float, float]] = {}
    for row in rows:
        code = str(row[0]).strip().upper()
        if code and code not in resolved:
            resolved[code] = (str(row[1]), str(row[2]), float(row[3]), float(row[4]))
    return resolved


def build_real_ship_voyages_snapshot(
    *,
    fintraffic_service: FintrafficAisService,
    session: Session | None = None,
    port_lookup: dict[str, tuple[str, str, float, float]] | None = None,
    force_refresh: bool = False,
) -> RealShipVoyagesSnapshot:
    now = datetime.now(UTC)
    snap = fintraffic_service.get_snapshot(force_refresh=force_refresh, limit=1000)
    vessels_by_mmsi: dict[str, FintrafficVesselRecord] = {v.mmsi: v for v in snap.vessels}

    needed_codes: set[str] = set()
    for pc in snap.port_calls:
        for code in (pc.prev_port, pc.port_to_visit, pc.next_port):
            if code:
                needed_codes.add(code.strip().upper())

    ports_map = (
        port_lookup
        if port_lookup is not None
        else (_resolve_port_coordinates(session, needed_codes) if session is not None else {})
    )

    voyages: list[RealShipVoyageRecord] = []
    seen_vessels: set[str] = set()

    def _build_one(pc: FintrafficPortCallRecord) -> RealShipVoyageRecord | None:
        vessel_key = pc.mmsi or pc.vessel_name.upper()
        if vessel_key in seen_vessels:
            return None

        raw_stops: list[tuple[str | None, Literal["previous", "visiting", "next"]]] = [
            (pc.prev_port, "previous"),
            (pc.port_to_visit, "visiting"),
            (pc.next_port, "next"),
        ]
        stops: list[PortStopPoint] = []
        for raw_code, role in raw_stops:
            if not raw_code:
                continue
            code = raw_code.strip().upper()
            info = ports_map.get(code)
            if info is None:
                continue
            # Avoid consecutive identical port duplicates
            if stops and stops[-1].un_locode == code:
                continue
            stops.append(
                PortStopPoint(
                    un_locode=code,
                    name=info[0],
                    country_code=info[1],
                    latitude=round(info[2], 4),
                    longitude=round(info[3], 4),
                    role=role,
                )
            )

        unique_codes = {s.un_locode for s in stops}
        if len(unique_codes) < 2:
            return None

        live_vessel = vessels_by_mmsi.get(pc.mmsi) if pc.mmsi else None

        # Build ocean-aware waypoint polyline across resolved port stops
        chain: list[tuple[float, float]] = []
        for idx in range(len(stops) - 1):
            leg = _sea_leg_waypoints(
                stops[idx].latitude,
                stops[idx].longitude,
                stops[idx + 1].latitude,
                stops[idx + 1].longitude,
            )
            if idx > 0 and leg:
                leg = leg[1:]
            chain.extend(leg)

        dist_nm = 0.0
        for idx in range(1, len(chain)):
            dist_nm += _haversine_nm(
                chain[idx - 1][0],
                chain[idx - 1][1],
                chain[idx][0],
                chain[idx][1],
            )
        if dist_nm < 15.0:
            return None

        seen_vessels.add(vessel_key)
        return RealShipVoyageRecord(
            voyage_id=f"voyage:{pc.port_call_id}",
            vessel_name=pc.vessel_name,
            mmsi=pc.mmsi,
            imo=pc.imo or (live_vessel.imo if live_vessel else None),
            nationality=pc.nationality,
            ship_type_label=live_vessel.ship_type_label if live_vessel else None,
            sog_kn=live_vessel.sog_kn if live_vessel else None,
            cog_deg=live_vessel.cog_deg if live_vessel else None,
            live_latitude=live_vessel.latitude if live_vessel else None,
            live_longitude=live_vessel.longitude if live_vessel else None,
            port_call_timestamp=pc.port_call_timestamp,
            stops=tuple(stops),
            waypoints=tuple(VoyageWaypoint(round(lat, 4), round(lon, 4)) for lat, lon in chain),
            distance_nm=round(dist_nm),
        )

    for pc in snap.port_calls:
        rec = _build_one(pc)
        if rec is not None:
            voyages.append(rec)

    # Prioritize ships with live AIS telemetry and longer international voyages
    voyages.sort(
        key=lambda v: (
            v.live_latitude is not None,
            len(v.stops),
            v.distance_nm,
        ),
        reverse=True,
    )
    bounded = tuple(voyages[:MAX_VOYAGES])

    return RealShipVoyagesSnapshot(
        generated_at=now,
        content_label="DERIVED",
        source_state=snap.source_state,
        cache_age_seconds=snap.cache_age_seconds,
        attribution_text=VOYAGES_ATTRIBUTION,
        coverage=VOYAGES_COVERAGE,
        warning=VOYAGES_WARNING,
        total_voyages=len(bounded),
        voyages=bounded,
    )
