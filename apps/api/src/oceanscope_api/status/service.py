from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Literal, cast

from oceanscope_api import __version__
from oceanscope_api.core.errors import DatabaseUnavailableError
from oceanscope_api.provenance.models import IngestionStatus
from oceanscope_api.status.contracts import (
    SourceAvailabilitySnapshot,
    SourceStatus,
    SourceStatusRepository,
    SystemDependencyStatus,
    SystemProviderStatus,
    SystemStatus,
)
from oceanscope_api.status.freshness import evaluate_freshness, policy_for


class SourceStatusService:
    def __init__(
        self,
        repository: SourceStatusRepository,
        *,
        now: Callable[[], datetime] | None = None,
    ) -> None:
        self._repository = repository
        self._now = now or (lambda: datetime.now(UTC))
        self._availability_cache: dict[str, SourceAvailabilitySnapshot] | None = None

    def list_sources(self) -> list[SourceStatus]:
        results: list[SourceStatus] = []
        now = self._now()
        for history in self._repository.list_source_histories():
            latest_run = history.runs[0] if history.runs else None
            latest_usable_run = next(
                (
                    run
                    for run in history.runs
                    if run.status
                    in {IngestionStatus.SUCCEEDED.value, IngestionStatus.PARTIAL.value}
                    and run.source_version_id is not None
                ),
                None,
            )
            versions_by_id = {version.id: version for version in history.versions}
            usable_version_id = (
                latest_usable_run.source_version_id if latest_usable_run is not None else None
            )
            latest_version = (
                versions_by_id.get(usable_version_id) if usable_version_id is not None else None
            )
            freshness = evaluate_freshness(
                policy=policy_for(history.slug),
                latest_run=latest_run,
                usable_run=latest_usable_run,
                usable_version=latest_version,
                now=now,
            )
            usable_quality = (
                tuple(
                    issue
                    for issue in history.quality_issues
                    if issue.ingestion_run_id == latest_usable_run.id
                )
                if latest_usable_run is not None
                else ()
            )
            results.append(
                SourceStatus(
                    slug=history.slug,
                    display_name=history.display_name,
                    official_url=history.official_url,
                    terms_url=history.terms_url,
                    attribution_text=history.attribution_text,
                    license_identifier=history.license_identifier,
                    redistribution_status=history.redistribution_status,
                    state=freshness.state,
                    availability="AVAILABLE" if freshness.available else "DATA UNAVAILABLE",
                    has_usable_data=freshness.available,
                    cache_age_seconds=freshness.cache_age_seconds,
                    freshness=freshness.snapshot,
                    latest_run=latest_run,
                    latest_usable_run=latest_usable_run,
                    latest_version=latest_version,
                    quality_issues=usable_quality,
                )
            )
        return results

    def get_source_availability(self, slug: str) -> SourceAvailabilitySnapshot | None:
        if self._availability_cache is None:
            self._availability_cache = {
                source.slug: SourceAvailabilitySnapshot(
                    state=cast(
                        Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"],
                        source.state,
                    ),
                    has_usable_data=source.has_usable_data,
                    cache_age_seconds=source.cache_age_seconds,
                )
                for source in self.list_sources()
            }
        return self._availability_cache.get(slug)


class SystemStatusService:
    def __init__(
        self,
        database_probe: Callable[[], bool],
        redis_probe: Callable[[], bool],
        source_statuses: Callable[[], list[SourceStatus]],
        *,
        now: Callable[[], datetime] | None = None,
    ) -> None:
        self._database_probe = database_probe
        self._redis_probe = redis_probe
        self._source_statuses = source_statuses
        self._now = now or (lambda: datetime.now(UTC))

    def get_status(self) -> SystemStatus:
        database_available = self._database_probe()
        redis_available = self._redis_probe()
        sources: list[SourceStatus] = []
        if database_available:
            try:
                sources = self._source_statuses()
            except DatabaseUnavailableError:
                database_available = False

        return SystemStatus(
            service="oceanscope-api",
            version=__version__,
            overall_state=("READY" if database_available and redis_available else "DEGRADED"),
            checked_at=self._now(),
            database=SystemDependencyStatus(
                state="LIVE" if database_available else "OFFLINE",
                detail=(
                    "Database connectivity verified" if database_available else "DATA UNAVAILABLE"
                ),
            ),
            redis=SystemDependencyStatus(
                state="LIVE" if redis_available else "OFFLINE",
                detail="Redis connectivity verified" if redis_available else "DATA UNAVAILABLE",
            ),
            providers=tuple(_system_provider_status(source) for source in sources),
        )


def _system_provider_status(source: SourceStatus) -> SystemProviderStatus:
    version = source.latest_version
    return SystemProviderStatus(
        slug=source.slug,
        display_name=source.display_name,
        state=cast(
            Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"],
            source.state,
        ),
        availability=cast(
            Literal["AVAILABLE", "DATA UNAVAILABLE"],
            source.availability,
        ),
        cache_age_seconds=source.cache_age_seconds,
        freshness=source.freshness,
        source_published_at=version.published_at if version is not None else None,
        source_retrieved_at=version.retrieved_at if version is not None else None,
        latest_run=source.latest_run,
    )
