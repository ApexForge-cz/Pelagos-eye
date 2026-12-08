# B3 Delivery — Ingestion Run Diagnostics

- **Stage:** Developer B — B3 (`provenance` bounded run diagnostics)
- **Date:** 2026-12-07
- **Status:** Implemented and verified locally

## Summary

Added read-only, bounded ingestion-run diagnostics across the repository, service, CLI, and thin API route boundaries without introducing schema migrations or unbounded table scans:

- `apps/api/src/oceanscope_api/provenance/diagnostics.py`: `SqlAlchemyIngestionDiagnosticsRepository` executes bounded SQL (`LIMIT 1..100`) ordered by `started_at DESC, id DESC` and batch-loads `QualityIssue` rows strictly for the returned run IDs. `IngestionDiagnosticsService` validates query filters, computes UTC durations, acceptance/rejection rates, and failure categories, returns explicit empty results when no runs match, and raises `DatabaseUnavailableError` on database outage instead of fabricating zero-filled summaries.
- `apps/api/src/oceanscope_api/provenance/diagnostics_cli.py`: registered as `oceanscope-diagnose-runs` in `apps/api/pyproject.toml`.
- `apps/api/src/oceanscope_api/api/routes/data.py`: added thin `GET /data/runs` endpoint with `source_slug`, `status`, and `limit (1..100)` bounds.
- `apps/api/tests/test_provenance_diagnostics.py`: covers normal, partial, failed, empty, invalid boundary queries, and database outage (503 RFC 9457 ProblemDetail).

## Verification

- `pytest apps/api/tests/test_provenance_diagnostics.py -q` — passed.
- `ruff check` and strict `mypy` — clean.
- No migrations, secrets, or fabricated records introduced.
