from __future__ import annotations

import threading
import time
from collections import deque

from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from oceanscope_api.core.errors import ProblemDetail
from oceanscope_api.core.settings import Settings

_DOCS_PATHS = frozenset({"/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json"})
_EXPENSIVE_PREFIXES = (
    "/data/refresh/",
    "/ocean/point",
    "/space/passes",
    "/risk/geofences",
    "/risk/indicators/",
    "/intelligence/brief",
)


def apply_security_headers(response: Response, request: Request) -> Response:
    """Attach baseline defensive HTTP headers to any response, including 500 handlers."""
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "geolocation=(), microphone=(), camera=()")
    if request.url.path not in _DOCS_PATHS:
        response.headers.setdefault(
            "Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'"
        )
    settings = getattr(request.app.state, "settings", None)
    is_prod = isinstance(settings, Settings) and settings.environment == "production"
    is_https = (
        request.url.scheme == "https"
        or (request.headers.get("x-forwarded-proto") or "").lower() == "https"
    )
    if is_prod or is_https:
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    return response


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach baseline defensive HTTP headers to every API response."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        response = await call_next(request)
        return apply_security_headers(response, request)


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Sliding-window per-client-IP rate limiter protecting standard and expensive routes."""

    def __init__(self, app: object, *, window_seconds: float = 60.0) -> None:
        super().__init__(app)  # type: ignore[arg-type]
        self._window = window_seconds
        self._lock = threading.Lock()
        self._buckets: dict[tuple[str, str], deque[float]] = {}

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        settings = getattr(request.app.state, "settings", None)
        if not isinstance(settings, Settings) or not settings.rate_limit_enabled:
            return await call_next(request)
        if request.url.path in {"/health/live", "/health/ready"}:
            return await call_next(request)
        if settings.environment == "test" and request.headers.get("x-test-rate-limit") != "1":
            return await call_next(request)

        client_ip = request.client.host if request.client and request.client.host else "unknown"
        is_expensive = request.method.upper() in {"POST", "PUT", "PATCH", "DELETE"} or any(
            request.url.path.startswith(prefix) for prefix in _EXPENSIVE_PREFIXES
        )
        bucket_kind = "expensive" if is_expensive else "standard"
        limit = (
            max(10, settings.rate_limit_per_minute // 4)
            if is_expensive
            else settings.rate_limit_per_minute
        )

        now = time.monotonic()
        cutoff = now - self._window
        retry_after: int | None = None

        with self._lock:
            if len(self._buckets) > 4096:
                stale_keys = [
                    key
                    for key, stamps in self._buckets.items()
                    if not stamps or stamps[-1] < cutoff
                ]
                for key in stale_keys:
                    self._buckets.pop(key, None)

            bucket = self._buckets.setdefault((client_ip, bucket_kind), deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                oldest = bucket[0]
                retry_after = max(1, int(self._window - (now - oldest) + 0.999))
            else:
                bucket.append(now)

        if retry_after is not None:
            problem = ProblemDetail(
                type="https://oceanscope.invalid/problems/rate-limit-exceeded",
                title="Too many requests",
                status=429,
                detail="Rate limit exceeded; retry after the indicated interval.",
                instance=request.url.path,
                correlation_id=getattr(request.state, "correlation_id", None),
            )
            return JSONResponse(
                status_code=429,
                content=problem.model_dump(mode="json", exclude_none=True),
                media_type="application/problem+json",
                headers={"Retry-After": str(retry_after)},
            )

        return await call_next(request)
