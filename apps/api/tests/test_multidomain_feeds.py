"""TEST DATA fixtures and unit tests for isolated aviation, GDACS hazards, Fintraffic AIS,
and reference global maritime corridors (no live network calls)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient

from oceanscope_api.api.routes.aviation import get_aviation_dependency
from oceanscope_api.api.routes.fintraffic import get_fintraffic_dependency
from oceanscope_api.api.routes.hazards import get_gdacs_dependency
from oceanscope_api.api.routes.ocean import get_weather_field_dependency
from oceanscope_api.aviation.service import AviationFlightService, AviationHubSector
from oceanscope_api.core.settings import Settings
from oceanscope_api.fintraffic.service import FintrafficAisService
from oceanscope_api.hazards.gdacs import GDACS_RSS_URL, GdacsHazardService
from oceanscope_api.main import create_app
from oceanscope_api.ocean.weather_field import (
    MarineWeatherFieldService,
    WeatherFieldSnapshot,
    WeatherFieldStation,
)


def _make_client() -> TestClient:
    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    return TestClient(app)


def test_aviation_live_flights_and_verified_route_enrichment() -> None:
    now = datetime(2026, 12, 8, 3, 0, tzinfo=UTC)

    def fake_fetch(url: str) -> dict[str, Any] | None:
        if "adsb.lol" in url:
            return {
                "ac": [
                    {
                        "hex": "896abc",
                        "flight": "UAE5V   ",
                        "r": "A6-EUX",
                        "t": "A388",
                        "lat": 26.2,
                        "lon": 54.1,
                        "alt_baro": 39000,
                        "gs": 585.0,
                        "track": 112.0,
                        "baro_rate": 0,
                        "seen_pos": 0.6,
                    },
                    {
                        "hex": "400111",
                        "flight": "TEST999",
                        "lat": 25.4,
                        "lon": 55.2,
                        "alt_baro": 28000,
                        "gs": 420.0,
                        "track": 240.0,
                    },
                    {
                        # Ground aircraft must be excluded from airborne flight layer
                        "hex": "400222",
                        "flight": "GND100",
                        "lat": 25.25,
                        "lon": 55.36,
                        "alt_baro": "ground",
                        "gs": 0.0,
                    },
                ]
            }
        if "adsbdb.com/v0/callsign/UAE5V" in url:
            return {
                "response": {
                    "flightroute": {
                        "callsign": "UAE5V",
                        "callsign_iata": "EK202",
                        "airline": {"name": "Emirates", "iata": "EK", "icao": "UAE"},
                        "origin": {
                            "iata_code": "JFK",
                            "icao_code": "KJFK",
                            "name": "John F Kennedy Intl",
                            "country_name": "United States",
                            "latitude": 40.6398,
                            "longitude": -73.7789,
                        },
                        "destination": {
                            "iata_code": "DXB",
                            "icao_code": "OMDB",
                            "name": "Dubai Intl",
                            "country_name": "United Arab Emirates",
                            "latitude": 25.2528,
                            "longitude": 55.3644,
                        },
                    }
                }
            }
        return None

    service = AviationFlightService(
        fetch_json=fake_fetch,
        hubs=(AviationHubSector("dubai", "Dubai", "Middle East", 25.25, 55.36),),
        now_fn=lambda: now,
    )
    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    app.dependency_overrides[get_aviation_dependency] = lambda: service
    client = TestClient(app)

    resp = client.get("/aviation/flights")
    assert resp.status_code == 200
    body = resp.json()
    assert body["source_state"] == "LIVE"
    assert body["total_aircraft"] == 2
    assert body["routed_count"] == 1
    assert body["flights"][0]["callsign"] == "UAE5V"
    assert body["flights"][0]["route"]["origin_iata"] == "JFK"
    assert body["flights"][0]["route"]["destination_iata"] == "DXB"
    # Second aircraft had no adsbdb route and must NOT fabricate one
    assert body["flights"][1]["callsign"] == "TEST999"
    assert body["flights"][1]["route"] is None

    # Subsequent call within TTL returns CACHED
    resp2 = client.get("/aviation/flights")
    assert resp2.status_code == 200
    assert resp2.json()["source_state"] == "CACHED"


def test_aviation_returns_503_when_upstream_fails_without_cache() -> None:
    def failing_fetch(_url: str) -> dict[str, Any] | None:
        raise RuntimeError("upstream unavailable")

    service = AviationFlightService(
        fetch_json=failing_fetch,
        hubs=(AviationHubSector("london", "London", "Europe", 51.47, -0.45),),
    )
    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    app.dependency_overrides[get_aviation_dependency] = lambda: service
    client = TestClient(app)

    resp = client.get("/aviation/flights")
    assert resp.status_code == 503


def test_gdacs_hazards_parses_tropical_cyclone_track_and_filters_green_wildfires() -> None:
    now = datetime(2026, 12, 8, 3, 0, tzinfo=UTC)

    def fake_fetch(url: str, params: dict[str, Any] | None) -> dict[str, Any] | None:
        if "EVENTS4APP" in url:
            return {
                "type": "FeatureCollection",
                "features": [
                    {
                        "type": "Feature",
                        "geometry": {"type": "Point", "coordinates": [82.3, -6.2]},
                        "properties": {
                            "eventtype": "TC",
                            "eventid": 1001353,
                            "episodeid": 23,
                            "name": "TEST DATA Tropical Cyclone BERTRAND-27",
                            "alertlevel": "Orange",
                            "alertscore": 2.0,
                            "country": "",
                            "fromdate": "2026-12-03T06:00:00",
                            "todate": "2026-12-08T00:00:00",
                            "severitydata": {
                                "severity": 242.8,
                                "severityunit": "km/h",
                                "severitytext": "Intense Tropical Cyclone (243 km/h)",
                            },
                            "url": {"report": "https://www.gdacs.org/report.aspx?eventid=1001353"},
                        },
                    },
                    {
                        # Green wildfire should be filtered out to prevent map clutter
                        "type": "Feature",
                        "geometry": {"type": "Point", "coordinates": [122.7, -17.5]},
                        "properties": {
                            "eventtype": "WF",
                            "eventid": 999,
                            "alertlevel": "Green",
                            "name": "Green bushfire",
                        },
                    },
                    {
                        # Earthquakes belong in authoritative USGS layer
                        "type": "Feature",
                        "geometry": {"type": "Point", "coordinates": [140.0, 35.0]},
                        "properties": {
                            "eventtype": "EQ",
                            "eventid": 888,
                            "alertlevel": "Green",
                            "name": "EQ duplicate",
                        },
                    },
                ],
            }
        if "getgeometry" in url and params and params.get("eventid") == 1001353:
            return {
                "type": "FeatureCollection",
                "features": [
                    {
                        "type": "Feature",
                        "geometry": {"type": "Point", "coordinates": [80.0, -7.0]},
                        "properties": {"Class": "Point_Centroid"},
                    },
                    {
                        "type": "Feature",
                        "geometry": {"type": "Point", "coordinates": [82.3, -6.2]},
                        "properties": {"Class": "Point_Centroid"},
                    },
                    {
                        "type": "Feature",
                        "geometry": {
                            "type": "Polygon",
                            "coordinates": [
                                [[81.0, -7.0], [83.0, -7.0], [83.0, -5.0], [81.0, -5.0]]
                            ],
                        },
                        "properties": {"Class": "Poly_Orange"},
                    },
                ],
            }
        return None

    service = GdacsHazardService(fetch_json=fake_fetch, now_fn=lambda: now)
    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    app.dependency_overrides[get_gdacs_dependency] = lambda: service
    client = TestClient(app)

    resp = client.get("/hazards/gdacs")
    assert resp.status_code == 200
    body = resp.json()
    assert body["source_state"] == "LIVE"
    assert body["cyclone_count"] == 1
    assert body["total_events"] == 1
    event = body["events"][0]
    assert event["event_type"] == "TC"
    assert event["alert_level"] == "Orange"
    assert len(event["track_points"]) == 2
    assert len(event["impact_polygon"]) == 4


def test_gdacs_falls_back_to_official_rss_when_primary_json_fails() -> None:
    now = datetime(2026, 12, 10, 15, 0, tzinfo=UTC)

    def failing_json(url: str, params: dict[str, Any] | None) -> dict[str, Any] | None:
        _ = (url, params)
        raise RuntimeError("GDACS primary EVENTS4APP timed out")

    rss_xml = b"""<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0"
     xmlns:gdacs="http://www.gdacs.org"
     xmlns:georss="http://www.georss.org/georss"
     xmlns:geo="http://www.w3.org/2003/01/geo/wgs84_pos#">
  <channel>
    <title>TEST DATA GDACS RSS</title>
    <item>
      <title>Green flood alert in Indonesia</title>
      <description>TEST DATA flood in Indonesia.</description>
      <link>http://www.gdacs.org/report.aspx?eventtype=FL&amp;eventid=1104310</link>
      <gdacs:temporary>false</gdacs:temporary>
      <gdacs:eventtype>FL</gdacs:eventtype>
      <gdacs:eventid>1104310</gdacs:eventid>
      <gdacs:episodeid>1</gdacs:episodeid>
      <gdacs:eventname></gdacs:eventname>
      <gdacs:alertlevel>Green</gdacs:alertlevel>
      <gdacs:alertscore>1</gdacs:alertscore>
      <gdacs:country>Indonesia</gdacs:country>
      <gdacs:fromdate>Mon, 07 Dec 2026 01:00:00 GMT</gdacs:fromdate>
      <gdacs:todate>Wed, 09 Dec 2026 01:00:00 GMT</gdacs:todate>
      <geo:Point><geo:lat>-4.5702</geo:lat><geo:long>103.9250</geo:long></geo:Point>
      <gdacs:severity unit="" value="0">Magnitude 0</gdacs:severity>
    </item>
    <item>
      <title>Green notification for tropical cyclone KAANI-26</title>
      <description>TEST DATA Tropical Storm KAANI-26.</description>
      <link>http://www.gdacs.org/report.aspx?eventtype=TC&amp;eventid=1001355</link>
      <gdacs:temporary>false</gdacs:temporary>
      <gdacs:eventtype>TC</gdacs:eventtype>
      <gdacs:eventid>1001355</gdacs:eventid>
      <gdacs:episodeid>5</gdacs:episodeid>
      <gdacs:eventname>KAANI-26</gdacs:eventname>
      <gdacs:alertlevel>Orange</gdacs:alertlevel>
      <gdacs:alertscore>2.0</gdacs:alertscore>
      <gdacs:country></gdacs:country>
      <gdacs:fromdate>Tue, 08 Dec 2026 00:00:00 GMT</gdacs:fromdate>
      <gdacs:todate>Wed, 09 Dec 2026 06:00:00 GMT</gdacs:todate>
      <georss:point>1.4 78.9</georss:point>
      <gdacs:severity unit="km/h" value="120.3696">Tropical Storm (120 km/h)</gdacs:severity>
    </item>
    <item>
      <title>Green wildfire skipped</title>
      <gdacs:eventtype>WF</gdacs:eventtype>
      <gdacs:eventid>1034334</gdacs:eventid>
      <gdacs:alertlevel>Green</gdacs:alertlevel>
      <georss:point>-24.6 138.1</georss:point>
    </item>
    <item>
      <title>Earthquake skipped</title>
      <gdacs:eventtype>EQ</gdacs:eventtype>
      <gdacs:eventid>1581813</gdacs:eventid>
      <gdacs:alertlevel>Red</gdacs:alertlevel>
      <georss:point>-48.8 123.7</georss:point>
    </item>
    <item>
      <title>Temporary flood skipped</title>
      <gdacs:temporary>true</gdacs:temporary>
      <gdacs:eventtype>FL</gdacs:eventtype>
      <gdacs:eventid>1109999</gdacs:eventid>
      <gdacs:alertlevel>Red</gdacs:alertlevel>
      <georss:point>10.0 100.0</georss:point>
    </item>
  </channel>
</rss>
"""

    service = GdacsHazardService(
        fetch_json=failing_json,
        fetch_xml=lambda url: rss_xml if url == GDACS_RSS_URL else None,
        now_fn=lambda: now,
    )
    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    app.dependency_overrides[get_gdacs_dependency] = lambda: service
    client = TestClient(app)

    resp = client.get("/hazards/gdacs")
    assert resp.status_code == 200
    body = resp.json()
    assert body["source_state"] == "LIVE"
    assert body["source_urls"][0] == GDACS_RSS_URL
    assert body["total_events"] == 2
    assert body["cyclone_count"] == 1
    first = body["events"][0]
    assert first["event_uid"] == "gdacs:TC:1001355"
    assert first["name"] == "Tropical Cyclone KAANI-26"
    assert first["alert_level"] == "Orange"
    assert first["latitude"] == 1.4
    assert first["longitude"] == 78.9
    assert first["from_date"] == "2026-12-08T00:00:00"
    assert first["to_date"] == "2026-12-09T06:00:00"
    assert first["severity_value"] == 120.3696
    assert first["severity_unit"] == "km/h"
    assert first["report_url"] == "https://www.gdacs.org/report.aspx?eventtype=TC&eventid=1001355"
    second = body["events"][1]
    assert second["event_uid"] == "gdacs:FL:1104310"
    assert second["latitude"] == -4.5702
    assert second["longitude"] == 103.925


def test_gdacs_rss_fallback_rejects_xml_dtd_entities() -> None:
    now = datetime(2026, 12, 10, 15, 0, tzinfo=UTC)

    def failing_json(url: str, params: dict[str, Any] | None) -> dict[str, Any] | None:
        _ = (url, params)
        raise RuntimeError("timeout")

    malicious_xml = (
        b'<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY xxe "forbidden">]>'
        b"<rss><channel></channel></rss>"
    )
    service = GdacsHazardService(
        fetch_json=failing_json,
        fetch_xml=lambda _url: malicious_xml,
        now_fn=lambda: now,
    )
    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    app.dependency_overrides[get_gdacs_dependency] = lambda: service
    client = TestClient(app)

    resp = client.get("/hazards/gdacs")
    assert resp.status_code == 503


def test_fintraffic_live_ais_joins_vessels_and_port_calls() -> None:
    clock = [datetime(2026, 12, 8, 3, 0, tzinfo=UTC)]

    def fake_fetch(url: str) -> Any:
        if "ais/v1/locations" in url:
            return {
                "type": "FeatureCollection",
                "dataUpdatedTime": "2026-12-08T03:00:00Z",
                "features": [
                    {
                        "mmsi": 230700000,
                        "type": "Feature",
                        "geometry": {"type": "Point", "coordinates": [24.95, 60.15]},
                        "properties": {
                            "mmsi": 230700000,
                            "sog": 14.2,
                            "cog": 88.5,
                            "heading": 89,
                            "navStat": 0,
                            "timestampExternal": 1796698800000,
                        },
                    },
                    {
                        "mmsi": 230700001,
                        "type": "Feature",
                        "geometry": {"type": "Point", "coordinates": [22.10, 60.40]},
                        "properties": {
                            "mmsi": 230700001,
                            "sog": 0.0,
                            "cog": 0.0,
                            "heading": 511,
                            "navStat": 5,
                            "timestampExternal": 1796698700000,
                        },
                    },
                ],
            }
        if "ais/v1/vessels" in url:
            return [
                {
                    "mmsi": 230700000,
                    "name": "TEST DATA FINNECO III",
                    "imo": 9856854,
                    "callSign": "OJXX",
                    "shipType": 70,
                    "destination": "FIHEL",
                    "draught": 68,
                }
            ]
        if "port-call/v1/port-calls" in url:
            return {
                "portCalls": [
                    {
                        "portCallId": 3388528,
                        "portCallTimestamp": "2026-12-08T02:30:00Z",
                        "portToVisit": "FIHEL",
                        "prevPort": "BEANR",
                        "nextPort": "FIHKO",
                        "vesselName": "TEST DATA FINNECO III",
                        "mmsi": 230700000,
                        "imoLloyds": 9856854,
                        "nationality": "FI",
                        "arrivalWithCargo": True,
                    }
                ]
            }
        return {}

    service = FintrafficAisService(fetch_json=fake_fetch, now_fn=lambda: clock[0])
    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    app.dependency_overrides[get_fintraffic_dependency] = lambda: service
    client = TestClient(app)

    resp = client.get("/ais/fintraffic?limit=10")
    assert resp.status_code == 200
    body = resp.json()
    assert body["source_state"] == "LIVE"
    assert body["total_live_vessels"] == 2
    assert body["returned_vessels"] == 2
    assert body["total_port_calls"] == 1
    assert body["vessels"][0]["mmsi"] == "230700000"
    assert body["vessels"][0]["name"] == "TEST DATA FINNECO III"
    assert body["vessels"][0]["ship_type_label"] == "Cargo"
    assert body["vessels"][0]["draught_m"] == 6.8
    # Heading 511 is AIS "not available" and must normalize to None
    assert body["vessels"][1]["heading_deg"] is None
    assert body["port_calls"][0]["port_to_visit"] == "FIHEL"

    # Cached response within 60s TTL
    clock[0] = clock[0] + timedelta(seconds=20)
    resp2 = client.get("/ais/fintraffic?limit=1")
    assert resp2.status_code == 200
    assert resp2.json()["source_state"] == "CACHED"
    assert resp2.json()["returned_vessels"] == 1


def test_maritime_corridors_enriches_with_open_meteo_sea_state() -> None:
    now = datetime(2026, 12, 8, 3, 0, tzinfo=UTC)

    class StubWeatherService(MarineWeatherFieldService):
        def get_weather_field(self, *, force_refresh: bool = False) -> WeatherFieldSnapshot:
            _ = force_refresh
            return WeatherFieldSnapshot(
                generated_at=now,
                retrieved_at=now,
                content_label="MODEL DATA",
                source_state="LIVE",
                cache_age_seconds=0,
                attribution_text="TEST DATA",
                warning="TEST DATA",
                source_urls=("https://api.open-meteo.com/v1/forecast",),
                stations=(
                    WeatherFieldStation(
                        station_id="malacca-strait",
                        name="马六甲海峡",
                        region="东南亚航道",
                        latitude=2.8,
                        longitude=100.8,
                        grid_latitude=2.8,
                        grid_longitude=100.8,
                        observed_at="2026-12-08T03:00",
                        wind_speed_kn=14.5,
                        wind_direction_deg=220.0,
                        wind_gusts_kn=19.0,
                        pressure_hpa=1010.0,
                        air_temperature_c=29.1,
                        wave_height_m=1.4,
                        wave_direction_deg=215.0,
                        wave_period_s=6.5,
                        sea_surface_temperature_c=29.6,
                        ocean_current_velocity_kmh=1.8,
                        ocean_current_direction_deg=305.0,
                    ),
                ),
            )

    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    app.dependency_overrides[get_weather_field_dependency] = lambda: StubWeatherService()
    client = TestClient(app)

    resp = client.get("/ocean/maritime-corridors")
    assert resp.status_code == 200
    body = resp.json()
    assert body["content_label"] == "DERIVED"
    assert body["corridor_kind"] == "REFERENCE MARITIME CORRIDOR"
    assert body["weather_source_state"] == "LIVE"
    assert body["total_corridors"] == 10
    suez = next(c for c in body["corridors"] if c["corridor_id"] == "asia-europe-suez")
    assert suez["origin_locode"] == "SGSIN"
    assert suez["destination_locode"] == "NLRTM"
    assert suez["distance_nm"] > 7000
    assert suez["nearest_station_name"] == "马六甲海峡"
    assert suez["wave_height_m"] == 1.4
