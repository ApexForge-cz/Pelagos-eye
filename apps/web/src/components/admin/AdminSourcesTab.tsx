import { CloudDownload, Database, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import type { IngestionDiagnosticsData } from '../../api/analytics'
import { fetchFilteredIngestionRuns, triggerOpsRefresh, type OpsRefreshTarget } from '../../api/ops'
import type { PlatformStatus } from '../../api/status'
import { SourceCard } from '../SourceCard'
import { StateBadge } from '../StateBadge'
import { formatUtcTimestamp } from './formatters'

interface RefreshDeckItem {
  target: OpsRefreshTarget
  label: string
  domain: string
  note: string
}

const REFRESH_TARGETS: RefreshDeckItem[] = [
  {
    target: 'earthquakes_day',
    label: 'USGS 24h 地震入库',
    domain: 'PostGIS',
    note: '官方 24 小时地震 GeoJSON',
  },
  {
    target: 'earthquakes_hour',
    label: 'USGS 1h 地震快刷',
    domain: 'PostGIS',
    note: '官方 1 小时最新震情',
  },
  {
    target: 'marine_ref',
    label: 'Open-Meteo 芬兰湾海况',
    domain: 'PostGIS',
    note: '参考点 24h 数值海况入库',
  },
  {
    target: 'weather_grid',
    label: 'Open-Meteo 全球 162 格网',
    domain: 'MODEL DATA',
    note: '风场/表层洋流/浪高网格',
  },
  {
    target: 'fintraffic',
    label: 'Fintraffic 波罗的海 AIS',
    domain: '实船 AIS',
    note: '芬兰官方免密钥实船位置',
  },
  {
    target: 'gdacs',
    label: 'GDACS 热带气旋与多灾',
    domain: '官方预警',
    note: '联合国/欧盟活跃多灾预警',
  },
  {
    target: 'eonet',
    label: 'NASA EONET 自然事件',
    domain: '地球观测',
    note: '火山/野火/冰山等实测事件',
  },
  {
    target: 'buoys',
    label: 'NOAA NDBC 实体浮标',
    domain: '海况实测',
    note: '公海气象水文浮标实时报',
  },
  {
    target: 'satellites',
    label: 'CelesTrak 空间站/卫星',
    domain: '空间轨道',
    note: 'GP 星历与过境预报缓存',
  },
  {
    target: 'aurora',
    label: 'NOAA SWPC 极光与地磁',
    domain: '空间天气',
    note: 'OVATION 极光椭圆与 Kp',
  },
]

interface AdminSourcesTabProps {
  platformStatus: PlatformStatus | null
  onReloadPlatform: () => void
  onToast: (message: string, tone?: 'ok' | 'warn' | 'err') => void
}

export function AdminSourcesTab({
  platformStatus,
  onReloadPlatform,
  onToast,
}: AdminSourcesTabProps) {
  const [runningTarget, setRunningTarget] = useState<OpsRefreshTarget | null>(null)
  const [runsData, setRunsData] = useState<IngestionDiagnosticsData | null>(null)
  const [runsLoading, setRunsLoading] = useState(false)
  const [sourceFilter, setSourceFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  const loadRuns = useCallback(
    async (signal?: AbortSignal) => {
      setRunsLoading(true)
      try {
        const res = await fetchFilteredIngestionRuns(
          {
            source_slug: sourceFilter || undefined,
            status: statusFilter || undefined,
            limit: 50,
          },
          signal,
        )
        if (res.ok && res.data) {
          setRunsData(res.data)
        }
      } finally {
        setRunsLoading(false)
      }
    },
    [sourceFilter, statusFilter],
  )

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => void loadRuns(controller.signal), 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [loadRuns])

  const handleTrigger = async (item: RefreshDeckItem) => {
    setRunningTarget(item.target)
    try {
      const res = await triggerOpsRefresh(item.target)
      if (!res.ok || !res.data) {
        onToast(res.error ?? `${item.label} 同步失败`, 'err')
        return
      }
      onToast(`${res.data.summary}（耗时 ${res.data.duration_seconds}s）`, 'ok')
      onReloadPlatform()
      void loadRuns()
    } finally {
      setRunningTarget(null)
    }
  }

  const sourceSlugs = platformStatus?.catalog.sources.map((s) => s.slug) ?? []

  return (
    <div className="admin-section-stack">
      <div className="admin-section-head">
        <div>
          <h2>数据源治理、一键同步与入库诊断</h2>
          <p className="admin-subtitle">
            支持对 10
            路真实官方源执行冷却保护下的按需同步，并追溯每次入库作业的接受率、版本与脱敏错误。
          </p>
        </div>
        <button
          type="button"
          className="admin-btn"
          onClick={() => {
            onReloadPlatform()
            void loadRuns()
          }}
        >
          <RefreshCw size={14} className={runsLoading ? 'is-spinning' : ''} /> 刷新目录与批次
        </button>
      </div>

      <section className="admin-panel">
        <div className="admin-panel-head">
          <h3>
            <CloudDownload size={14} /> 一键手动同步控制台（带冷却防雪崩保护）
          </h3>
          <span className="admin-meta-pill">所有操作均写入审计日志</span>
        </div>
        <div className="admin-refresh-grid">
          {REFRESH_TARGETS.map((item) => {
            const busy = runningTarget === item.target
            return (
              <div key={item.target} className="admin-refresh-card">
                <div className="admin-refresh-meta">
                  <strong>{item.label}</strong>
                  <span className="admin-tag">{item.domain}</span>
                </div>
                <p>{item.note}</p>
                <button
                  type="button"
                  className="admin-btn is-primary is-sm"
                  disabled={runningTarget !== null}
                  onClick={() => void handleTrigger(item)}
                >
                  <RefreshCw size={12} className={busy ? 'is-spinning' : ''} />
                  {busy ? '同步中…' : '立即同步'}
                </button>
              </div>
            )
          })}
        </div>
      </section>

      <section className="admin-panel">
        <div className="admin-panel-head">
          <h3>
            <Database size={14} /> 数据库注册官方源目录（
            {platformStatus?.catalog.sources.length ?? 0}）
          </h3>
        </div>
        {platformStatus && platformStatus.catalog.sources.length > 0 ? (
          <div className="admin-source-grid">
            {platformStatus.catalog.sources.map((src) => (
              <SourceCard key={src.slug} source={src} />
            ))}
          </div>
        ) : (
          <p className="admin-empty-text">DATA UNAVAILABLE — 暂未加载到注册数据源目录。</p>
        )}
      </section>

      <section className="admin-panel">
        <div className="admin-panel-head">
          <h3>入库作业历史诊断（/data/runs，共匹配 {runsData?.total_matching ?? 0} 条）</h3>
          <div className="admin-filter-row">
            <select
              aria-label="按数据源筛选入库记录"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
            >
              <option value="">全部数据源</option>
              {sourceSlugs.map((slug) => (
                <option key={slug} value={slug}>
                  {slug}
                </option>
              ))}
            </select>
            <select
              aria-label="按作业状态筛选"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">全部状态</option>
              <option value="succeeded">成功 (succeeded)</option>
              <option value="partial">部分成功 (partial)</option>
              <option value="failed">失败 (failed)</option>
              <option value="running">运行中 (running)</option>
            </select>
          </div>
        </div>

        {runsData && runsData.runs.length > 0 ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>数据源</th>
                  <th>作业状态</th>
                  <th>来源态</th>
                  <th>数据版本</th>
                  <th>接收 / 入库 / 拒绝</th>
                  <th>耗时</th>
                  <th>开始时间</th>
                  <th>失败摘要（已脱敏）</th>
                </tr>
              </thead>
              <tbody>
                {runsData.runs.map((run) => (
                  <tr key={run.run_id}>
                    <td>
                      <strong>{run.source_slug}</strong>
                      <div className="admin-cell-sub">{run.code_revision}</div>
                    </td>
                    <td>
                      <span className={`admin-outcome-pill is-${run.status}`}>{run.status}</span>
                    </td>
                    <td>
                      <StateBadge state={run.source_state} />
                    </td>
                    <td className="is-mono">{run.data_version ?? '—'}</td>
                    <td className="is-mono">
                      {run.records_received} / {run.records_accepted} / {run.records_rejected}
                    </td>
                    <td className="is-mono">
                      {run.duration_seconds !== null ? `${run.duration_seconds}s` : '—'}
                    </td>
                    <td className="is-mono">{formatUtcTimestamp(run.started_at)}</td>
                    <td className="admin-err-cell">{run.failure_reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="admin-empty-text">当前筛选条件下暂无入库作业记录。</p>
        )}
      </section>
    </div>
  )
}
