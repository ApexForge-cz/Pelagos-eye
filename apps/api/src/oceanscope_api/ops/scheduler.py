"""Background asyncio scheduler polling persisted ScheduledSyncJob definitions."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime

import structlog
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from oceanscope_api.core.errors import DatabaseUnavailableError, RateLimitExceededError
from oceanscope_api.core.settings import Settings
from oceanscope_api.db.session import get_engine
from oceanscope_api.ops.repository import SqlAlchemyOpsRepository
from oceanscope_api.ops.service import OpsService

logger = structlog.get_logger(__name__)


class ScheduledSyncRunner:
    """Polls due scheduled sync jobs in the background without blocking the event loop."""

    def __init__(self, settings: Settings, *, poll_interval_seconds: float = 30.0) -> None:
        self._settings = settings
        self._poll_interval_seconds = max(5.0, poll_interval_seconds)

    def _run_due_jobs_sync(self) -> int:
        if self._settings.database_url is None:
            return 0
        try:
            engine = get_engine()
        except DatabaseUnavailableError:
            return 0

        executed = 0
        try:
            with Session(engine) as session:
                repo = SqlAlchemyOpsRepository(session)
                service = OpsService(repo, settings=self._settings, session=session)
                jobs = repo.list_jobs()
                now = datetime.now(UTC)
                for job in jobs:
                    if not job.enabled or job.last_status == "running":
                        continue
                    if job.next_run_at is not None and job.next_run_at > now:
                        continue
                    try:
                        service.run_job_now(
                            job.job_key,
                            audit_actor="system:scheduler",
                            auth_scheme="internal-scheduler",
                            http_method="SCHED",
                            path=f"/ops/jobs/{job.job_key}/run",
                            client_host="127.0.0.1",
                            correlation_id=None,
                            enforce_cooldown=False,
                        )
                        executed += 1
                    except RateLimitExceededError:
                        continue
                    except Exception:
                        logger.warning(
                            "scheduled_sync_job_failed",
                            job_key=job.job_key,
                            exc_info=True,
                        )
        except (DatabaseUnavailableError, SQLAlchemyError):
            logger.debug("scheduled_sync_poll_db_unavailable")
        return executed

    async def run(self) -> None:
        """Continuously wake up and execute due jobs until cancelled."""
        # Allow application startup and migrations to finish before first poll.
        await asyncio.sleep(5.0)
        while True:
            try:
                await asyncio.to_thread(self._run_due_jobs_sync)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.warning("scheduled_sync_poll_error", exc_info=True)
            await asyncio.sleep(self._poll_interval_seconds)
