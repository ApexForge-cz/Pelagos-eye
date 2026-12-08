from __future__ import annotations

import json
import math
import re
import threading
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from oceanscope_api.core.errors import SourceDataUnavailableError
from oceanscope_api.core.http import SingleFlight, safe_bounded_get

ADSB_LOL_POINT_URL = "https://api.adsb.lol/v2/point/{lat:.2f}/{lon:.2f}/{dist}"
ADSBDB_CALLSIGN_URL = "https://api.adsbdb.com/v0/callsign/{callsign}"

AVIATION_ATTRIBUTION = (
    "Live ADS-B positions via adsb.lol (ODbL 1.0); optional commercial callsign route "
    "enrichment via adsbdb.com"
)
AVIATION_COVERAGE = (
    "9 bounded international hub sectors (250 NM radius each: London, Frankfurt, Dubai, "
    "Singapore, Hong Kong, Tokyo, Los Angeles, New York, Sydney); NO COVERAGE outside "
    "active receiver sectors."
)
AVIATION_WARNING = (
    "Community ADS-B observations and historical callsign route mappings are fallible; "
    "isolated aviation reference layer only, not for ATC, navigation, or safety decisions."
)

FLIGHT_LIVE_TTL = timedelta(minutes=3)
FLIGHT_STALE_TTL = timedelta(minutes=30)
ROUTE_CACHE_TTL = timedelta(hours=12)
ROUTE_MISS_TTL = timedelta(hours=2)
MAX_TOTAL_AIRCRAFT = 120
MAX_AIRCRAFT_PER_HUB = 16
MAX_ROUTES_PER_REFRESH = 36
HUB_RADIUS_NM = 250

_COMMERCIAL_CALLSIGN_RE = re.compile(r"^[A-Z]{2,3}[0-9][0-9A-Z]{0,4}$")


@dataclass(frozen=True)
class AviationHubSector:
    hub_id: str
    name: str
    region: str
    latitude: float
    longitude: float
    radius_nm: int = HUB_RADIUS_NM


GLOBAL_AVIATION_HUBS: tuple[AviationHubSector, ...] = (
    AviationHubSector("london", "London", "Europe", 51.47, -0.45),
    AviationHubSector("frankfurt", "Frankfurt", "Europe", 50.03, 8.57),
    AviationHubSector("dubai", "Dubai", "Middle East", 25.25, 55.36),
    AviationHubSector("singapore", "Singapore", "Southeast Asia", 1.35, 103.82),
    AviationHubSector("hong-kong", "Hong Kong", "East Asia", 22.31, 113.91),
    AviationHubSector("tokyo", "Tokyo", "East Asia", 35.55, 139.78),
    AviationHubSector("los-angeles", "Los Angeles", "North America", 33.94, -118.41),
    AviationHubSector("new-york", "New York", "North America", 40.64, -73.78),
    AviationHubSector("sydney", "Sydney", "Oceania", -33.95, 151.18),
)


@dataclass(frozen=True)
class FlightRouteRecord:
    callsign_iata: str | None
    airline_name: str | None
    airline_iata: str | None
    airline_icao: str | None
    origin_iata: str | None
    origin_icao: str | None
    origin_name: str
    origin_country: str | None
    origin_latitude: float
    origin_longitude: float
    destination_iata: str | None
    destination_icao: str | None
    destination_name: str
    destination_country: str | None
    destination_latitude: float
    destination_longitude: float


@dataclass(frozen=True)
class LiveAircraftRecord:
    icao_hex: str
    callsign: str | None
    registration: str | None
    aircraft_type: str | None
    hub_id: str
    hub_name: str
    latitude: float
    longitude: float
    altitude_ft: int | None
    altitude_m: int | None
    ground_speed_kn: float | None
    track_deg: float | None
    vertical_rate_fpm: int | None
    squawk: str | None
    seen_seconds: float | None
    route: FlightRouteRecord | None


@dataclass(frozen=True)
class LiveFlightsSnapshot:
    generated_at: datetime
    retrieved_at: datetime
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: tuple[str, ...]
    hub_count: int
    total_aircraft: int
    routed_count: int
    flights: tuple[LiveAircraftRecord, ...]


JsonFetcher = Callable[[str], dict[str, Any] | None]


def _default_fetch_json(url: str) -> dict[str, Any] | None:
    headers = {
        "User-Agent": "OceanScope/1.0 (https://github.com/ApexForge-cz/Pelagos-eye)",
        "Accept": "application/json",
    }
    try:
        raw = safe_bounded_get(
            url,
            headers=headers,
            timeout_seconds=9.0,
            max_bytes=4 * 1024 * 1024,
            allow_404_none=True,
        )
        if raw is None:
            return None
        payload = json.loads(raw.decode("utf-8"))
        return payload if isinstance(payload, dict) else None
    except Exception as exc:
        raise RuntimeError(f"upstream request failed for {url}: {exc}") from exc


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


def _parse_route_payload(payload: dict[str, Any] | None) -> FlightRouteRecord | None:
    if not isinstance(payload, dict):
        return None
    response = payload.get("response")
    if not isinstance(response, dict):
        return None
    flightroute = response.get("flightroute")
    if not isinstance(flightroute, dict):
        return None
    origin = flightroute.get("origin")
    destination = flightroute.get("destination")
    if not isinstance(origin, dict) or not isinstance(destination, dict):
        return None

    o_lat = _as_float(origin.get("latitude"))
    o_lon = _as_float(origin.get("longitude"))
    d_lat = _as_float(destination.get("latitude"))
    d_lon = _as_float(destination.get("longitude"))
    if o_lat is None or o_lon is None or d_lat is None or d_lon is None:
        return None
    if not (-90.0 <= o_lat <= 90.0 and -180.0 <= o_lon <= 180.0):
        return None
    if not (-90.0 <= d_lat <= 90.0 and -180.0 <= d_lon <= 180.0):
        return None
    if abs(o_lat - d_lat) < 0.05 and abs(o_lon - d_lon) < 0.05:
        return None

    airline = flightroute.get("airline")
    airline_dict = airline if isinstance(airline, dict) else {}
    origin_name = (
        _clean_str(origin.get("name"))
        or _clean_str(origin.get("municipality"))
        or _clean_str(origin.get("iata_code"))
        or _clean_str(origin.get("icao_code"))
        or "Origin Airport"
    )
    dest_name = (
        _clean_str(destination.get("name"))
        or _clean_str(destination.get("municipality"))
        or _clean_str(destination.get("iata_code"))
        or _clean_str(destination.get("icao_code"))
        or "Destination Airport"
    )
    return FlightRouteRecord(
        callsign_iata=_clean_str(flightroute.get("callsign_iata")),
        airline_name=_clean_str(airline_dict.get("name")),
        airline_iata=_clean_str(airline_dict.get("iata")),
        airline_icao=_clean_str(airline_dict.get("icao")),
        origin_iata=_clean_str(origin.get("iata_code")),
        origin_icao=_clean_str(origin.get("icao_code")),
        origin_name=origin_name,
        origin_country=_clean_str(origin.get("country_name")),
        origin_latitude=round(o_lat, 5),
        origin_longitude=round(o_lon, 5),
        destination_iata=_clean_str(destination.get("iata_code")),
        destination_icao=_clean_str(destination.get("icao_code")),
        destination_name=dest_name,
        destination_country=_clean_str(destination.get("country_name")),
        destination_latitude=round(d_lat, 5),
        destination_longitude=round(d_lon, 5),
    )


class AviationFlightService:
    """Fetches real live ADS-B aircraft snapshots and optional verified callsign routes."""

    def __init__(
        self,
        *,
        fetch_json: JsonFetcher | None = None,
        hubs: tuple[AviationHubSector, ...] = GLOBAL_AVIATION_HUBS,
        now_fn: Callable[[], datetime] | None = None,
    ) -> None:
        self._fetch_json = fetch_json or _default_fetch_json
        self._hubs = hubs
        self._now = now_fn or (lambda: datetime.now(UTC))
        self._lock = threading.Lock()
        self._singleflight = SingleFlight()
        self._snapshot: LiveFlightsSnapshot | None = None
        self._route_cache: OrderedDict[str, tuple[datetime, FlightRouteRecord | None]] = (
            OrderedDict()
        )

    def get_live_flights(self, *, force_refresh: bool = False) -> LiveFlightsSnapshot:
        now = self._now()
        with self._lock:
            cached = self._snapshot
        if (
            not force_refresh
            and cached is not None
            and (now - cached.retrieved_at) <= FLIGHT_LIVE_TTL
        ):
            return self._as_cached_snapshot(cached, now)

        try:
            fresh = self._singleflight.do(
                "flights", lambda: self._fetch_fresh_snapshot(self._now())
            )
        except Exception as exc:
            with self._lock:
                latest_cached = self._snapshot or cached
            if latest_cached is not None and (now - latest_cached.retrieved_at) <= FLIGHT_STALE_TTL:
                return self._as_cached_snapshot(latest_cached, now)
            raise SourceDataUnavailableError(
                "Live ADS-B aviation feed is currently unavailable (DATA UNAVAILABLE)."
            ) from exc

        with self._lock:
            if self._snapshot is None or fresh.retrieved_at >= self._snapshot.retrieved_at:
                self._snapshot = fresh
        return fresh

    def _as_cached_snapshot(
        self, cached: LiveFlightsSnapshot, now: datetime
    ) -> LiveFlightsSnapshot:
        age = max(0, int((now - cached.retrieved_at).total_seconds()))
        return LiveFlightsSnapshot(
            generated_at=now,
            retrieved_at=cached.retrieved_at,
            source_state="CACHED",
            cache_age_seconds=age,
            attribution_text=cached.attribution_text,
            coverage=cached.coverage,
            warning=cached.warning,
            source_urls=cached.source_urls,
            hub_count=cached.hub_count,
            total_aircraft=cached.total_aircraft,
            routed_count=cached.routed_count,
            flights=cached.flights,
        )

    def _fetch_hub_aircraft(
        self, hub: AviationHubSector
    ) -> tuple[AviationHubSector, list[dict[str, Any]], str]:
        url = ADSB_LOL_POINT_URL.format(lat=hub.latitude, lon=hub.longitude, dist=hub.radius_nm)
        payload = self._fetch_json(url)
        if not isinstance(payload, dict):
            return hub, [], url
        raw_ac = payload.get("ac")
        if not isinstance(raw_ac, list):
            return hub, [], url
        candidates: list[dict[str, Any]] = []
        for entry in raw_ac:
            if not isinstance(entry, dict):
                continue
            hex_code = _clean_str(entry.get("hex"))
            lat = _as_float(entry.get("lat"))
            lon = _as_float(entry.get("lon"))
            alt_ft = _as_int(entry.get("alt_baro"))
            if hex_code is None or lat is None or lon is None or alt_ft is None:
                continue
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                continue
            if alt_ft < 1500:
                continue
            candidates.append(entry)

        def _sort_key(item: dict[str, Any]) -> tuple[int, int, float]:
            cs = _clean_str(item.get("flight")) or ""
            is_comm = 1 if _COMMERCIAL_CALLSIGN_RE.match(cs) else 0
            alt = _as_int(item.get("alt_baro")) or 0
            gs = _as_float(item.get("gs")) or 0.0
            return (is_comm, alt, gs)

        candidates.sort(key=_sort_key, reverse=True)
        return hub, candidates[:MAX_AIRCRAFT_PER_HUB], url

    def _resolve_callsign_route(self, callsign: str, now: datetime) -> FlightRouteRecord | None:
        with self._lock:
            entry = self._route_cache.get(callsign)
            if entry is not None:
                self._route_cache.move_to_end(callsign)
        if entry is not None:
            cached_at, route = entry
            ttl = ROUTE_CACHE_TTL if route is not None else ROUTE_MISS_TTL
            if (now - cached_at) <= ttl:
                return route

        url = ADSBDB_CALLSIGN_URL.format(callsign=callsign)
        try:
            payload = self._fetch_json(url)
            route = _parse_route_payload(payload)
        except Exception:
            return None

        with self._lock:
            self._route_cache[callsign] = (now, route)
            self._route_cache.move_to_end(callsign)
            while len(self._route_cache) > 2048:
                self._route_cache.popitem(last=False)
        return route

    def _fetch_fresh_snapshot(self, now: datetime) -> LiveFlightsSnapshot:
        hub_results: list[tuple[AviationHubSector, list[dict[str, Any]], str]] = []
        failed_hubs = 0
        with ThreadPoolExecutor(max_workers=min(4, max(1, len(self._hubs)))) as pool:
            futures = [pool.submit(self._fetch_hub_aircraft, hub) for hub in self._hubs]
            for fut in futures:
                try:
                    hub_results.append(fut.result())
                except Exception:
                    failed_hubs += 1

        if not hub_results or failed_hubs == len(self._hubs):
            raise RuntimeError("all upstream ADS-B hub requests failed")

        deduped: list[tuple[AviationHubSector, dict[str, Any]]] = []
        seen_hex: set[str] = set()
        source_urls: list[str] = ["https://api.adsb.lol/docs", "https://api.adsbdb.com/"]
        for hub, entries, _url in hub_results:
            for item in entries:
                hex_code = (_clean_str(item.get("hex")) or "").lower()
                if not hex_code or hex_code in seen_hex:
                    continue
                seen_hex.add(hex_code)
                deduped.append((hub, item))
                if len(deduped) >= MAX_TOTAL_AIRCRAFT:
                    break
            if len(deduped) >= MAX_TOTAL_AIRCRAFT:
                break

        # First serve already-cached routes for ALL aircraft without consuming upstream budget
        resolved_routes: dict[str, FlightRouteRecord | None] = {}
        callsigns_to_resolve: list[str] = []
        per_hub_budget: dict[str, int] = {}
        max_per_hub_routes = max(3, MAX_ROUTES_PER_REFRESH // max(1, len(self._hubs)))
        for hub, item in deduped:
            cs = _clean_str(item.get("flight"))
            if not cs or not _COMMERCIAL_CALLSIGN_RE.match(cs):
                continue
            if cs in resolved_routes or cs in callsigns_to_resolve:
                continue
            with self._lock:
                cached_entry = self._route_cache.get(cs)
                if cached_entry is not None:
                    self._route_cache.move_to_end(cs)
            if cached_entry is not None:
                cached_at, cached_route = cached_entry
                ttl = ROUTE_CACHE_TTL if cached_route is not None else ROUTE_MISS_TTL
                if (now - cached_at) <= ttl:
                    resolved_routes[cs] = cached_route
                    continue
            if len(callsigns_to_resolve) >= MAX_ROUTES_PER_REFRESH:
                continue
            if per_hub_budget.get(hub.hub_id, 0) >= max_per_hub_routes:
                continue
            callsigns_to_resolve.append(cs)
            per_hub_budget[hub.hub_id] = per_hub_budget.get(hub.hub_id, 0) + 1

        if callsigns_to_resolve:
            with ThreadPoolExecutor(max_workers=6) as pool:
                route_futures = {
                    cs: pool.submit(self._resolve_callsign_route, cs, now)
                    for cs in callsigns_to_resolve
                }
                for cs, route_fut in route_futures.items():
                    try:
                        resolved_routes[cs] = route_fut.result()
                    except Exception:
                        resolved_routes[cs] = None

        records: list[LiveAircraftRecord] = []
        routed_count = 0
        for hub, item in deduped:
            hex_code = (_clean_str(item.get("hex")) or "").upper()
            callsign = _clean_str(item.get("flight"))
            lat = _as_float(item.get("lat"))
            lon = _as_float(item.get("lon"))
            alt_ft = _as_int(item.get("alt_baro"))
            if lat is None or lon is None:
                continue
            alt_m = round(alt_ft * 0.3048) if alt_ft is not None else None
            route = resolved_routes.get(callsign) if callsign is not None else None
            if route is not None:
                routed_count += 1
            seen_pos = _as_float(item.get("seen_pos"))
            seen_val = seen_pos if seen_pos is not None else _as_float(item.get("seen"))
            records.append(
                LiveAircraftRecord(
                    icao_hex=hex_code,
                    callsign=callsign,
                    registration=_clean_str(item.get("r")),
                    aircraft_type=_clean_str(item.get("t")),
                    hub_id=hub.hub_id,
                    hub_name=hub.name,
                    latitude=round(lat, 5),
                    longitude=round(lon, 5),
                    altitude_ft=alt_ft,
                    altitude_m=alt_m,
                    ground_speed_kn=_as_float(item.get("gs")),
                    track_deg=_as_float(item.get("track")),
                    vertical_rate_fpm=_as_int(item.get("baro_rate")),
                    squawk=_clean_str(item.get("squawk")),
                    seen_seconds=seen_val,
                    route=route,
                )
            )

        # Put flights with verified origin->destination routes first for clean UI lists
        records.sort(key=lambda rec: (rec.route is not None, rec.altitude_ft or 0), reverse=True)

        return LiveFlightsSnapshot(
            generated_at=now,
            retrieved_at=now,
            source_state="LIVE",
            cache_age_seconds=0,
            attribution_text=AVIATION_ATTRIBUTION,
            coverage=AVIATION_COVERAGE,
            warning=AVIATION_WARNING,
            source_urls=tuple(source_urls),
            hub_count=len(hub_results),
            total_aircraft=len(records),
            routed_count=routed_count,
            flights=tuple(records),
        )


_default_aviation_service = AviationFlightService()


def get_aviation_flight_service() -> AviationFlightService:
    return _default_aviation_service
