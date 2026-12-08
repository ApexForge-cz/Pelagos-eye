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
from oceanscope_api.core.http import SingleFlight, safe_bounded_get, validate_public_http_url

GDACS_EVENTS_URL = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP"
GDACS_GEOMETRY_URL = "https://www.gdacs.org/gdacsapi/api/polygons/getgeometry"

GDACS_ATTRIBUTION = (
    "Global Disaster Alert and Coordination System (GDACS), "
    "United Nations & European Commission (gdacs.org)"
)
GDACS_COVERAGE = (
    "Global multi-hazard alerts (Tropical Cyclones, Tsunamis, Volcanoes, Floods, "
    "and elevated Wildfires) as reported by GDACS; empty list indicates no active "
    "matching GDACS alert rather than guaranteed hazard absence."
)
GDACS_WARNING = (
    "Official automated multi-hazard impact estimates and forecast tracks; "
    "for situational review only, not a substitute for official national maritime "
    "weather warnings or navigation safety broadcasts."
)

GDACS_LIVE_TTL = timedelta(minutes=10)
GDACS_STALE_TTL = timedelta(minutes=90)
MAX_HAZARDS = 48
MAX_TRACK_POINTS = 64
MAX_POLYGON_POINTS = 48

EVENT_TYPE_LABELS: dict[str, str] = {
    "TC": "Tropical Cyclone",
    "TS": "Tsunami",
    "VO": "Volcano",
    "FL": "Flood",
    "WF": "Wildfire",
    "DR": "Drought",
}


@dataclass(frozen=True)
class CoordinatePoint:
    latitude: float
    longitude: float


@dataclass(frozen=True)
class GdacsHazardEvent:
    event_uid: str
    event_type: str
    event_type_label: str
    event_id: int
    episode_id: int | None
    name: str
    alert_level: Literal["Green", "Orange", "Red"]
    alert_score: float | None
    country: str | None
    latitude: float
    longitude: float
    from_date: str | None
    to_date: str | None
    severity_value: float | None
    severity_unit: str | None
    severity_text: str | None
    description: str | None
    report_url: str | None
    track_points: tuple[CoordinatePoint, ...]
    impact_polygon: tuple[CoordinatePoint, ...]


@dataclass(frozen=True)
class GdacsHazardSnapshot:
    generated_at: datetime
    retrieved_at: datetime
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: tuple[str, ...]
    total_events: int
    cyclone_count: int
    events: tuple[GdacsHazardEvent, ...]


JsonFetcher = Callable[[str, dict[str, Any] | None], dict[str, Any] | None]


def _default_fetch_json(url: str, params: dict[str, Any] | None = None) -> dict[str, Any] | None:
    headers = {
        "User-Agent": "OceanScope/1.0 (https://github.com/ApexForge-cz/Pelagos-eye)",
        "Accept": "application/json",
    }
    try:
        raw = safe_bounded_get(
            url,
            params=params,
            headers=headers,
            timeout_seconds=12.0,
            max_bytes=8 * 1024 * 1024,
            allow_404_none=True,
        )
        if raw is None:
            return None
        payload = json.loads(raw.decode("utf-8"))
        return payload if isinstance(payload, dict) else None
    except Exception as exc:
        raise RuntimeError(f"GDACS upstream error: {exc}") from exc


def _as_float(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        num = float(value)
        return num if math.isfinite(num) else None
    return None


def _as_int(value: Any) -> int | None:
    num = _as_float(value)
    return round(num) if num is not None else None


def _clean_str(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = value.strip()
    return cleaned if cleaned else None


def _normalize_alert_level(value: Any) -> Literal["Green", "Orange", "Red"]:
    raw = (_clean_str(value) or "Green").lower()
    if raw == "red":
        return "Red"
    if raw == "orange":
        return "Orange"
    return "Green"


def _downsample_points(
    points: list[CoordinatePoint], max_points: int
) -> tuple[CoordinatePoint, ...]:
    n = len(points)
    if n <= max_points or max_points < 2:
        return tuple(points[:max_points])
    return tuple(points[round(i * (n - 1) / (max_points - 1))] for i in range(max_points))


def _extract_cyclone_geometry(
    geom_payload: dict[str, Any] | None,
) -> tuple[tuple[CoordinatePoint, ...], tuple[CoordinatePoint, ...]]:
    if not isinstance(geom_payload, dict):
        return (), ()
    features = geom_payload.get("features")
    if not isinstance(features, list):
        return (), ()

    track_pts: list[CoordinatePoint] = []
    line_pts: list[CoordinatePoint] = []
    best_polygon: list[CoordinatePoint] = []
    best_polygon_priority = -1

    for feat in features:
        if not isinstance(feat, dict):
            continue
        geom = feat.get("geometry")
        props = feat.get("properties")
        if not isinstance(geom, dict):
            continue
        gtype = geom.get("type")
        coords = geom.get("coordinates")
        cls_name = str(props.get("Class", "") if isinstance(props, dict) else "")

        if gtype == "LineString" and isinstance(coords, list):
            for pair in coords:
                if isinstance(pair, list) and len(pair) >= 2:
                    lon = _as_float(pair[0])
                    lat = _as_float(pair[1])
                    if lon is not None and lat is not None:
                        line_pts.append(CoordinatePoint(round(lat, 4), round(lon, 4)))
        elif gtype == "Point" and isinstance(coords, list) and len(coords) >= 2:
            if "Point_Centroid" in cls_name or "Track" in cls_name or "Point" in cls_name:
                lon = _as_float(coords[0])
                lat = _as_float(coords[1])
                if lon is not None and lat is not None:
                    pt = CoordinatePoint(round(lat, 4), round(lon, 4))
                    if not track_pts or track_pts[-1] != pt:
                        track_pts.append(pt)
        elif gtype == "Polygon" and isinstance(coords, list) and coords:
            ring = coords[0]
            if not isinstance(ring, list):
                continue
            priority = 3 if "Red" in cls_name else (2 if "Orange" in cls_name else 1)
            if priority >= best_polygon_priority:
                parsed: list[CoordinatePoint] = []
                for pair in ring:
                    if isinstance(pair, list) and len(pair) >= 2:
                        lon = _as_float(pair[0])
                        lat = _as_float(pair[1])
                        if lon is not None and lat is not None:
                            parsed.append(CoordinatePoint(round(lat, 4), round(lon, 4)))
                if len(parsed) >= 3:
                    best_polygon = parsed
                    best_polygon_priority = priority

    chosen_track = line_pts if len(line_pts) >= 2 else track_pts
    return (
        _downsample_points(chosen_track, MAX_TRACK_POINTS),
        _downsample_points(best_polygon, MAX_POLYGON_POINTS),
    )


class GdacsHazardService:
    """Fetches real active GDACS tropical cyclones, tsunamis, volcanoes, and floods."""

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
        self._snapshot: GdacsHazardSnapshot | None = None

    def get_active_hazards(self, *, force_refresh: bool = False) -> GdacsHazardSnapshot:
        now = self._now()
        with self._lock:
            cached = self._snapshot
        if (
            not force_refresh
            and cached is not None
            and (now - cached.retrieved_at) <= GDACS_LIVE_TTL
        ):
            return self._as_cached(cached, now)

        try:
            fresh = self._singleflight.do("gdacs", lambda: self._fetch_fresh(self._now()))
        except Exception as exc:
            with self._lock:
                latest_cached = self._snapshot or cached
            if latest_cached is not None and (now - latest_cached.retrieved_at) <= GDACS_STALE_TTL:
                return self._as_cached(latest_cached, now)
            raise SourceDataUnavailableError(
                "GDACS official multi-hazard feed is currently unavailable (DATA UNAVAILABLE)."
            ) from exc

        with self._lock:
            if self._snapshot is None or fresh.retrieved_at >= self._snapshot.retrieved_at:
                self._snapshot = fresh
        return fresh

    def _as_cached(self, cached: GdacsHazardSnapshot, now: datetime) -> GdacsHazardSnapshot:
        age = max(0, int((now - cached.retrieved_at).total_seconds()))
        return GdacsHazardSnapshot(
            generated_at=now,
            retrieved_at=cached.retrieved_at,
            source_state="CACHED",
            cache_age_seconds=age,
            attribution_text=cached.attribution_text,
            coverage=cached.coverage,
            warning=cached.warning,
            source_urls=cached.source_urls,
            total_events=cached.total_events,
            cyclone_count=cached.cyclone_count,
            events=cached.events,
        )

    def _fetch_fresh(self, now: datetime) -> GdacsHazardSnapshot:
        payload = self._fetch_json(GDACS_EVENTS_URL, None)
        if not isinstance(payload, dict):
            raise RuntimeError("GDACS response was not a JSON object")
        raw_features = payload.get("features")
        if not isinstance(raw_features, list):
            raise RuntimeError("GDACS response missing features list")

        parsed_candidates: list[GdacsHazardEvent] = []

        for feature in raw_features:
            if not isinstance(feature, dict):
                continue
            props = feature.get("properties")
            geom = feature.get("geometry")
            if not isinstance(props, dict) or not isinstance(geom, dict):
                continue
            event_type = (_clean_str(props.get("eventtype")) or "").upper()
            # Earthquakes are already served via USGS 24h authoritative feed;
            # keep all TC/TS/VO/FL plus Orange/Red Wildfires.
            alert_level = _normalize_alert_level(props.get("alertlevel"))
            if event_type == "EQ":
                continue
            if event_type == "WF" and alert_level == "Green":
                continue
            if event_type not in EVENT_TYPE_LABELS:
                continue

            coords = geom.get("coordinates")
            if not isinstance(coords, list) or len(coords) < 2:
                continue
            lon = _as_float(coords[0])
            lat = _as_float(coords[1])
            if lon is None or lat is None or not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                continue

            event_id = _as_int(props.get("eventid"))
            if event_id is None:
                continue
            episode_id = _as_int(props.get("episodeid"))
            severity_raw = props.get("severitydata")
            severity = severity_raw if isinstance(severity_raw, dict) else {}
            url_raw = props.get("url")
            url_dict = url_raw if isinstance(url_raw, dict) else {}

            name = (
                _clean_str(props.get("name"))
                or _clean_str(props.get("eventname"))
                or f"{EVENT_TYPE_LABELS[event_type]} #{event_id}"
            )
            parsed_candidates.append(
                GdacsHazardEvent(
                    event_uid=f"gdacs:{event_type}:{event_id}",
                    event_type=event_type,
                    event_type_label=EVENT_TYPE_LABELS[event_type],
                    event_id=event_id,
                    episode_id=episode_id,
                    name=name,
                    alert_level=alert_level,
                    alert_score=_as_float(props.get("alertscore")),
                    country=_clean_str(props.get("country")),
                    latitude=round(lat, 4),
                    longitude=round(lon, 4),
                    from_date=_clean_str(props.get("fromdate")),
                    to_date=_clean_str(props.get("todate")),
                    severity_value=_as_float(severity.get("severity")),
                    severity_unit=_clean_str(severity.get("severityunit")),
                    severity_text=_clean_str(severity.get("severitytext")),
                    description=_clean_str(props.get("description"))
                    or _clean_str(props.get("htmldescription")),
                    report_url=validate_public_http_url(_clean_str(url_dict.get("report"))),
                    track_points=(),
                    impact_polygon=(),
                )
            )

        # Sort by hazard priority & alert level BEFORE truncating so Red Cyclones/Tsunamis
        # are never dropped by earlier Green events in the upstream array.
        severity_order = {"Red": 3, "Orange": 2, "Green": 1}
        type_order = {"TC": 5, "TS": 4, "VO": 3, "FL": 2, "WF": 1, "DR": 0}
        parsed_candidates.sort(
            key=lambda item: (
                type_order.get(item.event_type, 0),
                severity_order.get(item.alert_level, 0),
                item.alert_score or 0.0,
            ),
            reverse=True,
        )
        selected = parsed_candidates[:MAX_HAZARDS]

        def _fetch_tc_geom(
            ev: GdacsHazardEvent,
        ) -> tuple[tuple[CoordinatePoint, ...], tuple[CoordinatePoint, ...]]:
            if ev.event_type != "TC" or ev.episode_id is None:
                return (), ()
            try:
                geom_payload = self._fetch_json(
                    GDACS_GEOMETRY_URL,
                    {
                        "eventtype": ev.event_type,
                        "eventid": ev.event_id,
                        "episodeid": ev.episode_id,
                    },
                )
                return _extract_cyclone_geometry(geom_payload)
            except Exception:
                return (), ()

        tc_indices = [
            idx for idx, ev in enumerate(selected) if ev.event_type == "TC" and ev.episode_id
        ]
        if tc_indices:
            with ThreadPoolExecutor(max_workers=min(4, len(tc_indices))) as pool:
                futures = {idx: pool.submit(_fetch_tc_geom, selected[idx]) for idx in tc_indices}
                for idx, fut in futures.items():
                    track_pts, poly_pts = fut.result()
                    ev = selected[idx]
                    selected[idx] = GdacsHazardEvent(
                        event_uid=ev.event_uid,
                        event_type=ev.event_type,
                        event_type_label=ev.event_type_label,
                        event_id=ev.event_id,
                        episode_id=ev.episode_id,
                        name=ev.name,
                        alert_level=ev.alert_level,
                        alert_score=ev.alert_score,
                        country=ev.country,
                        latitude=ev.latitude,
                        longitude=ev.longitude,
                        from_date=ev.from_date,
                        to_date=ev.to_date,
                        severity_value=ev.severity_value,
                        severity_unit=ev.severity_unit,
                        severity_text=ev.severity_text,
                        description=ev.description,
                        report_url=ev.report_url,
                        track_points=track_pts,
                        impact_polygon=poly_pts,
                    )

        cyclone_count = sum(1 for item in selected if item.event_type == "TC")

        return GdacsHazardSnapshot(
            generated_at=now,
            retrieved_at=now,
            source_state="LIVE",
            cache_age_seconds=0,
            attribution_text=GDACS_ATTRIBUTION,
            coverage=GDACS_COVERAGE,
            warning=GDACS_WARNING,
            source_urls=(GDACS_EVENTS_URL, "https://www.gdacs.org/"),
            total_events=len(selected),
            cyclone_count=cyclone_count,
            events=tuple(selected),
        )


_default_gdacs_service = GdacsHazardService()


def get_gdacs_hazard_service() -> GdacsHazardService:
    return _default_gdacs_service
