# Changelog

All notable changes to OceanScope are documented here. Capability claims distinguish locally verified features from external hosting or credential-gated deployments.

## [0.2.0] — 2026-12-07 (Full Platform Local Delivery: Phases 4–10 & Developer B B3–B8)

### Added — Backend & Developer B Platform Modules
- **B3 Ingestion Run Diagnostics**: bounded read-only repository/service (`provenance/diagnostics.py`), `oceanscope-diagnose-runs` CLI, `GET /data/runs`, and regression tests.
- **B4 Bounded Historical Import Benchmark**: bounded deduplication memory cap in `MarineCadastreCsvParser` and isolated `SYNTHETIC BENCHMARK` harness (`scripts/benchmark_history_import.py`).
- **Phase 4 Port Detail & Derived Summary**: `GET /ports/summary` (`DERIVED` country distribution) and `GET /ports/{port_id}` with RFC 9457 `404` handling.
- **Phase 5 & B7 Historical Analytics**: bounded U.S.-water traffic summary (`GET /history/summary`), gap-segmented geodesic tracks (`GET /history/tracks`), and spatial corridor density cells (`GET /history/corridors`) with explicit `DERIVED` and `NO COVERAGE` semantics.
- **Phase 6 Risk & Anomaly Engine**: Alembic migration `20261207_0007`, PostGIS WGS 84 geodesic seismic-port proximity (`ST_DWithin` / `ST_Distance`), circular COG deviation, speed/observation-gap rules, modeled marine advisories (`MODEL DATA`), persisted human review transitions (`PATCH /risk/indicators/{id}/review`), and PostGIS geofence CRUD (`/risk/geofences`).
- **Phase 8 Evidence-Grounded Intelligence**: deterministic citation-backed situation brief assembler (`GET /intelligence/presets`, `POST /intelligence/brief`) with explicit `NO COVERAGE` caveats and refusal on offline evidence.
- **Phase 9–10 & B8 Security & Ops**: `SecurityHeadersMiddleware`, `SECURITY.md`, `scripts/smoke_backend_release.py`, and `docs/b-deliveries/B8-backend-release-ops.md`.

### Added — Frontend Command Center & Phase 7 Advanced Visualization
- **3D Digital Earth Command Center (`GlobeWorkspace.tsx`)**: astronomical UTC solar day/night terminator shader (`MODEL DATA`), atmospheric Fresnel glow, lat/lon graticule, country boundaries, 3D real historical track arcs & coverage boxes, damped camera fly-to presets, projected collision-avoided labels, and flanking maritime vertical pill toolbars.
- **HUD Analytical Rails & Overview Minimap (`App.tsx`, `HudCharts.tsx`, `OverviewMinimap.tsx`)**: real-data domain donut breakdown, multi-source area trend chart, ranked Top-5 tables, 4 real KPI tiles, synchronized 2D world overview minimap, derived situational ring gauges, risk alerts, and strictly maritime 5-card bottom dock.
- **Phase 5/6/7/8/B3 Deep Views (`WorkspaceDrawers.tsx`, `MapWorkspace.tsx`)**: historical playback scrubber + MapLibre track/heatmap/geofence GeoJSON layers + Compare Mode, Risk Center review queue + geofence editor, Evidence Intelligence brief viewer with clickable citation map jump, and Data Provenance + B3 ingestion diagnostics table.

## [0.1.0] — 2026-09-19 (Phases 0–3 & Phase 4 Foundation)
- Research & planning docs, engineering foundation, Phase 2 provenance & official dataset importers, Phase 3 Digital Earth 2D/3D workspace, and Phase 4 Pelyr OPEN-AIS bounded backend/gateway/follow foundation.
