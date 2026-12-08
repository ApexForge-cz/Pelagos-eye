from __future__ import annotations

import json
import math
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from oceanscope_api.core.errors import SourceDataUnavailableError
from oceanscope_api.core.http import SingleFlight, safe_bounded_get

TELEGEOGRAPHY_CABLES_URL = "https://www.submarinecablemap.com/api/v3/cable/cable-geo.json"

CABLES_ATTRIBUTION = "TeleGeography Submarine Cable Map (submarinecablemap.com, Open GeoJSON Data)"
CABLES_WARNING = (
    "Macro-scale downsampled submarine cable reference paths; "
    "not for subsea engineering, anchoring, or maritime navigation."
)

CABLES_LIVE_TTL = timedelta(hours=6)
CABLES_STALE_TTL = timedelta(hours=24)
MAX_CABLES = 110
MAX_SEGMENTS_PER_CABLE = 4
MAX_POINTS_PER_SEGMENT = 26


@dataclass(frozen=True)
class CablePoint:
    latitude: float
    longitude: float


@dataclass(frozen=True)
class SubmarineCableRecord:
    cable_id: str
    name: str
    color: str
    length_km_est: int
    segments: tuple[tuple[CablePoint, ...], ...]


@dataclass(frozen=True)
class SubmarineCablesSnapshot:
    generated_at: datetime
    retrieved_at: datetime
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    warning: str
    source_urls: tuple[str, ...]
    total_catalog_cables: int
    returned_cables: int
    cables: tuple[SubmarineCableRecord, ...]


JsonFetcher = Callable[[str], dict[str, Any]]


def _default_fetch_json(url: str) -> dict[str, Any]:
    headers = {
        "User-Agent": "OceanScope/1.0 (https://github.com/ApexForge-cz/Pelagos-eye)",
        "Accept": "application/json",
    }
    try:
        raw = safe_bounded_get(
            url,
            headers=headers,
            timeout_seconds=18.0,
            max_bytes=12 * 1024 * 1024,
        )
        assert raw is not None
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict):
            raise RuntimeError("TeleGeography payload was not a JSON object")
        return payload
    except Exception as exc:
        raise RuntimeError(f"TeleGeography request failed: {exc}") from exc


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r_km = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r_km * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _downsample_line(raw_coords: list[Any]) -> tuple[list[CablePoint], float]:
    parsed: list[CablePoint] = []
    for pair in raw_coords:
        if not isinstance(pair, list) or len(pair) < 2:
            continue
        lon_raw, lat_raw = pair[0], pair[1]
        if not isinstance(lon_raw, (int, float)) or not isinstance(lat_raw, (int, float)):
            continue
        lon, lat = float(lon_raw), float(lat_raw)
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
            continue
        parsed.append(CablePoint(round(lat, 3), round(lon, 3)))

    if len(parsed) < 2:
        return [], 0.0

    length_km = 0.0
    for idx in range(1, len(parsed)):
        length_km += _haversine_km(
            parsed[idx - 1].latitude,
            parsed[idx - 1].longitude,
            parsed[idx].latitude,
            parsed[idx].longitude,
        )

    if len(parsed) <= MAX_POINTS_PER_SEGMENT:
        return parsed, length_km

    step = (len(parsed) - 1) / (MAX_POINTS_PER_SEGMENT - 1)
    sampled = [parsed[round(i * step)] for i in range(MAX_POINTS_PER_SEGMENT)]
    return sampled, length_km


class SubmarineCableService:
    """Serves downsampled real TeleGeography global submarine fiber-optic cables."""

    def __init__(
        self,
        *,
        fetch_json: JsonFetcher | None = None,
        now_fn: Callable[[], datetime] | None = None,
    ) -> None:
        self._fetch_json = fetch_json or _default_fetch_json
        self._now = now_fn or (lambda: datetime.now(UTC))
        self._lock = threading.Lock()
        self._singleflight = SingleFlight()
        self._snapshot: SubmarineCablesSnapshot | None = None

    def get_cables(self, *, force_refresh: bool = False) -> SubmarineCablesSnapshot:
        now = self._now()
        with self._lock:
            cached = self._snapshot
        if (
            not force_refresh
            and cached is not None
            and (now - cached.retrieved_at) <= CABLES_LIVE_TTL
        ):
            return self._as_cached(cached, now)

        try:
            fresh = self._singleflight.do("cables", lambda: self._fetch_fresh(self._now()))
        except Exception as exc:
            with self._lock:
                latest_cached = self._snapshot or cached
            if latest_cached is not None and (now - latest_cached.retrieved_at) <= CABLES_STALE_TTL:
                return self._as_cached(latest_cached, now)
            raise SourceDataUnavailableError(
                "TeleGeography submarine cable catalog is currently unavailable (DATA UNAVAILABLE)."
            ) from exc

        with self._lock:
            if self._snapshot is None or fresh.retrieved_at >= self._snapshot.retrieved_at:
                self._snapshot = fresh
        return fresh

    def _as_cached(self, cached: SubmarineCablesSnapshot, now: datetime) -> SubmarineCablesSnapshot:
        age = max(0, round((now - cached.retrieved_at).total_seconds()))
        return SubmarineCablesSnapshot(
            generated_at=now,
            retrieved_at=cached.retrieved_at,
            source_state="CACHED",
            cache_age_seconds=age,
            attribution_text=cached.attribution_text,
            warning=cached.warning,
            source_urls=cached.source_urls,
            total_catalog_cables=cached.total_catalog_cables,
            returned_cables=cached.returned_cables,
            cables=cached.cables,
        )

    def _fetch_fresh(self, now: datetime) -> SubmarineCablesSnapshot:
        payload = self._fetch_json(TELEGEOGRAPHY_CABLES_URL)
        features = payload.get("features")
        if not isinstance(features, list):
            raise RuntimeError("TeleGeography GeoJSON missing features list")

        records: list[SubmarineCableRecord] = []
        seen_ids: set[str] = set()

        for feat in features:
            if not isinstance(feat, dict):
                continue
            props = feat.get("properties")
            geom = feat.get("geometry")
            if not isinstance(props, dict) or not isinstance(geom, dict):
                continue
            cable_id = str(props.get("id", "")).strip()
            name = str(props.get("name", "")).strip()
            if not cable_id or not name or cable_id in seen_ids:
                continue

            gtype = geom.get("type")
            coords = geom.get("coordinates")
            raw_lines: list[list[Any]] = []
            if gtype == "LineString" and isinstance(coords, list):
                raw_lines = [coords]
            elif gtype == "MultiLineString" and isinstance(coords, list):
                raw_lines = [line for line in coords if isinstance(line, list)]
            if not raw_lines:
                continue

            seg_lengths: list[tuple[float, tuple[CablePoint, ...]]] = []
            total_km = 0.0
            for raw_line in raw_lines:
                pts, km = _downsample_line(raw_line)
                if len(pts) >= 2 and km >= 40.0:
                    seg_lengths.append((km, tuple(pts)))
                    total_km += km

            if not seg_lengths or total_km < 250.0:
                continue

            seen_ids.add(cable_id)
            seg_lengths.sort(key=lambda pair: pair[0], reverse=True)
            top_segs = tuple(seg for _km, seg in seg_lengths[:MAX_SEGMENTS_PER_CABLE])
            raw_color = str(props.get("color", "#f59e0b")).strip()
            color = raw_color if raw_color.startswith("#") and len(raw_color) == 7 else "#f59e0b"

            records.append(
                SubmarineCableRecord(
                    cable_id=cable_id,
                    name=name,
                    color=color,
                    length_km_est=round(total_km),
                    segments=top_segs,
                )
            )

        records.sort(key=lambda c: c.length_km_est, reverse=True)
        selected = tuple(records[:MAX_CABLES])

        return SubmarineCablesSnapshot(
            generated_at=now,
            retrieved_at=now,
            source_state="LIVE",
            cache_age_seconds=0,
            attribution_text=CABLES_ATTRIBUTION,
            warning=CABLES_WARNING,
            source_urls=(TELEGEOGRAPHY_CABLES_URL, "https://www.submarinecablemap.com/"),
            total_catalog_cables=len(features),
            returned_cables=len(selected),
            cables=selected,
        )


_default_cable_service = SubmarineCableService()


def get_submarine_cable_service() -> SubmarineCableService:
    return _default_cable_service
