/**
 * GitHub Pages Static Public Showcase fetch adapter.
 *
 * Installed ONLY when `import.meta.env.VITE_STATIC_PAGES_MODE === 'true'`.
 * - Performs real browser CORS requests to official open APIs that support CORS
 *   (USGS Earthquakes, NASA EONET, Open-Meteo Atmospheric + Marine Weather).
 * - Serves timestamped real official snapshots built by GitHub Actions under
 *   `${BASE_URL}pages-data/` with honest `source_state: 'CACHED'` and live
 *   `cache_age_seconds` calculated from `retrieved_at`.
 * - Never fabricates production data; backend-only PostGIS / WebSocket routes
 *   honestly report OFFLINE / DATA UNAVAILABLE / NO COVERAGE.
 */

import type {
  AuroraSnapshotResponse,
  EonetEventRecord,
  EonetSnapshotResponse,
  EonetTrackPoint,
} from '../api/earthLive'
import type { FintrafficAisResponse, FintrafficPortCall } from '../api/maritimeLive'
import type {
  EarthquakeRecord,
  PointWeatherData,
  PortRecord,
  RecordProvenance,
} from '../api/spatial'
import {
  buildVesselMetaMap,
  FINTRAFFIC_LOCATIONS_URL,
  FINTRAFFIC_PORT_CALLS_URL,
  FINTRAFFIC_USER_HEADER,
  FINTRAFFIC_VESSELS_URL,
  NOAA_AURORA_URL,
  NOAA_KP_URL,
  parseFintrafficLocationsPayload,
  parseFintrafficPortCalls,
  parseNoaaAuroraPayload,
} from './liveBrowserFeeds'

interface CompactPortsFile {
  provenance: RecordProvenance
  total_ports: number
  geocoded_ports: number
  rows: Array<
    [string, string, string, string, number, number, string | null, string | null, string | null]
  >
}

interface PagesManifest {
  mode: string
  built_at: string
  notice: string
  sources: Record<
    string,
    {
      state: string
      records?: number
      retrieved_at?: string
      data_version?: string
      source_url?: string
    }
  >
}

const EARTH_RADIUS_KM = 6371.0088
const NM_PER_KM = 0.5399568

function dataUrl(filename: string): string {
  const base = import.meta.env.BASE_URL || '/'
  return `${base.endsWith('/') ? base : `${base}/`}pages-data/${filename}`
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function computeAgeSec(retrievedAt: string | null | undefined): number | null {
  if (!retrievedAt) return null
  const ms = Date.parse(retrievedAt)
  if (!Number.isFinite(ms)) return null
  return Math.max(0, Math.floor((Date.now() - ms) / 1000))
}

function enrichCachedSnapshot(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const obj = { ...(raw as Record<string, unknown>) }
  const retrieved = typeof obj.retrieved_at === 'string' ? obj.retrieved_at : null
  if ('source_state' in obj) {
    obj.source_state = 'CACHED'
  }
  if ('cache_age_seconds' in obj) {
    obj.cache_age_seconds = computeAgeSec(retrieved)
  }
  return obj
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRadians(lat2 - lat1)
  const dLon = toRadians(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

function initialBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = toRadians(lat1)
  const p2 = toRadians(lat2)
  const dLon = toRadians(lon2 - lon1)
  const y = Math.sin(dLon) * Math.cos(p2)
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

function buildGreatCircleRoute(params: URLSearchParams) {
  const fromLat = Number(params.get('from_lat') ?? 0)
  const fromLon = Number(params.get('from_lon') ?? 0)
  const toLat = Number(params.get('to_lat') ?? 0)
  const toLon = Number(params.get('to_lon') ?? 0)
  const speedKn = Math.max(4, Math.min(45, Number(params.get('speed_kn') ?? 18) || 18))
  const fromLabel = params.get('from_label') || `${fromLat.toFixed(2)}°, ${fromLon.toFixed(2)}°`
  const toLabel = params.get('to_label') || `${toLat.toFixed(2)}°, ${toLon.toFixed(2)}°`

  const distanceKm = haversineKm(fromLat, fromLon, toLat, toLon)
  const distanceNm = distanceKm * NM_PER_KM
  const bearing = initialBearingDeg(fromLat, fromLon, toLat, toLon)

  // Spherical linear interpolation waypoints
  const steps = 24
  const p1 = toRadians(fromLat)
  const l1 = toRadians(fromLon)
  const p2 = toRadians(toLat)
  const l2 = toRadians(toLon)
  const v1 = [Math.cos(p1) * Math.cos(l1), Math.cos(p1) * Math.sin(l1), Math.sin(p1)] as const
  const v2 = [Math.cos(p2) * Math.cos(l2), Math.cos(p2) * Math.sin(l2), Math.sin(p2)] as const
  const dot = Math.max(-1, Math.min(1, v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]))
  const omega = Math.acos(dot)
  const waypoints = []
  for (let i = 0; i <= steps; i += 1) {
    const f = i / steps
    let x: number
    let y: number
    let z: number
    if (omega < 1e-6) {
      x = v1[0]
      y = v1[1]
      z = v1[2]
    } else {
      const a = Math.sin((1 - f) * omega) / Math.sin(omega)
      const b = Math.sin(f * omega) / Math.sin(omega)
      x = a * v1[0] + b * v2[0]
      y = a * v1[1] + b * v2[1]
      z = a * v1[2] + b * v2[2]
    }
    const lat = (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI
    const lon = (Math.atan2(y, x) * 180) / Math.PI
    waypoints.push({
      latitude: Number(lat.toFixed(4)),
      longitude: Number(lon.toFixed(4)),
      cumulative_nm: Number((distanceNm * f).toFixed(1)),
    })
  }

  const etaSpeeds = [
    { label: '慢速经济航行', speed_kn: 12 },
    { label: '标准集装箱巡航', speed_kn: speedKn },
    { label: '高速班轮/滚装', speed_kn: 24 },
  ]

  return {
    generated_at: new Date().toISOString(),
    content_label: 'DERIVED' as const,
    weather_source_state: 'OFFLINE' as const,
    from_label: fromLabel,
    to_label: toLabel,
    from_latitude: fromLat,
    from_longitude: fromLon,
    to_latitude: toLat,
    to_longitude: toLon,
    distance_nm: Number(distanceNm.toFixed(1)),
    distance_km: Number(distanceKm.toFixed(1)),
    initial_bearing_deg: Number(bearing.toFixed(1)),
    requested_speed_kn: speedKn,
    eta_estimates: etaSpeeds.map((item) => {
      const hours = distanceNm / item.speed_kn
      return {
        label: item.label,
        speed_kn: item.speed_kn,
        hours: Number(hours.toFixed(1)),
        days: Number((hours / 24).toFixed(2)),
      }
    }),
    max_wind_kn: null,
    max_wave_m: null,
    max_current_kmh: null,
    min_temp_c: null,
    max_temp_c: null,
    nearby_cable_names: [],
    nearby_hazards: [],
    waypoints,
    attribution_text: 'WGS 84 spherical great-circle calculation (DERIVED).',
    warning:
      'DERIVED great-circle reference distance for situational overview only; does not perform land avoidance and is not for navigation.',
  }
}

function inBbox(
  lon: number,
  lat: number,
  minLon: number | null,
  minLat: number | null,
  maxLon: number | null,
  maxLat: number | null,
): boolean {
  if (minLat !== null && lat < minLat) return false
  if (maxLat !== null && lat > maxLat) return false
  if (minLon !== null && maxLon !== null) {
    if (minLon <= maxLon) {
      return lon >= minLon && lon <= maxLon
    }
    return lon >= minLon || lon <= maxLon
  }
  return true
}

function parseOptionalNumber(val: string | null): number | null {
  if (val === null || val.trim() === '') return null
  const num = Number(val)
  return Number.isFinite(num) ? num : null
}

let installed = false

export function installStaticPagesFetch(): void {
  if (installed || typeof window === 'undefined') return
  installed = true

  const nativeFetch = window.fetch.bind(window)
  const snapshotCache = new Map<string, Promise<unknown>>()
  let liveUsgsCache: { fetchedAt: number; records: EarthquakeRecord[] } | null = null
  let liveEonetCache: { fetchedAt: number; payload: EonetSnapshotResponse } | null = null
  let liveAuroraCache: { fetchedAt: number; payload: AuroraSnapshotResponse } | null = null
  let liveFintrafficCache: { fetchedAt: number; payload: FintrafficAisResponse } | null = null
  let liveFintrafficMetaCache: {
    fetchedAt: number
    meta: Map<string, Record<string, unknown>>
  } | null = null
  let liveFintrafficPortCallsCache: {
    fetchedAt: number
    data: { total: number; records: FintrafficPortCall[] }
  } | null = null
  let fintrafficInflight: Promise<FintrafficAisResponse | null> | null = null

  const loadSnapshot = (filename: string): Promise<unknown> => {
    const existing = snapshotCache.get(filename)
    if (existing) return existing
    const promise = nativeFetch(dataUrl(filename), { headers: { Accept: 'application/json' } })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
    snapshotCache.set(filename, promise)
    return promise
  }

  const getEarthquakes = async (forceRefresh: boolean): Promise<EarthquakeRecord[]> => {
    const nowMs = Date.now()
    if (!forceRefresh && liveUsgsCache && nowMs - liveUsgsCache.fetchedAt < 180_000) {
      return liveUsgsCache.records
    }
    try {
      const usgsUrl = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson'
      const res = await nativeFetch(usgsUrl, { headers: { Accept: 'application/json' } })
      if (res.ok) {
        const raw = (await res.json()) as {
          metadata?: { generated?: number }
          features?: Array<{
            id?: string
            properties?: {
              mag?: number | null
              place?: string | null
              time?: number
              updated?: number
              tsunami?: number
              sig?: number | null
              type?: string | null
              status?: string | null
              url?: string | null
            }
            geometry?: { coordinates?: [number, number, number] }
          }>
        }
        const nowIso = new Date().toISOString()
        const pubIso =
          typeof raw.metadata?.generated === 'number'
            ? new Date(raw.metadata.generated).toISOString()
            : nowIso
        const records: EarthquakeRecord[] = []
        for (const feat of raw.features ?? []) {
          const coords = feat.geometry?.coordinates
          const props = feat.properties
          if (
            !feat.id ||
            !coords ||
            coords.length < 3 ||
            !props ||
            typeof props.time !== 'number'
          ) {
            continue
          }
          const [lon, lat, depth] = coords
          if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
          records.push({
            id: `usgs-${feat.id}`,
            event_id: feat.id,
            event_time: new Date(props.time).toISOString(),
            provider_updated_at: new Date(props.updated ?? props.time).toISOString(),
            longitude: lon,
            latitude: lat,
            depth_km: Number.isFinite(depth) ? depth : 0,
            magnitude: typeof props.mag === 'number' ? props.mag : null,
            place: props.place ?? null,
            event_type: props.type ?? 'earthquake',
            provider_status: props.status ?? null,
            tsunami: Boolean(props.tsunami),
            significance: typeof props.sig === 'number' ? props.sig : null,
            detail_url: props.url ?? null,
            quality_flags: [],
            provenance: {
              source_slug: 'usgs-earthquakes',
              source_display_name: 'USGS Earthquake GeoJSON (Live CORS)',
              source_url: usgsUrl,
              attribution_text: 'U.S. Geological Survey (USGS) Earthquake Hazards Program',
              data_version: `live:${raw.metadata?.generated ?? nowMs}`,
              schema_version: 'usgs-geojson-summary-v1',
              published_at: pubIso,
              retrieved_at: nowIso,
              ingested_at: nowIso,
              normalized_at: nowIso,
              source_state: 'LIVE',
              cache_age_seconds: 0,
            },
          })
        }
        records.sort((a, b) => Date.parse(b.event_time) - Date.parse(a.event_time))
        liveUsgsCache = { fetchedAt: nowMs, records }
        return records
      }
    } catch {
      // Fall back to build-time CACHED official USGS snapshot
    }

    const snap = (await loadSnapshot('earthquakes.json')) as {
      records?: EarthquakeRecord[]
      retrieved_at?: string
    } | null
    if (!snap?.records) return []
    const age = computeAgeSec(snap.retrieved_at)
    return snap.records.map((rec) => ({
      ...rec,
      provenance: {
        ...rec.provenance,
        source_state: 'CACHED',
        cache_age_seconds: age,
      },
    }))
  }

  const getLivePointWeather = async (
    lat: number,
    lon: number,
  ): Promise<PointWeatherData | null> => {
    const nowIso = new Date().toISOString()
    const atmUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
      '&hourly=temperature_2m,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
      '&wind_speed_unit=kn&forecast_hours=24&timezone=GMT'
    const marUrl =
      `https://marine-api.open-meteo.com/v1/marine?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
      '&hourly=wave_height,wave_direction,wave_period,sea_surface_temperature,ocean_current_velocity,ocean_current_direction' +
      '&forecast_hours=24&timezone=GMT'

    try {
      const [atmRes, marRes] = await Promise.all([
        nativeFetch(atmUrl, { headers: { Accept: 'application/json' } }),
        nativeFetch(marUrl, { headers: { Accept: 'application/json' } }).catch(() => null),
      ])
      if (!atmRes.ok) return null
      const atm = (await atmRes.json()) as {
        latitude?: number
        longitude?: number
        hourly?: Record<string, Array<number | string | null>>
      }
      const mar =
        marRes && marRes.ok
          ? ((await marRes.json()) as { hourly?: Record<string, Array<number | string | null>> })
          : null

      const times = (atm.hourly?.time ?? []) as string[]
      const marWave = (mar?.hourly?.wave_height ?? []) as Array<number | null>
      const hasMarine = marWave.some((v) => typeof v === 'number' && Number.isFinite(v))

      const hours = times.slice(0, 24).map((t, idx) => ({
        valid_at: t.endsWith('Z') ? t : `${t}:00Z`,
        wind_speed_kn: (atm.hourly?.wind_speed_10m?.[idx] as number | null) ?? null,
        wind_direction_deg: (atm.hourly?.wind_direction_10m?.[idx] as number | null) ?? null,
        wind_gusts_kn: (atm.hourly?.wind_gusts_10m?.[idx] as number | null) ?? null,
        pressure_hpa: (atm.hourly?.pressure_msl?.[idx] as number | null) ?? null,
        air_temperature_c: (atm.hourly?.temperature_2m?.[idx] as number | null) ?? null,
        wave_height_m: (mar?.hourly?.wave_height?.[idx] as number | null) ?? null,
        wave_direction_deg: (mar?.hourly?.wave_direction?.[idx] as number | null) ?? null,
        wave_period_s: (mar?.hourly?.wave_period?.[idx] as number | null) ?? null,
        sea_surface_temperature_c:
          (mar?.hourly?.sea_surface_temperature?.[idx] as number | null) ?? null,
        ocean_current_velocity_kmh:
          (mar?.hourly?.ocean_current_velocity?.[idx] as number | null) ?? null,
        ocean_current_direction_deg:
          (mar?.hourly?.ocean_current_direction?.[idx] as number | null) ?? null,
      }))

      return {
        generated_at: nowIso,
        retrieved_at: nowIso,
        requested_latitude: lat,
        requested_longitude: lon,
        grid_latitude: atm.latitude ?? lat,
        grid_longitude: atm.longitude ?? lon,
        content_label: 'MODEL DATA',
        source_state: 'LIVE',
        cache_age_seconds: 0,
        marine_coverage: hasMarine ? 'COVERED' : 'NO COVERAGE',
        attribution_text: 'Open-Meteo Atmospheric & Marine Forecast API (CC BY 4.0)',
        warning:
          'MODEL DATA with coastal limitations; not for navigation, collision avoidance, or emergency decisions.',
        source_urls: [atmUrl, marUrl],
        hours,
      }
    } catch {
      return null
    }
  }

  const getLiveEonet = async (forceRefresh: boolean): Promise<EonetSnapshotResponse | null> => {
    const nowMs = Date.now()
    if (!forceRefresh && liveEonetCache && nowMs - liveEonetCache.fetchedAt < 300_000) {
      return liveEonetCache.payload
    }
    try {
      const eonetUrl = 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=60'
      const res = await nativeFetch(eonetUrl, { headers: { Accept: 'application/json' } })
      if (res.ok) {
        const raw = (await res.json()) as {
          events?: Array<{
            id?: string
            title?: string
            link?: string
            categories?: Array<{ id?: string; title?: string }>
            sources?: Array<{ id?: string; url?: string }>
            geometry?: Array<{
              date?: string
              type?: string
              coordinates?: [number, number]
              magnitudeValue?: number | null
              magnitudeUnit?: string | null
            }>
          }>
        }
        const nowIso = new Date().toISOString()
        const events: EonetEventRecord[] = []
        let icebergCount = 0
        let volcanoCount = 0
        let stormCount = 0
        let wildfireCount = 0
        for (const ev of raw.events ?? []) {
          const geoms = ev.geometry ?? []
          const pointGeoms = geoms.filter(
            (g) =>
              g.type === 'Point' &&
              Array.isArray(g.coordinates) &&
              g.coordinates.length >= 2 &&
              Number.isFinite(g.coordinates[0]) &&
              Number.isFinite(g.coordinates[1]),
          )
          const latestGeom = pointGeoms[pointGeoms.length - 1]
          const coords = latestGeom?.coordinates
          if (!ev.id || !ev.title || !coords) continue
          const [lon, lat] = coords
          const cat = ev.categories?.[0]
          const catId = cat?.id ?? 'unknown'
          if (catId === 'seaLakeIce') icebergCount += 1
          else if (catId === 'volcanoes') volcanoCount += 1
          else if (catId === 'severeStorms') stormCount += 1
          else if (catId === 'wildfires') wildfireCount += 1

          const trackPoints: EonetTrackPoint[] = pointGeoms.slice(-24).map((g) => ({
            latitude: g.coordinates![1],
            longitude: g.coordinates![0],
            date: g.date ?? null,
          }))

          events.push({
            event_id: ev.id,
            title: ev.title,
            category_id: catId,
            category_title: cat?.title ?? 'Natural Event',
            latitude: lat,
            longitude: lon,
            latest_date: latestGeom?.date ?? null,
            magnitude_value: latestGeom?.magnitudeValue ?? null,
            magnitude_unit: latestGeom?.magnitudeUnit ?? null,
            source_url: ev.sources?.[0]?.url ?? ev.link ?? null,
            eonet_link: ev.link ?? null,
            track_points: trackPoints,
          })
        }
        const payload: EonetSnapshotResponse = {
          generated_at: nowIso,
          retrieved_at: nowIso,
          source_state: 'LIVE',
          cache_age_seconds: 0,
          attribution_text: 'NASA Earth Observatory Natural Event Tracker (EONET v3)',
          coverage: 'Global open natural events tracked by NASA EONET',
          warning:
            'Observational natural-event catalog; not an official emergency dispatch system.',
          source_urls: [eonetUrl],
          total_events: events.length,
          iceberg_count: icebergCount,
          volcano_count: volcanoCount,
          storm_count: stormCount,
          wildfire_count: wildfireCount,
          events,
        }
        liveEonetCache = { fetchedAt: nowMs, payload }
        return payload
      }
    } catch {
      // Fallback to cached snapshot below
    }
    const snap = await loadSnapshot('eonet.json')
    return snap ? (enrichCachedSnapshot(snap) as EonetSnapshotResponse) : null
  }

  const getLiveFintrafficAis = async (
    forceRefresh: boolean,
    limit: number,
  ): Promise<FintrafficAisResponse | null> => {
    const boundedLimit = Math.max(1, Math.min(1000, Math.round(limit || 400)))
    const nowMs = Date.now()

    const sliceCached = (
      entry: { fetchedAt: number; payload: FintrafficAisResponse },
      asCached: boolean,
    ): FintrafficAisResponse => {
      const sliced = entry.payload.vessels.slice(0, boundedLimit)
      return {
        ...entry.payload,
        generated_at: new Date().toISOString(),
        source_state: asCached ? 'CACHED' : 'LIVE',
        cache_age_seconds: asCached
          ? Math.max(0, Math.floor((Date.now() - entry.fetchedAt) / 1000))
          : 0,
        returned_vessels: sliced.length,
        vessels: sliced,
      }
    }

    if (!forceRefresh && liveFintrafficCache && nowMs - liveFintrafficCache.fetchedAt < 45_000) {
      return sliceCached(liveFintrafficCache, false)
    }

    const runLiveFetch = async (): Promise<FintrafficAisResponse | null> => {
      const ftHeaders = {
        Accept: 'application/json',
        'Digitraffic-User': FINTRAFFIC_USER_HEADER,
      }
      const fromEpochMs = Date.now() - 30 * 60_000
      const locUrl = `${FINTRAFFIC_LOCATIONS_URL}?from=${fromEpochMs}`

      const needMeta =
        forceRefresh ||
        !liveFintrafficMetaCache ||
        Date.now() - liveFintrafficMetaCache.fetchedAt >= 15 * 60_000
      const needPortCalls =
        forceRefresh ||
        !liveFintrafficPortCallsCache ||
        Date.now() - liveFintrafficPortCallsCache.fetchedAt >= 5 * 60_000

      try {
        const [locRes, metaMap, portCalls] = await Promise.all([
          nativeFetch(locUrl, { headers: ftHeaders }),
          needMeta
            ? nativeFetch(FINTRAFFIC_VESSELS_URL, { headers: ftHeaders })
                .then((res) => (res.ok ? res.json() : null))
                .then((raw) => {
                  const built = buildVesselMetaMap(raw)
                  if (built.size > 0) {
                    liveFintrafficMetaCache = { fetchedAt: Date.now(), meta: built }
                    return built
                  }
                  return liveFintrafficMetaCache?.meta ?? new Map<string, Record<string, unknown>>()
                })
                .catch(
                  () => liveFintrafficMetaCache?.meta ?? new Map<string, Record<string, unknown>>(),
                )
            : Promise.resolve(liveFintrafficMetaCache!.meta),
          needPortCalls
            ? nativeFetch(FINTRAFFIC_PORT_CALLS_URL, { headers: ftHeaders })
                .then((res) => (res.ok ? res.json() : null))
                .then((raw) => {
                  const parsed = parseFintrafficPortCalls(raw)
                  if (parsed.total > 0) {
                    liveFintrafficPortCallsCache = { fetchedAt: Date.now(), data: parsed }
                    return parsed
                  }
                  return liveFintrafficPortCallsCache?.data ?? { total: 0, records: [] }
                })
                .catch(() => liveFintrafficPortCallsCache?.data ?? { total: 0, records: [] })
            : Promise.resolve(liveFintrafficPortCallsCache!.data),
        ])

        if (locRes.ok) {
          const locRaw = (await locRes.json()) as unknown
          const full = parseFintrafficLocationsPayload(
            locRaw,
            metaMap,
            portCalls,
            new Date().toISOString(),
            1000,
          )
          if (full) {
            liveFintrafficCache = { fetchedAt: Date.now(), payload: full }
            return sliceCached(liveFintrafficCache, false)
          }
        }
      } catch {
        // Fall through to valid bounded cache or official build snapshot
      }

      if (liveFintrafficCache && Date.now() - liveFintrafficCache.fetchedAt <= 15 * 60_000) {
        return sliceCached(liveFintrafficCache, true)
      }
      const snap = await loadSnapshot('fintraffic.json')
      if (!snap) return null
      const cachedSnap = enrichCachedSnapshot(snap) as FintrafficAisResponse
      const sliced = Array.isArray(cachedSnap.vessels)
        ? cachedSnap.vessels.slice(0, boundedLimit)
        : []
      return {
        ...cachedSnap,
        returned_vessels: sliced.length,
        vessels: sliced,
      }
    }

    if (!forceRefresh && fintrafficInflight) {
      return fintrafficInflight
    }
    const task = runLiveFetch().finally(() => {
      if (fintrafficInflight === task) fintrafficInflight = null
    })
    fintrafficInflight = task
    return task
  }

  const getLiveAurora = async (forceRefresh: boolean): Promise<AuroraSnapshotResponse | null> => {
    const nowMs = Date.now()
    if (!forceRefresh && liveAuroraCache && nowMs - liveAuroraCache.fetchedAt < 10 * 60_000) {
      return liveAuroraCache.payload
    }
    try {
      const [auroraRes, kpRes] = await Promise.all([
        nativeFetch(NOAA_AURORA_URL, { headers: { Accept: 'application/json' } }),
        nativeFetch(NOAA_KP_URL, { headers: { Accept: 'application/json' } }).catch(() => null),
      ])
      if (auroraRes.ok) {
        const auroraRaw = (await auroraRes.json()) as unknown
        const kpRaw = kpRes && kpRes.ok ? ((await kpRes.json()) as unknown) : null
        const parsed = parseNoaaAuroraPayload(auroraRaw, kpRaw, new Date().toISOString())
        if (parsed) {
          liveAuroraCache = { fetchedAt: Date.now(), payload: parsed }
          return parsed
        }
      }
    } catch {
      // Fallback to build-time CACHED official NOAA snapshot
    }
    const snap = await loadSnapshot('aurora.json')
    return snap ? (enrichCachedSnapshot(snap) as AuroraSnapshotResponse) : null
  }

  const handleApiRequest = async (url: URL, method: string): Promise<Response | null> => {
    const path = url.pathname

    if (path === '/system/status') {
      const manifest = (await loadSnapshot('manifest.json')) as PagesManifest | null
      const nowIso = new Date().toISOString()
      const builtAt = manifest?.built_at ?? nowIso
      const age = computeAgeSec(builtAt)
      return jsonResponse({
        service: 'oceanscope-api',
        version: '0.1.0-pages',
        overall_state: 'DEGRADED',
        checked_at: nowIso,
        database: {
          state: 'OFFLINE',
          detail: 'GitHub Pages static showcase mode (no PostGIS backend attached).',
        },
        redis: {
          state: 'OFFLINE',
          detail: 'GitHub Pages static showcase mode (no Redis backend attached).',
        },
        providers: [
          {
            slug: 'usgs-earthquakes',
            display_name: 'USGS Earthquake GeoJSON',
            state: 'LIVE',
            availability: 'AVAILABLE',
            cache_age_seconds: 0,
            freshness: {
              age_seconds: 0,
              live_ttl_seconds: 300,
              delayed_ttl_seconds: 1800,
              cache_ttl_seconds: 86400,
            },
            source_published_at: nowIso,
            source_retrieved_at: nowIso,
            latest_run: null,
          },
          {
            slug: 'unece-unlocode',
            display_name: 'UNECE UN/LOCODE (公开港口静态快照)',
            state: manifest?.sources?.['unece-unlocode']?.state === 'CACHED' ? 'CACHED' : 'OFFLINE',
            availability:
              manifest?.sources?.['unece-unlocode']?.state === 'CACHED'
                ? 'AVAILABLE'
                : 'DATA UNAVAILABLE',
            cache_age_seconds: age,
            freshness: {
              age_seconds: age,
              live_ttl_seconds: 86400,
              delayed_ttl_seconds: 604800,
              cache_ttl_seconds: 2592000,
            },
            source_published_at: builtAt,
            source_retrieved_at: builtAt,
            latest_run: null,
          },
          {
            slug: 'open-meteo-marine',
            display_name: 'Open-Meteo Marine & Atmospheric (MODEL DATA)',
            state: 'LIVE',
            availability: 'AVAILABLE',
            cache_age_seconds: 0,
            freshness: {
              age_seconds: 0,
              live_ttl_seconds: 900,
              delayed_ttl_seconds: 3600,
              cache_ttl_seconds: 86400,
            },
            source_published_at: nowIso,
            source_retrieved_at: nowIso,
            latest_run: null,
          },
          {
            slug: 'fintraffic-live-ais',
            display_name: 'Fintraffic Digitraffic AIS (Live CORS)',
            state: liveFintrafficCache ? 'LIVE' : 'CACHED',
            availability: 'AVAILABLE',
            cache_age_seconds: liveFintrafficCache ? 0 : age,
            freshness: {
              age_seconds: liveFintrafficCache ? 0 : age,
              live_ttl_seconds: 60,
              delayed_ttl_seconds: 900,
              cache_ttl_seconds: 86400,
            },
            source_published_at: liveFintrafficCache?.payload.data_updated_at ?? builtAt,
            source_retrieved_at: liveFintrafficCache?.payload.retrieved_at ?? builtAt,
            latest_run: null,
          },
        ],
      })
    }

    if (path === '/data/sources') {
      const manifest = (await loadSnapshot('manifest.json')) as PagesManifest | null
      const nowIso = new Date().toISOString()
      const builtAt = manifest?.built_at ?? nowIso
      const age = computeAgeSec(builtAt)
      return jsonResponse({
        generated_at: nowIso,
        sources: [
          {
            slug: 'usgs-earthquakes',
            display_name: 'USGS Earthquake GeoJSON (Live CORS)',
            official_url: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php',
            terms_url:
              'https://www.usgs.gov/information-policies-and-instructions/acknowledging-or-crediting-usgs',
            attribution_text: 'U.S. Geological Survey (USGS) Earthquake Hazards Program',
            license_identifier: 'Public-Domain',
            redistribution_status: 'allowed',
            state: 'LIVE',
            availability: 'AVAILABLE',
            has_usable_data: true,
            cache_age_seconds: 0,
            freshness: {
              age_seconds: 0,
              live_ttl_seconds: 300,
              delayed_ttl_seconds: 1800,
              cache_ttl_seconds: 86400,
            },
            latest_run: null,
            latest_usable_run: null,
            latest_version: null,
            quality_issues: [],
          },
          {
            slug: 'unece-unlocode',
            display_name: 'UNECE UN/LOCODE Public Ports',
            official_url: 'https://unlocode.unece.org/publications/',
            terms_url: 'https://unlocode.unece.org/directory/',
            attribution_text: 'United Nations Economic Commission for Europe (UNECE) UN/LOCODE',
            license_identifier: 'CC-BY-4.0',
            redistribution_status: 'allowed',
            state: manifest?.sources?.['unece-unlocode']?.state === 'CACHED' ? 'CACHED' : 'OFFLINE',
            availability:
              manifest?.sources?.['unece-unlocode']?.state === 'CACHED'
                ? 'AVAILABLE'
                : 'DATA UNAVAILABLE',
            has_usable_data: manifest?.sources?.['unece-unlocode']?.state === 'CACHED',
            cache_age_seconds: age,
            freshness: {
              age_seconds: age,
              live_ttl_seconds: 86400,
              delayed_ttl_seconds: 604800,
              cache_ttl_seconds: 2592000,
            },
            latest_run: null,
            latest_usable_run: null,
            latest_version: null,
            quality_issues: [],
          },
          {
            slug: 'open-meteo-marine',
            display_name: 'Open-Meteo Marine & Atmospheric API (MODEL DATA)',
            official_url: 'https://open-meteo.com/en/docs/marine-weather-api',
            terms_url: 'https://open-meteo.com/en/terms',
            attribution_text: 'Open-Meteo Marine & Atmospheric Forecast API (CC BY 4.0)',
            license_identifier: 'CC-BY-4.0',
            redistribution_status: 'allowed',
            state: 'LIVE',
            availability: 'AVAILABLE',
            has_usable_data: true,
            cache_age_seconds: 0,
            freshness: {
              age_seconds: 0,
              live_ttl_seconds: 900,
              delayed_ttl_seconds: 3600,
              cache_ttl_seconds: 86400,
            },
            latest_run: null,
            latest_usable_run: null,
            latest_version: null,
            quality_issues: [],
          },
        ],
      })
    }

    if (path === '/ports/summary') {
      const summary = await loadSnapshot('ports-summary.json')
      return summary ? jsonResponse(summary) : jsonResponse({ detail: 'DATA UNAVAILABLE' }, 503)
    }

    if (path === '/ports') {
      const data = (await loadSnapshot('ports-public.json')) as CompactPortsFile | null
      if (!data) return jsonResponse({ detail: 'DATA UNAVAILABLE' }, 503)
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const country = (url.searchParams.get('country_code') ?? '').trim().toUpperCase()
      const minLon = parseOptionalNumber(url.searchParams.get('min_longitude'))
      const minLat = parseOptionalNumber(url.searchParams.get('min_latitude'))
      const maxLon = parseOptionalNumber(url.searchParams.get('max_longitude'))
      const maxLat = parseOptionalNumber(url.searchParams.get('max_latitude'))
      const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') ?? 100) || 100))

      const age = computeAgeSec(data.provenance.retrieved_at)
      const provenance: RecordProvenance = {
        ...data.provenance,
        source_state: 'CACHED',
        cache_age_seconds: age,
      }

      const matched: PortRecord[] = []
      let total = 0
      for (const row of data.rows) {
        const [id, locode, name, cc, lon, lat, funcCode, srcStatus, updated] = row
        if (country && cc !== country) continue
        if (q && !name.toLowerCase().includes(q) && !locode.toLowerCase().includes(q)) continue
        if (!inBbox(lon, lat, minLon, minLat, maxLon, maxLat)) continue
        total += 1
        if (matched.length < limit) {
          matched.push({
            id,
            source_record_id: locode,
            record_type: 'unlocode',
            name,
            country_code: cc,
            un_locode: locode,
            longitude: lon,
            latitude: lat,
            coordinate_accuracy: 'unlocode-minute',
            function_code: funcCode,
            source_status: srcStatus,
            source_updated_value: updated,
            quality_flags: [],
            provenance,
          })
        }
      }
      return jsonResponse({ total, limit, offset: 0, records: matched })
    }

    if (path === '/earthquakes') {
      const all = await getEarthquakes(false)
      const minLon = parseOptionalNumber(url.searchParams.get('min_longitude'))
      const minLat = parseOptionalNumber(url.searchParams.get('min_latitude'))
      const maxLon = parseOptionalNumber(url.searchParams.get('max_longitude'))
      const maxLat = parseOptionalNumber(url.searchParams.get('max_latitude'))
      const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') ?? 100) || 100))
      const filtered = all.filter((rec) =>
        inBbox(rec.longitude, rec.latitude, minLon, minLat, maxLon, maxLat),
      )
      return jsonResponse({
        total: filtered.length,
        limit,
        offset: 0,
        records: filtered.slice(0, limit),
      })
    }

    if (path === '/data/refresh/earthquakes' && method === 'POST') {
      const fresh = await getEarthquakes(true)
      return jsonResponse({
        generated_at: new Date().toISOString(),
        feed: url.searchParams.get('feed') === 'hour' ? 'hour' : 'day',
        data_version: 'live-cors-usgs',
        ingestion_run_id: 'browser-live-refresh',
        status: 'succeeded',
        records_received: fresh.length,
        records_accepted: fresh.length,
        records_rejected: 0,
        inserted: fresh.length,
        updated: 0,
        unchanged: 0,
        stale_revisions: 0,
        artifact_reference: 'browser-cors-live',
      })
    }

    if (path === '/ocean/point') {
      const lat = parseOptionalNumber(url.searchParams.get('latitude'))
      const lon = parseOptionalNumber(url.searchParams.get('longitude'))
      if (lat === null || lon === null) return jsonResponse({ detail: 'Invalid coordinates' }, 422)
      const pw = await getLivePointWeather(lat, lon)
      return pw ? jsonResponse(pw) : jsonResponse({ detail: 'DATA UNAVAILABLE' }, 503)
    }

    if (path === '/ocean/forecast') {
      const lat = parseOptionalNumber(url.searchParams.get('latitude'))
      const lon = parseOptionalNumber(url.searchParams.get('longitude'))
      if (lat === null || lon === null) return jsonResponse({ total: 0, records: [] })
      const pw = await getLivePointWeather(lat, lon)
      if (!pw || pw.marine_coverage !== 'COVERED') {
        return jsonResponse({
          generated_at: new Date().toISOString(),
          coverage: 'NO COVERAGE',
          warning: 'No marine model grid cell at requested coordinate.',
          total: 0,
          limit: 24,
          offset: 0,
          records: [],
        })
      }
      const records = pw.hours.map((hr, idx) => ({
        id: `om-live-${idx}`,
        requested_latitude: pw.requested_latitude,
        requested_longitude: pw.requested_longitude,
        grid_latitude: pw.grid_latitude ?? pw.requested_latitude,
        grid_longitude: pw.grid_longitude ?? pw.requested_longitude,
        valid_at: hr.valid_at,
        model: 'open-meteo-marine',
        wave_height_m: hr.wave_height_m,
        wave_direction_deg: hr.wave_direction_deg,
        wave_period_s: hr.wave_period_s,
        sea_surface_temperature_c: hr.sea_surface_temperature_c,
        ocean_current_velocity_kmh: hr.ocean_current_velocity_kmh,
        ocean_current_direction_deg: hr.ocean_current_direction_deg,
        sea_level_height_msl_m: null,
        units: {
          wave_height_m: 'm',
          sea_surface_temperature_c: '°C',
          ocean_current_velocity_kmh: 'km/h',
        },
        quality_flags: [],
        provenance: {
          source_slug: 'open-meteo-marine',
          source_display_name: 'Open-Meteo Marine API (Live CORS)',
          source_url: pw.source_urls[1] ?? 'https://marine-api.open-meteo.com/v1/marine',
          attribution_text: pw.attribution_text,
          data_version: 'live-cors',
          schema_version: 'open-meteo-marine-v1',
          published_at: pw.retrieved_at,
          retrieved_at: pw.retrieved_at,
          ingested_at: pw.retrieved_at,
          normalized_at: pw.retrieved_at,
          source_state: 'LIVE',
          cache_age_seconds: 0,
        },
      }))
      return jsonResponse({
        generated_at: pw.generated_at,
        coverage: 'COVERED',
        warning: pw.warning,
        total: records.length,
        limit: 24,
        offset: 0,
        records,
      })
    }

    if (path === '/hazards/eonet') {
      const payload = await getLiveEonet(url.searchParams.get('refresh') === 'true')
      return payload ? jsonResponse(payload) : jsonResponse({ detail: 'DATA UNAVAILABLE' }, 503)
    }

    if (path === '/ais/fintraffic') {
      const refresh = url.searchParams.get('refresh') === 'true'
      const limit = Number(url.searchParams.get('limit') ?? 400) || 400
      const payload = await getLiveFintrafficAis(refresh, limit)
      return payload ? jsonResponse(payload) : jsonResponse({ detail: 'DATA UNAVAILABLE' }, 503)
    }

    if (path === '/space/aurora') {
      const payload = await getLiveAurora(url.searchParams.get('refresh') === 'true')
      return payload ? jsonResponse(payload) : jsonResponse({ detail: 'DATA UNAVAILABLE' }, 503)
    }

    if (path === '/ocean/route-plan') {
      return jsonResponse(buildGreatCircleRoute(url.searchParams))
    }

    const staticMap: Record<string, string> = {
      '/ocean/weather-field': 'weather-field.json',
      '/ocean/global-grid': 'global-grid.json',
      '/ocean/maritime-corridors': 'maritime-corridors.json',
      '/ocean/submarine-cables': 'submarine-cables.json',
      '/ocean/buoys': 'buoys.json',
      '/hazards/gdacs': 'gdacs.json',
      '/space/satellites': 'satellites.json',
      '/ais/voyages': 'voyages.json',
      '/aviation/flights': 'flights.json',
    }

    const mappedFile = staticMap[path]
    if (mappedFile) {
      const snap = await loadSnapshot(mappedFile)
      return snap
        ? jsonResponse(enrichCachedSnapshot(snap))
        : jsonResponse({ detail: 'DATA UNAVAILABLE' }, 503)
    }

    // Backend-only routes honestly report unavailable/empty in static showcase mode
    if (
      path.startsWith('/history/') ||
      path.startsWith('/risk/') ||
      path.startsWith('/intelligence/') ||
      path.startsWith('/ops/') ||
      path === '/data/runs' ||
      path === '/space/passes'
    ) {
      if (path === '/risk/geofences') return jsonResponse({ geofences: [] })
      if (path === '/risk/rules') return jsonResponse({ rules: [] })
      if (path === '/intelligence/presets') return jsonResponse({ presets: [] })
      if (path === '/data/runs') {
        return jsonResponse({
          schema_version: 'diagnostics-v1',
          generated_at: new Date().toISOString(),
          limit: 25,
          source_slug: null,
          status_filter: null,
          total_matching: 0,
          truncated: false,
          runs: [],
        })
      }
      return jsonResponse(
        {
          detail:
            'GitHub Pages 静态公开展示模式未挂载 PostGIS/FastAPI 后端，该分析/管理接口仅在完整部署模式可用。',
        },
        503,
      )
    }

    return null
  }

  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    try {
      const parsed = new URL(rawUrl, window.location.origin)
      const isSameOrigin = parsed.origin === window.location.origin
      if (
        isSameOrigin &&
        !parsed.pathname.includes('/assets/') &&
        !parsed.pathname.includes('/pages-data/')
      ) {
        const method = (
          init?.method ?? (input instanceof Request ? input.method : 'GET')
        ).toUpperCase()
        return handleApiRequest(parsed, method).then((intercepted) =>
          intercepted !== null ? intercepted : nativeFetch(input, init),
        )
      }
    } catch {
      // fall through to nativeFetch
    }
    return nativeFetch(input, init)
  }
}
