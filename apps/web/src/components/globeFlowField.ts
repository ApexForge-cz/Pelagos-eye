import {
  BufferAttribute,
  BufferGeometry,
  Color,
  LineSegments,
  ShaderMaterial,
  Vector3,
} from 'three'

import type { GlobalGridCell, GlobalWeatherGridData } from '../api/spatial'

const EARTH_RADIUS = 1

export interface HoverMeteoSample {
  temperatureC: number | null
  windSpeedKn: number | null
  windDirDeg: number | null
  currentVelKmh: number | null
  waveHeightM: number | null
}

/**
 * Sample bilinearly interpolated real Open-Meteo scalar + vector fields at any WGS 84 (lon, lat).
 * Used both for real-data particle streamline advection AND live cursor telemetry readout.
 */
export function sampleGlobalGridPoint(
  grid: GlobalWeatherGridData,
  lon: number,
  lat: number,
): HoverMeteoSample & {
  windEastKn: number | null
  windNorthKn: number | null
  curEastKmh: number | null
  curNorthKmh: number | null
} {
  const nLat = grid.latitudes.length
  const nLon = grid.longitudes.length
  if (
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    nLat < 2 ||
    nLon < 2 ||
    grid.cells.length < nLat * nLon
  ) {
    return {
      temperatureC: null,
      windSpeedKn: null,
      windDirDeg: null,
      currentVelKmh: null,
      waveHeightM: null,
      windEastKn: null,
      windNorthKn: null,
      curEastKmh: null,
      curNorthKmh: null,
    }
  }

  const latMin = grid.latitudes[0]!
  const latMax = grid.latitudes[nLat - 1]!
  const lonMin = grid.longitudes[0]!
  const lonStep = 360 / nLon

  const clampedLat = Math.max(latMin, Math.min(latMax, lat))
  const latPos = ((clampedLat - latMin) / Math.max(latMax - latMin, 1e-6)) * (nLat - 1)
  const r0 = Math.floor(latPos)
  const r1 = Math.min(nLat - 1, r0 + 1)
  const fy = latPos - r0

  const lonShifted = (((lon - lonMin) % 360) + 360) % 360
  const lonPos = lonShifted / lonStep
  const c0 = Math.floor(lonPos) % nLon
  const c1 = (c0 + 1) % nLon
  const fx = lonPos - Math.floor(lonPos)

  const cellAt = (r: number, c: number): GlobalGridCell =>
    grid.cells[Math.max(0, Math.min(nLat - 1, r)) * nLon + (((c % nLon) + nLon) % nLon)]!

  const corners: Array<[GlobalGridCell, number]> = [
    [cellAt(r0, c0), (1 - fx) * (1 - fy)],
    [cellAt(r0, c1), fx * (1 - fy)],
    [cellAt(r1, c0), (1 - fx) * fy],
    [cellAt(r1, c1), fx * fy],
  ]

  const blend = (fn: (c: GlobalGridCell) => number | null): number | null => {
    let sum = 0
    let wSum = 0
    for (const [cell, w] of corners) {
      const v = fn(cell)
      if (v !== null && Number.isFinite(v)) {
        sum += v * w
        wSum += w
      }
    }
    return wSum >= 0.12 ? sum / wSum : null
  }

  // Wind vector components (meteorological FROM -> +180° flow direction)
  const windEastKn = blend((c) => {
    if (c.wind_speed_kn === null || c.wind_direction_deg === null) return null
    const rad = (((c.wind_direction_deg + 180) % 360) * Math.PI) / 180
    return c.wind_speed_kn * Math.sin(rad)
  })
  const windNorthKn = blend((c) => {
    if (c.wind_speed_kn === null || c.wind_direction_deg === null) return null
    const rad = (((c.wind_direction_deg + 180) % 360) * Math.PI) / 180
    return c.wind_speed_kn * Math.cos(rad)
  })
  const windSpeedKn =
    windEastKn !== null && windNorthKn !== null ? Math.hypot(windEastKn, windNorthKn) : null
  const windDirDeg =
    windEastKn !== null && windNorthKn !== null
      ? ((((Math.atan2(windEastKn, windNorthKn) * 180) / Math.PI + 180) % 360) + 360) % 360
      : null

  // Ocean current vector components (ocean currents use TOWARD convention)
  let validCurrentWeight = 0
  let curESum = 0
  let curNSum = 0
  for (const [cell, w] of corners) {
    if (cell.ocean_current_velocity_kmh !== null && cell.ocean_current_direction_deg !== null) {
      const rad = (cell.ocean_current_direction_deg * Math.PI) / 180
      curESum += cell.ocean_current_velocity_kmh * Math.sin(rad) * w
      curNSum += cell.ocean_current_velocity_kmh * Math.cos(rad) * w
      validCurrentWeight += w
    }
  }
  const curEastKmh = validCurrentWeight >= 0.42 ? curESum / validCurrentWeight : null
  const curNorthKmh = validCurrentWeight >= 0.42 ? curNSum / validCurrentWeight : null
  const currentVelKmh =
    curEastKmh !== null && curNorthKmh !== null ? Math.hypot(curEastKmh, curNorthKmh) : null

  return {
    temperatureC: blend((c) => c.temperature_2m_c ?? c.sea_surface_temperature_c),
    windSpeedKn,
    windDirDeg,
    currentVelKmh,
    waveHeightM: blend((c) => c.wave_height_m),
    windEastKn,
    windNorthKn,
    curEastKmh,
    curNorthKmh,
  }
}

interface StreamParticle {
  lon: number
  lat: number
  age: number
  maxAge: number
  trailLon: Float32Array
  trailLat: Float32Array
}

/**
 * High-performance animated streamline ribbon layer driven strictly by real Open-Meteo
 * global ocean current (u,v) or 10m wind (u,v) vectors.
 * Renders fading comet-like ribbons wrapped onto the 3D sphere at 60 FPS with 1 draw call!
 */
export class AnimatedGlobeStreamlines {
  readonly mesh: LineSegments
  private readonly mode: 'wind' | 'currents'
  private readonly grid: GlobalWeatherGridData
  private readonly particles: StreamParticle[]
  private readonly trailSegments = 6
  private readonly positions: Float32Array
  private readonly colors: Float32Array
  private readonly alphas: Float32Array
  private readonly seedPoints: Array<[number, number]>
  private seedCursor = 0

  constructor(grid: GlobalWeatherGridData, mode: 'wind' | 'currents', count = 950) {
    this.grid = grid
    this.mode = mode
    this.seedPoints = buildValidSeedPool(grid, mode)

    const actualCount = this.seedPoints.length === 0 ? 0 : count
    this.particles = []
    for (let i = 0; i < actualCount; i += 1) {
      const [lon, lat] = this.nextSeed()
      const maxAge = 46 + ((i * 29) % 44)
      const p: StreamParticle = {
        lon,
        lat,
        age: (i * 17) % maxAge,
        maxAge,
        trailLon: new Float32Array(this.trailSegments + 1),
        trailLat: new Float32Array(this.trailSegments + 1),
      }
      p.trailLon.fill(lon)
      p.trailLat.fill(lat)
      this.particles.push(p)
    }

    const totalVertices = actualCount * this.trailSegments * 2
    this.positions = new Float32Array(totalVertices * 3)
    this.colors = new Float32Array(totalVertices * 3)
    this.alphas = new Float32Array(totalVertices)

    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new BufferAttribute(this.colors, 3))
    geometry.setAttribute('aAlpha', new BufferAttribute(this.alphas, 1))

    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute vec3 color;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = color;
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.01) discard;
          gl_FragColor = vec4(vColor, vAlpha);
        }
      `,
    })

    this.mesh = new LineSegments(geometry, material)
    this.mesh.name = `animated-${mode}-streamlines`
    this.mesh.frustumCulled = false

    // Warm-up 10 advection steps so streamlines already show organic length on frame 1
    for (let s = 0; s < 10; s += 1) {
      this.step(0.016)
    }
  }

  private nextSeed(): [number, number] {
    if (this.seedPoints.length === 0) return [0, 0]
    const idx = this.seedCursor % this.seedPoints.length
    this.seedCursor += 1
    const [baseLon, baseLat] = this.seedPoints[idx]!
    // Deterministic Halton-like jitter inside the 20°x18° cell so particles fill oceans evenly
    const h1 = ((this.seedCursor * 2654435761) >>> 0) / 4294967295
    const h2 = ((this.seedCursor * 2246822519) >>> 0) / 4294967295
    const lon = wrapLon(baseLon + (h1 - 0.5) * 19.0)
    const lat = Math.max(-74, Math.min(74, baseLat + (h2 - 0.5) * 16.5))
    return [lon, lat]
  }

  step(dtSeconds: number): void {
    if (this.particles.length === 0) return
    const dt = Math.min(0.05, Math.max(0.008, dtSeconds))
    const surfaceRadius = EARTH_RADIUS * (this.mode === 'currents' ? 1.011 : 1.016)
    const tmpA = new Vector3()
    const tmpB = new Vector3()
    const tmpCol = new Color()
    let vIdx = 0

    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i]!
      p.age += 1

      const sample = sampleGlobalGridPoint(this.grid, p.lon, p.lat)
      const u = this.mode === 'wind' ? sample.windEastKn : sample.curEastKmh
      const v = this.mode === 'wind' ? sample.windNorthKn : sample.curNorthKmh
      const speed = this.mode === 'wind' ? sample.windSpeedKn : sample.currentVelKmh

      const outOfBounds =
        u === null ||
        v === null ||
        speed === null ||
        speed < (this.mode === 'wind' ? 0.5 : 0.04) ||
        p.age >= p.maxAge ||
        Math.abs(p.lat) > 76

      if (outOfBounds) {
        const [newLon, newLat] = this.nextSeed()
        p.lon = newLon
        p.lat = newLat
        p.age = 0
        p.trailLon.fill(newLon)
        p.trailLat.fill(newLat)
      } else {
        // Shift trail history backward
        for (let k = this.trailSegments; k > 0; k -= 1) {
          p.trailLon[k] = p.trailLon[k - 1]!
          p.trailLat[k] = p.trailLat[k - 1]!
        }
        // Advect particle along real vector (deg/sec scaled for calm readable globe flow)
        const scale = this.mode === 'wind' ? 0.34 : 3.2
        const cosLat = Math.max(0.28, Math.cos((p.lat * Math.PI) / 180))
        p.lon = wrapLon(p.lon + (u * scale * dt) / cosLat)
        p.lat = Math.max(-75, Math.min(75, p.lat + v * scale * dt))
        p.trailLon[0] = p.lon
        p.trailLat[0] = p.lat
      }

      const lifeRatio = p.age / p.maxAge
      const lifeFade = Math.sin(Math.min(1, lifeRatio) * Math.PI)
      const hex =
        this.mode === 'wind' ? windRibbonColor(speed ?? 0) : currentRibbonColor(speed ?? 0)
      tmpCol.setHex(hex)

      for (let s = 0; s < this.trailSegments; s += 1) {
        const lon0 = p.trailLon[s]!
        const lat0 = p.trailLat[s]!
        const lon1 = p.trailLon[s + 1]!
        const lat1 = p.trailLat[s + 1]!

        // Hide antimeridian wrap jumps cleanly
        const wrapJump = Math.abs(lon1 - lon0) > 60
        const segFade0 = wrapJump ? 0 : (1 - s / this.trailSegments) * lifeFade * 0.92
        const segFade1 = wrapJump ? 0 : (1 - (s + 1) / this.trailSegments) * lifeFade * 0.92

        lonLatIntoVector(lon0, lat0, surfaceRadius, tmpA)
        lonLatIntoVector(lon1, lat1, surfaceRadius, tmpB)

        const pOffset = vIdx * 3
        this.positions[pOffset] = tmpA.x
        this.positions[pOffset + 1] = tmpA.y
        this.positions[pOffset + 2] = tmpA.z
        this.positions[pOffset + 3] = tmpB.x
        this.positions[pOffset + 4] = tmpB.y
        this.positions[pOffset + 5] = tmpB.z

        this.colors[pOffset] = tmpCol.r
        this.colors[pOffset + 1] = tmpCol.g
        this.colors[pOffset + 2] = tmpCol.b
        this.colors[pOffset + 3] = tmpCol.r
        this.colors[pOffset + 4] = tmpCol.g
        this.colors[pOffset + 5] = tmpCol.b

        this.alphas[vIdx] = segFade0
        this.alphas[vIdx + 1] = segFade1
        vIdx += 2
      }
    }

    const geom = this.mesh.geometry
    const posAttr = geom.getAttribute('position') as BufferAttribute
    const colAttr = geom.getAttribute('color') as BufferAttribute
    const alphaAttr = geom.getAttribute('aAlpha') as BufferAttribute
    posAttr.needsUpdate = true
    colAttr.needsUpdate = true
    alphaAttr.needsUpdate = true
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as ShaderMaterial).dispose()
  }
}

function buildValidSeedPool(
  grid: GlobalWeatherGridData,
  mode: 'wind' | 'currents',
): Array<[number, number]> {
  const pool: Array<[number, number]> = []
  for (const cell of grid.cells) {
    if (mode === 'wind') {
      if (cell.wind_speed_kn !== null && cell.wind_direction_deg !== null) {
        pool.push([cell.longitude, cell.latitude])
      }
    } else if (
      cell.ocean_current_velocity_kmh !== null &&
      cell.ocean_current_direction_deg !== null &&
      cell.ocean_current_velocity_kmh > 0.05
    ) {
      // Weight faster real currents (Gulf Stream, Kuroshio, Agulhas, ACC) slightly denser
      const copies =
        cell.ocean_current_velocity_kmh >= 1.8 ? 3 : cell.ocean_current_velocity_kmh >= 0.9 ? 2 : 1
      for (let c = 0; c < copies; c += 1) {
        pool.push([cell.longitude, cell.latitude])
      }
    }
  }
  return pool
}

function windRibbonColor(speedKn: number): number {
  if (speedKn >= 34) return 0xf43f5e
  if (speedKn >= 22) return 0xfbbf24
  if (speedKn >= 12) return 0x38bdf8
  return 0x5eead4
}

function currentRibbonColor(velKmh: number): number {
  if (velKmh >= 2.8) return 0xfb7185
  if (velKmh >= 1.6) return 0xfde047
  if (velKmh >= 0.8) return 0x2dd4bf
  return 0x7dd3fc
}

function wrapLon(lon: number): number {
  const shifted = (((lon + 180) % 360) + 360) % 360
  return shifted - 180
}

function lonLatIntoVector(lon: number, lat: number, radius: number, out: Vector3): void {
  const lonRad = (lon * Math.PI) / 180
  const latRad = (lat * Math.PI) / 180
  const cosLat = Math.cos(latRad) * radius
  out.set(cosLat * Math.sin(lonRad), Math.sin(latRad) * radius, cosLat * Math.cos(lonRad))
}
