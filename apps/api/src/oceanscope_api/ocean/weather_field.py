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
from urllib.parse import urlencode

from oceanscope_api.core.errors import SourceDataUnavailableError
from oceanscope_api.core.http import SingleFlight
from oceanscope_api.ocean.provider import OPEN_METEO_MARINE_URL
from oceanscope_api.ports.contracts import PortDataError
from oceanscope_api.ports.download import HttpDownloader

OPEN_METEO_WEATHER_URL = "https://api.open-meteo.com/v1/forecast"

OPEN_METEO_ATTRIBUTION = (
    "Weather & marine model data by Open-Meteo.com (CC BY 4.0); "
    "underlying numerical weather and wave providers are documented by Open-Meteo"
)
OPEN_METEO_WARNING = (
    "Numerical MODEL DATA with coastal and grid-resolution limitations; "
    "not for navigation, routing, collision avoidance, or emergency decisions."
)

FIELD_LIVE_TTL = timedelta(minutes=15)
FIELD_CACHE_TTL = timedelta(minutes=60)
GLOBAL_GRID_LIVE_TTL = timedelta(minutes=20)
GLOBAL_GRID_CACHE_TTL = timedelta(minutes=90)
POINT_CACHE_TTL = timedelta(minutes=10)
MAX_POINT_CACHE_ENTRIES = 128

# Uniform 9x18 (162-point) global WGS 84 meteorological and marine grid
GLOBAL_GRID_LATS: tuple[float, ...] = (
    -72.0,
    -54.0,
    -36.0,
    -18.0,
    0.0,
    18.0,
    36.0,
    54.0,
    72.0,
)
GLOBAL_GRID_LONS: tuple[float, ...] = (
    -170.0,
    -150.0,
    -130.0,
    -110.0,
    -90.0,
    -70.0,
    -50.0,
    -30.0,
    -10.0,
    10.0,
    30.0,
    50.0,
    70.0,
    90.0,
    110.0,
    130.0,
    150.0,
    170.0,
)


@dataclass(frozen=True)
class MaritimeWeatherStationSpec:
    station_id: str
    name: str
    region: str
    latitude: float
    longitude: float


# Curated bounded set of 18 real global maritime chokepoints and sea lanes
# (WGS 84 offshore sea coordinates for Open-Meteo Marine + 10m Wind models).
MARITIME_WEATHER_STATIONS: tuple[MaritimeWeatherStationSpec, ...] = (
    MaritimeWeatherStationSpec("gulf-of-finland", "芬兰湾", "波罗的海", 59.95, 25.00),
    MaritimeWeatherStationSpec("us-gulf", "墨西哥湾航道", "北美海域", 28.80, -90.00),
    MaritimeWeatherStationSpec("south-china-sea", "南海主航道", "亚太海域", 16.50, 114.00),
    MaritimeWeatherStationSpec("east-china-sea", "东海外海", "亚太海域", 30.80, 123.60),
    MaritimeWeatherStationSpec("taiwan-strait", "台湾海峡", "亚太海域", 24.20, 119.50),
    MaritimeWeatherStationSpec("malacca-strait", "马六甲海峡", "东南亚航道", 2.80, 100.80),
    MaritimeWeatherStationSpec("tokyo-bay", "东京湾外海", "西北太平洋", 34.80, 140.40),
    MaritimeWeatherStationSpec("bay-of-bengal", "孟加拉湾", "印度洋", 13.50, 88.00),
    MaritimeWeatherStationSpec("strait-of-hormuz", "霍尔木兹海峡", "波斯湾", 26.55, 56.45),
    MaritimeWeatherStationSpec("bab-el-mandeb", "曼德海峡", "红海/亚丁湾", 12.75, 43.35),
    MaritimeWeatherStationSpec("suez-north", "苏伊士北口", "东地中海", 31.80, 32.30),
    MaritimeWeatherStationSpec("mediterranean", "地中海中部", "地中海", 36.20, 15.50),
    MaritimeWeatherStationSpec("gibraltar", "直布罗陀海峡", "大西洋东岸", 35.95, -5.60),
    MaritimeWeatherStationSpec("english-channel", "英吉利海峡", "西北欧航道", 50.10, -1.20),
    MaritimeWeatherStationSpec("north-sea", "北海航道", "西北欧航道", 55.50, 3.50),
    MaritimeWeatherStationSpec("north-atlantic", "北大西洋主航道", "北大西洋", 42.00, -42.00),
    MaritimeWeatherStationSpec("panama-approaches", "巴拿马运河外海", "加勒比海", 9.80, -79.80),
    MaritimeWeatherStationSpec("cape-of-good-hope", "好望角航道", "南大西洋", -34.80, 18.40),
)


@dataclass(frozen=True)
class WeatherFieldStation:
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


@dataclass(frozen=True)
class WeatherFieldSnapshot:
    generated_at: datetime
    retrieved_at: datetime
    content_label: Literal["MODEL DATA"]
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    warning: str
    source_urls: tuple[str, ...]
    stations: tuple[WeatherFieldStation, ...]


@dataclass(frozen=True)
class PointWeatherHour:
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


@dataclass(frozen=True)
class PointWeatherSnapshot:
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
    source_urls: tuple[str, ...]
    hours: tuple[PointWeatherHour, ...]


@dataclass(frozen=True)
class GlobalGridCell:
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


@dataclass(frozen=True)
class GlobalWeatherGridSnapshot:
    generated_at: datetime
    retrieved_at: datetime
    content_label: Literal["MODEL DATA"]
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    warning: str
    source_urls: tuple[str, ...]
    latitudes: tuple[float, ...]
    longitudes: tuple[float, ...]
    cells: tuple[GlobalGridCell, ...]


JsonFetcher = Callable[[str], Any]


def _default_json_fetcher(url: str) -> Any:
    try:
        with HttpDownloader(timeout_seconds=12.0) as downloader:
            response = downloader.get(url, max_bytes=4_000_000)
    except PortDataError as error:
        raise SourceDataUnavailableError(f"Open-Meteo request failed: {error}") from error
    try:
        return json.loads(response.content)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise SourceDataUnavailableError("Open-Meteo response was not valid JSON") from error


class MarineWeatherFieldService:
    """Bounded, provenance-preserving Open-Meteo marine + wind vector field service."""

    def __init__(
        self,
        *,
        fetcher: JsonFetcher | None = None,
        now: Callable[[], datetime] | None = None,
    ) -> None:
        self._fetcher = fetcher or _default_json_fetcher
        self._now = now or (lambda: datetime.now(UTC))
        self._lock = threading.Lock()
        self._singleflight = SingleFlight()
        self._cached_field: WeatherFieldSnapshot | None = None
        self._cached_global_grid: GlobalWeatherGridSnapshot | None = None
        self._point_cache: OrderedDict[tuple[float, float], PointWeatherSnapshot] = OrderedDict()

    def get_weather_field(self, *, force_refresh: bool = False) -> WeatherFieldSnapshot:
        now = self._now()
        with self._lock:
            cached = self._cached_field
        if cached is not None and not force_refresh:
            age = int(max(0.0, (now - cached.retrieved_at).total_seconds()))
            if age <= FIELD_LIVE_TTL.total_seconds():
                return WeatherFieldSnapshot(
                    generated_at=now,
                    retrieved_at=cached.retrieved_at,
                    content_label="MODEL DATA",
                    source_state="CACHED",
                    cache_age_seconds=age,
                    attribution_text=cached.attribution_text,
                    warning=cached.warning,
                    source_urls=cached.source_urls,
                    stations=cached.stations,
                )

        try:
            fresh = self._singleflight.do(
                "weather-field",
                lambda: self._fetch_weather_field(self._now()),
            )
            with self._lock:
                if (
                    self._cached_field is None
                    or fresh.retrieved_at >= self._cached_field.retrieved_at
                ):
                    self._cached_field = fresh
            return fresh
        except SourceDataUnavailableError:
            with self._lock:
                latest_cached = self._cached_field or cached
            if latest_cached is not None:
                age = int(max(0.0, (now - latest_cached.retrieved_at).total_seconds()))
                if age <= FIELD_CACHE_TTL.total_seconds():
                    return WeatherFieldSnapshot(
                        generated_at=now,
                        retrieved_at=latest_cached.retrieved_at,
                        content_label="MODEL DATA",
                        source_state="CACHED",
                        cache_age_seconds=age,
                        attribution_text=latest_cached.attribution_text,
                        warning=latest_cached.warning,
                        source_urls=latest_cached.source_urls,
                        stations=latest_cached.stations,
                    )
            raise

    def get_point_weather(
        self,
        *,
        latitude: float,
        longitude: float,
    ) -> PointWeatherSnapshot:
        now = self._now()
        # 0.05 deg (~5.5 km) quantization avoids bleeding inland NO COVERAGE onto offshore cells
        key = (round(latitude * 20) / 20, round(longitude * 20) / 20)
        with self._lock:
            cached = self._point_cache.get(key)
            if cached is not None:
                self._point_cache.move_to_end(key)
        if cached is not None:
            age = int(max(0.0, (now - cached.retrieved_at).total_seconds()))
            if age <= POINT_CACHE_TTL.total_seconds():
                return PointWeatherSnapshot(
                    generated_at=now,
                    retrieved_at=cached.retrieved_at,
                    requested_latitude=latitude,
                    requested_longitude=longitude,
                    grid_latitude=cached.grid_latitude,
                    grid_longitude=cached.grid_longitude,
                    content_label="MODEL DATA",
                    source_state="CACHED",
                    cache_age_seconds=age,
                    marine_coverage=cached.marine_coverage,
                    attribution_text=cached.attribution_text,
                    warning=cached.warning,
                    source_urls=cached.source_urls,
                    hours=cached.hours,
                )

        fresh = self._singleflight.do(
            f"point:{key[0]}:{key[1]}",
            lambda: self._fetch_point_weather(
                latitude=latitude, longitude=longitude, now=self._now()
            ),
        )
        with self._lock:
            self._point_cache[key] = fresh
            self._point_cache.move_to_end(key)
            while len(self._point_cache) > MAX_POINT_CACHE_ENTRIES:
                self._point_cache.popitem(last=False)
        return fresh

    def get_global_grid(self, *, force_refresh: bool = False) -> GlobalWeatherGridSnapshot:
        now = self._now()
        with self._lock:
            cached = self._cached_global_grid
        if cached is not None and not force_refresh:
            age = int(max(0.0, (now - cached.retrieved_at).total_seconds()))
            if age <= GLOBAL_GRID_LIVE_TTL.total_seconds():
                return GlobalWeatherGridSnapshot(
                    generated_at=now,
                    retrieved_at=cached.retrieved_at,
                    content_label="MODEL DATA",
                    source_state="CACHED",
                    cache_age_seconds=age,
                    attribution_text=cached.attribution_text,
                    warning=cached.warning,
                    source_urls=cached.source_urls,
                    latitudes=cached.latitudes,
                    longitudes=cached.longitudes,
                    cells=cached.cells,
                )

        try:
            fresh = self._singleflight.do(
                "global-grid",
                lambda: self._fetch_global_grid(self._now()),
            )
            with self._lock:
                if (
                    self._cached_global_grid is None
                    or fresh.retrieved_at >= self._cached_global_grid.retrieved_at
                ):
                    self._cached_global_grid = fresh
            return fresh
        except SourceDataUnavailableError:
            with self._lock:
                latest_cached = self._cached_global_grid or cached
            if latest_cached is not None:
                age = int(max(0.0, (now - latest_cached.retrieved_at).total_seconds()))
                if age <= GLOBAL_GRID_CACHE_TTL.total_seconds():
                    return GlobalWeatherGridSnapshot(
                        generated_at=now,
                        retrieved_at=latest_cached.retrieved_at,
                        content_label="MODEL DATA",
                        source_state="CACHED",
                        cache_age_seconds=age,
                        attribution_text=latest_cached.attribution_text,
                        warning=latest_cached.warning,
                        source_urls=latest_cached.source_urls,
                        latitudes=latest_cached.latitudes,
                        longitudes=latest_cached.longitudes,
                        cells=latest_cached.cells,
                    )
            raise

    def _fetch_global_grid(self, now: datetime) -> GlobalWeatherGridSnapshot:
        coords = [(lat, lon) for lat in GLOBAL_GRID_LATS for lon in GLOBAL_GRID_LONS]
        lat_csv = ",".join(f"{lat:.1f}" for lat, _ in coords)
        lon_csv = ",".join(f"{lon:.1f}" for _, lon in coords)

        atm_url = f"{OPEN_METEO_WEATHER_URL}?" + urlencode(
            {
                "latitude": lat_csv,
                "longitude": lon_csv,
                "current": (
                    "temperature_2m,wind_speed_10m,wind_direction_10m,pressure_msl,cloud_cover"
                ),
                "wind_speed_unit": "kn",
                "timezone": "GMT",
            }
        )
        mar_url = f"{OPEN_METEO_MARINE_URL}?" + urlencode(
            {
                "latitude": lat_csv,
                "longitude": lon_csv,
                "current": (
                    "wave_height,wave_direction,sea_surface_temperature,"
                    "ocean_current_velocity,ocean_current_direction"
                ),
                "timezone": "GMT",
                "cell_selection": "sea",
            }
        )

        def _safe_marine() -> list[dict[str, Any]] | None:
            try:
                raw_mar = self._fetcher(mar_url)
                return _as_batch_list(raw_mar, len(coords))
            except SourceDataUnavailableError:
                return None

        with ThreadPoolExecutor(max_workers=2) as pool:
            atm_future = pool.submit(self._fetcher, atm_url)
            mar_future = pool.submit(_safe_marine)
            atm_raw = atm_future.result()
            marine_items = mar_future.result()

        atm_items = _as_batch_list(atm_raw, len(coords))

        cells: list[GlobalGridCell] = []
        for idx, (lat, lon) in enumerate(coords):
            a_doc = atm_items[idx]
            raw_a = a_doc.get("current")
            a_cur: dict[str, Any] = raw_a if isinstance(raw_a, dict) else {}
            m_doc: dict[str, Any] = marine_items[idx] if marine_items is not None else {}
            raw_m = m_doc.get("current")
            m_cur: dict[str, Any] = raw_m if isinstance(raw_m, dict) else {}
            observed_at = _as_iso_utc(a_cur.get("time")) or _as_iso_utc(m_cur.get("time"))
            cells.append(
                GlobalGridCell(
                    latitude=lat,
                    longitude=lon,
                    observed_at=observed_at,
                    temperature_2m_c=_opt_float(a_cur.get("temperature_2m")),
                    wind_speed_kn=_opt_float(a_cur.get("wind_speed_10m")),
                    wind_direction_deg=_opt_float(a_cur.get("wind_direction_10m")),
                    pressure_hpa=_opt_float(a_cur.get("pressure_msl")),
                    cloud_cover_pct=_opt_float(a_cur.get("cloud_cover")),
                    sea_surface_temperature_c=_opt_float(m_cur.get("sea_surface_temperature")),
                    wave_height_m=_opt_float(m_cur.get("wave_height")),
                    wave_direction_deg=_opt_float(m_cur.get("wave_direction")),
                    ocean_current_velocity_kmh=_opt_float(m_cur.get("ocean_current_velocity")),
                    ocean_current_direction_deg=_opt_float(m_cur.get("ocean_current_direction")),
                )
            )

        return GlobalWeatherGridSnapshot(
            generated_at=now,
            retrieved_at=now,
            content_label="MODEL DATA",
            source_state="LIVE",
            cache_age_seconds=None,
            attribution_text=OPEN_METEO_ATTRIBUTION,
            warning=OPEN_METEO_WARNING,
            source_urls=(OPEN_METEO_WEATHER_URL, OPEN_METEO_MARINE_URL),
            latitudes=GLOBAL_GRID_LATS,
            longitudes=GLOBAL_GRID_LONS,
            cells=tuple(cells),
        )

    def _fetch_weather_field(self, now: datetime) -> WeatherFieldSnapshot:
        lat_csv = ",".join(f"{s.latitude:.4f}" for s in MARITIME_WEATHER_STATIONS)
        lon_csv = ",".join(f"{s.longitude:.4f}" for s in MARITIME_WEATHER_STATIONS)

        wind_url = f"{OPEN_METEO_WEATHER_URL}?" + urlencode(
            {
                "latitude": lat_csv,
                "longitude": lon_csv,
                "current": (
                    "wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,temperature_2m"
                ),
                "wind_speed_unit": "kn",
                "timezone": "GMT",
            }
        )
        marine_url = f"{OPEN_METEO_MARINE_URL}?" + urlencode(
            {
                "latitude": lat_csv,
                "longitude": lon_csv,
                "current": (
                    "wave_height,wave_direction,wave_period,"
                    "sea_surface_temperature,ocean_current_velocity,ocean_current_direction"
                ),
                "timezone": "GMT",
                "cell_selection": "sea",
            }
        )

        wind_raw = self._fetcher(wind_url)
        wind_items = _as_batch_list(wind_raw, len(MARITIME_WEATHER_STATIONS))

        marine_items: list[dict[str, Any]] | None = None
        try:
            marine_raw = self._fetcher(marine_url)
            marine_items = _as_batch_list(marine_raw, len(MARITIME_WEATHER_STATIONS))
        except SourceDataUnavailableError:
            marine_items = None

        stations: list[WeatherFieldStation] = []
        for idx, spec in enumerate(MARITIME_WEATHER_STATIONS):
            w_doc = wind_items[idx]
            raw_w_cur = w_doc.get("current")
            w_cur: dict[str, Any] = raw_w_cur if isinstance(raw_w_cur, dict) else {}
            m_doc: dict[str, Any] = marine_items[idx] if marine_items is not None else {}
            raw_m_cur = m_doc.get("current")
            m_cur: dict[str, Any] = raw_m_cur if isinstance(raw_m_cur, dict) else {}

            observed_at = _as_iso_utc(w_cur.get("time")) or _as_iso_utc(m_cur.get("time"))
            m_lat = _opt_float(m_doc.get("latitude"))
            m_lon = _opt_float(m_doc.get("longitude"))
            stations.append(
                WeatherFieldStation(
                    station_id=spec.station_id,
                    name=spec.name,
                    region=spec.region,
                    latitude=spec.latitude,
                    longitude=spec.longitude,
                    grid_latitude=m_lat if m_lat is not None else _opt_float(w_doc.get("latitude")),
                    grid_longitude=(
                        m_lon if m_lon is not None else _opt_float(w_doc.get("longitude"))
                    ),
                    observed_at=observed_at,
                    wind_speed_kn=_opt_float(w_cur.get("wind_speed_10m")),
                    wind_direction_deg=_opt_float(w_cur.get("wind_direction_10m")),
                    wind_gusts_kn=_opt_float(w_cur.get("wind_gusts_10m")),
                    pressure_hpa=_opt_float(w_cur.get("pressure_msl")),
                    air_temperature_c=_opt_float(w_cur.get("temperature_2m")),
                    wave_height_m=_opt_float(m_cur.get("wave_height")),
                    wave_direction_deg=_opt_float(m_cur.get("wave_direction")),
                    wave_period_s=_opt_float(m_cur.get("wave_period")),
                    sea_surface_temperature_c=_opt_float(m_cur.get("sea_surface_temperature")),
                    ocean_current_velocity_kmh=_opt_float(m_cur.get("ocean_current_velocity")),
                    ocean_current_direction_deg=_opt_float(m_cur.get("ocean_current_direction")),
                )
            )

        return WeatherFieldSnapshot(
            generated_at=now,
            retrieved_at=now,
            content_label="MODEL DATA",
            source_state="LIVE",
            cache_age_seconds=None,
            attribution_text=OPEN_METEO_ATTRIBUTION,
            warning=OPEN_METEO_WARNING,
            source_urls=(OPEN_METEO_WEATHER_URL, OPEN_METEO_MARINE_URL),
            stations=tuple(stations),
        )

    def _fetch_point_weather(
        self,
        *,
        latitude: float,
        longitude: float,
        now: datetime,
    ) -> PointWeatherSnapshot:
        wind_url = f"{OPEN_METEO_WEATHER_URL}?" + urlencode(
            {
                "latitude": f"{latitude:.4f}",
                "longitude": f"{longitude:.4f}",
                "hourly": (
                    "wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,temperature_2m"
                ),
                "forecast_hours": 24,
                "wind_speed_unit": "kn",
                "timezone": "GMT",
            }
        )
        marine_url = f"{OPEN_METEO_MARINE_URL}?" + urlencode(
            {
                "latitude": f"{latitude:.4f}",
                "longitude": f"{longitude:.4f}",
                "hourly": (
                    "wave_height,wave_direction,wave_period,"
                    "sea_surface_temperature,ocean_current_velocity,ocean_current_direction"
                ),
                "forecast_hours": 24,
                "timezone": "GMT",
                "cell_selection": "sea",
            }
        )

        wind_doc = self._fetcher(wind_url)
        if not isinstance(wind_doc, dict) or not isinstance(wind_doc.get("hourly"), dict):
            raise SourceDataUnavailableError("Open-Meteo wind hourly payload is missing")
        w_hourly: dict[str, Any] = wind_doc["hourly"]
        times = w_hourly.get("time")
        if not isinstance(times, list) or not times:
            raise SourceDataUnavailableError("Open-Meteo wind hourly times are missing")

        m_hourly: dict[str, Any] = {}
        marine_doc: dict[str, Any] = {}
        marine_fetch_failed = False
        try:
            raw_m = self._fetcher(marine_url)
            if isinstance(raw_m, dict) and isinstance(raw_m.get("hourly"), dict):
                marine_doc = raw_m
                m_hourly = raw_m["hourly"]
        except SourceDataUnavailableError:
            marine_doc = {}
            m_hourly = {}
            marine_fetch_failed = True

        hours: list[PointWeatherHour] = []
        has_marine_values = False
        for idx, raw_time in enumerate(times[:24]):
            valid_at = _as_iso_utc(raw_time)
            if valid_at is None:
                continue
            wave_h = _list_float(m_hourly.get("wave_height"), idx)
            sst = _list_float(m_hourly.get("sea_surface_temperature"), idx)
            curr_v = _list_float(m_hourly.get("ocean_current_velocity"), idx)
            if wave_h is not None or sst is not None or curr_v is not None:
                has_marine_values = True
            hours.append(
                PointWeatherHour(
                    valid_at=valid_at,
                    wind_speed_kn=_list_float(w_hourly.get("wind_speed_10m"), idx),
                    wind_direction_deg=_list_float(w_hourly.get("wind_direction_10m"), idx),
                    wind_gusts_kn=_list_float(w_hourly.get("wind_gusts_10m"), idx),
                    pressure_hpa=_list_float(w_hourly.get("pressure_msl"), idx),
                    air_temperature_c=_list_float(w_hourly.get("temperature_2m"), idx),
                    wave_height_m=wave_h,
                    wave_direction_deg=_list_float(m_hourly.get("wave_direction"), idx),
                    wave_period_s=_list_float(m_hourly.get("wave_period"), idx),
                    sea_surface_temperature_c=sst,
                    ocean_current_velocity_kmh=curr_v,
                    ocean_current_direction_deg=_list_float(
                        m_hourly.get("ocean_current_direction"), idx
                    ),
                )
            )

        pm_lat = _opt_float(marine_doc.get("latitude"))
        pm_lon = _opt_float(marine_doc.get("longitude"))
        marine_cov: Literal["COVERED", "NO COVERAGE", "DATA UNAVAILABLE"] = (
            "COVERED"
            if has_marine_values
            else ("DATA UNAVAILABLE" if marine_fetch_failed else "NO COVERAGE")
        )
        return PointWeatherSnapshot(
            generated_at=now,
            retrieved_at=now,
            requested_latitude=latitude,
            requested_longitude=longitude,
            grid_latitude=pm_lat if pm_lat is not None else _opt_float(wind_doc.get("latitude")),
            grid_longitude=pm_lon if pm_lon is not None else _opt_float(wind_doc.get("longitude")),
            content_label="MODEL DATA",
            source_state="LIVE",
            cache_age_seconds=0,
            marine_coverage=marine_cov,
            attribution_text=OPEN_METEO_ATTRIBUTION,
            warning=OPEN_METEO_WARNING,
            source_urls=(OPEN_METEO_WEATHER_URL, OPEN_METEO_MARINE_URL),
            hours=tuple(hours),
        )


def _as_batch_list(payload: Any, expected: int) -> list[dict[str, Any]]:
    if isinstance(payload, dict) and expected == 1:
        return [payload]
    if (
        isinstance(payload, list)
        and len(payload) == expected
        and all(isinstance(item, dict) for item in payload)
    ):
        return list(payload)
    raise SourceDataUnavailableError("Open-Meteo batch response length did not match request")


def _opt_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)) and math.isfinite(float(value)):
        return float(value)
    return None


def _list_float(values: Any, index: int) -> float | None:
    if not isinstance(values, list) or index >= len(values):
        return None
    return _opt_float(values[index])


def _as_iso_utc(value: Any) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    try:
        normalized = text[:-1] + "+00:00" if text.endswith("Z") else text
        dt = datetime.fromisoformat(normalized)
        utc_dt = dt.astimezone(UTC) if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
        return utc_dt.isoformat().replace("+00:00", "Z")
    except ValueError:
        return f"{text}:00Z" if len(text) == 16 else f"{text}Z"


_default_weather_field_service = MarineWeatherFieldService()


def get_weather_field_service() -> MarineWeatherFieldService:
    return _default_weather_field_service
