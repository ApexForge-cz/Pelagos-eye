from __future__ import annotations

import json
import math
import threading
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from oceanscope_api.core.errors import SourceDataUnavailableError
from oceanscope_api.core.http import SingleFlight, safe_bounded_get

CELESTRAK_STATIONS_URL = "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=json"
CELESTRAK_WEATHER_URL = "https://celestrak.org/NORAD/elements/gp.php?GROUP=weather&FORMAT=json"

CELESTRAK_ATTRIBUTION = (
    "CelesTrak / NORAD General Perturbations (GP) Orbital Ephemeris (celestrak.org)"
)
CELESTRAK_COVERAGE = (
    "Global LEO space stations and ocean/weather earth-observation satellites "
    "(CSS Tiangong, ISS, Sentinel-3, NOAA-20/21, MetOp, FY-3)."
)
CELESTRAK_WARNING = (
    "MODEL DATA: Keplerian + J2 secular propagation from CelesTrak NORAD GP ephemeris; "
    "for situational awareness only, not for spacecraft operations or conjunction avoidance."
)

GP_LIVE_TTL = timedelta(minutes=30)
GP_STALE_TTL = timedelta(hours=6)

EARTH_MU_KM3_S2 = 398600.4418
EARTH_EQUATORIAL_RADIUS_KM = 6378.137
EARTH_MEAN_RADIUS_KM = 6371.0
EARTH_J2 = 1.08262668e-3
ORBIT_SAMPLES = 96

# Curated priority satellites (stations + oceanography + polar meteorology)
_PRIORITY_MATCHERS: tuple[tuple[str, str, Literal["station", "ocean", "weather"]], ...] = (
    ("CSS (TIANHE)", "中国天宫空间站 · 天和核心舱", "station"),
    ("ISS (ZARYA)", "国际空间站 (ISS)", "station"),
    ("SENTINEL-3A", "欧空局海洋观测卫星 Sentinel-3A", "ocean"),
    ("SENTINEL-3B", "欧空局海洋观测卫星 Sentinel-3B", "ocean"),
    ("NOAA 20", "NOAA-20 极轨气象卫星", "weather"),
    ("NOAA 21", "NOAA-21 极轨气象卫星", "weather"),
    ("METOP-B", "欧洲气象卫星 MetOp-B", "weather"),
    ("METOP-C", "欧洲气象卫星 MetOp-C", "weather"),
    ("METOP-SGA1", "欧洲新一代气象卫星 MetOp-SGA1", "weather"),
    ("FY-3D", "中国风云三号 D 气象卫星", "weather"),
    ("FY-3E", "中国风云三号 E 黎明轨道卫星", "weather"),
    ("FY-3F", "中国风云三号 F 气象卫星", "weather"),
    ("FY-3G", "中国风云三号 G 降水测量卫星", "weather"),
    ("SUOMI NPP", "苏奥米 NPP 海洋气象卫星", "weather"),
    ("NOAA 19", "NOAA-19 气象卫星", "weather"),
)


@dataclass(frozen=True)
class OrbitPoint:
    latitude: float
    longitude: float
    altitude_km: float


@dataclass(frozen=True)
class SatelliteOrbitRecord:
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
    orbit_points: tuple[OrbitPoint, ...]


@dataclass(frozen=True)
class SatellitesSnapshot:
    generated_at: datetime
    retrieved_at: datetime
    content_label: Literal["MODEL DATA"]
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: tuple[str, ...]
    total_satellites: int
    satellites: tuple[SatelliteOrbitRecord, ...]


@dataclass(frozen=True)
class SatellitePassEvent:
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
    arc_points: tuple[OrbitPoint, ...]


@dataclass(frozen=True)
class SatellitePassesSnapshot:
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
    passes: tuple[SatellitePassEvent, ...]


RawListFetcher = Callable[[str], list[dict[str, Any]]]


def _default_fetch_gp_list(url: str) -> list[dict[str, Any]]:
    headers = {
        "User-Agent": "OceanScope/1.0 (https://github.com/ApexForge-cz/Pelagos-eye)",
        "Accept": "application/json",
    }
    try:
        raw = safe_bounded_get(
            url,
            headers=headers,
            timeout_seconds=12.0,
            max_bytes=8 * 1024 * 1024,
        )
        assert raw is not None
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, list):
            raise RuntimeError("CelesTrak GP payload was not a JSON array")
        return [item for item in payload if isinstance(item, dict)]
    except Exception as exc:
        raise RuntimeError(f"CelesTrak request failed for {url}: {exc}") from exc


def _julian_date(dt: datetime) -> float:
    utc_dt = dt.astimezone(UTC)
    unix_days = utc_dt.timestamp() / 86400.0
    return 2440587.5 + unix_days


def _gmst_radians(dt: datetime) -> float:
    jd = _julian_date(dt)
    gmst_deg = (280.46061837 + 360.98564736629 * (jd - 2451545.0)) % 360.0
    return math.radians(gmst_deg)


def _solve_kepler(mean_anomaly_rad: float, ecc: float) -> float:
    e_anom = mean_anomaly_rad
    for _ in range(6):
        f_val = e_anom - ecc * math.sin(e_anom) - mean_anomaly_rad
        f_prime = 1.0 - ecc * math.cos(e_anom)
        if abs(f_prime) < 1e-12:
            break
        e_anom -= f_val / f_prime
    return e_anom


def _propagate_gp_point(
    *,
    epoch_dt: datetime,
    target_dt: datetime,
    mean_motion_rev_day: float,
    ecc: float,
    incl_deg: float,
    raan_deg: float,
    argp_deg: float,
    mean_anom_deg: float,
) -> tuple[float, float, float, float]:
    n_rad_s = mean_motion_rev_day * 2.0 * math.pi / 86400.0
    semi_major_km = (EARTH_MU_KM3_S2 / (n_rad_s * n_rad_s)) ** (1.0 / 3.0)
    p_km = semi_major_km * (1.0 - ecc * ecc)
    incl_rad = math.radians(incl_deg)
    cos_i = math.cos(incl_rad)
    sin_i = math.sin(incl_rad)

    # First-order J2 secular nodal regression & perigee precession
    j2_factor = 1.5 * EARTH_J2 * n_rad_s * ((EARTH_EQUATORIAL_RADIUS_KM / p_km) ** 2)
    raan_dot = -j2_factor * cos_i
    argp_dot = 0.5 * j2_factor * (5.0 * cos_i * cos_i - 1.0)

    dt_sec = (target_dt - epoch_dt).total_seconds()
    m_rad = (math.radians(mean_anom_deg) + n_rad_s * dt_sec) % (2.0 * math.pi)
    e_anom = _solve_kepler(m_rad, ecc)

    sin_half_e = math.sin(e_anom / 2.0)
    cos_half_e = math.cos(e_anom / 2.0)
    true_anom = 2.0 * math.atan2(
        math.sqrt(1.0 + ecc) * sin_half_e,
        math.sqrt(max(1e-9, 1.0 - ecc)) * cos_half_e,
    )
    radius_km = semi_major_km * (1.0 - ecc * math.cos(e_anom))
    arg_lat = math.radians(argp_deg) + argp_dot * dt_sec + true_anom
    raan = math.radians(raan_deg) + raan_dot * dt_sec

    cos_raan = math.cos(raan)
    sin_raan = math.sin(raan)
    cos_u = math.cos(arg_lat)
    sin_u = math.sin(arg_lat)

    x_eci = radius_km * (cos_raan * cos_u - sin_raan * sin_u * cos_i)
    y_eci = radius_km * (sin_raan * cos_u + cos_raan * sin_u * cos_i)
    z_eci = radius_km * (sin_u * sin_i)

    gmst = _gmst_radians(target_dt)
    cos_g = math.cos(gmst)
    sin_g = math.sin(gmst)
    x_ecef = x_eci * cos_g + y_eci * sin_g
    y_ecef = -x_eci * sin_g + y_eci * cos_g
    z_ecef = z_eci

    lat_deg = math.degrees(math.asin(max(-1.0, min(1.0, z_ecef / max(1.0, radius_km)))))
    lon_deg = math.degrees(math.atan2(y_ecef, x_ecef))
    alt_km = max(120.0, radius_km - EARTH_MEAN_RADIUS_KM)
    vel_kms = math.sqrt(max(0.1, EARTH_MU_KM3_S2 * (2.0 / radius_km - 1.0 / semi_major_km)))
    return lat_deg, lon_deg, alt_km, vel_kms


def _parse_epoch(raw: Any) -> datetime | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


def _match_satellite(
    obj_name: str,
) -> tuple[str, Literal["station", "ocean", "weather"]] | None:
    upper = obj_name.upper().strip()
    if " DEB" in upper or upper.endswith(" DEB") or " R/B" in upper or upper.endswith(" R/B"):
        return None
    for prefix, zh_name, category in _PRIORITY_MATCHERS:
        if upper == prefix or upper.startswith(prefix):
            return zh_name, category
    return None


def _build_orbit_record(
    entry: dict[str, Any],
    display_name: str,
    category: Literal["station", "ocean", "weather"],
    now: datetime,
) -> SatelliteOrbitRecord | None:
    try:
        norad_id = int(entry["NORAD_CAT_ID"])
        obj_name = str(entry["OBJECT_NAME"]).strip()
        mean_motion = float(entry["MEAN_MOTION"])
        ecc = float(entry["ECCENTRICITY"])
        incl = float(entry["INCLINATION"])
        raan = float(entry["RA_OF_ASC_NODE"])
        argp = float(entry["ARG_OF_PERICENTER"])
        mean_anom = float(entry["MEAN_ANOMALY"])
    except (KeyError, TypeError, ValueError):
        return None

    epoch_dt = _parse_epoch(entry.get("EPOCH"))
    if (
        epoch_dt is None
        or not all(math.isfinite(val) for val in (mean_motion, ecc, incl, raan, argp, mean_anom))
        or mean_motion <= 1.0
        or not (0.0 <= ecc < 0.25)
    ):
        return None

    period_min = 1440.0 / mean_motion
    cur_lat, cur_lon, cur_alt, cur_vel = _propagate_gp_point(
        epoch_dt=epoch_dt,
        target_dt=now,
        mean_motion_rev_day=mean_motion,
        ecc=ecc,
        incl_deg=incl,
        raan_deg=raan,
        argp_deg=argp,
        mean_anom_deg=mean_anom,
    )

    orbit_pts: list[OrbitPoint] = []
    period_sec = period_min * 60.0
    for idx in range(ORBIT_SAMPLES):
        frac = -0.45 + (idx / (ORBIT_SAMPLES - 1)) * 1.0
        sample_dt = now + timedelta(seconds=frac * period_sec)
        lat, lon, alt, _vel = _propagate_gp_point(
            epoch_dt=epoch_dt,
            target_dt=sample_dt,
            mean_motion_rev_day=mean_motion,
            ecc=ecc,
            incl_deg=incl,
            raan_deg=raan,
            argp_deg=argp,
            mean_anom_deg=mean_anom,
        )
        orbit_pts.append(OrbitPoint(round(lat, 3), round(lon, 3), round(alt, 1)))

    obj_id_raw = entry.get("OBJECT_ID")
    obj_id = str(obj_id_raw).strip() if isinstance(obj_id_raw, str) and obj_id_raw.strip() else None

    return SatelliteOrbitRecord(
        norad_id=norad_id,
        object_name=obj_name,
        display_name=display_name,
        object_id=obj_id,
        category=category,
        epoch=epoch_dt.isoformat(),
        latitude=round(cur_lat, 4),
        longitude=round(cur_lon, 4),
        altitude_km=round(cur_alt, 1),
        velocity_kms=round(cur_vel, 2),
        inclination_deg=round(incl, 2),
        period_minutes=round(period_min, 1),
        mean_motion_rev_day=round(mean_motion, 4),
        orbit_points=tuple(orbit_pts),
    )


class CelesTrakSatelliteService:
    """Propagates real active space stations and ocean/weather satellites from CelesTrak GP."""

    def __init__(
        self,
        *,
        fetch_gp_list: RawListFetcher | None = None,
        now_fn: Callable[[], datetime] | None = None,
    ) -> None:
        self._fetch_gp_list = fetch_gp_list or _default_fetch_gp_list
        self._now = now_fn or (lambda: datetime.now(UTC))
        self._lock = threading.Lock()
        self._singleflight = SingleFlight()
        self._raw_cache: tuple[datetime, list[dict[str, Any]]] | None = None
        self._pass_cache: OrderedDict[
            tuple[float, float, int, float], tuple[datetime, SatellitePassesSnapshot]
        ] = OrderedDict()

    def get_satellites(self, *, force_refresh: bool = False) -> SatellitesSnapshot:
        now = self._now()
        with self._lock:
            cached = self._raw_cache

        use_cached = not force_refresh and cached is not None and (now - cached[0]) <= GP_LIVE_TTL
        if use_cached and cached is not None:
            retrieved_at, entries = cached
            return self._build_snapshot(
                entries=entries,
                now=now,
                retrieved_at=retrieved_at,
                source_state="CACHED",
            )

        try:
            fetched_at, fresh_entries = self._singleflight.do(
                "celestrak-gp",
                lambda: (self._now(), self._fetch_raw_gp_entries()),
            )
            with self._lock:
                if self._raw_cache is None or fetched_at >= self._raw_cache[0]:
                    self._raw_cache = (fetched_at, fresh_entries)
            return self._build_snapshot(
                entries=fresh_entries,
                now=fetched_at,
                retrieved_at=fetched_at,
                source_state="LIVE",
            )
        except Exception as exc:
            with self._lock:
                latest_cached = self._raw_cache or cached
            if latest_cached is not None and (now - latest_cached[0]) <= GP_STALE_TTL:
                return self._build_snapshot(
                    entries=latest_cached[1],
                    now=now,
                    retrieved_at=latest_cached[0],
                    source_state="CACHED",
                )
            raise SourceDataUnavailableError(
                "CelesTrak NORAD GP ephemeris is currently unavailable (DATA UNAVAILABLE)."
            ) from exc

    def _fetch_raw_gp_entries(self) -> list[dict[str, Any]]:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_st = pool.submit(self._fetch_gp_list, CELESTRAK_STATIONS_URL)
            f_wx = pool.submit(self._fetch_gp_list, CELESTRAK_WEATHER_URL)
            stations = f_st.result()
            weather = f_wx.result()
        return [*stations, *weather]

    def _build_snapshot(
        self,
        *,
        entries: list[dict[str, Any]],
        now: datetime,
        retrieved_at: datetime,
        source_state: Literal["LIVE", "CACHED"],
    ) -> SatellitesSnapshot:
        seen_norad: set[int] = set()
        records: list[SatelliteOrbitRecord] = []

        for entry in entries:
            name = str(entry.get("OBJECT_NAME", "")).strip()
            matched = _match_satellite(name)
            if matched is None:
                continue
            norad_raw = entry.get("NORAD_CAT_ID")
            try:
                norad_id = int(norad_raw) if norad_raw is not None else -1
            except (TypeError, ValueError):
                continue
            if norad_id <= 0 or norad_id in seen_norad:
                continue
            seen_norad.add(norad_id)
            rec = _build_orbit_record(entry, matched[0], matched[1], now)
            if rec is not None:
                records.append(rec)

        cat_order = {"station": 0, "ocean": 1, "weather": 2}
        records.sort(key=lambda r: (cat_order.get(r.category, 3), r.norad_id))
        age = max(0, round((now - retrieved_at).total_seconds())) if source_state == "CACHED" else 0

        return SatellitesSnapshot(
            generated_at=now,
            retrieved_at=retrieved_at,
            content_label="MODEL DATA",
            source_state=source_state,
            cache_age_seconds=age,
            attribution_text=CELESTRAK_ATTRIBUTION,
            coverage=CELESTRAK_COVERAGE,
            warning=CELESTRAK_WARNING,
            source_urls=(CELESTRAK_STATIONS_URL, CELESTRAK_WEATHER_URL),
            total_satellites=len(records),
            satellites=tuple(records),
        )

    def predict_passes(
        self,
        *,
        latitude: float,
        longitude: float,
        hours: int = 24,
        min_elevation_deg: float = 10.0,
    ) -> SatellitePassesSnapshot:
        """Predict upcoming satellite overhead passes for a ground observer using GP ephemeris."""
        now = self._now()
        clamped_hours = max(1, min(hours, 48))
        pass_key = (
            round(latitude, 1),
            round(longitude, 1),
            clamped_hours,
            round(min_elevation_deg, 1),
        )
        with self._lock:
            cached_pass = self._pass_cache.get(pass_key)
            if cached_pass is not None and (now - cached_pass[0]) <= timedelta(minutes=5):
                self._pass_cache.move_to_end(pass_key)
                snap = cached_pass[1]
                return SatellitePassesSnapshot(
                    generated_at=now,
                    retrieved_at=snap.retrieved_at,
                    observer_latitude=round(latitude, 4),
                    observer_longitude=round(longitude, 4),
                    horizon_hours=clamped_hours,
                    min_elevation_deg=min_elevation_deg,
                    content_label="MODEL DATA",
                    source_state="CACHED",
                    attribution_text=snap.attribution_text,
                    warning=snap.warning,
                    total_passes=snap.total_passes,
                    passes=snap.passes,
                )
            cached = self._raw_cache

        if cached is not None and (now - cached[0]) <= GP_LIVE_TTL:
            retrieved_at, entries = cached
            source_state: Literal["LIVE", "CACHED"] = "CACHED"
        else:
            try:
                retrieved_at, entries = self._singleflight.do(
                    "celestrak-gp",
                    lambda: (self._now(), self._fetch_raw_gp_entries()),
                )
                source_state = "LIVE"
                with self._lock:
                    if self._raw_cache is None or retrieved_at >= self._raw_cache[0]:
                        self._raw_cache = (retrieved_at, entries)
            except Exception as exc:
                with self._lock:
                    latest_cached = self._raw_cache or cached
                if latest_cached is not None and (now - latest_cached[0]) <= GP_STALE_TTL:
                    retrieved_at, entries = latest_cached
                    source_state = "CACHED"
                else:
                    raise SourceDataUnavailableError(
                        "CelesTrak NORAD GP ephemeris is unavailable for pass prediction."
                    ) from exc

        obs_lat_r = math.radians(latitude)
        obs_lon_r = math.radians(longitude)
        cos_lat = math.cos(obs_lat_r)
        sin_lat = math.sin(obs_lat_r)
        cos_lon = math.cos(obs_lon_r)
        sin_lon = math.sin(obs_lon_r)
        up_x = cos_lat * cos_lon
        up_y = cos_lat * sin_lon
        up_z = sin_lat
        obs_x = EARTH_MEAN_RADIUS_KM * up_x
        obs_y = EARTH_MEAN_RADIUS_KM * up_y
        obs_z = EARTH_MEAN_RADIUS_KM * up_z

        # 20s sampling catches short high-elevation (up to 60 deg) LEO zenith passes accurately
        step_sec = 20
        total_steps = clamped_hours * (3600 // step_sec)
        seen_norad: set[int] = set()
        found_passes: list[SatellitePassEvent] = []

        # Prioritize stations + Sentinel-3 + top polar weather satellites (up to 10 satellites)
        matched_entries: list[
            tuple[int, str, str, Literal["station", "ocean", "weather"], dict[str, Any]]
        ] = []
        for entry in entries:
            name = str(entry.get("OBJECT_NAME", "")).strip()
            matched = _match_satellite(name)
            if matched is None:
                continue
            try:
                norad_id = int(entry["NORAD_CAT_ID"])
            except (KeyError, TypeError, ValueError):
                continue
            if norad_id <= 0 or norad_id in seen_norad:
                continue
            seen_norad.add(norad_id)
            matched_entries.append((norad_id, name, matched[0], matched[1], entry))

        cat_order = {"station": 0, "ocean": 1, "weather": 2}
        matched_entries.sort(key=lambda item: (cat_order.get(item[3], 3), item[0]))

        for norad_id, obj_name, display_name, category, entry in matched_entries[:10]:
            try:
                mean_motion = float(entry["MEAN_MOTION"])
                ecc = float(entry["ECCENTRICITY"])
                incl = float(entry["INCLINATION"])
                raan = float(entry["RA_OF_ASC_NODE"])
                argp = float(entry["ARG_OF_PERICENTER"])
                mean_anom = float(entry["MEAN_ANOMALY"])
            except (KeyError, TypeError, ValueError):
                continue
            epoch_dt = _parse_epoch(entry.get("EPOCH"))
            if (
                epoch_dt is None
                or not all(
                    math.isfinite(val) for val in (mean_motion, ecc, incl, raan, argp, mean_anom)
                )
                or mean_motion <= 1.0
                or not (0.0 <= ecc < 0.25)
            ):
                continue

            in_pass = False
            rise_dt = now
            max_el = -90.0
            max_el_dt = now
            min_range = 99999.0
            arc_buf: list[OrbitPoint] = []
            passes_for_sat = 0

            for step in range(total_steps + 1):
                sample_dt = now + timedelta(seconds=step * step_sec)
                sat_lat, sat_lon, sat_alt, _vel = _propagate_gp_point(
                    epoch_dt=epoch_dt,
                    target_dt=sample_dt,
                    mean_motion_rev_day=mean_motion,
                    ecc=ecc,
                    incl_deg=incl,
                    raan_deg=raan,
                    argp_deg=argp,
                    mean_anom_deg=mean_anom,
                )
                r_sat = EARTH_MEAN_RADIUS_KM + sat_alt
                slat_r = math.radians(sat_lat)
                slon_r = math.radians(sat_lon)
                sx = r_sat * math.cos(slat_r) * math.cos(slon_r)
                sy = r_sat * math.cos(slat_r) * math.sin(slon_r)
                sz = r_sat * math.sin(slat_r)
                dx = sx - obs_x
                dy = sy - obs_y
                dz = sz - obs_z
                rng = math.sqrt(dx * dx + dy * dy + dz * dz)
                sin_el = (dx * up_x + dy * up_y + dz * up_z) / max(1e-6, rng)
                elev = math.degrees(math.asin(max(-1.0, min(1.0, sin_el))))

                if elev >= min_elevation_deg:
                    if not in_pass:
                        in_pass = True
                        rise_dt = sample_dt
                        max_el = elev
                        max_el_dt = sample_dt
                        min_range = rng
                        arc_buf = []
                    if elev > max_el:
                        max_el = elev
                        max_el_dt = sample_dt
                        min_range = rng
                    arc_buf.append(
                        OrbitPoint(round(sat_lat, 3), round(sat_lon, 3), round(sat_alt, 1))
                    )
                elif in_pass:
                    in_pass = False
                    found_passes.append(
                        _build_pass_event(
                            norad_id=norad_id,
                            object_name=obj_name,
                            display_name=display_name,
                            category=category,
                            rise_at=rise_dt,
                            max_elevation_at=max_el_dt,
                            set_at=sample_dt,
                            step_sec=step_sec,
                            max_elevation_deg=max_el,
                            min_slant_range_km=min_range,
                            arc_buf=arc_buf,
                        )
                    )
                    passes_for_sat += 1
                    if passes_for_sat >= 3:
                        break

            # Flush any pass still above the elevation threshold at the horizon end
            if in_pass and passes_for_sat < 3:
                found_passes.append(
                    _build_pass_event(
                        norad_id=norad_id,
                        object_name=obj_name,
                        display_name=display_name,
                        category=category,
                        rise_at=rise_dt,
                        max_elevation_at=max_el_dt,
                        set_at=now + timedelta(seconds=total_steps * step_sec),
                        step_sec=step_sec,
                        max_elevation_deg=max_el,
                        min_slant_range_km=min_range,
                        arc_buf=arc_buf,
                    )
                )

        found_passes.sort(key=lambda p: (p.rise_at, -p.max_elevation_deg))
        trimmed = found_passes[:16]
        snapshot = SatellitePassesSnapshot(
            generated_at=now,
            retrieved_at=retrieved_at,
            observer_latitude=round(latitude, 4),
            observer_longitude=round(longitude, 4),
            horizon_hours=clamped_hours,
            min_elevation_deg=min_elevation_deg,
            content_label="MODEL DATA",
            source_state=source_state,
            attribution_text=CELESTRAK_ATTRIBUTION,
            warning=CELESTRAK_WARNING,
            total_passes=len(trimmed),
            passes=tuple(trimmed),
        )
        with self._lock:
            self._pass_cache[pass_key] = (now, snapshot)
            self._pass_cache.move_to_end(pass_key)
            while len(self._pass_cache) > 64:
                self._pass_cache.popitem(last=False)
        return snapshot


def _build_pass_event(
    *,
    norad_id: int,
    object_name: str,
    display_name: str,
    category: Literal["station", "ocean", "weather"],
    rise_at: datetime,
    max_elevation_at: datetime,
    set_at: datetime,
    step_sec: int,
    max_elevation_deg: float,
    min_slant_range_km: float,
    arc_buf: list[OrbitPoint],
) -> SatellitePassEvent:
    duration = max(step_sec, int((set_at - rise_at).total_seconds()))
    n_arc = len(arc_buf)
    sampled_arc = (
        tuple(arc_buf[round(i * (n_arc - 1) / 23)] for i in range(24))
        if n_arc > 24
        else tuple(arc_buf)
    )
    return SatellitePassEvent(
        norad_id=norad_id,
        object_name=object_name,
        display_name=display_name,
        category=category,
        rise_at=rise_at,
        max_elevation_at=max_elevation_at,
        set_at=set_at,
        duration_seconds=duration,
        max_elevation_deg=round(max_elevation_deg, 1),
        min_slant_range_km=round(min_slant_range_km, 1),
        arc_points=sampled_arc,
    )


_default_satellite_service = CelesTrakSatelliteService()


def get_satellite_service() -> CelesTrakSatelliteService:
    return _default_satellite_service
