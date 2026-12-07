from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from geoalchemy2 import Geography
from sqlalchemy import CheckConstraint, DateTime, Float, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from oceanscope_api.db.base import Base
from oceanscope_api.provenance.models import utc_now

REVIEW_STATUSES = ("open", "acknowledged", "dismissed")


class RiskIndicatorReview(Base):
    """Persisted human-review state for deterministic risk indicators."""

    __tablename__ = "risk_indicator_review"
    __table_args__ = (
        CheckConstraint(
            "review_status IN ('open', 'acknowledged', 'dismissed')",
            name="review_status",
        ),
        Index("ix_risk_indicator_review_status", "review_status"),
        Index("ix_risk_indicator_review_updated", "updated_at"),
    )

    indicator_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    rule_id: Mapped[str] = mapped_column(String(80), nullable=False)
    rule_version: Mapped[str] = mapped_column(String(40), nullable=False)
    review_status: Mapped[str] = mapped_column(String(20), nullable=False, default="open")
    review_note: Mapped[str | None] = mapped_column(Text)
    reviewed_by: Mapped[str | None] = mapped_column(String(100))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False
    )


class MaritimeGeofence(Base):
    """User-defined WGS 84 bounding polygon for bounded maritime review zones."""

    __tablename__ = "maritime_geofence"
    __table_args__ = (
        CheckConstraint("min_longitude BETWEEN -180 AND 180", name="min_lon_range"),
        CheckConstraint("max_longitude BETWEEN -180 AND 180", name="max_lon_range"),
        CheckConstraint("min_latitude BETWEEN -90 AND 90", name="min_lat_range"),
        CheckConstraint("max_latitude BETWEEN -90 AND 90", name="max_lat_range"),
        CheckConstraint("min_longitude < max_longitude", name="ordered_lon"),
        CheckConstraint("min_latitude < max_latitude", name="ordered_lat"),
        Index("ix_maritime_geofence_boundary", "boundary", postgresql_using="gist"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    min_longitude: Mapped[float] = mapped_column(Float, nullable=False)
    min_latitude: Mapped[float] = mapped_column(Float, nullable=False)
    max_longitude: Mapped[float] = mapped_column(Float, nullable=False)
    max_latitude: Mapped[float] = mapped_column(Float, nullable=False)
    boundary: Mapped[Any] = mapped_column(
        Geography(geometry_type="POLYGON", srid=4326, spatial_index=False), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )
