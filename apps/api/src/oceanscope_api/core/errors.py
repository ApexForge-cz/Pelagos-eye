from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict


class DatabaseUnavailableError(RuntimeError):
    """Raised when a database-backed API cannot safely answer a request."""


class InvalidQueryError(ValueError):
    """Raised when query parameters are individually valid but inconsistent together."""


class SourceDataUnavailableError(RuntimeError):
    """Raised when stored source data is outside its approved freshness window."""


class ResourceNotFoundError(LookupError):
    """Raised when a requested resource does not exist or is not publishable."""


class ProblemDetail(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: str = "about:blank"
    title: str
    status: int
    detail: str
    instance: str
    correlation_id: str | None = None
    errors: list[dict[str, Any]] | None = None


async def validation_error_handler(
    request: Request,
    exc: RequestValidationError,
) -> JSONResponse:
    problem = ProblemDetail(
        type="https://oceanscope.invalid/problems/request-validation",
        title="Request validation failed",
        status=422,
        detail="The request did not satisfy the endpoint contract.",
        instance=request.url.path,
        correlation_id=getattr(request.state, "correlation_id", None),
        errors=[dict(error) for error in exc.errors()],
    )
    return JSONResponse(
        status_code=problem.status,
        content=problem.model_dump(mode="json", exclude_none=True),
        media_type="application/problem+json",
    )


async def database_unavailable_handler(
    request: Request,
    _: DatabaseUnavailableError,
) -> JSONResponse:
    problem = ProblemDetail(
        type="https://oceanscope.invalid/problems/database-unavailable",
        title="Database unavailable",
        status=503,
        detail="The requested data is currently unavailable.",
        instance=request.url.path,
        correlation_id=getattr(request.state, "correlation_id", None),
    )
    return JSONResponse(
        status_code=problem.status,
        content=problem.model_dump(mode="json", exclude_none=True),
        media_type="application/problem+json",
    )


async def invalid_query_handler(request: Request, exc: InvalidQueryError) -> JSONResponse:
    problem = ProblemDetail(
        type="https://oceanscope.invalid/problems/invalid-query",
        title="Invalid query",
        status=422,
        detail=str(exc),
        instance=request.url.path,
        correlation_id=getattr(request.state, "correlation_id", None),
    )
    return JSONResponse(
        status_code=problem.status,
        content=problem.model_dump(mode="json", exclude_none=True),
        media_type="application/problem+json",
    )


async def source_data_unavailable_handler(
    request: Request,
    _: SourceDataUnavailableError,
) -> JSONResponse:
    problem = ProblemDetail(
        type="https://oceanscope.invalid/problems/source-data-unavailable",
        title="Source data unavailable",
        status=503,
        detail="The requested source data is outside its approved freshness window.",
        instance=request.url.path,
        correlation_id=getattr(request.state, "correlation_id", None),
    )
    return JSONResponse(
        status_code=problem.status,
        content=problem.model_dump(mode="json", exclude_none=True),
        media_type="application/problem+json",
    )


async def resource_not_found_handler(
    request: Request,
    exc: ResourceNotFoundError,
) -> JSONResponse:
    problem = ProblemDetail(
        type="https://oceanscope.invalid/problems/not-found",
        title="Resource not found",
        status=404,
        detail=str(exc) or "The requested resource was not found.",
        instance=request.url.path,
        correlation_id=getattr(request.state, "correlation_id", None),
    )
    return JSONResponse(
        status_code=problem.status,
        content=problem.model_dump(mode="json", exclude_none=True),
        media_type="application/problem+json",
    )


def install_exception_handlers(application: FastAPI) -> None:
    application.add_exception_handler(RequestValidationError, validation_error_handler)  # type: ignore[arg-type]
    application.add_exception_handler(DatabaseUnavailableError, database_unavailable_handler)  # type: ignore[arg-type]
    application.add_exception_handler(InvalidQueryError, invalid_query_handler)  # type: ignore[arg-type]
    application.add_exception_handler(
        SourceDataUnavailableError,
        source_data_unavailable_handler,  # type: ignore[arg-type]
    )
    application.add_exception_handler(ResourceNotFoundError, resource_not_found_handler)  # type: ignore[arg-type]
