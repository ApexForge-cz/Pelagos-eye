// Isolated aviation domain client (strictly separate from maritime modules per AGENTS.md #13).

export interface FlightRouteInfo {
  callsign_iata: string | null
  airline_name: string | null
  airline_iata: string | null
  airline_icao: string | null
  origin_iata: string | null
  origin_icao: string | null
  origin_name: string
  origin_country: string | null
  origin_latitude: number
  origin_longitude: number
  destination_iata: string | null
  destination_icao: string | null
  destination_name: string
  destination_country: string | null
  destination_latitude: number
  destination_longitude: number
}

export interface LiveAircraftRecord {
  icao_hex: string
  callsign: string | null
  registration: string | null
  aircraft_type: string | null
  hub_id: string
  hub_name: string
  latitude: number
  longitude: number
  altitude_ft: number | null
  altitude_m: number | null
  ground_speed_kn: number | null
  track_deg: number | null
  vertical_rate_fpm: number | null
  squawk: string | null
  seen_seconds: number | null
  route: FlightRouteInfo | null
}

export interface LiveFlightsResponse {
  generated_at: string
  retrieved_at: string
  source_state: 'LIVE' | 'CACHED'
  cache_age_seconds: number | null
  attribution_text: string
  coverage: string
  warning: string
  source_urls: string[]
  hub_count: number
  total_aircraft: number
  routed_count: number
  flights: LiveAircraftRecord[]
}

export async function fetchLiveFlights(
  options: { refresh?: boolean; signal?: AbortSignal } = {},
): Promise<LiveFlightsResponse> {
  const params = new URLSearchParams()
  if (options.refresh) params.set('refresh', 'true')
  const qs = params.toString()
  const response = await fetch(`/aviation/flights${qs ? `?${qs}` : ''}`, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`实时航班接口请求失败 (${response.status})`)
  }
  return (await response.json()) as LiveFlightsResponse
}
