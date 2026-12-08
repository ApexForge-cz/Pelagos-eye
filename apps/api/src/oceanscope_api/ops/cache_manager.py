"""Real Redis and in-memory live-provider cache inspection and scoped clearing."""

from __future__ import annotations

from contextlib import suppress
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal, cast

from redis import Redis
from redis.exceptions import RedisError

from oceanscope_api.aviation.service import get_aviation_flight_service
from oceanscope_api.core.errors import InvalidQueryError
from oceanscope_api.core.settings import Settings, get_settings
from oceanscope_api.fintraffic.service import get_fintraffic_ais_service
from oceanscope_api.hazards.eonet import get_eonet_service
from oceanscope_api.hazards.gdacs import get_gdacs_hazard_service
from oceanscope_api.ocean.buoys import get_ndbc_buoy_service
from oceanscope_api.ocean.cables import get_submarine_cable_service
from oceanscope_api.ocean.weather_field import get_weather_field_service
from oceanscope_api.space.aurora import get_aurora_service
from oceanscope_api.space.celestrak import get_satellite_service

CACHE_MODULE_KEYS: tuple[str, ...] = (
    "weather_field",
    "fintraffic_ais",
    "aviation_flights",
    "gdacs_hazards",
    "nasa_eonet",
    "noaa_ndbc_buoys",
    "submarine_cables",
    "celestrak_satellites",
    "noaa_aurora",
)

VALID_CACHE_SCOPES: frozenset[str] = frozenset({"all", "redis", *CACHE_MODULE_KEYS})


@dataclass(frozen=True, slots=True)
class ProviderCacheStatus:
    module: str
    display_name: str
    cached_entries: int
    last_retrieved_at: datetime | None
    age_seconds: int | None


@dataclass(frozen=True, slots=True)
class RedisStatusSnapshot:
    state: Literal["LIVE", "OFFLINE"]
    configured: bool
    db_size: int | None
    oceanscope_keys: int | None
    used_memory_bytes: int | None
    used_memory_human: str | None
    uptime_seconds: int | None
    detail: str


@dataclass(frozen=True, slots=True)
class CacheClearResult:
    scope: str
    cleared_memory_entries: int
    cleared_redis_keys: int
    affected_modules: tuple[str, ...]
    cleared_at: datetime


def _age_seconds(now: datetime, retrieved_at: datetime | None) -> int | None:
    if retrieved_at is None:
        return None
    return max(0, int((now - retrieved_at).total_seconds()))


def _max_dt(*values: datetime | None) -> datetime | None:
    present = [dt for dt in values if dt is not None]
    return max(present) if present else None


def inspect_provider_caches(now: datetime | None = None) -> tuple[ProviderCacheStatus, ...]:
    """Return real in-memory cache occupancy across live external-provider singletons."""
    current = now or datetime.now(UTC)
    results: list[ProviderCacheStatus] = []

    weather = get_weather_field_service()
    with weather._lock:
        w_count = (
            (1 if weather._cached_field is not None else 0)
            + (1 if weather._cached_global_grid is not None else 0)
            + len(weather._point_cache)
        )
        w_dt = _max_dt(
            weather._cached_field.retrieved_at if weather._cached_field else None,
            weather._cached_global_grid.retrieved_at if weather._cached_global_grid else None,
            *(item.retrieved_at for item in weather._point_cache.values()),
        )
    results.append(
        ProviderCacheStatus(
            module="weather_field",
            display_name="Open-Meteo 气象风场与全球网格缓存",
            cached_entries=w_count,
            last_retrieved_at=w_dt,
            age_seconds=_age_seconds(current, w_dt),
        )
    )

    fintraffic = get_fintraffic_ais_service()
    with fintraffic._lock:
        ft_count = (
            (1 if fintraffic._snapshot is not None else 0)
            + (1 if fintraffic._meta_cache is not None else 0)
            + (1 if fintraffic._port_calls_cache is not None else 0)
        )
        ft_dt = _max_dt(
            fintraffic._snapshot.retrieved_at if fintraffic._snapshot else None,
            fintraffic._meta_cache[0] if fintraffic._meta_cache else None,
            fintraffic._port_calls_cache[0] if fintraffic._port_calls_cache else None,
        )
    results.append(
        ProviderCacheStatus(
            module="fintraffic_ais",
            display_name="Fintraffic 波罗的海 AIS 与靠港缓存",
            cached_entries=ft_count,
            last_retrieved_at=ft_dt,
            age_seconds=_age_seconds(current, ft_dt),
        )
    )

    aviation = get_aviation_flight_service()
    with aviation._lock:
        av_count = (1 if aviation._snapshot is not None else 0) + len(aviation._route_cache)
        av_dt = aviation._snapshot.retrieved_at if aviation._snapshot else None
    results.append(
        ProviderCacheStatus(
            module="aviation_flights",
            display_name="adsb.lol 独立航班与航线缓存",
            cached_entries=av_count,
            last_retrieved_at=av_dt,
            age_seconds=_age_seconds(current, av_dt),
        )
    )

    gdacs = get_gdacs_hazard_service()
    with gdacs._lock:
        gd_count = 1 if gdacs._snapshot is not None else 0
        gd_dt = gdacs._snapshot.retrieved_at if gdacs._snapshot else None
    results.append(
        ProviderCacheStatus(
            module="gdacs_hazards",
            display_name="GDACS 全球热带气旋与多灾预警缓存",
            cached_entries=gd_count,
            last_retrieved_at=gd_dt,
            age_seconds=_age_seconds(current, gd_dt),
        )
    )

    eonet = get_eonet_service()
    with eonet._lock:
        eo_count = 1 if eonet._cached is not None else 0
        eo_dt = eonet._cached_at
    results.append(
        ProviderCacheStatus(
            module="nasa_eonet",
            display_name="NASA EONET 地球自然事件缓存",
            cached_entries=eo_count,
            last_retrieved_at=eo_dt,
            age_seconds=_age_seconds(current, eo_dt),
        )
    )

    buoys = get_ndbc_buoy_service()
    with buoys._lock:
        bu_count = 1 if buoys._cached is not None else 0
        bu_dt = buoys._cached_at
    results.append(
        ProviderCacheStatus(
            module="noaa_ndbc_buoys",
            display_name="NOAA NDBC 实体浮标实测缓存",
            cached_entries=bu_count,
            last_retrieved_at=bu_dt,
            age_seconds=_age_seconds(current, bu_dt),
        )
    )

    cables = get_submarine_cable_service()
    with cables._lock:
        cb_count = 1 if cables._snapshot is not None else 0
        cb_dt = cables._snapshot.retrieved_at if cables._snapshot else None
    results.append(
        ProviderCacheStatus(
            module="submarine_cables",
            display_name="TeleGeography 跨洋海底光缆缓存",
            cached_entries=cb_count,
            last_retrieved_at=cb_dt,
            age_seconds=_age_seconds(current, cb_dt),
        )
    )

    satellites = get_satellite_service()
    with satellites._lock:
        sat_count = (1 if satellites._raw_cache is not None else 0) + len(satellites._pass_cache)
        sat_dt = satellites._raw_cache[0] if satellites._raw_cache else None
    results.append(
        ProviderCacheStatus(
            module="celestrak_satellites",
            display_name="CelesTrak 卫星轨道与过境缓存",
            cached_entries=sat_count,
            last_retrieved_at=sat_dt,
            age_seconds=_age_seconds(current, sat_dt),
        )
    )

    aurora = get_aurora_service()
    with aurora._lock:
        au_count = 1 if aurora._cached is not None else 0
        au_dt = aurora._cached_at
    results.append(
        ProviderCacheStatus(
            module="noaa_aurora",
            display_name="NOAA SWPC 极光与地磁暴缓存",
            cached_entries=au_count,
            last_retrieved_at=au_dt,
            age_seconds=_age_seconds(current, au_dt),
        )
    )

    return tuple(results)


def _clear_single_provider_cache(module: str) -> int:
    if module == "weather_field":
        weather = get_weather_field_service()
        with weather._lock:
            cleared = (
                (1 if weather._cached_field is not None else 0)
                + (1 if weather._cached_global_grid is not None else 0)
                + len(weather._point_cache)
            )
            weather._cached_field = None
            weather._cached_global_grid = None
            weather._point_cache.clear()
            return cleared
    if module == "fintraffic_ais":
        fintraffic = get_fintraffic_ais_service()
        with fintraffic._lock:
            cleared = (
                (1 if fintraffic._snapshot is not None else 0)
                + (1 if fintraffic._meta_cache is not None else 0)
                + (1 if fintraffic._port_calls_cache is not None else 0)
            )
            fintraffic._snapshot = None
            fintraffic._meta_cache = None
            fintraffic._port_calls_cache = None
            return cleared
    if module == "aviation_flights":
        aviation = get_aviation_flight_service()
        with aviation._lock:
            cleared = (1 if aviation._snapshot is not None else 0) + len(aviation._route_cache)
            aviation._snapshot = None
            aviation._route_cache.clear()
            return cleared
    if module == "gdacs_hazards":
        gdacs = get_gdacs_hazard_service()
        with gdacs._lock:
            cleared = 1 if gdacs._snapshot is not None else 0
            gdacs._snapshot = None
            return cleared
    if module == "nasa_eonet":
        eonet = get_eonet_service()
        with eonet._lock:
            cleared = 1 if eonet._cached is not None else 0
            eonet._cached = None
            eonet._cached_at = None
            return cleared
    if module == "noaa_ndbc_buoys":
        buoys = get_ndbc_buoy_service()
        with buoys._lock:
            cleared = 1 if buoys._cached is not None else 0
            buoys._cached = None
            buoys._cached_at = None
            return cleared
    if module == "submarine_cables":
        cables = get_submarine_cable_service()
        with cables._lock:
            cleared = 1 if cables._snapshot is not None else 0
            cables._snapshot = None
            return cleared
    if module == "celestrak_satellites":
        satellites = get_satellite_service()
        with satellites._lock:
            cleared = (1 if satellites._raw_cache is not None else 0) + len(satellites._pass_cache)
            satellites._raw_cache = None
            satellites._pass_cache.clear()
            return cleared
    if module == "noaa_aurora":
        aurora = get_aurora_service()
        with aurora._lock:
            cleared = 1 if aurora._cached is not None else 0
            aurora._cached = None
            aurora._cached_at = None
            return cleared
    return 0


def _open_redis(settings: Settings) -> Redis | None:
    if settings.redis_url is None:
        return None
    try:
        return Redis.from_url(
            settings.redis_url.get_secret_value(),
            socket_connect_timeout=1.5,
            socket_timeout=1.5,
            decode_responses=True,
        )
    except (RedisError, ValueError):
        return None


def inspect_redis_status(settings: Settings | None = None) -> RedisStatusSnapshot:
    """Query real Redis connection, memory, and key-count telemetry."""
    resolved = settings or get_settings()
    if resolved.redis_url is None:
        return RedisStatusSnapshot(
            state="OFFLINE",
            configured=False,
            db_size=None,
            oceanscope_keys=None,
            used_memory_bytes=None,
            used_memory_human=None,
            uptime_seconds=None,
            detail="Redis URL is not configured.",
        )

    client = _open_redis(resolved)
    if client is None:
        return RedisStatusSnapshot(
            state="OFFLINE",
            configured=True,
            db_size=None,
            oceanscope_keys=None,
            used_memory_bytes=None,
            used_memory_human=None,
            uptime_seconds=None,
            detail="Redis client initialization failed.",
        )
    try:
        if not client.ping():
            return RedisStatusSnapshot(
                state="OFFLINE",
                configured=True,
                db_size=None,
                oceanscope_keys=None,
                used_memory_bytes=None,
                used_memory_human=None,
                uptime_seconds=None,
                detail="Redis ping failed.",
            )
        db_size = int(client.dbsize())  # type: ignore[arg-type]
        mem_info = cast(dict[str, Any], client.info("memory"))
        srv_info = cast(dict[str, Any], client.info("server"))
        scoped_count = 0
        for _ in client.scan_iter(match="oceanscope:*", count=200):
            scoped_count += 1
            if scoped_count >= 5000:
                break
        used_bytes_raw = mem_info.get("used_memory")
        used_human_raw = mem_info.get("used_memory_human")
        uptime_raw = srv_info.get("uptime_in_seconds")
        return RedisStatusSnapshot(
            state="LIVE",
            configured=True,
            db_size=db_size,
            oceanscope_keys=scoped_count,
            used_memory_bytes=int(used_bytes_raw) if isinstance(used_bytes_raw, int) else None,
            used_memory_human=str(used_human_raw) if used_human_raw is not None else None,
            uptime_seconds=int(uptime_raw) if isinstance(uptime_raw, int) else None,
            detail="Redis responded to ping.",
        )
    except RedisError:
        return RedisStatusSnapshot(
            state="OFFLINE",
            configured=True,
            db_size=None,
            oceanscope_keys=None,
            used_memory_bytes=None,
            used_memory_human=None,
            uptime_seconds=None,
            detail="Redis connection unreachable.",
        )
    finally:
        with suppress(RedisError):
            client.close()


def clear_redis_oceanscope_keys(settings: Settings | None = None) -> int:
    """Delete only `oceanscope:*` keys in Redis via bounded SCAN + UNLINK."""
    resolved = settings or get_settings()
    client = _open_redis(resolved)
    if client is None:
        return 0
    cleared = 0
    try:
        batch: list[str] = []
        for key in client.scan_iter(match="oceanscope:*", count=200):
            batch.append(str(key))
            if len(batch) >= 200:
                cleared += int(client.unlink(*batch))  # type: ignore[arg-type]
                batch.clear()
        if batch:
            cleared += int(client.unlink(*batch))  # type: ignore[arg-type]
    except RedisError:
        return cleared
    finally:
        with suppress(RedisError):
            client.close()
    return cleared


def clear_caches(scope: str, *, settings: Settings | None = None) -> CacheClearResult:
    """Clear selected in-memory provider caches and/or scoped Redis keys."""
    normalized = scope.strip().lower()
    if normalized not in VALID_CACHE_SCOPES:
        allowed = ", ".join(sorted(VALID_CACHE_SCOPES))
        raise InvalidQueryError(f"Unsupported cache scope '{scope}'. Allowed: {allowed}")

    cleared_memory = 0
    cleared_redis = 0
    affected: list[str] = []

    if normalized == "all":
        for module in CACHE_MODULE_KEYS:
            cleared_memory += _clear_single_provider_cache(module)
            affected.append(module)
        cleared_redis = clear_redis_oceanscope_keys(settings)
        affected.append("redis")
    elif normalized == "redis":
        cleared_redis = clear_redis_oceanscope_keys(settings)
        affected.append("redis")
    else:
        cleared_memory = _clear_single_provider_cache(normalized)
        affected.append(normalized)

    return CacheClearResult(
        scope=normalized,
        cleared_memory_entries=cleared_memory,
        cleared_redis_keys=cleared_redis,
        affected_modules=tuple(affected),
        cleared_at=datetime.now(UTC),
    )
