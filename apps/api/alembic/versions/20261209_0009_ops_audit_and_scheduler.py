"""Add operator_audit_log and scheduled_sync_job tables for the Ops Console.

Revision ID: 20261209_0009
Revises: 20261208_0008
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "20261209_0009"
down_revision: str | Sequence[str] | None = "20261208_0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    json_document = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")

    op.create_table(
        "operator_audit_log",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("actor_identity", sa.String(length=120), nullable=False),
        sa.Column("auth_scheme", sa.String(length=40), nullable=False),
        sa.Column("action", sa.String(length=80), nullable=False),
        sa.Column("resource_type", sa.String(length=60), nullable=False),
        sa.Column("resource_id", sa.String(length=120), nullable=True),
        sa.Column("outcome", sa.String(length=20), nullable=False),
        sa.Column("http_method", sa.String(length=10), nullable=False),
        sa.Column("path", sa.String(length=200), nullable=False),
        sa.Column("summary", sa.String(length=400), nullable=False),
        sa.Column("details_json", json_document, nullable=False),
        sa.Column("client_host", sa.String(length=100), nullable=True),
        sa.Column("correlation_id", sa.String(length=64), nullable=True),
        sa.CheckConstraint(
            "outcome IN ('succeeded', 'failed', 'denied')",
            name="ck_operator_audit_log_outcome",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_operator_audit_log"),
    )
    op.create_index(
        "ix_operator_audit_log_occurred_at",
        "operator_audit_log",
        ["occurred_at"],
    )
    op.create_index(
        "ix_operator_audit_log_action",
        "operator_audit_log",
        ["action"],
    )
    op.create_index(
        "ix_operator_audit_log_outcome",
        "operator_audit_log",
        ["outcome"],
    )

    op.create_table(
        "scheduled_sync_job",
        sa.Column("job_key", sa.String(length=64), nullable=False),
        sa.Column("display_name", sa.String(length=120), nullable=False),
        sa.Column("source_slug", sa.String(length=80), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("interval_minutes", sa.Integer(), nullable=False),
        sa.Column(
            "min_interval_minutes",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("5"),
        ),
        sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("next_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "last_status",
            sa.String(length=20),
            nullable=False,
            server_default=sa.text("'idle'"),
        ),
        sa.Column("last_duration_seconds", sa.Float(), nullable=True),
        sa.Column("last_summary", sa.String(length=400), nullable=True),
        sa.Column("last_error", sa.String(length=400), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "interval_minutes BETWEEN 5 AND 1440",
            name="ck_scheduled_sync_job_interval_minutes_range",
        ),
        sa.CheckConstraint(
            "min_interval_minutes BETWEEN 5 AND 1440",
            name="ck_scheduled_sync_job_min_interval_minutes_range",
        ),
        sa.CheckConstraint(
            "last_status IN ('idle', 'running', 'succeeded', 'failed')",
            name="ck_scheduled_sync_job_last_status",
        ),
        sa.PrimaryKeyConstraint("job_key", name="pk_scheduled_sync_job"),
    )
    op.create_index("ix_scheduled_sync_job_enabled", "scheduled_sync_job", ["enabled"])


def downgrade() -> None:
    op.drop_index("ix_scheduled_sync_job_enabled", table_name="scheduled_sync_job")
    op.drop_table("scheduled_sync_job")
    op.drop_index("ix_operator_audit_log_outcome", table_name="operator_audit_log")
    op.drop_index("ix_operator_audit_log_action", table_name="operator_audit_log")
    op.drop_index("ix_operator_audit_log_occurred_at", table_name="operator_audit_log")
    op.drop_table("operator_audit_log")
