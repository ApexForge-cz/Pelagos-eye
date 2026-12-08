// Live Earth & Space Phenomena API clients: NOAA SWPC Aurora, NASA EONET v3, and NOAA NDBC Buoys.

export interface AuroraPoint {
  latitude: number
  longitude: number
  probability: number
}

export interface AuroraSnapshotResponse {
  generated_at: string
  retrieved_at: string
  observation_time: string | null
  forecast_time: string | null
  content_label: 'MODEL DATA'
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  attribution_text: string
  warning: string
  source_urls: string[]
  kp_index: number | null
  kp_observed_at: string | null
  storm_scale: string
  max_probability_north: number
  max_probability_south: number
  total_points: number
  points: AuroraPoint[]
}

export interface EonetTrackPoint {
  latitude: number
  longitude: number
  date: string | null
}

export interface EonetEventRecord {
  event_id: string
  title: string
  category_id: string
  category_title: string
  latitude: number
  longitude: number
  latest_date: string | null
  magnitude_value: number | null
  magnitude_unit: string | null
  source_url: string | null
  eonet_link: string | null
  track_points: EonetTrackPoint[]
}

export interface EonetSnapshotResponse {
  generated_at: string
  retrieved_at: string
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  attribution_text: string
  coverage: string
  warning: string
  source_urls: string[]
  total_events: number
  iceberg_count: number
  volcano_count: number
  storm_count: number
  wildfire_count: number
  events: EonetEventRecord[]
}

export interface NdbcBuoyRecord {
  station_id: string
  latitude: number
  longitude: number
  observed_at: string
  wind_direction_deg: number | null
  wind_speed_kn: number | null
  wind_gust_kn: number | null
  wave_height_m: number | null
  dominant_wave_period_s: number | null
  pressure_hpa: number | null
  air_temp_c: number | null
  water_temp_c: number | null
  station_url: string
}

export interface NdbcBuoysSnapshotResponse {
  generated_at: string
  retrieved_at: string
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  attribution_text: string
  coverage: string
  warning: string
  source_urls: string[]
  total_catalog_stations: number
  returned_stations: number
  buoys: NdbcBuoyRecord[]
}

export async function fetchAuroraSnapshot(
  options: { refresh?: boolean; signal?: AbortSignal } = {},
): Promise<AuroraSnapshotResponse> {
  const qs = options.refresh ? '?refresh=true' : ''
  const response = await fetch(`/space/aurora${qs}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`NOAA 极光与空间天气接口请求失败 (${response.status})`)
  }
  return (await response.json()) as AuroraSnapshotResponse
}

export async function fetchEonetEvents(
  options: { refresh?: boolean; signal?: AbortSignal } = {},
): Promise<EonetSnapshotResponse> {
  const qs = options.refresh ? '?refresh=true' : ''
  const response = await fetch(`/hazards/eonet${qs}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`NASA EONET 自然异动接口请求失败 (${response.status})`)
  }
  return (await response.json()) as EonetSnapshotResponse
}

export async function fetchNdbcBuoys(
  options: { refresh?: boolean; signal?: AbortSignal } = {},
): Promise<NdbcBuoysSnapshotResponse> {
  const qs = options.refresh ? '?refresh=true' : ''
  const response = await fetch(`/ocean/buoys${qs}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`NOAA NDBC 海洋浮标接口请求失败 (${response.status})`)
  }
  return (await response.json()) as NdbcBuoysSnapshotResponse
}
