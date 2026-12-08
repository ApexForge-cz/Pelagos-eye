from __future__ import annotations

import re
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal
from urllib.parse import quote

from oceanscope_api.core.errors import SourceDataUnavailableError
from oceanscope_api.core.http import SingleFlight, safe_bounded_get

_STATION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,16}$")

NOAA_NDBC_LATEST_OBS_URL = "https://www.ndbc.noaa.gov/data/latest_obs/latest_obs.txt"

NDBC_ATTRIBUTION = (
    "NOAA National Data Buoy Center (NDBC) Real-Time In-Situ Marine Buoy Observations "
    "(ndbc.noaa.gov, Public Domain)"
)
NDBC_COVERAGE = (
    "Global NOAA NDBC and partner moored ocean buoys & coastal marine stations "
    "(Pacific, Atlantic, Gulf of Mexico, Caribbean, Indian Ocean, Alaska, Hawaii)."
)
NDBC_WARNING = (
    "In-situ buoy sensor observations are automated real-time measurements prior to final "
    "archival QC; verify official marine weather bulletins before voyage decisions."
)

BUOYS_LIVE_TTL = timedelta(minutes=15)
BUOYS_STALE_TTL = timedelta(hours=3)
MAX_RETURNED_BUOYS = 95
MS_TO_KNOTS = 1.943844


@dataclass(frozen=True)
class NdbcBuoyRecord:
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


@dataclass(frozen=True)
class NdbcBuoysSnapshot:
    generated_at: datetime
    retrieved_at: datetime
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: tuple[str, ...]
    total_catalog_stations: int
    returned_stations: int
    buoys: tuple[NdbcBuoyRecord, ...]


TextFetcher = Callable[[str], str]


def _default_fetch_text(url: str) -> str:
    headers = {
        "User-Agent": "OceanScope/1.0 (https://github.com/ApexForge-cz/Pelagos-eye)",
        "Accept": "text/plain",
    }
    try:
        raw = safe_bounded_get(
            url,
            headers=headers,
            timeout_seconds=14.0,
            max_bytes=4 * 1024 * 1024,
        )
        assert raw is not None
        return raw.decode("utf-8", errors="replace")
    except Exception as exc:
        raise RuntimeError(f"NOAA NDBC request failed: {exc}") from exc


def _parse_optional_float(token: str) -> float | None:
    if not token or token == "MM":
        return None
    try:
        return float(token)
    except ValueError:
        return None


def _parse_optional_int(token: str) -> int | None:
    val = _parse_optional_float(token)
    return round(val) if val is not None else None


def _sensor_richness(rec: NdbcBuoyRecord) -> int:
    score = 0
    if rec.wave_height_m is not None:
        score += 4
    if rec.wind_speed_kn is not None:
        score += 3
    if rec.water_temp_c is not None:
        score += 3
    if rec.pressure_hpa is not None:
        score += 2
    if rec.air_temp_c is not None:
        score += 1
    if rec.dominant_wave_period_s is not None:
        score += 1
    return score


def _parse_ndbc_table(raw_text: str, now: datetime) -> NdbcBuoysSnapshot:
    lines = [line.strip() for line in raw_text.splitlines() if line.strip()]
    parsed: list[NdbcBuoyRecord] = []

    for line in lines:
        if line.startswith("#"):
            continue
        cols = line.split()
        # Standard NDBC latest_obs.txt has 22 columns:
        # 0:STN 1:LAT 2:LON 3:YYYY 4:MM 5:DD 6:hh 7:mm
        # 8:WDIR 9:WSPD 10:GST 11:WVHT 12:DPD 13:APD 14:MWD
        # 15:PRES 16:PTDY 17:ATMP 18:WTMP 19:DEWP 20:VIS 21:TIDE
        if len(cols) < 19:
            continue
        station_id = cols[0]
        if not _STATION_ID_RE.match(station_id):
            continue
        lat = _parse_optional_float(cols[1])
        lon = _parse_optional_float(cols[2])
        if lat is None or lon is None or not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
            continue

        try:
            obs_dt = datetime(
                int(cols[3]),
                int(cols[4]),
                int(cols[5]),
                int(cols[6]),
                int(cols[7]),
                tzinfo=UTC,
            )
            obs_iso = obs_dt.isoformat().replace("+00:00", "Z")
        except ValueError:
            continue

        wdir = _parse_optional_int(cols[8])
        wspd_ms = _parse_optional_float(cols[9])
        gst_ms = _parse_optional_float(cols[10])
        wvht = _parse_optional_float(cols[11])
        dpd = _parse_optional_float(cols[12])
        pres = _parse_optional_float(cols[15])
        atmp = _parse_optional_float(cols[17])
        wtmp = _parse_optional_float(cols[18])

        # Skip stations that reported no usable marine sensor value at all
        if wvht is None and wspd_ms is None and wtmp is None and pres is None:
            continue

        parsed.append(
            NdbcBuoyRecord(
                station_id=station_id,
                latitude=round(lat, 4),
                longitude=round(lon, 4),
                observed_at=obs_iso,
                wind_direction_deg=wdir,
                wind_speed_kn=round(wspd_ms * MS_TO_KNOTS, 1) if wspd_ms is not None else None,
                wind_gust_kn=round(gst_ms * MS_TO_KNOTS, 1) if gst_ms is not None else None,
                wave_height_m=round(wvht, 2) if wvht is not None else None,
                dominant_wave_period_s=round(dpd, 1) if dpd is not None else None,
                pressure_hpa=round(pres, 1) if pres is not None else None,
                air_temp_c=round(atmp, 1) if atmp is not None else None,
                water_temp_c=round(wtmp, 1) if wtmp is not None else None,
                station_url=(
                    "https://www.ndbc.noaa.gov/station_page.php?station="
                    f"{quote(station_id, safe='')}"
                ),
            )
        )

    if not parsed:
        raise RuntimeError("NOAA NDBC table returned zero valid marine buoy rows")

    # Spatially distribute across 6x6 degree ocean cells, keeping the richest sensor buoy per cell
    parsed.sort(key=lambda r: (-_sensor_richness(r), -(r.wave_height_m or 0.0), r.station_id))
    selected: list[NdbcBuoyRecord] = []
    seen_cells: set[tuple[int, int]] = set()
    overflow: list[NdbcBuoyRecord] = []

    for rec in parsed:
        cell = (int(rec.latitude // 6), int(rec.longitude // 6))
        if cell not in seen_cells:
            seen_cells.add(cell)
            selected.append(rec)
            if len(selected) >= MAX_RETURNED_BUOYS:
                break
        else:
            overflow.append(rec)

    if len(selected) < MAX_RETURNED_BUOYS:
        selected.extend(overflow[: MAX_RETURNED_BUOYS - len(selected)])

    return NdbcBuoysSnapshot(
        generated_at=now,
        retrieved_at=now,
        source_state="LIVE",
        cache_age_seconds=0,
        attribution_text=NDBC_ATTRIBUTION,
        coverage=NDBC_COVERAGE,
        warning=NDBC_WARNING,
        source_urls=(NOAA_NDBC_LATEST_OBS_URL,),
        total_catalog_stations=len(parsed),
        returned_stations=len(selected),
        buoys=tuple(selected),
    )


class NoaaNdbcBuoyService:
    """Fetches and caches live physical NOAA NDBC marine buoy sensor measurements."""

    def __init__(self, fetcher: TextFetcher | None = None) -> None:
        self._fetcher = fetcher or _default_fetch_text
        self._lock = threading.Lock()
        self._singleflight = SingleFlight()
        self._cached: NdbcBuoysSnapshot | None = None
        self._cached_at: datetime | None = None

    def get_buoys(self, *, force_refresh: bool = False) -> NdbcBuoysSnapshot:
        now = datetime.now(UTC)
        with self._lock:
            if (
                not force_refresh
                and self._cached is not None
                and self._cached_at is not None
                and now - self._cached_at <= BUOYS_LIVE_TTL
            ):
                age = int((now - self._cached_at).total_seconds())
                return self._with_cache_state(self._cached, now, "LIVE", age)

        try:
            fresh = self._singleflight.do(
                "buoys",
                lambda: _parse_ndbc_table(
                    self._fetcher(NOAA_NDBC_LATEST_OBS_URL), datetime.now(UTC)
                ),
            )
        except Exception as exc:
            with self._lock:
                if (
                    self._cached is not None
                    and self._cached_at is not None
                    and now - self._cached_at <= BUOYS_STALE_TTL
                ):
                    age = int((now - self._cached_at).total_seconds())
                    return self._with_cache_state(self._cached, now, "CACHED", age)
            raise SourceDataUnavailableError(
                "DATA UNAVAILABLE: NOAA NDBC marine buoy feed is unreachable."
            ) from exc

        with self._lock:
            if self._cached_at is None or fresh.retrieved_at >= self._cached_at:
                self._cached = fresh
                self._cached_at = fresh.retrieved_at
        return fresh

    @staticmethod
    def _with_cache_state(
        snapshot: NdbcBuoysSnapshot,
        now: datetime,
        state: Literal["LIVE", "CACHED"],
        age_seconds: int,
    ) -> NdbcBuoysSnapshot:
        return NdbcBuoysSnapshot(
            generated_at=now,
            retrieved_at=snapshot.retrieved_at,
            source_state=state,
            cache_age_seconds=age_seconds,
            attribution_text=snapshot.attribution_text,
            coverage=snapshot.coverage,
            warning=snapshot.warning,
            source_urls=snapshot.source_urls,
            total_catalog_stations=snapshot.total_catalog_stations,
            returned_stations=snapshot.returned_stations,
            buoys=snapshot.buoys,
        )


_buoy_service: NoaaNdbcBuoyService | None = None


def get_ndbc_buoy_service() -> NoaaNdbcBuoyService:
    global _buoy_service
    if _buoy_service is None:
        _buoy_service = NoaaNdbcBuoyService()
    return _buoy_service
