import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Database,
  History,
  MapPin,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react'

import type {
  GeofenceItem,
  GroundedFinding,
  HistoryCorridorsData,
  HistorySummaryData,
  HistoryTracksData,
  IngestionDiagnosticsData,
  IntelligenceBriefData,
  RegionPreset,
  RiskIndicator,
  RiskIndicatorsData,
  RiskReviewStatus,
  RiskSeverity,
} from '../api/analytics'
import type { AdminTabId } from '../api/ops'
import type { IngestionRun, PlatformStatus } from '../api/status'
import { AreaTrendChart } from './HudCharts'
import { SourceCard } from './SourceCard'
import { StateBadge } from './StateBadge'

const SEVERITY_ZH: Record<RiskSeverity, string> = {
  elevated: '较高关注',
  warning: '预警复核',
  info: '一般信息',
}

const REVIEW_STATUS_ZH: Record<RiskReviewStatus, string> = {
  open: '待复核',
  acknowledged: '已确认',
  dismissed: '已归档',
}

const GROUNDING_ZH: Record<IntelligenceBriefData['grounding_status'], string> = {
  grounded: '证据充分',
  partial_coverage: '部分覆盖',
  insufficient_evidence: '证据不足已拒答',
}

const CONFIDENCE_ZH: Record<GroundedFinding['confidence'], string> = {
  high: '高',
  moderate: '中',
  limited: '有限',
}

const EVIDENCE_KEY_ZH: Record<string, string> = {
  distance_km: '球面距离 (km)',
  geodesic_distance_km: '球面距离 (km)',
  magnitude: '震级',
  depth_km: '震源深度 (km)',
  sog_knots: '航速 (kt)',
  speed_knots: '航速 (kt)',
  circular_delta_deg: '航向变化 (°)',
  course_delta_deg: '航向变化 (°)',
  gap_seconds: '信号间隔 (秒)',
  gap_minutes: '信号间隔 (分)',
  wave_height_m: '有效波高 (m)',
  ocean_current_velocity_kmh: '洋流流速 (km/h)',
  nearest_port_name: '邻近港口',
  port_name: '邻近港口',
  mmsi: 'MMSI',
  event_id: '地震事件 ID',
}

const RUN_STATUS_ZH: Record<IngestionRun['status'], string> = {
  succeeded: '成功',
  failed: '失败',
  running: '运行中',
  partial: '部分成功',
}

function formatLatLonHemisphere(lat: number, lon: number): string {
  const latDir = lat >= 0 ? '°N' : '°S'
  const lonDir = lon >= 0 ? '°E' : '°W'
  return `${Math.abs(lat).toFixed(2)}${latDir}, ${Math.abs(lon).toFixed(2)}${lonDir}`
}

export function HistoryAnalyticsDrawer({
  summary,
  tracks,
  corridors,
  playbackIso,
  onPlaybackChange,
  onFocusCoordinate,
  onClose,
}: {
  summary: HistorySummaryData | null
  tracks: HistoryTracksData | null
  corridors: HistoryCorridorsData | null
  playbackIso: string | null
  onPlaybackChange: (iso: string | null) => void
  onFocusCoordinate: (longitude: number, latitude: number, label: string) => void
  onClose: () => void
}) {
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<1 | 2 | 4>(1)
  const [compareA, setCompareA] = useState(0)
  const [compareB, setCompareB] = useState(1)

  const timelineRange = useMemo(() => {
    if (!summary) return null
    const startMs = Date.parse(summary.coverage.earliest_at)
    const endMs = Date.parse(summary.coverage.latest_at)
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null
    return { startMs, endMs, spanMs: endMs - startMs }
  }, [summary])

  const currentMs = useMemo(() => {
    if (!timelineRange) return 0
    const parsed = playbackIso ? Date.parse(playbackIso) : NaN
    return Number.isFinite(parsed) ? parsed : timelineRange.endMs
  }, [playbackIso, timelineRange])

  useEffect(() => {
    if (!playing || !timelineRange) return
    const timer = window.setInterval(() => {
      const next = currentMs + speed * 30_000
      if (next >= timelineRange.endMs) {
        onPlaybackChange(new Date(timelineRange.startMs).toISOString())
      } else {
        onPlaybackChange(new Date(next).toISOString())
      }
    }, 650)
    return () => window.clearInterval(timer)
  }, [playing, speed, currentMs, timelineRange, onPlaybackChange])

  if (!summary) {
    return (
      <section className="workspace-drawer" aria-label="历史航迹与流量分析">
        <div className="drawer-header">
          <h2>
            <History size={16} /> 历史航迹与流量分析
          </h2>
          <button type="button" className="secondary-button" onClick={onClose}>
            返回总览
          </button>
        </div>
        <p className="record-state is-unavailable">
          DATA UNAVAILABLE · 未读取到 NOAA MarineCadastre 历史归档
        </p>
      </section>
    )
  }

  const bucketA = summary.buckets[compareA] ?? summary.buckets[0]
  const bucketB = summary.buckets[compareB] ?? summary.buckets[summary.buckets.length - 1]
  const bucketDelta = bucketA && bucketB ? bucketB.position_count - bucketA.position_count : null

  return (
    <section className="workspace-drawer" aria-label="历史航迹与流量分析">
      <div className="drawer-header">
        <div>
          <h2>
            <History size={16} /> 历史航迹回放与流量对比（美国水域）
          </h2>
          <p className="drawer-note">DERIVED · {summary.coverage.region} · 绝不宣称全球历史覆盖</p>
        </div>
        <div className="drawer-actions">
          <StateBadge state={summary.provenance.source_state} />
          <span className="content-pill">DERIVED</span>
          <button
            type="button"
            className="secondary-button"
            onClick={() =>
              onFocusCoordinate(
                (summary.coverage.min_longitude + summary.coverage.max_longitude) / 2,
                (summary.coverage.min_latitude + summary.coverage.max_latitude) / 2,
                '美湾历史归档',
              )
            }
          >
            定位美国墨西哥湾
          </button>
          <button type="button" className="secondary-button" onClick={onClose}>
            返回总览
          </button>
        </div>
      </div>

      {summary.coverage_status === 'NO COVERAGE' && (
        <p className="caveat-banner" role="status">
          NO COVERAGE · {summary.coverage_note}（当前查询范围不在 NOAA MarineCadastre
          美国水域历史归档覆盖内，未用零值替代）
        </p>
      )}

      <div className="drawer-grid">
        <div className="drawer-card">
          <h3>时间轴回放控制（不插值未观测段）</h3>
          {timelineRange && (
            <div className="playback-bar">
              <button
                type="button"
                className="primary-pill"
                onClick={() => {
                  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
                  setPlaying((v) => !v)
                }}
              >
                {playing ? <Pause size={13} /> : <Play size={13} />}
                <span>{playing ? '暂停' : '播放'}</span>
              </button>
              <div className="speed-group" role="group" aria-label="回放倍率">
                {([1, 2, 4] as const).map((factor) => (
                  <button
                    key={factor}
                    type="button"
                    className={`mini-tab ${speed === factor ? 'is-active' : ''}`}
                    onClick={() => setSpeed(factor)}
                  >
                    {factor}x
                  </button>
                ))}
              </div>
              <input
                type="range"
                min={timelineRange.startMs}
                max={timelineRange.endMs}
                step={15_000}
                value={currentMs}
                aria-label="历史回放时间滑块"
                onChange={(e) => onPlaybackChange(new Date(Number(e.target.value)).toISOString())}
              />
              <span className="mono-time">{formatShortUtc(new Date(currentMs).toISOString())}</span>
            </div>
          )}
          <div className="stat-strip">
            <div>
              <span>有效位置</span>
              <strong>{summary.total_positions.toLocaleString()} 条</strong>
            </div>
            <div>
              <span>去重船舶</span>
              <strong>{summary.unique_vessels.toLocaleString()} 艘</strong>
            </div>
            <div>
              <span>平均航速</span>
              <strong>
                {summary.mean_sog_knots !== null ? `${summary.mean_sog_knots} kt` : '—'}
              </strong>
            </div>
            <div>
              <span>SOG 缺失率</span>
              <strong>
                {summary.missing_sog_rate !== null
                  ? `${(summary.missing_sog_rate * 100).toFixed(1)}%`
                  : '—'}
              </strong>
            </div>
          </div>
          <AreaTrendChart
            ariaLabel="历史 AIS 分桶位置数"
            unit="条"
            color="#b6a6eb"
            points={summary.buckets.map((b) => ({
              label: formatHourMin(b.bucket_start),
              value: b.position_count,
              secondary: `${b.unique_vessels} 艘`,
            }))}
          />
          <p className="provenance-footnote">
            口径：{summary.denominator_description} · 版本 {summary.provenance.data_version}
          </p>
        </div>

        <div className="drawer-card">
          <h3>时段对比模式（DERIVED）</h3>
          {summary.buckets.length >= 2 ? (
            <>
              <div className="compare-controls">
                <label>
                  <span>时间窗 A</span>
                  <select value={compareA} onChange={(e) => setCompareA(Number(e.target.value))}>
                    {summary.buckets.map((b, idx) => (
                      <option key={b.bucket_start} value={idx}>
                        {formatHourMin(b.bucket_start)} UTC ({b.position_count} 条)
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>时间窗 B</span>
                  <select value={compareB} onChange={(e) => setCompareB(Number(e.target.value))}>
                    {summary.buckets.map((b, idx) => (
                      <option key={b.bucket_start} value={idx}>
                        {formatHourMin(b.bucket_start)} UTC ({b.position_count} 条)
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="compare-grid">
                <div className="compare-box">
                  <span>窗口 A</span>
                  <strong>{bucketA?.position_count ?? 0} 条</strong>
                  <small>
                    {bucketA?.unique_vessels ?? 0} 艘 · 均速 {bucketA?.mean_sog_knots ?? '—'} kt
                  </small>
                </div>
                <div className="compare-box">
                  <span>窗口 B</span>
                  <strong>{bucketB?.position_count ?? 0} 条</strong>
                  <small>
                    {bucketB?.unique_vessels ?? 0} 艘 · 均速 {bucketB?.mean_sog_knots ?? '—'} kt
                  </small>
                </div>
                <div className="compare-box is-delta">
                  <span>变化量 B - A</span>
                  <strong>
                    {bucketDelta !== null ? `${bucketDelta >= 0 ? '+' : ''}${bucketDelta}` : '—'}
                  </strong>
                  <small>同源分桶直接差值</small>
                </div>
              </div>
            </>
          ) : (
            <p className="record-state">当前时间窗不足两个分桶</p>
          )}
          <h3>高密度网格走廊（TOP 6 · {corridors?.grid_resolution_deg ?? 0.15}°）</h3>
          <div className="compact-table">
            {(corridors?.cells ?? []).slice(0, 6).map((cell, idx) => (
              <button
                key={cell.cell_id}
                type="button"
                className="compact-row"
                onClick={() =>
                  onFocusCoordinate(cell.center_longitude, cell.center_latitude, cell.cell_id)
                }
              >
                <span className="rank-chip">{idx + 1}</span>
                <span>{formatLatLonHemisphere(cell.center_latitude, cell.center_longitude)}</span>
                <strong>{cell.position_count} 条</strong>
                <small>{(cell.density_share * 100).toFixed(1)}%</small>
              </button>
            ))}
          </div>
        </div>

        <div className="drawer-card is-wide">
          <h3>有界船舶分段轨迹（{tracks?.tracks.length ?? 0} 艘）</h3>
          <p className="provenance-footnote">{tracks?.sampling_disclosure ?? ''}</p>
          <div className="tracks-list">
            {(tracks?.tracks ?? []).slice(0, 10).map((track) => {
              const first = track.segments[0]?.[0]
              return (
                <button
                  key={track.mmsi}
                  type="button"
                  className="track-row"
                  onClick={() => {
                    if (first) {
                      onFocusCoordinate(
                        first.longitude,
                        first.latitude,
                        track.vessel_name ?? `MMSI ${track.mmsi}`,
                      )
                    }
                  }}
                >
                  <strong>{track.vessel_name ?? `MMSI ${track.mmsi}`}</strong>
                  <span>MMSI {track.mmsi}</span>
                  <span>{track.total_distance_nm.toFixed(2)} nm</span>
                  <span>
                    {track.point_count} 点 · {track.segment_count} 段 · {track.gap_count} 缺口
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}

export function RiskCenterDrawer({
  riskData,
  geofences,
  actionError = null,
  onReview,
  onCreateGeofence,
  onDeleteGeofence,
  onFocusCoordinate,
  onOpenAdmin,
  onClose,
}: {
  riskData: RiskIndicatorsData | null
  geofences: GeofenceItem[]
  actionError?: string | null
  onReview: (indicator: RiskIndicator, status: RiskReviewStatus) => Promise<void>
  onCreateGeofence: (payload: {
    name: string
    description?: string
    min_longitude: number
    min_latitude: number
    max_longitude: number
    max_latitude: number
  }) => Promise<void>
  onDeleteGeofence: (id: string) => Promise<void>
  onFocusCoordinate: (longitude: number, latitude: number, label: string) => void
  onOpenAdmin?: (tab: AdminTabId) => void
  onClose: () => void
}) {
  const [ruleFilter, setRuleFilter] = useState<string>('all')
  const [fenceName, setFenceName] = useState('美湾核心航道复核区')
  const [minLon, setMinLon] = useState('-90.6')
  const [minLat, setMinLat] = useState('28.5')
  const [maxLon, setMaxLon] = useState('-89.2')
  const [maxLat, setMaxLat] = useState('29.8')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const indicators = useMemo(() => {
    const all = riskData?.indicators ?? []
    return ruleFilter === 'all' ? all : all.filter((item) => item.rule_id === ruleFilter)
  }, [riskData, ruleFilter])

  const submitGeofence = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmedName = fenceName.trim()
    const parsedMinLon = Number(minLon)
    const parsedMinLat = Number(minLat)
    const parsedMaxLon = Number(maxLon)
    const parsedMaxLat = Number(maxLat)
    if (!trimmedName) {
      setFormError('请输入有效的围栏名称')
      return
    }
    if (
      ![parsedMinLon, parsedMinLat, parsedMaxLon, parsedMaxLat].every((value) =>
        Number.isFinite(value),
      )
    ) {
      setFormError('围栏坐标必须为有效数字（WGS 84）')
      return
    }
    if (
      parsedMinLon < -180 ||
      parsedMaxLon > 180 ||
      parsedMinLon >= parsedMaxLon ||
      parsedMinLat < -90 ||
      parsedMaxLat > 90 ||
      parsedMinLat >= parsedMaxLat
    ) {
      setFormError('坐标须满足 -180 ≤ 西经 < 东经 ≤ 180 且 -90 ≤ 南纬 < 北纬 ≤ 90')
      return
    }
    setFormError(null)
    setSubmitting(true)
    try {
      await onCreateGeofence({
        name: trimmedName,
        description: 'PostGIS WGS 84 有界地理围栏复核区',
        min_longitude: parsedMinLon,
        min_latitude: parsedMinLat,
        max_longitude: parsedMaxLon,
        max_latitude: parsedMaxLat,
      })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="workspace-drawer" aria-label="风险规则与异常复核中心">
      <div className="drawer-header">
        <div>
          <h2>
            <AlertTriangle size={16} /> 风险与异常复核中心（{riskData?.engine_version ?? 'v1.0'}）
          </h2>
          <p className="drawer-note">
            所有指标仅供人工复核，不构成意图认定、违规判断、碰撞预警或应急指挥结论。
          </p>
        </div>
        <div className="drawer-header-actions">
          {onOpenAdmin && (
            <button
              type="button"
              className="secondary-button is-admin-link"
              onClick={() => onOpenAdmin('risk')}
            >
              <ShieldCheck size={14} /> 前往后台批量审批与导出
            </button>
          )}
          <button type="button" className="secondary-button" onClick={onClose}>
            返回总览
          </button>
        </div>
      </div>

      {actionError && (
        <p className="form-error-msg" role="alert">
          {actionError}
        </p>
      )}

      <div className="filter-pills" role="group" aria-label="按规则筛选">
        {[
          { id: 'all', label: `全部 (${riskData?.total_indicators ?? 0})` },
          { id: 'seismic_port_proximity', label: '地震邻近港口' },
          { id: 'ais_high_speed_observation', label: '高航速观测' },
          { id: 'ais_course_deviation', label: '航向突变' },
          { id: 'ais_observation_gap', label: 'AIS观测间隔' },
          { id: 'marine_wave_advisory', label: '海况模型提示' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            className={`mini-tab ${ruleFilter === item.id ? 'is-active' : ''}`}
            onClick={() => setRuleFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="drawer-grid">
        <div className="drawer-card is-wide">
          <h3>可解释规则指标队列（点击状态即时持久化到 PostGIS）</h3>
          {indicators.length === 0 ? (
            <p className="record-state">当前筛选条件下无待复核指标</p>
          ) : (
            <div className="risk-queue">
              {indicators.slice(0, 18).map((item) => (
                <article key={item.indicator_id} className={`risk-item is-${item.severity}`}>
                  <div className="risk-item-head">
                    <div className="risk-badges">
                      <span className={`severity-pill is-${item.severity}`}>
                        {SEVERITY_ZH[item.severity] ?? item.severity}
                      </span>
                      <span className="content-pill">{item.content_label}</span>
                      <StateBadge state={item.source_state} />
                      <span className="rule-tag">
                        {item.rule_id}@{item.rule_version}
                      </span>
                    </div>
                    <span className={`review-pill is-${item.review_status}`}>
                      {REVIEW_STATUS_ZH[item.review_status] ?? item.review_status}
                    </span>
                  </div>
                  <h4>{item.title}</h4>
                  <p>{item.summary}</p>
                  <div className="risk-evidence">
                    {Object.entries(item.evidence)
                      .slice(0, 5)
                      .map(([k, v]) => (
                        <span key={k}>
                          {EVIDENCE_KEY_ZH[k] ?? k}：<strong>{String(v)}</strong>
                        </span>
                      ))}
                  </div>
                  <div className="risk-actions">
                    <button
                      type="button"
                      className="mini-tab"
                      onClick={() => onFocusCoordinate(item.longitude, item.latitude, item.title)}
                    >
                      <MapPin size={12} /> 定位地图
                    </button>
                    <button
                      type="button"
                      className="mini-tab"
                      onClick={() => void onReview(item, 'acknowledged')}
                    >
                      <CheckCircle2 size={12} /> 确认已阅
                    </button>
                    <button
                      type="button"
                      className="mini-tab"
                      onClick={() => void onReview(item, 'dismissed')}
                    >
                      <XCircle size={12} /> 归档忽略
                    </button>
                    {item.review_status !== 'open' && (
                      <button
                        type="button"
                        className="mini-tab"
                        onClick={() => void onReview(item, 'open')}
                      >
                        重新打开
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>

        <div className="drawer-card">
          <h3>PostGIS 地理围栏管理（WGS 84 球面坐标）</h3>
          <form className="geofence-form" onSubmit={(e) => void submitGeofence(e)}>
            <label>
              <span>围栏名称</span>
              <input
                value={fenceName}
                onChange={(e) => setFenceName(e.target.value)}
                required
                maxLength={120}
              />
            </label>
            <div className="bbox-inputs">
              <label>
                <span>西经</span>
                <input value={minLon} onChange={(e) => setMinLon(e.target.value)} required />
              </label>
              <label>
                <span>南纬</span>
                <input value={minLat} onChange={(e) => setMinLat(e.target.value)} required />
              </label>
              <label>
                <span>东经</span>
                <input value={maxLon} onChange={(e) => setMaxLon(e.target.value)} required />
              </label>
              <label>
                <span>北纬</span>
                <input value={maxLat} onChange={(e) => setMaxLat(e.target.value)} required />
              </label>
            </div>
            {formError && (
              <p className="form-error-msg" role="alert">
                {formError}
              </p>
            )}
            <button type="submit" className="primary-pill" disabled={submitting}>
              <Plus size={13} /> {submitting ? '保存中…' : '创建围栏'}
            </button>
          </form>

          <div className="geofence-list">
            {geofences.length === 0 ? (
              <p className="record-state">尚未创建自定义地理围栏</p>
            ) : (
              geofences.map((fence) => (
                <div key={fence.id} className="geofence-row">
                  <div>
                    <strong>{fence.name}</strong>
                    <small>
                      [{fence.min_longitude.toFixed(1)}..{fence.max_longitude.toFixed(1)},{' '}
                      {fence.min_latitude.toFixed(1)}..{fence.max_latitude.toFixed(1)}]
                    </small>
                    <small>
                      历史位置 {fence.historical_ais_positions} 条 · 船舶{' '}
                      {fence.historical_ais_vessels} 艘 · 公开港口 {fence.public_ports_inside} 个
                    </small>
                  </div>
                  <button
                    type="button"
                    className="icon-danger"
                    aria-label={`删除围栏 ${fence.name}`}
                    onClick={() => void onDeleteGeofence(fence.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

export function IntelligenceDrawer({
  presets,
  brief,
  loading,
  actionError = null,
  onGenerate,
  onFocusCoordinate,
  onClose,
}: {
  presets: RegionPreset[]
  brief: IntelligenceBriefData | null
  loading: boolean
  actionError?: string | null
  onGenerate: (
    presetId: string,
    topic: 'overview' | 'ports' | 'seismic' | 'history' | 'risk',
  ) => Promise<void>
  onFocusCoordinate: (longitude: number, latitude: number, label: string) => void
  onClose: () => void
}) {
  const [presetId, setPresetId] = useState(presets[0]?.preset_id ?? 'us-gulf-ais')
  const [topic, setTopic] = useState<'overview' | 'ports' | 'seismic' | 'history' | 'risk'>(
    'overview',
  )

  return (
    <section className="workspace-drawer" aria-label="证据驱动智能态势简报">
      <div className="drawer-header">
        <div>
          <h2>
            <BrainCircuit size={16} /> 证据驱动海事态势简报（零幻觉确定性汇编）
          </h2>
          <p className="drawer-note">
            每条结论必须绑定可核验记录 ID 与时间戳；超出覆盖范围时明确拒答或标注 NO COVERAGE。
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={onClose}>
          返回总览
        </button>
      </div>

      <div className="intel-toolbar">
        <label>
          <span>目标海域预设</span>
          <select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
            {(presets.length > 0
              ? presets
              : [
                  { preset_id: 'us-gulf-ais', name: '美国墨西哥湾（历史 AIS）' },
                  { preset_id: 'gulf-of-finland', name: '芬兰湾（实时 AIS 试点）' },
                  { preset_id: 'east-asia', name: '东亚与西太平洋' },
                  { preset_id: 'global', name: '全球海事总览' },
                ]
            ).map((preset) => (
              <option key={preset.preset_id} value={preset.preset_id}>
                {preset.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>分析专题</span>
          <select
            value={topic}
            onChange={(e) =>
              setTopic(e.target.value as 'overview' | 'ports' | 'seismic' | 'history' | 'risk')
            }
          >
            <option value="overview">综合海事态势</option>
            <option value="ports">公开港口分布</option>
            <option value="seismic">地震背景风险</option>
            <option value="history">历史 AIS 流量</option>
            <option value="risk">确定性风险规则</option>
          </select>
        </label>
        <button
          type="button"
          className="primary-pill"
          disabled={loading}
          onClick={() => void onGenerate(presetId, topic)}
        >
          <ShieldCheck size={14} /> {loading ? '汇编证据中…' : '生成证据简报'}
        </button>
      </div>

      {actionError && (
        <p className="form-error-msg" role="alert">
          {actionError}
        </p>
      )}

      {brief ? (
        <div className="drawer-grid">
          <div className="drawer-card is-wide">
            <div className="intel-head">
              <strong>{brief.region_label}</strong>
              <span className={`grounding-pill is-${brief.grounding_status}`}>
                {GROUNDING_ZH[brief.grounding_status] ?? brief.grounding_status}
              </span>
              <span className="content-pill">{brief.content_label}</span>
              <small>{brief.algorithm_version}</small>
            </div>
            <p className="intel-summary">{brief.summary}</p>
            {brief.refusal_or_caveat && <p className="caveat-banner">{brief.refusal_or_caveat}</p>}
            <div className="findings-list">
              {brief.findings.map((finding) => (
                <article key={finding.finding_id} className="finding-card">
                  <div className="finding-meta">
                    <span className="content-pill">{finding.content_label}</span>
                    <StateBadge state={finding.source_state} />
                    <span>置信度：{CONFIDENCE_ZH[finding.confidence] ?? finding.confidence}</span>
                  </div>
                  <p>{finding.statement}</p>
                  {finding.evidence_refs.length > 0 && (
                    <div className="evidence-chips">
                      {finding.evidence_refs.map((ref) => (
                        <button
                          key={`${ref.entity_type}-${ref.entity_id}`}
                          type="button"
                          className="evidence-chip"
                          onClick={() => {
                            if (ref.longitude !== null && ref.latitude !== null) {
                              onFocusCoordinate(ref.longitude, ref.latitude, ref.label)
                            }
                          }}
                        >
                          <MapPin size={11} /> {ref.label}
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
            <p className="provenance-footnote">{brief.disclaimer}</p>
          </div>

          <div className="drawer-card">
            <h3>数据源覆盖透视矩阵</h3>
            <div className="coverage-matrix">
              {brief.coverage_matrix.map((entry) => (
                <div key={entry.source_slug} className="coverage-row">
                  <div>
                    <strong>{entry.display_name}</strong>
                    <small>{entry.note}</small>
                  </div>
                  <div className="coverage-tags">
                    <StateBadge state={entry.source_state} />
                    <span className="content-pill">
                      {entry.coverage_status === 'COVERED' ? '已覆盖' : entry.coverage_status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <p className="record-state">请选择海域与专题并点击“生成证据简报”</p>
      )}
    </section>
  )
}

export interface LiveFeedHealthItem {
  id: string
  name: string
  domain: string
  state: 'LIVE' | 'CACHED' | 'DELAYED' | 'OFFLINE'
  contentLabel: string
  countText: string
  cacheAgeSec: number | null
  retrievedAt?: string | null
  coverage: string
}

export function DataProvenanceDrawer({
  status,
  runs,
  liveFeeds = [],
  onOpenAdmin,
  onClose,
}: {
  status: PlatformStatus | null
  runs: IngestionDiagnosticsData | null
  liveFeeds?: LiveFeedHealthItem[]
  onOpenAdmin?: (tab: AdminTabId) => void
  onClose: () => void
}) {
  const [clockMs, setClockMs] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setClockMs(Date.now()), 10_000)
    return () => window.clearInterval(timer)
  }, [])
  const activeFeedCount = liveFeeds.filter((f) => f.state !== 'OFFLINE').length
  return (
    <section className="workspace-drawer" aria-label="数据溯源、采集诊断与系统健康">
      <div className="drawer-header">
        <div>
          <h2>
            <Database size={16} /> 数据源溯源、全链路多域健康矩阵与采集诊断
          </h2>
          <p className="drawer-note">
            覆盖 PostGIS/Redis 基础设施、数据库官源新鲜度策略、10
            路扩展空天海地实时源健康状态与有界采集批次诊断。
          </p>
        </div>
        <div className="drawer-header-actions">
          {onOpenAdmin && (
            <>
              <button
                type="button"
                className="secondary-button is-admin-link"
                onClick={() => onOpenAdmin('sources')}
              >
                <ShieldCheck size={14} /> 后台数据源与同步
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => onOpenAdmin('scheduler')}
              >
                定时调度
              </button>
            </>
          )}
          <button type="button" className="secondary-button" onClick={onClose}>
            返回总览
          </button>
        </div>
      </div>

      {liveFeeds.length > 0 && (
        <div className="drawer-card is-wide" style={{ marginBottom: '0.75rem' }}>
          <div className="drawer-subhead">
            <h3>
              全链路空天海地实时官源健康矩阵（{activeFeedCount} / {liveFeeds.length} 路活跃）
            </h3>
            <div className="drawer-pill-pair">
              <span className="content-pill">MODEL DATA</span>
              <span className="content-pill">DERIVED</span>
            </div>
          </div>
          <div className="runs-table-wrap">
            <table className="runs-table">
              <thead>
                <tr>
                  <th>数据源名称</th>
                  <th>所属领域</th>
                  <th>来源状态</th>
                  <th>数据属性</th>
                  <th>当前规模</th>
                  <th>缓存年龄</th>
                  <th>覆盖范围说明</th>
                </tr>
              </thead>
              <tbody>
                {liveFeeds.map((feed) => {
                  const retrievedMs = feed.retrievedAt ? Date.parse(feed.retrievedAt) : NaN
                  const effectiveAgeSec = Number.isFinite(retrievedMs)
                    ? Math.max(0, Math.floor((clockMs - retrievedMs) / 1000))
                    : feed.cacheAgeSec
                  return (
                    <tr key={feed.id}>
                      <td>
                        <strong>{feed.name}</strong>
                      </td>
                      <td>{feed.domain}</td>
                      <td>
                        <StateBadge state={feed.state} />
                      </td>
                      <td>
                        <span className="content-pill">{feed.contentLabel}</span>
                      </td>
                      <td>{feed.countText}</td>
                      <td>
                        {effectiveAgeSec !== null
                          ? effectiveAgeSec < 60
                            ? `${effectiveAgeSec}s`
                            : `${Math.round(effectiveAgeSec / 60)}m`
                          : '—'}
                      </td>
                      <td>{feed.coverage}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="drawer-grid is-provenance-grid">
        <div className="drawer-card">
          <h3>平台基础设施状态</h3>
          {status ? (
            <div className="stat-strip">
              <div>
                <span>整体状态</span>
                <strong>{status.system.overall_state}</strong>
              </div>
              <div>
                <span>PostGIS</span>
                <strong>{status.system.database.state}</strong>
              </div>
              <div>
                <span>Redis</span>
                <strong>{status.system.redis?.state ?? 'N/A'}</strong>
              </div>
              <div>
                <span>检查时间</span>
                <strong>{formatShortUtc(status.system.checked_at)}</strong>
              </div>
            </div>
          ) : (
            <p className="record-state is-unavailable">DATA UNAVAILABLE</p>
          )}
          <div className="source-cards-stack">
            {status?.catalog.sources.map((src) => (
              <SourceCard key={src.slug} source={src} />
            ))}
          </div>
        </div>

        <div className="drawer-card">
          <h3>采集批次运行诊断记录（共匹配 {runs?.total_matching ?? 0} 次）</h3>
          {runs && runs.runs.length > 0 ? (
            <div className="runs-table-wrap">
              <table className="runs-table">
                <thead>
                  <tr>
                    <th>数据源</th>
                    <th>状态</th>
                    <th>来源态</th>
                    <th>版本</th>
                    <th>接收 / 接受 / 拒绝</th>
                    <th>接受率</th>
                    <th>耗时</th>
                    <th>开始时间 (UTC)</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.runs.map((run) => (
                    <tr key={run.run_id}>
                      <td>{run.source_slug}</td>
                      <td>{RUN_STATUS_ZH[run.status] ?? run.status}</td>
                      <td>
                        <StateBadge state={run.source_state} />
                      </td>
                      <td>{run.data_version ?? '—'}</td>
                      <td>
                        {run.records_received} / {run.records_accepted} / {run.records_rejected}
                      </td>
                      <td>
                        {run.acceptance_rate !== null
                          ? `${(run.acceptance_rate * 100).toFixed(1)}%`
                          : '—'}
                      </td>
                      <td>{run.duration_seconds !== null ? `${run.duration_seconds}s` : '—'}</td>
                      <td>{formatShortUtc(run.started_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="record-state">暂无可显示的采集运行诊断记录</p>
          )}
        </div>
      </div>
    </section>
  )
}

function formatHourMin(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(date)
}

function formatShortUtc(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return `${new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(date)} UTC`
}
