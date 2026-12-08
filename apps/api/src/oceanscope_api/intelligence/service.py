from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal, Protocol

from oceanscope_api.core.errors import InvalidQueryError, SourceDataUnavailableError
from oceanscope_api.earthquakes.contracts import EarthquakeSearchQuery, EarthquakeSearchResult
from oceanscope_api.earthquakes.service import EarthquakeSearchService
from oceanscope_api.history.analytics import (
    HistoryAnalyticsFilter,
    HistoryAnalyticsService,
    HistorySummaryReport,
)
from oceanscope_api.ports.contracts import PortSearchQuery, PortSearchResult
from oceanscope_api.ports.service import PortSearchService
from oceanscope_api.risk.engine import RiskEngineService, RiskIndicatorsReport
from oceanscope_api.status.contracts import SourceStatus
from oceanscope_api.status.service import SourceStatusService

INTELLIGENCE_ALGORITHM_VERSION = "evidence-assembler-v1.0"
INTELLIGENCE_DISCLAIMER = (
    "Evidence-grounded analytical brief assembled deterministically from stored OceanScope "
    "records. Not a navigational, emergency, collision-avoidance, or regulatory advisory."
)

BriefTopic = Literal["overview", "ports", "seismic", "history", "risk"]
GroundingStatus = Literal["grounded", "partial_coverage", "insufficient_evidence"]
SourceStateLiteral = Literal["LIVE", "CACHED", "DELAYED", "OFFLINE"]


@dataclass(frozen=True)
class RegionPreset:
    preset_id: str
    name: str
    description: str
    min_longitude: float
    min_latitude: float
    max_longitude: float
    max_latitude: float
    coverage_notes: tuple[str, ...]


REGION_PRESETS: tuple[RegionPreset, ...] = (
    RegionPreset(
        preset_id="global",
        name="Global Maritime Overview",
        description="Global publishable UN/LOCODE ports and USGS seismic context.",
        min_longitude=-180.0,
        min_latitude=-85.0,
        max_longitude=180.0,
        max_latitude=85.0,
        coverage_notes=(
            "UN/LOCODE ports and USGS earthquakes have global scope.",
            "Historical AIS covers U.S. waters only; Live AIS pilot covers Gulf of Finland.",
        ),
    ),
    RegionPreset(
        preset_id="us-gulf-ais",
        name="U.S. Gulf / Mississippi Delta (Historical AIS)",
        description="Bounded NOAA MarineCadastre historical AIS archive corridor.",
        min_longitude=-91.5,
        min_latitude=27.5,
        max_longitude=-88.5,
        max_latitude=30.5,
        coverage_notes=(
            "Covered by bounded NOAA MarineCadastre U.S.-water historical AIS archive.",
            "Live AIS Pelyr pilot has NO COVERAGE in U.S. waters.",
        ),
    ),
    RegionPreset(
        preset_id="gulf-of-finland",
        name="Gulf of Finland (Live AIS Pilot)",
        description="Fixed Pelyr OPEN-AIS live maritime pilot box.",
        min_longitude=23.5,
        min_latitude=59.5,
        max_longitude=26.5,
        max_latitude=60.5,
        coverage_notes=(
            "Fixed Pelyr OPEN-AIS live pilot region (zero persistence, in-memory latest state).",
            "NOAA MarineCadastre historical AIS has NO COVERAGE outside U.S. waters.",
        ),
    ),
    RegionPreset(
        preset_id="east-asia",
        name="East Asia & Western Pacific",
        description="Major Asian port corridors and Western Pacific seismic belt.",
        min_longitude=105.0,
        min_latitude=15.0,
        max_longitude=146.0,
        max_latitude=45.0,
        coverage_notes=(
            "Covered by UN/LOCODE ports, USGS seismic feed, and Open-Meteo marine model.",
            "Historical AIS (U.S. waters) and Live AIS (Gulf of Finland) have NO COVERAGE here.",
        ),
    ),
    RegionPreset(
        preset_id="pacific-ring",
        name="North Pacific Seismic Corridor",
        description="High-seismicity Pacific rim ports and USGS hazard monitoring zone.",
        min_longitude=130.0,
        min_latitude=20.0,
        max_longitude=175.0,
        max_latitude=55.0,
        coverage_notes=(
            "Covered by USGS seismic events and UN/LOCODE ports.",
            "AIS feeds have NO COVERAGE in this basin.",
        ),
    ),
)

PRESETS_BY_ID = {preset.preset_id: preset for preset in REGION_PRESETS}


@dataclass(frozen=True)
class IntelligenceBriefRequest:
    preset_id: str | None = None
    region_label: str | None = None
    min_longitude: float | None = None
    min_latitude: float | None = None
    max_longitude: float | None = None
    max_latitude: float | None = None
    topic: BriefTopic = "overview"


@dataclass(frozen=True)
class EvidenceReference:
    entity_type: Literal["port", "earthquake", "history_archive", "risk_indicator", "data_source"]
    entity_id: str
    label: str
    source_slug: str
    observed_at: datetime | None
    longitude: float | None
    latitude: float | None


@dataclass(frozen=True)
class GroundedFinding:
    finding_id: str
    domain: Literal["ports", "seismic", "history", "risk", "coverage"]
    statement: str
    content_label: Literal["OBSERVED", "DERIVED", "MODEL DATA", "NO COVERAGE"]
    source_state: SourceStateLiteral
    confidence: Literal["high", "moderate", "limited"]
    evidence_refs: tuple[EvidenceReference, ...]


@dataclass(frozen=True)
class CoverageEntry:
    source_slug: str
    display_name: str
    source_state: SourceStateLiteral
    availability: Literal["AVAILABLE", "DATA UNAVAILABLE"]
    coverage_status: Literal["COVERED", "PARTIAL", "NO COVERAGE", "MODEL DATA", "DATA UNAVAILABLE"]
    data_version: str | None
    note: str


@dataclass(frozen=True)
class IntelligenceBrief:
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
    findings: tuple[GroundedFinding, ...]
    coverage_matrix: tuple[CoverageEntry, ...]
    disclaimer: str


class EvidenceProvider(Protocol):
    def list_sources(self) -> tuple[SourceStatus, ...]: ...

    def search_ports(self, query: PortSearchQuery) -> PortSearchResult: ...

    def search_earthquakes(self, query: EarthquakeSearchQuery) -> EarthquakeSearchResult: ...

    def summarize_history(self, filters: HistoryAnalyticsFilter) -> HistorySummaryReport: ...

    def evaluate_risks(self) -> RiskIndicatorsReport: ...


class ServiceEvidenceProvider:
    """Adapter pulling deterministic evidence exclusively from internal OceanScope services."""

    def __init__(
        self,
        *,
        status_service: SourceStatusService,
        port_service: PortSearchService,
        earthquake_service: EarthquakeSearchService,
        history_service: HistoryAnalyticsService,
        risk_service: RiskEngineService,
    ) -> None:
        self._status = status_service
        self._ports = port_service
        self._earthquakes = earthquake_service
        self._history = history_service
        self._risk = risk_service

    def list_sources(self) -> tuple[SourceStatus, ...]:
        return tuple(self._status.list_sources())

    def search_ports(self, query: PortSearchQuery) -> PortSearchResult:
        return self._ports.search(query)

    def search_earthquakes(self, query: EarthquakeSearchQuery) -> EarthquakeSearchResult:
        return self._earthquakes.search(query)

    def summarize_history(self, filters: HistoryAnalyticsFilter) -> HistorySummaryReport:
        return self._history.summarize(filters, bucket_minutes=2)

    def evaluate_risks(self) -> RiskIndicatorsReport:
        return self._risk.evaluate(limit=50)


class IntelligenceBriefService:
    """Assemble verifiable, citation-backed situation briefs with explicit refusal on gaps."""

    def __init__(self, evidence: EvidenceProvider) -> None:
        self._evidence = evidence

    def list_presets(self) -> tuple[RegionPreset, ...]:
        return REGION_PRESETS

    def assemble_brief(self, request: IntelligenceBriefRequest) -> IntelligenceBrief:
        label, min_lon, min_lat, max_lon, max_lat = _resolve_scope(request)
        now = datetime.now(UTC)

        sources = self._evidence.list_sources()
        sources_by_slug = {src.slug: src for src in sources}

        findings: list[GroundedFinding] = []
        caveats: list[str] = []
        usable_domains = 0
        missing_domains = 0

        # 1. Public ports evidence
        if request.topic in ("overview", "ports"):
            port_src = sources_by_slug.get("unece-unlocode")
            try:
                ports = self._evidence.search_ports(
                    PortSearchQuery(
                        has_coordinates=True,
                        min_longitude=min_lon,
                        min_latitude=min_lat,
                        max_longitude=max_lon,
                        max_latitude=max_lat,
                        limit=10,
                        offset=0,
                    )
                )
                usable_domains += 1
                port_state: SourceStateLiteral = (
                    _as_source_state(port_src.state) if port_src is not None else "CACHED"
                )
                refs = tuple(
                    EvidenceReference(
                        entity_type="port",
                        entity_id=str(rec.id),
                        label=f"{rec.name} ({rec.un_locode or rec.country_code})",
                        source_slug=rec.source_slug,
                        observed_at=rec.ingested_at,
                        longitude=rec.longitude,
                        latitude=rec.latitude,
                    )
                    for rec in ports.records[:5]
                )
                sample_names = ", ".join(rec.name for rec in ports.records[:3])
                statement = (
                    f"{ports.total} geocoded public UN/LOCODE locations fall inside {label}"
                    + (f" (including {sample_names})." if sample_names else ".")
                    + " UN/LOCODE covers trade/transport locations, not exclusively deep-sea ports."
                )
                findings.append(
                    GroundedFinding(
                        finding_id=_finding_id("ports", label, str(ports.total)),
                        domain="ports",
                        statement=statement,
                        content_label="OBSERVED",
                        source_state=port_state,
                        confidence="high" if ports.total > 0 else "moderate",
                        evidence_refs=refs,
                    )
                )
            except SourceDataUnavailableError:
                missing_domains += 1
                caveats.append("UNECE UN/LOCODE port catalog is currently DATA UNAVAILABLE.")

        # 2. Seismic context evidence (strictly bounded <= 30-day window)
        if request.topic in ("overview", "seismic"):
            eq_src = sources_by_slug.get("usgs-earthquakes")
            eq_end = (
                eq_src.latest_usable_run.finished_at
                if eq_src is not None
                and eq_src.latest_usable_run is not None
                and eq_src.latest_usable_run.finished_at is not None
                else now
            )
            eq_start = eq_end - timedelta(days=30)
            try:
                eqs = self._evidence.search_earthquakes(
                    EarthquakeSearchQuery(
                        min_longitude=min_lon,
                        min_latitude=min_lat,
                        max_longitude=max_lon,
                        max_latitude=max_lat,
                        start_at=eq_start,
                        end_at=eq_end,
                        limit=100,
                        offset=0,
                    )
                )
                usable_domains += 1
                eq_state: SourceStateLiteral = (
                    _as_source_state(eq_src.state) if eq_src is not None else "CACHED"
                )
                refs = tuple(
                    EvidenceReference(
                        entity_type="earthquake",
                        entity_id=ev.event_id,
                        label=f"M{ev.magnitude:.1f} {ev.place or ev.event_id}"
                        if ev.magnitude is not None
                        else (ev.place or ev.event_id),
                        source_slug=ev.source_slug,
                        observed_at=ev.event_time,
                        longitude=ev.longitude,
                        latitude=ev.latitude,
                    )
                    for ev in eqs.records[:5]
                )
                if eqs.total > 0:
                    strongest = max(
                        eqs.records,
                        key=lambda ev: ev.magnitude if ev.magnitude is not None else -1.0,
                    )
                    mag_text = (
                        f"M{strongest.magnitude:.1f}"
                        if strongest.magnitude is not None
                        else "unrated magnitude"
                    )
                    strongest_label = strongest.place or strongest.event_id
                    sample_qualifier = (
                        f"strongest in latest {len(eqs.records)} events"
                        if eqs.total > len(eqs.records)
                        else "strongest in window"
                    )
                    statement = (
                        f"{eqs.total} stored USGS seismic events intersect {label}; "
                        f"{sample_qualifier} is {mag_text} ({strongest_label})."
                    )
                else:
                    statement = (
                        f"No stored USGS seismic events intersect {label} in the stored feed."
                    )
                findings.append(
                    GroundedFinding(
                        finding_id=_finding_id("seismic", label, str(eqs.total)),
                        domain="seismic",
                        statement=statement,
                        content_label="OBSERVED",
                        source_state=eq_state,
                        confidence="high",
                        evidence_refs=refs,
                    )
                )
            except SourceDataUnavailableError:
                missing_domains += 1
                caveats.append("USGS earthquake feed is currently DATA UNAVAILABLE.")

        # 3. Historical AIS analytics evidence (explicit U.S. waters boundary!)
        history_coverage_status: Literal["COVERED", "PARTIAL", "NO COVERAGE", "MODEL DATA"] = (
            "NO COVERAGE"
        )
        if request.topic in ("overview", "history"):
            try:
                hist = self._evidence.summarize_history(
                    HistoryAnalyticsFilter(
                        min_longitude=min_lon,
                        min_latitude=min_lat,
                        max_longitude=max_lon,
                        max_latitude=max_lat,
                    )
                )
                if hist.coverage_status == "COVERED":
                    history_coverage_status = "COVERED"
                    usable_domains += 1
                    mean_text = (
                        f"{hist.mean_sog_knots:.1f} kt"
                        if hist.mean_sog_knots is not None
                        else "unavailable"
                    )
                    findings.append(
                        GroundedFinding(
                            finding_id=_finding_id("history", label, str(hist.total_positions)),
                            domain="history",
                            statement=(
                                f"Bounded U.S.-water historical AIS archive contains "
                                f"{hist.total_positions} positions across {hist.unique_vessels} "
                                f"distinct MMSI transponders in {label} (mean SOG {mean_text}; "
                                f"{hist.denominator_description})."
                            ),
                            content_label="DERIVED",
                            source_state=hist.provenance.source_state,
                            confidence="high",
                            evidence_refs=(
                                EvidenceReference(
                                    entity_type="history_archive",
                                    entity_id=hist.provenance.data_version,
                                    label=f"MarineCadastre {hist.provenance.data_version}",
                                    source_slug=hist.provenance.source_slug,
                                    observed_at=hist.coverage.latest_at,
                                    longitude=(
                                        hist.coverage.min_longitude + hist.coverage.max_longitude
                                    )
                                    / 2,
                                    latitude=(
                                        hist.coverage.min_latitude + hist.coverage.max_latitude
                                    )
                                    / 2,
                                ),
                            ),
                        )
                    )
                else:
                    missing_domains += 1
                    caveats.append(
                        "NO COVERAGE for historical AIS in this region: NOAA MarineCadastre "
                        "covers bounded U.S. waters only."
                    )
                    findings.append(
                        GroundedFinding(
                            finding_id=_finding_id("history-nocov", label, "none"),
                            domain="coverage",
                            statement=(
                                f"Historical AIS has NO COVERAGE in {label}; OceanScope does not "
                                "substitute zeros or inferred traffic outside U.S. waters."
                            ),
                            content_label="NO COVERAGE",
                            source_state=hist.provenance.source_state,
                            confidence="limited",
                            evidence_refs=(),
                        )
                    )
            except SourceDataUnavailableError:
                missing_domains += 1
                caveats.append("Historical AIS archive is currently DATA UNAVAILABLE.")

        # 4. Risk engine indicators intersecting scope
        if request.topic in ("overview", "risk"):
            risk_slugs = {"usgs-earthquakes", "noaa-marinecadastre-ais", "open-meteo-marine"}
            risk_sources = [src for src in sources if src.slug in risk_slugs]
            usable_risk_sources = [src for src in risk_sources if src.has_usable_data]
            if risk_sources and not usable_risk_sources:
                missing_domains += 1
                caveats.append(
                    "Risk evaluation sources (USGS/AIS/Open-Meteo) are currently DATA UNAVAILABLE."
                )
            else:
                risk_report = self._evidence.evaluate_risks()
                if not usable_risk_sources and risk_report.total_indicators == 0:
                    missing_domains += 1
                    caveats.append(
                        "Risk evaluation sources (USGS/AIS/Open-Meteo) are currently "
                        "DATA UNAVAILABLE."
                    )
                else:
                    in_scope = [
                        ind
                        for ind in risk_report.indicators
                        if min_lon <= ind.longitude <= max_lon
                        and min_lat <= ind.latitude <= max_lat
                    ]
                    usable_domains += 1
                    refs = tuple(
                        EvidenceReference(
                            entity_type="risk_indicator",
                            entity_id=ind.indicator_id,
                            label=f"[{ind.rule_id}] {ind.title}",
                            source_slug=ind.source_slug,
                            observed_at=ind.observed_at,
                            longitude=ind.longitude,
                            latitude=ind.latitude,
                        )
                        for ind in in_scope[:5]
                    )
                    open_count = sum(1 for ind in in_scope if ind.review_status == "open")
                    statement = (
                        f"{len(in_scope)} deterministic review indicators fall inside {label} "
                        f"({open_count} open for analyst review). Indicators highlight thresholds "
                        "for verification and do not assert intent or operational emergency."
                    )
                    fallback_state: SourceStateLiteral = (
                        _as_source_state(usable_risk_sources[0].state)
                        if usable_risk_sources
                        else "CACHED"
                    )
                    findings.append(
                        GroundedFinding(
                            finding_id=_finding_id("risk", label, str(len(in_scope))),
                            domain="risk",
                            statement=statement,
                            content_label="DERIVED",
                            source_state=in_scope[0].source_state if in_scope else fallback_state,
                            confidence="high" if in_scope else "moderate",
                            evidence_refs=refs,
                        )
                    )

        coverage_matrix = _build_coverage_matrix(sources, history_coverage_status)

        if usable_domains == 0:
            grounding_status: GroundingStatus = "insufficient_evidence"
            summary = (
                f"Unable to generate grounded situational conclusions for {label} because no "
                "required data sources are currently available inside approved freshness bounds."
            )
            refusal_or_caveat: str | None = (
                "Refused speculative summary: " + " ".join(caveats)
                if caveats
                else "Refused speculative summary: all queried sources are OFFLINE."
            )
        elif caveats or missing_domains > 0:
            grounding_status = "partial_coverage"
            summary = (
                f"Grounded partial situational brief for {label} assembled from "
                f"{usable_domains} verified data domain(s) with explicit coverage caveats."
            )
            refusal_or_caveat = " ".join(caveats)
        else:
            grounding_status = "grounded"
            summary = (
                f"Grounded maritime situational brief for {label} assembled deterministically "
                f"from {usable_domains} verified OceanScope data domains."
            )
            refusal_or_caveat = None

        brief_id = _finding_id(
            "brief",
            request.topic,
            label,
            f"{min_lon:.2f},{min_lat:.2f},{max_lon:.2f},{max_lat:.2f}",
            now.strftime("%Y%m%d%H%M"),
        )
        return IntelligenceBrief(
            brief_id=brief_id,
            algorithm_version=INTELLIGENCE_ALGORITHM_VERSION,
            content_label="DERIVED",
            generated_at=now,
            topic=request.topic,
            region_label=label,
            min_longitude=min_lon,
            min_latitude=min_lat,
            max_longitude=max_lon,
            max_latitude=max_lat,
            grounding_status=grounding_status,
            summary=summary,
            refusal_or_caveat=refusal_or_caveat,
            findings=tuple(findings),
            coverage_matrix=coverage_matrix,
            disclaimer=INTELLIGENCE_DISCLAIMER,
        )


def _resolve_scope(
    request: IntelligenceBriefRequest,
) -> tuple[str, float, float, float, float]:
    if request.preset_id is not None:
        preset = PRESETS_BY_ID.get(request.preset_id)
        if preset is None:
            raise InvalidQueryError(f"unknown region preset: {request.preset_id}")
        return (
            request.region_label.strip()
            if request.region_label and request.region_label.strip()
            else preset.name,
            preset.min_longitude,
            preset.min_latitude,
            preset.max_longitude,
            preset.max_latitude,
        )
    bounds = (
        request.min_longitude,
        request.min_latitude,
        request.max_longitude,
        request.max_latitude,
    )
    if all(value is None for value in bounds):
        preset = PRESETS_BY_ID["global"]
        return (
            request.region_label.strip()
            if request.region_label and request.region_label.strip()
            else preset.name,
            preset.min_longitude,
            preset.min_latitude,
            preset.max_longitude,
            preset.max_latitude,
        )
    if not all(value is not None for value in bounds):
        raise InvalidQueryError(
            "all four custom bounding-box coordinates must be provided together"
        )
    min_lon, min_lat, max_lon, max_lat = bounds
    assert min_lon is not None and min_lat is not None
    assert max_lon is not None and max_lat is not None
    if not all(math.isfinite(val) for val in (min_lon, min_lat, max_lon, max_lat)):
        raise InvalidQueryError("custom bounds must be finite numbers")
    if not -180.0 <= min_lon < max_lon <= 180.0:
        raise InvalidQueryError("min_longitude must be less than max_longitude within [-180, 180]")
    if not -90.0 <= min_lat < max_lat <= 90.0:
        raise InvalidQueryError("min_latitude must be less than max_latitude within [-90, 90]")
    label = (
        request.region_label.strip()
        if request.region_label and request.region_label.strip()
        else f"Viewport ({min_lon:.1f}..{max_lon:.1f}, {min_lat:.1f}..{max_lat:.1f})"
    )
    return label, min_lon, min_lat, max_lon, max_lat


def _build_coverage_matrix(
    sources: tuple[SourceStatus, ...],
    history_status: Literal["COVERED", "PARTIAL", "NO COVERAGE", "MODEL DATA", "DATA UNAVAILABLE"],
) -> tuple[CoverageEntry, ...]:
    entries: list[CoverageEntry] = []
    for src in sources:
        cov: Literal["COVERED", "PARTIAL", "NO COVERAGE", "MODEL DATA", "DATA UNAVAILABLE"]
        note: str
        if src.slug == "open-meteo-marine":
            cov = "MODEL DATA" if src.has_usable_data else "DATA UNAVAILABLE"
            note = "Numerical ocean model; coastal grid resolution caveats apply."
        elif src.slug == "noaa-marinecadastre-ais":
            cov = history_status if src.has_usable_data else "DATA UNAVAILABLE"
            note = "Bounded U.S.-water historical archive only; not global."
        elif src.slug == "nga-world-port-index":
            cov = "NO COVERAGE"
            note = "Internal reference only; public exposure gated pending terms review."
        elif src.has_usable_data:
            cov = "COVERED"
            note = "Global publishable reference catalog."
        else:
            cov = "DATA UNAVAILABLE"
            note = "Currently unavailable or outside approved freshness TTL."
        availability: Literal["AVAILABLE", "DATA UNAVAILABLE"] = (
            "AVAILABLE" if src.availability == "AVAILABLE" else "DATA UNAVAILABLE"
        )
        entries.append(
            CoverageEntry(
                source_slug=src.slug,
                display_name=src.display_name,
                source_state=_as_source_state(src.state),
                availability=availability,
                coverage_status=cov,
                data_version=src.latest_version.data_version if src.latest_version else None,
                note=note,
            )
        )
    return tuple(entries)


def _as_source_state(value: str) -> SourceStateLiteral:
    if value == "LIVE":
        return "LIVE"
    if value == "CACHED":
        return "CACHED"
    if value == "DELAYED":
        return "DELAYED"
    return "OFFLINE"


def _finding_id(*parts: str) -> str:
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:24]
