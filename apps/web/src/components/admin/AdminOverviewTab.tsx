import { Activity, Database, HardDrive, Radio, RefreshCw, Server, Trash2 } from 'lucide-react'
import { useState } from 'react'

import { clearOpsCache, type OpsOverviewData } from '../../api/ops'
import { StateBadge } from '../StateBadge'
import { formatBytes, formatDurationSeconds, formatUtcTimestamp } from './formatters'

interface AdminOverviewTabProps {
  overview: OpsOverviewData | null
  loading: boolean
  onRefresh: () => void
  onToast: (message: string, tone?: 'ok' | 'warn' | 'err') => void
}

export function AdminOverviewTab({ overview, loading, onRefresh, onToast }: AdminOverviewTabProps) {
  const [clearingScope, setClearingScope] = useState<string | null>(null)

  const handleClear = async (scope: string, label: string) => {
    setClearingScope(scope)
    try {
      const res = await clearOpsCache(scope)
      if (!res.ok || !res.data) {
        onToast(res.error ?? `清理 ${label} 失败`, 'err')
        return
      }
      onToast(
        `已清理 ${label}：内存缓存 ${res.data.cleared_memory_entries} 条，Redis 键 ${res.data.cleared_redis_keys} 个`,
        'ok',
      )
      onRefresh()
    } finally {
      setClearingScope(null)
    }
  }

  const maxRows = Math.max(1, ...(overview?.table_stats.map((t) => t.row_count) ?? [1]))

  return (
    <div className="admin-section-stack">
      <div className="admin-section-head">
        <div>
          <h2>系统运行总览与缓存治理</h2>
          <p className="admin-subtitle">
            全部统计均直接读取自 PostGIS 实时表计数、Redis 连接与后端内存缓存实例，零伪造指标。
          </p>
        </div>
        <button type="button" className="admin-btn" disabled={loading} onClick={onRefresh}>
          <RefreshCw size={14} className={loading ? 'is-spinning' : ''} />
          刷新运行态
        </button>
      </div>

      {!overview ? (
        <div className="admin-empty-card">
          {loading
            ? '正在采集 PostGIS / Redis / 内存缓存实时状态…'
            : 'DATA UNAVAILABLE — 无法获取运行态'}
        </div>
      ) : (
        <>
          <div className="admin-kpi-grid">
            <div className="admin-kpi-card">
              <div className="admin-kpi-label">
                <Server size={14} /> API 运行时
              </div>
              <div className="admin-kpi-value">v{overview.version}</div>
              <div className="admin-kpi-meta">
                环境：{overview.environment} · 已运行{' '}
                {formatDurationSeconds(overview.uptime_seconds)}
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-label">
                <Database size={14} /> PostGIS 主库
              </div>
              <div className="admin-kpi-value-row">
                <StateBadge state={overview.database_state} />
                <span className="admin-kpi-value">
                  {overview.total_stored_rows.toLocaleString()} 行
                </span>
              </div>
              <div className="admin-kpi-meta">
                总物理占用：{formatBytes(overview.total_database_bytes)}（
                {overview.table_stats.length} 张核心表）
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-label">
                <HardDrive size={14} /> Redis 缓存
              </div>
              <div className="admin-kpi-value-row">
                <StateBadge state={overview.redis.state} />
                <span className="admin-kpi-value">
                  {overview.redis.used_memory_human ?? 'OFFLINE'}
                </span>
              </div>
              <div className="admin-kpi-meta">
                DB 总键：{overview.redis.db_size ?? '—'} · oceanscope:* 键：
                {overview.redis.oceanscope_keys ?? '—'}
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-label">
                <Activity size={14} /> 实时官源内存缓存
              </div>
              <div className="admin-kpi-value">{overview.total_memory_cache_entries} 条</div>
              <div className="admin-kpi-meta">
                定时任务：{overview.scheduled_jobs_enabled} / {overview.scheduled_jobs_total} 已启用
                · 24h 审计：{overview.audit_events_24h}（异常 {overview.audit_failures_24h}）
              </div>
            </div>
          </div>

          <div className="admin-two-col">
            <section className="admin-panel">
              <div className="admin-panel-head">
                <h3>PostGIS 核心业务表实时统计</h3>
                <span className="admin-meta-pill">
                  采样时间：{formatUtcTimestamp(overview.generated_at)}
                </span>
              </div>
              {overview.table_stats.length === 0 ? (
                <p className="admin-empty-text">当前数据库离线或未迁移，无法读取表统计。</p>
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>业务表</th>
                        <th>实时行数</th>
                        <th>分布占比</th>
                        <th>磁盘占用</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.table_stats.map((tbl) => {
                        const pct = Math.max(2, Math.round((tbl.row_count / maxRows) * 100))
                        return (
                          <tr key={tbl.table_name}>
                            <td>
                              <strong>{tbl.display_name}</strong>
                            </td>
                            <td className="is-mono">{tbl.row_count.toLocaleString()}</td>
                            <td>
                              <div className="admin-bar-track" aria-hidden="true">
                                <div className="admin-bar-fill" style={{ width: `${pct}%` }} />
                              </div>
                            </td>
                            <td className="is-mono">{formatBytes(tbl.total_bytes)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="admin-panel">
              <div className="admin-panel-head">
                <h3>缓存治理（内存多域缓存 + Redis）</h3>
                <div className="admin-btn-group">
                  <button
                    type="button"
                    className="admin-btn is-subtle"
                    disabled={clearingScope !== null || overview.redis.state !== 'LIVE'}
                    onClick={() => void handleClear('redis', 'Redis (oceanscope:*)')}
                  >
                    <Trash2 size={13} /> 清理 Redis 命名空间
                  </button>
                  <button
                    type="button"
                    className="admin-btn is-danger"
                    disabled={clearingScope !== null}
                    onClick={() => void handleClear('all', '全部内存与 Redis 缓存')}
                  >
                    <Trash2 size={13} /> 全部清空
                  </button>
                </div>
              </div>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>缓存模块</th>
                      <th>占用条目</th>
                      <th>缓存年龄</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.provider_caches.map((cache) => (
                      <tr key={cache.module}>
                        <td>
                          <strong>{cache.display_name}</strong>
                          <div className="admin-cell-sub">{cache.module}</div>
                        </td>
                        <td className="is-mono">{cache.cached_entries}</td>
                        <td className="is-mono">
                          {cache.age_seconds !== null
                            ? formatDurationSeconds(cache.age_seconds)
                            : '空'}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="admin-btn is-xs"
                            disabled={clearingScope !== null || cache.cached_entries === 0}
                            onClick={() => void handleClear(cache.module, cache.display_name)}
                          >
                            {clearingScope === cache.module ? '清理中…' : '清空'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <section className="admin-panel">
            <div className="admin-panel-head">
              <h3>
                <Radio size={14} /> 网关安全与 Live AIS 运行态
              </h3>
            </div>
            <div className="admin-kv-strip">
              <div>
                <span>操作员令牌策略</span>
                <strong>
                  {overview.token_configured
                    ? '已启用 OCEANSCOPE_OPERATOR_TOKEN'
                    : '本机开发回环模式（未配置令牌）'}
                </strong>
              </div>
              <div>
                <span>API 限流中间件</span>
                <strong>
                  {overview.rate_limit_enabled
                    ? `已启用（${overview.rate_limit_per_minute} 次/分钟/IP）`
                    : '已关闭'}
                </strong>
              </div>
              <div>
                <span>Pelyr Live AIS 采集器</span>
                <strong>
                  {overview.live_ais_worker_configured
                    ? '已配置 API Key'
                    : '未配置（无密钥不伪造）'}
                </strong>
              </div>
              <div>
                <span>当前 Live AIS WebSocket 客户端</span>
                <strong>{overview.live_ais_active_clients} 路在线</strong>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
