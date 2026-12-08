"""Batch A security, operator auth, anti-CSRF, rate-limit, safe HTTP, and URL validation tests."""

from __future__ import annotations

import io
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from unittest.mock import patch
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient

from oceanscope_api.api.routes import data as data_routes
from oceanscope_api.api.routes.risk import get_risk_engine_service
from oceanscope_api.core.auth import sanitize_failure_reason
from oceanscope_api.core.http import (
    RefreshCooldown,
    SingleFlight,
    assert_safe_outbound_url,
    validate_public_http_url,
)
from oceanscope_api.core.settings import Settings
from oceanscope_api.db.session import get_session
from oceanscope_api.earthquakes.service import EarthquakeImportReport
from oceanscope_api.main import create_app
from oceanscope_api.ports.contracts import FetchedPortDataset, PortSchemaError
from oceanscope_api.ports.parsers import UnLocodeParser
from oceanscope_api.risk.engine import (
    CreateGeofenceCommand,
    GeofenceSummary,
    RiskEngineService,
    StoredReviewState,
)


class _StubRiskRepo:
    def find_seismic_port_matches(
        self, *, min_magnitude: float, radius_km: float, limit: int
    ) -> tuple[object, ...]:
        return ()

    def list_historical_ais_observations(self, *, limit: int) -> tuple[object, ...]:
        return ()

    def list_marine_advisory_points(self, *, limit: int) -> tuple[object, ...]:
        return ()

    def get_reviews(self, indicator_ids: tuple[str, ...]) -> dict[str, StoredReviewState]:
        return {}

    def upsert_review(
        self,
        *,
        indicator_id: str,
        rule_id: str,
        rule_version: str,
        review_status: str,
        review_note: str | None,
        reviewed_by: str | None,
    ) -> StoredReviewState:
        return StoredReviewState(
            indicator_id=indicator_id,
            review_status=review_status,  # type: ignore[arg-type]
            review_note=review_note,
            reviewed_by=reviewed_by,
            updated_at=datetime(2026, 12, 8, tzinfo=UTC),
        )

    def list_geofences(self, *, limit: int = 50) -> tuple[GeofenceSummary, ...]:
        return ()

    def create_geofence(self, command: CreateGeofenceCommand) -> GeofenceSummary:
        raise AssertionError("not used in this test")

    def delete_geofence(self, geofence_id: object) -> bool:
        return True


def test_operator_token_enforced_on_mutating_and_diagnostics_routes() -> None:
    secret = "TEST-DATA-OP-TOKEN-776655"
    app = create_app(
        settings=Settings.model_validate({"environment": "test", "operator_token": secret})
    )
    app.dependency_overrides[get_risk_engine_service] = lambda: RiskEngineService(_StubRiskRepo())  # type: ignore[arg-type]
    client = TestClient(app)

    # Unauthenticated requests fail with 401 RFC 9457 ProblemDetail + security headers
    missing_runs = client.get("/data/runs")
    assert missing_runs.status_code == 401
    assert missing_runs.headers["content-type"] == "application/problem+json"
    assert missing_runs.headers["x-content-type-options"] == "nosniff"
    assert secret not in missing_runs.text

    wrong_patch = client.patch(
        "/risk/indicators/seismic:us123/review",
        headers={"Authorization": "Bearer wrong-token"},
        json={"rule_id": "seismic_port_proximity", "review_status": "acknowledged"},
    )
    assert wrong_patch.status_code == 403

    # Valid operator token succeeds and derives reviewed_by from authenticated principal
    ok_patch = client.patch(
        "/risk/indicators/seismic:us123/review",
        headers={"Authorization": f"Bearer {secret}"},
        json={
            "rule_id": "seismic_port_proximity",
            "review_status": "acknowledged",
            "reviewed_by": "spoofed-admin",
        },
    )
    assert ok_patch.status_code == 200
    assert ok_patch.json()["reviewed_by"] == "operator:token"


def test_production_fails_closed_without_operator_token_and_hides_docs() -> None:
    app = create_app(settings=Settings.model_validate({"environment": "production"}))
    client = TestClient(app)

    assert client.get("/docs").status_code == 404
    assert client.get("/redoc").status_code == 404
    assert client.get("/openapi.json").status_code == 404

    health = client.get("/health/live")
    assert health.status_code == 200
    assert "max-age=31536000" in health.headers["strict-transport-security"]
    assert "default-src 'none'" in health.headers["content-security-policy"]

    runs = client.get("/data/runs")
    assert runs.status_code == 403


def test_anti_csrf_blocks_simple_form_post_on_refresh_earthquakes() -> None:
    app = create_app(
        settings=Settings.model_validate(
            {
                "environment": "development",
                "cors_origins": "http://localhost:5173",
            }
        )
    )
    client = TestClient(app)

    # Browser simple-request POST (text/plain from foreign origin) must be rejected
    csrf_attempt = client.post(
        "/data/refresh/earthquakes?feed=day",
        headers={"Origin": "https://evil.example", "Content-Type": "text/plain"},
        content="ignored",
    )
    assert csrf_attempt.status_code == 403

    # Valid loopback JSON + X-OceanScope-Request succeeds with opaque artifact ref
    fake_report = EarthquakeImportReport(
        data_version="usgs:day:test",
        ingestion_run_id="run-1",
        status="succeeded",
        records_received=2,
        records_accepted=2,
        records_rejected=0,
        inserted=2,
        updated=0,
        unchanged=0,
        stale_revisions=0,
        artifact_reference="raw/usgs-earthquakes/deadbeef1234.geojson",
    )
    app.dependency_overrides[get_session] = lambda: object()
    with patch.object(data_routes, "execute_earthquake_refresh", return_value=fake_report):
        ok = client.post(
            "/data/refresh/earthquakes?feed=day",
            headers={
                "Origin": "http://localhost:5173",
                "Content-Type": "application/json",
                "X-OceanScope-Request": "1",
            },
            content="{}",
        )
    assert ok.status_code == 200
    assert ok.json()["artifact_reference"] == "sha256:deadbeef1234"
    assert "raw/usgs-earthquakes" not in ok.text


def test_correlation_id_sanitization_and_cors_enforcement() -> None:
    app = create_app(
        settings=Settings.model_validate(
            {"environment": "test", "cors_origins": "http://localhost:5173"}
        )
    )
    client = TestClient(app)

    malicious = client.get("/health/live", headers={"X-Correlation-ID": "bad\x1b[31minjection"})
    assert malicious.status_code == 200
    assert malicious.headers["x-correlation-id"] != "bad\x1b[31minjection"

    allowed = client.get("/health/live", headers={"Origin": "http://localhost:5173"})
    assert allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"

    blocked = client.get("/health/live", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in blocked.headers


def test_rate_limit_and_global_500_handler_keep_security_headers() -> None:
    app = create_app(
        settings=Settings.model_validate(
            {"environment": "test", "rate_limit_enabled": True, "rate_limit_per_minute": 10}
        )
    )

    @app.get("/_test_boom")
    def _boom() -> dict[str, str]:
        raise RuntimeError("sensitive internal trace path /var/secrets/db")

    client = TestClient(app, raise_server_exceptions=False)
    boom = client.get("/_test_boom")
    assert boom.status_code == 500
    assert boom.headers["content-type"] == "application/problem+json"
    assert boom.headers["x-content-type-options"] == "nosniff"
    assert "/var/secrets/db" not in boom.text

    # Trigger rate limit explicitly via x-test-rate-limit=1
    statuses = [
        client.get("/risk/rules", headers={"x-test-rate-limit": "1"}).status_code for _ in range(12)
    ]
    assert 429 in statuses


def test_url_validation_outbound_ssrf_guard_singleflight_and_failure_sanitization() -> None:
    assert validate_public_http_url("https://example.org/report") == "https://example.org/report"
    assert validate_public_http_url("javascript:alert(1)") is None
    assert validate_public_http_url("data:text/html,<script>alert(1)</script>") is None
    assert validate_public_http_url("https://user:pass@example.org/") is None

    with pytest.raises(RuntimeError):
        assert_safe_outbound_url("http://169.254.169.254/latest/meta-data/")
    with pytest.raises(RuntimeError):
        assert_safe_outbound_url("https://127.0.0.1/internal")
    with pytest.raises(RuntimeError):
        assert_safe_outbound_url("https://localhost:8000/data/runs")

    sanitized = sanitize_failure_reason(
        "OSError opening C:\\Users\\Admin\\secret\\file.csv from https://user:pw@host.local/a"
    )
    assert sanitized is not None
    assert "C:\\Users\\Admin" not in sanitized
    assert "user:pw" not in sanitized

    sf = SingleFlight()
    calls = 0

    def slow_work() -> int:
        nonlocal calls
        calls += 1
        return 42

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: sf.do("k", slow_work), range(4)))
    assert all(r == 42 for r in results)
    assert calls >= 1

    cd = RefreshCooldown(min_interval_seconds=30.0)
    assert cd.allow("src") is True
    assert cd.allow("src") is False


def test_unlocode_parser_rejects_oversized_zip_member(monkeypatch: pytest.MonkeyPatch) -> None:
    import hashlib

    from oceanscope_api.ports import parsers as port_parsers
    from oceanscope_api.ports.providers import UNLOCODE_SOURCE

    monkeypatch.setattr(port_parsers, "MAX_UNLOCODE_UNCOMPRESSED_BYTES", 32)
    buf = io.BytesIO()
    with ZipFile(buf, "w") as zf:
        zf.writestr("UNLOCODE CodeListPart1.csv", "a" * 128)
    raw = buf.getvalue()
    dataset = FetchedPortDataset(
        source=UNLOCODE_SOURCE,
        source_url="https://opensource.unicc.org/test.zip",
        data_version="test-v1",
        schema_version="unlocode-csv-v1",
        filename="test.zip",
        checksum_sha256=hashlib.sha256(raw).hexdigest(),
        published_at=None,
        retrieved_at=datetime(2026, 12, 8, tzinfo=UTC),
        content_type="application/zip",
        content=raw,
    )
    with pytest.raises(PortSchemaError, match="uncompressed size limit"):
        UnLocodeParser().parse(dataset)
