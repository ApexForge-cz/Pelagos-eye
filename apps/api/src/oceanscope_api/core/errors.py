from typing import Any

import structlog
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


class UnauthorizedError(PermissionError):
    """Raised when an operator endpoint lacks valid authentication credentials."""


class ForbiddenError(PermissionError):
    """Raised when a caller is not authorized to perform the requested operation."""


class ConflictError(RuntimeError):
    """Raised when a request conflicts with current resource limits or concurrent state."""


class RateLimitExceededError(RuntimeError):
    """Raised when a client exceeds the configured request rate or cooldown window."""

    def __init__(self, message: str, *, retry_after_seconds: int = 60) -> None:
        super().__init__(message)
        self.retry_after_seconds = max(1, retry_after_seconds)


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


async def unauthorized_handler(
    request: Request,
    exc: UnauthorizedError,
) -> JSONResponse:
    problem = ProblemDetail(
        type="https://oceanscope.invalid/problems/unauthorized",
        title="Authentication required",
        status=401,
        detail=str(exc) or "Authentication is required.",
        instance=request.url.path,
        correlation_id=getattr(request.state, "correlation_id", None),
    )
    return JSONResponse(
        status_code=401,
        content=problem.model_dump(mode="json", exclude_none=True),
        media_type="application/problem+json",
        headers={"WWW-Authenticate": "Bearer"},
    )


async def forbidden_handler(
    request: Request,
    exc: ForbiddenError,
) -> JSONResponse:
    problem = ProblemDetail(
        type="https://oceanscope.invalid/problems/forbidden",
        title="Access denied",
        status=403,
        detail=str(exc) or "You are not permitted to perform this operation.",
        instance=request.url.path,
        correlation_id=getattr(request.state, "correlation_id", None),
    )
    return JSONResponse(
        status_code=403,
        content=problem.model_dump(mode="json", exclude_none=True),
        media_type="application/problem+json",
    )


async def conflict_handler(
    request: Request,
    exc: ConflictError,
) -> JSONResponse:
    problem = ProblemDetail(
        type="https://oceanscope.invalid/problems/conflict",
        title="Conflict",
        status=409,
        detail=str(exc) or "The request conflicts with current resource state.",
        instance=request.url.path,
        correlation_id=getattr(request.state, "correlation_id", None),
    )
    return JSONResponse(
        status_code=409,
        content=problem.model_dump(mode="json", exclude_none=True),
        media_type="application/problem+json",
    )


async def rate_limit_handler(
    request: Request,
    exc: RateLimitExceededError,
) -> JSONResponse:
    problem = ProblemDetail(
        type="https://oceanscope.invalid/problems/rate-limit-exceeded",
        title="Too many requests",
        status=429,
        detail=str(exc) or "Rate limit exceeded.",
        instance=request.url.path,
        correlation_id=getattr(request.state, "correlation_id", None),
    )
    return JSONResponse(
        status_code=429,
        content=problem.model_dump(mode="json", exclude_none=True),
        media_type="application/problem+json",
        headers={"Retry-After": str(exc.retry_after_seconds)},
    )


async def unhandled_exception_handler(
    request: Request,
    exc: Exception,
) -> JSONResponse:
    correlation_id = getattr(request.state, "correlation_id", None)
    structlog.get_logger("oceanscope.error").error(
        "unhandled_exception",
        path=request.url.path,
        method=request.method,
        correlation_id=correlation_id,
        exc_info=exc,
    )
    problem = ProblemDetail(
        type="https://oceanscope.invalid/problems/internal-error",
        title="Internal server error",
        status=500,
        detail="An unexpected internal error occurred.",
        instance=request.url.path,
        correlation_id=correlation_id,
    )
    response = JSONResponse(
        status_code=500,
        content=problem.model_dump(mode="json", exclude_none=True),
        media_type="application/problem+json",
    )
    from oceanscope_api.core.security import apply_security_headers

    return apply_security_headers(response, request)  # type: ignore[return-value]


def install_exception_handlers(application: FastAPI) -> None:
    application.add_exception_handler(RequestValidationError, validation_error_handler)  # type: ignore[arg-type]
    application.add_exception_handler(DatabaseUnavailableError, database_unavailable_handler)  # type: ignore[arg-type]
    application.add_exception_handler(InvalidQueryError, invalid_query_handler)  # type: ignore[arg-type]
    application.add_exception_handler(
        SourceDataUnavailableError,
        source_data_unavailable_handler,  # type: ignore[arg-type]
    )
    application.add_exception_handler(ResourceNotFoundError, resource_not_found_handler)  # type: ignore[arg-type]
    application.add_exception_handler(UnauthorizedError, unauthorized_handler)  # type: ignore[arg-type]
    application.add_exception_handler(ForbiddenError, forbidden_handler)  # type: ignore[arg-type]
    application.add_exception_handler(ConflictError, conflict_handler)  # type: ignore[arg-type]
    application.add_exception_handler(RateLimitExceededError, rate_limit_handler)  # type: ignore[arg-type]
    application.add_exception_handler(Exception, unhandled_exception_handler)
