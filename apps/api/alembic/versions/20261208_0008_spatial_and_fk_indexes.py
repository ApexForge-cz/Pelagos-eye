"""Add functional geometry GiST indexes and hot foreign-key/filter B-tree indexes.

Revision ID: 20261208_0008
Revises: 20261207_0007
Create Date: 2026-12-08
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20261208_0008"
down_revision: str | Sequence[str] | None = "20261207_0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Functional GiST indexes matching ST_Intersects(location::geometry, ST_MakeEnvelope(...))
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_port_source_record_location_geom "
        "ON port_source_record USING gist ((location::geometry))"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_earthquake_event_location_geom "
        "ON earthquake_event USING gist ((location::geometry))"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_historical_ais_position_location_geom "
        "ON historical_ais_position USING gist ((location::geometry))"
    )

    # Hot foreign-key and filter B-tree indexes
    op.create_index(
        "ix_port_source_record_ingestion_run_id",
        "port_source_record",
        ["ingestion_run_id"],
    )
    op.create_index(
        "ix_earthquake_event_ingestion_run_id",
        "earthquake_event",
        ["ingestion_run_id"],
    )
    op.create_index(
        "ix_earthquake_event_magnitude",
        "earthquake_event",
        ["magnitude"],
    )
    op.create_index(
        "ix_marine_forecast_point_ingestion_run_id",
        "marine_forecast_point",
        ["ingestion_run_id"],
    )
    op.create_index(
        "ix_marine_forecast_point_requested_coords",
        "marine_forecast_point",
        ["requested_latitude", "requested_longitude"],
    )
    op.create_index(
        "ix_historical_ais_position_ingestion_run_id",
        "historical_ais_position",
        ["ingestion_run_id"],
    )
    op.create_index(
        "ix_historical_ais_position_vessel_type",
        "historical_ais_position",
        ["vessel_type"],
    )
    op.create_index(
        "ix_ingestion_run_source_version_id",
        "ingestion_run",
        ["source_version_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_ingestion_run_source_version_id", table_name="ingestion_run")
    op.drop_index("ix_historical_ais_position_vessel_type", table_name="historical_ais_position")
    op.drop_index(
        "ix_historical_ais_position_ingestion_run_id",
        table_name="historical_ais_position",
    )
    op.drop_index("ix_marine_forecast_point_requested_coords", table_name="marine_forecast_point")
    op.drop_index("ix_marine_forecast_point_ingestion_run_id", table_name="marine_forecast_point")
    op.drop_index("ix_earthquake_event_magnitude", table_name="earthquake_event")
    op.drop_index("ix_earthquake_event_ingestion_run_id", table_name="earthquake_event")
    op.drop_index("ix_port_source_record_ingestion_run_id", table_name="port_source_record")
    op.execute("DROP INDEX IF EXISTS ix_historical_ais_position_location_geom")
    op.execute("DROP INDEX IF EXISTS ix_earthquake_event_location_geom")
    op.execute("DROP INDEX IF EXISTS ix_port_source_record_location_geom")
