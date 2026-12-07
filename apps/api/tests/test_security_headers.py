from __future__ import annotations

from fastapi.testclient import TestClient

from oceanscope_api.api.routes.intelligence import get_intelligence_service
from oceanscope_api.core.settings import Settings
from oceanscope_api.main import create_app


def test_security_headers_attached_to_health_and_error_responses() -> None:
    app = create_app(settings=Settings.model_validate({"environment": "test"}))
    client = TestClient(app)

    live = client.get("/health/live")
    assert live.status_code == 200
    assert live.headers["x-content-type-options"] == "nosniff"
    assert live.headers["x-frame-options"] == "DENY"
    assert live.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "geolocation=()" in live.headers["permissions-policy"]

    outage = client.get("/ports?limit=5")
    assert outage.status_code == 503
    assert outage.headers["content-type"] == "application/problem+json"
    assert outage.headers["x-content-type-options"] == "nosniff"
    assert outage.headers["x-frame-options"] == "DENY"

    app.dependency_overrides[get_intelligence_service] = lambda: object()
    invalid = client.post("/intelligence/brief", json={"unknown_field": True})
    assert invalid.status_code == 422
    assert invalid.headers["content-type"] == "application/problem+json"
    assert invalid.headers["x-content-type-options"] == "nosniff"


def test_configured_secret_is_never_leaked_in_public_endpoints() -> None:
    secret_sentinel = "TEST-DATA-NEVER-LEAK-SECRET-998877"
    app = create_app(
        settings=Settings.model_validate({"environment": "test", "PELYR_API_KEY": secret_sentinel})
    )
    client = TestClient(app)

    for path in ("/health/live", "/risk/rules", "/intelligence/presets"):
        response = client.get(path)
        assert response.status_code == 200
        assert secret_sentinel not in response.text
