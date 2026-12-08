import { getOperatorHeaders } from './ops'
import type { SourceState } from './status'

export interface PortCountryCount {
  country_code: string
  total_ports: number
  geocoded_ports: number
}

export interface PortSummaryData {
  generated_at: string
  content_label: 'DERIVED'
  algorithm_version: string
  total_ports: number
  geocoded_ports: number
  country_count: number
  top_countries: PortCountryCount[]
  provenance: {
    source_slug: string
    source_display_name: string
    source_url: string
    attribution_text: string
    data_version: string
    schema_version: string
    published_at: string | null
    retrieved_at: string
    ingested_at: string
    source_state: SourceState
    cache_age_seconds: number | null
  }
}

export interface IngestionRunDiagnostic {
  run_id: string
  source_slug: string
  source_display_name: string
  data_version: string | null
  schema_version: string | null
  status: 'running' | 'succeeded' | 'partial' | 'failed'
  source_state: SourceState
  cache_age_seconds: number | null
  started_at: string
  finished_at: string | null
  duration_seconds: number | null
  records_received: number
  records_accepted: number
  records_rejected: number
  acceptance_rate: number | null
  rejection_rate: number | null
  failure_category: string | null
  failure_reason: string | null
  code_revision: string
  quality_issue_count: number
  quality_issues: Array<{
    code: string
    severity: 'info' | 'warning' | 'error'
    record_count: number
    message: string
  }>
}

export interface IngestionDiagnosticsData {
  schema_version: string
  generated_at: string
  limit: number
  source_slug: string | null
  status_filter: string | null
  total_matching: number
  truncated: boolean
  runs: IngestionRunDiagnostic[]
}

export interface HistoryCoverage {
  region: string
  is_global: boolean
  min_longitude: number
  min_latitude: number
  max_longitude: number
  max_latitude: number
  earliest_at: string
  latest_at: string
  stored_positions: number
  stored_vessels: number
}

export interface HistoryTimeBucket {
  bucket_start: string
  bucket_end: string
  position_count: number
  unique_vessels: number
  mean_sog_knots: number | null
}

export interface HistoryVesselType {
  vessel_type: number | null
  label: string
  position_count: number
  unique_vessels: number
  share: number
}

export interface HistoryProvenance {
  source_slug: string
  source_display_name: string
  source_url: string
  attribution_text: string
  data_version: string
  schema_version: string
  published_at: string | null
  retrieved_at: string
  ingested_at: string
  source_state: SourceState
  cache_age_seconds: number | null
}

export interface HistorySummaryData {
  generated_at: string
  content_label: 'DERIVED'
  algorithm_version: string
  coverage_status: 'COVERED' | 'NO COVERAGE'
  coverage_note: string
  coverage: HistoryCoverage
  bucket_minutes: number
  total_positions: number
  unique_vessels: number
  missing_sog_count: number
  missing_sog_rate: number | null
  mean_sog_knots: number | null
  max_sog_knots: number | null
  denominator_description: string
  buckets: HistoryTimeBucket[]
  vessel_types: HistoryVesselType[]
  provenance: HistoryProvenance
}

export interface HistoryTrackPoint {
  observed_at: string
  longitude: number
  latitude: number
  sog_knots: number | null
  cog_deg: number | null
  heading_deg: number | null
}

export interface VesselTrack {
  mmsi: string
  vessel_name: string | null
  vessel_type: number | null
  point_count: number
  segment_count: number
  gap_count: number
  total_distance_nm: number
  mean_sog_knots: number | null
  max_sog_knots: number | null
  start_at: string
  end_at: string
  segments: HistoryTrackPoint[][]
}

export interface HistoryTracksData {
  generated_at: string
  content_label: 'DERIVED'
  algorithm_version: string
  coverage_status: 'COVERED' | 'NO COVERAGE'
  coverage_note: string
  coverage: HistoryCoverage
  gap_split_seconds: number
  max_vessels: number
  max_points_per_vessel: number
  truncated: boolean
  sampling_disclosure: string
  tracks: VesselTrack[]
  provenance: HistoryProvenance
}

export interface HistoryCorridorCell {
  cell_id: string
  center_longitude: number
  center_latitude: number
  min_longitude: number
  min_latitude: number
  max_longitude: number
  max_latitude: number
  position_count: number
  unique_vessels: number
  mean_sog_knots: number | null
  density_share: number
}

export interface HistoryCorridorsData {
  generated_at: string
  content_label: 'DERIVED'
  algorithm_version: string
  coverage_status: 'COVERED' | 'NO COVERAGE'
  coverage_note: string
  coverage: HistoryCoverage
  grid_resolution_deg: number
  total_positions: number
  cells: HistoryCorridorCell[]
  provenance: HistoryProvenance
}

export type RiskSeverity = 'info' | 'warning' | 'elevated'
export type RiskReviewStatus = 'open' | 'acknowledged' | 'dismissed'

export interface RiskIndicator {
  indicator_id: string
  rule_id: string
  rule_version: string
  severity: RiskSeverity
  title: string
  summary: string
  observed_at: string
  window_start: string
  window_end: string
  longitude: number
  latitude: number
  source_slug: string
  source_state: SourceState
  content_label: 'DERIVED' | 'MODEL DATA'
  evidence: Record<string, unknown>
  disclaimer: string
  review_status: RiskReviewStatus
  review_note: string | null
  reviewed_by: string | null
  review_updated_at: string | null
}

export interface RiskIndicatorsData {
  engine_version: string
  generated_at: string
  total_indicators: number
  counts_by_rule: Record<string, number>
  counts_by_severity: Record<string, number>
  counts_by_review_status: Record<string, number>
  indicators: RiskIndicator[]
}

export interface GeofenceItem {
  id: string
  name: string
  description: string | null
  min_longitude: number
  min_latitude: number
  max_longitude: number
  max_latitude: number
  created_at: string
  historical_ais_positions: number
  historical_ais_vessels: number
  public_ports_inside: number
}

export interface RegionPreset {
  preset_id: string
  name: string
  description: string
  min_longitude: number
  min_latitude: number
  max_longitude: number
  max_latitude: number
  coverage_notes: string[]
}

export interface EvidenceRef {
  entity_type: 'port' | 'earthquake' | 'history_archive' | 'risk_indicator' | 'data_source'
  entity_id: string
  label: string
  source_slug: string
  observed_at: string | null
  longitude: number | null
  latitude: number | null
}

export interface GroundedFinding {
  finding_id: string
  domain: 'ports' | 'seismic' | 'history' | 'risk' | 'coverage'
  statement: string
  content_label: 'OBSERVED' | 'DERIVED' | 'MODEL DATA' | 'NO COVERAGE'
  source_state: SourceState
  confidence: 'high' | 'moderate' | 'limited'
  evidence_refs: EvidenceRef[]
}

export interface CoverageMatrixEntry {
  source_slug: string
  display_name: string
  source_state: SourceState
  availability: 'AVAILABLE' | 'DATA UNAVAILABLE'
  coverage_status: 'COVERED' | 'PARTIAL' | 'NO COVERAGE' | 'MODEL DATA' | 'DATA UNAVAILABLE'
  data_version: string | null
  note: string
}

export interface IntelligenceBriefData {
  brief_id: string
  algorithm_version: string
  content_label: 'DERIVED'
  generated_at: string
  topic: 'overview' | 'ports' | 'seismic' | 'history' | 'risk'
  region_label: string
  min_longitude: number
  min_latitude: number
  max_longitude: number
  max_latitude: number
  grounding_status: 'grounded' | 'partial_coverage' | 'insufficient_evidence'
  summary: string
  refusal_or_caveat: string | null
  findings: GroundedFinding[]
  coverage_matrix: CoverageMatrixEntry[]
  disclaimer: string
}

async function fetchOptionalJson<T>(path: string, signal?: AbortSignal): Promise<T | null> {
  try {
    const response = await fetch(path, { headers: { Accept: 'application/json' }, signal })
    if (!response.ok) return null
    return (await response.json()) as T
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return null
  }
}

export async function loadPortSummary(signal?: AbortSignal): Promise<PortSummaryData | null> {
  const data = await fetchOptionalJson<PortSummaryData>(
    '/ports/summary?top_countries_limit=10',
    signal,
  )
  return data && Array.isArray(data.top_countries) ? data : null
}

export async function loadIngestionRuns(
  signal?: AbortSignal,
  limit = 25,
): Promise<IngestionDiagnosticsData | null> {
  try {
    const response = await fetch(`/data/runs?limit=${limit}`, {
      headers: getOperatorHeaders(),
      signal,
    })
    if (!response.ok) return null
    const data = (await response.json()) as IngestionDiagnosticsData
    return data && Array.isArray(data.runs) ? data : null
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return null
  }
}

export async function loadHistorySummary(
  bucketMinutes = 2,
  signal?: AbortSignal,
): Promise<HistorySummaryData | null> {
  const data = await fetchOptionalJson<HistorySummaryData>(
    `/history/summary?bucket_minutes=${bucketMinutes}`,
    signal,
  )
  return data && Array.isArray(data.buckets) ? data : null
}

export async function loadHistoryTracks(
  maxVessels = 18,
  signal?: AbortSignal,
): Promise<HistoryTracksData | null> {
  const data = await fetchOptionalJson<HistoryTracksData>(
    `/history/tracks?max_vessels=${maxVessels}&max_points_per_vessel=80`,
    signal,
  )
  return data && Array.isArray(data.tracks) ? data : null
}

export async function loadHistoryCorridors(
  gridDeg = 0.15,
  signal?: AbortSignal,
): Promise<HistoryCorridorsData | null> {
  const data = await fetchOptionalJson<HistoryCorridorsData>(
    `/history/corridors?grid_resolution_deg=${gridDeg}&limit=80`,
    signal,
  )
  return data && Array.isArray(data.cells) ? data : null
}

export async function loadRiskIndicators(signal?: AbortSignal): Promise<RiskIndicatorsData | null> {
  const data = await fetchOptionalJson<RiskIndicatorsData>('/risk/indicators?limit=60', signal)
  return data && Array.isArray(data.indicators) ? data : null
}

export interface ActionResult<T = void> {
  ok: boolean
  data?: T
  error?: string
}

async function extractProblemError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown; title?: unknown }
    if (typeof body.detail === 'string' && body.detail.trim()) return body.detail.trim()
    if (typeof body.title === 'string' && body.title.trim()) return body.title.trim()
  } catch {
    // Non-JSON error body
  }
  return `${fallback} (HTTP ${response.status})`
}

export async function updateRiskReview(
  indicatorId: string,
  payload: {
    rule_id: string
    review_status: RiskReviewStatus
    review_note?: string
    reviewed_by?: string
  },
  signal?: AbortSignal,
): Promise<ActionResult> {
  try {
    const response = await fetch(`/risk/indicators/${encodeURIComponent(indicatorId)}/review`, {
      method: 'PATCH',
      headers: getOperatorHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal,
    })
    if (!response.ok) {
      return { ok: false, error: await extractProblemError(response, '更新风险复核状态失败') }
    }
    return { ok: true }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, error: '网络连接失败，无法保存复核状态' }
  }
}

export async function loadGeofences(signal?: AbortSignal): Promise<GeofenceItem[] | null> {
  const data = await fetchOptionalJson<{ geofences: GeofenceItem[] }>('/risk/geofences', signal)
  return data && Array.isArray(data.geofences) ? data.geofences : null
}

export async function createGeofence(payload: {
  name: string
  description?: string
  min_longitude: number
  min_latitude: number
  max_longitude: number
  max_latitude: number
}): Promise<ActionResult<GeofenceItem>> {
  try {
    const response = await fetch('/risk/geofences', {
      method: 'POST',
      headers: getOperatorHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    })
    if (!response.ok) {
      return { ok: false, error: await extractProblemError(response, '创建地理围栏失败') }
    }
    return { ok: true, data: (await response.json()) as GeofenceItem }
  } catch {
    return { ok: false, error: '网络连接失败，无法创建地理围栏' }
  }
}

export async function deleteGeofence(geofenceId: string): Promise<ActionResult> {
  try {
    const response = await fetch(`/risk/geofences/${encodeURIComponent(geofenceId)}`, {
      method: 'DELETE',
      headers: getOperatorHeaders(),
    })
    if (!response.ok) {
      return { ok: false, error: await extractProblemError(response, '删除地理围栏失败') }
    }
    return { ok: true }
  } catch {
    return { ok: false, error: '网络连接失败，无法删除地理围栏' }
  }
}

export async function loadIntelligencePresets(
  signal?: AbortSignal,
): Promise<RegionPreset[] | null> {
  const data = await fetchOptionalJson<{ presets: RegionPreset[] }>('/intelligence/presets', signal)
  return data && Array.isArray(data.presets) ? data.presets : null
}

export async function requestIntelligenceBrief(
  payload: {
    preset_id?: string
    topic?: 'overview' | 'ports' | 'seismic' | 'history' | 'risk'
  },
  signal?: AbortSignal,
): Promise<ActionResult<IntelligenceBriefData>> {
  try {
    const response = await fetch('/intelligence/brief', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })
    if (!response.ok) {
      return { ok: false, error: await extractProblemError(response, '生成证据简报失败') }
    }
    return { ok: true, data: (await response.json()) as IntelligenceBriefData }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { ok: false, error: '网络连接失败，无法生成证据简报' }
  }
}
