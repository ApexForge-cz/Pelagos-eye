# B7 & Phase 5 Delivery — Bounded Historical Analytics Backend

- **Stage:** Developer B — B7 + Phase 5 Historical Analytics API
- **Date:** 2026-12-07
- **Status:** Implemented and verified locally

## Summary

Implemented bounded, reproducible, coverage-aware historical AIS analytics over ingested NOAA MarineCadastre U.S.-water archives (`historical_ais_position`) without exposing raw archive dumps or claiming global coverage:

- `apps/api/src/oceanscope_api/history/analytics.py`:
  - `SqlAlchemyHistoryAnalyticsRepository`: computes stored archive spatial/temporal envelope and provenance, and runs bounded PostGIS/time-filtered queries (`MAX_TRACK_SCAN_ROWS = 10,000`).
  - `HistoryAnalyticsService`:
    - `summarize()` (`history-traffic-summary-v1`): fixed UTC time buckets (`1..60` minutes), total positions, unique vessels, SOG missing count/rate, vessel-type breakdown, explicit denominator, and `NO COVERAGE` detection when a requested viewport/window lies outside the stored U.S. archive.
    - `build_tracks()` (`history-track-segmentation-v1`): bounded vessel tracks (`max_vessels <= 50`, `max_points_per_vessel <= 200`) segmented strictly at observation gaps (`gap_split_seconds`) without interpolating unobserved movement, computing segment distance in nautical miles using WGS 84 great-circle haversine meters.
    - `build_corridors()` (`history-grid-density-v1`): bounded spatial density cells (`grid_resolution_deg 0.05..1.0`, `limit <= 250`) with density shares.
- `apps/api/src/oceanscope_api/api/routes/history.py`: thin routes `GET /history/summary`, `GET /history/tracks`, and `GET /history/corridors`, all labeled `content_label="DERIVED"` with full source provenance and `source_state`.
- `apps/api/tests/test_history_analytics.py`: verifies time bucketing, missing-rate accounting, `NO COVERAGE` vs empty separation, gap segmentation, geodesic nautical miles, invalid query validation, unavailable archive handling, and route responses.

## Limitations

- Scope is explicitly bounded to ingested U.S.-water NOAA MarineCadastre records (`is_global: false`).
- Queries outside the stored envelope return explicit `coverage_status: "NO COVERAGE"` rather than zero-filled global metrics.
