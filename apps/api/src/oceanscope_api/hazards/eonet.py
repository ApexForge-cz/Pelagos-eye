from __future__ import annotations

import json
import math
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from oceanscope_api.core.errors import SourceDataUnavailableError
from oceanscope_api.core.http import SingleFlight, safe_bounded_get, validate_public_http_url

NASA_EONET_URL = "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=100"

NASA_EONET_ATTRIBUTION = (
    "NASA Earth Observatory Natural Event Tracker (EONET v3, eonet.gsfc.nasa.gov, Public Domain)"
)
NASA_EONET_COVERAGE = (
    "Global open natural events tracked by NASA Earth Observatory "
    "(sea/lake icebergs, volcanoes, severe storms, wildfires, floods)."
)
NASA_EONET_WARNING = (
    "Near-real-time NASA curated event reports; geometry and status may lag active field bulletins "
    "and are not a substitute for official maritime warnings."
)

EONET_LIVE_TTL = timedelta(minutes=20)
EONET_STALE_TTL = timedelta(hours=6)
MAX_EONET_EVENTS = 48

_CATEGORY_PRIORITY: dict[str, int] = {
    "seaLakeIce": 0,
    "volcanoes": 1,
    "severeStorms": 2,
    "floods": 3,
    "dustHaze": 4,
    "waterColor": 5,
    "wildfires": 6,
}


@dataclass(frozen=True)
class EonetTrackPoint:
    latitude: float
    longitude: float
    date: str | None


@dataclass(frozen=True)
class EonetEventRecord:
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
    track_points: tuple[EonetTrackPoint, ...]


@dataclass(frozen=True)
class EonetSnapshot:
    generated_at: datetime
    retrieved_at: datetime
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: tuple[str, ...]
    total_events: int
    iceberg_count: int
    volcano_count: int
    storm_count: int
    wildfire_count: int
    events: tuple[EonetEventRecord, ...]


JsonDictFetcher = Callable[[str], dict[str, Any]]


def _default_fetch_json(url: str) -> dict[str, Any]:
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
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict):
            raise RuntimeError("NASA EONET payload was not a JSON object")
        return payload
    except Exception as exc:
        raise RuntimeError(f"NASA EONET request failed: {exc}") from exc


def _extract_lon_lat(geom: dict[str, Any]) -> tuple[float, float] | None:
    gtype = geom.get("type")
    coords = geom.get("coordinates")
    if gtype == "Point" and isinstance(coords, list) and len(coords) >= 2:
        try:
            lon = float(coords[0])
            lat = float(coords[1])
            if (
                math.isfinite(lon)
                and math.isfinite(lat)
                and -180.0 <= lon <= 180.0
                and -90.0 <= lat <= 90.0
            ):
                return lon, lat
        except (TypeError, ValueError):
            return None
    if gtype == "Polygon" and isinstance(coords, list) and coords and isinstance(coords[0], list):
        ring = coords[0]
        sin_lons: list[float] = []
        cos_lons: list[float] = []
        lats: list[float] = []
        for pt in ring:
            if isinstance(pt, list) and len(pt) >= 2:
                try:
                    lon = float(pt[0])
                    lat = float(pt[1])
                except (TypeError, ValueError):
                    continue
                if (
                    math.isfinite(lon)
                    and math.isfinite(lat)
                    and -180.0 <= lon <= 180.0
                    and -90.0 <= lat <= 90.0
                ):
                    rad = math.radians(lon)
                    sin_lons.append(math.sin(rad))
                    cos_lons.append(math.cos(rad))
                    lats.append(lat)
        if lats:
            avg_lon = math.degrees(math.atan2(sum(sin_lons), sum(cos_lons)))
            avg_lat = sum(lats) / len(lats)
            return avg_lon, avg_lat
    return None


def _parse_eonet_payload(payload: dict[str, Any], now: datetime) -> EonetSnapshot:
    raw_events = payload.get("events")
    if not isinstance(raw_events, list):
        raise RuntimeError("NASA EONET payload missing events array")

    parsed: list[EonetEventRecord] = []
    for raw in raw_events:
        if not isinstance(raw, dict):
            continue
        event_id = str(raw.get("id") or "").strip()
        title = str(raw.get("title") or "").strip()
        if not event_id or not title:
            continue

        categories = raw.get("categories")
        cat_id = "other"
        cat_title = "Natural Event"
        if isinstance(categories, list) and categories and isinstance(categories[0], dict):
            cat_id = str(categories[0].get("id") or "other")
            cat_title = str(categories[0].get("title") or "Natural Event")

        geometries = raw.get("geometry")
        if not isinstance(geometries, list) or not geometries:
            continue

        track_with_mag: list[tuple[EonetTrackPoint, float | None, str | None]] = []
        for g in geometries:
            if not isinstance(g, dict):
                continue
            pt = _extract_lon_lat(g)
            if pt is None:
                continue
            dt_str = str(g.get("date")) if g.get("date") is not None else None
            mag_val: float | None = None
            mag_unit: str | None = None
            if g.get("magnitudeValue") is not None:
                try:
                    parsed_mag = float(g["magnitudeValue"])
                    if math.isfinite(parsed_mag):
                        mag_val = parsed_mag
                        mag_unit = str(g.get("magnitudeUnit")) if g.get("magnitudeUnit") else None
                except (TypeError, ValueError):
                    pass
            track_with_mag.append(
                (
                    EonetTrackPoint(
                        latitude=round(pt[1], 4),
                        longitude=round(pt[0], 4),
                        date=dt_str,
                    ),
                    mag_val,
                    mag_unit,
                )
            )

        if not track_with_mag:
            continue
        # EONET geometries may be chronological or reverse-chronological; sort by date ascending
        track_with_mag.sort(key=lambda item: item[0].date or "")
        track = [item[0] for item in track_with_mag]
        latest = track[-1]
        latest_mag_val: float | None = None
        latest_mag_unit: str | None = None
        for _pt, m_val, m_unit in reversed(track_with_mag):
            if m_val is not None:
                latest_mag_val = m_val
                latest_mag_unit = m_unit
                break

        # Uniform float downsampling keeps <= 30 evenly spaced points including start & latest
        if len(track) > 30:
            n = len(track)
            track = [track[round(i * (n - 1) / 29)] for i in range(30)]

        source_url: str | None = None
        sources = raw.get("sources")
        if isinstance(sources, list):
            for src in sources:
                if isinstance(src, dict) and src.get("url"):
                    candidate = validate_public_http_url(str(src["url"]))
                    if candidate is not None:
                        source_url = candidate
                        break
        eonet_link = validate_public_http_url(str(raw["link"])) if raw.get("link") else None

        parsed.append(
            EonetEventRecord(
                event_id=event_id,
                title=title,
                category_id=cat_id,
                category_title=cat_title,
                latitude=latest.latitude,
                longitude=latest.longitude,
                latest_date=latest.date,
                magnitude_value=latest_mag_val,
                magnitude_unit=latest_mag_unit,
                source_url=source_url,
                eonet_link=eonet_link,
                track_points=tuple(track),
            )
        )

    # Sort newest dates first, then stable-sort by category priority ascending
    parsed.sort(key=lambda ev: ev.latest_date or "", reverse=True)
    parsed.sort(key=lambda ev: _CATEGORY_PRIORITY.get(ev.category_id, 9))
    selected = parsed[:MAX_EONET_EVENTS]

    return EonetSnapshot(
        generated_at=now,
        retrieved_at=now,
        source_state="LIVE",
        cache_age_seconds=0,
        attribution_text=NASA_EONET_ATTRIBUTION,
        coverage=NASA_EONET_COVERAGE,
        warning=NASA_EONET_WARNING,
        source_urls=(NASA_EONET_URL,),
        total_events=len(selected),
        iceberg_count=sum(1 for e in selected if e.category_id == "seaLakeIce"),
        volcano_count=sum(1 for e in selected if e.category_id == "volcanoes"),
        storm_count=sum(1 for e in selected if e.category_id == "severeStorms"),
        wildfire_count=sum(1 for e in selected if e.category_id == "wildfires"),
        events=tuple(selected),
    )


class NasaEonetService:
    """Fetches and caches live open NASA EONET natural events (icebergs, volcanoes, storms)."""

    def __init__(self, fetcher: JsonDictFetcher | None = None) -> None:
        self._fetcher = fetcher or _default_fetch_json
        self._lock = threading.Lock()
        self._singleflight = SingleFlight()
        self._cached: EonetSnapshot | None = None
        self._cached_at: datetime | None = None

    def get_events(self, *, force_refresh: bool = False) -> EonetSnapshot:
        now = datetime.now(UTC)
        with self._lock:
            if (
                not force_refresh
                and self._cached is not None
                and self._cached_at is not None
                and now - self._cached_at <= EONET_LIVE_TTL
            ):
                age = max(0, int((now - self._cached_at).total_seconds()))
                return self._with_cache_state(self._cached, now, "CACHED", age)

        try:
            fresh = self._singleflight.do(
                "eonet",
                lambda: _parse_eonet_payload(self._fetcher(NASA_EONET_URL), datetime.now(UTC)),
            )
        except Exception as exc:
            with self._lock:
                if (
                    self._cached is not None
                    and self._cached_at is not None
                    and now - self._cached_at <= EONET_STALE_TTL
                ):
                    age = int((now - self._cached_at).total_seconds())
                    return self._with_cache_state(self._cached, now, "CACHED", age)
            raise SourceDataUnavailableError(
                "DATA UNAVAILABLE: NASA EONET natural events feed is unreachable."
            ) from exc

        with self._lock:
            if self._cached_at is None or fresh.retrieved_at >= self._cached_at:
                self._cached = fresh
                self._cached_at = fresh.retrieved_at
        return fresh

    @staticmethod
    def _with_cache_state(
        snapshot: EonetSnapshot,
        now: datetime,
        state: Literal["LIVE", "CACHED"],
        age_seconds: int,
    ) -> EonetSnapshot:
        return EonetSnapshot(
            generated_at=now,
            retrieved_at=snapshot.retrieved_at,
            source_state=state,
            cache_age_seconds=age_seconds,
            attribution_text=snapshot.attribution_text,
            coverage=snapshot.coverage,
            warning=snapshot.warning,
            source_urls=snapshot.source_urls,
            total_events=snapshot.total_events,
            iceberg_count=snapshot.iceberg_count,
            volcano_count=snapshot.volcano_count,
            storm_count=snapshot.storm_count,
            wildfire_count=snapshot.wildfire_count,
            events=snapshot.events,
        )


_eonet_service = NasaEonetService()


def get_eonet_service() -> NasaEonetService:
    return _eonet_service
