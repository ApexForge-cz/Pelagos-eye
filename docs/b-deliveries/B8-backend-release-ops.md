# B8 Delivery — Backend Release Smoke & Operations Runbook

- **Stage:** Developer B — B8 (Backend release smoke, fault verification, and rollback handbook)
- **Date:** 2026-12-07
- **Status:** Implemented and verified locally

## Repeatable Startup & Smoke Checks

1. Ensure PostgreSQL/PostGIS and Redis containers are healthy:
   ```powershell
   docker ps --filter name=oceanscope
   ```
2. Apply pending Alembic migrations cleanly:
   ```powershell
   uv run --directory apps/api alembic upgrade head
   ```
3. Run the automated B8 read-only release smoke harness against the loopback API:
   ```powershell
   apps/api/.venv/Scripts/python.exe scripts/smoke_backend_release.py --base-url http://127.0.0.1:8000
   ```
   Verifies `/health/live`, `/health/ready`, `/system/status`, `/data/sources`, `/data/runs`, `/ports/summary`, `/history/summary`, `/risk/rules`, `/risk/indicators`, `/intelligence/presets`, `POST /intelligence/brief`, and baseline HTTP security headers without logging secrets or raw restricted payloads.

## Controlled Fault & Recovery Verification

- **Database outage**: Service/repository layers raise `DatabaseUnavailableError` -> HTTP `503` `application/problem+json` without zero-filled fallback values.
- **Blank/missing `PELYR_API_KEY`**: API `/health/ready` remains `200 ready`; `/live-ais/ws` emits explicit `DATA UNAVAILABLE` status and zero fabricated vessels (`test_live_ais_runtime.py`).
- **Out-of-coverage historical AIS query**: `/history/summary`, `/history/tracks`, `/history/corridors`, and `/intelligence/brief` return explicit `NO COVERAGE` instead of zero-filled global traffic metrics.
- **Migration rollback**: `alembic downgrade 20260917_0006` cleanly removes `maritime_geofence` and `risk_indicator_review` tables without touching Phase 2 provenance or ingested reference data.

## Remaining Operational Limitations

- Local release verification covers Docker Compose loopback topology (`127.0.0.1`). Public multi-user deployment still requires TLS termination, authenticated production Live AIS sessions, external monitoring alerts, and automated scheduled backups.
