import type {
  ActionResult,
  IngestionDiagnosticsData,
  RiskReviewStatus,
  RiskSeverity,
} from './analytics'

const OPERATOR_TOKEN_STORAGE_KEY = 'oceanscope.operator.token'

export type AdminTabId = 'overview' | 'sources' | 'scheduler' | 'risk' | 'audit'

export interface OpsAuthStatus {
  environment: 'development' | 'test' | 'production'
  token_configured: boolean
  auth_required: boolean
  authorized: boolean
  identity: string | null
  auth_scheme: string | null
  detail: string
}

export interface TableStorageStat {
  table_name: string
  display_name: string
  row_count: number
  total_bytes: number | null
}

export interface RedisStatusInfo {
  state: 'LIVE' | 'OFFLINE'
  configured: boolean
  db_size: number | null
  oceanscope_keys: number | null
  used_memory_bytes: number | null
  used_memory_human: string | null
  uptime_seconds: number | null
  detail: string
}

export interface ProviderCacheInfo {
  module: string
  display_name: string
  cached_entries: number
  last_retrieved_at: string | null
  age_seconds: number | null
}

export interface OpsOverviewData {
  generated_at: string
  service: string
  version: string
  environment: string
  uptime_seconds: number
  token_configured: boolean
  rate_limit_enabled: boolean
  rate_limit_per_minute: number
  database_state: 'LIVE' | 'OFFLINE'
  table_stats: TableStorageStat[]
  total_stored_rows: number
  total_database_bytes: number | null
  redis: RedisStatusInfo
  provider_caches: ProviderCacheInfo[]
  total_memory_cache_entries: number
  scheduled_jobs_total: number
  scheduled_jobs_enabled: number
  audit_events_24h: number
  audit_failures_24h: number
  live_ais_worker_configured: boolean
  live_ais_active_clients: number
}

export interface ClearCacheResultData {
  scope: string
  cleared_memory_entries: number
  cleared_redis_keys: number
  affected_modules: string[]
  cleared_at: string
}

export type OpsRefreshTarget =
  | 'earthquakes_day'
  | 'earthquakes_hour'
  | 'marine_ref'
  | 'weather_grid'
  | 'gdacs'
  | 'eonet'
  | 'buoys'
  | 'satellites'
  | 'aurora'
  | 'fintraffic'

export interface RefreshExecutionData {
  target: string
  source_slug: string
  status: 'succeeded'
  duration_seconds: number
  records_observed: number
  summary: string
  executed_at: string
}

export interface ScheduledJobItem {
  job_key: string
  display_name: string
  source_slug: string
  description: string
  enabled: boolean
  interval_minutes: number
  min_interval_minutes: number
  last_run_at: string | null
  next_run_at: string | null
  last_status: 'idle' | 'running' | 'succeeded' | 'failed'
  last_duration_seconds: number | null
  last_summary: string | null
  last_error: string | null
  updated_at: string
}

export interface RiskRuleItem {
  rule_id: string
  rule_version: string
  title: string
  category: 'seismic' | 'ais_motion' | 'ais_coverage' | 'marine_environment'
  source_slug: string
  content_label: 'DERIVED' | 'MODEL DATA'
  default_severity: RiskSeverity
  parameters: Record<string, unknown>
  description: string
  disclaimer: string
}

export interface BatchReviewResultData {
  updated_count: number
  review_status: RiskReviewStatus
  items: Array<{
    indicator_id: string
    review_status: RiskReviewStatus
    review_note: string | null
    reviewed_by: string | null
    updated_at: string
  }>
}

export interface AuditLogItem {
  id: string
  occurred_at: string
  actor_identity: string
  auth_scheme: string
  action: string
  resource_type: string
  resource_id: string | null
  outcome: 'succeeded' | 'failed' | 'denied'
  http_method: string
  path: string
  summary: string
  details: Record<string, unknown>
  client_host: string | null
  correlation_id: string | null
}

export interface AuditLogListData {
  total_matching: number
  limit: number
  entries: AuditLogItem[]
}

export function getStoredOperatorToken(): string | null {
  try {
    const val = window.sessionStorage.getItem(OPERATOR_TOKEN_STORAGE_KEY)
    return val && val.trim() ? val.trim() : null
  } catch {
    return null
  }
}

export function setStoredOperatorToken(token: string | null): void {
  try {
    if (!token || !token.trim()) {
      window.sessionStorage.removeItem(OPERATOR_TOKEN_STORAGE_KEY)
    } else {
      window.sessionStorage.setItem(OPERATOR_TOKEN_STORAGE_KEY, token.trim())
    }
  } catch {
    // sessionStorage may be unavailable in restricted contexts
  }
}

export function getOperatorHeaders(
  extra: Record<string, string> = {},
  overrideToken?: string | null,
): Record<string, string> {
  const token = overrideToken !== undefined ? overrideToken : getStoredOperatorToken()
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-OceanScope-Request': '1',
    ...extra,
  }
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`
  }
  return headers
}

async function extractOpsError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown; title?: unknown }
    if (typeof body.detail === 'string' && body.detail.trim()) return body.detail
    if (typeof body.title === 'string' && body.title.trim()) return body.title
  } catch {
    // ignore non-JSON body
  }
  return `${fallback} (HTTP ${response.status})`
}

export async function fetchOpsAuthStatus(
  signal?: AbortSignal,
  overrideToken?: string | null,
): Promise<ActionResult<OpsAuthStatus>> {
  try {
    const response = await fetch('/ops/auth/status', {
      headers: getOperatorHeaders({}, overrideToken),
      signal,
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '获取认证状态失败') }
    }
    return { ok: true, data: (await response.json()) as OpsAuthStatus }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, error: '无法连接后端 API，请确认 OceanScope 服务已启动' }
  }
}

export async function verifyOperatorToken(token: string): Promise<ActionResult<OpsAuthStatus>> {
  try {
    const response = await fetch('/ops/auth/verify', {
      method: 'POST',
      headers: getOperatorHeaders({ 'Content-Type': 'application/json' }, token),
      body: '{}',
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '操作员令牌校验失败') }
    }
    const data = (await response.json()) as OpsAuthStatus
    if (token.trim()) {
      setStoredOperatorToken(token.trim())
    }
    return { ok: true, data }
  } catch {
    return { ok: false, error: '网络连接失败，无法校验操作员令牌' }
  }
}

export async function fetchOpsOverview(
  signal?: AbortSignal,
): Promise<ActionResult<OpsOverviewData>> {
  try {
    const response = await fetch('/ops/overview', {
      headers: getOperatorHeaders(),
      signal,
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '加载系统运行总览失败') }
    }
    return { ok: true, data: (await response.json()) as OpsOverviewData }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, error: '无法获取系统运行总览' }
  }
}

export async function clearOpsCache(scope: string): Promise<ActionResult<ClearCacheResultData>> {
  try {
    const response = await fetch('/ops/cache/clear', {
      method: 'POST',
      headers: getOperatorHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ scope }),
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '清理缓存失败') }
    }
    return { ok: true, data: (await response.json()) as ClearCacheResultData }
  } catch {
    return { ok: false, error: '网络连接失败，无法清理缓存' }
  }
}

export async function triggerOpsRefresh(
  target: OpsRefreshTarget,
): Promise<ActionResult<RefreshExecutionData>> {
  try {
    const response = await fetch(`/ops/refresh/${encodeURIComponent(target)}`, {
      method: 'POST',
      headers: getOperatorHeaders({ 'Content-Type': 'application/json' }),
      body: '{}',
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '手动触发同步失败') }
    }
    return { ok: true, data: (await response.json()) as RefreshExecutionData }
  } catch {
    return { ok: false, error: '网络连接失败，无法触发官源同步' }
  }
}

export async function fetchScheduledJobs(
  signal?: AbortSignal,
): Promise<ActionResult<ScheduledJobItem[]>> {
  try {
    const response = await fetch('/ops/jobs', {
      headers: getOperatorHeaders(),
      signal,
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '加载定时采集任务失败') }
    }
    const body = (await response.json()) as { jobs: ScheduledJobItem[] }
    return { ok: true, data: body.jobs ?? [] }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, error: '无法加载定时采集任务' }
  }
}

export async function updateScheduledJob(
  jobKey: string,
  payload: { enabled?: boolean; interval_minutes?: number },
): Promise<ActionResult<ScheduledJobItem>> {
  try {
    const response = await fetch(`/ops/jobs/${encodeURIComponent(jobKey)}`, {
      method: 'PATCH',
      headers: getOperatorHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '更新定时任务失败') }
    }
    return { ok: true, data: (await response.json()) as ScheduledJobItem }
  } catch {
    return { ok: false, error: '网络连接失败，无法更新定时任务' }
  }
}

export async function runScheduledJobNow(jobKey: string): Promise<ActionResult<ScheduledJobItem>> {
  try {
    const response = await fetch(`/ops/jobs/${encodeURIComponent(jobKey)}/run`, {
      method: 'POST',
      headers: getOperatorHeaders({ 'Content-Type': 'application/json' }),
      body: '{}',
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '立即执行任务失败') }
    }
    return { ok: true, data: (await response.json()) as ScheduledJobItem }
  } catch {
    return { ok: false, error: '网络连接失败，无法执行任务' }
  }
}

export async function fetchRiskRules(signal?: AbortSignal): Promise<ActionResult<RiskRuleItem[]>> {
  try {
    const response = await fetch('/risk/rules', {
      headers: getOperatorHeaders(),
      signal,
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '加载风险规则列表失败') }
    }
    const body = (await response.json()) as { rules: RiskRuleItem[] }
    return { ok: true, data: body.rules ?? [] }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, error: '无法加载风险规则' }
  }
}

export async function batchReviewRiskIndicators(payload: {
  items: Array<{ indicator_id: string; rule_id: string }>
  review_status: RiskReviewStatus
  review_note?: string
  reviewed_by?: string
}): Promise<ActionResult<BatchReviewResultData>> {
  try {
    const response = await fetch('/ops/risk/reviews/batch', {
      method: 'POST',
      headers: getOperatorHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '批量复核失败') }
    }
    return { ok: true, data: (await response.json()) as BatchReviewResultData }
  } catch {
    return { ok: false, error: '网络连接失败，无法提交批量复核' }
  }
}

export async function fetchAuditLogs(
  params: {
    action?: string
    outcome?: string
    resource_type?: string
    search?: string
    limit?: number
  } = {},
  signal?: AbortSignal,
): Promise<ActionResult<AuditLogListData>> {
  const qs = new URLSearchParams()
  if (params.action) qs.set('action', params.action)
  if (params.outcome) qs.set('outcome', params.outcome)
  if (params.resource_type) qs.set('resource_type', params.resource_type)
  if (params.search && params.search.trim()) qs.set('search', params.search.trim())
  qs.set('limit', String(params.limit ?? 100))

  try {
    const response = await fetch(`/ops/audit-logs?${qs.toString()}`, {
      headers: getOperatorHeaders(),
      signal,
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '加载操作审计日志失败') }
    }
    return { ok: true, data: (await response.json()) as AuditLogListData }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, error: '无法加载操作审计日志' }
  }
}

export async function fetchFilteredIngestionRuns(
  params: { source_slug?: string; status?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<ActionResult<IngestionDiagnosticsData>> {
  const qs = new URLSearchParams()
  if (params.source_slug) qs.set('source_slug', params.source_slug)
  if (params.status) qs.set('status', params.status)
  qs.set('limit', String(params.limit ?? 50))
  try {
    const response = await fetch(`/data/runs?${qs.toString()}`, {
      headers: getOperatorHeaders(),
      signal,
    })
    if (!response.ok) {
      return { ok: false, error: await extractOpsError(response, '加载入库诊断记录失败') }
    }
    return { ok: true, data: (await response.json()) as IngestionDiagnosticsData }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, error: '无法加载入库诊断记录' }
  }
}

/** Escape spreadsheet formula prefixes (=, +, -, @, tab, CR) before RFC-4180 CSV quoting. */
export function sanitizeCsvCell(value: unknown): string {
  let raw: string
  if (value === null || value === undefined) {
    raw = ''
  } else if (typeof value === 'string') {
    raw = value
  } else if (typeof value === 'number' || typeof value === 'boolean') {
    raw = String(value)
  } else {
    raw = JSON.stringify(value)
  }
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`
  }
  return neutralized
}

export function downloadSafeCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>,
): void {
  const lines = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((row) => row.map(sanitizeCsvCell).join(',')),
  ]
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function downloadJsonFile(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
