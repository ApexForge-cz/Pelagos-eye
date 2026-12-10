"""Build-time real official data snapshot generator for GitHub Pages static showcase.

Strictly follows OceanScope data provenance rules:
- Fetches ONLY real official open datasets via existing oceanscope_api providers.
- Never includes NGA World Port Index (redistribution unreviewed); uses UNECE UN/LOCODE only.
- Never fabricates records; if an upstream is unreachable, records it honestly as unavailable.
- Output directory (`apps/web/public/pages-data/`) is gitignored and used solely in Pages builds.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import asdict, is_dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, TypeVar

import httpx

REPO_ROOT = Path(__file__).resolve().parents[2]
API_SRC = REPO_ROOT / "apps" / "api" / "src"
if str(API_SRC) not in sys.path:
    sys.path.insert(0, str(API_SRC))

T = TypeVar("T")
MAX_FALLBACK_AGE = timedelta(hours=72)

from oceanscope_api.aviation.service import get_aviation_flight_service  # noqa: E402
from oceanscope_api.earthquakes.parser import UsgsEarthquakeParser  # noqa: E402
from oceanscope_api.earthquakes.provider import USGS_SOURCE, UsgsEarthquakeProvider  # noqa: E402
from oceanscope_api.fintraffic.service import get_fintraffic_ais_service  # noqa: E402
from oceanscope_api.fintraffic.voyages import build_real_ship_voyages_snapshot  # noqa: E402
from oceanscope_api.hazards.eonet import get_eonet_service  # noqa: E402
from oceanscope_api.hazards.gdacs import get_gdacs_hazard_service  # noqa: E402
from oceanscope_api.ocean.buoys import get_ndbc_buoy_service  # noqa: E402
from oceanscope_api.ocean.cables import get_submarine_cable_service  # noqa: E402
from oceanscope_api.ocean.corridors import build_maritime_corridors_snapshot  # noqa: E402
from oceanscope_api.ocean.weather_field import get_weather_field_service  # noqa: E402
from oceanscope_api.ports.download import HttpDownloader  # noqa: E402
from oceanscope_api.ports.parsers import UnLocodeParser  # noqa: E402
from oceanscope_api.ports.providers import UNLOCODE_SOURCE, UnLocodeProvider  # noqa: E402
from oceanscope_api.space.aurora import get_aurora_service  # noqa: E402
from oceanscope_api.space.celestrak import get_satellite_service  # noqa: E402


def _json_default(obj: Any) -> Any:
    if isinstance(obj, datetime):
        return obj.astimezone(UTC).isoformat().replace("+00:00", "Z")
    if is_dataclass(obj) and not isinstance(obj, type):
        return asdict(obj)
    return str(obj)


def _write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(
        payload, default=_json_default, ensure_ascii=False, separators=(",", ":")
    )
    path.write_text(text, encoding="utf-8")
    size_kb = len(text.encode("utf-8")) / 1024.0
    print(f"  [OK] {path.name} ({size_kb:.1f} KB)")


def _mark_cached(payload: dict[str, Any]) -> dict[str, Any]:
    if "source_state" in payload:
        payload["source_state"] = "CACHED"
    if "weather_source_state" in payload and payload["weather_source_state"] == "LIVE":
        payload["weather_source_state"] = "CACHED"
    return payload


def _with_retry(
    label: str,
    fn: Callable[[], T],
    *,
    attempts: int = 3,
    base_delay_seconds: float = 3.0,
) -> T:
    last_exc: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            return fn()
        except Exception as exc:
            last_exc = exc
            if attempt < attempts:
                wait_s = base_delay_seconds * attempt
                print(
                    f"  [RETRY {attempt}/{attempts}] {label} failed ({exc}); "
                    f"retrying in {wait_s:.0f}s..."
                )
                time.sleep(wait_s)
    assert last_exc is not None
    raise last_exc


def _try_preserve_previous_snapshot(
    *,
    filename: str,
    output_dir: Path,
    fallback_base_url: str | None,
    now: datetime,
) -> dict[str, Any] | None:
    """If an upstream flakes during CI, reuse the prior real snapshot only if < 72h old."""
    if not fallback_base_url:
        return None
    url = f"{fallback_base_url.rstrip('/')}/{filename}"
    try:
        resp = httpx.get(url, timeout=10.0, follow_redirects=True)
        if resp.status_code != 200:
            return None
        data = resp.json()
        if not isinstance(data, dict):
            return None
        retrieved_raw = data.get("retrieved_at") or data.get("generated_at")
        if not isinstance(retrieved_raw, str):
            return None
        retrieved_dt = datetime.fromisoformat(retrieved_raw.replace("Z", "+00:00"))
        if now - retrieved_dt > MAX_FALLBACK_AGE:
            return None
        preserved = _mark_cached(data)
        _write_json(output_dir / filename, preserved)
        print(
            f"  [FALLBACK-CACHED] Preserved real prior {filename} (retrieved {retrieved_raw})"
        )
        return preserved
    except Exception:
        return None


def build_all_snapshots(
    output_dir: Path,
    *,
    fallback_base_url: str | None = None,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    now_iso = now.isoformat().replace("+00:00", "Z")
    output_dir.mkdir(parents=True, exist_ok=True)
    manifest_sources: dict[str, dict[str, Any]] = {}
    port_lookup: dict[str, tuple[str, str, float, float]] = {}

    # 1. UNECE UN/LOCODE Public Seaports (CC-BY-4.0, redistribution_status=allowed)
    print("[1/11] Fetching UNECE UN/LOCODE public seaports...")
    try:
        with HttpDownloader(timeout_seconds=30.0) as downloader:
            dataset = UnLocodeProvider(downloader).fetch()
        parsed = UnLocodeParser().parse(dataset)
        geocoded_ports = [
            rec
            for rec in parsed.records
            if rec.longitude is not None and rec.latitude is not None
        ]
        # Compact array format: [id, un_locode, name, country, lon, lat, func, status, updated]
        compact_rows: list[list[Any]] = []
        country_counts: Counter[str] = Counter()
        for idx, rec in enumerate(geocoded_ports):
            assert rec.longitude is not None and rec.latitude is not None
            locode = rec.un_locode or rec.source_record_id
            compact_rows.append(
                [
                    f"unlocode-{idx}",
                    locode,
                    rec.name,
                    rec.country_code,
                    round(rec.longitude, 5),
                    round(rec.latitude, 5),
                    rec.function_code,
                    rec.source_status,
                    rec.source_updated_value,
                ]
            )
            country_counts[rec.country_code] += 1
            if rec.un_locode:
                port_lookup[rec.un_locode.upper()] = (
                    rec.name,
                    rec.country_code,
                    rec.latitude,
                    rec.longitude,
                )

        port_provenance = {
            "source_slug": UNLOCODE_SOURCE.slug,
            "source_display_name": UNLOCODE_SOURCE.display_name,
            "source_url": dataset.source_url,
            "attribution_text": UNLOCODE_SOURCE.attribution_text,
            "data_version": dataset.data_version,
            "schema_version": dataset.schema_version,
            "published_at": dataset.published_at.astimezone(UTC)
            .isoformat()
            .replace("+00:00", "Z")
            if dataset.published_at
            else None,
            "retrieved_at": dataset.retrieved_at.astimezone(UTC)
            .isoformat()
            .replace("+00:00", "Z"),
            "ingested_at": now_iso,
            "normalized_at": now_iso,
            "source_state": "CACHED",
            "cache_age_seconds": 0,
        }
        _write_json(
            output_dir / "ports-public.json",
            {
                "provenance": port_provenance,
                "total_ports": len(parsed.records),
                "geocoded_ports": len(compact_rows),
                "rows": compact_rows,
            },
        )
        top_countries = [
            {"country_code": cc, "total_ports": cnt, "geocoded_ports": cnt}
            for cc, cnt in country_counts.most_common(12)
        ]
        _write_json(
            output_dir / "ports-summary.json",
            {
                "generated_at": now_iso,
                "content_label": "DERIVED",
                "algorithm_version": "pages-unlocode-summary-v1",
                "total_ports": len(parsed.records),
                "geocoded_ports": len(compact_rows),
                "country_count": len(country_counts),
                "top_countries": top_countries,
                "provenance": {
                    k: v for k, v in port_provenance.items() if k != "normalized_at"
                },
            },
        )
        manifest_sources["unece-unlocode"] = {
            "state": "CACHED",
            "records": len(compact_rows),
            "retrieved_at": port_provenance["retrieved_at"],
            "data_version": dataset.data_version,
            "source_url": dataset.source_url,
        }
    except Exception as exc:
        print(f"  [WARN] UN/LOCODE fetch failed: {exc}")
        manifest_sources["unece-unlocode"] = {
            "state": "OFFLINE",
            "error": str(exc)[:180],
        }

    # 2. USGS 24h Earthquakes (also refreshed LIVE via CORS in the browser)
    print("[2/11] Fetching USGS 24h earthquakes...")
    try:
        with HttpDownloader(timeout_seconds=20.0) as downloader:
            eq_feed = UsgsEarthquakeProvider(downloader, feed="day").fetch()
        eq_parsed = UsgsEarthquakeParser().parse(eq_feed)
        eq_pub = getattr(eq_feed, "published_at", None) or eq_feed.retrieved_at
        eq_prov = {
            "source_slug": USGS_SOURCE.slug,
            "source_display_name": USGS_SOURCE.display_name,
            "source_url": eq_feed.source_url,
            "attribution_text": USGS_SOURCE.attribution_text,
            "data_version": eq_feed.data_version,
            "schema_version": eq_feed.schema_version,
            "published_at": eq_pub.astimezone(UTC).isoformat().replace("+00:00", "Z"),
            "retrieved_at": eq_feed.retrieved_at.astimezone(UTC)
            .isoformat()
            .replace("+00:00", "Z"),
            "ingested_at": now_iso,
            "normalized_at": now_iso,
            "source_state": "CACHED",
            "cache_age_seconds": 0,
        }
        eq_records = [
            {
                "id": f"usgs-{rec.event_id}",
                "event_id": rec.event_id,
                "event_time": rec.event_time.astimezone(UTC)
                .isoformat()
                .replace("+00:00", "Z"),
                "provider_updated_at": rec.provider_updated_at.astimezone(UTC)
                .isoformat()
                .replace("+00:00", "Z"),
                "longitude": rec.longitude,
                "latitude": rec.latitude,
                "depth_km": rec.depth_km,
                "magnitude": rec.magnitude,
                "place": rec.place,
                "event_type": rec.event_type,
                "provider_status": rec.provider_status,
                "tsunami": rec.tsunami,
                "significance": rec.significance,
                "detail_url": rec.detail_url,
                "quality_flags": list(rec.quality_flags),
                "provenance": eq_prov,
            }
            for rec in eq_parsed.records
        ]
        _write_json(
            output_dir / "earthquakes.json",
            {
                "total": len(eq_records),
                "records": eq_records,
                "retrieved_at": eq_prov["retrieved_at"],
            },
        )
        manifest_sources["usgs-earthquakes"] = {
            "state": "CACHED",
            "records": len(eq_records),
            "retrieved_at": eq_prov["retrieved_at"],
            "data_version": eq_feed.data_version,
            "source_url": eq_feed.source_url,
        }
    except Exception as exc:
        print(f"  [WARN] USGS fetch failed: {exc}")
        manifest_sources["usgs-earthquakes"] = {
            "state": "OFFLINE",
            "error": str(exc)[:180],
        }

    # 3. Open-Meteo Weather Field & Global Grid + Maritime Corridors
    print("[3/11] Fetching Open-Meteo weather field, global grid & corridors...")
    weather_svc = get_weather_field_service()
    try:
        wf = _mark_cached(asdict(weather_svc.get_weather_field(force_refresh=True)))
        _write_json(output_dir / "weather-field.json", wf)
        manifest_sources["open-meteo-weather-field"] = {
            "state": "CACHED",
            "records": len(wf.get("stations", [])),
            "retrieved_at": _json_default(wf.get("retrieved_at")),
        }
    except Exception as exc:
        print(f"  [WARN] weather-field fetch failed: {exc}")
        manifest_sources["open-meteo-weather-field"] = {
            "state": "OFFLINE",
            "error": str(exc)[:180],
        }

    try:
        gg = _mark_cached(asdict(weather_svc.get_global_grid(force_refresh=True)))
        _write_json(output_dir / "global-grid.json", gg)
        manifest_sources["open-meteo-global-grid"] = {
            "state": "CACHED",
            "records": len(gg.get("cells", [])),
            "retrieved_at": _json_default(gg.get("retrieved_at")),
        }
    except Exception as exc:
        print(f"  [WARN] global-grid fetch failed: {exc}")
        manifest_sources["open-meteo-global-grid"] = {
            "state": "OFFLINE",
            "error": str(exc)[:180],
        }

    try:
        corridors = _mark_cached(asdict(build_maritime_corridors_snapshot(weather_svc)))
        _write_json(output_dir / "maritime-corridors.json", corridors)
        manifest_sources["maritime-corridors"] = {
            "state": "CACHED",
            "records": len(corridors.get("corridors", [])),
            "retrieved_at": now_iso,
        }
    except Exception as exc:
        print(f"  [WARN] maritime-corridors build failed: {exc}")

    # 4. TeleGeography Submarine Cables
    print("[4/11] Fetching TeleGeography submarine cables...")
    try:
        cables = _mark_cached(
            asdict(get_submarine_cable_service().get_cables(force_refresh=True))
        )
        _write_json(output_dir / "submarine-cables.json", cables)
        manifest_sources["submarine-cables"] = {
            "state": "CACHED",
            "records": len(cables.get("cables", [])),
            "retrieved_at": _json_default(cables.get("retrieved_at")),
        }
    except Exception as exc:
        print(f"  [WARN] submarine-cables fetch failed: {exc}")

    # 5. GDACS Hazards (with retry + honest prior-snapshot preservation on transient 503)
    print("[5/11] Fetching UN/EU GDACS hazards...")
    try:
        gdacs = _mark_cached(
            asdict(
                _with_retry(
                    "GDACS hazards",
                    lambda: get_gdacs_hazard_service().get_active_hazards(
                        force_refresh=True
                    ),
                    attempts=4,
                    base_delay_seconds=4.0,
                )
            )
        )
        _write_json(output_dir / "gdacs.json", gdacs)
        manifest_sources["gdacs-hazards"] = {
            "state": "CACHED",
            "records": gdacs.get("total_events", 0),
            "retrieved_at": _json_default(gdacs.get("retrieved_at")),
        }
    except Exception as exc:
        print(f"  [WARN] GDACS fetch failed after retries: {exc}")
        preserved = _try_preserve_previous_snapshot(
            filename="gdacs.json",
            output_dir=output_dir,
            fallback_base_url=fallback_base_url,
            now=now,
        )
        if preserved is not None:
            manifest_sources["gdacs-hazards"] = {
                "state": "CACHED",
                "records": preserved.get("total_events", 0),
                "retrieved_at": _json_default(preserved.get("retrieved_at")),
                "preserved_fallback": True,
            }

    # 6. NASA EONET Events (also refreshed LIVE via CORS in browser)
    print("[6/11] Fetching NASA EONET natural events...")
    try:
        eonet = _mark_cached(asdict(get_eonet_service().get_events(force_refresh=True)))
        _write_json(output_dir / "eonet.json", eonet)
        manifest_sources["nasa-eonet"] = {
            "state": "CACHED",
            "records": eonet.get("total_events", 0),
            "retrieved_at": _json_default(eonet.get("retrieved_at")),
        }
    except Exception as exc:
        print(f"  [WARN] NASA EONET fetch failed: {exc}")

    # 7. NOAA NDBC Buoys
    print("[7/11] Fetching NOAA NDBC buoys...")
    try:
        buoys = _mark_cached(
            asdict(get_ndbc_buoy_service().get_buoys(force_refresh=True))
        )
        _write_json(output_dir / "buoys.json", buoys)
        manifest_sources["noaa-ndbc-buoys"] = {
            "state": "CACHED",
            "records": buoys.get("returned_stations", 0),
            "retrieved_at": _json_default(buoys.get("retrieved_at")),
        }
    except Exception as exc:
        print(f"  [WARN] NOAA NDBC buoys fetch failed: {exc}")

    # 8. CelesTrak Space Stations & Satellites
    print("[8/11] Fetching CelesTrak space stations & satellites...")
    try:
        sats = _mark_cached(
            asdict(get_satellite_service().get_satellites(force_refresh=True))
        )
        _write_json(output_dir / "satellites.json", sats)
        manifest_sources["celestrak-satellites"] = {
            "state": "CACHED",
            "records": sats.get("total_satellites", 0),
            "retrieved_at": _json_default(sats.get("retrieved_at")),
        }
    except Exception as exc:
        print(f"  [WARN] CelesTrak satellites fetch failed: {exc}")

    # 9. NOAA SWPC Aurora
    print("[9/11] Fetching NOAA SWPC aurora oval...")
    try:
        aurora = _mark_cached(
            asdict(get_aurora_service().get_aurora(force_refresh=True))
        )
        _write_json(output_dir / "aurora.json", aurora)
        manifest_sources["noaa-swpc-aurora"] = {
            "state": "CACHED",
            "records": aurora.get("total_points", 0),
            "retrieved_at": _json_default(aurora.get("retrieved_at")),
        }
    except Exception as exc:
        print(f"  [WARN] NOAA SWPC aurora fetch failed: {exc}")

    # 10. Fintraffic Baltic AIS & Real Multi-Port Voyages
    print("[10/11] Fetching Fintraffic Baltic AIS & voyages...")
    try:
        ft_svc = get_fintraffic_ais_service()
        ft_snap = _mark_cached(
            asdict(ft_svc.get_snapshot(force_refresh=True, limit=400))
        )
        _write_json(output_dir / "fintraffic.json", ft_snap)
        manifest_sources["fintraffic-ais"] = {
            "state": "CACHED",
            "records": ft_snap.get("returned_vessels", 0),
            "retrieved_at": _json_default(ft_snap.get("retrieved_at")),
        }
        voyages = _mark_cached(
            asdict(
                build_real_ship_voyages_snapshot(
                    fintraffic_service=ft_svc,
                    port_lookup=port_lookup,
                    force_refresh=False,
                )
            )
        )
        _write_json(output_dir / "voyages.json", voyages)
        manifest_sources["fintraffic-voyages"] = {
            "state": "CACHED",
            "records": voyages.get("total_voyages", 0),
            "retrieved_at": now_iso,
        }
    except Exception as exc:
        print(f"  [WARN] Fintraffic AIS/voyages fetch failed: {exc}")

    # 11. Independent International Flights (adsb.lol + adsbdb)
    print("[11/11] Fetching adsb.lol international hub flights...")
    try:
        flights = _mark_cached(
            asdict(get_aviation_flight_service().get_live_flights(force_refresh=True))
        )
        _write_json(output_dir / "flights.json", flights)
        manifest_sources["adsb-flights"] = {
            "state": "CACHED",
            "records": flights.get("total_aircraft", 0),
            "retrieved_at": _json_default(flights.get("retrieved_at")),
        }
    except Exception as exc:
        print(f"  [WARN] Aviation flights fetch failed: {exc}")

    manifest = {
        "mode": "github-pages-static-showcase",
        "built_at": now_iso,
        "notice": (
            "GitHub Pages 静态公开展示版：USGS 地震、NASA EONET 与 Open-Meteo 单点天气支持浏览器直连实时刷新，"
            "其余图层为 GitHub Actions 构建时采集的真实官源快照（统一标注 CACHED 与真实采集时间，零伪造数据）。"
        ),
        "sources": manifest_sources,
    }
    _write_json(output_dir / "manifest.json", manifest)
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate real official-data static snapshots for GitHub Pages deployment."
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=REPO_ROOT / "apps" / "web" / "public" / "pages-data",
        help="Output directory for generated JSON snapshots.",
    )
    parser.add_argument(
        "--fallback-base-url",
        type=str,
        default=None,
        help="Optional prior GitHub Pages pages-data URL to preserve <72h real CACHED snapshots.",
    )
    args = parser.parse_args()
    manifest = build_all_snapshots(
        args.output, fallback_base_url=args.fallback_base_url
    )
    ok_count = sum(
        1 for s in manifest["sources"].values() if s.get("state") == "CACHED"
    )
    print(
        f"Done: {ok_count}/{len(manifest['sources'])} real official sources snapshotted."
    )


if __name__ == "__main__":
    main()
