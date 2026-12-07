from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from oceanscope_api.api.routes.risk import get_risk_engine_service
from oceanscope_api.core.errors import InvalidQueryError, ResourceNotFoundError
from oceanscope_api.main import create_app
from oceanscope_api.risk.engine import (
    AisObservationRow,
    CreateGeofenceCommand,
    GeofenceSummary,
    MarinePointRow,
    ReviewStatus,
    RiskEngineService,
    SeismicPortMatch,
    StoredReviewState,
    circular_angle_delta_deg,
)

BASE = datetime(2026, 9, 20, 12, 0, tzinfo=UTC)
PORT_ID = UUID("00000000-0000-0000-0000-000000000201")


class StubRiskRepository:
    def __init__(self) -> None:
        self.reviews: dict[str, StoredReviewState] = {}
        self.geofences: dict[UUID, GeofenceSummary] = {}

    def find_seismic_port_matches(
        self, *, min_magnitude: float, radius_km: float, limit: int
    ) -> tuple[SeismicPortMatch, ...]:
        return (
            SeismicPortMatch(
                event_id="TEST-EQ-1",
                place="TEST DATA Offshore",
                magnitude=4.7,
                depth_km=12.0,
                tsunami=False,
                event_time=BASE,
                longitude=140.0,
                latitude=35.0,
                port_id=PORT_ID,
                port_name="TEST DATA Port",
                port_un_locode="JPTST",
                port_country_code="JP",
                distance_km=42.5,
            ),
        )

    def list_historical_ais_observations(self, *, limit: int) -> tuple[AisObservationRow, ...]:
        return (
            AisObservationRow(
                mmsi="366000001",
                vessel_name="TEST DATA VESSEL",
                observed_at=BASE,
                longitude=-90.0,
                latitude=29.0,
                sog_knots=20.5,
                cog_deg=355.0,
            ),
            AisObservationRow(
                mmsi="366000001",
                vessel_name="TEST DATA VESSEL",
                observed_at=BASE + timedelta(minutes=2),
                longitude=-89.95,
                latitude=29.02,
                sog_knots=12.0,
                cog_deg=90.0,  # circular turn = 95 deg
            ),
            AisObservationRow(
                mmsi="366000001",
                vessel_name="TEST DATA VESSEL",
                observed_at=BASE + timedelta(minutes=10),  # 480s gap
                longitude=-89.9,
                latitude=29.05,
                sog_knots=11.0,
                cog_deg=92.0,
            ),
        )

    def list_marine_advisory_points(
        self, *, min_wave_height_m: float, min_current_kmh: float, limit: int
    ) -> tuple[MarinePointRow, ...]:
        return (
            MarinePointRow(
                request_key="TEST-KEY-1",
                valid_at=BASE,
                grid_longitude=121.5,
                grid_latitude=31.2,
                model="best_match",
                wave_height_m=2.7,
                wave_period_s=8.5,
                ocean_current_velocity_kmh=1.4,
                sea_surface_temperature_c=24.1,
            ),
        )

    def get_reviews(self, indicator_ids: tuple[str, ...]) -> dict[str, StoredReviewState]:
        return {key: self.reviews[key] for key in indicator_ids if key in self.reviews}

    def upsert_review(
        self,
        *,
        indicator_id: str,
        rule_id: str,
        rule_version: str,
        review_status: ReviewStatus,
        review_note: str | None,
        reviewed_by: str | None,
    ) -> StoredReviewState:
        saved = StoredReviewState(
            indicator_id=indicator_id,
            review_status=review_status,
            review_note=review_note,
            reviewed_by=reviewed_by,
            updated_at=BASE,
        )
        self.reviews[indicator_id] = saved
        return saved

    def list_geofences(self, *, limit: int = 50) -> tuple[GeofenceSummary, ...]:
        return tuple(self.geofences.values())[:limit]

    def create_geofence(self, command: CreateGeofenceCommand) -> GeofenceSummary:
        fence = GeofenceSummary(
            id=uuid4(),
            name=command.name.strip(),
            description=command.description,
            min_longitude=command.min_longitude,
            min_latitude=command.min_latitude,
            max_longitude=command.max_longitude,
            max_latitude=command.max_latitude,
            created_at=BASE,
            historical_ais_positions=3,
            historical_ais_vessels=1,
            public_ports_inside=1,
        )
        self.geofences[fence.id] = fence
        return fence

    def delete_geofence(self, geofence_id: UUID) -> bool:
        return self.geofences.pop(geofence_id, None) is not None


def test_circular_angle_delta_handles_north_wraparound() -> None:
    assert circular_angle_delta_deg(355.0, 5.0) == pytest.approx(10.0)
    assert circular_angle_delta_deg(5.0, 355.0) == pytest.approx(10.0)
    assert circular_angle_delta_deg(10.0, 250.0) == pytest.approx(120.0)
    assert circular_angle_delta_deg(0.0, 180.0) == pytest.approx(180.0)


def test_risk_engine_is_deterministic_and_supports_review_lifecycle() -> None:
    repo = StubRiskRepository()
    service = RiskEngineService(repo)

    first = service.evaluate()
    second = service.evaluate()
    assert [i.indicator_id for i in first.indicators] == [i.indicator_id for i in second.indicators]
    assert first.total_indicators == 5

    rule_ids = {item.rule_id for item in first.indicators}
    assert rule_ids == {
        "seismic_port_proximity",
        "ais_high_speed_observation",
        "ais_course_deviation",
        "ais_observation_gap",
        "marine_wave_advisory",
    }

    marine_item = next(i for i in first.indicators if i.rule_id == "marine_wave_advisory")
    assert marine_item.content_label == "MODEL DATA"
    seismic_item = next(i for i in first.indicators if i.rule_id == "seismic_port_proximity")
    assert seismic_item.evidence["geodesic_distance_km"] == 42.5

    saved = service.update_review(
        indicator_id=seismic_item.indicator_id,
        rule_id=seismic_item.rule_id,
        review_status="acknowledged",
        review_note="Verified against USGS event page",
        reviewed_by="analyst",
    )
    assert saved.review_status == "acknowledged"

    after = service.evaluate(review_status="acknowledged")
    assert after.total_indicators == 1
    assert after.indicators[0].review_note == "Verified against USGS event page"


def test_risk_routes_and_geofence_lifecycle() -> None:
    repo = StubRiskRepository()
    service = RiskEngineService(repo)
    app = create_app()
    app.dependency_overrides[get_risk_engine_service] = lambda: service
    client = TestClient(app)

    rules_res = client.get("/risk/rules")
    assert rules_res.status_code == 200
    assert len(rules_res.json()["rules"]) == 5

    ind_res = client.get("/risk/indicators")
    assert ind_res.status_code == 200
    indicator = ind_res.json()["indicators"][0]

    patch_res = client.patch(
        f"/risk/indicators/{indicator['indicator_id']}/review",
        json={
            "rule_id": indicator["rule_id"],
            "review_status": "dismissed",
            "review_note": "Routine channel maneuver",
        },
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["review_status"] == "dismissed"

    created = client.post(
        "/risk/geofences",
        json={
            "name": "Mississippi Delta Review Box",
            "description": "TEST DATA review polygon",
            "min_longitude": -91.0,
            "min_latitude": 28.0,
            "max_longitude": -89.0,
            "max_latitude": 30.0,
        },
    )
    assert created.status_code == 201
    fence_id = created.json()["id"]
    assert created.json()["historical_ais_positions"] == 3

    listed = client.get("/risk/geofences")
    assert listed.status_code == 200
    assert len(listed.json()["geofences"]) == 1

    deleted = client.delete(f"/risk/geofences/{fence_id}")
    assert deleted.status_code == 204

    with pytest.raises(ResourceNotFoundError):
        service.delete_geofence(UUID(fence_id))

    with pytest.raises(InvalidQueryError, match="longitude span"):
        service.create_geofence(
            CreateGeofenceCommand(
                name="Too wide",
                description=None,
                min_longitude=-100.0,
                min_latitude=10.0,
                max_longitude=-50.0,
                max_latitude=20.0,
            )
        )
