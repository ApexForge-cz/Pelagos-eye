"""Batch B regression tests: geodesy, math, sorting, downsampling, NaN/Inf, caching & compliance."""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
import zstandard

from oceanscope_api.aviation.service import AviationFlightService, AviationHubSector
from oceanscope_api.core.errors import InvalidQueryError
from oceanscope_api.fintraffic.service import (
    FINTRAFFIC_LOCATIONS_URL,
    FINTRAFFIC_PORT_CALLS_URL,
    FINTRAFFIC_VESSELS_URL,
    FintrafficAisService,
)
from oceanscope_api.fintraffic.voyages import _sea_leg_waypoints
from oceanscope_api.hazards.eonet import NasaEonetService
from oceanscope_api.hazards.gdacs import (
    GDACS_EVENTS_URL,
    CoordinatePoint,
    GdacsHazardService,
    _downsample_points,
)
from oceanscope_api.history.analytics import HistoryAnalyticsFilter, _validate_filter
from oceanscope_api.history.contracts import FetchedHistoricalAisArchive, HistoricalAisRequest
from oceanscope_api.history.parser import MarineCadastreCsvParser
from oceanscope_api.history.provider import MARINE_CADASTRE_SOURCE
from oceanscope_api.ocean.buoys import NoaaNdbcBuoyService
from oceanscope_api.ocean.route_planner import _haversine_km, build_great_circle_route_plan
from oceanscope_api.ocean.weather_field import MarineWeatherFieldService, _as_iso_utc
from oceanscope_api.ports.contracts import FetchedPortDataset
from oceanscope_api.ports.parsers import WorldPortIndexParser
from oceanscope_api.ports.providers import WPI_SOURCE
from oceanscope_api.provenance.models import SourceState
from oceanscope_api.space.aurora import NoaaAuroraService
from oceanscope_api.space.celestrak import CelesTrakSatelliteService, _match_satellite
from oceanscope_api.status.contracts import IngestionRunSnapshot, SourceVersionSnapshot
from oceanscope_api.status.freshness import evaluate_freshness, policy_for


def test_antipodal_great_circle_route_never_collapses_to_null_island() -> None:
    # Shanghai <-> antipodal South Atlantic / Uruguay coast
    plan = build_great_circle_route_plan(
        from_lat=31.23,
        from_lon=121.47,
        to_lat=-31.23,
        to_lon=-58.53,
        from_label="   ",
        to_label="   ",
    )
    assert plan.from_label == "31.23°, 121.47°"
    assert plan.to_label == "-31.23°, -58.53°"
    assert len(plan.waypoints) == 36
    # Verify consecutive waypoint steps stay smooth (~550-600 km each) with zero teleport to (0,0)
    for prev, curr in zip(plan.waypoints, plan.waypoints[1:], strict=False):
        step_km = _haversine_km(prev.latitude, prev.longitude, curr.latitude, curr.longitude)
        assert step_km < 900.0
    assert not any(abs(wp.latitude) < 0.01 and abs(wp.longitude) < 0.01 for wp in plan.waypoints)


def test_nan_and_inf_inputs_safely_rejected_in_buoys_aurora_eonet_and_celestrak() -> None:
    ndbc_text = (
        "#STN LAT LON YYYY MM DD hh mm WDIR WSPD GST WVHT DPD APD MWD PRES PTDY "
        "ATMP WTMP DEWP VIS TIDE\n"
        "41001 34.70 -72.70 2026 12 08 10 00 NaN Inf MM 2.4 8.0 MM MM 1015.2 "
        "MM 18.0 20.5 MM MM MM\n"
        "bad!id 34.70 -72.70 2026 12 08 10 00 180 5.0 6.0 1.2 7.0 MM MM 1012.0 "
        "MM 18.0 20.0 MM MM MM\n"
    )
    buoy_svc = NoaaNdbcBuoyService(fetcher=lambda _u: ndbc_text)
    first = buoy_svc.get_buoys()
    assert first.source_state == "LIVE"
    assert len(first.buoys) == 1
    assert first.buoys[0].station_id == "41001"
    assert first.buoys[0].wind_direction_deg is None
    assert first.buoys[0].wind_speed_kn is None
    # Second call within TTL must be labeled CACHED (AGENTS.md #18/#19)
    second = buoy_svc.get_buoys()
    assert second.source_state == "CACHED"

    aurora_svc = NoaaAuroraService(
        fetcher=lambda u: (
            {
                "Observation Time": "2026-12-08T10:00:00Z",
                "Forecast Time": "2026-12-08T11:00:00Z",
                "coordinates": [
                    [float("nan"), 70.0, 45],
                    [20.0, 68.0, 40],
                    [21.0, -68.0, 35],
                ],
            }
            if "ovation" in u
            else [{"estimated_kp": None, "kp_index": 3.33, "time_tag": "2026-12-08T10:00:00Z"}]
        )
    )
    a1 = aurora_svc.get_aurora()
    assert a1.source_state == "LIVE"
    assert a1.kp_index == 3.33
    assert a1.total_points == 2
    a2 = aurora_svc.get_aurora()
    assert a2.source_state == "CACHED"


def test_eonet_newest_first_sort_antimeridian_polygon_and_cached_label() -> None:
    # Build 55 wildfire events with oldest first in input; newest 48 must survive truncation
    raw_events = []
    for idx in range(55):
        day = 1 + (idx % 28)
        month = 10 + (idx // 28)
        raw_events.append(
            {
                "id": f"EONET_{idx}",
                "title": f"Event {idx}",
                "categories": [{"id": "wildfires", "title": "Wildfires"}],
                "sources": [{"url": "javascript:alert(1)"}, {"url": "https://nasa.gov/ok"}],
                "link": "https://eonet.gsfc.nasa.gov/api/v3/events/ok",
                "geometry": [
                    {
                        "date": f"2026-{month:02d}-{day:02d}T00:00:00Z",
                        "type": "Polygon",
                        "coordinates": [
                            [[179.0, 10.0], [-179.0, 10.0], [-179.0, 12.0], [179.0, 12.0]]
                        ],
                        "magnitudeValue": float(idx),
                        "magnitudeUnit": "acres",
                    }
                ],
            }
        )
    svc = NasaEonetService(fetcher=lambda _u: {"events": raw_events})
    snap1 = svc.get_events()
    assert snap1.source_state == "LIVE"
    assert snap1.total_events == 48
    # Newest event (EONET_54) must be kept first, not truncated away
    assert snap1.events[0].event_id == "EONET_54"
    # Antimeridian polygon centroid must be near +/-180 deg, not 0 deg
    assert abs(snap1.events[0].longitude) > 175.0
    # Malicious javascript: URL skipped in favor of https://nasa.gov/ok
    assert snap1.events[0].source_url == "https://nasa.gov/ok"
    snap2 = svc.get_events()
    assert snap2.source_state == "CACHED"


def test_gdacs_sorts_before_truncating_and_downsamples_uniformly() -> None:
    pts = [CoordinatePoint(float(i), float(i)) for i in range(70)]
    sampled = _downsample_points(pts, 48)
    assert len(sampled) == 48
    assert sampled[0] == pts[0]
    assert sampled[-1] == pts[-1]

    # 50 Green Floods followed by 1 Red Tropical Cyclone: Red TC MUST NOT be dropped!
    features = [
        {
            "geometry": {"type": "Point", "coordinates": [10.0, 10.0]},
            "properties": {
                "eventtype": "FL",
                "eventid": i + 1,
                "alertlevel": "Green",
                "alertscore": 0.5,
                "name": f"Flood {i}",
            },
        }
        for i in range(50)
    ]
    features.append(
        {
            "geometry": {"type": "Point", "coordinates": [135.0, 20.0]},
            "properties": {
                "eventtype": "TC",
                "eventid": 999,
                "episodeid": 1,
                "alertlevel": "Red",
                "alertscore": 3.0,
                "name": "Super Typhoon Test",
                "url": {"report": "javascript:alert(1)"},
            },
        }
    )

    def _fake_fetch(url: str, params: dict[str, object] | None) -> dict[str, object]:
        if url == GDACS_EVENTS_URL:
            return {"features": features}
        return {"features": []}

    svc = GdacsHazardService(fetch_json=_fake_fetch)
    snap = svc.get_active_hazards()
    assert snap.events[0].event_id == 999
    assert snap.events[0].event_type == "TC"
    assert snap.events[0].report_url is None


def test_celestrak_rejects_debris_and_handles_horizon_end_passes() -> None:
    assert _match_satellite("NOAA 19 DEB") is None
    assert _match_satellite("FY-3D R/B") is None
    assert _match_satellite("CSS (TIANHE)") is not None

    now = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
    gp_entries = [
        {
            "NORAD_CAT_ID": 48274,
            "OBJECT_NAME": "CSS (TIANHE)",
            "EPOCH": "2026-12-08T12:00:00Z",
            "MEAN_MOTION": 15.58,
            "ECCENTRICITY": 0.0005,
            "INCLINATION": 41.47,
            "RA_OF_ASC_NODE": 120.0,
            "ARG_OF_PERICENTER": 45.0,
            "MEAN_ANOMALY": 10.0,
        },
        {
            "NORAD_CAT_ID": 99999,
            "OBJECT_NAME": "ISS (ZARYA)",
            "EPOCH": "2026-12-08T12:00:00Z",
            "MEAN_MOTION": float("inf"),
            "ECCENTRICITY": 0.0001,
            "INCLINATION": 51.6,
            "RA_OF_ASC_NODE": 0.0,
            "ARG_OF_PERICENTER": 0.0,
            "MEAN_ANOMALY": 0.0,
        },
    ]
    svc = CelesTrakSatelliteService(fetch_gp_list=lambda _u: gp_entries, now_fn=lambda: now)
    sats = svc.get_satellites()
    assert sats.total_satellites == 1
    assert sats.satellites[0].norad_id == 48274

    passes = svc.predict_passes(latitude=31.23, longitude=121.47, hours=99, min_elevation_deg=10.0)
    assert passes.horizon_hours == 48  # clamped cleanly


def test_weather_field_zero_coords_negative_utc_and_marine_unavailable() -> None:
    assert _as_iso_utc("2026-12-08T10:00:00-05:00") == "2026-12-08T15:00:00Z"

    def _fetcher(url: str) -> object:
        if "marine-api" in url:
            from oceanscope_api.core.errors import SourceDataUnavailableError

            raise SourceDataUnavailableError("marine outage")
        return {
            "latitude": 0.0,
            "longitude": 0.0,
            "hourly": {
                "time": ["2026-12-08T10:00"],
                "wind_speed_10m": [12.0],
                "wind_direction_10m": [180.0],
            },
        }

    svc = MarineWeatherFieldService(fetcher=_fetcher)
    pt = svc.get_point_weather(latitude=0.0, longitude=0.0)
    assert pt.grid_latitude == 0.0
    assert pt.grid_longitude == 0.0
    assert pt.marine_coverage == "DATA UNAVAILABLE"
    pt2 = svc.get_point_weather(latitude=0.0, longitude=0.0)
    assert pt2.source_state == "CACHED"


def test_history_tz_validation_and_csv_overflow_and_fintraffic_sentinels(tmp_path: Path) -> None:
    with pytest.raises(InvalidQueryError, match="UTC/timezone"):
        _validate_filter(HistoryAnalyticsFilter(start_at=datetime(2026, 1, 1, 0, 0)))

    # CSV overflow row in MarineCadastre should not raise TypeError on None key
    csv_raw = (
        b"MMSI,BaseDateTime,LAT,LON,SOG,COG,Heading,VesselName,IMO,CallSign,"
        b"VesselType,Status,Length,Width,Draft,Cargo\n"
        b"123456789,2024-01-14T00:10:00,29.0,-90.0,10.0,90.0,90,TEST,IMO1234567,"
        b"CALL1,70,0,100,20,6.5,70,EXTRA_COL\n"
    )
    csv_path = tmp_path / "overflow.csv.zst"
    csv_path.write_bytes(zstandard.ZstdCompressor().compress(csv_raw))
    archive = FetchedHistoricalAisArchive(
        source=MARINE_CADASTRE_SOURCE,
        request=HistoricalAisRequest(
            archive_date=datetime(2024, 1, 14, tzinfo=UTC).date(),
            min_longitude=-91,
            min_latitude=28,
            max_longitude=-89,
            max_latitude=30,
            start_at=datetime(2024, 1, 14, 0, tzinfo=UTC),
            end_at=datetime(2024, 1, 14, 1, tzinfo=UTC),
            record_limit=10,
        ),
        data_version="test-v1",
        schema_version="v1",
        source_url="https://example.test/h.csv",
        archive_path=csv_path,
        checksum_sha256="0" * 64,
        size_bytes=csv_path.stat().st_size,
        retrieved_at=datetime(2026, 12, 8, tzinfo=UTC),
    )
    parsed_hist = MarineCadastreCsvParser().parse(archive)
    assert len(parsed_hist.records) == 1

    # WPI CSV overflow + duplicate key dedup
    wpi_raw = (
        "portNumber,portName,countryCode,latitude,longitude,unloCode\n"
        '1,Alpha,US,"29°00\'00""N","090°00\'00""W",USALP\n'
        '1,Alpha Dup,US,"29°00\'00""N","090°00\'00""W",USALP\n'
        '2,Overflow,US,"29°00\'00""N","090°00\'00""W",USOVF,EXTRA\n'
    ).encode()
    wpi_res = WorldPortIndexParser().parse(
        FetchedPortDataset(
            source=WPI_SOURCE,
            data_version="v1",
            schema_version="v1",
            source_url="https://example.test/wpi.csv",
            filename="wpi.csv",
            content_type="text/csv",
            content=wpi_raw,
            checksum_sha256=hashlib.sha256(wpi_raw).hexdigest(),
            retrieved_at=datetime(2026, 12, 8, tzinfo=UTC),
            published_at=None,
        )
    )
    assert len(wpi_res.records) == 1
    assert wpi_res.quality_counts.get("duplicate") == 1
    assert wpi_res.quality_counts.get("provider_revision") == 1

    # Fintraffic sentinel filtering (sog=102.3, cog=360.0 -> None)
    def _ft_fetch(url: str) -> object:
        if url == FINTRAFFIC_LOCATIONS_URL:
            return {
                "features": [
                    {
                        "geometry": {"coordinates": [24.9, 60.1]},
                        "properties": {
                            "mmsi": 230000111,
                            "sog": 102.3,
                            "cog": 360.0,
                            "heading": 511,
                            "timestampExternal": 1765188000000,
                        },
                    }
                ]
            }
        if url == FINTRAFFIC_VESSELS_URL:
            return [{"mmsi": 230000111, "name": "TEST SHIP"}]
        if url == FINTRAFFIC_PORT_CALLS_URL:
            return {"portCalls": []}
        return {}

    ft_snap = FintrafficAisService(fetch_json=_ft_fetch).get_snapshot()
    assert ft_snap.vessels[0].sog_kn is None
    assert ft_snap.vessels[0].cog_deg is None
    assert ft_snap.vessels[0].heading_deg is None

    # Baltic -> New York must NOT detour to Cape St. Vincent (36.5, -9.5)
    leg = _sea_leg_waypoints(60.15, 24.95, 40.68, -74.04)
    assert (36.50, -9.50) not in leg

    # Aviation seen_pos=0.0 preserved & cached routes do not waste budget
    av_svc = AviationFlightService(
        hubs=(AviationHubSector("lon", "London", "Europe", 51.5, -0.45, 250),),
        fetch_json=lambda u: (
            {
                "ac": [
                    {
                        "hex": "abc123",
                        "flight": "BAW117 ",
                        "lat": 51.5,
                        "lon": -0.4,
                        "alt_baro": 35000,
                        "seen_pos": 0.0,
                        "seen": 9.5,
                    }
                ]
            }
            if "adsb.lol" in u
            else None
        ),
    )
    av_snap = av_svc.get_live_flights()
    assert av_snap.flights[0].seen_seconds == 0.0

    # Freshness never promotes DELAYED run to LIVE
    now = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
    run = IngestionRunSnapshot(
        id=uuid4(),
        source_version_id=None,
        status="succeeded",
        source_state=SourceState.DELAYED.value,
        cache_age_seconds=None,
        started_at=now - timedelta(seconds=10),
        finished_at=now - timedelta(seconds=5),
        records_received=1,
        records_accepted=1,
        records_rejected=0,
    )
    ver = SourceVersionSnapshot(
        id=uuid4(),
        data_version="v1",
        schema_version="v1",
        source_url="https://example.test",
        published_at=now - timedelta(seconds=10),
        retrieved_at=now - timedelta(seconds=10),
    )
    eval_res = evaluate_freshness(
        policy=policy_for("usgs-earthquakes"),
        latest_run=run,
        usable_run=run,
        usable_version=ver,
        now=now,
    )
    assert eval_res.state == "DELAYED"
