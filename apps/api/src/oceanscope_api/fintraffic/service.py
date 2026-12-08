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

FINTRAFFIC_LOCATIONS_URL = "https://meri.digitraffic.fi/api/ais/v1/locations"
FINTRAFFIC_VESSELS_URL = "https://meri.digitraffic.fi/api/ais/v1/vessels"
FINTRAFFIC_PORT_CALLS_URL = "https://meri.digitraffic.fi/api/port-call/v1/port-calls"

FINTRAFFIC_USER_HEADER = "OceanScope/1.0 (https://github.com/ApexForge-cz/Pelagos-eye)"
FINTRAFFIC_ATTRIBUTION = (
    "Traffic Management Finland / Fintraffic Digitraffic Marine API "
    "(meri.digitraffic.fi), CC BY 4.0"
)
FINTRAFFIC_COVERAGE = (
    "Finnish waters, Gulf of Finland, Archipelago Sea, Gulf of Bothnia, and Baltic Sea "
    "AIS receiver network; NO COVERAGE outside regional Fintraffic receivers."
)
FINTRAFFIC_WARNING = (
    "Regional open live AIS observations and declared port calls; AIS static identity fields "
    "are fallible observations and not for navigation or collision avoidance."
)

LOCATIONS_LIVE_TTL = timedelta(seconds=60)
LOCATIONS_STALE_TTL = timedelta(minutes=15)
VESSEL_META_TTL = timedelta(minutes=15)
PORT_CALLS_TTL = timedelta(minutes=5)
MAX_PORT_CALLS = 40

_NAV_STATUS_LABELS: dict[int, str] = {
    0: "Under way using engine",
    1: "At anchor",
    2: "Not under command",
    3: "Restricted manoeuvrability",
    4: "Constrained by draught",
    5: "Moored",
    6: "Aground",
    7: "Engaged in fishing",
    8: "Under way sailing",
    15: "Not defined",
}

_SHIP_TYPE_LABELS: dict[int, str] = {
    30: "Fishing",
    31: "Towing",
    32: "Towing (large)",
    33: "Dredging / underwater ops",
    35: "Military ops",
    36: "Sailing",
    37: "Pleasure craft",
    50: "Pilot vessel",
    51: "Search & rescue",
    52: "Tug",
    53: "Port tender",
    55: "Law enforcement",
}


def _describe_ship_type(code: int | None) -> str | None:
    if code is None:
        return None
    if code in _SHIP_TYPE_LABELS:
        return _SHIP_TYPE_LABELS[code]
    if 60 <= code <= 69:
        return "Passenger / Ferry"
    if 70 <= code <= 79:
        return "Cargo"
    if 80 <= code <= 89:
        return "Tanker"
    if 40 <= code <= 49:
        return "High-speed craft"
    if 90 <= code <= 99:
        return "Other vessel"
    return f"Type {code}"


@dataclass(frozen=True)
class FintrafficVesselRecord:
    mmsi: str
    name: str | None
    imo: int | None
    call_sign: str | None
    ship_type_code: int | None
    ship_type_label: str | None
    destination: str | None
    draught_m: float | None
    latitude: float
    longitude: float
    sog_kn: float | None
    cog_deg: float | None
    heading_deg: int | None
    nav_status_code: int | None
    nav_status_label: str | None
    position_timestamp: datetime | None


@dataclass(frozen=True)
class FintrafficPortCallRecord:
    port_call_id: int
    mmsi: str | None
    imo: int | None
    vessel_name: str
    nationality: str | None
    port_to_visit: str
    prev_port: str | None
    next_port: str | None
    port_call_timestamp: str | None
    arrival_with_cargo: bool | None


@dataclass(frozen=True)
class FintrafficSnapshot:
    generated_at: datetime
    retrieved_at: datetime
    data_updated_at: str | None
    source_state: Literal["LIVE", "CACHED"]
    cache_age_seconds: int | None
    attribution_text: str
    coverage: str
    warning: str
    source_urls: tuple[str, ...]
    total_live_vessels: int
    returned_vessels: int
    total_port_calls: int
    vessels: tuple[FintrafficVesselRecord, ...]
    port_calls: tuple[FintrafficPortCallRecord, ...]


RawFetcher = Callable[[str], Any]


def _default_fetch_json(url: str) -> Any:
    headers = {
        "Digitraffic-User": FINTRAFFIC_USER_HEADER,
        "Accept": "application/json",
        "Accept-Encoding": "gzip",
    }
    try:
        raw = safe_bounded_get(
            url,
            headers=headers,
            timeout_seconds=14.0,
            max_bytes=16 * 1024 * 1024,
        )
        assert raw is not None
        return json.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise RuntimeError(f"Fintraffic request failed for {url}: {exc}") from exc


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


def _parse_epoch_ms(value: Any) -> datetime | None:
    num = _as_float(value)
    if num is None or num <= 0:
        return None
    try:
        return datetime.fromtimestamp(num / 1000.0, tz=UTC)
    except (OverflowError, OSError, ValueError):
        return None


class FintrafficAisService:
    """Fetches official keyless Fintraffic live Baltic/Finland AIS positions and port calls."""

    def __init__(
        self,
        *,
        fetch_json: RawFetcher | None = None,
        now_fn: Callable[[], datetime] | None = None,
    ) -> None:
        self._fetch_json = fetch_json or _default_fetch_json
        self._now = now_fn or (lambda: datetime.now(UTC))
        self._lock = threading.Lock()
        self._singleflight = SingleFlight()
        self._snapshot: FintrafficSnapshot | None = None
        self._meta_cache: tuple[datetime, dict[str, dict[str, Any]]] | None = None
        self._port_calls_cache: (
            tuple[datetime, int, tuple[FintrafficPortCallRecord, ...]] | None
        ) = None

    def get_snapshot(self, *, force_refresh: bool = False, limit: int = 400) -> FintrafficSnapshot:
        bounded_limit = max(1, min(1000, limit))
        now = self._now()
        with self._lock:
            cached = self._snapshot
        if (
            not force_refresh
            and cached is not None
            and (now - cached.retrieved_at) <= LOCATIONS_LIVE_TTL
        ):
            return self._slice_snapshot(cached, now, bounded_limit, as_cached=True)

        try:
            fresh = self._singleflight.do(
                "fintraffic",
                lambda: self._fetch_fresh(self._now(), force_refresh=force_refresh),
            )
        except Exception as exc:
            with self._lock:
                latest_cached = self._snapshot or cached
            if (
                latest_cached is not None
                and (now - latest_cached.retrieved_at) <= LOCATIONS_STALE_TTL
            ):
                return self._slice_snapshot(latest_cached, now, bounded_limit, as_cached=True)
            raise SourceDataUnavailableError(
                "Fintraffic official live AIS feed is currently unavailable (DATA UNAVAILABLE)."
            ) from exc

        with self._lock:
            if self._snapshot is None or fresh.retrieved_at >= self._snapshot.retrieved_at:
                self._snapshot = fresh
        return self._slice_snapshot(fresh, now, bounded_limit, as_cached=False)

    def get_full_snapshot(self, *, force_refresh: bool = False) -> FintrafficSnapshot:
        """Return full cached/live vessel snapshot without the 1,000-vessel slice for joins."""
        snap = self.get_snapshot(force_refresh=force_refresh, limit=1000)
        with self._lock:
            full = self._snapshot
        if full is None:
            return snap
        return FintrafficSnapshot(
            generated_at=snap.generated_at,
            retrieved_at=full.retrieved_at,
            data_updated_at=full.data_updated_at,
            source_state=snap.source_state,
            cache_age_seconds=snap.cache_age_seconds,
            attribution_text=full.attribution_text,
            coverage=full.coverage,
            warning=full.warning,
            source_urls=full.source_urls,
            total_live_vessels=full.total_live_vessels,
            returned_vessels=len(full.vessels),
            total_port_calls=full.total_port_calls,
            vessels=full.vessels,
            port_calls=full.port_calls,
        )

    def _slice_snapshot(
        self,
        snap: FintrafficSnapshot,
        now: datetime,
        limit: int,
        *,
        as_cached: bool,
    ) -> FintrafficSnapshot:
        sliced = snap.vessels[:limit]
        age = max(0, int((now - snap.retrieved_at).total_seconds())) if as_cached else 0
        return FintrafficSnapshot(
            generated_at=now,
            retrieved_at=snap.retrieved_at,
            data_updated_at=snap.data_updated_at,
            source_state="CACHED" if as_cached else "LIVE",
            cache_age_seconds=age,
            attribution_text=snap.attribution_text,
            coverage=snap.coverage,
            warning=snap.warning,
            source_urls=snap.source_urls,
            total_live_vessels=snap.total_live_vessels,
            returned_vessels=len(sliced),
            total_port_calls=snap.total_port_calls,
            vessels=sliced,
            port_calls=snap.port_calls,
        )

    def _load_vessel_meta(
        self, now: datetime, *, force_refresh: bool = False
    ) -> dict[str, dict[str, Any]]:
        with self._lock:
            cached = self._meta_cache
        if not force_refresh and cached is not None and (now - cached[0]) <= VESSEL_META_TTL:
            return cached[1]
        try:
            payload = self._fetch_json(FINTRAFFIC_VESSELS_URL)
            if not isinstance(payload, list):
                if cached is not None and (now - cached[0]) <= timedelta(hours=6):
                    return cached[1]
                return {}
            mapping: dict[str, dict[str, Any]] = {}
            for item in payload:
                if not isinstance(item, dict):
                    continue
                mmsi_val = item.get("mmsi")
                if mmsi_val is None:
                    continue
                mapping[str(mmsi_val)] = item
            with self._lock:
                self._meta_cache = (now, mapping)
            return mapping
        except Exception:
            if cached is not None and (now - cached[0]) <= timedelta(hours=6):
                return cached[1]
            return {}

    def _load_port_calls(
        self, now: datetime, *, force_refresh: bool = False
    ) -> tuple[int, tuple[FintrafficPortCallRecord, ...]]:
        with self._lock:
            cached = self._port_calls_cache
        if not force_refresh and cached is not None and (now - cached[0]) <= PORT_CALLS_TTL:
            return cached[1], cached[2]
        try:
            payload = self._fetch_json(FINTRAFFIC_PORT_CALLS_URL)
            if not isinstance(payload, dict):
                if cached is not None and (now - cached[0]) <= timedelta(hours=2):
                    return cached[1], cached[2]
                return 0, ()
            raw_calls = payload.get("portCalls")
            if not isinstance(raw_calls, list):
                if cached is not None and (now - cached[0]) <= timedelta(hours=2):
                    return cached[1], cached[2]
                return 0, ()
            parsed: list[FintrafficPortCallRecord] = []
            for item in raw_calls:
                if not isinstance(item, dict):
                    continue
                pc_id = _as_int(item.get("portCallId"))
                port_to_visit = _clean_str(item.get("portToVisit"))
                vessel_name = _clean_str(item.get("vesselName"))
                if pc_id is None or port_to_visit is None or vessel_name is None:
                    continue
                mmsi_raw = item.get("mmsi")
                mmsi_str = str(mmsi_raw) if isinstance(mmsi_raw, int) and mmsi_raw > 0 else None
                arrival_cargo = item.get("arrivalWithCargo")
                parsed.append(
                    FintrafficPortCallRecord(
                        port_call_id=pc_id,
                        mmsi=mmsi_str,
                        imo=_as_int(item.get("imoLloyds")),
                        vessel_name=vessel_name,
                        nationality=_clean_str(item.get("nationality")),
                        port_to_visit=port_to_visit,
                        prev_port=_clean_str(item.get("prevPort")),
                        next_port=_clean_str(item.get("nextPort")),
                        port_call_timestamp=_clean_str(item.get("portCallTimestamp")),
                        arrival_with_cargo=arrival_cargo
                        if isinstance(arrival_cargo, bool)
                        else None,
                    )
                )
            parsed.sort(key=lambda r: r.port_call_timestamp or "", reverse=True)
            result = (len(parsed), tuple(parsed[:MAX_PORT_CALLS]))
            with self._lock:
                self._port_calls_cache = (now, result[0], result[1])
            return result
        except Exception:
            if cached is not None and (now - cached[0]) <= timedelta(hours=2):
                return cached[1], cached[2]
            return 0, ()

    def _fetch_fresh(self, now: datetime, *, force_refresh: bool = False) -> FintrafficSnapshot:
        with ThreadPoolExecutor(max_workers=3) as pool:
            loc_fut = pool.submit(self._fetch_json, FINTRAFFIC_LOCATIONS_URL)
            meta_fut = pool.submit(self._load_vessel_meta, now, force_refresh=force_refresh)
            pc_fut = pool.submit(self._load_port_calls, now, force_refresh=force_refresh)
            loc_payload = loc_fut.result()
            meta_map = meta_fut.result()
            total_pc, port_calls = pc_fut.result()

        if not isinstance(loc_payload, dict):
            raise RuntimeError("Fintraffic locations payload is not a JSON object")
        raw_features = loc_payload.get("features")
        if not isinstance(raw_features, list):
            raise RuntimeError("Fintraffic locations payload missing features")

        vessels_by_mmsi: dict[str, FintrafficVesselRecord] = {}
        for feature in raw_features:
            if not isinstance(feature, dict):
                continue
            geom = feature.get("geometry")
            props = feature.get("properties")
            if not isinstance(geom, dict) or not isinstance(props, dict):
                continue
            coords = geom.get("coordinates")
            if not isinstance(coords, list) or len(coords) < 2:
                continue
            lon = _as_float(coords[0])
            lat = _as_float(coords[1])
            if lon is None or lat is None or not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                continue
            mmsi_raw = props.get("mmsi") or feature.get("mmsi")
            if mmsi_raw is None:
                continue
            mmsi = str(mmsi_raw)
            meta = meta_map.get(mmsi, {})
            ship_type_code = _as_int(meta.get("shipType"))
            nav_code = _as_int(props.get("navStat"))
            heading = _as_int(props.get("heading"))
            if heading is not None and (heading < 0 or heading > 359):
                heading = None
            sog = _as_float(props.get("sog"))
            if sog is not None and (sog < 0.0 or sog >= 102.25):
                sog = None
            cog = _as_float(props.get("cog"))
            if cog is not None and (cog < 0.0 or cog >= 360.0):
                cog = None
            draught_dm = _as_float(meta.get("draught"))
            draught_m = round(draught_dm / 10.0, 1) if draught_dm and draught_dm > 0 else None
            pos_ts = _parse_epoch_ms(props.get("timestampExternal"))
            existing = vessels_by_mmsi.get(mmsi)
            if (
                existing is not None
                and existing.position_timestamp is not None
                and (pos_ts is None or pos_ts <= existing.position_timestamp)
            ):
                continue

            vessels_by_mmsi[mmsi] = FintrafficVesselRecord(
                mmsi=mmsi,
                name=_clean_str(meta.get("name")),
                imo=_as_int(meta.get("imo")),
                call_sign=_clean_str(meta.get("callSign")),
                ship_type_code=ship_type_code,
                ship_type_label=_describe_ship_type(ship_type_code),
                destination=_clean_str(meta.get("destination")),
                draught_m=draught_m,
                latitude=round(lat, 5),
                longitude=round(lon, 5),
                sog_kn=sog,
                cog_deg=cog,
                heading_deg=heading,
                nav_status_code=nav_code,
                nav_status_label=_NAV_STATUS_LABELS.get(nav_code) if nav_code is not None else None,
                position_timestamp=pos_ts,
            )

        vessels = list(vessels_by_mmsi.values())

        # Prioritize moving named vessels first so bounded slices maximize live operational insight
        vessels.sort(
            key=lambda v: (
                (v.sog_kn or 0.0) > 0.3,
                v.name is not None,
                v.sog_kn or 0.0,
            ),
            reverse=True,
        )

        return FintrafficSnapshot(
            generated_at=now,
            retrieved_at=now,
            data_updated_at=_clean_str(loc_payload.get("dataUpdatedTime")),
            source_state="LIVE",
            cache_age_seconds=0,
            attribution_text=FINTRAFFIC_ATTRIBUTION,
            coverage=FINTRAFFIC_COVERAGE,
            warning=FINTRAFFIC_WARNING,
            source_urls=(
                FINTRAFFIC_LOCATIONS_URL,
                FINTRAFFIC_VESSELS_URL,
                FINTRAFFIC_PORT_CALLS_URL,
            ),
            total_live_vessels=len(vessels),
            returned_vessels=len(vessels),
            total_port_calls=total_pc,
            vessels=tuple(vessels),
            port_calls=port_calls,
        )


_default_fintraffic_service = FintrafficAisService()


def get_fintraffic_ais_service() -> FintrafficAisService:
    return _default_fintraffic_service
