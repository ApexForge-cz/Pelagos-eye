# B4 Delivery — Bounded Historical Import Performance Baseline

- **Stage:** Developer B — B4 (`history` bounded MarineCadastre parser benchmark)
- **Date:** 2026-12-07
- **Status:** Implemented and verified locally

## Summary

Measured and hardened the streaming `MarineCadastreCsvParser` using strictly isolated `SYNTHETIC BENCHMARK` archives generated inside temporary directories (never persisted to production storage):

- **Bounded deduplication fix (`apps/api/src/oceanscope_api/history/parser.py`)**: moved `seen.add(record.record_fingerprint)` after the `record_limit` check so the deduplication set stays strictly bounded at `<= record_limit` entries instead of growing linearly across capped rows while still flagging duplicates of accepted rows.
- **Repeatable benchmark (`scripts/benchmark_history_import.py`)**: generates isolated `SYNTHETIC BENCHMARK` `.csv.zst` tiers (`small` = 2,000 rows, `medium` = 25,000 rows, `record_limit` = 5,000) with controlled valid, out-of-box filtered, and invalid coordinate rows, reporting elapsed milliseconds, throughput, and `tracemalloc` peak memory.
- **Regression test (`apps/api/tests/test_historical_ais.py`)**: `test_parser_bounds_memory_when_rows_exceed_record_limit` verifies capped & duplicate accounting past `record_limit`.

## Measured Baseline (`SYNTHETIC BENCHMARK`)

Environment: Windows 11, CPython 3.13.7, `record_limit=5000`.

| Tier | Input Rows | Compressed Bytes | Accepted | Filtered | Rejected | Capped | Elapsed (ms) | Rows/s | Peak Memory (KiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| small | 2,000 | 20,992 | 1,800 | 160 | 40 | 0 | 112.05 | 17,848.5 | 3,448.8 |
| medium | 25,000 | 101,922 | 5,000 | 2,000 | 500 | 17,500 | 1,290.46 | 19,372.9 | 9,427.3 |

## Limitations

- Benchmark inputs are explicitly labeled `SYNTHETIC BENCHMARK` and measure streaming decompression, CSV parsing, validation, and deduplication without writing to PostgreSQL.
- MarineCadastre coverage remains bounded to U.S. waters (`2015–2025` verified schema).
