/**
 * Pure, dependency-free browser parsers for official CORS-enabled real-time feeds
 * (Fintraffic Digitraffic Marine AIS & NOAA SWPC OVATION Prime Aurora).
 *
 * Strictly adheres to OceanScope data rules:
 * - Zero fabricated or interpolated records.
 * - Preserves full official attribution, coverage, warnings, and timestamps.
 * - Matches backend canonical API contracts 1:1.
 */

import type { AuroraPoint, AuroraSnapshotResponse } from '../api/earthLive'
import type {
  FintrafficAisResponse,
  FintrafficPortCall,
  FintrafficVessel,
} from '../api/maritimeLive'

export const FINTRAFFIC_LOCATIONS_URL = 'https://meri.digitraffic.fi/api/ais/v1/locations'
export const FINTRAFFIC_VESSELS_URL = 'https://meri.digitraffic.fi/api/ais/v1/vessels'
export const FINTRAFFIC_PORT_CALLS_URL = 'https://meri.digitraffic.fi/api/port-call/v1/port-calls'
export const FINTRAFFIC_USER_HEADER = 'OceanScope/1.0 (https://github.com/ApexForge-cz/Pelagos-eye)'

export const NOAA_AURORA_URL = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json'
export const NOAA_KP_URL = 'https://services.swpc.noaa.gov/json/planetary_k_index_1m.json'

const MAX_PORT_CALLS = 40
const MAX_AURORA_POINTS = 1400

const NAV_STATUS_LABELS: Record<number, string> = {
  0: 'Under way using engine',
  1: 'At anchor',
  2: 'Not under command',
  3: 'Restricted manoeuvrability',
  4: 'Constrained by draught',
  5: 'Moored',
  6: 'Aground',
  7: 'Engaged in fishing',
  8: 'Under way sailing',
  15: 'Not defined',
}

const SHIP_TYPE_LABELS: Record<number, string> = {
  30: 'Fishing',
  31: 'Towing',
  32: 'Towing (large)',
  33: 'Dredging / underwater ops',
  35: 'Military ops',
  36: 'Sailing',
  37: 'Pleasure craft',
  50: 'Pilot vessel',
  51: 'Search & rescue',
  52: 'Tug',
  53: 'Port tender',
  55: 'Law enforcement',
}

function describeShipType(code: number | null): string | null {
  if (code === null) return null
  const exact = SHIP_TYPE_LABELS[code]
  if (exact !== undefined) return exact
  if (code >= 60 && code <= 69) return 'Passenger / Ferry'
  if (code >= 70 && code <= 79) return 'Cargo'
  if (code >= 80 && code <= 89) return 'Tanker'
  if (code >= 40 && code <= 49) return 'High-speed craft'
  if (code >= 90 && code <= 99) return 'Other vessel'
  return `Type ${code}`
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value
}

function asRoundedInt(value: unknown): number | null {
  const num = asFiniteNumber(value)
  return num === null ? null : Math.round(num)
}

function cleanString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function asPrimitiveString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return null
}

function parseEpochMsIso(value: unknown): string | null {
  const num = asFiniteNumber(value)
  if (num === null || num <= 0) return null
  const d = new Date(num)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export function buildVesselMetaMap(vesselsRaw: unknown): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>()
  if (!Array.isArray(vesselsRaw)) return map
  for (const item of vesselsRaw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const mmsi = asPrimitiveString(rec.mmsi)
    if (mmsi === null) continue
    map.set(mmsi, rec)
  }
  return map
}

export function parseFintrafficPortCalls(portCallsRaw: unknown): {
  total: number
  records: FintrafficPortCall[]
} {
  if (!portCallsRaw || typeof portCallsRaw !== 'object' || Array.isArray(portCallsRaw)) {
    return { total: 0, records: [] }
  }
  const rawCalls = (portCallsRaw as { portCalls?: unknown }).portCalls
  if (!Array.isArray(rawCalls)) return { total: 0, records: [] }

  const parsed: FintrafficPortCall[] = []
  for (const item of rawCalls) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const portCallId = asRoundedInt(rec.portCallId)
    const portToVisit = cleanString(rec.portToVisit)
    const vesselName = cleanString(rec.vesselName)
    if (portCallId === null || portToVisit === null || vesselName === null) continue
    const mmsiNum = asRoundedInt(rec.mmsi)
    parsed.push({
      port_call_id: portCallId,
      mmsi: mmsiNum !== null && mmsiNum > 0 ? String(mmsiNum) : null,
      imo: asRoundedInt(rec.imoLloyds),
      vessel_name: vesselName,
      nationality: cleanString(rec.nationality),
      port_to_visit: portToVisit,
      prev_port: cleanString(rec.prevPort),
      next_port: cleanString(rec.nextPort),
      port_call_timestamp: cleanString(rec.portCallTimestamp),
      arrival_with_cargo: typeof rec.arrivalWithCargo === 'boolean' ? rec.arrivalWithCargo : null,
    })
  }
  parsed.sort((a, b) => (b.port_call_timestamp ?? '').localeCompare(a.port_call_timestamp ?? ''))
  return { total: parsed.length, records: parsed.slice(0, MAX_PORT_CALLS) }
}

export function parseFintrafficLocationsPayload(
  locPayload: unknown,
  metaMap: Map<string, Record<string, unknown>>,
  portCalls: { total: number; records: FintrafficPortCall[] },
  nowIso: string,
  limit = 400,
): FintrafficAisResponse | null {
  if (!locPayload || typeof locPayload !== 'object' || Array.isArray(locPayload)) return null
  const payloadObj = locPayload as { dataUpdatedTime?: unknown; features?: unknown }
  if (!Array.isArray(payloadObj.features)) return null

  const boundedLimit = Math.max(1, Math.min(1000, Math.round(limit)))
  const vesselsByMmsi = new Map<string, { vessel: FintrafficVessel; tsMs: number }>()

  for (const feat of payloadObj.features) {
    if (!feat || typeof feat !== 'object' || Array.isArray(feat)) continue
    const f = feat as {
      mmsi?: unknown
      geometry?: { coordinates?: unknown }
      properties?: Record<string, unknown>
    }
    const coords = f.geometry?.coordinates
    const props = f.properties
    if (!Array.isArray(coords) || coords.length < 2 || !props || typeof props !== 'object') {
      continue
    }
    const lon = asFiniteNumber(coords[0])
    const lat = asFiniteNumber(coords[1])
    if (lon === null || lat === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      continue
    }
    const mmsi = asPrimitiveString(props.mmsi ?? f.mmsi)
    if (mmsi === null) continue

    const tsMs = asFiniteNumber(props.timestampExternal) ?? 0
    const existing = vesselsByMmsi.get(mmsi)
    if (existing && existing.tsMs > 0 && (tsMs <= 0 || tsMs <= existing.tsMs)) {
      continue
    }

    const meta = metaMap.get(mmsi)
    const shipTypeCode = asRoundedInt(meta?.shipType)
    const navCode = asRoundedInt(props.navStat)
    let heading = asRoundedInt(props.heading)
    if (heading !== null && (heading < 0 || heading > 359)) heading = null
    let sog = asFiniteNumber(props.sog)
    if (sog !== null && (sog < 0 || sog >= 102.25)) sog = null
    let cog = asFiniteNumber(props.cog)
    if (cog !== null && (cog < 0 || cog >= 360)) cog = null
    const draughtDm = asFiniteNumber(meta?.draught)
    const draughtM =
      draughtDm !== null && draughtDm > 0 ? Math.round((draughtDm / 10) * 10) / 10 : null

    vesselsByMmsi.set(mmsi, {
      tsMs,
      vessel: {
        mmsi,
        name: cleanString(meta?.name),
        imo: asRoundedInt(meta?.imo),
        call_sign: cleanString(meta?.callSign),
        ship_type_code: shipTypeCode,
        ship_type_label: describeShipType(shipTypeCode),
        destination: cleanString(meta?.destination),
        draught_m: draughtM,
        latitude: Number(lat.toFixed(5)),
        longitude: Number(lon.toFixed(5)),
        sog_kn: sog,
        cog_deg: cog,
        heading_deg: heading,
        nav_status_code: navCode,
        nav_status_label: navCode !== null ? (NAV_STATUS_LABELS[navCode] ?? null) : null,
        position_timestamp: parseEpochMsIso(props.timestampExternal),
      },
    })
  }

  const allVessels = Array.from(vesselsByMmsi.values(), (entry) => entry.vessel)
  allVessels.sort((a, b) => {
    const aMoving = (a.sog_kn ?? 0) > 0.3 ? 1 : 0
    const bMoving = (b.sog_kn ?? 0) > 0.3 ? 1 : 0
    if (aMoving !== bMoving) return bMoving - aMoving
    const aNamed = a.name !== null ? 1 : 0
    const bNamed = b.name !== null ? 1 : 0
    if (aNamed !== bNamed) return bNamed - aNamed
    return (b.sog_kn ?? 0) - (a.sog_kn ?? 0)
  })

  const sliced = allVessels.slice(0, boundedLimit)
  return {
    generated_at: nowIso,
    retrieved_at: nowIso,
    data_updated_at: cleanString(payloadObj.dataUpdatedTime),
    source_state: 'LIVE',
    cache_age_seconds: 0,
    attribution_text:
      'Traffic Management Finland / Fintraffic Digitraffic Marine API (meri.digitraffic.fi), CC BY 4.0',
    coverage:
      'Finnish waters, Gulf of Finland, Archipelago Sea, Gulf of Bothnia, and Baltic Sea AIS receiver network; NO COVERAGE outside regional Fintraffic receivers.',
    warning:
      'Regional open live AIS observations and declared port calls; AIS static identity fields are fallible observations and not for navigation or collision avoidance.',
    source_urls: [FINTRAFFIC_LOCATIONS_URL, FINTRAFFIC_VESSELS_URL, FINTRAFFIC_PORT_CALLS_URL],
    total_live_vessels: allVessels.length,
    returned_vessels: sliced.length,
    total_port_calls: portCalls.total,
    vessels: sliced,
    port_calls: portCalls.records,
  }
}

function kpToStormScale(kp: number | null): string {
  if (kp === null) return 'UNKNOWN'
  if (kp >= 9) return 'G5'
  if (kp >= 8) return 'G4'
  if (kp >= 7) return 'G3'
  if (kp >= 6) return 'G2'
  if (kp >= 5) return 'G1'
  return 'G0'
}

function uniformSample<T>(items: T[], target: number): T[] {
  const n = items.length
  if (n <= target || target < 2) return items.slice(0, target)
  const out: T[] = []
  for (let i = 0; i < target; i += 1) {
    const picked = items[Math.round((i * (n - 1)) / (target - 1))]
    if (picked !== undefined) out.push(picked)
  }
  return out
}

export function parseNoaaAuroraPayload(
  auroraRaw: unknown,
  kpRaw: unknown,
  nowIso: string,
): AuroraSnapshotResponse | null {
  if (!auroraRaw || typeof auroraRaw !== 'object' || Array.isArray(auroraRaw)) return null
  const rawObj = auroraRaw as Record<string, unknown>
  const coords = rawObj.coordinates
  if (!Array.isArray(coords)) return null

  const obsTime = asPrimitiveString(rawObj['Observation Time'])
  const fcTime = asPrimitiveString(rawObj['Forecast Time'])

  let northMax = 0
  let southMax = 0
  let filtered: AuroraPoint[] = []

  for (const item of coords) {
    if (!Array.isArray(item) || item.length < 3) continue
    const lonRaw = Number(item[0])
    const lat = Number(item[1])
    const probRaw = Number(item[2])
    if (!Number.isFinite(lonRaw) || !Number.isFinite(lat) || !Number.isFinite(probRaw)) continue
    if (lat < -90 || lat > 90 || lonRaw < -180 || lonRaw > 360) continue
    const prob = Math.max(0, Math.min(100, Math.round(probRaw)))
    if (prob < 6 || Math.abs(lat) < 42) continue
    const lon = lonRaw > 180 ? lonRaw - 360 : lonRaw
    if (lat >= 0 && prob > northMax) northMax = prob
    if (lat < 0 && prob > southMax) southMax = prob
    filtered.push({
      latitude: Number(lat.toFixed(2)),
      longitude: Number(lon.toFixed(2)),
      probability: prob,
    })
  }

  if (filtered.length > MAX_AURORA_POINTS) {
    filtered.sort((a, b) => a.latitude - b.latitude || a.longitude - b.longitude)
    const strong = filtered.filter((p) => p.probability >= 22)
    if (strong.length >= MAX_AURORA_POINTS) {
      filtered = uniformSample(strong, MAX_AURORA_POINTS)
    } else {
      const rest = filtered.filter((p) => p.probability < 22)
      filtered = [...strong, ...uniformSample(rest, MAX_AURORA_POINTS - strong.length)]
    }
  }

  let kpVal: number | null = null
  let kpTime: string | null = null
  if (Array.isArray(kpRaw)) {
    for (let i = kpRaw.length - 1; i >= 0; i -= 1) {
      const entry: unknown = kpRaw[i]
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const rec = entry as Record<string, unknown>
      const rawEst = rec.estimated_kp ?? rec.kp_index
      if (rawEst !== undefined && rawEst !== null) {
        const parsed = Number(rawEst)
        if (Number.isFinite(parsed)) {
          kpVal = Number(parsed.toFixed(2))
          kpTime = asPrimitiveString(rec.time_tag)
          break
        }
      }
    }
  }

  return {
    generated_at: nowIso,
    retrieved_at: nowIso,
    observation_time: obsTime,
    forecast_time: fcTime,
    content_label: 'MODEL DATA',
    source_state: 'LIVE',
    cache_age_seconds: 0,
    attribution_text:
      'NOAA Space Weather Prediction Center (SWPC) OVATION Prime Aurora & Planetary K-Index (services.swpc.noaa.gov, Public Domain)',
    warning:
      'MODEL DATA: Short-term OVATION Prime auroral precipitation forecast paired with real-time estimated Kp index; for situational awareness only, not for aviation/HF radio dispatch.',
    source_urls: [NOAA_AURORA_URL, NOAA_KP_URL],
    kp_index: kpVal,
    kp_observed_at: kpTime,
    storm_scale: kpToStormScale(kpVal),
    max_probability_north: northMax,
    max_probability_south: southMax,
    total_points: filtered.length,
    points: filtered,
  }
}
