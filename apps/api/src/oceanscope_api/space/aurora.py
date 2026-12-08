from __future__ import annotations

import json
import math
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from oceanscope_api.core.errors import SourceDataUnavailableError
from oceanscope_api.core.http import SingleFlight, safe_bounded_get

NOAA_AURORA_URL = "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json"
NOAA_KP_URL = "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json"

NOAA_SWPC_ATTRIBUTION = (
    "NOAA Space Weather Prediction Center (SWPC) OVATION Prime Aurora & Planetary K-Index "
    "(services.swpc.noaa.gov, Public Domain)"
)
NOAA_SWPC_WARNING = (
    "MODEL DATA: Short-term OVATION Prime auroral precipitation forecast paired with real-time "
    "estimated Kp index; for situational awareness only, not for aviation/HF radio dispatch."
)

AURORA_LIVE_TTL = timedelta(minutes=15)
AURORA_STALE_TTL = timedelta(hours=2)
MAX_AURORA_POINTS = 1400


@dataclass(frozen=True)
class AuroraPoint:
    latitude: float
    longitude: float
    probability: int


@dataclass(frozen=True)
class AuroraSnapshot:
    generated_at: datetime
    retrieved_at: datetime
    observation_time: str | None
    forecast_time: str | None
    content_label: Literal["MODEL DATA"]
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    warning: str
    source_urls: tuple[str, ...]
    kp_index: float | None
    kp_observed_at: str | None
    storm_scale: str
    max_probability_north: int
    max_probability_south: int
    total_points: int
    points: tuple[AuroraPoint, ...]


JsonAnyFetcher = Callable[[str], Any]


def _default_fetch_json(url: str) -> Any:
    headers = {
        "User-Agent": "OceanScope/1.0 (https://github.com/ApexForge-cz/Pelagos-eye)",
        "Accept": "application/json",
    }
    try:
        raw = safe_bounded_get(
            url,
            headers=headers,
            timeout_seconds=14.0,
            max_bytes=6 * 1024 * 1024,
        )
        assert raw is not None
        return json.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise RuntimeError(f"NOAA SWPC request failed: {exc}") from exc


def _kp_to_storm_scale(kp: float | None) -> str:
    if kp is None:
        return "UNKNOWN"
    if kp >= 9.0:
        return "G5"
    if kp >= 8.0:
        return "G4"
    if kp >= 7.0:
        return "G3"
    if kp >= 6.0:
        return "G2"
    if kp >= 5.0:
        return "G1"
    return "G0"


def _parse_aurora_payload(
    aurora_raw: Any,
    kp_raw: Any,
    now: datetime,
) -> AuroraSnapshot:
    if not isinstance(aurora_raw, dict):
        raise RuntimeError("NOAA OVATION payload was not a JSON object")

    obs_time = (
        str(aurora_raw.get("Observation Time"))
        if aurora_raw.get("Observation Time") is not None
        else None
    )
    fc_time = (
        str(aurora_raw.get("Forecast Time"))
        if aurora_raw.get("Forecast Time") is not None
        else None
    )

    coords = aurora_raw.get("coordinates")
    if not isinstance(coords, list):
        raise RuntimeError("NOAA OVATION payload missing coordinates list")

    north_max = 0
    south_max = 0
    filtered: list[AuroraPoint] = []
    for item in coords:
        if not isinstance(item, (list, tuple)) or len(item) < 3:
            continue
        try:
            lon_raw = float(item[0])
            lat = float(item[1])
            prob_raw = float(item[2])
        except (TypeError, ValueError):
            continue
        if not (math.isfinite(lon_raw) and math.isfinite(lat) and math.isfinite(prob_raw)):
            continue
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lon_raw <= 360.0):
            continue
        prob = max(0, min(100, round(prob_raw)))
        if prob < 6 or abs(lat) < 42.0:
            continue
        lon = lon_raw - 360.0 if lon_raw > 180.0 else lon_raw
        if lat >= 0 and prob > north_max:
            north_max = prob
        if lat < 0 and prob > south_max:
            south_max = prob
        filtered.append(
            AuroraPoint(latitude=round(lat, 2), longitude=round(lon, 2), probability=prob)
        )

    if len(filtered) > MAX_AURORA_POINTS:
        # Uniform float resampling preserves both hemispheres cleanly instead of head truncation
        def _uniform_sample(items: list[AuroraPoint], target: int) -> list[AuroraPoint]:
            n = len(items)
            if n <= target or target < 2:
                return items[:target]
            return [items[round(i * (n - 1) / (target - 1))] for i in range(target)]

        filtered.sort(key=lambda p: (p.latitude, p.longitude))
        strong = [p for p in filtered if p.probability >= 22]
        if len(strong) >= MAX_AURORA_POINTS:
            filtered = _uniform_sample(strong, MAX_AURORA_POINTS)
        else:
            rest = [p for p in filtered if p.probability < 22]
            remaining = MAX_AURORA_POINTS - len(strong)
            filtered = strong + _uniform_sample(rest, remaining)

    kp_val: float | None = None
    kp_time: str | None = None
    if isinstance(kp_raw, list) and kp_raw:
        for entry in reversed(kp_raw):
            if not isinstance(entry, dict):
                continue
            raw_est = entry.get("estimated_kp")
            if raw_est is None:
                raw_est = entry.get("kp_index")
            if raw_est is not None:
                try:
                    parsed_kp = float(raw_est)
                    if not math.isfinite(parsed_kp):
                        continue
                    kp_val = round(parsed_kp, 2)
                    kp_time = str(entry.get("time_tag")) if entry.get("time_tag") else None
                    break
                except (TypeError, ValueError):
                    continue

    return AuroraSnapshot(
        generated_at=now,
        retrieved_at=now,
        observation_time=obs_time,
        forecast_time=fc_time,
        content_label="MODEL DATA",
        source_state="LIVE",
        cache_age_seconds=0,
        attribution_text=NOAA_SWPC_ATTRIBUTION,
        warning=NOAA_SWPC_WARNING,
        source_urls=(NOAA_AURORA_URL, NOAA_KP_URL),
        kp_index=kp_val,
        kp_observed_at=kp_time,
        storm_scale=_kp_to_storm_scale(kp_val),
        max_probability_north=north_max,
        max_probability_south=south_max,
        total_points=len(filtered),
        points=tuple(filtered),
    )


class NoaaAuroraService:
    """Fetches and caches real-time NOAA SWPC OVATION aurora oval and Kp index."""

    def __init__(self, fetcher: JsonAnyFetcher | None = None) -> None:
        self._fetcher = fetcher or _default_fetch_json
        self._lock = threading.Lock()
        self._singleflight = SingleFlight()
        self._cached: AuroraSnapshot | None = None
        self._cached_at: datetime | None = None

    def get_aurora(self, *, force_refresh: bool = False) -> AuroraSnapshot:
        now = datetime.now(UTC)
        with self._lock:
            if (
                not force_refresh
                and self._cached is not None
                and self._cached_at is not None
                and now - self._cached_at <= AURORA_LIVE_TTL
            ):
                age = max(0, int((now - self._cached_at).total_seconds()))
                return self._with_cache_state(self._cached, now, "CACHED", age)

        def _fetch_and_parse() -> AuroraSnapshot:
            with ThreadPoolExecutor(max_workers=2) as pool:
                fut_aurora = pool.submit(self._fetcher, NOAA_AURORA_URL)
                fut_kp = pool.submit(self._fetcher, NOAA_KP_URL)
                aurora_raw = fut_aurora.result()
                try:
                    kp_raw = fut_kp.result()
                except Exception:
                    kp_raw = None
            return _parse_aurora_payload(aurora_raw, kp_raw, datetime.now(UTC))

        try:
            fresh = self._singleflight.do("aurora", _fetch_and_parse)
        except Exception as exc:
            with self._lock:
                if (
                    self._cached is not None
                    and self._cached_at is not None
                    and now - self._cached_at <= AURORA_STALE_TTL
                ):
                    age = int((now - self._cached_at).total_seconds())
                    return self._with_cache_state(self._cached, now, "CACHED", age)
            raise SourceDataUnavailableError(
                "DATA UNAVAILABLE: NOAA SWPC aurora oval and space weather feed is unreachable."
            ) from exc

        with self._lock:
            if self._cached_at is None or fresh.retrieved_at >= self._cached_at:
                self._cached = fresh
                self._cached_at = fresh.retrieved_at
        return fresh

    @staticmethod
    def _with_cache_state(
        snapshot: AuroraSnapshot,
        now: datetime,
        state: Literal["LIVE", "CACHED"],
        age_seconds: int,
    ) -> AuroraSnapshot:
        return AuroraSnapshot(
            generated_at=now,
            retrieved_at=snapshot.retrieved_at,
            observation_time=snapshot.observation_time,
            forecast_time=snapshot.forecast_time,
            content_label=snapshot.content_label,
            source_state=state,
            cache_age_seconds=age_seconds,
            attribution_text=snapshot.attribution_text,
            warning=snapshot.warning,
            source_urls=snapshot.source_urls,
            kp_index=snapshot.kp_index,
            kp_observed_at=snapshot.kp_observed_at,
            storm_scale=snapshot.storm_scale,
            max_probability_north=snapshot.max_probability_north,
            max_probability_south=snapshot.max_probability_south,
            total_points=snapshot.total_points,
            points=snapshot.points,
        )


_aurora_service = NoaaAuroraService()


def get_aurora_service() -> NoaaAuroraService:
    return _aurora_service
