// Isolated 3D LEO satellite & space station orbit renderer (CelesTrak NORAD GP ephemeris).
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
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

import type { SatelliteOrbitRecord } from '../api/space'

export interface AnimatedSatelliteOrbiter {
  craftGroup: Group
  nadirLine: Line
  footprintRing: Line
  orbitPts: Vector3[]
  surfacePts: Vector3[]
  startIndex: number
  phaseOffset: number
  periodMinutes: number
  speedPerSec: number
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

function orbitRadiusFromKm(altKm: number): number {
  // Physically stratified above aviation arcs (1.02..1.16) in crisp LEO orbital shells
  return EARTH_RADIUS * (1.1 + Math.min(0.16, Math.max(0.05, altKm / 5400)))
}

function createSatGlow(hex: string): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30)
    grad.addColorStop(0, '#ffffff')
    grad.addColorStop(0.24, hex)
    grad.addColorStop(0.62, `${hex}44`)
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 64, 64)
  }
  return new CanvasTexture(canvas)
}

function satCategoryStyle(category: SatelliteOrbitRecord['category']): {
  hex: number
  css: string
  ringOpacity: number
} {
  if (category === 'station') return { hex: 0xfbbf24, css: '#fbbf24', ringOpacity: 0.62 }
  if (category === 'ocean') return { hex: 0x22d3ee, css: '#22d3ee', ringOpacity: 0.42 }
  return { hex: 0xa78bfa, css: '#a78bfa', ringOpacity: 0.34 }
}

function createUnitFootprintCircle(radius: number, colorHex: number): Line {
  const pts: Vector3[] = []
  for (let i = 0; i <= 28; i += 1) {
    const a = (i / 28) * Math.PI * 2
    pts.push(new Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0))
  }
  return new Line(
    new BufferGeometry().setFromPoints(pts),
    new LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    }),
  )
}

export function buildSatellitesGroup(
  satellites: SatelliteOrbitRecord[],
  visible: boolean,
): { group: Group; orbiters: AnimatedSatelliteOrbiter[] } {
  const group = new Group()
  group.name = 'space-leo-satellites'
  group.visible = visible
  const orbiters: AnimatedSatelliteOrbiter[] = []

  if (!visible || satellites.length === 0) {
    return { group, orbiters }
  }

  const wingGeo = new BoxGeometry(0.036, 0.005, 0.009)
  const wingMat = new MeshBasicMaterial({ color: 0x60a5fa, toneMapped: false })

  for (const sat of satellites.slice(0, 16)) {
    const style = satCategoryStyle(sat.category)
    const glow = createSatGlow(style.css)

    const orbitPts: Vector3[] = []
    const surfacePts: Vector3[] = []
    for (const pt of sat.orbit_points) {
      orbitPts.push(lonLatToVec(pt.longitude, pt.latitude, orbitRadiusFromKm(pt.altitude_km)))
      surfacePts.push(lonLatToVec(pt.longitude, pt.latitude, EARTH_RADIUS * 1.007))
    }

    if (orbitPts.length >= 2) {
      const orbitLine = new Line(
        new BufferGeometry().setFromPoints(orbitPts),
        new LineBasicMaterial({
          color: style.hex,
          transparent: true,
          opacity: style.ringOpacity,
          depthWrite: false,
        }),
      )
      orbitLine.userData.satellite = sat
      group.add(orbitLine)
    }

    // Current satellite position sits at ~45% index along the [-0.45T, +0.55T] window
    const startIndex = Math.min(
      Math.max(0, Math.floor(orbitPts.length * 0.45)),
      Math.max(0, orbitPts.length - 1),
    )
    const initialPos =
      orbitPts[startIndex]?.clone() ??
      lonLatToVec(sat.longitude, sat.latitude, orbitRadiusFromKm(sat.altitude_km))
    const initialSub =
      surfacePts[startIndex]?.clone() ??
      lonLatToVec(sat.longitude, sat.latitude, EARTH_RADIUS * 1.007)

    const craftGroup = new Group()
    craftGroup.position.copy(initialPos)
    craftGroup.lookAt(0, 0, 0)
    craftGroup.userData.satellite = sat

    const core = new Mesh(
      new SphereGeometry(sat.category === 'station' ? 0.014 : 0.01, 10, 8),
      new MeshBasicMaterial({ color: style.hex, toneMapped: false }),
    )
    core.userData.satellite = sat
    craftGroup.add(core)

    const wings = new Mesh(wingGeo, wingMat)
    wings.scale.setScalar(sat.category === 'station' ? 1.3 : 0.9)
    wings.userData.satellite = sat
    craftGroup.add(wings)

    const halo = new Sprite(
      new SpriteMaterial({
        map: glow,
        transparent: true,
        depthWrite: false,
        opacity: sat.category === 'station' ? 0.92 : 0.68,
      }),
    )
    halo.scale.setScalar(sat.category === 'station' ? 0.088 : 0.056)
    halo.userData.satellite = sat
    craftGroup.add(halo)
    group.add(craftGroup)

    // Subtle vertical nadir laser linking spacecraft to Earth sub-satellite point
    const nadirGeo = new BufferGeometry()
    nadirGeo.setAttribute(
      'position',
      new Float32BufferAttribute(
        [initialPos.x, initialPos.y, initialPos.z, initialSub.x, initialSub.y, initialSub.z],
        3,
      ),
    )
    const nadirLine = new Line(
      nadirGeo,
      new LineBasicMaterial({
        color: style.hex,
        transparent: true,
        opacity: sat.category === 'station' ? 0.48 : 0.28,
        depthWrite: false,
      }),
    )
    nadirLine.userData.satellite = sat
    group.add(nadirLine)

    // Swath footprint ring on Earth surface directly underneath spacecraft
    const footprintRadius = sat.category === 'station' ? 0.055 : 0.072
    const footprintRing = createUnitFootprintCircle(footprintRadius, style.hex)
    footprintRing.position.copy(initialSub)
    footprintRing.lookAt(initialSub.clone().multiplyScalar(2))
    footprintRing.userData.satellite = sat
    group.add(footprintRing)

    if (orbitPts.length >= 2) {
      orbiters.push({
        craftGroup,
        nadirLine,
        footprintRing,
        orbitPts,
        surfacePts,
        startIndex,
        phaseOffset: startIndex / (orbitPts.length - 1),
        periodMinutes: Math.max(85, sat.period_minutes),
        // Calm visible orbital progression (real period ~92-101 min gently accelerated for 3D legibility)
        speedPerSec: 1 / Math.max(42, sat.period_minutes * 0.65),
      })
    }
  }

  return { group, orbiters }
}

export function stepAnimatedSatellites(
  orbiters: AnimatedSatelliteOrbiter[],
  elapsedSec: number,
  timeOffsetMinutes = 0,
) {
  for (const item of orbiters) {
    const n = item.orbitPts.length
    if (n < 2) continue
    const rawFrac =
      timeOffsetMinutes !== 0
        ? item.phaseOffset + timeOffsetMinutes / item.periodMinutes
        : item.phaseOffset + elapsedSec * item.speedPerSec
    const frac = ((rawFrac % 1) + 1) % 1
    const idxFloat = frac * (n - 1)
    const i0 = Math.floor(idxFloat)
    const i1 = Math.min(n - 1, i0 + 1)
    const alpha = idxFloat - i0

    const pos = item.craftGroup.position.lerpVectors(item.orbitPts[i0]!, item.orbitPts[i1]!, alpha)
    item.craftGroup.lookAt(0, 0, 0)

    const sub = item.footprintRing.position.lerpVectors(
      item.surfacePts[i0]!,
      item.surfacePts[i1]!,
      alpha,
    )
    item.footprintRing.lookAt(sub.clone().multiplyScalar(2))

    const posAttr = item.nadirLine.geometry.getAttribute('position') as Float32BufferAttribute
    posAttr.setXYZ(0, pos.x, pos.y, pos.z)
    posAttr.setXYZ(1, sub.x, sub.y, sub.z)
    posAttr.needsUpdate = true
  }
}
