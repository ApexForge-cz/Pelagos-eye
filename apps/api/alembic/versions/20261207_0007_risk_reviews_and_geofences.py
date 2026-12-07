"""Add Phase 6 risk indicator review states and maritime geofences.

Revision ID: 20261207_0007
Revises: 20260917_0006
Create Date: 2026-12-07
"""

from collections.abc import Sequence

import geoalchemy2
import sqlalchemy as sa

from alembic import op

revision: str = "20261207_0007"
down_revision: str | Sequence[str] | None = "20260917_0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis")
    op.create_table(
        "risk_indicator_review",
        sa.Column("indicator_id", sa.String(length=64), nullable=False),
        sa.Column("rule_id", sa.String(length=80), nullable=False),
        sa.Column("rule_version", sa.String(length=40), nullable=False),
        sa.Column("review_status", sa.String(length=20), nullable=False),
        sa.Column("review_note", sa.Text(), nullable=True),
        sa.Column("reviewed_by", sa.String(length=100), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "review_status IN ('open', 'acknowledged', 'dismissed')",
            name="ck_risk_indicator_review_review_status",
        ),
        sa.PrimaryKeyConstraint("indicator_id", name="pk_risk_indicator_review"),
    )
    op.create_index("ix_risk_indicator_review_status", "risk_indicator_review", ["review_status"])
    op.create_index("ix_risk_indicator_review_updated", "risk_indicator_review", ["updated_at"])

    op.create_table(
        "maritime_geofence",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("min_longitude", sa.Float(), nullable=False),
        sa.Column("min_latitude", sa.Float(), nullable=False),
        sa.Column("max_longitude", sa.Float(), nullable=False),
        sa.Column("max_latitude", sa.Float(), nullable=False),
        sa.Column(
            "boundary",
            geoalchemy2.types.Geography(geometry_type="POLYGON", srid=4326, spatial_index=False),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "min_longitude BETWEEN -180 AND 180", name="ck_maritime_geofence_min_lon_range"
        ),
        sa.CheckConstraint(
            "max_longitude BETWEEN -180 AND 180", name="ck_maritime_geofence_max_lon_range"
        ),
        sa.CheckConstraint(
            "min_latitude BETWEEN -90 AND 90", name="ck_maritime_geofence_min_lat_range"
        ),
        sa.CheckConstraint(
            "max_latitude BETWEEN -90 AND 90", name="ck_maritime_geofence_max_lat_range"
        ),
        sa.CheckConstraint(
            "min_longitude < max_longitude", name="ck_maritime_geofence_ordered_lon"
        ),
        sa.CheckConstraint("min_latitude < max_latitude", name="ck_maritime_geofence_ordered_lat"),
        sa.PrimaryKeyConstraint("id", name="pk_maritime_geofence"),
    )
    op.create_index(
        "ix_maritime_geofence_boundary",
        "maritime_geofence",
        ["boundary"],
        postgresql_using="gist",
    )


def downgrade() -> None:
    op.drop_index("ix_maritime_geofence_boundary", table_name="maritime_geofence")
    op.drop_table("maritime_geofence")
    op.drop_index("ix_risk_indicator_review_updated", table_name="risk_indicator_review")
    op.drop_index("ix_risk_indicator_review_status", table_name="risk_indicator_review")
    op.drop_table("risk_indicator_review")
