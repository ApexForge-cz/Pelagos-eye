# Security Policy

## Scope & Operational Boundary

OceanScope is an educational and analytical maritime situational-awareness platform. It is **not** a safety-of-life, navigation, collision-avoidance, search-and-rescue, or regulatory enforcement system.

## Secret Handling

- Provider credentials (such as `PELYR_API_KEY`) and database URLs are server-only environment variables and must never be embedded in frontend bundles, printed in logs, returned in API payloads, or committed to Git.
- Local `.env` files are excluded by `.gitignore`. `.env.example` contains variable names and documentation only.

## Defensive Controls Implemented

- **HTTP Security Headers**: `SecurityHeadersMiddleware` sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: geolocation=(), microphone=(), camera=()` on all API responses.
- **Strict Input Validation & Bounded Queries**: All spatial, temporal, pagination, track, corridor, geofence, and diagnostic endpoints enforce strict Pydantic/FastAPI schema validation (`extra="forbid"`) and hard query limits.
- **RFC 9457 Error Contracts**: Validation (`422`), missing resource (`404`), and upstream/database outage (`503`) responses return sanitized `application/problem+json` payloads without leaking stack traces or credentials.
- **WebSocket Access & Anti-Extraction Controls**: `/live-ais/ws` enforces explicit Origin allowlists, loopback development guards, fail-closed production session gates, fixed Gulf of Finland subscription bounds, zero raw AIS persistence, bounded client queues, and client connection caps.
- **Redistribution & Data Governance**: Unreviewed/restricted sources (such as NGA WPI) are excluded from public port search queries; historical AIS analytics are explicitly bounded to U.S. waters with `DERIVED` and `NO COVERAGE` disclosures.

## Reporting a Vulnerability

Please report suspected security issues privately to the repository maintainer before public disclosure, including reproduction steps and affected commit SHA. Never attach live API keys or raw restricted provider payloads to issue reports.
