import { Download, FileClock, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import {
  downloadJsonFile,
  downloadSafeCsv,
  fetchAuditLogs,
  type AuditLogListData,
} from '../../api/ops'
import { formatUtcTimestamp } from './formatters'

const ACTION_OPTIONS = [
  { value: '', label: '全部操作类型' },
  { value: 'auth.verify', label: 'auth.verify (令牌校验)' },
  { value: 'source.refresh', label: 'source.refresh (手动官源同步)' },
  { value: 'cache.clear', label: 'cache.clear (缓存清理)' },
  { value: 'job.update', label: 'job.update (定时任务配置)' },
  { value: 'job.run', label: 'job.run (定时任务执行)' },
  { value: 'risk.review', label: 'risk.review (单条告警复核)' },
  { value: 'risk.batch_review', label: 'risk.batch_review (批量告警复核)' },
  { value: 'geofence.create', label: 'geofence.create (新增围栏)' },
  { value: 'geofence.delete', label: 'geofence.delete (删除围栏)' },
]

interface AdminAuditTabProps {
  refreshToken: number
  onToast: (message: string, tone?: 'ok' | 'warn' | 'err') => void
}

export function AdminAuditTab({ refreshToken, onToast }: AdminAuditTabProps) {
  const [data, setData] = useState<AuditLogListData | null>(null)
  const [loading, setLoading] = useState(false)
  const [actionFilter, setActionFilter] = useState('')
  const [outcomeFilter, setOutcomeFilter] = useState('')
  const [search, setSearch] = useState('')

  const loadLogs = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      try {
        const res = await fetchAuditLogs(
          {
            action: actionFilter || undefined,
            outcome: outcomeFilter || undefined,
            search: search || undefined,
            limit: 100,
          },
          signal,
        )
        if (res.ok && res.data) {
          setData(res.data)
        }
      } finally {
        setLoading(false)
      }
    },
    [actionFilter, outcomeFilter, search],
  )

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => void loadLogs(controller.signal), 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [loadLogs, refreshToken])

  const entries = data?.entries ?? []

  const handleExportCsv = () => {
    downloadSafeCsv(
      `oceanscope-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'occurred_at',
        'actor_identity',
        'auth_scheme',
        'action',
        'outcome',
        'resource_type',
        'resource_id',
        'http_method',
        'path',
        'client_host',
        'summary',
      ],
      entries.map((entry) => [
        entry.occurred_at,
        entry.actor_identity,
        entry.auth_scheme,
        entry.action,
        entry.outcome,
        entry.resource_type,
        entry.resource_id ?? '',
        entry.http_method,
        entry.path,
        entry.client_host ?? '',
        entry.summary,
      ]),
    )
    onToast(`已导出 ${entries.length} 条审计日志 CSV`, 'ok')
  }

  const handleExportJson = () => {
    downloadJsonFile(`oceanscope-audit-logs-${new Date().toISOString().slice(0, 10)}.json`, {
      exported_at: new Date().toISOString(),
      total_matching: data?.total_matching ?? 0,
      entries,
    })
    onToast(`已导出 ${entries.length} 条审计日志 JSON`, 'ok')
  }

  return (
    <div className="admin-section-stack">
      <div className="admin-section-head">
        <div>
          <h2>操作审计日志中心</h2>
          <p className="admin-subtitle">
            持久化记录登录校验、数据刷新、缓存清理、定时调度变更、电子围栏增删与告警复核全轨迹（共匹配{' '}
            {data?.total_matching ?? 0} 条）。
          </p>
        </div>
        <div className="admin-btn-group">
          <button
            type="button"
            className="admin-btn is-xs"
            disabled={entries.length === 0}
            onClick={handleExportCsv}
          >
            <Download size={12} /> 导出 CSV
          </button>
          <button
            type="button"
            className="admin-btn is-xs"
            disabled={entries.length === 0}
            onClick={handleExportJson}
          >
            <Download size={12} /> 导出 JSON
          </button>
          <button
            type="button"
            className="admin-btn"
            disabled={loading}
            onClick={() => void loadLogs()}
          >
            <RefreshCw size={14} className={loading ? 'is-spinning' : ''} /> 刷新日志
          </button>
        </div>
      </div>

      <section className="admin-panel">
        <div className="admin-filter-row">
          <input
            type="search"
            placeholder="搜索操作摘要、执行人或资源 ID…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="按操作类型筛选审计日志"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
          >
            {ACTION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <select
            aria-label="按结果筛选审计日志"
            value={outcomeFilter}
            onChange={(e) => setOutcomeFilter(e.target.value)}
          >
            <option value="">全部结果</option>
            <option value="succeeded">成功 (succeeded)</option>
            <option value="failed">失败 (failed)</option>
            <option value="denied">拒绝 (denied)</option>
          </select>
        </div>

        {entries.length === 0 ? (
          <div className="admin-empty-text">
            <FileClock size={16} /> 当前筛选条件下暂无审计日志记录。
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>发生时间</th>
                  <th>执行主体</th>
                  <th>操作 / 结果</th>
                  <th>目标资源</th>
                  <th>事件摘要</th>
                  <th>请求路径</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="is-mono">{formatUtcTimestamp(entry.occurred_at)}</td>
                    <td>
                      <strong>{entry.actor_identity}</strong>
                      <div className="admin-cell-sub">
                        {entry.auth_scheme}
                        {entry.client_host ? ` · ${entry.client_host}` : ''}
                      </div>
                    </td>
                    <td>
                      <div className="admin-pill-stack">
                        <span className="admin-tag is-mono">{entry.action}</span>
                        <span className={`admin-outcome-pill is-${entry.outcome}`}>
                          {entry.outcome}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span>{entry.resource_type}</span>
                      {entry.resource_id && (
                        <div className="admin-cell-sub is-mono">{entry.resource_id}</div>
                      )}
                    </td>
                    <td>{entry.summary}</td>
                    <td className="is-mono">
                      {entry.http_method} {entry.path}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
