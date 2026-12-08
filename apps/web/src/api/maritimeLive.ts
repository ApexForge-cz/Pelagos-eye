export interface CoordinatePoint {
  latitude: number
  longitude: number
}

export interface GdacsHazardEvent {
  event_uid: string
  event_type: string
  event_type_label: string
  event_id: number
  episode_id: number | null
  name: string
  alert_level: 'Green' | 'Orange' | 'Red'
  alert_score: number | null
  country: string | null
  latitude: number
  longitude: number
  from_date: string | null
  to_date: string | null
  severity_value: number | null
  severity_unit: string | null
  severity_text: string | null
  description: string | null
  report_url: string | null
  track_points: CoordinatePoint[]
  impact_polygon: CoordinatePoint[]
}

export interface GdacsHazardResponse {
  generated_at: string
  retrieved_at: string
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  attribution_text: string
  coverage: string
  warning: string
  source_urls: string[]
  total_events: number
  cyclone_count: number
  events: GdacsHazardEvent[]
}

export interface FintrafficVessel {
  mmsi: string
  name: string | null
  imo: number | null
  call_sign: string | null
  ship_type_code: number | null
  ship_type_label: string | null
  destination: string | null
  draught_m: number | null
  latitude: number
  longitude: number
  sog_kn: number | null
  cog_deg: number | null
  heading_deg: number | null
  nav_status_code: number | null
  nav_status_label: string | null
  position_timestamp: string | null
}

export interface FintrafficPortCall {
  port_call_id: number
  mmsi: string | null
  imo: number | null
  vessel_name: string
  nationality: string | null
  port_to_visit: string
  prev_port: string | null
  next_port: string | null
  port_call_timestamp: string | null
  arrival_with_cargo: boolean | null
}

export interface FintrafficAisResponse {
  generated_at: string
  retrieved_at: string
  data_updated_at: string | null
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  attribution_text: string
  coverage: string
  warning: string
  source_urls: string[]
  total_live_vessels: number
  returned_vessels: number
  total_port_calls: number
  vessels: FintrafficVessel[]
  port_calls: FintrafficPortCall[]
}

export interface MaritimeCorridor {
  corridor_id: string
  name: string
  region: string
  origin_locode: string
  origin_name: string
  destination_locode: string
  destination_name: string
  chokepoints: string[]
  distance_nm: number
  waypoints: CoordinatePoint[]
  nearest_station_name: string | null
  wind_speed_kn: number | null
  wave_height_m: number | null
  ocean_current_velocity_kmh: number | null
  sea_state_summary: string
}

export interface MaritimeCorridorsResponse {
  generated_at: string
  content_label: 'DERIVED'
  corridor_kind: 'REFERENCE MARITIME CORRIDOR'
  weather_source_state: 'LIVE' | 'CACHED' | 'OFFLINE'
  attribution_text: string
  warning: string
  total_corridors: number
  corridors: MaritimeCorridor[]
}

export async function fetchGdacsHazards(
  options: { refresh?: boolean; signal?: AbortSignal } = {},
): Promise<GdacsHazardResponse> {
  const qs = options.refresh ? '?refresh=true' : ''
  const response = await fetch(`/hazards/gdacs${qs}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`GDACS 灾害预警请求失败 (${response.status})`)
  }
  return (await response.json()) as GdacsHazardResponse
}

export async function fetchFintrafficAis(
  options: { refresh?: boolean; limit?: number; signal?: AbortSignal } = {},
): Promise<FintrafficAisResponse> {
  const params = new URLSearchParams()
  if (options.refresh) params.set('refresh', 'true')
  if (options.limit !== undefined) params.set('limit', String(options.limit))
  const qs = params.toString()
  const response = await fetch(`/ais/fintraffic${qs ? `?${qs}` : ''}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`Fintraffic 实时 AIS 请求失败 (${response.status})`)
  }
  return (await response.json()) as FintrafficAisResponse
}

export async function fetchMaritimeCorridors(
  options: { signal?: AbortSignal } = {},
): Promise<MaritimeCorridorsResponse> {
  const response = await fetch('/ocean/maritime-corridors', {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`全球海运走廊接口请求失败 (${response.status})`)
  }
  return (await response.json()) as MaritimeCorridorsResponse
}
