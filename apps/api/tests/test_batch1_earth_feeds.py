from __future__ import annotations

from fastapi.testclient import TestClient

from oceanscope_api.api.routes.hazards import get_eonet_dependency
from oceanscope_api.api.routes.ocean import get_ndbc_buoy_dependency
from oceanscope_api.api.routes.space import get_aurora_dependency
from oceanscope_api.hazards.eonet import NasaEonetService
from oceanscope_api.main import app
from oceanscope_api.ocean.buoys import NoaaNdbcBuoyService
from oceanscope_api.space.aurora import NOAA_AURORA_URL, NoaaAuroraService


def test_noaa_aurora_endpoint_converts_longitudes_and_kp_scale() -> None:
    """TEST DATA fixture verifies OVATION aurora parsing, WGS84 lon conversion, and Kp G-scale."""

    def fake_fetch(url: str) -> object:
        if url == NOAA_AURORA_URL:
            return {
                "Observation Time": "2026-12-08T09:00:00Z",
                "Forecast Time": "2026-12-08T09:45:00Z",
                "coordinates": [
                    [200, 68, 45],
                    [20, -66, 32],
                    [100, 10, 50],  # low-latitude ignored
                    [210, 70, 2],  # below threshold ignored
                ],
            }
        return [{"time_tag": "2026-12-08T09:00:00", "estimated_kp": 5.33, "kp_index": 5}]

    service = NoaaAuroraService(fetcher=fake_fetch)
    app.dependency_overrides[get_aurora_dependency] = lambda: service
    try:
        client = TestClient(app)
        resp = client.get("/space/aurora")
        assert resp.status_code == 200
        body = resp.json()
        assert body["content_label"] == "MODEL DATA"
        assert body["source_state"] == "LIVE"
        assert body["kp_index"] == 5.33
        assert body["storm_scale"] == "G1"
        assert body["max_probability_north"] == 45
        assert body["max_probability_south"] == 32
        assert body["total_points"] == 2
        north = next(p for p in body["points"] if p["latitude"] > 0)
        assert north["longitude"] == -160.0
    finally:
        app.dependency_overrides.clear()


def test_nasa_eonet_endpoint_prioritizes_icebergs_and_tracks() -> None:
    """TEST DATA fixture verifies NASA EONET parsing and maritime-relevant category ordering."""

    def fake_fetch(_url: str) -> dict[str, object]:
        return {
            "events": [
                {
                    "id": "EONET_WF_1",
                    "title": "TEST DATA Wildfire",
                    "link": "https://eonet.gsfc.nasa.gov/api/v3/events/EONET_WF_1",
                    "categories": [{"id": "wildfires", "title": "Wildfires"}],
                    "sources": [{"id": "InciWeb", "url": "https://example.test/wf"}],
                    "geometry": [
                        {
                            "date": "2026-12-07T00:00:00Z",
                            "type": "Point",
                            "coordinates": [-120.5, 38.2],
                        }
                    ],
                },
                {
                    "id": "EONET_ICE_1",
                    "title": "TEST DATA Iceberg A23a",
                    "link": "https://eonet.gsfc.nasa.gov/api/v3/events/EONET_ICE_1",
                    "categories": [{"id": "seaLakeIce", "title": "Sea and Lake Ice"}],
                    "sources": [{"id": "NIC", "url": "https://example.test/ice"}],
                    "geometry": [
                        {
                            "date": "2026-12-05T00:00:00Z",
                            "type": "Point",
                            "coordinates": [-45.0, -58.5],
                        },
                        {
                            "date": "2026-12-08T00:00:00Z",
                            "type": "Point",
                            "coordinates": [-43.2, -57.9],
                            "magnitudeValue": 3200.0,
                            "magnitudeUnit": "NM^2",
                        },
                    ],
                },
            ]
        }

    service = NasaEonetService(fetcher=fake_fetch)
    app.dependency_overrides[get_eonet_dependency] = lambda: service
    try:
        client = TestClient(app)
        resp = client.get("/hazards/eonet")
        assert resp.status_code == 200
        body = resp.json()
        assert body["total_events"] == 2
        assert body["iceberg_count"] == 1
        assert body["wildfire_count"] == 1
        assert body["events"][0]["event_id"] == "EONET_ICE_1"
        assert body["events"][0]["latitude"] == -57.9
        assert len(body["events"][0]["track_points"]) == 2
    finally:
        app.dependency_overrides.clear()


def test_noaa_ndbc_buoys_endpoint_parses_real_sensors_and_preserves_missing() -> None:
    """TEST DATA fixture verifies NDBC parsing, m/s to knots conversion, and MM -> null."""
    table = "\n".join(
        [
            "#STN LAT LON YYYY MM DD hh mm WDIR WSPD GST WVHT DPD APD MWD PRES PTDY ATMP WTMP",
            "#text deg deg yr mo day hr mn degT m/s m/s m sec sec degT hPa hPa degC degC",
            (
                "46001 56.304 -148.021 2026 12 08 08 40 "
                "270 10.0 13.0 3.2 11.0 8.0 265 1004.5 -1.2 4.1 6.8"
            ),
            "15001 -10.000 -10.000 2026 12 08 07 00 MM MM MM MM MM MM MM MM MM MM 25.2",
            "99999 0.000 0.000 2026 12 08 07 00 MM MM MM MM MM MM MM MM MM MM MM",
        ]
    )
    service = NoaaNdbcBuoyService(fetcher=lambda _u: table)
    app.dependency_overrides[get_ndbc_buoy_dependency] = lambda: service
    try:
        client = TestClient(app)
        resp = client.get("/ocean/buoys")
        assert resp.status_code == 200
        body = resp.json()
        assert body["source_state"] == "LIVE"
        assert body["returned_stations"] == 2
        first = body["buoys"][0]
        assert first["station_id"] == "46001"
        assert first["wave_height_m"] == 3.2
        assert first["wind_speed_kn"] == 19.4
        assert first["water_temp_c"] == 6.8
        second = body["buoys"][1]
        assert second["station_id"] == "15001"
        assert second["wave_height_m"] is None
        assert second["water_temp_c"] == 25.2
    finally:
        app.dependency_overrides.clear()


def test_batch1_endpoints_return_503_without_fake_fallback_when_upstream_fails() -> None:
    """Confirm fail-closed DATA UNAVAILABLE semantics on provider outage."""

    def boom(_url: str) -> object:
        raise RuntimeError("upstream down")

    app.dependency_overrides[get_aurora_dependency] = lambda: NoaaAuroraService(fetcher=boom)
    app.dependency_overrides[get_eonet_dependency] = lambda: NasaEonetService(
        fetcher=lambda _u: (_ for _ in ()).throw(RuntimeError("down"))
    )
    app.dependency_overrides[get_ndbc_buoy_dependency] = lambda: NoaaNdbcBuoyService(
        fetcher=lambda _u: (_ for _ in ()).throw(RuntimeError("down"))
    )
    try:
        client = TestClient(app)
        assert client.get("/space/aurora").status_code == 503
        assert client.get("/hazards/eonet").status_code == 503
        assert client.get("/ocean/buoys").status_code == 503
    finally:
        app.dependency_overrides.clear()
