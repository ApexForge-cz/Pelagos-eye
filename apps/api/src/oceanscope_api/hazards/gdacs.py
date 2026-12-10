from __future__ import annotations

import json
import math
import threading
import xml.etree.ElementTree as ET
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import Any, Literal

from oceanscope_api.core.errors import SourceDataUnavailableError
from oceanscope_api.core.http import SingleFlight, safe_bounded_get, validate_public_http_url

GDACS_EVENTS_URL = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP"
GDACS_GEOMETRY_URL = "https://www.gdacs.org/gdacsapi/api/polygons/getgeometry"
GDACS_RSS_URL = "https://www.gdacs.org/xml/rss.xml"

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
XmlFetcher = Callable[[str], bytes | None]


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


def _default_fetch_xml(url: str) -> bytes | None:
    headers = {
        "User-Agent": "OceanScope/1.0 (https://github.com/ApexForge-cz/Pelagos-eye)",
        "Accept": "application/rss+xml, application/xml, text/xml;q=0.9",
    }
    try:
        return safe_bounded_get(
            url,
            headers=headers,
            timeout_seconds=15.0,
            max_bytes=4 * 1024 * 1024,
            allow_404_none=True,
        )
    except Exception as exc:
        raise RuntimeError(f"GDACS RSS upstream error: {exc}") from exc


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


def _str_as_float(value: str | None) -> float | None:
    cleaned = _clean_str(value)
    if cleaned is None:
        return None
    try:
        num = float(cleaned)
    except ValueError:
        return None
    return num if math.isfinite(num) else None


def _str_as_int(value: str | None) -> int | None:
    num = _str_as_float(value)
    return round(num) if num is not None else None


def _parse_rss_datetime_iso(value: str | None) -> str | None:
    cleaned = _clean_str(value)
    if cleaned is None:
        return None
    try:
        dt = parsedate_to_datetime(cleaned)
    except (TypeError, ValueError):
        return cleaned
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S")


def _normalize_gdacs_report_url(value: str | None) -> str | None:
    cleaned = _clean_str(value)
    if cleaned is None:
        return None
    if cleaned.lower().startswith("http://www.gdacs.org/"):
        cleaned = "https://www.gdacs.org/" + cleaned[len("http://www.gdacs.org/") :]
    return validate_public_http_url(cleaned)


def _local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _parse_rss_coordinates(item: ET.Element) -> tuple[float, float] | None:
    point_el: ET.Element | None = None
    geo_point_el: ET.Element | None = None
    for child in item:
        tag = _local_tag(child.tag)
        if tag == "point" and point_el is None:
            point_el = child
        elif tag == "Point" and geo_point_el is None:
            geo_point_el = child

    lat: float | None = None
    lon: float | None = None
    if point_el is not None and point_el.text:
        parts = point_el.text.strip().split()
        if len(parts) >= 2:
            lat = _str_as_float(parts[0])
            lon = _str_as_float(parts[1])

    if (lat is None or lon is None) and geo_point_el is not None:
        for child in geo_point_el:
            tag = _local_tag(child.tag)
            if tag == "lat":
                lat = _str_as_float(child.text)
            elif tag == "long":
                lon = _str_as_float(child.text)

    if lat is None or lon is None or not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return None
    return lat, lon


def _sort_and_truncate_hazards(candidates: list[GdacsHazardEvent]) -> list[GdacsHazardEvent]:
    # Sort by hazard priority & alert level BEFORE truncating so Red Cyclones/Tsunamis
    # are never dropped by earlier Green events in the upstream array.
    severity_order = {"Red": 3, "Orange": 2, "Green": 1}
    type_order = {"TC": 5, "TS": 4, "VO": 3, "FL": 2, "WF": 1, "DR": 0}
    candidates.sort(
        key=lambda item: (
            type_order.get(item.event_type, 0),
            severity_order.get(item.alert_level, 0),
            item.alert_score or 0.0,
        ),
        reverse=True,
    )
    return candidates[:MAX_HAZARDS]


def _parse_gdacs_rss(raw_xml: bytes, now: datetime) -> GdacsHazardSnapshot:
    lowered = raw_xml.lower()
    if b"<!doctype" in lowered or b"<!entity" in lowered:
        raise RuntimeError("GDACS RSS payload rejected due to forbidden XML DTD/entity declaration")
    try:
        root = ET.fromstring(raw_xml)
    except ET.ParseError as exc:
        raise RuntimeError(f"GDACS RSS XML parse error: {exc}") from exc

    channel = root.find("channel")
    if channel is None:
        raise RuntimeError("GDACS RSS response missing channel element")

    parsed_candidates: list[GdacsHazardEvent] = []
    seen_uids: set[str] = set()

    for item in channel.findall("item"):
        children_by_tag: dict[str, ET.Element] = {}
        for child in item:
            tag = _local_tag(child.tag)
            if tag not in children_by_tag:
                children_by_tag[tag] = child

        def _text(name: str, _map: dict[str, ET.Element] = children_by_tag) -> str | None:
            el = _map.get(name)
            return _clean_str(el.text) if el is not None else None

        if (_text("temporary") or "").lower() == "true":
            continue

        event_type = (_text("eventtype") or "").upper()
        alert_level = _normalize_alert_level(_text("alertlevel"))
        if event_type == "EQ":
            continue
        if event_type == "WF" and alert_level == "Green":
            continue
        if event_type not in EVENT_TYPE_LABELS:
            continue

        coords = _parse_rss_coordinates(item)
        if coords is None:
            continue
        lat, lon = coords

        event_id = _str_as_int(_text("eventid"))
        if event_id is None:
            continue
        event_uid = f"gdacs:{event_type}:{event_id}"
        if event_uid in seen_uids:
            continue
        seen_uids.add(event_uid)

        episode_id = _str_as_int(_text("episodeid"))
        event_name = _text("eventname")
        title = _text("title")
        if event_name:
            lower_name = event_name.lower()
            if event_type == "TC" and not any(
                token in lower_name for token in ("cyclone", "storm", "typhoon", "hurricane")
            ):
                name = f"Tropical Cyclone {event_name}"
            else:
                name = event_name
        elif title:
            name = title
        else:
            name = f"{EVENT_TYPE_LABELS[event_type]} #{event_id}"

        sev_el = children_by_tag.get("severity")
        severity_value = _str_as_float(sev_el.attrib.get("value")) if sev_el is not None else None
        severity_unit = _clean_str(sev_el.attrib.get("unit")) if sev_el is not None else None
        severity_text = _clean_str(sev_el.text) if sev_el is not None else None

        parsed_candidates.append(
            GdacsHazardEvent(
                event_uid=event_uid,
                event_type=event_type,
                event_type_label=EVENT_TYPE_LABELS[event_type],
                event_id=event_id,
                episode_id=episode_id,
                name=name,
                alert_level=alert_level,
                alert_score=_str_as_float(_text("alertscore")),
                country=_text("country"),
                latitude=round(lat, 4),
                longitude=round(lon, 4),
                from_date=_parse_rss_datetime_iso(_text("fromdate")),
                to_date=_parse_rss_datetime_iso(_text("todate")),
                severity_value=severity_value,
                severity_unit=severity_unit,
                severity_text=severity_text,
                description=_text("description"),
                report_url=_normalize_gdacs_report_url(_text("link")),
                track_points=(),
                impact_polygon=(),
            )
        )

    selected = _sort_and_truncate_hazards(parsed_candidates)
    cyclone_count = sum(1 for item in selected if item.event_type == "TC")

    return GdacsHazardSnapshot(
        generated_at=now,
        retrieved_at=now,
        source_state="LIVE",
        cache_age_seconds=0,
        attribution_text=GDACS_ATTRIBUTION,
        coverage=GDACS_COVERAGE,
        warning=GDACS_WARNING,
        source_urls=(GDACS_RSS_URL, "https://www.gdacs.org/"),
        total_events=len(selected),
        cyclone_count=cyclone_count,
        events=tuple(selected),
    )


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
        fetch_xml: XmlFetcher | None = None,
        now_fn: Callable[[], datetime] | None = None,
    ) -> None:
        self._fetch_json = fetch_json or _default_fetch_json
        if fetch_xml is not None:
            self._fetch_xml: XmlFetcher | None = fetch_xml
        elif fetch_json is None:
            self._fetch_xml = _default_fetch_xml
        else:
            # Keep unit tests that inject only a mocked fetch_json hermetically offline.
            self._fetch_xml = None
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
        try:
            return self._fetch_from_json_api(now)
        except Exception as primary_exc:
            if self._fetch_xml is None:
                raise
            try:
                return self._fetch_from_rss(now)
            except Exception as rss_exc:
                raise RuntimeError(
                    f"GDACS primary JSON failed ({primary_exc}); "
                    f"official RSS fallback failed ({rss_exc})"
                ) from rss_exc

    def _fetch_from_rss(self, now: datetime) -> GdacsHazardSnapshot:
        if self._fetch_xml is None:
            raise RuntimeError("GDACS RSS fallback fetcher is not configured")
        raw_xml = self._fetch_xml(GDACS_RSS_URL)
        if not raw_xml:
            raise RuntimeError("GDACS RSS returned empty response")
        return _parse_gdacs_rss(raw_xml, now)

    def _fetch_from_json_api(self, now: datetime) -> GdacsHazardSnapshot:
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

        selected = _sort_and_truncate_hazards(parsed_candidates)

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
