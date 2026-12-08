from datetime import UTC, datetime
from uuid import UUID

import pytest

from oceanscope_api.api.routes.ports import get_port, search_ports, summarize_ports
from oceanscope_api.core.errors import (
    InvalidQueryError,
    ResourceNotFoundError,
    SourceDataUnavailableError,
)
from oceanscope_api.main import app
from oceanscope_api.ports.contracts import (
    PortCountryCount,
    PortSearchQuery,
    PortSearchRecord,
    PortSearchResult,
    PortSummaryResult,
)
from oceanscope_api.ports.service import PortSearchService
from oceanscope_api.status.contracts import SourceAvailabilitySnapshot

NOW = datetime(2026, 9, 17, 9, 0, tzinfo=UTC)


def test_search_service_normalizes_user_filters() -> None:
    class StubRepository:
        query: PortSearchQuery | None = None

        def search(self, query: PortSearchQuery) -> PortSearchResult:
            self.query = query
            return PortSearchResult(records=(), total=0)

        def get_by_id(self, port_id: UUID) -> PortSearchRecord | None:
            return None

        def summarize(self, *, top_countries_limit: int = 10) -> PortSummaryResult | None:
            return None

    repository = StubRepository()
    service = PortSearchService(repository)

    service.search(
        PortSearchQuery(
            text="  test data port  ",
            country_code=" ts ",
            has_coordinates=True,
            min_longitude=100,
            min_latitude=10,
            max_longitude=130,
            max_latitude=40,
            limit=25,
            offset=50,
        )
    )

    assert repository.query == PortSearchQuery(
        text="test data port",
        country_code="TS",
        has_coordinates=True,
        min_longitude=100,
        min_latitude=10,
        max_longitude=130,
        max_latitude=40,
        limit=25,
        offset=50,
    )


@pytest.mark.parametrize(
    "search_query, message",
    [
        (PortSearchQuery(min_longitude=100), "all four"),
        (
            PortSearchQuery(
                min_longitude=130,
                min_latitude=10,
                max_longitude=100,
                max_latitude=40,
            ),
            "antimeridian",
        ),
        (
            PortSearchQuery(
                min_longitude=100,
                min_latitude=40,
                max_longitude=130,
                max_latitude=10,
            ),
            "min_latitude",
        ),
    ],
)
def test_search_service_rejects_invalid_viewport_bounds(
    search_query: PortSearchQuery, message: str
) -> None:
    class EmptyRepository:
        def search(self, query: PortSearchQuery) -> PortSearchResult:
            return PortSearchResult(records=(), total=0)

        def get_by_id(self, port_id: UUID) -> PortSearchRecord | None:
            return None

        def summarize(self, *, top_countries_limit: int = 10) -> PortSummaryResult | None:
            return None

    with pytest.raises(InvalidQueryError, match=message):
        PortSearchService(EmptyRepository()).search(search_query)


def test_search_service_rejects_expired_source_data() -> None:
    class EmptyRepository:
        def search(self, query: PortSearchQuery) -> PortSearchResult:
            return PortSearchResult(records=(), total=0)

        def get_by_id(self, port_id: UUID) -> PortSearchRecord | None:
            return None

        def summarize(self, *, top_countries_limit: int = 10) -> PortSummaryResult | None:
            return None

    class OfflineAvailability:
        def get_source_availability(self, slug: str) -> SourceAvailabilitySnapshot | None:
            assert slug == "unece-unlocode"
            return SourceAvailabilitySnapshot(
                state="OFFLINE", has_usable_data=False, cache_age_seconds=None
            )

    with pytest.raises(SourceDataUnavailableError, match="UN/LOCODE"):
        PortSearchService(EmptyRepository(), OfflineAvailability()).search(
            PortSearchQuery(limit=25, offset=0)
        )


def test_search_service_rejects_missing_source_data() -> None:
    class EmptyRepository:
        def search(self, query: PortSearchQuery) -> PortSearchResult:
            return PortSearchResult(records=(), total=0)

        def get_by_id(self, port_id: UUID) -> PortSearchRecord | None:
            return None

        def summarize(self, *, top_countries_limit: int = 10) -> PortSummaryResult | None:
            return None

    class MissingAvailability:
        def get_source_availability(self, slug: str) -> SourceAvailabilitySnapshot | None:
            assert slug == "unece-unlocode"
            return None

    with pytest.raises(SourceDataUnavailableError, match="UN/LOCODE"):
        PortSearchService(EmptyRepository(), MissingAvailability()).search(
            PortSearchQuery(limit=25, offset=0)
        )


class StubPortSearchService(PortSearchService):
    def __init__(self) -> None:
        pass

    def search(self, query: PortSearchQuery) -> PortSearchResult:
        assert query == PortSearchQuery(
            text="TEST DATA",
            country_code="ts",
            has_coordinates=True,
            min_longitude=100,
            min_latitude=10,
            max_longitude=130,
            max_latitude=40,
            limit=10,
            offset=20,
        )
        return PortSearchResult(
            total=1,
            records=(
                PortSearchRecord(
                    id=UUID("00000000-0000-0000-0000-000000000001"),
                    source_record_id="TST",
                    record_type="unlocode",
                    name="TEST DATA Port",
                    country_code="TS",
                    un_locode="TSTST",
                    longitude=45.5,
                    latitude=12.5667,
                    coordinate_accuracy="published_degrees_minutes",
                    function_code="1-------",
                    source_status="AA",
                    source_updated_value="2609",
                    quality_flags=("coverage_unknown",),
                    normalized_at=NOW,
                    source_slug="test-source",
                    source_display_name="TEST DATA Source",
                    source_url="https://example.test/source.csv",
                    attribution_text="TEST DATA attribution",
                    data_version="TEST-DATA-1",
                    schema_version="test-schema-v1",
                    published_at=NOW,
                    retrieved_at=NOW,
                    ingested_at=NOW,
                    source_state="LIVE",
                    cache_age_seconds=None,
                ),
            ),
        )


def test_port_search_endpoint_exposes_bounded_records_and_provenance() -> None:
    response = search_ports(
        StubPortSearchService(),
        q="TEST DATA",
        country_code="ts",
        has_coordinates=True,
        min_longitude=100,
        min_latitude=10,
        max_longitude=130,
        max_latitude=40,
        limit=10,
        offset=20,
    )

    payload = response.model_dump(mode="json")
    assert payload["total"] == 1
    assert payload["limit"] == 10
    assert payload["offset"] == 20
    record = payload["records"][0]
    assert record["un_locode"] == "TSTST"
    assert record["longitude"] == 45.5
    assert record["quality_flags"] == ["coverage_unknown"]
    assert record["provenance"]["source_slug"] == "test-source"
    assert record["provenance"]["source_state"] == "LIVE"
    assert "raw_record" not in record
    assert "artifact_reference" not in record["provenance"]


def test_port_search_endpoint_rejects_unbounded_page_size() -> None:
    operation = app.openapi()["paths"]["/ports"]["get"]
    parameters = {parameter["name"]: parameter for parameter in operation["parameters"]}

    assert parameters["limit"]["schema"]["maximum"] == 100
    assert parameters["offset"]["schema"]["maximum"] == 100_000
    for name in ("min_longitude", "min_latitude", "max_longitude", "max_latitude"):
        assert parameters[name]["required"] is False


def test_port_detail_and_summary_endpoints_preserve_provenance() -> None:
    port_id = UUID("00000000-0000-0000-0000-000000000001")
    sample_record = (
        StubPortSearchService()
        .search(
            PortSearchQuery(
                text="TEST DATA",
                country_code="ts",
                has_coordinates=True,
                min_longitude=100,
                min_latitude=10,
                max_longitude=130,
                max_latitude=40,
                limit=10,
                offset=20,
            )
        )
        .records[0]
    )

    class DetailRepo:
        def search(self, query: PortSearchQuery) -> PortSearchResult:
            return PortSearchResult(records=(), total=0)

        def get_by_id(self, requested_id: UUID) -> PortSearchRecord | None:
            return sample_record if requested_id == port_id else None

        def summarize(self, *, top_countries_limit: int = 10) -> PortSummaryResult | None:
            return PortSummaryResult(
                total_ports=25,
                geocoded_ports=20,
                country_count=3,
                top_countries=(
                    PortCountryCount(country_code="US", total_ports=12, geocoded_ports=10),
                    PortCountryCount(country_code="CN", total_ports=8, geocoded_ports=7),
                )[:top_countries_limit],
                source_slug="unece-unlocode",
                source_display_name="TEST DATA UN/LOCODE",
                source_url="https://example.test/unlocode",
                attribution_text="TEST DATA attribution",
                data_version="TEST-DATA-2025",
                schema_version="unlocode-v1",
                published_at=NOW,
                retrieved_at=NOW,
                ingested_at=NOW,
                source_state="LIVE",
                cache_age_seconds=None,
            )

    service = PortSearchService(DetailRepo())
    detail = get_port(port_id, service)
    assert detail.un_locode == "TSTST"
    assert detail.provenance.source_slug == "test-source"

    with pytest.raises(ResourceNotFoundError):
        service.get_port(UUID("00000000-0000-0000-0000-000000000999"))

    summary = summarize_ports(service, top_countries_limit=2)
    assert summary.content_label == "DERIVED"
    assert summary.total_ports == 25
    assert summary.top_countries[0].country_code == "US"

    with pytest.raises(InvalidQueryError, match="top_countries_limit"):
        service.summarize(top_countries_limit=0)
