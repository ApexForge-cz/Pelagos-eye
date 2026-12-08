"""Operator authorization, anti-CSRF checks, and safe diagnostic sanitization."""

from __future__ import annotations

import hmac
import re
from dataclasses import dataclass

from fastapi import Request

from oceanscope_api.core.errors import ForbiddenError, UnauthorizedError
from oceanscope_api.core.http import RefreshCooldown
from oceanscope_api.core.settings import Settings, get_settings

LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "localhost", "testclient"})
MUTATING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

_PATH_LIKE_RE = re.compile(r"(?:[A-Za-z]:\\[^\s'\"]+|/(?:[A-Za-z0-9._-]+/){2,}[^\s'\"]*)")
_URL_CREDENTIALS_RE = re.compile(r"(https?://)([^/@\s]+)@", re.IGNORECASE)
_REFRESH_COOLDOWN = RefreshCooldown(min_interval_seconds=20.0)


@dataclass(frozen=True, slots=True)
class OperatorPrincipal:
    authenticated: bool
    identity: str
    auth_scheme: str


def _resolve_settings(request: Request) -> Settings:
    settings = getattr(request.app.state, "settings", None)
    return settings if isinstance(settings, Settings) else get_settings()


def _extract_presented_token(request: Request) -> str | None:
    auth_header = request.headers.get("authorization")
    if auth_header:
        scheme, _, value = auth_header.partition(" ")
        if scheme.lower() == "bearer" and value.strip():
            return value.strip()
    token_header = request.headers.get("x-oceanscope-operator-token")
    if token_header and token_header.strip():
        return token_header.strip()
    return None


def _is_loopback_request(request: Request) -> bool:
    client = request.client
    if client is None or not client.host:
        return False
    return client.host in LOOPBACK_HOSTS


def _passes_csrf_check(request: Request, settings: Settings) -> bool:
    method = request.method.upper()
    if method not in MUTATING_METHODS:
        return True
    sec_fetch_site = (request.headers.get("sec-fetch-site") or "").strip().lower()
    if sec_fetch_site == "cross-site":
        return False
    origin = request.headers.get("origin")
    if origin:
        origin_clean = origin.strip()
        if origin_clean.lower() == "null":
            return False
        if settings.cors_origin_list and origin_clean not in settings.cors_origin_list:
            return False

    # Browser simple-request CSRF can only fire POST with form/text content types;
    # PATCH/PUT/DELETE always trigger CORS preflight.
    if method != "POST":
        return True
    if request.headers.get("x-oceanscope-request"):
        return True
    content_type = (request.headers.get("content-type") or "").split(";", 1)[0].strip().lower()
    if content_type == "application/json":
        return True
    return settings.environment == "test" and not origin and content_type == ""


def require_operator_access(request: Request) -> OperatorPrincipal:
    """Enforce operator authentication/authorization on mutating and operational routes.

    - When ``OCEANSCOPE_OPERATOR_TOKEN`` is configured: always require a valid Bearer
      or ``X-OceanScope-Operator-Token`` header using constant-time comparison.
    - In ``production`` without a configured token: fail closed with HTTP 403.
    - In ``development`` / ``test`` without a configured token: allow explicit loopback
      callers only and enforce anti-CSRF headers on mutating HTTP methods.
    """
    settings = _resolve_settings(request)
    configured_secret = settings.operator_token

    if configured_secret is not None:
        presented = _extract_presented_token(request)
        if presented is None:
            raise UnauthorizedError(
                "Operator authentication is required for this endpoint (Bearer token missing)."
            )
        if not hmac.compare_digest(presented, configured_secret.get_secret_value()):
            raise ForbiddenError("Invalid operator authentication credentials.")
        return OperatorPrincipal(
            authenticated=True,
            identity="operator:token",
            auth_scheme="bearer-token",
        )

    if settings.environment == "production":
        raise ForbiddenError(
            "Operator endpoints are disabled in production until "
            "OCEANSCOPE_OPERATOR_TOKEN is configured."
        )

    if not _is_loopback_request(request):
        raise ForbiddenError(
            "Operator endpoints accept loopback clients only unless "
            "OCEANSCOPE_OPERATOR_TOKEN is configured."
        )

    if not _passes_csrf_check(request, settings):
        raise ForbiddenError(
            "Cross-site or non-JSON mutating request rejected; provide "
            "Content-Type: application/json or X-OceanScope-Request."
        )

    return OperatorPrincipal(
        authenticated=False,
        identity=f"local:{settings.environment}",
        auth_scheme="loopback-local",
    )


def can_force_refresh(request: Request, *, cooldown_key: str | None = None) -> bool:
    """Return True only when the caller is authorized and outside refresh cooldown."""
    try:
        require_operator_access(request)
    except (UnauthorizedError, ForbiddenError):
        return False
    if cooldown_key is None:
        return True
    settings = _resolve_settings(request)
    if settings.environment == "test" and request.headers.get("x-test-cooldown") != "1":
        return True
    return _REFRESH_COOLDOWN.allow(cooldown_key)


def sanitize_failure_reason(reason: str | None) -> str | None:
    """Strip filesystem paths, embedded URL credentials, and oversized transport details."""
    if not reason:
        return None
    cleaned = _URL_CREDENTIALS_RE.sub(r"\1[redacted]@", reason.strip())
    cleaned = _PATH_LIKE_RE.sub("[internal-path]", cleaned)
    cleaned = re.sub(r"[\r\n\t]+", " ", cleaned)
    if len(cleaned) > 220:
        cleaned = cleaned[:217].rstrip() + "..."
    return cleaned or None
