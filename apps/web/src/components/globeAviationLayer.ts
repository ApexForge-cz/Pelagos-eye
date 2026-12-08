// Strictly isolated 3D aviation layer renderer (separate from maritime modules per AGENTS.md #13).
import {
  BufferGeometry,
  CanvasTexture,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three'

import type { LiveAircraftRecord } from '../api/aviation'

export interface FlightArcPulse {
  dot: Mesh
  pts: Vector3[]
  phase: number
  speed: number
}

const EARTH_RADIUS = 1

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180
}

function lonLatToVec(lon: number, lat: number, radius: number): Vector3 {
  const lonRad = degToRad(lon)
  const latRad = degToRad(lat)
  const latRadius = Math.cos(latRad) * radius
  return new Vector3(
    latRadius * Math.sin(lonRad),
    Math.sin(latRad) * radius,
    latRadius * Math.cos(lonRad),
  )
}

function buildGreatCircleArcPoints(
  oLon: number,
  oLat: number,
  dLon: number,
  dLat: number,
  segments = 44,
): Vector3[] {
  const startUnit = lonLatToVec(oLon, oLat, 1).normalize()
  const endUnit = lonLatToVec(dLon, dLat, 1).normalize()
  const dot = Math.max(-1, Math.min(1, startUnit.dot(endUnit)))
  const omega = Math.acos(dot)
  const sinOmega = Math.sin(omega)
  const maxLift = Math.min(0.16, Math.max(0.032, omega * 0.085))
  const pts: Vector3[] = []
  let orthoTangent: Vector3 | null = null
  if (Math.PI - omega < 1e-4) {
    const ref = Math.abs(startUnit.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
    orthoTangent = new Vector3().crossVectors(startUnit, ref).normalize()
  }

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments
    let dir: Vector3
    if (omega < 1e-4) {
      dir = startUnit.clone().lerp(endUnit, t).normalize()
    } else if (orthoTangent) {
      const angle = t * omega
      dir = startUnit
        .clone()
        .multiplyScalar(Math.cos(angle))
        .addScaledVector(orthoTangent, Math.sin(angle))
        .normalize()
    } else {
      const w0 = Math.sin((1 - t) * omega) / sinOmega
      const w1 = Math.sin(t * omega) / sinOmega
      dir = startUnit.clone().multiplyScalar(w0).addScaledVector(endUnit, w1).normalize()
    }
    const lift = Math.sin(Math.PI * t) * maxLift
    pts.push(dir.multiplyScalar(EARTH_RADIUS * (1.016 + lift)))
  }
  return pts
}

function createFlightGlowTexture(hex: string): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 48
  canvas.height = 48
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const grad = ctx.createRadialGradient(24, 24, 2, 24, 24, 22)
    grad.addColorStop(0, '#ffffff')
    grad.addColorStop(0.28, hex)
    grad.addColorStop(0.65, `${hex}44`)
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 48, 48)
  }
  return new CanvasTexture(canvas)
}

export function buildAviationFlightsGroup(
  flights: LiveAircraftRecord[],
  visible: boolean,
): { group: Group; pulses: FlightArcPulse[] } {
  const group = new Group()
  group.name = 'aviation-live-flights'
  group.visible = visible
  const pulses: FlightArcPulse[] = []

  if (!visible || flights.length === 0) {
    return { group, pulses }
  }

  const skyGlow = createFlightGlowTexture('#38bdf8')
  const aircraftGeo = new SphereGeometry(0.0068, 8, 6)
  let routeArcMat: LineBasicMaterial | null = null
  let headingMat: LineBasicMaterial | null = null
  let airportGeo: SphereGeometry | null = null
  let airportMat: MeshBasicMaterial | null = null
  let aircraftRoutedMat: MeshBasicMaterial | null = null
  let aircraftUnroutedMat: MeshBasicMaterial | null = null
  let pulseGeo: SphereGeometry | null = null
  let pulseMat: MeshBasicMaterial | null = null

  const seenAirports = new Set<string>()
  let pulseIdx = 0

  for (const flight of flights.slice(0, 120)) {
    const altFrac = Math.min(1, Math.max(0, (flight.altitude_ft ?? 30000) / 45000))
    const acRadius = EARTH_RADIUS * (1.02 + altFrac * 0.026)
    const acPos = lonLatToVec(flight.longitude, flight.latitude, acRadius)

    const marker = new Group()
    marker.position.copy(acPos)
    marker.userData.flight = flight

    let dotMat: MeshBasicMaterial
    if (flight.route) {
      aircraftRoutedMat ??= new MeshBasicMaterial({ color: 0xe0f2fe, toneMapped: false })
      dotMat = aircraftRoutedMat
    } else {
      aircraftUnroutedMat ??= new MeshBasicMaterial({ color: 0x38bdf8, toneMapped: false })
      dotMat = aircraftUnroutedMat
    }
    const dot = new Mesh(aircraftGeo, dotMat)
    dot.userData.flight = flight
    marker.add(dot)

    const halo = new Sprite(
      new SpriteMaterial({
        map: skyGlow,
        transparent: true,
        depthWrite: false,
        opacity: flight.route ? 0.72 : 0.42,
      }),
    )
    halo.scale.setScalar(flight.route ? 0.036 : 0.026)
    halo.userData.flight = flight
    marker.add(halo)
    group.add(marker)

    // Real ADS-B heading vector tick
    if (flight.track_deg !== null) {
      headingMat ??= new LineBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      })
      const normal = acPos.clone().normalize()
      const ref = Math.abs(normal.y) < 0.95 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
      const east = new Vector3().crossVectors(ref, normal).normalize()
      const north = new Vector3().crossVectors(normal, east).normalize()
      const rad = degToRad(flight.track_deg)
      const dir = north
        .clone()
        .multiplyScalar(Math.cos(rad))
        .addScaledVector(east, Math.sin(rad))
        .normalize()
      const tickTip = acPos.clone().addScaledVector(dir, 0.032).normalize().multiplyScalar(acRadius)
      const tick = new Line(new BufferGeometry().setFromPoints([acPos, tickTip]), headingMat)
      tick.userData.flight = flight
      group.add(tick)
    }

    // Verified adsbdb.com origin -> destination 3D great-circle route arc (never fabricated)
    if (flight.route) {
      routeArcMat ??= new LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      })
      const arcPts = buildGreatCircleArcPoints(
        flight.route.origin_longitude,
        flight.route.origin_latitude,
        flight.route.destination_longitude,
        flight.route.destination_latitude,
        44,
      )
      const arcLine = new Line(new BufferGeometry().setFromPoints(arcPts), routeArcMat)
      arcLine.userData.flight = flight
      group.add(arcLine)

      const endpoints: Array<[string, number, number]> = [
        [
          flight.route.origin_iata ?? flight.route.origin_icao ?? flight.route.origin_name,
          flight.route.origin_longitude,
          flight.route.origin_latitude,
        ],
        [
          flight.route.destination_iata ??
            flight.route.destination_icao ??
            flight.route.destination_name,
          flight.route.destination_longitude,
          flight.route.destination_latitude,
        ],
      ]
      for (const [key, lon, lat] of endpoints) {
        if (seenAirports.has(key)) continue
        seenAirports.add(key)
        airportGeo ??= new SphereGeometry(0.0055, 8, 6)
        airportMat ??= new MeshBasicMaterial({ color: 0xfbbf24, toneMapped: false })
        const apDot = new Mesh(airportGeo, airportMat)
        apDot.position.copy(lonLatToVec(lon, lat, EARTH_RADIUS * 1.016))
        apDot.userData.flight = flight
        group.add(apDot)
      }

      if (pulses.length < 36) {
        pulseGeo ??= new SphereGeometry(0.0055, 8, 6)
        pulseMat ??= new MeshBasicMaterial({ color: 0x7dd3fc, toneMapped: false })
        const pulseDot = new Mesh(pulseGeo, pulseMat)
        pulseDot.position.copy(arcPts[0]!)
        pulseDot.userData.flight = flight
        group.add(pulseDot)
        pulses.push({
          dot: pulseDot,
          pts: arcPts,
          phase: (pulseIdx * 0.17) % 1,
          speed: 0.08 + (pulseIdx % 5) * 0.014,
        })
        pulseIdx += 1
      }
    }
  }

  return { group, pulses }
}
