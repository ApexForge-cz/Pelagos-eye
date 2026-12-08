from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from oceanscope_api.core.auth import OperatorPrincipal, require_operator_access
from oceanscope_api.db.session import get_session
from oceanscope_api.ops.repository import NewAuditLogCommand, record_audit_safe
from oceanscope_api.risk.engine import (
    RISK_RULE_REGISTRY,
    CreateGeofenceCommand,
    ReviewStatus,
    RiskEngineService,
    Severity,
    SqlAlchemyRiskRepository,
)
from oceanscope_api.status.repository import SqlAlchemySourceStatusRepository
from oceanscope_api.status.service import SourceStatusService

router = APIRouter(prefix="/risk", tags=["risk"])


class RiskRuleResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    rule_id: str
    rule_version: str
    title: str
    category: Literal["seismic", "ais_motion", "ais_coverage", "marine_environment"]
    source_slug: str
    content_label: Literal["DERIVED", "MODEL DATA"]
    default_severity: Severity
    parameters: dict[str, Any]
    description: str
    disclaimer: str


class RiskRulesListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rules: list[RiskRuleResponse]


class RiskIndicatorResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    indicator_id: str
    rule_id: str
    rule_version: str
    severity: Severity
    title: str
    summary: str
    observed_at: datetime
    window_start: datetime
    window_end: datetime
    longitude: float
    latitude: float
    source_slug: str
    source_state: Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"]
    content_label: Literal["DERIVED", "MODEL DATA"]
    evidence: dict[str, Any]
    disclaimer: str
    review_status: ReviewStatus
    review_note: str | None
    reviewed_by: str | None
    review_updated_at: datetime | None


class RiskIndicatorsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    engine_version: str
    generated_at: datetime
    total_indicators: int
    counts_by_rule: dict[str, int]
    counts_by_severity: dict[str, int]
    counts_by_review_status: dict[str, int]
    indicators: list[RiskIndicatorResponse]


class UpdateReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rule_id: str = Field(min_length=1, max_length=80)
    review_status: ReviewStatus
    review_note: str | None = Field(default=None, max_length=500)
    reviewed_by: str | None = Field(default=None, max_length=100)


class ReviewStateResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    indicator_id: str
    review_status: ReviewStatus
    review_note: str | None
    reviewed_by: str | None
    updated_at: datetime


class CreateGeofenceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=400)
    min_longitude: float = Field(ge=-180, le=180)
    min_latitude: float = Field(ge=-90, le=90)
    max_longitude: float = Field(ge=-180, le=180)
    max_latitude: float = Field(ge=-90, le=90)


class GeofenceResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID
    name: str
    description: str | None
    min_longitude: float
    min_latitude: float
    max_longitude: float
    max_latitude: float
    created_at: datetime
    historical_ais_positions: int
    historical_ais_vessels: int
    public_ports_inside: int


class GeofenceListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    geofences: list[GeofenceResponse]


def get_risk_engine_service(
    session: Annotated[Session, Depends(get_session)],
) -> RiskEngineService:
    return RiskEngineService(
        SqlAlchemyRiskRepository(session),
        SourceStatusService(SqlAlchemySourceStatusRepository(session)),
    )


@router.get("/rules", response_model=RiskRulesListResponse)
def list_risk_rules() -> RiskRulesListResponse:
    """List versioned deterministic rules and their explicit analytical disclaimers."""
    return RiskRulesListResponse(
        rules=[RiskRuleResponse.model_validate(rule) for rule in RISK_RULE_REGISTRY]
    )


@router.get("/indicators", response_model=RiskIndicatorsResponse)
def list_risk_indicators(
    service: Annotated[RiskEngineService, Depends(get_risk_engine_service)],
    rule_id: str | None = None,
    severity: Severity | None = None,
    review_status: ReviewStatus | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> RiskIndicatorsResponse:
    """Evaluate deterministic indicators for human review with persisted review states."""
    report = service.evaluate(
        rule_id=rule_id,
        severity=severity,
        review_status=review_status,
        limit=limit,
    )
    return RiskIndicatorsResponse.model_validate(report)


def _session_from_risk_service(service: RiskEngineService) -> Session | None:
    repo = getattr(service, "_repository", None)
    if isinstance(repo, SqlAlchemyRiskRepository):
        return repo._session
    return None


@router.patch("/indicators/{indicator_id}/review", response_model=ReviewStateResponse)
def update_indicator_review(
    request: Request,
    indicator_id: str,
    payload: UpdateReviewRequest,
    principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    service: Annotated[RiskEngineService, Depends(get_risk_engine_service)],
) -> ReviewStateResponse:
    """Record a human review decision (open, acknowledged, or dismissed) for an indicator."""
    effective_reviewer = principal.identity if principal.authenticated else payload.reviewed_by
    saved = service.update_review(
        indicator_id=indicator_id,
        rule_id=payload.rule_id,
        review_status=payload.review_status,
        review_note=payload.review_note,
        reviewed_by=effective_reviewer,
    )
    record_audit_safe(
        _session_from_risk_service(service),
        NewAuditLogCommand(
            actor_identity=principal.identity,
            auth_scheme=principal.auth_scheme,
            action="risk.review",
            resource_type="risk_indicator",
            resource_id=indicator_id,
            outcome="succeeded",
            http_method=request.method,
            path=request.url.path,
            summary=f"复核风险告警 [{indicator_id}] -> {payload.review_status}",
            details={"rule_id": payload.rule_id, "review_status": payload.review_status},
            client_host=request.client.host if request.client is not None else None,
            correlation_id=request.headers.get("x-correlation-id"),
        ),
    )
    return ReviewStateResponse.model_validate(saved)


@router.get("/geofences", response_model=GeofenceListResponse)
def list_geofences(
    service: Annotated[RiskEngineService, Depends(get_risk_engine_service)],
) -> GeofenceListResponse:
    """List bounded maritime review geofences with PostGIS containment counts."""
    return GeofenceListResponse(
        geofences=[GeofenceResponse.model_validate(item) for item in service.list_geofences()]
    )


@router.post(
    "/geofences",
    response_model=GeofenceResponse,
    status_code=201,
)
def create_geofence(
    request: Request,
    payload: CreateGeofenceRequest,
    principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    service: Annotated[RiskEngineService, Depends(get_risk_engine_service)],
) -> GeofenceResponse:
    """Create a bounded WGS 84 review geofence evaluated with PostGIS geography."""
    created = service.create_geofence(
        CreateGeofenceCommand(
            name=payload.name,
            description=payload.description,
            min_longitude=payload.min_longitude,
            min_latitude=payload.min_latitude,
            max_longitude=payload.max_longitude,
            max_latitude=payload.max_latitude,
        )
    )
    record_audit_safe(
        _session_from_risk_service(service),
        NewAuditLogCommand(
            actor_identity=principal.identity,
            auth_scheme=principal.auth_scheme,
            action="geofence.create",
            resource_type="geofence",
            resource_id=str(created.id),
            outcome="succeeded",
            http_method=request.method,
            path=request.url.path,
            summary=f"新建电子围栏 [{created.name}]",
            details={
                "name": created.name,
                "bounds": [
                    created.min_longitude,
                    created.min_latitude,
                    created.max_longitude,
                    created.max_latitude,
                ],
            },
            client_host=request.client.host if request.client is not None else None,
            correlation_id=request.headers.get("x-correlation-id"),
        ),
    )
    return GeofenceResponse.model_validate(created)


@router.delete(
    "/geofences/{geofence_id}",
    status_code=204,
)
def delete_geofence(
    request: Request,
    geofence_id: UUID,
    principal: Annotated[OperatorPrincipal, Depends(require_operator_access)],
    service: Annotated[RiskEngineService, Depends(get_risk_engine_service)],
) -> Response:
    """Delete a user-defined review geofence."""
    service.delete_geofence(geofence_id)
    record_audit_safe(
        _session_from_risk_service(service),
        NewAuditLogCommand(
            actor_identity=principal.identity,
            auth_scheme=principal.auth_scheme,
            action="geofence.delete",
            resource_type="geofence",
            resource_id=str(geofence_id),
            outcome="succeeded",
            http_method=request.method,
            path=request.url.path,
            summary=f"删除电子围栏 [{geofence_id}]",
            details={"geofence_id": str(geofence_id)},
            client_host=request.client.host if request.client is not None else None,
            correlation_id=request.headers.get("x-correlation-id"),
        ),
    )
    return Response(status_code=204)
