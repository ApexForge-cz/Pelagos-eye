"""B8 Backend release smoke harness: verify bounded read-only endpoints and security headers."""

from __future__ import annotations

import argparse
import json
import sys
from datetime import UTC, datetime
from urllib.parse import urlsplit

import httpx

REQUIRED_SECURITY_HEADERS = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
}

READ_ONLY_ENDPOINTS = (
    "/health/live",
    "/health/ready",
    "/system/status",
    "/data/sources",
    "/data/runs?limit=5",
    "/ports/summary?top_countries_limit=5",
    "/history/summary?bucket_minutes=2",
    "/risk/rules",
    "/risk/indicators?limit=10",
    "/intelligence/presets",
)


def run_smoke(base_url: str, *, timeout_seconds: float = 5.0) -> dict[str, object]:
    parsed = urlsplit(base_url)
    if parsed.scheme not in {"http", "https"} or parsed.hostname not in {
        "localhost",
        "127.0.0.1",
        "::1",
    }:
        raise ValueError("smoke harness targets explicit loopback URLs only")

    results: list[dict[str, object]] = []
    all_passed = True
    with httpx.Client(base_url=base_url.rstrip("/"), timeout=timeout_seconds) as client:
        for path in READ_ONLY_ENDPOINTS:
            response = client.get(path, headers={"Accept": "application/json"})
            missing_headers = [
                header
                for header, expected in REQUIRED_SECURITY_HEADERS.items()
                if response.headers.get(header) != expected
            ]
            # 200 expected for healthy endpoints; 503 ProblemDetail allowed only when a source
            # archive is intentionally not yet ingested on a fresh environment.
            is_problem_503 = (
                response.status_code == 503
                and response.headers.get("content-type", "").startswith("application/problem+json")
            )
            ok = (response.status_code == 200 or is_problem_503) and not missing_headers
            if not ok:
                all_passed = False
            results.append(
                {
                    "path": path,
                    "status_code": response.status_code,
                    "missing_security_headers": missing_headers,
                    "passed": ok,
                }
            )

        # Verify POST /intelligence/brief grounded or partial response + security headers
        brief = client.post(
            "/intelligence/brief",
            headers={"X-OceanScope-Request": "1"},
            json={"preset_id": "us-gulf-ais", "topic": "overview"},
        )
        brief_missing_headers = [
            header
            for header, expected in REQUIRED_SECURITY_HEADERS.items()
            if brief.headers.get(header) != expected
        ]
        brief_ok = (
            brief.status_code == 200
            and brief.json().get("content_label") == "DERIVED"
            and not brief_missing_headers
        )
        if not brief_ok:
            all_passed = False
        results.append(
            {
                "path": "POST /intelligence/brief",
                "status_code": brief.status_code,
                "missing_security_headers": brief_missing_headers,
                "grounding_status": brief.json().get("grounding_status")
                if brief.status_code == 200
                else None,
                "passed": brief_ok,
            }
        )

    return {
        "checked_at": datetime.now(UTC).isoformat(),
        "base_url": base_url,
        "all_passed": all_passed,
        "checks": results,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Run B8 backend release smoke checks.")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    args = parser.parse_args()

    report = run_smoke(args.base_url)
    print(json.dumps(report, indent=2, sort_keys=True))
    if not report["all_passed"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
