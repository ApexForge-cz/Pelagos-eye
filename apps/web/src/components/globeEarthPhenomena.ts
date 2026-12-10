// 3D Earth phenomena layers: NOAA SWPC Aurora Oval, NASA EONET Natural Events, and NOAA NDBC Physical Buoys.
import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  Points,
  PointsMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three'

import type { AuroraSnapshotResponse, EonetEventRecord, NdbcBuoyRecord } from '../api/earthLive'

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

function createSoftGlow(hex: string): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30)
    grad.addColorStop(0, '#ffffff')
    grad.addColorStop(0.26, hex)
    grad.addColorStop(0.6, `${hex}44`)
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 64, 64)
  }
  return new CanvasTexture(canvas)
}

function createAuroraDiscTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 31)
    grad.addColorStop(0, 'rgba(255,255,255,0.95)')
    grad.addColorStop(0.35, 'rgba(210,255,240,0.58)')
    grad.addColorStop(0.75, 'rgba(120,240,210,0.16)')
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 64, 64)
  }
  return new CanvasTexture(canvas)
}

export function buildAuroraOvalGroup(
  aurora: AuroraSnapshotResponse | null,
  visible: boolean,
): { group: Group; material: PointsMaterial | null } {
  const group = new Group()
  group.name = 'noaa-polar-aurora-oval'
  group.visible = visible

  if (!visible || !aurora || aurora.points.length === 0) {
    return { group, material: null }
  }

  // Stack 2 atmospheric altitude layers (lower emerald 110km curtain + upper teal/violet 220km crown)
  // in ONE single GPU Points draw call for silky 60fps performance.
  const positions: number[] = []
  const colors: number[] = []
  const cLow = new Color()
  const cHigh = new Color()

  for (const pt of aurora.points) {
    const intensity = Math.min(1, Math.max(0.15, pt.probability / 70))
    const pLower = lonLatToVec(pt.longitude, pt.latitude, EARTH_RADIUS * 1.024)
    positions.push(pLower.x, pLower.y, pLower.z)

    // Lower curtain: oxygen 557.7nm emerald green brightening with OVATION probability
    cLow.setRGB(0.14 + intensity * 0.28, 0.72 + intensity * 0.28, 0.48 + intensity * 0.22)
    colors.push(cLow.r, cLow.g, cLow.b)

    if (pt.probability >= 14) {
      const pUpper = lonLatToVec(pt.longitude, pt.latitude, EARTH_RADIUS * 1.044)
      positions.push(pUpper.x, pUpper.y, pUpper.z)
      // Upper auroral crown: teal -> violet-magenta on stronger geomagnetic precipitation
      cHigh.setRGB(0.24 + intensity * 0.56, 0.55 + intensity * 0.22, 0.78 + intensity * 0.22)
      colors.push(cHigh.r, cHigh.g, cHigh.b)
    }
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))

  const mat = new PointsMaterial({
    map: createAuroraDiscTexture(),
    vertexColors: true,
    size: 0.088,
    transparent: true,
    opacity: 0.58,
    blending: AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  })
  const cloud = new Points(geo, mat)
  group.add(cloud)

  return { group, material: mat }
}

function eonetCategoryStyle(categoryId: string): { hex: number; css: string; size: number } {
  if (categoryId === 'seaLakeIce') return { hex: 0x67e8f9, css: '#67e8f9', size: 0.015 }
  if (categoryId === 'volcanoes') return { hex: 0xfb7185, css: '#fb7185', size: 0.015 }
  if (categoryId === 'severeStorms') return { hex: 0xc084fc, css: '#c084fc', size: 0.015 }
  if (categoryId === 'floods') return { hex: 0x38bdf8, css: '#38bdf8', size: 0.012 }
  return { hex: 0xfb923c, css: '#fb923c', size: 0.011 }
}

export function buildEonetEventsGroup(events: EonetEventRecord[], visible: boolean): Group {
  const group = new Group()
  group.name = 'nasa-eonet-natural-events'
  group.visible = visible

  if (!visible || events.length === 0) {
    return group
  }

  let diamondGeo: OctahedronGeometry | null = null
  let sphereGeo: SphereGeometry | null = null
  const glowCache = new Map<string, CanvasTexture>()

  for (const ev of events.slice(0, 48)) {
    const style = eonetCategoryStyle(ev.category_id)
    let glow = glowCache.get(style.css)
    if (!glow) {
      glow = createSoftGlow(style.css)
      glowCache.set(style.css, glow)
    }

    const pos = lonLatToVec(ev.longitude, ev.latitude, EARTH_RADIUS * 1.02)
    const marker = new Group()
    marker.position.copy(pos)
    marker.userData.eonet = ev

    const isCrystal = ev.category_id === 'seaLakeIce' || ev.category_id === 'volcanoes'
    let geo: BufferGeometry
    if (isCrystal) {
      diamondGeo ??= new OctahedronGeometry(1, 0)
      geo = diamondGeo
    } else {
      sphereGeo ??= new SphereGeometry(1, 10, 8)
      geo = sphereGeo
    }
    const core = new Mesh(geo, new MeshBasicMaterial({ color: style.hex, toneMapped: false }))
    core.scale.setScalar(style.size)
    core.userData.eonet = ev
    marker.add(core)

    const halo = new Sprite(
      new SpriteMaterial({
        map: glow,
        transparent: true,
        depthWrite: false,
        opacity: isCrystal ? 0.8 : 0.56,
      }),
    )
    halo.scale.setScalar(style.size * 4.8)
    halo.userData.eonet = ev
    marker.add(halo)
    group.add(marker)

    if (Array.isArray(ev.track_points) && ev.track_points.length >= 2) {
      const pts = ev.track_points.map((pt) =>
        lonLatToVec(pt.longitude, pt.latitude, EARTH_RADIUS * 1.015),
      )
      const trackLine = new Line(
        new BufferGeometry().setFromPoints(pts),
        new LineBasicMaterial({
          color: style.hex,
          transparent: true,
          opacity: 0.68,
          depthWrite: false,
        }),
      )
      trackLine.userData.eonet = ev
      group.add(trackLine)
    }
  }

  return group
}

export function buildNdbcBuoysGroup(buoys: NdbcBuoyRecord[], visible: boolean): Group {
  const group = new Group()
  group.name = 'noaa-ndbc-live-buoys'
  group.visible = visible

  if (!visible || buoys.length === 0) {
    return group
  }

  const buoyGeo = new OctahedronGeometry(0.0085, 0)
  let calmMat: MeshBasicMaterial | null = null
  let roughMat: MeshBasicMaterial | null = null
  const glow = createSoftGlow('#fde047')

  for (const buoy of buoys.slice(0, 95)) {
    const pos = lonLatToVec(buoy.longitude, buoy.latitude, EARTH_RADIUS * 1.016)
    const isRough = (buoy.wave_height_m ?? 0) >= 2.5 || (buoy.wind_speed_kn ?? 0) >= 22

    const marker = new Group()
    marker.position.copy(pos)
    marker.userData.buoy = buoy

    let mat: MeshBasicMaterial
    if (isRough) {
      roughMat ??= new MeshBasicMaterial({ color: 0xfb923c, toneMapped: false })
      mat = roughMat
    } else {
      calmMat ??= new MeshBasicMaterial({ color: 0xfde047, toneMapped: false })
      mat = calmMat
    }
    const core = new Mesh(buoyGeo, mat)
    core.userData.buoy = buoy
    marker.add(core)

    const halo = new Sprite(
      new SpriteMaterial({
        map: glow,
        transparent: true,
        depthWrite: false,
        opacity: isRough ? 0.72 : 0.45,
      }),
    )
    halo.scale.setScalar(isRough ? 0.046 : 0.034)
    halo.userData.buoy = buoy
    marker.add(halo)

    group.add(marker)
  }

  return group
}
