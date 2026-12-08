import type { LiveAircraftRecord } from '../api/aviation'
import type { AuroraSnapshotResponse, EonetEventRecord, NdbcBuoyRecord } from '../api/earthLive'
import type {
  FintrafficVessel,
  GdacsHazardEvent,
  MaritimeCorridor,
  RealShipVoyage,
  RoutePlanResponse,
  SubmarineCable,
} from '../api/maritimeLive'
import { safeExternalUrl } from '../api/safeUrl'
import type {
  SatelliteOrbitRecord,
  SatellitePassEvent,
  SatellitePassesSnapshotResponse,
} from '../api/space'
import type { GlobalWeatherGridData } from '../api/spatial'
import type { SourceState } from '../api/status'
import { AVIATION_HUB_NAME_ZH, getAircraftProfile } from './aviationProfiles'
import {
  getAuroraStormProfile,
  getCorridorProfile,
  getEonetCategoryProfile,
  getHazardProfile,
  getSatelliteProfile,
  getSeaWeatherAssessment,
  getShipTypeProfile,
  getSubmarineCableProfile,
} from './domainProfiles'
import { sampleGlobalGridPoint } from './globeFlowField'
import { StateBadge } from './StateBadge'
import { ALERT_LEVEL_ZH, HAZARD_TYPE_ZH, NAV_STATUS_TEXT_ZH, SHIP_TYPE_ZH } from './zhLabels'

function toSourceState(value: string): SourceState {
  if (value === 'LIVE' || value === 'CACHED' || value === 'DELAYED' || value === 'OFFLINE') {
    return value
  }
  return 'OFFLINE'
}

export type MultiDomainSelection =
  | {
      kind: 'flight'
      flight: LiveAircraftRecord
      sourceState: string
      attribution: string
      coverage: string
    }
  | { kind: 'hazard'; hazard: GdacsHazardEvent; sourceState: string; attribution: string }
  | {
      kind: 'fintraffic'
      vessel: FintrafficVessel
      sourceState: string
      attribution: string
      coverage: string
    }
  | { kind: 'corridor'; corridor: MaritimeCorridor; weatherState: string; attribution: string }
  | { kind: 'satellite'; satellite: SatelliteOrbitRecord; sourceState: string; attribution: string }
  | { kind: 'voyage'; voyage: RealShipVoyage; sourceState: string; attribution: string }
  | { kind: 'cable'; cable: SubmarineCable; sourceState: string; attribution: string }
  | { kind: 'eonet'; event: EonetEventRecord; sourceState: string; attribution: string }
  | {
      kind: 'buoy'
      buoy: NdbcBuoyRecord
      sourceState: string
      attribution: string
      globalGrid?: GlobalWeatherGridData | null
    }
  | { kind: 'aurora'; aurora: AuroraSnapshotResponse }
  | { kind: 'route'; plan: RoutePlanResponse }
  | {
      kind: 'passes'
      label: string
      snapshot: SatellitePassesSnapshotResponse
      activePassIndex: number
    }

interface MultiDomainInspectorProps {
  selection: MultiDomainSelection
  liveGlobalGrid?: GlobalWeatherGridData | null
  onFocusCoordinate: (lon: number, lat: number, label: string, dist?: number) => void
  onSelectPassIndex?: (index: number, pass: SatellitePassEvent) => void
  onClearRoute?: () => void
  onRestartMeasure?: () => void
  onClose?: () => void
}

export function MultiDomainInspector({
  selection,
  liveGlobalGrid = null,
  onFocusCoordinate,
  onSelectPassIndex,
  onClearRoute,
  onRestartMeasure,
  onClose,
}: MultiDomainInspectorProps) {
  if (selection.kind === 'flight') {
    const { flight } = selection
    const route = flight.route
    const hubZh = AVIATION_HUB_NAME_ZH[flight.hub_name] ?? flight.hub_name
    const aircraftProfile = getAircraftProfile(
      flight.aircraft_type,
      flight.altitude_ft,
      flight.vertical_rate_fpm,
    )
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">独立航空图层 · 实时航班遥测</span>
            <h3>
              {flight.callsign ?? flight.icao_hex}
              {route?.callsign_iata ? ` (${route.callsign_iata})` : ''}
            </h3>
          </div>
          <StateBadge state={toSourceState(selection.sourceState)} />
        </div>

        <div className="detail-brief-box">
          <span className="detail-brief-tag">机型与飞行阶段 · DERIVED</span>
          <p>
            <strong>{aircraftProfile.modelDesc}</strong> · 当前处于
            <strong>{aircraftProfile.flightPhase}</strong>。
          </p>
        </div>

        {route ? (
          <div className="flight-route-banner">
            <div className="flight-airport">
              <strong>{route.origin_iata ?? route.origin_icao ?? '起飞地'}</strong>
              <span>{route.origin_name}</span>
            </div>
            <span className="flight-arrow" aria-hidden="true">
              ✈ ───▶
            </span>
            <div className="flight-airport is-right">
              <strong>{route.destination_iata ?? route.destination_icao ?? '目的地'}</strong>
              <span>{route.destination_name}</span>
            </div>
          </div>
        ) : (
          <p className="detail-warning">
            该呼号暂未匹配到公开航线库起降地（仅展示真实 ADS-B 位置与航向，不伪造航线）。
          </p>
        )}

        <dl className="detail-facts">
          <div>
            <dt>航空公司 / 机型</dt>
            <dd>
              {route?.airline_name ?? '未披露航司'} · {flight.aircraft_type ?? '未知机型'}
            </dd>
          </div>
          <div>
            <dt>ICAO24 编码 / 机身注册号</dt>
            <dd>
              {flight.icao_hex} {flight.registration ? `· ${flight.registration}` : ''}
            </dd>
          </div>
          <div>
            <dt>气压飞行高度</dt>
            <dd>
              {flight.altitude_ft !== null ? `${flight.altitude_ft.toLocaleString()} 英尺` : '—'}
              {flight.altitude_m !== null ? ` (${flight.altitude_m.toLocaleString()} 米)` : ''}
            </dd>
          </div>
          <div>
            <dt>对地速度 / 航向</dt>
            <dd>
              {flight.ground_speed_kn !== null ? `${flight.ground_speed_kn.toFixed(0)} 节` : '—'} ·{' '}
              {flight.track_deg !== null ? `${flight.track_deg.toFixed(0)}°` : '—'}
            </dd>
          </div>
          <div>
            <dt>当前实测坐标</dt>
            <dd>
              {flight.latitude.toFixed(3)}°, {flight.longitude.toFixed(3)}°（{hubZh}空域）
            </dd>
          </div>
        </dl>

        <div className="detail-actions">
          <button
            type="button"
            className="mini-action-btn"
            onClick={() =>
              onFocusCoordinate(
                flight.longitude,
                flight.latitude,
                flight.callsign ?? flight.icao_hex,
                2.05,
              )
            }
          >
            定位飞机位置
          </button>
          {route && (
            <button
              type="button"
              className="mini-action-btn"
              onClick={() =>
                onFocusCoordinate(
                  route.destination_longitude,
                  route.destination_latitude,
                  route.destination_name,
                  2.25,
                )
              }
            >
              飞掠目的地 {route.destination_iata ?? route.destination_icao}
            </button>
          )}
          {onClose && (
            <button type="button" className="mini-action-btn" onClick={onClose}>
              关闭详情
            </button>
          )}
        </div>

        <p className="detail-provenance">
          <strong>官方 / 开放来源：</strong>
          {selection.attribution}。仅覆盖全球 9 大国际枢纽 250 海里半径空域，区外标注 NO COVERAGE。
        </p>
      </div>
    )
  }

  if (selection.kind === 'hazard') {
    const { hazard } = selection
    const typeZh = HAZARD_TYPE_ZH[hazard.event_type] ?? hazard.event_type_label
    const alertZh = ALERT_LEVEL_ZH[hazard.alert_level] ?? hazard.alert_level
    const hazardBrief = getHazardProfile(hazard.event_type, hazard.alert_level)
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">GDACS 官方全球灾情 · {typeZh}</span>
            <h3>{hazard.name}</h3>
          </div>
          <div className="detail-head-badges">
            <span
              className={`severity-pill ${
                hazard.alert_level === 'Red'
                  ? 'is-elevated'
                  : hazard.alert_level === 'Orange'
                    ? 'is-warning'
                    : 'is-info'
              }`}
            >
              {alertZh}
            </span>
            <StateBadge state={toSourceState(selection.sourceState)} />
          </div>
        </div>

        <div className="detail-brief-box is-alert">
          <span className="detail-brief-tag">灾情类型与预警解读</span>
          <p>{hazardBrief}</p>
        </div>

        <dl className="detail-facts">
          <div>
            <dt>强度 / 影响评估（官方原文）</dt>
            <dd>{hazard.severity_text ?? hazard.description ?? 'GDACS 官方活跃预警'}</dd>
          </div>
          <div>
            <dt>位置坐标</dt>
            <dd>
              {hazard.latitude.toFixed(2)}°, {hazard.longitude.toFixed(2)}°
              {hazard.country ? ` · ${hazard.country}` : ' · 公海 / 远洋'}
            </dd>
          </div>
          <div>
            <dt>活跃时段 (UTC)</dt>
            <dd>
              {hazard.from_date ? hazard.from_date.slice(0, 16).replace('T', ' ') : '—'} ~{' '}
              {hazard.to_date ? hazard.to_date.slice(0, 16).replace('T', ' ') : '持续'}
            </dd>
          </div>
          <div>
            <dt>轨迹与风圈多边形</dt>
            <dd>
              轨迹点 {hazard.track_points.length} · 风圈顶点 {hazard.impact_polygon.length}
            </dd>
          </div>
        </dl>

        <div className="detail-actions">
          <button
            type="button"
            className="mini-action-btn"
            onClick={() => onFocusCoordinate(hazard.longitude, hazard.latitude, hazard.name, 2.05)}
          >
            拉近查看灾情中心
          </button>
          {safeExternalUrl(hazard.report_url) && (
            <a
              className="mini-action-btn"
              href={safeExternalUrl(hazard.report_url)!}
              target="_blank"
              rel="noopener noreferrer"
            >
              GDACS 官方报告 ↗
            </a>
          )}
          {onClose && (
            <button type="button" className="mini-action-btn" onClick={onClose}>
              关闭详情
            </button>
          )}
        </div>

        <p className="detail-provenance">
          <strong>官方来源：</strong>
          {selection.attribution}（{selection.sourceState}
          ）。仅供参考，不能替代官方海事气象航行警告。
        </p>
      </div>
    )
  }

  if (selection.kind === 'fintraffic') {
    const { vessel } = selection
    const shipTypeZh = vessel.ship_type_label
      ? (SHIP_TYPE_ZH[vessel.ship_type_label] ?? vessel.ship_type_label)
      : '未申报船型'
    const navZh = vessel.nav_status_label
      ? (NAV_STATUS_TEXT_ZH[vessel.nav_status_label] ?? vessel.nav_status_label)
      : '航行状态未知'
    const shipBrief = getShipTypeProfile(vessel.ship_type_label)
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">芬兰交通部 Fintraffic 官方免密钥实时 AIS</span>
            <h3>{vessel.name ?? `MMSI ${vessel.mmsi}`}</h3>
          </div>
          <StateBadge state={toSourceState(selection.sourceState)} />
        </div>

        <div className="detail-brief-box is-emerald">
          <span className="detail-brief-tag">船型与作业简介</span>
          <p>{shipBrief}</p>
        </div>

        <dl className="detail-facts">
          <div>
            <dt>MMSI / IMO / 无线电呼号</dt>
            <dd>
              {vessel.mmsi}
              {vessel.imo ? ` · IMO ${vessel.imo}` : ''}
              {vessel.call_sign ? ` · ${vessel.call_sign}` : ''}
            </dd>
          </div>
          <div>
            <dt>船型 / 吃水</dt>
            <dd>
              {shipTypeZh}
              {vessel.draught_m !== null ? ` · 吃水 ${vessel.draught_m.toFixed(1)} 米` : ''}
            </dd>
          </div>
          <div>
            <dt>对地航速 / 航向 / 艏向</dt>
            <dd>
              {vessel.sog_kn !== null ? `${vessel.sog_kn.toFixed(1)} 节` : '—'} ·{' '}
              {vessel.cog_deg !== null ? `航向 ${vessel.cog_deg.toFixed(0)}°` : '—'}
              {vessel.heading_deg !== null ? ` · 艏向 ${vessel.heading_deg}°` : ''}
            </dd>
          </div>
          <div>
            <dt>申报目的港 / 航行状态</dt>
            <dd>
              {vessel.destination ?? '未申报'} · {navZh}
            </dd>
          </div>
          <div>
            <dt>实时坐标</dt>
            <dd>
              {vessel.latitude.toFixed(4)}°, {vessel.longitude.toFixed(4)}°
            </dd>
          </div>
        </dl>

        <div className="detail-actions">
          <button
            type="button"
            className="mini-action-btn"
            onClick={() =>
              onFocusCoordinate(vessel.longitude, vessel.latitude, vessel.name ?? vessel.mmsi, 1.88)
            }
          >
            定位船舶位置
          </button>
          {onClose && (
            <button type="button" className="mini-action-btn" onClick={onClose}>
              关闭详情
            </button>
          )}
        </div>

        <p className="detail-provenance">
          <strong>官方来源：</strong>
          {selection.attribution}。覆盖芬兰水域、芬兰湾与波罗的海接收网，区外标注 NO COVERAGE。
        </p>
      </div>
    )
  }

  if (selection.kind === 'satellite') {
    const { satellite } = selection
    const profile = getSatelliteProfile(satellite)
    const catZh =
      satellite.category === 'station'
        ? '载人空间站'
        : satellite.category === 'ocean'
          ? '海洋遥感测高卫星'
          : '极轨气象观测卫星'
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">近地空间卫星轨道 · {catZh}</span>
            <h3>{satellite.display_name}</h3>
          </div>
          <span className="content-pill is-model">MODEL DATA</span>
        </div>

        <div className="detail-brief-box is-amber">
          <span className="detail-brief-tag">航天器参考档案 · {profile.missionRole}</span>
          <p>{profile.summary}</p>
        </div>

        <dl className="detail-facts">
          <div>
            <dt>运营机构 / 任务归属</dt>
            <dd>{profile.operator}</dd>
          </div>
          <div>
            <dt>发射与部署背景</dt>
            <dd>{profile.launchInfo}</dd>
          </div>
          <div>
            <dt>官方目标名 / NORAD 编号 / 国际代号</dt>
            <dd>
              {satellite.object_name} · NORAD #{satellite.norad_id}
              {satellite.object_id ? ` · ${satellite.object_id}` : ''}
            </dd>
          </div>
          <div>
            <dt>实时推演星下点坐标 (WGS 84)</dt>
            <dd>
              {satellite.latitude.toFixed(3)}°, {satellite.longitude.toFixed(3)}°
            </dd>
          </div>
          <div>
            <dt>轨道高度 / 飞行速度</dt>
            <dd>
              {satellite.altitude_km.toFixed(1)} 公里 · {satellite.velocity_kms.toFixed(2)} 公里/秒
            </dd>
          </div>
          <div>
            <dt>轨道倾角 / 绕地周期</dt>
            <dd>
              {satellite.inclination_deg.toFixed(2)}° · 约 {satellite.period_minutes.toFixed(1)}{' '}
              分钟/圈（日绕 {satellite.mean_motion_rev_day.toFixed(2)} 圈）
            </dd>
          </div>
          <div>
            <dt>GP 星历历元 (UTC)</dt>
            <dd>{satellite.epoch.slice(0, 19).replace('T', ' ')}</dd>
          </div>
        </dl>

        <div className="detail-actions">
          <button
            type="button"
            className="mini-action-btn"
            onClick={() =>
              onFocusCoordinate(
                satellite.longitude,
                satellite.latitude,
                satellite.display_name,
                3.28,
              )
            }
          >
            全景定位航天器
          </button>
          {safeExternalUrl(profile.officialUrl) && (
            <a
              className="mini-action-btn"
              href={safeExternalUrl(profile.officialUrl)!}
              target="_blank"
              rel="noopener noreferrer"
            >
              官方项目资料 ↗
            </a>
          )}
          {onClose && (
            <button type="button" className="mini-action-btn" onClick={onClose}>
              关闭详情
            </button>
          )}
        </div>

        <p className="detail-provenance">
          <strong>官方星历来源：</strong>
          {selection.attribution}（{selection.sourceState}）。基于开普勒 + J2
          摄动模型实时推演，仅供宏观态势展示。
        </p>
      </div>
    )
  }

  if (selection.kind === 'voyage') {
    const { voyage } = selection
    const first = voyage.stops[0]
    const last = voyage.stops[voyage.stops.length - 1]
    const focusLon = voyage.live_longitude ?? first?.longitude ?? 24.95
    const focusLat = voyage.live_latitude ?? first?.latitude ?? 60.16
    const shipTypeZh = voyage.ship_type_label
      ? (SHIP_TYPE_ZH[voyage.ship_type_label] ?? voyage.ship_type_label)
      : '商业船舶'
    const shipBrief = getShipTypeProfile(voyage.ship_type_label)
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">DERIVED · 单船真实挂靠航次</span>
            <h3>{voyage.vessel_name}</h3>
          </div>
          <StateBadge state={toSourceState(selection.sourceState)} />
        </div>

        <div className="voyage-route-banner">
          <div className="voyage-stop">
            <strong>{first?.un_locode ?? '起航港'}</strong>
            <span>{first?.name ?? '—'}</span>
          </div>
          <span className="voyage-arrow" aria-hidden="true">
            🚢 ───▶
          </span>
          <div className="voyage-stop is-right">
            <strong>{last?.un_locode ?? '下一港'}</strong>
            <span>{last?.name ?? '—'}</span>
          </div>
        </div>

        <div className="detail-brief-box is-amber">
          <span className="detail-brief-tag">船舶类型与航次概况</span>
          <p>{shipBrief}</p>
        </div>

        <dl className="detail-facts">
          <div>
            <dt>完整挂靠序列 ({voyage.stops.length} 港)</dt>
            <dd>{voyage.stops.map((s) => `${s.name} (${s.un_locode})`).join(' → ')}</dd>
          </div>
          <div>
            <dt>船舶标识与船型</dt>
            <dd>
              {shipTypeZh}
              {voyage.mmsi ? ` · MMSI ${voyage.mmsi}` : ''}
              {voyage.imo ? ` · IMO ${voyage.imo}` : ''}
              {voyage.nationality ? ` · 船籍 ${voyage.nationality}` : ''}
            </dd>
          </div>
          <div>
            <dt>估算航次里程 / 实时航速</dt>
            <dd>
              约 {voyage.distance_nm.toLocaleString()} 海里
              {voyage.sog_kn !== null
                ? ` · 当前航速 ${voyage.sog_kn.toFixed(1)} 节`
                : ' · 靠泊/待航'}
            </dd>
          </div>
          {voyage.live_latitude !== null && voyage.live_longitude !== null && (
            <div>
              <dt>关联实时 AIS 船位</dt>
              <dd>
                {voyage.live_latitude.toFixed(4)}°, {voyage.live_longitude.toFixed(4)}°
              </dd>
            </div>
          )}
        </dl>

        <div className="detail-actions">
          <button
            type="button"
            className="mini-action-btn"
            onClick={() => onFocusCoordinate(focusLon, focusLat, voyage.vessel_name, 2.0)}
          >
            定位该船航次
          </button>
          {onClose && (
            <button type="button" className="mini-action-btn" onClick={onClose}>
              关闭详情
            </button>
          )}
        </div>

        <p className="detail-provenance">
          <strong>官方来源：</strong>
          {selection.attribution}。挂靠港为官方实时申报，航段线沿斯卡格拉克/波罗的海水道连接。
        </p>
      </div>
    )
  }

  if (selection.kind === 'cable') {
    const { cable } = selection
    const profile = getSubmarineCableProfile(cable)
    const midSeg = cable.segments[0]
    const midPt = midSeg?.[Math.floor(midSeg.length / 2)]
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">全球海底光缆基础设施</span>
            <h3>{cable.name}</h3>
          </div>
          <StateBadge state={toSourceState(selection.sourceState)} />
        </div>

        <div className="detail-brief-box is-amber">
          <span className="detail-brief-tag">跨洋海缆档案 · {profile.spanRegion}</span>
          <p>{profile.summary}</p>
        </div>

        <dl className="detail-facts">
          <div>
            <dt>估算跨洋总长</dt>
            <dd>约 {cable.length_km_est.toLocaleString()} 公里</dd>
          </div>
          <div>
            <dt>跨洋覆盖海域 (DERIVED)</dt>
            <dd>{profile.spanRegion}</dd>
          </div>
          <div>
            <dt>主要海缆主干段数</dt>
            <dd>{cable.segments.length} 条干线 / 支线段</dd>
          </div>
        </dl>

        <div className="detail-actions">
          {midPt && (
            <button
              type="button"
              className="mini-action-btn"
              onClick={() => onFocusCoordinate(midPt.longitude, midPt.latitude, cable.name, 2.55)}
            >
              居中查看该光缆
            </button>
          )}
          {safeExternalUrl(profile.officialUrl) && (
            <a
              className="mini-action-btn"
              href={safeExternalUrl(profile.officialUrl)!}
              target="_blank"
              rel="noopener noreferrer"
            >
              TeleGeography 档案 ↗
            </a>
          )}
          {onClose && (
            <button type="button" className="mini-action-btn" onClick={onClose}>
              关闭详情
            </button>
          )}
        </div>

        <p className="detail-provenance">
          <strong>公开来源：</strong>
          {selection.attribution}（宏观海底参考位置，不作海底施工或抛锚依据）。
        </p>
      </div>
    )
  }

  if (selection.kind === 'eonet') {
    const { event } = selection
    const cat = getEonetCategoryProfile(event.category_id)
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">NASA EONET 全球自然异动 · {cat.labelZh}</span>
            <h3>{event.title}</h3>
          </div>
          <StateBadge state={toSourceState(selection.sourceState)} />
        </div>

        <div className="detail-brief-box is-teal">
          <span className="detail-brief-tag">事件类型与影响说明</span>
          <p>{cat.summary}</p>
        </div>

        <dl className="detail-facts">
          <div>
            <dt>NASA 事件编号 / 官方分类</dt>
            <dd>
              {event.event_id} · {event.category_title}
            </dd>
          </div>
          <div>
            <dt>最新观测坐标 (WGS 84)</dt>
            <dd>
              {event.latitude.toFixed(3)}°, {event.longitude.toFixed(3)}°
            </dd>
          </div>
          <div>
            <dt>最新记录时间 / 轨迹点数</dt>
            <dd>
              {event.latest_date ? event.latest_date.slice(0, 16).replace('T', ' ') + ' UTC' : '—'}{' '}
              · 追踪点 {event.track_points.length} 个
            </dd>
          </div>
          {event.magnitude_value !== null && (
            <div>
              <dt>卫星测量规模 / 强度</dt>
              <dd>
                {event.magnitude_value.toLocaleString()} {event.magnitude_unit ?? ''}
              </dd>
            </div>
          )}
        </dl>

        <div className="detail-actions">
          <button
            type="button"
            className="mini-action-btn"
            onClick={() => onFocusCoordinate(event.longitude, event.latitude, event.title, 2.15)}
          >
            拉近定位事件
          </button>
          {safeExternalUrl(event.source_url ?? event.eonet_link) && (
            <a
              className="mini-action-btn"
              href={safeExternalUrl(event.source_url ?? event.eonet_link)!}
              target="_blank"
              rel="noopener noreferrer"
            >
              NASA 官方事件源 ↗
            </a>
          )}
          {onClose && (
            <button type="button" className="mini-action-btn" onClick={onClose}>
              关闭详情
            </button>
          )}
        </div>

        <p className="detail-provenance">
          <strong>官方来源：</strong>
          {selection.attribution}。用于宏观自然异动追踪，不能替代官方海事航行警告。
        </p>
      </div>
    )
  }

  if (selection.kind === 'buoy') {
    const { buoy } = selection
    const activeGrid = liveGlobalGrid ?? selection.globalGrid ?? null
    const seaAssess = getSeaWeatherAssessment(buoy.wind_speed_kn, buoy.wave_height_m)
    const modelSample = activeGrid
      ? sampleGlobalGridPoint(activeGrid, buoy.longitude, buoy.latitude)
      : null
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">NOAA NDBC 实体物理浮标 · 实测传感器</span>
            <h3>海洋浮标站 #{buoy.station_id}</h3>
          </div>
          <StateBadge state={toSourceState(selection.sourceState)} />
        </div>

        <div className="detail-brief-box is-emerald">
          <span className="detail-brief-tag">
            实测海况解读 · DERIVED · {seaAssess.beaufort} / {seaAssess.seaState}
          </span>
          <p>{seaAssess.summary}</p>
        </div>

        <dl className="detail-facts">
          <div>
            <dt>有效浪高 / 主浪周期（物理实测）</dt>
            <dd>
              {buoy.wave_height_m !== null ? `${buoy.wave_height_m.toFixed(2)} 米` : '未配置传感器'}
              {buoy.dominant_wave_period_s !== null
                ? ` · 周期 ${buoy.dominant_wave_period_s.toFixed(1)} 秒`
                : ''}
            </dd>
          </div>
          <div>
            <dt>实测风速 / 阵风 / 风向</dt>
            <dd>
              {buoy.wind_speed_kn !== null ? `${buoy.wind_speed_kn.toFixed(1)} 节` : '—'}
              {buoy.wind_gust_kn !== null ? `（阵风 ${buoy.wind_gust_kn.toFixed(1)} 节）` : ''}
              {buoy.wind_direction_deg !== null ? ` · ${buoy.wind_direction_deg}°` : ''}
            </dd>
          </div>
          <div>
            <dt>海水表温 / 气温 / 海平面气压</dt>
            <dd>
              水温 {buoy.water_temp_c !== null ? `${buoy.water_temp_c.toFixed(1)}°C` : '—'} · 气温{' '}
              {buoy.air_temp_c !== null ? `${buoy.air_temp_c.toFixed(1)}°C` : '—'} · 气压{' '}
              {buoy.pressure_hpa !== null ? `${buoy.pressure_hpa.toFixed(1)} hPa` : '—'}
            </dd>
          </div>
          {modelSample && (
            <div>
              <dt>浮标实测 vs Open-Meteo 数值模型对照 (MODEL DATA)</dt>
              <dd>
                风速：实测{' '}
                {buoy.wind_speed_kn !== null ? `${buoy.wind_speed_kn.toFixed(1)} kt` : '—'} vs 模型{' '}
                {modelSample.windSpeedKn !== null
                  ? `${modelSample.windSpeedKn.toFixed(1)} kt`
                  : '—'}
                {' · '}气温：实测{' '}
                {buoy.air_temp_c !== null ? `${buoy.air_temp_c.toFixed(1)}°C` : '—'} vs 模型{' '}
                {modelSample.temperatureC !== null
                  ? `${modelSample.temperatureC.toFixed(1)}°C`
                  : '—'}
              </dd>
            </div>
          )}
          <div>
            <dt>布放坐标与最近实测时间 (UTC)</dt>
            <dd>
              {buoy.latitude.toFixed(3)}°, {buoy.longitude.toFixed(3)}° ·{' '}
              {buoy.observed_at.slice(0, 16).replace('T', ' ')}
            </dd>
          </div>
        </dl>

        <div className="detail-actions">
          <button
            type="button"
            className="mini-action-btn"
            onClick={() =>
              onFocusCoordinate(buoy.longitude, buoy.latitude, `浮标 #${buoy.station_id}`, 2.1)
            }
          >
            定位实体浮标
          </button>
          {safeExternalUrl(buoy.station_url) && (
            <a
              className="mini-action-btn"
              href={safeExternalUrl(buoy.station_url)!}
              target="_blank"
              rel="noopener noreferrer"
            >
              NOAA 浮标站页 ↗
            </a>
          )}
          {onClose && (
            <button type="button" className="mini-action-btn" onClick={onClose}>
              关闭详情
            </button>
          )}
        </div>

        <p className="detail-provenance">
          <strong>官方实测来源：</strong>
          {selection.attribution}（真实物理传感器观测，区别于数值模型预报）。
        </p>
      </div>
    )
  }

  if (selection.kind === 'aurora') {
    const { aurora } = selection
    const storm = getAuroraStormProfile(aurora.storm_scale, aurora.kp_index)
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">NOAA SWPC 空间天气 · 极光椭圆</span>
            <h3>南北极实时极光监测</h3>
          </div>
          <span className="content-pill is-model">MODEL DATA</span>
        </div>

        <div className="detail-brief-box is-emerald">
          <span className="detail-brief-tag">
            地磁活动等级 · {storm.levelLabel}
            {aurora.kp_index !== null ? ` (Kp ${aurora.kp_index.toFixed(2)})` : ''}
          </span>
          <p>{storm.summary}</p>
        </div>

        <dl className="detail-facts">
          <div>
            <dt>行星地磁指数 (Estimated Kp) / 风暴分级</dt>
            <dd>
              {aurora.kp_index !== null ? `Kp ${aurora.kp_index.toFixed(2)}` : '—'} ·{' '}
              {aurora.storm_scale}
            </dd>
          </div>
          <div>
            <dt>北极圈 / 南极圈最高极光概率</dt>
            <dd>
              北极光最高 {aurora.max_probability_north}% · 南极光最高 {aurora.max_probability_south}
              %
            </dd>
          </div>
          <div>
            <dt>OVATION 预报网格点数 / 预报时间 (UTC)</dt>
            <dd>
              {aurora.total_points.toLocaleString()} 个活跃极光网格 ·{' '}
              {aurora.forecast_time ? aurora.forecast_time.slice(0, 16).replace('T', ' ') : '—'}
            </dd>
          </div>
        </dl>

        <div className="detail-actions">
          <button
            type="button"
            className="mini-action-btn"
            onClick={() => onFocusCoordinate(18, 72, '北极极光椭圆', 3.0)}
          >
            飞掠北极光圈
          </button>
          <button
            type="button"
            className="mini-action-btn"
            onClick={() => onFocusCoordinate(110, -74, '南极极光椭圆', 3.0)}
          >
            飞掠南极光圈
          </button>
          <a
            className="mini-action-btn"
            href="https://www.swpc.noaa.gov/products/aurora-30-minute-forecast"
            target="_blank"
            rel="noopener noreferrer"
          >
            NOAA SWPC 官网 ↗
          </a>
          {onClose && (
            <button type="button" className="mini-action-btn" onClick={onClose}>
              关闭详情
            </button>
          )}
        </div>

        <p className="detail-provenance">
          <strong>官方来源：</strong>
          {aurora.attribution_text}（{aurora.source_state}）。
        </p>
      </div>
    )
  }

  if (selection.kind === 'route') {
    const { plan } = selection
    const mid = plan.waypoints[Math.floor(plan.waypoints.length / 2)]
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">DERIVED · 三维大圆航线规划与风险筛查</span>
            <h3>
              {plan.from_label} ↔ {plan.to_label}
            </h3>
          </div>
          <span className="content-pill">DERIVED</span>
        </div>

        <div className="voyage-route-banner">
          <div className="voyage-stop">
            <strong>起点</strong>
            <span>{plan.from_label}</span>
          </div>
          <span className="voyage-arrow" aria-hidden="true">
            {plan.distance_nm.toLocaleString()} NM
          </span>
          <div className="voyage-stop is-right">
            <strong>终点</strong>
            <span>{plan.to_label}</span>
          </div>
        </div>

        <div className="detail-brief-box is-teal">
          <span className="detail-brief-tag">
            大圆总里程 {plan.distance_nm.toLocaleString()} 海里 ({plan.distance_km.toLocaleString()}{' '}
            公里) · 初始航向 {plan.initial_bearing_deg.toFixed(0)}°
          </span>
          <p>
            以下航时与沿线风险基于球面大圆参考轨迹计算，叠加 Open-Meteo 实时网格（
            {plan.weather_source_state}）、TeleGeography 光缆与 NASA EONET 异动筛查。
          </p>
        </div>

        <div className="eta-grid" aria-label="多航速预计航时">
          {plan.eta_estimates.map((est) => (
            <div key={est.label} className="eta-cell">
              <span>{est.label}</span>
              <strong>{est.days.toFixed(1)} 天</strong>
              <small>{est.hours.toFixed(0)} 小时</small>
            </div>
          ))}
        </div>

        <dl className="detail-facts">
          <div>
            <dt>沿线极值气象海况 (MODEL DATA · {plan.weather_source_state})</dt>
            <dd>
              最大风速 {plan.max_wind_kn !== null ? `${plan.max_wind_kn.toFixed(1)} 节` : '—'} ·
              最大浪高 {plan.max_wave_m !== null ? `${plan.max_wave_m.toFixed(2)} 米` : '—'} ·
              最大洋流{' '}
              {plan.max_current_kmh !== null ? `${plan.max_current_kmh.toFixed(1)} km/h` : '—'}
              {plan.min_temp_c !== null && plan.max_temp_c !== null
                ? ` · 气温 ${plan.min_temp_c.toFixed(0)}°C ~ ${plan.max_temp_c.toFixed(0)}°C`
                : ''}
            </dd>
          </div>
          <div>
            <dt>沿线交汇 / 邻近海底光缆 ({plan.nearby_cable_names.length} 条)</dt>
            <dd>
              {plan.nearby_cable_names.length > 0
                ? plan.nearby_cable_names.join(' · ')
                : '260 km 走廊内未检测到主干海缆'}
            </dd>
          </div>
          <div>
            <dt>沿线活跃自然异动 ({plan.nearby_hazards.length} 起)</dt>
            <dd>
              {plan.nearby_hazards.length > 0
                ? plan.nearby_hazards.map((h) => `${h.title} (${h.distance_km} km)`).join('；')
                : '550 km 走廊内暂无 NASA EONET 活跃冰山/火山/风暴告警'}
            </dd>
          </div>
        </dl>

        <div className="detail-actions">
          {mid && (
            <button
              type="button"
              className="mini-action-btn"
              onClick={() =>
                onFocusCoordinate(
                  mid.longitude,
                  mid.latitude,
                  `${plan.from_label}→${plan.to_label}`,
                  2.75,
                )
              }
            >
              居中查看整条航线
            </button>
          )}
          {onRestartMeasure && (
            <button type="button" className="mini-action-btn" onClick={onRestartMeasure}>
              重新选点测距
            </button>
          )}
          {onClearRoute && (
            <button type="button" className="mini-action-btn" onClick={onClearRoute}>
              清除航线
            </button>
          )}
        </div>

        <p className="detail-provenance">
          <strong>安全提示：</strong>
          球面大圆仅作宏观测距与海况筛查参考，未绕避陆地/暗礁，不可用于实际船舶航海计划。
        </p>
      </div>
    )
  }

  if (selection.kind === 'passes') {
    const { label, snapshot, activePassIndex } = selection
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">
              MODEL DATA · 未来 {snapshot.horizon_hours}h 卫星过境预测
            </span>
            <h3>{label} 上空过境时刻表</h3>
          </div>
          <span className="content-pill is-model">MODEL DATA</span>
        </div>

        <div className="detail-brief-box is-amber">
          <span className="detail-brief-tag">
            观测点 {snapshot.observer_latitude.toFixed(2)}°,{' '}
            {snapshot.observer_longitude.toFixed(2)}° · 仰角 ≥ {snapshot.min_elevation_deg}°
          </span>
          <p>
            基于 CelesTrak NORAD GP 星历实时推演未来 24
            小时飞越该点上空的载人空间站与海洋气象卫星；点击下方任一过境窗口即可在三维球面高亮过境轨道弧。
          </p>
        </div>

        {snapshot.passes.length === 0 ? (
          <p className="detail-warning">
            未来 {snapshot.horizon_hours} 小时内该坐标上空无仰角 ≥ {snapshot.min_elevation_deg}°
            的重点卫星过境。
          </p>
        ) : (
          <div className="pass-list" role="list" aria-label="卫星过境时刻列表">
            {snapshot.passes.map((pass, idx) => {
              const riseUtc = new Date(pass.rise_at)
              const bjt = formatBeijingShort(riseUtc)
              const utc = formatUtcShort(riseUtc)
              const active = idx === activePassIndex
              return (
                <div key={`${pass.norad_id}-${pass.rise_at}`} role="listitem">
                  <button
                    type="button"
                    className={`pass-row ${active ? 'is-active' : ''}`}
                    onClick={() => onSelectPassIndex?.(idx, pass)}
                  >
                    <div className="pass-row-head">
                      <strong>
                        {pass.category === 'station' ? '★ ' : ''}
                        {pass.display_name}
                      </strong>
                      <span className="pass-el-pill">
                        仰角 {pass.max_elevation_deg.toFixed(0)}°
                      </span>
                    </div>
                    <div className="pass-row-meta">
                      <span>北京 {bjt}</span>
                      <span>UTC {utc}</span>
                      <span>历时 {Math.max(1, Math.round(pass.duration_seconds / 60))} 分钟</span>
                    </div>
                  </button>
                </div>
              )
            })}
          </div>
        )}

        <div className="detail-actions">
          <button
            type="button"
            className="mini-action-btn"
            onClick={() =>
              onFocusCoordinate(
                snapshot.observer_longitude,
                snapshot.observer_latitude,
                label,
                3.05,
              )
            }
          >
            全景查看过境弧
          </button>
          {onClose && (
            <button type="button" className="mini-action-btn" onClick={onClose}>
              关闭预测
            </button>
          )}
        </div>

        <p className="detail-provenance">
          <strong>官方星历来源：</strong>
          {snapshot.attribution_text}（{snapshot.source_state}）。开普勒 + J2 推演，仅供态势参考。
        </p>
      </div>
    )
  }

  // Maritime corridor inspector
  const { corridor } = selection
  const corridorProfile = getCorridorProfile(corridor.corridor_id)
  const mid = corridor.waypoints[Math.floor(corridor.waypoints.length / 2)]
  return (
    <div className="inspector-body detail-card">
      <div className="detail-head">
        <div>
          <span className="detail-eyebrow">DERIVED · 全球参考海运走廊</span>
          <h3>{corridor.name}</h3>
        </div>
        <span className="content-pill is-model">MODEL DATA</span>
      </div>

      <div className="detail-brief-box is-teal">
        <span className="detail-brief-tag">航道战略定位 · {corridorProfile.role}</span>
        <p>{corridorProfile.summary}</p>
      </div>

      <dl className="detail-facts">
        <div>
          <dt>起讫枢纽港 (UN/LOCODE)</dt>
          <dd>
            {corridor.origin_name} ({corridor.origin_locode}) ↔ {corridor.destination_name} (
            {corridor.destination_locode})
          </dd>
        </div>
        <div>
          <dt>途经咽喉要道</dt>
          <dd>{corridor.chokepoints.join(' · ')}</dd>
        </div>
        <div>
          <dt>参考海运里程</dt>
          <dd>约 {corridor.distance_nm.toLocaleString()} 海里 (NM)</dd>
        </div>
        <div>
          <dt>航段实时海况（{corridor.nearest_station_name ?? 'Open-Meteo'}）</dt>
          <dd>{corridor.sea_state_summary}</dd>
        </div>
      </dl>

      <div className="detail-actions">
        {mid && (
          <button
            type="button"
            className="mini-action-btn"
            onClick={() => onFocusCoordinate(mid.longitude, mid.latitude, corridor.name, 2.35)}
          >
            居中查看该航道
          </button>
        )}
        {onClose && (
          <button type="button" className="mini-action-btn" onClick={onClose}>
            关闭详情
          </button>
        )}
      </div>

      <p className="detail-provenance">
        <strong>数据说明：</strong>
        基于 UNECE UN/LOCODE 真实大港与海峡航路点衍生，联动 Open-Meteo 实时海况（
        {selection.weatherState}
        ）。此图层为宏观参考海运走廊，并非单船实时 AIS 航迹。
      </p>
    </div>
  )
}

function formatBeijingShort(date: Date): string {
  if (Number.isNaN(date.getTime())) return '—'
  const bjt = new Date(date.getTime() + 8 * 3600_000)
  const mm = String(bjt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(bjt.getUTCDate()).padStart(2, '0')
  const hh = String(bjt.getUTCHours()).padStart(2, '0')
  const min = String(bjt.getUTCMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${min}`
}

function formatUtcShort(date: Date): string {
  if (Number.isNaN(date.getTime())) return '—'
  const hh = String(date.getUTCHours()).padStart(2, '0')
  const min = String(date.getUTCMinutes()).padStart(2, '0')
  return `${hh}:${min}`
}
