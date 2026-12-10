"""Safe bounded outbound HTTP client, URL sanitization, single-flight, and refresh cooldowns."""

from __future__ import annotations

import ipaddress
import threading
import time
from collections.abc import Callable
from typing import Any, TypeVar
from urllib.parse import urljoin, urlsplit

import httpx

T = TypeVar("T")

_REDIRECT_STATUS_CODES = frozenset({301, 302, 303, 307, 308})
_BLOCKED_HOSTNAMES = frozenset({"localhost", "localhost.localdomain"})


def validate_public_http_url(
    url: str | None, *, require_https: bool = False, max_length: int = 2048
) -> str | None:
    """Validate an external HTTP(S) URL for safe client rendering and storage."""
    if not isinstance(url, str):
        return None
    cleaned = url.strip()
    if not cleaned or len(cleaned) > max_length:
        return None
    if any(ch in cleaned for ch in ("\r", "\n", "\x00")):
        return None
    try:
        parsed = urlsplit(cleaned)
        _ = parsed.port
    except ValueError:
        return None
    allowed_schemes = {"https"} if require_https else {"http", "https"}
    if parsed.scheme.lower() not in allowed_schemes:
        return None
    if not parsed.hostname or parsed.username is not None or parsed.password is not None:
        return None
    return cleaned


def assert_safe_outbound_url(url: str, *, allow_http: bool = False) -> str:
    """Reject non-HTTP(S) schemes and private/loopback/link-local literal hosts."""
    validated = validate_public_http_url(url, require_https=not allow_http, max_length=8192)
    if validated is None:
        raise RuntimeError("Outbound URL failed scheme/host safety validation")
    hostname = (urlsplit(validated).hostname or "").strip().lower()
    if (
        hostname in _BLOCKED_HOSTNAMES
        or hostname.endswith(".local")
        or hostname.endswith(".internal")
    ):
        raise RuntimeError("Outbound URL targets a blocked local/internal hostname")
    try:
        ip = ipaddress.ip_address(hostname)
    except ValueError:
        ip = None
    if ip is not None and (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    ):
        raise RuntimeError("Outbound URL targets a blocked non-public IP address")
    return validated


def safe_bounded_get(
    url: str,
    *,
    params: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    timeout_seconds: float = 12.0,
    max_bytes: int = 8 * 1024 * 1024,
    max_redirects: int = 3,
    allow_404_none: bool = False,
    allow_http: bool = False,
) -> bytes | None:
    """Execute a bounded GET request validating every redirect hop and streaming byte count."""
    current_url = assert_safe_outbound_url(url, allow_http=allow_http)
    current_params = params
    timeout = httpx.Timeout(timeout_seconds)

    with httpx.Client(timeout=timeout, follow_redirects=False) as client:
        for hop in range(max_redirects + 1):
            with client.stream("GET", current_url, params=current_params, headers=headers) as resp:
                if resp.status_code in _REDIRECT_STATUS_CODES:
                    if hop >= max_redirects:
                        raise RuntimeError(f"Upstream exceeded redirect limit ({max_redirects})")
                    location = resp.headers.get("location")
                    if not location:
                        raise RuntimeError("Upstream redirect missing Location header")
                    next_url = urljoin(str(resp.url), location)
                    current_url = assert_safe_outbound_url(next_url, allow_http=allow_http)
                    current_params = None
                    continue

                if allow_404_none and resp.status_code == 404:
                    return None
                if resp.status_code >= 400:
                    raise RuntimeError(f"Upstream HTTP {resp.status_code}")

                declared = resp.headers.get("content-length")
                if declared is not None:
                    try:
                        if int(declared) > max_bytes:
                            raise RuntimeError(f"Upstream response exceeds {max_bytes}-byte limit")
                    except ValueError:
                        pass

                body = bytearray()
                for chunk in resp.iter_bytes():
                    body.extend(chunk)
                    if len(body) > max_bytes:
                        raise RuntimeError(f"Upstream response exceeds {max_bytes}-byte limit")
                return bytes(body)

    raise RuntimeError("Upstream redirect handling failed")


class _InFlightCall:
    def __init__(self) -> None:
        self.done = threading.Event()
        self.result: Any = None
        self.error: BaseException | None = None


class SingleFlight:
    """Coalesce concurrent upstream fetches for the same key into a single in-flight call."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._calls: dict[str, _InFlightCall] = {}

    def do(self, key: str, fn: Callable[[], T]) -> T:
        with self._lock:
            existing = self._calls.get(key)
            if existing is not None:
                is_owner = False
                call = existing
            else:
                call = _InFlightCall()
                self._calls[key] = call
                is_owner = True

        if not is_owner:
            call.done.wait()
            if call.error is not None:
                raise call.error
            return call.result  # type: ignore[no-any-return]

        try:
            call.result = fn()
            return call.result  # type: ignore[no-any-return]
        except BaseException as exc:
            call.error = exc
            raise
        finally:
            with self._lock:
                self._calls.pop(key, None)
            call.done.set()


class RefreshCooldown:
    """Enforce a minimum interval between operator-forced refreshes for a key."""

    def __init__(self, min_interval_seconds: float = 20.0) -> None:
        self._min_interval = min_interval_seconds
        self._lock = threading.Lock()
        self._last_refresh: dict[str, float] = {}

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self._lock:
            last = self._last_refresh.get(key)
            if last is not None and (now - last) < self._min_interval:
                return False
            self._last_refresh[key] = now
            return True

    def remaining_seconds(self, key: str) -> int:
        now = time.monotonic()
        with self._lock:
            last = self._last_refresh.get(key)
            if last is None:
                return 0
            remaining = self._min_interval - (now - last)
            return max(0, int(remaining + 0.999))
