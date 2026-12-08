"""Unit and API contract tests for the Operations & Governance (/ops/*) backend."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import cast
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import Table, create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from oceanscope_api.api.routes.ops import (
    get_ops_service,
    get_optional_session,
)
from oceanscope_api.api.routes.risk import get_risk_engine_service
from oceanscope_api.core.errors import SourceDataUnavailableError
from oceanscope_api.core.settings import Settings
from oceanscope_api.db.base import Base
from oceanscope_api.main import create_app
from oceanscope_api.ops.models import OperatorAuditLog, ScheduledSyncJob
from oceanscope_api.ops.repository import SqlAlchemyOpsRepository
from oceanscope_api.ops.service import OpsService, RefreshExecutionResult, RefreshTarget
from oceanscope_api.risk.engine import (
    CreateGeofenceCommand,
    GeofenceSummary,
    ReviewStatus,
    RiskEngineService,
    StoredReviewState,
)


class _StubRiskRepo:
    def __init__(self) -> None:
        self.saved: dict[str, StoredReviewState] = {}

    def find_seismic_port_matches(
        self, *, min_magnitude: float, radius_km: float, limit: int
    ) -> tuple[object, ...]:
        return ()

    def find_historical_ais_positions(self, *, limit: int) -> tuple[object, ...]:
        return ()

    def find_high_marine_forecasts(
        self, *, min_wave_height_m: float, limit: int
    ) -> tuple[object, ...]:
        return ()

    def list_reviews(self) -> dict[str, StoredReviewState]:
        return dict(self.saved)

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
        row = StoredReviewState(
            indicator_id=indicator_id,
            review_status=review_status,
            review_note=review_note,
            reviewed_by=reviewed_by,
            updated_at=datetime.now(UTC),
        )
        self.saved[indicator_id] = row
        return row

    def list_geofences(self) -> tuple[GeofenceSummary, ...]:
        return ()

    def create_geofence(self, command: CreateGeofenceCommand) -> GeofenceSummary:
        raise NotImplementedError

    def delete_geofence(self, geofence_id: UUID) -> bool:
        return False


def _make_sqlite_session() -> Session:
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(
        bind=engine,
        tables=[
            cast(Table, OperatorAuditLog.__table__),
            cast(Table, ScheduledSyncJob.__table__),
        ],
    )
    return Session(engine)


def _build_test_client(
    *,
    session: Session,
    settings: Settings,
    fail_targets: set[str] | None = None,
) -> tuple[TestClient, _StubRiskRepo]:
    app = create_app(settings=settings)
    risk_repo = _StubRiskRepo()
    failing = fail_targets or set()

    def _fake_executor(
        target: RefreshTarget, _sess: Session | None, _dir: Path
    ) -> RefreshExecutionResult:
        if target in failing:
            raise SourceDataUnavailableError(f"upstream failed for {target} at C:\\secret\\path")
        return RefreshExecutionResult(
            target=target,
            source_slug=f"test-{target}",
            status="succeeded",
            duration_seconds=0.12,
            records_observed=42,
            summary=f"TEST DATA refreshed {target}: 42 records",
            executed_at=datetime.now(UTC),
        )

    def _override_optional_session() -> Iterator[Session | None]:
        yield session

    def _override_ops_service() -> OpsService:
        return OpsService(
            SqlAlchemyOpsRepository(session),
            settings=settings,
            session=session,
            target_executor=_fake_executor,
        )

    def _override_risk_service() -> RiskEngineService:
        return RiskEngineService(risk_repo)  # type: ignore[arg-type]

    app.dependency_overrides[get_optional_session] = _override_optional_session
    app.dependency_overrides[get_ops_service] = _override_ops_service
    app.dependency_overrides[get_risk_engine_service] = _override_risk_service
    return TestClient(app), risk_repo


def test_ops_auth_status_and_verify_with_configured_token() -> None:
    session = _make_sqlite_session()
    settings = Settings(
        environment="test",
        operator_token=SecretStr("super-secret-ops-token"),
        rate_limit_enabled=False,
    )
    client, _ = _build_test_client(session=session, settings=settings)

    # Without token: status reports auth_required=True and authorized=False
    status_res = client.get("/ops/auth/status")
    assert status_res.status_code == 200
    body = status_res.json()
    assert body["token_configured"] is True
    assert body["auth_required"] is True
    assert body["authorized"] is False

    # Wrong token on /ops/auth/verify -> 403 and writes a 'denied' audit log
    bad_res = client.post(
        "/ops/auth/verify",
        headers={"Authorization": "Bearer wrong-token", "X-OceanScope-Request": "1"},
    )
    assert bad_res.status_code == 403

    # Correct token -> 200 and writes a 'succeeded' audit log
    ok_res = client.post(
        "/ops/auth/verify",
        headers={
            "Authorization": "Bearer super-secret-ops-token",
            "X-OceanScope-Request": "1",
        },
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["authorized"] is True
    assert ok_res.json()["identity"] == "operator:token"

    # Protected audit endpoint requires token and returns both entries
    assert client.get("/ops/audit-logs").status_code == 401
    audit_res = client.get(
        "/ops/audit-logs",
        headers={"Authorization": "Bearer super-secret-ops-token"},
    )
    assert audit_res.status_code == 200
    entries = audit_res.json()["entries"]
    outcomes = {item["outcome"] for item in entries}
    assert {"denied", "succeeded"}.issubset(outcomes)


def test_ops_production_without_token_fails_closed() -> None:
    session = _make_sqlite_session()
    settings = Settings(environment="production", operator_token=None, rate_limit_enabled=False)
    client, _ = _build_test_client(session=session, settings=settings)

    status_res = client.get("/ops/auth/status")
    assert status_res.status_code == 200
    assert status_res.json()["auth_required"] is True
    assert status_res.json()["authorized"] is False

    assert client.get("/ops/overview").status_code == 403
    assert client.get("/ops/jobs").status_code == 403


def test_ops_jobs_lifecycle_update_and_manual_run() -> None:
    session = _make_sqlite_session()
    settings = Settings(environment="test", rate_limit_enabled=False)
    client, _ = _build_test_client(session=session, settings=settings)

    jobs_res = client.get("/ops/jobs")
    assert jobs_res.status_code == 200
    jobs = jobs_res.json()["jobs"]
    keys = {j["job_key"] for j in jobs}
    assert {
        "usgs_earthquakes_day",
        "open_meteo_marine_ref",
        "gdacs_hazards_warm",
        "celestrak_orbits_warm",
    }.issubset(keys)
    assert all(j["enabled"] is False for j in jobs)

    # Interval below job min_interval_minutes (open_meteo_marine_ref min is 15) rejected
    bad_patch = client.patch(
        "/ops/jobs/open_meteo_marine_ref",
        json={"enabled": True, "interval_minutes": 5},
    )
    assert bad_patch.status_code == 422

    # Valid update enables job and computes next_run_at
    patch_res = client.patch(
        "/ops/jobs/usgs_earthquakes_day",
        json={"enabled": True, "interval_minutes": 20},
    )
    assert patch_res.status_code == 200
    updated = patch_res.json()
    assert updated["enabled"] is True
    assert updated["interval_minutes"] == 20
    assert updated["next_run_at"] is not None

    # Immediate run succeeds and persists telemetry
    run_res = client.post("/ops/jobs/usgs_earthquakes_day/run")
    assert run_res.status_code == 200
    ran = run_res.json()
    assert ran["last_status"] == "succeeded"
    assert ran["last_run_at"] is not None
    assert "42 records" in (ran["last_summary"] or "")
    assert ran["last_error"] is None


def test_ops_refresh_cache_clear_and_failure_sanitization() -> None:
    session = _make_sqlite_session()
    settings = Settings(environment="test", rate_limit_enabled=False)
    client, _ = _build_test_client(session=session, settings=settings, fail_targets={"gdacs"})

    # Refresh valid target
    ok_res = client.post("/ops/refresh/satellites")
    assert ok_res.status_code == 200
    assert ok_res.json()["records_observed"] == 42

    # Failing target sanitizes filesystem path in audit log and returns 503
    fail_res = client.post("/ops/refresh/gdacs")
    assert fail_res.status_code == 503

    # Invalid target -> 422
    assert client.post("/ops/refresh/nonexistent_source").status_code == 422

    # Cache clear valid scope & invalid scope
    clear_res = client.post("/ops/cache/clear", json={"scope": "weather_field"})
    assert clear_res.status_code == 200
    assert clear_res.json()["scope"] == "weather_field"
    assert clear_res.json()["affected_modules"] == ["weather_field"]
    assert client.post("/ops/cache/clear", json={"scope": "invalid_scope"}).status_code == 422

    # Audit log filter check: failure entry must not leak Windows path
    failed_audit = client.get("/ops/audit-logs", params={"outcome": "failed"}).json()
    assert failed_audit["total_matching"] == 1
    assert "C:\\secret" not in failed_audit["entries"][0]["summary"]
    assert "[internal-path]" in failed_audit["entries"][0]["summary"]


def test_ops_batch_review_updates_multiple_indicators_and_audits() -> None:
    session = _make_sqlite_session()
    settings = Settings(environment="test", rate_limit_enabled=False)
    client, risk_repo = _build_test_client(session=session, settings=settings)

    res = client.post(
        "/ops/risk/reviews/batch",
        json={
            "items": [
                {"indicator_id": "seismic:eq-1", "rule_id": "seismic_port_proximity"},
                {"indicator_id": "marine:pt-2", "rule_id": "marine_wave_advisory"},
            ],
            "review_status": "acknowledged",
            "review_note": "Batch verified in Ops console",
            "reviewed_by": "ops-analyst",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["updated_count"] == 2
    assert body["review_status"] == "acknowledged"
    assert set(risk_repo.saved.keys()) == {"seismic:eq-1", "marine:pt-2"}

    audit_res = client.get("/ops/audit-logs", params={"action": "risk.batch_review"}).json()
    assert audit_res["total_matching"] == 1
    assert "2 条" in audit_res["entries"][0]["summary"]


def test_ops_overview_degrades_gracefully_without_database(monkeypatch: pytest.MonkeyPatch) -> None:
    session = _make_sqlite_session()
    settings = Settings(environment="test", database_url=None, rate_limit_enabled=False)
    client, _ = _build_test_client(session=session, settings=settings)
    monkeypatch.setattr("oceanscope_api.api.routes.ops.database_is_available", lambda: False)

    res = client.get("/ops/overview")
    assert res.status_code == 200
    body = res.json()
    assert body["database_state"] == "OFFLINE"
    assert body["table_stats"] == []
    assert len(body["provider_caches"]) == 9
    assert body["redis"]["state"] == "OFFLINE"


def test_nginx_proxies_ops_api_routes() -> None:
    root = Path(__file__).resolve().parents[3]
    config = (root / "infra" / "nginx.conf").read_text(encoding="utf-8")
    assert "location /ops/ {" in config
    assert "|space|ops)" in config
