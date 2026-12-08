import type { LiveAircraftRecord } from '../api/aviation'
import type { FintrafficVessel, GdacsHazardEvent, MaritimeCorridor } from '../api/maritimeLive'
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
    return (
      <div className="inspector-body detail-card">
        <div className="detail-head">
          <div>
            <span className="detail-eyebrow">芬兰交通部 Fintraffic 官方免密钥实时 AIS</span>
            <h3>{vessel.name ?? `MMSI ${vessel.mmsi}`}</h3>
          </div>
          <span className="state-badge is-live">{selection.sourceState}</span>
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

  // Maritime corridor inspector
  const { corridor } = selection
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
