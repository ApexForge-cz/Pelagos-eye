import type { SourceState } from './status'

export interface ViewportBounds {
  west: number
  south: number
  east: number
  north: number
}

export interface RecordProvenance {
  source_slug: string
  source_display_name: string
  source_url: string
  attribution_text: string
  data_version: string
  schema_version: string
  published_at: string | null
  retrieved_at: string
  ingested_at: string
  normalized_at: string
  source_state: SourceState
  cache_age_seconds: number | null
}

export interface PortRecord {
  id: string
  source_record_id: string
  record_type: 'unlocode' | 'wpi'
  name: string
  country_code: string
  un_locode: string | null
  longitude: number | null
  latitude: number | null
  coordinate_accuracy: string | null
  function_code: string | null
  source_status: string | null
  source_updated_value: string | null
  quality_flags: string[]
  provenance: RecordProvenance
}

export interface EarthquakeRecord {
  id: string
  event_id: string
  event_time: string
  provider_updated_at: string
  longitude: number
  latitude: number
  depth_km: number
  magnitude: number | null
  place: string | null
  event_type: string | null
  provider_status: string | null
  tsunami: boolean
  significance: number | null
  detail_url: string | null
  quality_flags: string[]
  provenance: RecordProvenance
}

export interface MarineForecastRecord {
  id: string
  requested_latitude: number
  requested_longitude: number
  grid_latitude: number
  grid_longitude: number
  valid_at: string
  model: string
  wave_height_m: number | null
  wave_direction_deg: number | null
  wave_period_s: number | null
  sea_surface_temperature_c: number | null
  ocean_current_velocity_kmh: number | null
  ocean_current_direction_deg: number | null
  sea_level_height_msl_m: number | null
  units: Record<string, string>
  quality_flags: string[]
  provenance: RecordProvenance
}

export type LayerLoadState<T> =
  | { kind: 'ready'; records: T[]; total: number; truncated: boolean }
  | { kind: 'unavailable'; message: string }

export interface SpatialSnapshot {
  requestedAt: string
  ports: LayerLoadState<PortRecord>
  earthquakes: LayerLoadState<EarthquakeRecord>
}

interface PageResponse<T> {
  total: number
  records: T[]
}

const VIEWPORT_LIMIT = 100

export async function loadSpatialSnapshot(
  bounds: ViewportBounds,
  signal?: AbortSignal,
): Promise<SpatialSnapshot> {
  const now = new Date()
  const start = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  const viewport = new URLSearchParams({
    min_longitude: String(bounds.west),
    min_latitude: String(bounds.south),
    max_longitude: String(bounds.east),
    max_latitude: String(bounds.north),
    limit: String(VIEWPORT_LIMIT),
  })
  const portParams = new URLSearchParams(viewport)
  portParams.set('has_coordinates', 'true')
  const earthquakeParams = new URLSearchParams(viewport)
  earthquakeParams.set('start_at', start.toISOString())
  earthquakeParams.set('end_at', now.toISOString())

  const [ports, earthquakes] = await Promise.all([
    requestLayer<PortRecord>(`/ports?${portParams}`, signal),
    requestLayer<EarthquakeRecord>(`/earthquakes?${earthquakeParams}`, signal),
  ])
  return { requestedAt: now.toISOString(), ports, earthquakes }
}

export async function loadMarineForecast(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<LayerLoadState<MarineForecastRecord>> {
  const now = new Date()
  const end = new Date(now.getTime() + 24 * 60 * 60 * 1000)
  const params = new URLSearchParams({
    latitude: latitude.toFixed(6),
    longitude: longitude.toFixed(6),
    start_at: now.toISOString(),
    end_at: end.toISOString(),
    limit: '24',
  })
  return requestLayer<MarineForecastRecord>(`/ocean/forecast?${params}`, signal)
}

export interface WeatherFieldStation {
  station_id: string
  name: string
  region: string
  latitude: number
  longitude: number
  grid_latitude: number | null
  grid_longitude: number | null
  observed_at: string | null
  wind_speed_kn: number | null
  wind_direction_deg: number | null
  wind_gusts_kn: number | null
  pressure_hpa: number | null
  air_temperature_c: number | null
  wave_height_m: number | null
  wave_direction_deg: number | null
  wave_period_s: number | null
  sea_surface_temperature_c: number | null
  ocean_current_velocity_kmh: number | null
  ocean_current_direction_deg: number | null
}

export interface WeatherFieldData {
  generated_at: string
  retrieved_at: string
  content_label: 'MODEL DATA'
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  attribution_text: string
  warning: string
  source_urls: string[]
  stations: WeatherFieldStation[]
}

export interface PointWeatherHour {
  valid_at: string
  wind_speed_kn: number | null
  wind_direction_deg: number | null
  wind_gusts_kn: number | null
  pressure_hpa: number | null
  air_temperature_c: number | null
  wave_height_m: number | null
  wave_direction_deg: number | null
  wave_period_s: number | null
  sea_surface_temperature_c: number | null
  ocean_current_velocity_kmh: number | null
  ocean_current_direction_deg: number | null
}

export interface PointWeatherData {
  generated_at: string
  retrieved_at: string
  requested_latitude: number
  requested_longitude: number
  grid_latitude: number | null
  grid_longitude: number | null
  content_label: 'MODEL DATA'
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  marine_coverage: 'COVERED' | 'NO COVERAGE' | 'DATA UNAVAILABLE'
  attribution_text: string
  warning: string
  source_urls: string[]
  hours: PointWeatherHour[]
}

export interface EarthquakeRefreshResult {
  generated_at: string
  feed: 'hour' | 'day'
  data_version: string
  ingestion_run_id: string
  status: string
  records_received: number
  records_accepted: number
  records_rejected: number
  inserted: number
  updated: number
  unchanged: number
  stale_revisions: number
  artifact_reference: string
}

export interface GlobalGridCell {
  latitude: number
  longitude: number
  observed_at: string | null
  temperature_2m_c: number | null
  wind_speed_kn: number | null
  wind_direction_deg: number | null
  pressure_hpa: number | null
  cloud_cover_pct: number | null
  sea_surface_temperature_c: number | null
  wave_height_m: number | null
  wave_direction_deg: number | null
  ocean_current_velocity_kmh: number | null
  ocean_current_direction_deg: number | null
}

export interface GlobalWeatherGridData {
  generated_at: string
  retrieved_at: string
  content_label: 'MODEL DATA'
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  attribution_text: string
  warning: string
  source_urls: string[]
  latitudes: number[]
  longitudes: number[]
  cells: GlobalGridCell[]
}

export async function loadGlobalWeatherGrid(
  refresh = false,
  signal?: AbortSignal,
): Promise<GlobalWeatherGridData | null> {
  try {
    const query = refresh ? '?refresh=true' : ''
    const response = await fetch(`/ocean/global-grid${query}`, {
      headers: { Accept: 'application/json' },
      signal,
    })
    if (!response.ok) return null
    return (await response.json()) as GlobalWeatherGridData
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return null
  }
}

export async function loadWeatherField(
  refresh = false,
  signal?: AbortSignal,
): Promise<WeatherFieldData | null> {
  try {
    const query = refresh ? '?refresh=true' : ''
    const response = await fetch(`/ocean/weather-field${query}`, {
      headers: { Accept: 'application/json' },
      signal,
    })
    if (!response.ok) return null
    return (await response.json()) as WeatherFieldData
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return null
  }
}

export async function loadPointWeather(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<PointWeatherData | null> {
  try {
    const params = new URLSearchParams({
      latitude: latitude.toFixed(4),
      longitude: longitude.toFixed(4),
    })
    const response = await fetch(`/ocean/point?${params}`, {
      headers: { Accept: 'application/json' },
      signal,
    })
    if (!response.ok) return null
    return (await response.json()) as PointWeatherData
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return null
  }
}

export async function searchGlobalPorts(
  query: string,
  signal?: AbortSignal,
): Promise<PortRecord[]> {
  const trimmed = query.trim()
  if (trimmed.length < 2) return []
  const params = new URLSearchParams({
    q: trimmed,
    has_coordinates: 'true',
    limit: '12',
  })
  const result = await requestLayer<PortRecord>(`/ports?${params}`, signal)
  return result.kind === 'ready' ? result.records : []
}

export async function loadCountryPorts(
  countryCode: string,
  signal?: AbortSignal,
): Promise<PortRecord[]> {
  const params = new URLSearchParams({
    country_code: countryCode.toUpperCase(),
    has_coordinates: 'true',
    limit: '25',
  })
  const result = await requestLayer<PortRecord>(`/ports?${params}`, signal)
  return result.kind === 'ready' ? result.records : []
}

export async function refreshEarthquakesFeed(
  feed: 'hour' | 'day' = 'day',
  signal?: AbortSignal,
): Promise<EarthquakeRefreshResult | null> {
  try {
    const response = await fetch(`/data/refresh/earthquakes?feed=${feed}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-OceanScope-Request': '1',
      },
      body: '{}',
      signal,
    })
    if (!response.ok) return null
    return (await response.json()) as EarthquakeRefreshResult
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return null
  }
}

async function requestLayer<T>(path: string, signal?: AbortSignal): Promise<LayerLoadState<T>> {
  try {
    const response = await fetch(path, { headers: { Accept: 'application/json' }, signal })
    if (!response.ok) {
      return { kind: 'unavailable', message: `${path.split('?')[0]} 返回 HTTP ${response.status}` }
    }
    const page = (await response.json()) as PageResponse<T>
    return {
      kind: 'ready',
      records: page.records,
      total: page.total,
      truncated: page.total > page.records.length,
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error
    }
    return {
      kind: 'unavailable',
      message: error instanceof Error ? error.message : '空间数据请求失败',
    }
  }
}
