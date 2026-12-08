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

export interface PortStopPoint {
  un_locode: string
  name: string
  country_code: string
  latitude: number
  longitude: number
  role: 'previous' | 'visiting' | 'next'
}

export interface RealShipVoyage {
  voyage_id: string
  vessel_name: string
  mmsi: string | null
  imo: number | null
  nationality: string | null
  ship_type_label: string | null
  sog_kn: number | null
  cog_deg: number | null
  live_latitude: number | null
  live_longitude: number | null
  port_call_timestamp: string | null
  stops: PortStopPoint[]
  waypoints: CoordinatePoint[]
  distance_nm: number
}

export interface RealShipVoyagesResponse {
  generated_at: string
  content_label: 'DERIVED'
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  attribution_text: string
  coverage: string
  warning: string
  total_voyages: number
  voyages: RealShipVoyage[]
}

export interface SubmarineCable {
  cable_id: string
  name: string
  color: string
  length_km_est: number
  segments: CoordinatePoint[][]
}

export interface SubmarineCablesResponse {
  generated_at: string
  retrieved_at: string
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  attribution_text: string
  warning: string
  source_urls: string[]
  total_catalog_cables: number
  returned_cables: number
  cables: SubmarineCable[]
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

export async function fetchRealShipVoyages(
  options: { refresh?: boolean; signal?: AbortSignal } = {},
): Promise<RealShipVoyagesResponse> {
  const qs = options.refresh ? '?refresh=true' : ''
  const response = await fetch(`/ais/voyages${qs}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`真实轮船航次接口请求失败 (${response.status})`)
  }
  return (await response.json()) as RealShipVoyagesResponse
}

export async function fetchSubmarineCables(
  options: { refresh?: boolean; signal?: AbortSignal } = {},
): Promise<SubmarineCablesResponse> {
  const qs = options.refresh ? '?refresh=true' : ''
  const response = await fetch(`/ocean/submarine-cables${qs}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`全球海底光缆接口请求失败 (${response.status})`)
  }
  return (await response.json()) as SubmarineCablesResponse
}

export interface RouteWaypoint {
  latitude: number
  longitude: number
  cumulative_nm: number
}

export interface SpeedEtaEstimate {
  label: string
  speed_kn: number
  hours: number
  days: number
}

export interface RouteHazardHit {
  source: string
  title: string
  distance_km: number
  latitude: number
  longitude: number
}

export interface RoutePlanResponse {
  generated_at: string
  content_label: 'DERIVED'
  weather_source_state: 'LIVE' | 'CACHED' | 'OFFLINE'
  from_label: string
  to_label: string
  from_latitude: number
  from_longitude: number
  to_latitude: number
  to_longitude: number
  distance_nm: number
  distance_km: number
  initial_bearing_deg: number
  requested_speed_kn: number
  eta_estimates: SpeedEtaEstimate[]
  max_wind_kn: number | null
  max_wave_m: number | null
  max_current_kmh: number | null
  min_temp_c: number | null
  max_temp_c: number | null
  nearby_cable_names: string[]
  nearby_hazards: RouteHazardHit[]
  waypoints: RouteWaypoint[]
  attribution_text: string
  warning: string
}

export async function fetchRoutePlan(options: {
  fromLat: number
  fromLon: number
  toLat: number
  toLon: number
  fromLabel?: string
  toLabel?: string
  speedKn?: number
  signal?: AbortSignal
}): Promise<RoutePlanResponse> {
  const params = new URLSearchParams({
    from_lat: options.fromLat.toFixed(4),
    from_lon: options.fromLon.toFixed(4),
    to_lat: options.toLat.toFixed(4),
    to_lon: options.toLon.toFixed(4),
    speed_kn: String(options.speedKn ?? 18),
  })
  if (options.fromLabel) params.set('from_label', options.fromLabel)
  if (options.toLabel) params.set('to_label', options.toLabel)
  const response = await fetch(`/ocean/route-plan?${params.toString()}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`三维航线规划接口请求失败 (${response.status})`)
  }
  return (await response.json()) as RoutePlanResponse
}
