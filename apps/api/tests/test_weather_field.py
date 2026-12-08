from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from oceanscope_api.api.routes.ocean import get_weather_field_dependency
from oceanscope_api.core.errors import SourceDataUnavailableError
from oceanscope_api.core.settings import Settings
from oceanscope_api.earthquakes.provider import (
    USGS_ALL_DAY_URL,
    USGS_ALL_HOUR_URL,
    UsgsEarthquakeProvider,
)
from oceanscope_api.main import create_app
from oceanscope_api.ocean.weather_field import (
    GLOBAL_GRID_LATS,
    GLOBAL_GRID_LONS,
    MARITIME_WEATHER_STATIONS,
    MarineWeatherFieldService,
)
from oceanscope_api.ports.download import DownloadResponse


def _mock_batch_fetcher(url: str) -> Any:
    """TEST DATA: deterministic Open-Meteo batch responses."""
    if "api.open-meteo.com/v1/forecast" in url:
        return [
            {
                "latitude": spec.latitude,
                "longitude": spec.longitude,
                "current": {
                    "time": "2026-12-07T16:00",
                    "wind_speed_10m": 14.5 + (idx % 5),
                    "wind_direction_10m": float((idx * 30) % 360),
                    "wind_gusts_kn": None,
                    "wind_gusts_10m": 19.2,
                    "pressure_msl": 1012.4,
                    "temperature_2m": 18.0,
                },
            }
            for idx, spec in enumerate(MARITIME_WEATHER_STATIONS)
        ]
    return [
        {
            "latitude": spec.latitude,
            "longitude": spec.longitude,
            "current": {
                "time": "2026-12-07T16:00",
                "wave_height": 1.35,
                "wave_direction": 215.0,
                "wave_period": 6.4,
                "sea_surface_temperature": 21.2,
                "ocean_current_velocity": 1.8,
                "ocean_current_direction": 95.0,
            },
        }
        for spec in MARITIME_WEATHER_STATIONS
    ]


def test_weather_field_returns_model_data_and_caches_within_ttl() -> None:
    calls: list[str] = []
    clock = [datetime(2026, 12, 7, 16, 0, tzinfo=UTC)]

    def fetcher(url: str) -> Any:
        calls.append(url)
        return _mock_batch_fetcher(url)

    service = MarineWeatherFieldService(fetcher=fetcher, now=lambda: clock[0])
    first = service.get_weather_field()
    assert first.content_label == "MODEL DATA"
    assert first.source_state == "LIVE"
    assert first.cache_age_seconds is None
    assert len(first.stations) == len(MARITIME_WEATHER_STATIONS)
    assert first.stations[0].wind_speed_kn == 14.5
    assert first.stations[0].wave_height_m == 1.35
    assert len(calls) == 2

    # Within 15 min TTL: served from cache without new upstream call, honestly labeled CACHED
    clock[0] += timedelta(minutes=5)
    second = service.get_weather_field()
    assert second.source_state == "CACHED"
    assert second.cache_age_seconds == 5 * 60
    assert len(calls) == 2


def test_weather_field_serves_labeled_cache_on_failure_and_fails_when_expired() -> None:
    clock = [datetime(2026, 12, 7, 16, 0, tzinfo=UTC)]
    should_fail = [False]

    def fetcher(url: str) -> Any:
        if should_fail[0]:
            raise SourceDataUnavailableError("upstream offline")
        return _mock_batch_fetcher(url)

    service = MarineWeatherFieldService(fetcher=fetcher, now=lambda: clock[0])
    service.get_weather_field()

    # Past 15m live TTL, within 60m cache TTL, upstream offline -> labeled CACHED
    should_fail[0] = True
    clock[0] += timedelta(minutes=25)
    cached = service.get_weather_field()
    assert cached.source_state == "CACHED"
    assert cached.cache_age_seconds == 25 * 60

    # Past 60m cache TTL -> honest SourceDataUnavailableError, never fake values
    clock[0] += timedelta(minutes=45)
    with pytest.raises(SourceDataUnavailableError):
        service.get_weather_field()


def test_point_weather_distinguishes_inland_no_coverage_from_sea() -> None:
    def fetcher(url: str) -> Any:
        if "api.open-meteo.com/v1/forecast" in url:
            return {
                "latitude": 40.0,
                "longitude": 116.0,
                "hourly": {
                    "time": ["2026-12-07T16:00", "2026-12-07T17:00"],
                    "wind_speed_10m": [8.4, 9.1],
                    "wind_direction_10m": [310.0, 315.0],
                    "wind_gusts_10m": [12.0, 13.0],
                    "pressure_msl": [1024.0, 1024.5],
                    "temperature_2m": [2.5, 2.0],
                },
            }
        # Inland point: marine fields are null (never zero-filled)
        return {
            "latitude": 40.0,
            "longitude": 116.0,
            "hourly": {
                "time": ["2026-12-07T16:00", "2026-12-07T17:00"],
                "wave_height": [None, None],
                "wave_direction": [None, None],
                "wave_period": [None, None],
                "sea_surface_temperature": [None, None],
                "ocean_current_velocity": [None, None],
                "ocean_current_direction": [None, None],
            },
        }

    service = MarineWeatherFieldService(fetcher=fetcher)
    point = service.get_point_weather(latitude=39.9, longitude=116.4)
    assert point.content_label == "MODEL DATA"
    assert point.marine_coverage == "NO COVERAGE"
    assert len(point.hours) == 2
    assert point.hours[0].wind_speed_kn == 8.4
    assert point.hours[0].wave_height_m is None


def test_weather_field_and_point_routes_wire_through_fastapi() -> None:
    app = create_app(settings=Settings(environment="test"))
    service = MarineWeatherFieldService(fetcher=_mock_batch_fetcher)
    app.dependency_overrides[get_weather_field_dependency] = lambda: service

    with TestClient(app) as client:
        response = client.get("/ocean/weather-field")
        assert response.status_code == 200
        body = response.json()
        assert body["content_label"] == "MODEL DATA"
        assert body["source_state"] == "LIVE"
        assert len(body["stations"]) == len(MARITIME_WEATHER_STATIONS)


def test_usgs_provider_selects_official_day_and_hour_feeds() -> None:
    seen_urls: list[str] = []

    class _StubDownloader:
        def get(self, url: str, *, max_bytes: int = 0) -> DownloadResponse:
            seen_urls.append(url)
            payload = (
                b'{"type":"FeatureCollection",'
                b'"metadata":{"generated":1765123200000,"api":"1.14.1","count":0},'
                b'"features":[]}'
            )
            return DownloadResponse(url=url, content=payload, content_type="application/json")

    stub: Any = _StubDownloader()
    day_feed = UsgsEarthquakeProvider(stub, feed="day").fetch()
    hour_feed = UsgsEarthquakeProvider(stub, feed="hour").fetch()

    assert seen_urls == [USGS_ALL_DAY_URL, USGS_ALL_HOUR_URL]
    assert day_feed.data_version.startswith("day:generated:")
    assert hour_feed.data_version.startswith("generated:")


def test_global_grid_returns_162_cells_and_caches_honestly() -> None:
    expected_count = len(GLOBAL_GRID_LATS) * len(GLOBAL_GRID_LONS)
    clock = [datetime(2026, 12, 8, 0, 0, tzinfo=UTC)]
    should_fail = [False]

    def fetcher(url: str) -> Any:
        if should_fail[0]:
            raise SourceDataUnavailableError("upstream offline")
        if "api.open-meteo.com/v1/forecast" in url:
            return [
                {
                    "current": {
                        "time": "2026-12-08T00:00",
                        "temperature_2m": 15.0 + (idx % 12),
                        "wind_speed_10m": 12.0 + (idx % 9),
                        "wind_direction_10m": float((idx * 25) % 360),
                        "pressure_msl": 1014.0,
                        "cloud_cover": 40.0,
                    }
                }
                for idx in range(expected_count)
            ]
        return [
            {
                "current": {
                    "time": "2026-12-08T00:00",
                    "wave_height": 1.6 if idx % 2 == 0 else None,
                    "wave_direction": 180.0 if idx % 2 == 0 else None,
                    "sea_surface_temperature": 19.5 if idx % 2 == 0 else None,
                    "ocean_current_velocity": 1.4 if idx % 2 == 0 else None,
                    "ocean_current_direction": 110.0 if idx % 2 == 0 else None,
                }
            }
            for idx in range(expected_count)
        ]

    service = MarineWeatherFieldService(fetcher=fetcher, now=lambda: clock[0])
    app = create_app(settings=Settings(environment="test"))
    app.dependency_overrides[get_weather_field_dependency] = lambda: service

    with TestClient(app) as client:
        res = client.get("/ocean/global-grid")
        assert res.status_code == 200
        body = res.json()
        assert body["content_label"] == "MODEL DATA"
        assert body["source_state"] == "LIVE"
        assert len(body["latitudes"]) == 9
        assert len(body["longitudes"]) == 18
        assert len(body["cells"]) == expected_count
        assert body["cells"][0]["ocean_current_velocity_kmh"] == 1.4
        assert body["cells"][1]["ocean_current_velocity_kmh"] is None

    # Past 20m live TTL, upstream fails -> labeled CACHED within 90m window
    should_fail[0] = True
    clock[0] += timedelta(minutes=30)
    cached = service.get_global_grid()
    assert cached.source_state == "CACHED"
    assert cached.cache_age_seconds == 30 * 60

    # Past 90m cache TTL -> honest 503 failure
    clock[0] += timedelta(minutes=70)
    with pytest.raises(SourceDataUnavailableError):
        service.get_global_grid()
