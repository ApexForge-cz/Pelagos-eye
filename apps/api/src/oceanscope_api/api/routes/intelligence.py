from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from oceanscope_api.db.session import get_session
from oceanscope_api.earthquakes.repository import SqlAlchemyEarthquakeRepository
from oceanscope_api.earthquakes.service import EarthquakeSearchService
from oceanscope_api.history.analytics import (
    HistoryAnalyticsService,
    SqlAlchemyHistoryAnalyticsRepository,
)
from oceanscope_api.intelligence.service import (
    REGION_PRESETS,
    BriefTopic,
    GroundingStatus,
    IntelligenceBriefRequest,
    IntelligenceBriefService,
    ServiceEvidenceProvider,
    SourceStateLiteral,
)
from oceanscope_api.ports.repository import SqlAlchemyPortRepository
from oceanscope_api.ports.service import PortSearchService
from oceanscope_api.risk.engine import RiskEngineService, SqlAlchemyRiskRepository
from oceanscope_api.status.repository import SqlAlchemySourceStatusRepository
from oceanscope_api.status.service import SourceStatusService

router = APIRouter(prefix="/intelligence", tags=["intelligence"])


class RegionPresetResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    preset_id: str
    name: str
    description: str
    min_longitude: float
    min_latitude: float
    max_longitude: float
    max_latitude: float
    coverage_notes: list[str]


class RegionPresetsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    presets: list[RegionPresetResponse]


class BriefRequestBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preset_id: str | None = Field(default=None, max_length=64)
    region_label: str | None = Field(default=None, max_length=120)
    min_longitude: float | None = Field(default=None, ge=-180, le=180)
    min_latitude: float | None = Field(default=None, ge=-90, le=90)
    max_longitude: float | None = Field(default=None, ge=-180, le=180)
    max_latitude: float | None = Field(default=None, ge=-90, le=90)
    topic: BriefTopic = "overview"


class EvidenceRefResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    entity_type: Literal["port", "earthquake", "history_archive", "risk_indicator", "data_source"]
    entity_id: str
    label: str
    source_slug: str
    observed_at: datetime | None
    longitude: float | None
    latitude: float | None


class GroundedFindingResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    finding_id: str
    domain: Literal["ports", "seismic", "history", "risk", "coverage"]
    statement: str
    content_label: Literal["OBSERVED", "DERIVED", "MODEL DATA", "NO COVERAGE"]
    source_state: SourceStateLiteral
    confidence: Literal["high", "moderate", "limited"]
    evidence_refs: list[EvidenceRefResponse]


class CoverageEntryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    source_slug: str
    display_name: str
    source_state: SourceStateLiteral
    availability: Literal["AVAILABLE", "DATA UNAVAILABLE"]
    coverage_status: Literal["COVERED", "PARTIAL", "NO COVERAGE", "MODEL DATA", "DATA UNAVAILABLE"]
    data_version: str | None
    note: str


class IntelligenceBriefResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    brief_id: str
    algorithm_version: str
    content_label: Literal["DERIVED"]
    generated_at: datetime
    topic: BriefTopic
    region_label: str
    min_longitude: float
    min_latitude: float
    max_longitude: float
    max_latitude: float
    grounding_status: GroundingStatus
    summary: str
    refusal_or_caveat: str | None
    findings: list[GroundedFindingResponse]
    coverage_matrix: list[CoverageEntryResponse]
    disclaimer: str


def get_intelligence_service(
    session: Annotated[Session, Depends(get_session)],
) -> IntelligenceBriefService:
    status_service = SourceStatusService(SqlAlchemySourceStatusRepository(session))
    provider = ServiceEvidenceProvider(
        status_service=status_service,
        port_service=PortSearchService(SqlAlchemyPortRepository(session), status_service),
        earthquake_service=EarthquakeSearchService(
            SqlAlchemyEarthquakeRepository(session), status_service
        ),
        history_service=HistoryAnalyticsService(
            SqlAlchemyHistoryAnalyticsRepository(session), status_service
        ),
        risk_service=RiskEngineService(SqlAlchemyRiskRepository(session), status_service),
    )
    return IntelligenceBriefService(provider)


@router.get("/presets", response_model=RegionPresetsResponse)
def list_intelligence_presets() -> RegionPresetsResponse:
    """List verified maritime region presets with explicit coverage boundaries."""
    return RegionPresetsResponse(
        presets=[RegionPresetResponse.model_validate(item) for item in REGION_PRESETS]
    )


@router.post("/brief", response_model=IntelligenceBriefResponse)
def generate_intelligence_brief(
    payload: BriefRequestBody,
    service: Annotated[IntelligenceBriefService, Depends(get_intelligence_service)],
) -> IntelligenceBriefResponse:
    """Assemble a deterministic, citation-backed situation brief without hallucination."""
    brief = service.assemble_brief(
        IntelligenceBriefRequest(
            preset_id=payload.preset_id,
            region_label=payload.region_label,
            min_longitude=payload.min_longitude,
            min_latitude=payload.min_latitude,
            max_longitude=payload.max_longitude,
            max_latitude=payload.max_latitude,
            topic=payload.topic,
        )
    )
    return IntelligenceBriefResponse.model_validate(brief)
