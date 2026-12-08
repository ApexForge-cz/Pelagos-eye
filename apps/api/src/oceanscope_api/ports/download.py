from __future__ import annotations

from dataclasses import dataclass
from urllib.parse import urljoin

import httpx

from oceanscope_api.core.http import assert_safe_outbound_url
from oceanscope_api.ports.contracts import PortDownloadError

_REDIRECT_CODES = frozenset({301, 302, 303, 307, 308})


@dataclass(frozen=True)
class DownloadResponse:
    url: str
    content_type: str | None
    content: bytes


class HttpDownloader:
    def __init__(
        self,
        client: httpx.Client | None = None,
        *,
        timeout_seconds: float = 60.0,
        user_agent: str = "OceanScope/0.1 official-data-ingestion",
        max_redirects: int = 3,
    ) -> None:
        self._owns_client = client is None
        self._max_redirects = max_redirects
        self._client = client or httpx.Client(
            follow_redirects=False,
            timeout=httpx.Timeout(timeout_seconds),
            headers={"User-Agent": user_agent},
        )

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

    def get(self, url: str, *, max_bytes: int) -> DownloadResponse:
        try:
            current_url = assert_safe_outbound_url(url) if self._owns_client else url
            for hop in range(self._max_redirects + 1):
                with self._client.stream("GET", current_url) as response:
                    if response.status_code in _REDIRECT_CODES:
                        if hop >= self._max_redirects:
                            raise PortDownloadError("official artifact exceeded redirect limit")
                        location = response.headers.get("location")
                        if not location:
                            raise PortDownloadError("official redirect missing Location header")
                        next_url = urljoin(str(response.url), location)
                        current_url = (
                            assert_safe_outbound_url(next_url) if self._owns_client else next_url
                        )
                        continue

                    response.raise_for_status()
                    declared_length = response.headers.get("content-length")
                    if declared_length is not None and int(declared_length) > max_bytes:
                        raise PortDownloadError(
                            f"official artifact exceeds the {max_bytes}-byte download limit"
                        )

                    body = bytearray()
                    for chunk in response.iter_bytes():
                        body.extend(chunk)
                        if len(body) > max_bytes:
                            raise PortDownloadError(
                                f"official artifact exceeds the {max_bytes}-byte download limit"
                            )
                    return DownloadResponse(
                        url=str(response.url),
                        content_type=response.headers.get("content-type"),
                        content=bytes(body),
                    )
            raise PortDownloadError("official artifact redirect loop aborted")
        except PortDownloadError:
            raise
        except (httpx.HTTPError, RuntimeError, ValueError) as error:
            raise PortDownloadError(f"official download failed: {error}") from error

    def __enter__(self) -> HttpDownloader:
        return self

    def __exit__(self, *_args: object) -> None:
        self.close()
