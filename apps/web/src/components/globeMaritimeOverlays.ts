// Pure maritime 3D overlays: global ocean corridors, GDACS tropical cyclones/hazards,
// and official keyless Fintraffic Baltic/Finland live AIS vessels.
import {
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three'

import type {
  FintrafficVessel,
  GdacsHazardEvent,
  MaritimeCorridor,
  RealShipVoyage,
  SubmarineCable,
} from '../api/maritimeLive'

export interface CorridorPulse {
  dot: Mesh
  pts: Vector3[]
  phase: number
  speed: number
}

export interface CycloneVortex {
  spinner: Group
  axis: Vector3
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

function slerpOceanChain(
  waypoints: Array<{ latitude: number; longitude: number }>,
  radius: number,
  stepsPerLeg = 10,
): Vector3[] {
  const pts: Vector3[] = []
  for (let i = 0; i < waypoints.length - 1; i += 1) {
    const a = lonLatToVec(waypoints[i]!.longitude, waypoints[i]!.latitude, 1).normalize()
    const b = lonLatToVec(waypoints[i + 1]!.longitude, waypoints[i + 1]!.latitude, 1).normalize()
    const dot = Math.max(-1, Math.min(1, a.dot(b)))
    const omega = Math.acos(dot)
    const sinOmega = Math.sin(omega)
    let orthoTangent: Vector3 | null = null
    if (Math.PI - omega < 1e-4) {
      const ref = Math.abs(a.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
      orthoTangent = new Vector3().crossVectors(a, ref).normalize()
    }
    const startJ = i === 0 ? 0 : 1
    for (let j = startJ; j <= stepsPerLeg; j += 1) {
      const t = j / stepsPerLeg
      let dir: Vector3
      if (omega < 1e-4) {
        dir = a.clone().lerp(b, t).normalize()
      } else if (orthoTangent) {
        const angle = t * omega
        dir = a
          .clone()
          .multiplyScalar(Math.cos(angle))
          .addScaledVector(orthoTangent, Math.sin(angle))
          .normalize()
      } else {
        const w0 = Math.sin((1 - t) * omega) / sinOmega
        const w1 = Math.sin(t * omega) / sinOmega
        dir = a.clone().multiplyScalar(w0).addScaledVector(b, w1).normalize()
      }
      pts.push(dir.multiplyScalar(radius))
    }
  }
  return pts
}

function createSoftGlow(hex: string): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 48
  canvas.height = 48
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const grad = ctx.createRadialGradient(24, 24, 2, 24, 24, 22)
    grad.addColorStop(0, '#ffffff')
    grad.addColorStop(0.32, hex)
    grad.addColorStop(0.7, `${hex}44`)
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 48, 48)
  }
  return new CanvasTexture(canvas)
}

function corridorSeaStateColor(corridor: MaritimeCorridor): number {
  const wave = corridor.wave_height_m ?? 0
  const wind = corridor.wind_speed_kn ?? 0
  if (wave >= 3.0 || wind >= 26) return 0xf43f5e
  if (wave >= 1.8 || wind >= 18) return 0xf59e0b
  return 0x14b8a6
}

export function buildMaritimeCorridorsGroup(
  corridors: MaritimeCorridor[],
  visible: boolean,
): { group: Group; pulses: CorridorPulse[] } {
  const group = new Group()
  group.name = 'maritime-core-corridors'
  group.visible = visible
  const pulses: CorridorPulse[] = []

  if (!visible || corridors.length === 0) {
    return { group, pulses }
  }

  let pulseGeo: SphereGeometry | null = null
  let pulseMat: MeshBasicMaterial | null = null

  corridors.forEach((corridor, idx) => {
    if (corridor.waypoints.length < 2) return
    const pts = slerpOceanChain(corridor.waypoints, EARTH_RADIUS * 1.0085, 9)
    if (pts.length < 2) return
    const colorHex = corridorSeaStateColor(corridor)
    const lineMat = new LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    })
    const line = new Line(new BufferGeometry().setFromPoints(pts), lineMat)
    line.userData.corridor = corridor
    group.add(line)

    pulseGeo ??= new SphereGeometry(0.0058, 8, 6)
    pulseMat ??= new MeshBasicMaterial({ color: 0x5eead4, toneMapped: false })
    // Two subtle animated shipping-flow pulses per sea lane
    for (let k = 0; k < 2; k += 1) {
      const dot = new Mesh(pulseGeo, pulseMat)
      dot.position.copy(pts[0]!)
      dot.userData.corridor = corridor
      group.add(dot)
      pulses.push({
        dot,
        pts,
        phase: (idx * 0.11 + k * 0.5) % 1,
        speed: 0.042 + (idx % 3) * 0.008,
      })
    }
  })

  return { group, pulses }
}

function hazardAlertColor(event: GdacsHazardEvent): { hex: number; css: string } {
  if (event.alert_level === 'Red') return { hex: 0xf43f5e, css: '#f43f5e' }
  if (event.alert_level === 'Orange') return { hex: 0xf97316, css: '#f97316' }
  if (event.event_type === 'TC') return { hex: 0xc084fc, css: '#c084fc' }
  return { hex: 0xa78bfa, css: '#a78bfa' }
}

function buildCycloneVortex(
  lon: number,
  lat: number,
  colorHex: number,
  event: GdacsHazardEvent,
): { container: Group; spinner: Group; axis: Vector3 } {
  const center = lonLatToVec(lon, lat, EARTH_RADIUS * 1.022)
  const axis = center.clone().normalize()
  const ref = Math.abs(axis.y) < 0.95 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
  const u = new Vector3().crossVectors(ref, axis).normalize()
  const v = new Vector3().crossVectors(axis, u).normalize()

  const container = new Group()
  container.position.copy(center)
  container.userData.hazard = event

  const spinner = new Group()
  spinner.userData.hazard = event
  const spiralMat = new LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  })

  // Three calm logarithmic-style cyclone spiral arms in local tangent coordinates
  const hemisphereSign = lat >= 0 ? 1 : -1
  for (let arm = 0; arm < 3; arm += 1) {
    const baseAngle = (arm * Math.PI * 2) / 3
    const pts: Vector3[] = []
    for (let s = 0; s <= 18; s += 1) {
      const t = s / 18
      const r = 0.012 + t * 0.056
      const a = baseAngle + hemisphereSign * t * Math.PI * 1.55
      pts.push(
        new Vector3().addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r),
      )
    }
    const line = new Line(new BufferGeometry().setFromPoints(pts), spiralMat)
    line.userData.hazard = event
    spinner.add(line)
  }

  // Calm eye wall circle
  const eyePts: Vector3[] = []
  for (let i = 0; i <= 24; i += 1) {
    const a = (i / 24) * Math.PI * 2
    eyePts.push(
      new Vector3().addScaledVector(u, Math.cos(a) * 0.012).addScaledVector(v, Math.sin(a) * 0.012),
    )
  }
  const eyeLine = new Line(
    new BufferGeometry().setFromPoints(eyePts),
    new LineBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.95 }),
  )
  eyeLine.userData.hazard = event
  spinner.add(eyeLine)
  container.add(spinner)

  const core = new Mesh(
    new SphereGeometry(0.01, 10, 8),
    new MeshBasicMaterial({ color: colorHex, toneMapped: false }),
  )
  core.userData.hazard = event
  container.add(core)

  return { container, spinner, axis }
}

export function buildGdacsHazardsGroup(
  events: GdacsHazardEvent[],
  visible: boolean,
): { group: Group; vortices: CycloneVortex[] } {
  const group = new Group()
  group.name = 'gdacs-global-hazards'
  group.visible = visible
  const vortices: CycloneVortex[] = []

  if (!visible || events.length === 0) {
    return { group, vortices }
  }

  const glowCache = new Map<string, CanvasTexture>()

  for (const event of events.slice(0, 40)) {
    const { hex, css } = hazardAlertColor(event)
    let glow = glowCache.get(css)
    if (!glow) {
      glow = createSoftGlow(css)
      glowCache.set(css, glow)
    }

    if (event.event_type === 'TC') {
      const { container, spinner, axis } = buildCycloneVortex(
        event.longitude,
        event.latitude,
        hex,
        event,
      )
      const halo = new Sprite(
        new SpriteMaterial({ map: glow, transparent: true, depthWrite: false, opacity: 0.65 }),
      )
      halo.scale.setScalar(0.11)
      halo.userData.hazard = event
      container.add(halo)
      group.add(container)
      vortices.push({
        spinner,
        axis,
        speed: event.latitude >= 0 ? 0.85 : -0.85,
      })

      // Official GDACS forecast / observed cyclone track
      if (event.track_points.length >= 2) {
        const trackVecs = event.track_points.map((pt) =>
          lonLatToVec(pt.longitude, pt.latitude, EARTH_RADIUS * 1.015),
        )
        const trackLine = new Line(
          new BufferGeometry().setFromPoints(trackVecs),
          new LineBasicMaterial({ color: hex, transparent: true, opacity: 0.8 }),
        )
        trackLine.userData.hazard = event
        group.add(trackLine)
      }

      // Official GDACS wind-impact polygon
      if (event.impact_polygon.length >= 3) {
        const polyVecs = event.impact_polygon.map((pt) =>
          lonLatToVec(pt.longitude, pt.latitude, EARTH_RADIUS * 1.012),
        )
        polyVecs.push(polyVecs[0]!.clone())
        const polyLine = new Line(
          new BufferGeometry().setFromPoints(polyVecs),
          new LineBasicMaterial({ color: hex, transparent: true, opacity: 0.46 }),
        )
        polyLine.userData.hazard = event
        group.add(polyLine)
      }
    } else {
      const pos = lonLatToVec(event.longitude, event.latitude, EARTH_RADIUS * 1.019)
      const marker = new Group()
      marker.position.copy(pos)
      marker.userData.hazard = event

      const dot = new Mesh(
        new SphereGeometry(0.011, 10, 8),
        new MeshBasicMaterial({ color: hex, toneMapped: false }),
      )
      dot.userData.hazard = event
      marker.add(dot)

      const halo = new Sprite(
        new SpriteMaterial({ map: glow, transparent: true, depthWrite: false, opacity: 0.58 }),
      )
      halo.scale.setScalar(0.056)
      halo.userData.hazard = event
      marker.add(halo)
      group.add(marker)
    }
  }

  return { group, vortices }
}

export function buildFintrafficVesselsGroup(vessels: FintrafficVessel[], visible: boolean): Group {
  const group = new Group()
  group.name = 'fintraffic-baltic-ais'
  group.visible = visible

  if (!visible || vessels.length === 0) {
    return group
  }

  // Background single-draw-call points cloud for all returned Baltic vessels (up to 400)
  const cloudPositions: number[] = []
  for (const vessel of vessels) {
    const p = lonLatToVec(vessel.longitude, vessel.latitude, EARTH_RADIUS * 1.014)
    cloudPositions.push(p.x, p.y, p.z)
  }
  const cloudGeo = new BufferGeometry()
  cloudGeo.setAttribute('position', new Float32BufferAttribute(cloudPositions, 3))
  group.add(
    new Points(
      cloudGeo,
      new PointsMaterial({
        color: 0x34d399,
        size: 0.016,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      }),
    ),
  )

  // Interactive clickable markers + real COG heading vectors for top 85 moving/named vessels
  const dotGeo = new SphereGeometry(0.0062, 8, 6)
  const dotMat = new MeshBasicMaterial({ color: 0x6ee7b7, toneMapped: false })
  let cogMat: LineBasicMaterial | null = null

  for (const vessel of vessels.slice(0, 85)) {
    const pos = lonLatToVec(vessel.longitude, vessel.latitude, EARTH_RADIUS * 1.0155)
    const dot = new Mesh(dotGeo, dotMat)
    dot.position.copy(pos)
    dot.userData.fintrafficVessel = vessel
    group.add(dot)

    if (vessel.cog_deg !== null && vessel.sog_kn !== null && vessel.sog_kn > 0.4) {
      cogMat ??= new LineBasicMaterial({
        color: 0xa7f3d0,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      })
      const normal = pos.clone().normalize()
      const ref = Math.abs(normal.y) < 0.95 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
      const east = new Vector3().crossVectors(ref, normal).normalize()
      const north = new Vector3().crossVectors(normal, east).normalize()
      const rad = degToRad(vessel.cog_deg)
      const dir = north
        .clone()
        .multiplyScalar(Math.cos(rad))
        .addScaledVector(east, Math.sin(rad))
        .normalize()
      const tickLen = Math.min(0.036, 0.012 + vessel.sog_kn * 0.0012)
      const tip = pos
        .clone()
        .addScaledVector(dir, tickLen)
        .normalize()
        .multiplyScalar(EARTH_RADIUS * 1.016)
      const line = new Line(new BufferGeometry().setFromPoints([pos, tip]), cogMat)
      line.userData.fintrafficVessel = vessel
      group.add(line)
    }
  }

  return group
}

export function buildRealShipVoyagesGroup(
  voyages: RealShipVoyage[],
  visible: boolean,
): { group: Group; pulses: CorridorPulse[] } {
  const group = new Group()
  group.name = 'real-ship-voyages'
  group.visible = visible
  const pulses: CorridorPulse[] = []

  if (!visible || voyages.length === 0) {
    return { group, pulses }
  }

  let lineMat: LineBasicMaterial | null = null
  let stopGeo: SphereGeometry | null = null
  let stopMat: MeshBasicMaterial | null = null
  let shipGeo: SphereGeometry | null = null
  let shipMat: MeshBasicMaterial | null = null

  voyages.slice(0, 42).forEach((voyage, idx) => {
    if (voyage.waypoints.length < 2) return
    const pts = slerpOceanChain(voyage.waypoints, EARTH_RADIUS * 1.012, 8)
    if (pts.length < 2) return

    lineMat ??= new LineBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    })
    const line = new Line(new BufferGeometry().setFromPoints(pts), lineMat)
    line.userData.voyage = voyage
    group.add(line)

    for (const stop of voyage.stops) {
      stopGeo ??= new SphereGeometry(0.0046, 8, 6)
      stopMat ??= new MeshBasicMaterial({ color: 0xfde68a, toneMapped: false })
      const stopDot = new Mesh(stopGeo, stopMat)
      stopDot.position.copy(lonLatToVec(stop.longitude, stop.latitude, EARTH_RADIUS * 1.0125))
      stopDot.userData.voyage = voyage
      group.add(stopDot)
    }

    if (pulses.length < 28) {
      shipGeo ??= new SphereGeometry(0.0062, 8, 6)
      shipMat ??= new MeshBasicMaterial({ color: 0xfef08a, toneMapped: false })
      const dot = new Mesh(shipGeo, shipMat)
      dot.position.copy(pts[0]!)
      dot.userData.voyage = voyage
      group.add(dot)
      pulses.push({
        dot,
        pts,
        phase: (idx * 0.19) % 1,
        speed: 0.058 + (idx % 4) * 0.012,
      })
    }
  })

  return { group, pulses }
}

export function buildSubmarineCablesGroup(cables: SubmarineCable[], visible: boolean): Group {
  const group = new Group()
  group.name = 'global-submarine-cables'
  group.visible = visible

  if (!visible || cables.length === 0) {
    return group
  }

  // Merge all 110 ocean-floor submarine cables into ONE single GPU LineSegments draw call!
  const positions: number[] = []
  for (const cable of cables) {
    for (const segment of cable.segments) {
      if (segment.length < 2) continue
      for (let i = 0; i < segment.length - 1; i += 1) {
        const a = segment[i]!
        const b = segment[i + 1]!
        // In 3D spherical coordinates, ±180° crossings are continuous; only skip bogus >45° straight jumps.
        const va = lonLatToVec(a.longitude, a.latitude, EARTH_RADIUS * 1.0048)
        const vb = lonLatToVec(b.longitude, b.latitude, EARTH_RADIUS * 1.0048)
        if (va.distanceTo(vb) > 0.78) continue
        positions.push(va.x, va.y, va.z, vb.x, vb.y, vb.z)
      }
    }
  }

  if (positions.length >= 6) {
    const geo = new BufferGeometry()
    geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
    const segmentsMesh = new LineSegments(
      geo,
      new LineBasicMaterial({
        color: 0xf97316,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
    )
    group.add(segmentsMesh)
  }

  return group
}
