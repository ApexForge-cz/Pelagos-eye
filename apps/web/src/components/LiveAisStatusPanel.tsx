import { CircleAlert, Radio, ShieldCheck } from 'lucide-react'

import type { LiveAisGapEvent, LiveAisStatusEvent } from '../api/liveAis'

interface LiveAisStatusPanelProps {
  status: LiveAisStatusEvent | null
  gap?: LiveAisGapEvent | null
  transportConnected?: boolean
  transportIssue?: string | null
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
}: LiveAisStatusPanelProps) {
  const connection = transportConnected
    ? (status?.connection_state ?? 'CONNECTING')
    : 'DISCONNECTED'
  const sourceState = transportConnected ? (status?.source_state ?? 'OFFLINE') : 'OFFLINE'
  const availability = transportConnected
    ? (status?.availability ?? 'DATA UNAVAILABLE')
    : 'DATA UNAVAILABLE'
  const coverage = transportConnected
    ? (status?.coverage.state ?? 'DATA UNAVAILABLE')
    : 'DATA UNAVAILABLE'
  const detail =
    transportIssue ??
    (transportConnected
      ? (status?.detail ?? '正在等待实时船舶初始快照与状态同步。')
      : '实时船舶 WebSocket 连接已断开，请点击“刷新数据”重试。')
  const isAvailable = availability === 'AVAILABLE'

  return (
    <section className="live-ais-status" aria-label="实时 AIS 船舶流状态">
      <div className="live-ais-status-heading">
        <div>
          <p className="panel-kicker">实时船舶流 · 芬兰湾试点</p>
          <h3>实时 AIS 数据通道</h3>
        </div>
        <Radio size={17} className={isAvailable ? 'live-ais-icon is-live' : 'live-ais-icon'} />
      </div>

      <div className="live-ais-state" data-state={isAvailable ? 'available' : 'unavailable'}>
        {isAvailable ? <ShieldCheck size={14} /> : <CircleAlert size={14} />}
        <strong>{isAvailable ? '服务可用' : 'DATA UNAVAILABLE'}</strong>
        <span>{CONNECTION_LABELS[connection] ?? connection}</span>
      </div>

      <dl className="live-ais-facts">
        <div>
          <dt>数据源时效</dt>
          <dd>{sourceState}</dd>
        </div>
        <div>
          <dt>覆盖范围</dt>
          <dd>{coverage === 'COVERED' ? '试点覆盖区' : coverage}</dd>
        </div>
        <div>
          <dt>最近观测时间</dt>
          <dd>
            {transportConnected && status?.last_observation_at
              ? formatUtc(status.last_observation_at)
              : 'DATA UNAVAILABLE'}
          </dd>
        </div>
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

function formatUtc(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'DATA UNAVAILABLE'
  return `${new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date)} UTC`
}
