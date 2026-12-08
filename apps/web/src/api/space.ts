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
