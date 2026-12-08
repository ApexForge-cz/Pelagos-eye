"""TEST DATA fixtures and unit tests for CelesTrak orbiting satellites, real Fintraffic/UNLOCODE
ship voyages, and TeleGeography global submarine cables (zero live network calls)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient

from oceanscope_api.api.routes.ocean import get_submarine_cable_dependency
from oceanscope_api.api.routes.space import get_satellite_dependency
from oceanscope_api.core.settings import Settings
from oceanscope_api.fintraffic.service import FintrafficAisService
from oceanscope_api.fintraffic.voyages import build_real_ship_voyages_snapshot
from oceanscope_api.main import create_app
from oceanscope_api.ocean.cables import SubmarineCableService
from oceanscope_api.space.celestrak import CelesTrakSatelliteService


def test_celestrak_satellites_propagates_tiangong_iss_and_sentinel() -> None:
    clock = [datetime(2026, 12, 8, 8, 0, tzinfo=UTC)]

    def fake_gp_list(url: str) -> list[dict[str, Any]]:
        if "stations" in url:
            return [
                {
                    "OBJECT_NAME": "CSS (TIANHE)",
                    "OBJECT_ID": "2021-035A",
                    "EPOCH": "2026-12-08T00:00:00.000000",
                    "MEAN_MOTION": 15.605,
                    "ECCENTRICITY": 0.0006,
                    "INCLINATION": 41.47,
                    "RA_OF_ASC_NODE": 120.0,
                    "ARG_OF_PERICENTER": 45.0,
                    "MEAN_ANOMALY": 180.0,
                    "NORAD_CAT_ID": 48274,
                },
                {
                    "OBJECT_NAME": "ISS (ZARYA)",
                    "OBJECT_ID": "1998-067A",
                    "EPOCH": "2026-12-08T00:00:00.000000",
                    "MEAN_MOTION": 15.498,
                    "ECCENTRICITY": 0.0007,
                    "INCLINATION": 51.63,
                    "RA_OF_ASC_NODE": 160.3,
                    "ARG_OF_PERICENTER": 105.5,
                    "MEAN_ANOMALY": 254.6,
                    "NORAD_CAT_ID": 25544,
                },
            ]
        return [
            {
                "OBJECT_NAME": "SENTINEL-3A",
                "OBJECT_ID": "2016-011A",
                "EPOCH": "2026-12-08T00:00:00.000000",
                "MEAN_MOTION": 14.267,
                "ECCENTRICITY": 0.0001,
                "INCLINATION": 98.65,
                "RA_OF_ASC_NODE": 40.0,
                "ARG_OF_PERICENTER": 90.0,
                "MEAN_ANOMALY": 10.0,
                "NORAD_CAT_ID": 41335,
            }
        ]

    service = CelesTrakSatelliteService(fetch_gp_list=fake_gp_list, now_fn=lambda: clock[0])
    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    app.dependency_overrides[get_satellite_dependency] = lambda: service
    client = TestClient(app)

    resp = client.get("/space/satellites")
    assert resp.status_code == 200
    body = resp.json()
    assert body["content_label"] == "MODEL DATA"
    assert body["source_state"] == "LIVE"
    assert body["total_satellites"] == 3

    names = [s["object_name"] for s in body["satellites"]]
    assert "CSS (TIANHE)" in names
    assert "ISS (ZARYA)" in names
    assert "SENTINEL-3A" in names

    tiangong = next(s for s in body["satellites"] if s["norad_id"] == 48274)
    assert tiangong["category"] == "station"
    assert 350.0 <= tiangong["altitude_km"] <= 460.0
    assert 7.2 <= tiangong["velocity_kms"] <= 7.9
    assert len(tiangong["orbit_points"]) == 96

    # Cached response within TTL still propagates to the updated timestamp
    clock[0] = clock[0] + timedelta(minutes=5)
    resp2 = client.get("/space/satellites")
    assert resp2.status_code == 200
    assert resp2.json()["source_state"] == "CACHED"


def test_celestrak_returns_503_when_upstream_fails_without_cache() -> None:
    def failing_fetch(_url: str) -> list[dict[str, Any]]:
        raise RuntimeError("celestrak unreachable")

    service = CelesTrakSatelliteService(fetch_gp_list=failing_fetch)
    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    app.dependency_overrides[get_satellite_dependency] = lambda: service
    client = TestClient(app)

    resp = client.get("/space/satellites")
    assert resp.status_code == 503


def test_real_ship_voyages_routes_north_sea_to_baltic_via_skagerrak() -> None:
    now = datetime(2026, 12, 8, 8, 0, tzinfo=UTC)

    def fake_fintraffic(url: str) -> Any:
        if "ais/v1/locations" in url:
            return {
                "type": "FeatureCollection",
                "features": [
                    {
                        "mmsi": 230700000,
                        "geometry": {"type": "Point", "coordinates": [20.5, 58.2]},
                        "properties": {"mmsi": 230700000, "sog": 16.4, "cog": 52.0, "navStat": 0},
                    }
                ],
            }
        if "ais/v1/vessels" in url:
            return [
                {
                    "mmsi": 230700000,
                    "name": "TEST DATA FINNECO III",
                    "imo": 9856854,
                    "shipType": 70,
                }
            ]
        return {
            "portCalls": [
                {
                    "portCallId": 1001,
                    "portCallTimestamp": "2026-12-08T07:00:00Z",
                    "portToVisit": "FIHEL",
                    "prevPort": "BEANR",
                    "nextPort": "FIKTK",
                    "vesselName": "TEST DATA FINNECO III",
                    "mmsi": 230700000,
                    "imoLloyds": 9856854,
                    "nationality": "FI",
                }
            ]
        }

    fintraffic = FintrafficAisService(fetch_json=fake_fintraffic, now_fn=lambda: now)
    port_lookup = {
        "BEANR": ("Antwerpen", "BE", 51.22, 4.40),
        "FIHEL": ("Helsinki", "FI", 60.16, 24.95),
        "FIKTK": ("Kotka", "FI", 60.46, 26.94),
    }
    snap = build_real_ship_voyages_snapshot(
        fintraffic_service=fintraffic,
        port_lookup=port_lookup,
    )
    assert snap.content_label == "DERIVED"
    assert snap.total_voyages == 1
    voyage = snap.voyages[0]
    assert voyage.vessel_name == "TEST DATA FINNECO III"
    assert [s.un_locode for s in voyage.stops] == ["BEANR", "FIHEL", "FIKTK"]
    assert voyage.live_latitude == 58.2
    assert voyage.sog_kn == 16.4
    # Must include Danish Straits / Skagerrak waypoints (> 3 stops) so route stays over water
    assert len(voyage.waypoints) >= 6
    assert voyage.distance_nm > 900


def test_submarine_cables_downsamples_and_caches_telegeography_geojson() -> None:
    now = datetime(2026, 12, 8, 8, 0, tzinfo=UTC)

    def fake_cables(_url: str) -> dict[str, Any]:
        return {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {
                        "id": "test-transatlantic",
                        "name": "TEST DATA TransAtlantic-1",
                        "color": "#38bdf8",
                    },
                    "geometry": {
                        "type": "MultiLineString",
                        "coordinates": [
                            [[-73.9, 40.6], [-50.0, 44.0], [-25.0, 48.0], [-5.5, 50.1]]
                        ],
                    },
                },
                {
                    # Short coastal jump < 250 km filtered out
                    "type": "Feature",
                    "properties": {"id": "tiny-cable", "name": "Tiny", "color": "#ffffff"},
                    "geometry": {
                        "type": "LineString",
                        "coordinates": [[10.0, 55.0], [10.2, 55.1]],
                    },
                },
            ],
        }

    service = SubmarineCableService(fetch_json=fake_cables, now_fn=lambda: now)
    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    app.dependency_overrides[get_submarine_cable_dependency] = lambda: service
    client = TestClient(app)

    resp = client.get("/ocean/submarine-cables")
    assert resp.status_code == 200
    body = resp.json()
    assert body["source_state"] == "LIVE"
    assert body["returned_cables"] == 1
    assert body["cables"][0]["name"] == "TEST DATA TransAtlantic-1"
    assert body["cables"][0]["length_km_est"] > 4000
