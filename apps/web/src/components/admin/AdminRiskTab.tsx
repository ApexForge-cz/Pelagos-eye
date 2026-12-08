import {
  AlertTriangle,
  CheckCircle2,
  Download,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  createGeofence,
  deleteGeofence,
  loadGeofences,
  loadRiskIndicators,
  type GeofenceItem,
  type RiskIndicatorsData,
  type RiskReviewStatus,
} from '../../api/analytics'
import {
  batchReviewRiskIndicators,
  downloadJsonFile,
  downloadSafeCsv,
  fetchRiskRules,
  type RiskRuleItem,
} from '../../api/ops'
import { StateBadge } from '../StateBadge'
import { formatUtcTimestamp } from './formatters'

const SEVERITY_LABEL: Record<string, string> = {
  elevated: '较高关注',
  warning: '预警复核',
  info: '一般信息',
}

const REVIEW_LABEL: Record<RiskReviewStatus, string> = {
  open: '待复核',
  acknowledged: '已确认',
  dismissed: '已归档',
}

interface AdminRiskTabProps {
  onFocusOnMap: (longitude: number, latitude: number, label: string) => void
  onToast: (message: string, tone?: 'ok' | 'warn' | 'err') => void
  onChanged: () => void
}

export function AdminRiskTab({ onFocusOnMap, onToast, onChanged }: AdminRiskTabProps) {
  const [riskData, setRiskData] = useState<RiskIndicatorsData | null>(null)
  const [geofences, setGeofences] = useState<GeofenceItem[]>([])
  const [rules, setRules] = useState<RiskRuleItem[]>([])
  const [loading, setLoading] = useState(false)

  const [ruleFilter, setRuleFilter] = useState('')
  const [severityFilter, setSeverityFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [searchText, setSearchText] = useState('')
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({})
  const [batchNote, setBatchNote] = useState('')
  const [batchBusy, setBatchBusy] = useState(false)

  const [fenceName, setFenceName] = useState('休斯敦航道重点监测区')
  const [minLon, setMinLon] = useState('-95.6')
  const [minLat, setMinLat] = useState('28.8')
  const [maxLon, setMaxLon] = useState('-94.2')
  const [maxLat, setMaxLat] = useState('29.9')
  const [fenceBusy, setFenceBusy] = useState(false)

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    try {
      const [ind, fences, rulesRes] = await Promise.all([
        loadRiskIndicators(signal),
        loadGeofences(signal),
        fetchRiskRules(signal),
      ])
      setRiskData(ind)
      setGeofences(fences ?? [])
      if (rulesRes.ok && rulesRes.data) {
        setRules(rulesRes.data)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => void loadAll(controller.signal), 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [loadAll])

  const filteredIndicators = useMemo(() => {
    const list = riskData?.indicators ?? []
    const needle = searchText.trim().toLowerCase()
    return list.filter((item) => {
      if (ruleFilter && item.rule_id !== ruleFilter) return false
      if (severityFilter && item.severity !== severityFilter) return false
      if (statusFilter && item.review_status !== statusFilter) return false
      if (
        needle &&
        !`${item.title} ${item.summary} ${item.indicator_id} ${item.rule_id}`
          .toLowerCase()
          .includes(needle)
      ) {
        return false
      }
      return true
    })
  }, [riskData, ruleFilter, severityFilter, statusFilter, searchText])

  const selectedItems = useMemo(
    () => filteredIndicators.filter((item) => selectedIds[item.indicator_id]),
    [filteredIndicators, selectedIds],
  )

  const allSelected =
    filteredIndicators.length > 0 && selectedItems.length === filteredIndicators.length

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds({})
      return
    }
    const next: Record<string, boolean> = {}
    for (const item of filteredIndicators) {
      next[item.indicator_id] = true
    }
    setSelectedIds(next)
  }

  const handleBatchReview = async (status: RiskReviewStatus) => {
    if (selectedItems.length === 0) {
      onToast('请先勾选至少一条待处理告警', 'warn')
      return
    }
    setBatchBusy(true)
    try {
      const res = await batchReviewRiskIndicators({
        items: selectedItems.map((item) => ({
          indicator_id: item.indicator_id,
          rule_id: item.rule_id,
        })),
        review_status: status,
        review_note: batchNote.trim() || undefined,
      })
      if (!res.ok || !res.data) {
        onToast(res.error ?? '批量复核提交失败', 'err')
        return
      }
      onToast(`已完成 ${res.data.updated_count} 条告警批量审批 -> ${REVIEW_LABEL[status]}`, 'ok')
      setSelectedIds({})
      setBatchNote('')
      await loadAll()
      onChanged()
    } finally {
      setBatchBusy(false)
    }
  }

  const handleExportIndicatorsCsv = () => {
    downloadSafeCsv(
      `oceanscope-risk-indicators-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'indicator_id',
        'rule_id',
        'rule_version',
        'severity',
        'review_status',
        'source_slug',
        'source_state',
        'content_label',
        'latitude',
        'longitude',
        'observed_at',
        'title',
        'summary',
        'reviewed_by',
        'review_note',
      ],
      filteredIndicators.map((item) => [
        item.indicator_id,
        item.rule_id,
        item.rule_version,
        item.severity,
        item.review_status,
        item.source_slug,
        item.source_state,
        item.content_label,
        item.latitude,
        item.longitude,
        item.observed_at,
        item.title,
        item.summary,
        item.reviewed_by ?? '',
        item.review_note ?? '',
      ]),
    )
    onToast(`已导出 ${filteredIndicators.length} 条风险指标 CSV`, 'ok')
  }

  const handleExportIndicatorsJson = () => {
    downloadJsonFile(`oceanscope-risk-indicators-${new Date().toISOString().slice(0, 10)}.json`, {
      exported_at: new Date().toISOString(),
      engine_version: riskData?.engine_version ?? null,
      total_exported: filteredIndicators.length,
      indicators: filteredIndicators,
    })
    onToast(`已导出 ${filteredIndicators.length} 条风险指标 JSON`, 'ok')
  }

  const handleCreateGeofence = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = fenceName.trim()
    const x1 = Number(minLon)
    const y1 = Number(minLat)
    const x2 = Number(maxLon)
    const y2 = Number(maxLat)
    if (!trimmed) {
      onToast('请输入围栏名称', 'err')
      return
    }
    if (![x1, y1, x2, y2].every(Number.isFinite) || x1 >= x2 || y1 >= y2) {
      onToast('围栏 WGS 84 边界无效（须满足西经 < 东经、南纬 < 北纬）', 'err')
      return
    }
    setFenceBusy(true)
    try {
      const res = await createGeofence({
        name: trimmed,
        description: '由 OceanScope 管理后台创建的 WGS 84 地理围栏',
        min_longitude: x1,
        min_latitude: y1,
        max_longitude: x2,
        max_latitude: y2,
      })
      if (!res.ok) {
        onToast(res.error ?? '创建电子围栏失败', 'err')
        return
      }
      onToast(`已创建电子围栏「${trimmed}」`, 'ok')
      await loadAll()
      onChanged()
    } finally {
      setFenceBusy(false)
    }
  }

  const handleDeleteGeofence = async (fence: GeofenceItem) => {
    setFenceBusy(true)
    try {
      const res = await deleteGeofence(fence.id)
      if (!res.ok) {
        onToast(res.error ?? '删除电子围栏失败', 'err')
        return
      }
      onToast(`已删除电子围栏「${fence.name}」`, 'warn')
      await loadAll()
      onChanged()
    } finally {
      setFenceBusy(false)
    }
  }

  return (
    <div className="admin-section-stack">
      <div className="admin-section-head">
        <div>
          <h2>风险规则、电子围栏与告警批量审批台</h2>
          <p className="admin-subtitle">
            所有告警均为供人工复核的可解释规则指标，不构成意图认定或应急指挥结论。支持批量审批与防公式注入
            CSV/JSON 导出。
          </p>
        </div>
        <button
          type="button"
          className="admin-btn"
          disabled={loading}
          onClick={() => void loadAll()}
        >
          <RefreshCw size={14} className={loading ? 'is-spinning' : ''} /> 刷新审批队列
        </button>
      </div>

      <section className="admin-panel">
        <div className="admin-panel-head">
          <h3>
            <AlertTriangle size={14} /> 告警审批队列（显示 {filteredIndicators.length} /{' '}
            {riskData?.total_indicators ?? 0} 条）
          </h3>
          <div className="admin-btn-group">
            <button
              type="button"
              className="admin-btn is-xs"
              disabled={filteredIndicators.length === 0}
              onClick={handleExportIndicatorsCsv}
            >
              <Download size={12} /> 导出 CSV
            </button>
            <button
              type="button"
              className="admin-btn is-xs"
              disabled={filteredIndicators.length === 0}
              onClick={handleExportIndicatorsJson}
            >
              <Download size={12} /> 导出 JSON
            </button>
          </div>
        </div>

        <div className="admin-filter-row">
          <input
            type="search"
            placeholder="搜索告警标题、摘要或 ID…"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          <select
            aria-label="按规则筛选"
            value={ruleFilter}
            onChange={(e) => setRuleFilter(e.target.value)}
          >
            <option value="">全部规则</option>
            {rules.map((r) => (
              <option key={r.rule_id} value={r.rule_id}>
                {r.title}
              </option>
            ))}
          </select>
          <select
            aria-label="按级别筛选"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
          >
            <option value="">全部级别</option>
            <option value="elevated">较高关注</option>
            <option value="warning">预警复核</option>
            <option value="info">一般信息</option>
          </select>
          <select
            aria-label="按复核状态筛选"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">全部复核状态</option>
            <option value="open">待复核</option>
            <option value="acknowledged">已确认</option>
            <option value="dismissed">已归档</option>
          </select>
        </div>

        <div className="admin-batch-bar">
          <span>已勾选 {selectedItems.length} 条</span>
          <input
            type="text"
            placeholder="批量审批备注（可选，写入 PostGIS 复核记录与审计日志）"
            maxLength={240}
            value={batchNote}
            onChange={(e) => setBatchNote(e.target.value)}
          />
          <button
            type="button"
            className="admin-btn is-primary is-sm"
            disabled={batchBusy || selectedItems.length === 0}
            onClick={() => void handleBatchReview('acknowledged')}
          >
            <CheckCircle2 size={13} /> 批量确认已阅
          </button>
          <button
            type="button"
            className="admin-btn is-sm"
            disabled={batchBusy || selectedItems.length === 0}
            onClick={() => void handleBatchReview('dismissed')}
          >
            <XCircle size={13} /> 批量归档忽略
          </button>
          <button
            type="button"
            className="admin-btn is-subtle is-sm"
            disabled={batchBusy || selectedItems.length === 0}
            onClick={() => void handleBatchReview('open')}
          >
            批量重开
          </button>
        </div>

        {filteredIndicators.length === 0 ? (
          <p className="admin-empty-text">当前筛选条件下暂无告警指标。</p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="全选当前筛选告警"
                      checked={allSelected}
                      onChange={toggleAll}
                    />
                  </th>
                  <th>级别 / 状态</th>
                  <th>告警内容与规则</th>
                  <th>数据来源</th>
                  <th>观测时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredIndicators.map((item) => (
                  <tr key={item.indicator_id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`选择告警 ${item.title}`}
                        checked={Boolean(selectedIds[item.indicator_id])}
                        onChange={(e) =>
                          setSelectedIds((prev) => ({
                            ...prev,
                            [item.indicator_id]: e.target.checked,
                          }))
                        }
                      />
                    </td>
                    <td>
                      <div className="admin-pill-stack">
                        <span className={`severity-pill is-${item.severity}`}>
                          {SEVERITY_LABEL[item.severity] ?? item.severity}
                        </span>
                        <span className={`review-pill is-${item.review_status}`}>
                          {REVIEW_LABEL[item.review_status]}
                        </span>
                      </div>
                    </td>
                    <td>
                      <strong>{item.title}</strong>
                      <div className="admin-cell-sub">{item.summary}</div>
                      <div className="admin-cell-sub is-mono">
                        {item.rule_id}@{item.rule_version} · {item.content_label}
                      </div>
                    </td>
                    <td>
                      <StateBadge state={item.source_state} />
                      <div className="admin-cell-sub">{item.source_slug}</div>
                    </td>
                    <td className="is-mono">{formatUtcTimestamp(item.observed_at)}</td>
                    <td>
                      <button
                        type="button"
                        className="admin-btn is-xs"
                        onClick={() => onFocusOnMap(item.longitude, item.latitude, item.title)}
                      >
                        <MapPin size={12} /> 大屏定位
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="admin-two-col">
        <section className="admin-panel">
          <div className="admin-panel-head">
            <h3>PostGIS 电子围栏管理（{geofences.length}）</h3>
          </div>
          <form className="admin-fence-form" onSubmit={(e) => void handleCreateGeofence(e)}>
            <input
              type="text"
              placeholder="围栏名称"
              maxLength={120}
              value={fenceName}
              onChange={(e) => setFenceName(e.target.value)}
              required
            />
            <div className="admin-bbox-row">
              <input
                value={minLon}
                onChange={(e) => setMinLon(e.target.value)}
                aria-label="西经"
                placeholder="西经"
              />
              <input
                value={minLat}
                onChange={(e) => setMinLat(e.target.value)}
                aria-label="南纬"
                placeholder="南纬"
              />
              <input
                value={maxLon}
                onChange={(e) => setMaxLon(e.target.value)}
                aria-label="东经"
                placeholder="东经"
              />
              <input
                value={maxLat}
                onChange={(e) => setMaxLat(e.target.value)}
                aria-label="北纬"
                placeholder="北纬"
              />
            </div>
            <button type="submit" className="admin-btn is-primary is-sm" disabled={fenceBusy}>
              <Plus size={13} /> 新增 PostGIS 围栏
            </button>
          </form>

          {geofences.length === 0 ? (
            <p className="admin-empty-text">暂无自定义电子围栏。</p>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>围栏名称</th>
                    <th>WGS 84 范围</th>
                    <th>PostGIS 统计</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {geofences.map((fence) => {
                    const midLon = (fence.min_longitude + fence.max_longitude) / 2
                    const midLat = (fence.min_latitude + fence.max_latitude) / 2
                    return (
                      <tr key={fence.id}>
                        <td>
                          <strong>{fence.name}</strong>
                          <div className="admin-cell-sub">
                            {formatUtcTimestamp(fence.created_at)}
                          </div>
                        </td>
                        <td className="is-mono">
                          [{fence.min_longitude.toFixed(1)}, {fence.min_latitude.toFixed(1)}] → [
                          {fence.max_longitude.toFixed(1)}, {fence.max_latitude.toFixed(1)}]
                        </td>
                        <td className="is-mono">
                          港口 {fence.public_ports_inside} · 历史船 {fence.historical_ais_vessels}
                        </td>
                        <td>
                          <div className="admin-btn-group">
                            <button
                              type="button"
                              className="admin-btn is-xs"
                              onClick={() => onFocusOnMap(midLon, midLat, fence.name)}
                            >
                              <MapPin size={12} /> 定位
                            </button>
                            <button
                              type="button"
                              className="admin-btn is-danger is-xs"
                              disabled={fenceBusy}
                              onClick={() => void handleDeleteGeofence(fence)}
                            >
                              <Trash2 size={12} /> 删除
                            </button>
                          </div>
                        </td>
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
            <h3>
              <ShieldCheck size={14} /> 已注册可解释风险规则清单（{rules.length}）
            </h3>
          </div>
          <div className="admin-rules-list">
            {rules.map((rule) => (
              <article key={rule.rule_id} className="admin-rule-card">
                <div className="admin-rule-head">
                  <strong>{rule.title}</strong>
                  <span className="admin-tag">{rule.content_label}</span>
                </div>
                <div className="admin-cell-sub is-mono">
                  {rule.rule_id}@{rule.rule_version} · 源：{rule.source_slug}
                </div>
                <p>{rule.description}</p>
                <div className="admin-cell-sub">参数：{JSON.stringify(rule.parameters)}</div>
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
