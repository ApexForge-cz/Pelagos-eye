import { CircleAlert, Radio, ShieldCheck } from 'lucide-react'

import type { LiveAisGapEvent, LiveAisStatusEvent } from '../api/liveAis'
import type { FintrafficAisResponse } from '../api/maritimeLive'

interface LiveAisStatusPanelProps {
  status: LiveAisStatusEvent | null
  gap?: LiveAisGapEvent | null
  transportConnected?: boolean
  transportIssue?: string | null
  fintrafficFallback?: FintrafficAisResponse | null
  staticPagesMode?: boolean
}

const CONNECTION_LABELS: Record<LiveAisStatusEvent['connection_state'], string> = {
  CONNECTED: '已连接',
  CONNECTING: '连接中',
  RECONNECTING: '重连中',
  DISCONNECTED: '已断开',
}

const GAP_REASON_LABELS: Record<LiveAisGapEvent['reason'], string> = {
  provider_disconnect: '上游数据流中断',
  server_backpressure: '服务端背压缓冲溢出',
  client_backpressure: '客户端消费背压过慢',
  subscription_change: '上游订阅范围变更',
}

export function LiveAisStatusPanel({
  status,
  gap = null,
  transportConnected = false,
  transportIssue = null,
  fintrafficFallback = null,
  staticPagesMode = false,
}: LiveAisStatusPanelProps) {
  const useFintrafficFallback =
    !transportConnected &&
    fintrafficFallback !== null &&
    (fintrafficFallback.returned_vessels > 0 || fintrafficFallback.total_live_vessels > 0)

  const connection = transportConnected
    ? (status?.connection_state ?? 'CONNECTING')
    : 'DISCONNECTED'
  const sourceState = transportConnected
    ? (status?.source_state ?? 'OFFLINE')
    : useFintrafficFallback
      ? fintrafficFallback.source_state
      : 'OFFLINE'
  const availability = transportConnected
    ? (status?.availability ?? 'DATA UNAVAILABLE')
    : useFintrafficFallback
      ? 'AVAILABLE'
      : 'DATA UNAVAILABLE'
  const coverage = transportConnected
    ? (status?.coverage.state ?? 'DATA UNAVAILABLE')
    : useFintrafficFallback
      ? 'COVERED'
      : 'DATA UNAVAILABLE'
  const detail = useFintrafficFallback
    ? fintrafficFallback.source_state === 'LIVE'
      ? `已直连芬兰交通局 Fintraffic 开放 AIS 官源（${fintrafficFallback.total_live_vessels.toLocaleString()} 艘在航 · 靠港 ${fintrafficFallback.total_port_calls} · 每 60 秒自动更新）；${staticPagesMode ? '静态公网版无后端 WebSocket 推流。' : '后端 Pelyr WebSocket 推流未连接。'}`
      : `当前展示 Fintraffic 官方缓存快照（${fintrafficFallback.total_live_vessels.toLocaleString()} 艘 · 缓存约 ${formatCacheAgeZh(fintrafficFallback.cache_age_seconds)}），点击“同步官源”可重试实时直连。`
    : (transportIssue ??
      (transportConnected
        ? (status?.detail ?? '正在等待实时船舶初始快照与状态同步。')
        : '实时船舶 WebSocket 连接已断开，请点击“刷新数据”重试。'))
  const isAvailable = availability === 'AVAILABLE'
  const observedAt = transportConnected
    ? status?.last_observation_at
    : useFintrafficFallback
      ? (fintrafficFallback.data_updated_at ?? fintrafficFallback.retrieved_at)
      : null

  return (
    <section className="live-ais-status" aria-label="实时 AIS 船舶流状态">
      <div className="live-ais-status-heading">
        <div>
          <p className="panel-kicker">
            {useFintrafficFallback
              ? '芬兰湾 / 波罗的海 · Fintraffic 官源'
              : '实时船舶流 · 芬兰湾试点'}
          </p>
          <h3>实时 AIS 数据通道</h3>
        </div>
        <Radio size={17} className={isAvailable ? 'live-ais-icon is-live' : 'live-ais-icon'} />
      </div>

      <div className="live-ais-state" data-state={isAvailable ? 'available' : 'unavailable'}>
        {isAvailable ? <ShieldCheck size={14} /> : <CircleAlert size={14} />}
        <strong>
          {useFintrafficFallback
            ? fintrafficFallback.source_state === 'LIVE'
              ? '官源实时直连'
              : '官源缓存可用'
            : isAvailable
              ? '服务可用'
              : 'DATA UNAVAILABLE'}
        </strong>
        <span>
          {useFintrafficFallback
            ? `Fintraffic · ${fintrafficFallback.source_state}`
            : (CONNECTION_LABELS[connection] ?? connection)}
        </span>
      </div>

      <dl className="live-ais-facts">
        <div>
          <dt>数据源时效</dt>
          <dd>{sourceState}</dd>
        </div>
        <div>
          <dt>覆盖范围</dt>
          <dd>
            {useFintrafficFallback
              ? '芬兰湾 / 波罗的海'
              : coverage === 'COVERED'
                ? '试点覆盖区'
                : coverage}
          </dd>
        </div>
        <div>
          <dt>最近观测时间</dt>
          <dd>{observedAt ? formatUtc(observedAt) : 'DATA UNAVAILABLE'}</dd>
        </div>
        {useFintrafficFallback && (
          <div>
            <dt>WS 推流通道</dt>
            <dd>{staticPagesMode ? 'OFFLINE（静态模式）' : 'OFFLINE'}</dd>
          </div>
        )}
      </dl>

      <p className="live-ais-detail">{detail}</p>

      {gap && (
        <div className="live-ais-gap">
          <strong>数据流连续性缺口</strong>
          <span>{GAP_REASON_LABELS[gap.reason] ?? gap.reason.replaceAll('_', ' ')}</span>
          <small>{gap.replay_available ? '支持断点补发' : '需重新拉取完整快照'}</small>
        </div>
      )}
    </section>
  )
}

function formatCacheAgeZh(ageSeconds: number | null): string {
  if (ageSeconds === null || !Number.isFinite(ageSeconds)) return '未知'
  if (ageSeconds < 60) return `${Math.max(0, Math.round(ageSeconds))} 秒`
  if (ageSeconds < 3600) return `${Math.round(ageSeconds / 60)} 分钟`
  return `${(ageSeconds / 3600).toFixed(1)} 小时`
}

function formatUtc(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'DATA UNAVAILABLE'
  return `${new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date)} UTC`
}
