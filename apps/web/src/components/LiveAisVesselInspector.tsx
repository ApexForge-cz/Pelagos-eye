import { CircleAlert, Navigation, Ship, TimerReset } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import type { LiveAisPosition } from '../api/liveAis'
import type { LiveAisClientState } from '../api/liveAisState'
import type { FintrafficAisResponse, FintrafficVessel } from '../api/maritimeLive'
import { LIVE_AIS_MAP_LIMIT, visibleLiveAisPositions } from './liveAisVesselLayer'

export const ACCESSIBLE_AIS_LIST_LIMIT = 100

interface LiveAisVesselInspectorProps {
  state: LiveAisClientState
  transportConnected: boolean
  selectedMmsi: string | null
  onSelect: (position: LiveAisPosition) => void
  fintrafficFallback?: FintrafficAisResponse | null
  selectedFintrafficMmsi?: string | null
  onSelectFintraffic?: (vessel: FintrafficVessel) => void
}

const NAV_STATUS_ZH: Record<number, string> = {
  0: '0 · 机动航行中',
  1: '1 · 锚泊',
  2: '2 · 失控',
  3: '3 · 操纵能力受限',
  4: '4 · 受吃水限制',
  5: '5 · 系泊靠岸',
  6: '6 · 搁浅',
  7: '7 · 捕捞作业',
  8: '8 · 帆船航行',
  15: '15 · 未定义',
}

export function LiveAisVesselInspector({
  state,
  transportConnected,
  selectedMmsi,
  onSelect,
  fintrafficFallback = null,
  selectedFintrafficMmsi = null,
  onSelectFintraffic,
}: LiveAisVesselInspectorProps) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [])

  const visiblePositions = useMemo(
    () => visibleLiveAisPositions(state, now, transportConnected),
    [state, now, transportConnected],
  )
  const listedPositions = visiblePositions.slice(0, ACCESSIBLE_AIS_LIST_LIMIT)
  const selected = visiblePositions.find((position) => position.mmsi === selectedMmsi) ?? null
  const useFintrafficFallback =
    !transportConnected &&
    fintrafficFallback !== null &&
    Array.isArray(fintrafficFallback.vessels) &&
    fintrafficFallback.vessels.length > 0
  const fintrafficListed = useFintrafficFallback
    ? fintrafficFallback.vessels.slice(0, ACCESSIBLE_AIS_LIST_LIMIT)
    : []
  const unavailable = useFintrafficFallback
    ? null
    : availabilityMessage(state, transportConnected, now)

  return (
    <section className="live-ais-vessels" aria-label="实时 AIS 船舶位置观测">
      <div className="live-ais-vessels-heading">
        <div>
          <p className="panel-kicker">
            {useFintrafficFallback
              ? `Fintraffic 官源 · ${fintrafficFallback.source_state}`
              : '当前实时观测'}
          </p>
          <h3>在航船舶位置</h3>
        </div>
        <span>
          {useFintrafficFallback ? fintrafficFallback.total_live_vessels : visiblePositions.length}
        </span>
      </div>

      {useFintrafficFallback ? (
        <>
          <p className="live-ais-list-note">
            当前展示 {fintrafficListed.length} / {fintrafficFallback.total_live_vessels} 艘
            Fintraffic 官方在航船舶（{fintrafficFallback.source_state}）
          </p>
          <ul className="live-ais-vessel-list" aria-label="Fintraffic 实时 AIS 船舶列表">
            {fintrafficListed.map((vessel) => (
              <li key={vessel.mmsi}>
                <button
                  type="button"
                  aria-pressed={selectedFintrafficMmsi === vessel.mmsi}
                  onClick={() => onSelectFintraffic?.(vessel)}
                >
                  <span className="live-ais-vessel-symbol" aria-hidden="true">
                    <Navigation size={12} />
                  </span>
                  <span>
                    <strong>{vessel.name ?? `MMSI ${vessel.mmsi}`}</strong>
                    <small>
                      MMSI {vessel.mmsi} ·{' '}
                      {vessel.sog_kn !== null ? `${vessel.sog_kn.toFixed(1)} kn` : '航速未知'}
                      {vessel.destination ? ` · → ${vessel.destination}` : ''}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="live-ais-selection-help">
            点击任意船舶可飞掠定位并查看航速、航向、船型与 Fintraffic CC BY 4.0 官源溯源。
          </p>
        </>
      ) : unavailable ? (
        <div className="live-ais-vessels-empty" data-state={unavailable.label}>
          <CircleAlert size={15} />
          <div>
            <strong>{unavailable.label}</strong>
            <p>{unavailable.detail}</p>
          </div>
        </div>
      ) : visiblePositions.length === 0 ? (
        <div className="live-ais-vessels-empty" data-state="EMPTY">
          <Ship size={15} />
          <div>
            <strong>当前暂无船舶观测</strong>
            <p>覆盖海域暂未返回可用船位，这并不代表该海域没有船舶活动。</p>
          </div>
        </div>
      ) : (
        <>
          <p className="live-ais-list-note">
            当前展示 {listedPositions.length} / {visiblePositions.length} 条实时船位观测
          </p>
          {(state.truncated || Object.keys(state.positions).length > LIVE_AIS_MAP_LIMIT) && (
            <p className="live-ais-truncated">已截断展示 · 当前快照或渲染数量已达有界上限。</p>
          )}
          <ul className="live-ais-vessel-list" aria-label="当前实时 AIS 船舶列表">
            {listedPositions.map((position) => (
              <li key={position.mmsi}>
                <button
                  type="button"
                  aria-pressed={selected?.mmsi === position.mmsi}
                  onClick={() => onSelect(position)}
                >
                  <span className="live-ais-vessel-symbol" aria-hidden="true">
                    <Navigation size={12} />
                  </span>
                  <span>
                    <strong>MMSI {position.mmsi}</strong>
                    <small>{formatUtc(position.observed_at)}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {selected ? (
        <VesselObservationDetail position={selected} />
      ) : (
        visiblePositions.length > 0 && (
          <p className="live-ais-selection-help">点击任意船舶可查看航速、航向、单位与官方溯源。</p>
        )
      )}
    </section>
  )
}

function VesselObservationDetail({ position }: { position: LiveAisPosition }) {
  const sourceLink = position.provenance.source_url.startsWith('https://')
  return (
    <section className="live-ais-observation" aria-label="已选实时 AIS 船舶观测">
      <div className="live-ais-observation-title">
        <Ship size={16} />
        <div>
          <p className="panel-kicker">AIS 身份与动态观测</p>
          <h4>MMSI {position.mmsi}</h4>
          <span>{formatUtc(position.observed_at)}</span>
        </div>
      </div>
      <dl className="live-ais-observation-facts">
        <Fact label="实时坐标" value={formatCoordinate(position.latitude, position.longitude)} />
        <Fact label="对地航速" value={formatMeasure(position.speed_over_ground_knots, 'kn')} />
        <Fact label="对地航向" value={formatMeasure(position.course_over_ground_deg, '°')} />
        <Fact label="船艏真航向" value={formatMeasure(position.true_heading_deg, '°')} />
        <Fact
          label="航行状态"
          value={
            position.navigational_status_code !== null
              ? (NAV_STATUS_ZH[position.navigational_status_code] ??
                `状态码 ${position.navigational_status_code}`)
              : 'DATA UNAVAILABLE'
          }
        />
        <Fact label="来源状态" value={position.provenance.source_state} />
      </dl>
      <div className="live-ais-observation-source">
        <TimerReset size={13} aria-hidden="true" />
        <span>入库 {formatUtc(position.provenance.ingested_at)}</span>
        {sourceLink ? (
          <a href={position.provenance.source_url} target="_blank" rel="noreferrer">
            {position.provenance.attribution_text}
          </a>
        ) : (
          <span>{position.provenance.attribution_text}</span>
        )}
      </div>
      {position.quality_flags.length > 0 && (
        <p className="live-ais-quality">质量标记：{position.quality_flags.join(', ')}</p>
      )}
      <p className="live-ais-caution">
        AIS 身份与动态字段属于可出错的无线电观测值，不作为意图、安全或违规的证明。
      </p>
    </section>
  )
}

function availabilityMessage(state: LiveAisClientState, transportConnected: boolean, now: number) {
  if (!transportConnected) {
    return { label: 'DATA UNAVAILABLE', detail: '实时船舶 WebSocket 连接已断开。' }
  }
  if (state.requiresSnapshot) {
    return {
      label: '需重新同步快照',
      detail: '连续性恢复前暂隐藏旧船位，避免误导。',
    }
  }
  if (!state.status || state.status.availability === 'DATA UNAVAILABLE') {
    return {
      label: 'DATA UNAVAILABLE',
      detail: state.status?.detail ?? '当前暂无可用的实时 AIS 状态。',
    }
  }
  if (state.status.coverage.state === 'NO COVERAGE') {
    return { label: 'NO COVERAGE', detail: state.status.coverage.description }
  }
  if (
    state.status.connection_state !== 'CONNECTED' ||
    state.status.source_state === 'OFFLINE' ||
    state.status.source_state === 'DELAYED'
  ) {
    return { label: 'DATA UNAVAILABLE', detail: state.status.detail }
  }
  if (state.status.source_state === 'CACHED') {
    const elapsed = (now - Date.parse(state.status.emitted_at)) / 1_000
    const effectiveCacheAge =
      state.status.cache_age_seconds === null || !Number.isFinite(elapsed)
        ? Number.POSITIVE_INFINITY
        : state.status.cache_age_seconds + Math.max(0, elapsed)
    if (effectiveCacheAge > 300) {
      return {
        label: 'DATA UNAVAILABLE',
        detail: '最近一次校验的 AIS 缓存已超过 5 分钟展示有效期。',
      }
    }
  }
  return null
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

function formatUtc(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'DATA UNAVAILABLE'
  return `${new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'UTC',
  }).format(date)} UTC`
}

function formatCoordinate(latitude: number, longitude: number) {
  return `${latitude.toFixed(5)}°, ${longitude.toFixed(5)}° · WGS 84`
}

function formatMeasure(value: number | null, unit: string) {
  return value === null ? 'DATA UNAVAILABLE' : `${value.toFixed(1)} ${unit}`
}
