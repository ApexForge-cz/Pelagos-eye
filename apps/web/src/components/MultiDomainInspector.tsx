import type { LiveAircraftRecord } from '../api/aviation'
import type {
  FintrafficVessel,
  GdacsHazardEvent,
  MaritimeCorridor,
  RealShipVoyage,
  SubmarineCable,
} from '../api/maritimeLive'
import type { SatelliteOrbitRecord } from '../api/space'
import {
  getAircraftProfile,
  getCorridorProfile,
  getHazardProfile,
  getSatelliteProfile,
  getShipTypeProfile,
  getSubmarineCableProfile,
} from './domainProfiles'
import {
  ALERT_LEVEL_ZH,
  HAZARD_TYPE_ZH,
  HUB_NAME_ZH,
  NAV_STATUS_TEXT_ZH,
  SHIP_TYPE_ZH,
} from './zhLabels'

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

interface MultiDomainInspectorProps {
  selection: MultiDomainSelection
  onFocusCoordinate: (lon: number, lat: number, label: string, dist?: number) => void
  onClose?: () => void
}

export function MultiDomainInspector({
  selection,
  onFocusCoordinate,
  onClose,
}: MultiDomainInspectorProps) {
  if (selection.kind === 'flight') {
    const { flight } = selection
    const route = flight.route
    const hubZh = HUB_NAME_ZH[flight.hub_name] ?? flight.hub_name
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
          <span className="state-badge is-live">{selection.sourceState}</span>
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
          <span
            className={`state-badge ${
              hazard.alert_level === 'Red'
                ? 'is-offline'
                : hazard.alert_level === 'Orange'
                  ? 'is-delayed'
                  : 'is-live'
            }`}
          >
            {alertZh}
          </span>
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
          {hazard.report_url && (
            <a
              className="mini-action-btn"
              href={hazard.report_url}
              target="_blank"
              rel="noreferrer"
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
          <span className="state-badge is-live">{selection.sourceState}</span>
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
          <a
            className="mini-action-btn"
            href={profile.officialUrl}
            target="_blank"
            rel="noreferrer"
          >
            官方项目资料 ↗
          </a>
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
          <span className="state-badge is-live">{selection.sourceState}</span>
        </div>

        <div className="flight-route-banner">
          <div className="flight-airport">
            <strong>{first?.un_locode ?? '起航港'}</strong>
            <span>{first?.name ?? '—'}</span>
          </div>
          <span className="flight-arrow" aria-hidden="true">
            🚢 ───▶
          </span>
          <div className="flight-airport is-right">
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
          <span className="state-badge is-live">{selection.sourceState}</span>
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
          <a
            className="mini-action-btn"
            href={profile.officialUrl}
            target="_blank"
            rel="noreferrer"
          >
            TeleGeography 档案 ↗
          </a>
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
