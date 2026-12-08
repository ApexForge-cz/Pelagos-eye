// 3D interactive overlays: Two-Point Great-Circle Route Planner Arc & Highlighted Satellite Pass Arc.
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

import type { RoutePlanResponse } from '../api/maritimeLive'
import type { SatellitePassEvent } from '../api/space'
import type { CorridorPulse } from './globeMaritimeOverlays'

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

function createPinGlow(hex: string): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30)
    grad.addColorStop(0, '#ffffff')
    grad.addColorStop(0.28, hex)
    grad.addColorStop(0.62, `${hex}44`)
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 64, 64)
  }
  return new CanvasTexture(canvas)
}

export interface MeasurePointDraft {
  latitude: number
  longitude: number
  label: string
}

export function buildRoutePlanGroup(
  originDraft: MeasurePointDraft | null,
  plan: RoutePlanResponse | null,
): { group: Group; pulse: CorridorPulse | null } {
  const group = new Group()
  group.name = 'interactive-route-plan'

  if (!originDraft && !plan) {
    return { group, pulse: null }
  }

  const startGlow = createPinGlow('#34d399')
  const endGlow = createPinGlow('#fbbf24')

  const addPin = (lon: number, lat: number, hex: number, glow: CanvasTexture) => {
    const pos = lonLatToVec(lon, lat, EARTH_RADIUS * 1.022)
    const dot = new Mesh(
      new SphereGeometry(0.015, 12, 10),
      new MeshBasicMaterial({ color: hex, toneMapped: false }),
    )
    dot.position.copy(pos)
    group.add(dot)

    const halo = new Sprite(
      new SpriteMaterial({ map: glow, transparent: true, depthWrite: false, opacity: 0.88 }),
    )
    halo.position.copy(pos)
    halo.scale.setScalar(0.088)
    group.add(halo)
  }

  if (!plan && originDraft) {
    addPin(originDraft.longitude, originDraft.latitude, 0x34d399, startGlow)
    return { group, pulse: null }
  }

  if (!plan || plan.waypoints.length < 2) {
    return { group, pulse: null }
  }

  addPin(plan.from_longitude, plan.from_latitude, 0x34d399, startGlow)
  addPin(plan.to_longitude, plan.to_latitude, 0xfbbf24, endGlow)

  // Gently arch the great-circle route above sea surface for crisp 3D depth perception
  const pts: Vector3[] = plan.waypoints.map((wp, idx) => {
    const frac = idx / Math.max(1, plan.waypoints.length - 1)
    const arch = Math.sin(frac * Math.PI) * 0.035
    return lonLatToVec(wp.longitude, wp.latitude, EARTH_RADIUS * (1.016 + arch))
  })

  const arcLine = new Line(
    new BufferGeometry().setFromPoints(pts),
    new LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.95 }),
  )
  group.add(arcLine)

  const probe = new Mesh(
    new SphereGeometry(0.011, 10, 8),
    new MeshBasicMaterial({ color: 0xfef08a, toneMapped: false }),
  )
  probe.position.copy(pts[0]!)
  group.add(probe)

  return {
    group,
    pulse: { dot: probe, pts, phase: 0, speed: 0.12 },
  }
}

export function buildSatellitePassArcGroup(
  observer: { latitude: number; longitude: number } | null,
  pass: SatellitePassEvent | null,
): Group {
  const group = new Group()
  group.name = 'satellite-pass-highlight'

  if (!observer || !pass || pass.arc_points.length < 2) {
    return group
  }

  const obsPos = lonLatToVec(observer.longitude, observer.latitude, EARTH_RADIUS * 1.02)
  const obsDot = new Mesh(
    new SphereGeometry(0.013, 10, 8),
    new MeshBasicMaterial({ color: 0xfbbf24, toneMapped: false }),
  )
  obsDot.position.copy(obsPos)
  group.add(obsDot)

  const arcVecs = pass.arc_points.map((pt) => {
    const r = EARTH_RADIUS * (1.1 + Math.min(0.16, Math.max(0.05, pt.altitude_km / 5400)))
    return lonLatToVec(pt.longitude, pt.latitude, r)
  })

  group.add(
    new Line(
      new BufferGeometry().setFromPoints(arcVecs),
      new LineBasicMaterial({ color: 0xf472b6, transparent: true, opacity: 0.96 }),
    ),
  )

  // Connect observer on Earth surface to the highest-elevation zenith point of the pass
  const peakPt = arcVecs[Math.floor(arcVecs.length / 2)]
  if (peakPt) {
    group.add(
      new Line(
        new BufferGeometry().setFromPoints([obsPos, peakPt]),
        new LineBasicMaterial({
          color: 0xfde047,
          transparent: true,
          opacity: 0.65,
          depthWrite: false,
        }),
      ),
    )
  }

  return group
}
