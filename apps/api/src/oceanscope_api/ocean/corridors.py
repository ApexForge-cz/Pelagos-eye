from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal

from oceanscope_api.ocean.weather_field import (
    MarineWeatherFieldService,
    WeatherFieldStation,
)

CORRIDOR_ATTRIBUTION = (
    "Reference international maritime shipping corridors connecting verified UNECE UN/LOCODE "
    "major ports via maritime chokepoints; sea-state conditions enriched with Open-Meteo "
    "MODEL DATA (CC BY 4.0)."
)
CORRIDOR_WARNING = (
    "DERIVED reference maritime trade corridors for macro-scale situational context only; "
    "not individual live AIS tracks and not for passage planning or navigation."
)


@dataclass(frozen=True)
class CorridorWaypoint:
    latitude: float
    longitude: float


@dataclass(frozen=True)
class MaritimeCorridorSpec:
    corridor_id: str
    name: str
    region: str
    origin_locode: str
    origin_name: str
    destination_locode: str
    destination_name: str
    chokepoints: tuple[str, ...]
    station_ids: tuple[str, ...]
    waypoints: tuple[tuple[float, float], ...]


@dataclass(frozen=True)
class MaritimeCorridorRecord:
    corridor_id: str
    name: str
    region: str
    origin_locode: str
    origin_name: str
    destination_locode: str
    destination_name: str
    chokepoints: tuple[str, ...]
    distance_nm: int
    waypoints: tuple[CorridorWaypoint, ...]
    nearest_station_name: str | None
    wind_speed_kn: float | None
    wave_height_m: float | None
    ocean_current_velocity_kmh: float | None
    sea_state_summary: str


@dataclass(frozen=True)
class MaritimeCorridorsSnapshot:
    generated_at: datetime
    content_label: Literal["DERIVED"]
    corridor_kind: Literal["REFERENCE MARITIME CORRIDOR"]
    weather_source_state: Literal["LIVE", "CACHED", "OFFLINE"]
    attribution_text: str
    warning: str
    total_corridors: int
    corridors: tuple[MaritimeCorridorRecord, ...]


GLOBAL_MARITIME_CORRIDORS: tuple[MaritimeCorridorSpec, ...] = (
    MaritimeCorridorSpec(
        corridor_id="east-asia-singapore",
        name="东亚 — 东南亚主干线",
        region="亚太海域",
        origin_locode="CNSHA",
        origin_name="上海港 (Shanghai)",
        destination_locode="SGSIN",
        destination_name="新加坡港 (Singapore)",
        chokepoints=("台湾海峡", "南海主航道"),
        station_ids=("east-china-sea", "taiwan-strait", "south-china-sea"),
        waypoints=(
            (31.23, 121.47),
            (29.80, 123.50),
            (25.00, 120.20),
            (22.10, 114.20),
            (16.50, 114.00),
            (9.50, 109.80),
            (2.20, 104.70),
            (1.26, 103.82),
        ),
    ),
    MaritimeCorridorSpec(
        corridor_id="asia-europe-suez",
        name="亚欧苏伊士黄金航道",
        region="印度洋 / 地中海 / 西北欧",
        origin_locode="SGSIN",
        origin_name="新加坡港 (Singapore)",
        destination_locode="NLRTM",
        destination_name="鹿特丹港 (Rotterdam)",
        chokepoints=("马六甲海峡", "曼德海峡", "苏伊士运河", "直布罗陀海峡", "英吉利海峡"),
        station_ids=(
            "malacca-strait",
            "bab-el-mandeb",
            "suez-north",
            "mediterranean",
            "gibraltar",
            "english-channel",
        ),
        waypoints=(
            (1.26, 103.82),
            (2.80, 100.80),
            (6.20, 95.50),
            (5.60, 80.50),
            (11.50, 62.00),
            (12.60, 43.40),
            (20.50, 38.60),
            (29.95, 32.56),
            (31.35, 32.33),
            (35.20, 22.50),
            (36.50, 14.50),
            (36.00, -5.50),
            (36.80, -9.50),
            (44.00, -9.80),
            (49.30, -4.80),
            (50.40, -0.50),
            (51.92, 4.48),
        ),
    ),
    MaritimeCorridorSpec(
        corridor_id="persian-gulf-malacca",
        name="波斯湾 — 马六甲能源航道",
        region="阿拉伯海 / 印度洋",
        origin_locode="AEJEA",
        origin_name="杰贝阿里港 (Jebel Ali / Dubai)",
        destination_locode="SGSIN",
        destination_name="新加坡港 (Singapore)",
        chokepoints=("霍尔木兹海峡", "马六甲海峡"),
        station_ids=("strait-of-hormuz", "bay-of-bengal", "malacca-strait"),
        waypoints=(
            (25.01, 55.06),
            (26.55, 56.45),
            (23.20, 61.50),
            (14.50, 71.00),
            (5.60, 80.50),
            (6.20, 95.50),
            (2.80, 100.80),
            (1.26, 103.82),
        ),
    ),
    MaritimeCorridorSpec(
        corridor_id="transpacific-west-coast",
        name="跨太平洋北美西岸快线",
        region="北太平洋",
        origin_locode="CNSHA",
        origin_name="上海港 (Shanghai)",
        destination_locode="USLAX",
        destination_name="洛杉矶港 (Los Angeles)",
        chokepoints=("东海", "北太平洋主航道"),
        station_ids=("east-china-sea", "tokyo-bay"),
        waypoints=(
            (31.23, 121.47),
            (31.00, 128.00),
            (33.50, 136.50),
            (35.44, 139.64),
            (39.50, 152.00),
            (43.50, 172.00),
            (43.00, -168.00),
            (40.50, -145.00),
            (35.50, -125.00),
            (33.74, -118.26),
        ),
    ),
    MaritimeCorridorSpec(
        corridor_id="asia-panama-us-east",
        name="跨太平洋巴拿马美东航道",
        region="太平洋 / 加勒比海 / 美东",
        origin_locode="JPYOK",
        origin_name="横滨港 (Yokohama)",
        destination_locode="USNYC",
        destination_name="纽约新泽西港 (New York)",
        chokepoints=("巴拿马运河", "向风海峡"),
        station_ids=("tokyo-bay", "panama-approaches", "us-gulf"),
        waypoints=(
            (35.44, 139.64),
            (30.00, 158.00),
            (23.50, -172.00),
            (19.00, -145.00),
            (14.50, -115.00),
            (8.95, -79.57),
            (9.38, -79.92),
            (18.50, -75.00),
            (27.50, -75.50),
            (35.50, -74.00),
            (40.68, -74.04),
        ),
    ),
    MaritimeCorridorSpec(
        corridor_id="transatlantic-north",
        name="北大西洋欧美干线",
        region="北大西洋",
        origin_locode="NLRTM",
        origin_name="鹿特丹港 (Rotterdam)",
        destination_locode="USNYC",
        destination_name="纽约新泽西港 (New York)",
        chokepoints=("英吉利海峡", "北大西洋主航道"),
        station_ids=("english-channel", "north-atlantic"),
        waypoints=(
            (51.92, 4.48),
            (50.40, -0.50),
            (49.20, -6.50),
            (46.50, -24.00),
            (42.50, -45.00),
            (40.50, -64.00),
            (40.68, -74.04),
        ),
    ),
    MaritimeCorridorSpec(
        corridor_id="north-sea-baltic",
        name="北海 — 波罗的海 / 芬兰湾走廊",
        region="北欧海域",
        origin_locode="NLRTM",
        origin_name="鹿特丹港 (Rotterdam)",
        destination_locode="FIHEL",
        destination_name="赫尔辛基港 (Helsinki)",
        chokepoints=("北海航道", "斯卡格拉克海峡", "芬兰湾"),
        station_ids=("north-sea", "gulf-of-finland"),
        waypoints=(
            (51.92, 4.48),
            (55.50, 5.50),
            (57.80, 10.60),
            (55.40, 13.00),
            (57.50, 19.20),
            (59.50, 22.80),
            (60.16, 24.95),
        ),
    ),
    MaritimeCorridorSpec(
        corridor_id="cape-good-hope-reroute",
        name="好望角欧亚绕行航道",
        region="大西洋 / 南非 / 印度洋",
        origin_locode="NLRTM",
        origin_name="鹿特丹港 (Rotterdam)",
        destination_locode="SGSIN",
        destination_name="新加坡港 (Singapore)",
        chokepoints=("好望角", "厄加勒斯角", "马六甲海峡"),
        station_ids=("english-channel", "cape-of-good-hope", "malacca-strait"),
        waypoints=(
            (51.92, 4.48),
            (49.20, -5.50),
            (44.00, -9.80),
            (36.50, -9.80),
            (22.00, -18.50),
            (8.00, -16.50),
            (-12.00, -2.00),
            (-33.91, 18.43),
            (-35.40, 20.50),
            (-28.00, 48.00),
            (-15.00, 74.00),
            (-4.50, 96.00),
            (5.80, 95.50),
            (2.80, 100.80),
            (1.26, 103.82),
        ),
    ),
    MaritimeCorridorSpec(
        corridor_id="south-america-europe",
        name="南美东岸 — 欧洲干线",
        region="南大西洋 / 北大西洋",
        origin_locode="BRSSZ",
        origin_name="桑托斯港 (Santos)",
        destination_locode="NLRTM",
        destination_name="鹿特丹港 (Rotterdam)",
        chokepoints=("南大西洋通道", "英吉利海峡"),
        station_ids=("gibraltar", "english-channel"),
        waypoints=(
            (-23.96, -46.31),
            (-25.00, -35.00),
            (-12.00, -28.00),
            (6.00, -24.00),
            (22.00, -18.50),
            (36.50, -9.80),
            (44.00, -9.80),
            (50.40, -0.50),
            (51.92, 4.48),
        ),
    ),
    MaritimeCorridorSpec(
        corridor_id="australia-east-asia",
        name="西澳 — 东亚铁矿能源航道",
        region="东印度洋 / 西太平洋",
        origin_locode="AUFRE",
        origin_name="弗里曼特尔港 (Fremantle)",
        destination_locode="CNSHA",
        destination_name="上海港 (Shanghai)",
        chokepoints=("龙目海峡", "望加锡海峡", "台湾海峡"),
        station_ids=("south-china-sea", "taiwan-strait", "east-china-sea"),
        waypoints=(
            (-32.05, 115.74),
            (-22.00, 112.50),
            (-9.00, 115.60),
            (-2.00, 118.00),
            (5.50, 119.50),
            (15.50, 117.00),
            (24.20, 119.50),
            (31.23, 121.47),
        ),
    ),
)


def _haversine_nm(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r_nm = 3440.065
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r_nm * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _corridor_distance_nm(waypoints: tuple[tuple[float, float], ...]) -> int:
    total = 0.0
    for idx in range(1, len(waypoints)):
        total += _haversine_nm(
            waypoints[idx - 1][0],
            waypoints[idx - 1][1],
            waypoints[idx][0],
            waypoints[idx][1],
        )
    return round(total)


def _summarize_sea_state(
    station: WeatherFieldStation | None,
) -> tuple[str | None, float | None, float | None, float | None, str]:
    if station is None:
        return None, None, None, None, "海况待同步"
    parts: list[str] = []
    if station.wind_speed_kn is not None:
        parts.append(f"风 {station.wind_speed_kn:.0f} kt")
    if station.wave_height_m is not None:
        parts.append(f"浪 {station.wave_height_m:.1f} m")
    if station.ocean_current_velocity_kmh is not None:
        parts.append(f"流 {station.ocean_current_velocity_kmh:.1f} km/h")
    summary = " · ".join(parts) if parts else "海况实测字段部分缺测"
    return (
        station.name,
        station.wind_speed_kn,
        station.wave_height_m,
        station.ocean_current_velocity_kmh,
        summary,
    )


def build_maritime_corridors_snapshot(
    weather_service: MarineWeatherFieldService | None = None,
) -> MaritimeCorridorsSnapshot:
    now = datetime.now(UTC)
    stations_by_id: dict[str, WeatherFieldStation] = {}
    weather_state: Literal["LIVE", "CACHED", "OFFLINE"] = "OFFLINE"

    if weather_service is not None:
        try:
            weather_snap = weather_service.get_weather_field(force_refresh=False)
            weather_state = weather_snap.source_state
            stations_by_id = {st.station_id: st for st in weather_snap.stations}
        except Exception:
            weather_state = "OFFLINE"

    records: list[MaritimeCorridorRecord] = []
    for spec in GLOBAL_MARITIME_CORRIDORS:
        matched: list[WeatherFieldStation] = [
            stations_by_id[sid] for sid in spec.station_ids if sid in stations_by_id
        ]
        # Highlight the station along the corridor with the highest wind/wave exposure
        primary_station: WeatherFieldStation | None = None
        if matched:
            primary_station = max(
                matched,
                key=lambda s: (s.wave_height_m or 0.0) * 8.0 + (s.wind_speed_kn or 0.0),
            )
        station_name, wind_kn, wave_m, cur_kmh, summary = _summarize_sea_state(primary_station)
        records.append(
            MaritimeCorridorRecord(
                corridor_id=spec.corridor_id,
                name=spec.name,
                region=spec.region,
                origin_locode=spec.origin_locode,
                origin_name=spec.origin_name,
                destination_locode=spec.destination_locode,
                destination_name=spec.destination_name,
                chokepoints=spec.chokepoints,
                distance_nm=_corridor_distance_nm(spec.waypoints),
                waypoints=tuple(CorridorWaypoint(lat, lon) for lat, lon in spec.waypoints),
                nearest_station_name=station_name,
                wind_speed_kn=wind_kn,
                wave_height_m=wave_m,
                ocean_current_velocity_kmh=cur_kmh,
                sea_state_summary=summary,
            )
        )

    return MaritimeCorridorsSnapshot(
        generated_at=now,
        content_label="DERIVED",
        corridor_kind="REFERENCE MARITIME CORRIDOR",
        weather_source_state=weather_state,
        attribution_text=CORRIDOR_ATTRIBUTION,
        warning=CORRIDOR_WARNING,
        total_corridors=len(records),
        corridors=tuple(records),
    )
