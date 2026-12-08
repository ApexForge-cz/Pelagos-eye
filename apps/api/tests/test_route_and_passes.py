from __future__ import annotations

from datetime import UTC, datetime

from fastapi.testclient import TestClient

from oceanscope_api.api.routes.ocean import (
    get_eonet_for_route,
    get_submarine_cable_dependency,
)
from oceanscope_api.api.routes.space import get_satellite_dependency
from oceanscope_api.hazards.eonet import NasaEonetService
from oceanscope_api.main import app
from oceanscope_api.ocean.cables import SubmarineCableService
from oceanscope_api.ocean.weather_field import (
    MarineWeatherFieldService,
    get_weather_field_service,
)
from oceanscope_api.space.celestrak import CELESTRAK_STATIONS_URL, CelesTrakSatelliteService


def test_satellite_passes_endpoint_predicts_tiangong_passes_over_shanghai() -> None:
    """TEST DATA GP elements predict multiple overhead passes above 10 deg over Shanghai in 24h."""
    fixed_now = datetime(2026, 12, 8, 9, 0, 0, tzinfo=UTC)

    def fake_gp(url: str) -> list[dict[str, object]]:
        if url == CELESTRAK_STATIONS_URL:
            return [
                {
                    "OBJECT_NAME": "CSS (TIANHE)",
                    "OBJECT_ID": "2021-035A",
                    "EPOCH": "2026-12-08T00:00:00.000000",
                    "MEAN_MOTION": 15.58,
                    "ECCENTRICITY": 0.0005,
                    "INCLINATION": 41.47,
                    "RA_OF_ASC_NODE": 120.0,
                    "ARG_OF_PERICENTER": 45.0,
                    "MEAN_ANOMALY": 10.0,
                    "NORAD_CAT_ID": 48274,
                }
            ]
        return []

    service = CelesTrakSatelliteService(fetch_gp_list=fake_gp, now_fn=lambda: fixed_now)
    app.dependency_overrides[get_satellite_dependency] = lambda: service
    try:
        client = TestClient(app)
        resp = client.get("/space/passes?latitude=31.23&longitude=121.47&hours=24")
        assert resp.status_code == 200
        body = resp.json()
        assert body["content_label"] == "MODEL DATA"
        assert body["total_passes"] >= 1
        first = body["passes"][0]
        assert first["norad_id"] == 48274
        assert first["max_elevation_deg"] >= 10.0
        assert len(first["arc_points"]) >= 1
    finally:
        app.dependency_overrides.clear()


def test_route_plan_endpoint_computes_great_circle_distance_etas_and_enrichment() -> None:
    """TEST DATA fixtures verify Shanghai->Singapore distance, ETA math, and cable/hazard screen."""
    fake_cables = SubmarineCableService(
        fetch_json=lambda _u: {
            "features": [
                {
                    "properties": {"id": "apg", "name": "APG (TEST DATA)", "color": "#f97316"},
                    "geometry": {
                        "type": "MultiLineString",
                        "coordinates": [[[121.4, 31.2], [114.2, 22.2], [103.8, 1.3]]],
                    },
                }
            ]
        }
    )
    fake_eonet = NasaEonetService(
        fetcher=lambda _u: {
            "events": [
                {
                    "id": "EONET_STORM_1",
                    "title": "TEST DATA South China Sea Storm",
                    "categories": [{"id": "severeStorms", "title": "Severe Storms"}],
                    "geometry": [
                        {
                            "date": "2026-12-08T00:00:00Z",
                            "type": "Point",
                            "coordinates": [113.5, 16.5],
                        }
                    ],
                }
            ]
        }
    )
    # Force weather offline to confirm graceful degradation without fake values
    offline_weather = MarineWeatherFieldService(
        fetcher=lambda _u: (_ for _ in ()).throw(RuntimeError("offline"))
    )

    app.dependency_overrides[get_weather_field_service] = lambda: offline_weather
    app.dependency_overrides[get_submarine_cable_dependency] = lambda: fake_cables
    app.dependency_overrides[get_eonet_for_route] = lambda: fake_eonet
    try:
        client = TestClient(app)
        resp = client.get(
            "/ocean/route-plan?from_lat=31.23&from_lon=121.47&to_lat=1.26&to_lon=103.82"
            "&from_label=Shanghai&to_label=Singapore&speed_kn=18"
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["content_label"] == "DERIVED"
        assert body["weather_source_state"] == "OFFLINE"
        assert body["max_wind_kn"] is None
        assert 1950 <= body["distance_nm"] <= 2150
        assert len(body["waypoints"]) == 36
        assert len(body["eta_estimates"]) == 3
        assert "APG (TEST DATA)" in body["nearby_cable_names"]
        assert body["nearby_hazards"][0]["title"] == "TEST DATA South China Sea Storm"
    finally:
        app.dependency_overrides.clear()
