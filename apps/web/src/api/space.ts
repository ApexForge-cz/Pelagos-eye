// Isolated orbital satellite domain client (CelesTrak NORAD GP ephemeris).

export interface OrbitPoint {
  latitude: number
  longitude: number
  altitude_km: number
}

export interface SatelliteOrbitRecord {
  norad_id: number
  object_name: string
  display_name: string
  object_id: string | null
  category: 'station' | 'ocean' | 'weather'
  epoch: string
  latitude: number
  longitude: number
  altitude_km: number
  velocity_kms: number
  inclination_deg: number
  period_minutes: number
  mean_motion_rev_day: number
  orbit_points: OrbitPoint[]
}

export interface SatellitesSnapshotResponse {
  generated_at: string
  retrieved_at: string
  content_label: 'MODEL DATA'
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  attribution_text: string
  coverage: string
  warning: string
  source_urls: string[]
  total_satellites: number
  satellites: SatelliteOrbitRecord[]
}

export interface SatellitePassEvent {
  norad_id: number
  object_name: string
  display_name: string
  category: 'station' | 'ocean' | 'weather'
  rise_at: string
  max_elevation_at: string
  set_at: string
  duration_seconds: number
  max_elevation_deg: number
  min_slant_range_km: number
  arc_points: OrbitPoint[]
}

export interface SatellitePassesSnapshotResponse {
  generated_at: string
  retrieved_at: string
  observer_latitude: number
  observer_longitude: number
  horizon_hours: number
  min_elevation_deg: number
  content_label: 'MODEL DATA'
  source_state: 'LIVE' | 'CACHED'
  attribution_text: string
  warning: string
  total_passes: number
  passes: SatellitePassEvent[]
}

export async function fetchLiveSatellites(
  options: { refresh?: boolean; signal?: AbortSignal } = {},
): Promise<SatellitesSnapshotResponse> {
  const qs = options.refresh ? '?refresh=true' : ''
  const response = await fetch(`/space/satellites${qs}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`在轨卫星轨道接口请求失败 (${response.status})`)
  }
  return (await response.json()) as SatellitesSnapshotResponse
}

export async function fetchSatellitePasses(options: {
  latitude: number
  longitude: number
  hours?: number
  minElevationDeg?: number
  signal?: AbortSignal
}): Promise<SatellitePassesSnapshotResponse> {
  const params = new URLSearchParams({
    latitude: options.latitude.toFixed(4),
    longitude: options.longitude.toFixed(4),
    hours: String(options.hours ?? 24),
    min_elevation_deg: String(options.minElevationDeg ?? 10),
  })
  const response = await fetch(`/space/passes?${params.toString()}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`卫星过境预测接口请求失败 (${response.status})`)
  }
  return (await response.json()) as SatellitePassesSnapshotResponse
}
