from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal

from oceanscope_api.hazards.eonet import NasaEonetService
from oceanscope_api.ocean.cables import SubmarineCableService
from oceanscope_api.ocean.weather_field import MarineWeatherFieldService

EARTH_RADIUS_KM = 6371.0
KM_PER_NM = 1.852
ROUTE_SAMPLES = 36

ROUTE_PLAN_WARNING = (
    "DERIVED great-circle reference distance and macro-scale weather/hazard screening only; "
    "great-circle arcs do not route around landmasses and must not be used for voyage navigation."
)
ROUTE_PLAN_ATTRIBUTION = (
    "WGS 84 spherical great-circle calculation enriched with Open-Meteo MODEL DATA, "
    "TeleGeography Submarine Cable Map, and NASA EONET open events."
)


@dataclass(frozen=True)
class RouteWaypoint:
    latitude: float
    longitude: float
    cumulative_nm: int


@dataclass(frozen=True)
class SpeedEtaEstimate:
    label: str
    speed_kn: float
    hours: float
    days: float


@dataclass(frozen=True)
class RouteHazardHit:
    source: str
    title: str
    distance_km: int
    latitude: float
    longitude: float


@dataclass(frozen=True)
class RoutePlanSnapshot:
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
    eta_estimates: tuple[SpeedEtaEstimate, ...]
    max_wind_kn: float | None
    max_wave_m: float | None
    max_current_kmh: float | None
    min_temp_c: float | None
    max_temp_c: float | None
    nearby_cable_names: tuple[str, ...]
    nearby_hazards: tuple[RouteHazardHit, ...]
    waypoints: tuple[RouteWaypoint, ...]
    attribution_text: str
    warning: str


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return EARTH_RADIUS_KM * 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _initial_bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def _slerp_waypoints(
    lat1: float,
    lon1: float,
    lat2: float,
    lon2: float,
    total_nm: float,
    samples: int = ROUTE_SAMPLES,
) -> tuple[RouteWaypoint, ...]:
    p1 = math.radians(lat1)
    l1 = math.radians(lon1)
    p2 = math.radians(lat2)
    l2 = math.radians(lon2)
    v1 = (math.cos(p1) * math.cos(l1), math.cos(p1) * math.sin(l1), math.sin(p1))
    v2 = (math.cos(p2) * math.cos(l2), math.cos(p2) * math.sin(l2), math.sin(p2))
    dot = max(-1.0, min(1.0, v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]))
    omega = math.acos(dot)

    pts: list[RouteWaypoint] = []
    # For antipodal / near-antipodal pairs (omega ~ pi), pick a deterministic orthogonal tangent
    # vector so SLERP stays cleanly on a unit great circle instead of collapsing to (0, 0, 0).
    antipodal_tangent: tuple[float, float, float] | None = None
    if math.pi - omega < 1e-4:
        ref = (0.0, 0.0, 1.0) if abs(v1[2]) < 0.9 else (1.0, 0.0, 0.0)
        cx = v1[1] * ref[2] - v1[2] * ref[1]
        cy = v1[2] * ref[0] - v1[0] * ref[2]
        cz = v1[0] * ref[1] - v1[1] * ref[0]
        cmag = math.sqrt(cx * cx + cy * cy + cz * cz) or 1.0
        antipodal_tangent = (cx / cmag, cy / cmag, cz / cmag)

    for idx in range(samples):
        t = idx / max(1, samples - 1)
        if omega < 1e-6:
            x, y, z = v1
        elif antipodal_tangent is not None:
            angle = t * omega
            ca = math.cos(angle)
            sa = math.sin(angle)
            x = ca * v1[0] + sa * antipodal_tangent[0]
            y = ca * v1[1] + sa * antipodal_tangent[1]
            z = ca * v1[2] + sa * antipodal_tangent[2]
        else:
            sin_o = math.sin(omega)
            a = math.sin((1.0 - t) * omega) / sin_o
            b = math.sin(t * omega) / sin_o
            x = a * v1[0] + b * v2[0]
            y = a * v1[1] + b * v2[1]
            z = a * v1[2] + b * v2[2]
        mag = math.sqrt(x * x + y * y + z * z) or 1.0
        lat = math.degrees(math.asin(max(-1.0, min(1.0, z / mag))))
        lon = math.degrees(math.atan2(y, x))
        pts.append(
            RouteWaypoint(
                latitude=round(lat, 4),
                longitude=round(lon, 4),
                cumulative_nm=round(total_nm * t),
            )
        )
    return tuple(pts)


def build_great_circle_route_plan(
    *,
    from_lat: float,
    from_lon: float,
    to_lat: float,
    to_lon: float,
    from_label: str | None = None,
    to_label: str | None = None,
    speed_kn: float = 18.0,
    weather_service: MarineWeatherFieldService | None = None,
    cable_service: SubmarineCableService | None = None,
    eonet_service: NasaEonetService | None = None,
) -> RoutePlanSnapshot:
    now = datetime.now(UTC)
    dist_km = _haversine_km(from_lat, from_lon, to_lat, to_lon)
    dist_nm = dist_km / KM_PER_NM
    bearing = _initial_bearing_deg(from_lat, from_lon, to_lat, to_lon)
    waypoints = _slerp_waypoints(from_lat, from_lon, to_lat, to_lon, dist_nm)

    # Use all 36 great-circle waypoints (including destination) so long routes have no blind gaps
    screen_pts = waypoints
    if dist_km > 7200.0:
        dense_count = min(120, max(ROUTE_SAMPLES, int(dist_km // 180) + 1))
        screen_pts = _slerp_waypoints(
            from_lat, from_lon, to_lat, to_lon, dist_nm, samples=dense_count
        )

    weather_state: Literal["LIVE", "CACHED", "OFFLINE"] = "OFFLINE"
    max_wind: float | None = None
    max_wave: float | None = None
    max_curr: float | None = None
    min_temp: float | None = None
    max_temp: float | None = None

    if weather_service is not None:
        try:
            grid = weather_service.get_global_grid(force_refresh=False)
            weather_state = grid.source_state
            for cell in grid.cells:
                near = any(
                    _haversine_km(wp.latitude, wp.longitude, cell.latitude, cell.longitude) <= 950.0
                    for wp in screen_pts
                )
                if not near:
                    continue
                if cell.wind_speed_kn is not None and (
                    max_wind is None or cell.wind_speed_kn > max_wind
                ):
                    max_wind = round(cell.wind_speed_kn, 1)
                if cell.wave_height_m is not None and (
                    max_wave is None or cell.wave_height_m > max_wave
                ):
                    max_wave = round(cell.wave_height_m, 2)
                if cell.ocean_current_velocity_kmh is not None and (
                    max_curr is None or cell.ocean_current_velocity_kmh > max_curr
                ):
                    max_curr = round(cell.ocean_current_velocity_kmh, 2)
                if cell.temperature_2m_c is not None:
                    if min_temp is None or cell.temperature_2m_c < min_temp:
                        min_temp = round(cell.temperature_2m_c, 1)
                    if max_temp is None or cell.temperature_2m_c > max_temp:
                        max_temp = round(cell.temperature_2m_c, 1)
        except Exception:
            weather_state = "OFFLINE"

    nearby_cables: list[str] = []
    if cable_service is not None:
        try:
            cables_snap = cable_service.get_cables(force_refresh=False)
            for cab in cables_snap.cables:
                hit = False
                for seg in cab.segments:
                    for pt in seg[::2]:
                        if any(
                            _haversine_km(wp.latitude, wp.longitude, pt.latitude, pt.longitude)
                            <= 260.0
                            for wp in screen_pts
                        ):
                            hit = True
                            break
                    if hit:
                        break
                if hit:
                    nearby_cables.append(cab.name)
                    if len(nearby_cables) >= 6:
                        break
        except Exception:
            pass

    nearby_hazards: list[RouteHazardHit] = []
    if eonet_service is not None:
        try:
            eonet_snap = eonet_service.get_events(force_refresh=False)
            for ev in eonet_snap.events:
                closest = min(
                    _haversine_km(wp.latitude, wp.longitude, ev.latitude, ev.longitude)
                    for wp in screen_pts
                )
                if closest <= 550.0:
                    nearby_hazards.append(
                        RouteHazardHit(
                            source="NASA EONET",
                            title=ev.title,
                            distance_km=round(closest),
                            latitude=ev.latitude,
                            longitude=ev.longitude,
                        )
                    )
            nearby_hazards.sort(key=lambda h: h.distance_km)
        except Exception:
            pass

    presets: list[tuple[str, float]] = [
        ("经济散货 (14 kt)", 14.0),
        ("标准集装箱 (18 kt)", 18.0),
        ("高速班轮 (22 kt)", 22.0),
    ]
    if all(abs(speed_kn - s) > 0.25 for _lbl, s in presets):
        presets.insert(0, (f"自定义 ({speed_kn:.1f} kt)", speed_kn))

    etas = tuple(
        SpeedEtaEstimate(
            label=lbl,
            speed_kn=spd,
            hours=round(dist_nm / max(1.0, spd), 1),
            days=round(dist_nm / max(1.0, spd) / 24.0, 2),
        )
        for lbl, spd in presets
    )

    f_label = (from_label or "").strip() or f"{from_lat:.2f}°, {from_lon:.2f}°"
    t_label = (to_label or "").strip() or f"{to_lat:.2f}°, {to_lon:.2f}°"

    return RoutePlanSnapshot(
        generated_at=now,
        content_label="DERIVED",
        weather_source_state=weather_state,
        from_label=f_label,
        to_label=t_label,
        from_latitude=round(from_lat, 4),
        from_longitude=round(from_lon, 4),
        to_latitude=round(to_lat, 4),
        to_longitude=round(to_lon, 4),
        distance_nm=round(dist_nm),
        distance_km=round(dist_km),
        initial_bearing_deg=round(bearing, 1),
        requested_speed_kn=round(speed_kn, 1),
        eta_estimates=etas,
        max_wind_kn=max_wind,
        max_wave_m=max_wave,
        max_current_kmh=max_curr,
        min_temp_c=min_temp,
        max_temp_c=max_temp,
        nearby_cable_names=tuple(nearby_cables),
        nearby_hazards=tuple(nearby_hazards[:5]),
        waypoints=waypoints,
        attribution_text=ROUTE_PLAN_ATTRIBUTION,
        warning=ROUTE_PLAN_WARNING,
    )
