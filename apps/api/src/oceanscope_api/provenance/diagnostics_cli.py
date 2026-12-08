from __future__ import annotations

import argparse
import json
from dataclasses import asdict
from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from oceanscope_api.core.errors import DatabaseUnavailableError, InvalidQueryError
from oceanscope_api.core.settings import get_settings
from oceanscope_api.provenance.diagnostics import (
    DEFAULT_DIAGNOSTICS_LIMIT,
    IngestionDiagnosticsQuery,
    IngestionDiagnosticsService,
    SqlAlchemyIngestionDiagnosticsRepository,
)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Inspect bounded read-only diagnostics for stored ingestion runs."
    )
    parser.add_argument("--source-slug", default=None, help="Filter by data source slug.")
    parser.add_argument(
        "--status",
        default=None,
        choices=("running", "succeeded", "partial", "failed"),
        help="Filter by ingestion status.",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=DEFAULT_DIAGNOSTICS_LIMIT,
        help=f"Maximum runs to return (1..100, default {DEFAULT_DIAGNOSTICS_LIMIT}).",
    )
    arguments = parser.parse_args()
    settings = get_settings()
    if settings.database_url is None:
        raise SystemExit("OCEANSCOPE_DATABASE_URL is required")

    engine = create_engine(settings.database_url.get_secret_value())
    try:
        with Session(engine) as session:
            service = IngestionDiagnosticsService(SqlAlchemyIngestionDiagnosticsRepository(session))
            try:
                report = service.summarize(
                    IngestionDiagnosticsQuery(
                        source_slug=arguments.source_slug,
                        status=arguments.status,
                        limit=arguments.limit,
                    )
                )
            except (InvalidQueryError, DatabaseUnavailableError) as error:
                raise SystemExit(str(error)) from error
    finally:
        engine.dispose()

    print(json.dumps(asdict(report), default=_json_default, indent=2, sort_keys=True))


def _json_default(value: Any) -> str:
    if isinstance(value, (date, datetime, UUID)):
        return value.isoformat() if not isinstance(value, UUID) else str(value)
    raise TypeError(f"unsupported diagnostics value: {type(value).__name__}")


if __name__ == "__main__":
    main()
