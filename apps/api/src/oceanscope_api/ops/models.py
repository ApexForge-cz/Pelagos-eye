from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    Index,
    Integer,
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from oceanscope_api.db.base import Base
from oceanscope_api.provenance.models import JSON_DOCUMENT, utc_now

AUDIT_OUTCOMES = ("succeeded", "failed", "denied")
JOB_STATUSES = ("idle", "running", "succeeded", "failed")


class OperatorAuditLog(Base):
    """Persisted operator audit trail for operational and governance mutations."""

    __tablename__ = "operator_audit_log"
    __table_args__ = (
        CheckConstraint(
            "outcome IN ('succeeded', 'failed', 'denied')",
            name="outcome",
        ),
        Index("ix_operator_audit_log_occurred_at", "occurred_at"),
        Index("ix_operator_audit_log_action", "action"),
        Index("ix_operator_audit_log_outcome", "outcome"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )
    actor_identity: Mapped[str] = mapped_column(String(120), nullable=False)
    auth_scheme: Mapped[str] = mapped_column(String(40), nullable=False)
    action: Mapped[str] = mapped_column(String(80), nullable=False)
    resource_type: Mapped[str] = mapped_column(String(60), nullable=False)
    resource_id: Mapped[str | None] = mapped_column(String(120))
    outcome: Mapped[str] = mapped_column(String(20), nullable=False)
    http_method: Mapped[str] = mapped_column(String(10), nullable=False)
    path: Mapped[str] = mapped_column(String(200), nullable=False)
    summary: Mapped[str] = mapped_column(String(400), nullable=False)
    details_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_DOCUMENT, default=dict, nullable=False
    )
    client_host: Mapped[str | None] = mapped_column(String(100))
    correlation_id: Mapped[str | None] = mapped_column(String(64))


class ScheduledSyncJob(Base):
    """Persisted configuration and run telemetry for periodic official-source sync jobs."""

    __tablename__ = "scheduled_sync_job"
    __table_args__ = (
        CheckConstraint("interval_minutes BETWEEN 5 AND 1440", name="interval_minutes_range"),
        CheckConstraint(
            "min_interval_minutes BETWEEN 5 AND 1440", name="min_interval_minutes_range"
        ),
        CheckConstraint(
            "last_status IN ('idle', 'running', 'succeeded', 'failed')",
            name="last_status",
        ),
        Index("ix_scheduled_sync_job_enabled", "enabled"),
    )

    job_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    source_slug: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    interval_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    min_interval_minutes: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    next_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_status: Mapped[str] = mapped_column(String(20), default="idle", nullable=False)
    last_duration_seconds: Mapped[float | None] = mapped_column(Float)
    last_summary: Mapped[str | None] = mapped_column(String(400))
    last_error: Mapped[str | None] = mapped_column(String(400))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False
    )
