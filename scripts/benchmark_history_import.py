"""Bounded historical AIS import performance benchmark using isolated SYNTHETIC BENCHMARK data."""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import platform
import tempfile
import time
import tracemalloc
from dataclasses import asdict, dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Literal

import zstandard

from oceanscope_api.history.contracts import FetchedHistoricalAisArchive, HistoricalAisRequest
from oceanscope_api.history.parser import MarineCadastreCsvParser
from oceanscope_api.history.provider import MARINE_CADASTRE_SOURCE

BENCHMARK_LABEL: Literal["SYNTHETIC BENCHMARK"] = "SYNTHETIC BENCHMARK"
FIELDNAMES = (
    "MMSI",
    "BaseDateTime",
    "LAT",
    "LON",
    "SOG",
    "COG",
    "Heading",
    "VesselName",
    "IMO",
    "CallSign",
    "VesselType",
    "Status",
    "Length",
    "Width",
    "Draft",
    "Cargo",
    "TransceiverClass",
)


@dataclass(frozen=True)
class HistoricalImportBenchmarkResult:
    data_label: Literal["SYNTHETIC BENCHMARK"]
    tier: str
    input_rows: int
    record_limit: int
    compressed_bytes: int
    records_received: int
    records_accepted: int
    records_rejected: int
    records_filtered: int
    records_duplicate: int
    records_capped: int
    elapsed_ms: float
    rows_per_second: float
    peak_memory_kib: float


def build_synthetic_benchmark_archive(
    directory: Path,
    *,
    tier: str,
    total_rows: int,
    record_limit: int,
) -> FetchedHistoricalAisArchive:
    """Create an isolated SYNTHETIC BENCHMARK archive; never persisted to production storage."""
    if total_rows < 10:
        raise ValueError("total_rows must be at least 10")
    archive_date = date(2024, 1, 14)
    start_at = datetime(2024, 1, 14, 0, 0, tzinfo=UTC)
    request = HistoricalAisRequest(
        archive_date=archive_date,
        min_longitude=-91.0,
        min_latitude=28.0,
        max_longitude=-89.0,
        max_latitude=30.0,
        start_at=start_at,
        end_at=start_at + timedelta(hours=1),
        record_limit=record_limit,
    )
    archive_path = directory / f"SYNTHETIC-BENCHMARK-{tier}.csv.zst"
    hasher = hashlib.sha256()
    compressor = zstandard.ZstdCompressor(level=3)
    with archive_path.open("wb") as raw_out, compressor.stream_writer(raw_out) as zst_out:
        text_out = io.TextIOWrapper(zst_out, encoding="utf-8", newline="")
        writer = csv.DictWriter(text_out, fieldnames=FIELDNAMES)
        writer.writeheader()
        for index in range(total_rows):
            # Include controlled valid, out-of-box filtered, duplicate, and invalid rows.
            if index % 50 == 49:
                lat_text = "invalid"
                lon_text = "-90.0"
            elif index % 10 == 9:
                lat_text = "29.0"
                lon_text = "-80.0"  # outside U.S. Gulf request bounds -> filtered
            else:
                lat_text = f"{28.1 + (index % 180) * 0.01:.4f}"
                lon_text = f"{-90.9 + (index % 180) * 0.01:.4f}"
            row_index = index - 1 if (index > 0 and index % 25 == 0) else index
            observed = start_at + timedelta(seconds=row_index % 3500)
            writer.writerow(
                {
                    "MMSI": f"{366000000 + (row_index % 400):09d}",
                    "BaseDateTime": observed.strftime("%Y-%m-%dT%H:%M:%S"),
                    "LAT": lat_text,
                    "LON": lon_text,
                    "SOG": f"{(row_index % 180) / 10:.1f}",
                    "COG": f"{(row_index * 7) % 360:.1f}",
                    "Heading": f"{(row_index * 7) % 360}",
                    "VesselName": f"SYNTHETIC BENCHMARK {row_index % 400}",
                    "IMO": f"IMO{9000000 + (row_index % 400)}",
                    "CallSign": f"SB{row_index % 400:04d}",
                    "VesselType": "70",
                    "Status": "0",
                    "Length": "120",
                    "Width": "22",
                    "Draft": "7.5",
                    "Cargo": "70",
                    "TransceiverClass": "A",
                }
            )
        text_out.flush()
    size_bytes = archive_path.stat().st_size
    with archive_path.open("rb") as reader:
        while chunk := reader.read(65_536):
            hasher.update(chunk)
    return FetchedHistoricalAisArchive(
        source=MARINE_CADASTRE_SOURCE,
        request=request,
        data_version=f"SYNTHETIC-BENCHMARK-{tier}",
        schema_version="marinecadastre-2024-csv",
        source_url="https://example.invalid/synthetic-benchmark",
        archive_path=archive_path,
        checksum_sha256=hasher.hexdigest(),
        size_bytes=size_bytes,
        retrieved_at=datetime.now(UTC),
    )


def run_benchmark_tier(
    *,
    tier: str,
    total_rows: int,
    record_limit: int,
) -> HistoricalImportBenchmarkResult:
    parser = MarineCadastreCsvParser()
    with tempfile.TemporaryDirectory(prefix="oceanscope-b4-bench-") as tmp_dir:
        archive = build_synthetic_benchmark_archive(
            Path(tmp_dir),
            tier=tier,
            total_rows=total_rows,
            record_limit=record_limit,
        )
        tracemalloc.start()
        started = time.perf_counter()
        parsed = parser.parse(archive)
        elapsed_seconds = max(time.perf_counter() - started, 1e-6)
        _, peak_bytes = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        return HistoricalImportBenchmarkResult(
            data_label=BENCHMARK_LABEL,
            tier=tier,
            input_rows=total_rows,
            record_limit=record_limit,
            compressed_bytes=archive.size_bytes,
            records_received=parsed.records_received,
            records_accepted=len(parsed.records),
            records_rejected=parsed.records_rejected,
            records_filtered=parsed.records_filtered,
            records_duplicate=parsed.records_duplicate,
            records_capped=parsed.records_capped,
            elapsed_ms=round(elapsed_seconds * 1000.0, 2),
            rows_per_second=round(parsed.records_received / elapsed_seconds, 1),
            peak_memory_kib=round(peak_bytes / 1024.0, 1),
        )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run isolated SYNTHETIC BENCHMARK tiers for MarineCadastreCsvParser."
    )
    parser.add_argument("--small-rows", type=int, default=2_000)
    parser.add_argument("--medium-rows", type=int, default=25_000)
    parser.add_argument("--record-limit", type=int, default=5_000)
    args = parser.parse_args()

    results = [
        run_benchmark_tier(
            tier="small", total_rows=args.small_rows, record_limit=args.record_limit
        ),
        run_benchmark_tier(
            tier="medium", total_rows=args.medium_rows, record_limit=args.record_limit
        ),
    ]
    payload = {
        "data_label": BENCHMARK_LABEL,
        "generated_at": datetime.now(UTC).isoformat(),
        "environment": {
            "python": platform.python_version(),
            "platform": platform.platform(),
        },
        "results": [asdict(item) for item in results],
    }
    print(json.dumps(payload, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
