import {
  CanvasTexture,
  ClampToEdgeWrapping,
  LinearFilter,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three'

import type { GlobalGridCell, GlobalWeatherGridData } from '../api/spatial'

export type EarthLayerMode = 'satellite' | 'terrain' | 'temperature' | 'wind' | 'currents'

export interface EarthModeMeta {
  id: EarthLayerMode
  label: string
  shortLabel: string
  badge: string
  description: string
  gradient: string | null
  ticks: string[]
  unit: string
}

export const EARTH_MODES: readonly EarthModeMeta[] = [
  {
    id: 'satellite',
    label: '卫星地球',
    shortLabel: '卫星',
    badge: 'NASA 蓝大理石影像',
    description: 'NASA 全球卫星影像 + Natural Earth 50m 立体浮雕',
    gradient: null,
    ticks: [],
    unit: '',
  },
  {
    id: 'terrain',
    label: '全球地形',
    shortLabel: '地形',
    badge: 'Natural Earth 50m 地形',
    description: '全球陆地分层设色高程 + 大洋海沟/中脊海底测深',
    gradient:
      'linear-gradient(90deg, #0b2654 0%, #19548a 26%, #3f8db5 44%, #7fb086 56%, #d9c38e 74%, #c29568 88%, #f1f5f9 100%)',
    ticks: ['-8000m 海沟', '-2000m 海盆', '0m 海岸', '+1500m 高原', '+6000m 雪峰'],
    unit: '海拔 / 水深',
  },
  {
    id: 'temperature',
    label: '全球温度',
    shortLabel: '温度',
    badge: 'MODEL DATA · Open-Meteo 气象',
    description: 'Open-Meteo 162 网格实时全球 2m 气温场（点击地球查 24h 曲线）',
    gradient:
      'linear-gradient(90deg, #1d2b7a 0%, #2563eb 20%, #06b6d4 38%, #22c55e 56%, #f59e0b 76%, #ef4444 90%, #991b1b 100%)',
    ticks: ['-30°C', '-10°C', '5°C', '20°C', '38°C'],
    unit: '°C',
  },
  {
    id: 'wind',
    label: '全球气象',
    shortLabel: '气象',
    badge: 'MODEL DATA · Open-Meteo 风场',
    description: 'Open-Meteo 全球 10m 风速、云量与 162 点风向矢量场',
    gradient:
      'linear-gradient(90deg, #0b1b36 0%, #0f766e 24%, #0ea5e9 48%, #f59e0b 72%, #f43f5e 88%, #c026d3 100%)',
    ticks: ['0 kt', '10 kt', '22 kt', '35 kt', '50+ kt'],
    unit: 'kt 风速 + 云量',
  },
  {
    id: 'currents',
    label: '全球洋流',
    shortLabel: '洋流',
    badge: 'MODEL DATA · Open-Meteo 海洋',
    description: 'Open-Meteo Marine 全球大洋表层洋流流速、流向与有效波高',
    gradient:
      'linear-gradient(90deg, #07192e 0%, #0d4a6b 25%, #06b6d4 52%, #2dd4bf 72%, #fbbf24 88%, #f43f5e 100%)',
    ticks: ['0 km/h', '0.8 km/h', '1.8 km/h', '3.0 km/h', '4.5+ km/h'],
    unit: '洋流流速 / 浪高',
  },
] as const

type Rgb = [number, number, number]

const TEMP_STOPS: Array<[number, Rgb]> = [
  [-30, [29, 43, 122]],
  [-12, [37, 99, 235]],
  [0, [6, 182, 212]],
  [12, [34, 197, 94]],
  [22, [245, 158, 11]],
  [30, [239, 68, 68]],
  [40, [153, 27, 27]],
]

const WIND_STOPS: Array<[number, Rgb]> = [
  [0, [11, 27, 54]],
  [8, [15, 118, 110]],
  [16, [14, 165, 233]],
  [26, [245, 158, 11]],
  [38, [244, 63, 94]],
  [52, [192, 38, 211]],
]

const CURRENT_STOPS: Array<[number, Rgb]> = [
  [0, [8, 26, 48]],
  [0.6, [13, 74, 107]],
  [1.4, [6, 182, 212]],
  [2.4, [45, 212, 191]],
  [3.4, [251, 191, 36]],
  [4.8, [244, 63, 94]],
]

/**
 * Render a real 9x18 Open-Meteo global grid onto a smooth 360x180 equirectangular GPU texture
 * using periodic longitude wrap-around bilinear interpolation (zero antimeridian seam).
 */
export function buildGlobalFieldTexture(
  grid: GlobalWeatherGridData,
  mode: 'temperature' | 'wind' | 'currents',
): CanvasTexture {
  const width = 360
  const height = 180
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return new CanvasTexture(canvas)

  const img = ctx.createImageData(width, height)
  const data = img.data
  const nLat = grid.latitudes.length
  const nLon = grid.longitudes.length
  if (nLat < 2 || nLon < 2 || grid.cells.length < nLat * nLon) {
    ctx.putImageData(img, 0, 0)
    return new CanvasTexture(canvas)
  }

  const latMin = grid.latitudes[0]!
  const latMax = grid.latitudes[nLat - 1]!
  const lonMin = grid.longitudes[0]!
  const lonStep = 360 / nLon

  const cellAt = (r: number, c: number): GlobalGridCell => {
    const rr = Math.max(0, Math.min(nLat - 1, r))
    const cc = ((c % nLon) + nLon) % nLon
    return grid.cells[rr * nLon + cc]!
  }

  const sampleScalar = (
    lat: number,
    lon: number,
    getter: (cell: GlobalGridCell) => number | null,
  ): number | null => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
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

    const samples: Array<[number | null, number]> = [
      [getter(cellAt(r0, c0)), (1 - fx) * (1 - fy)],
      [getter(cellAt(r0, c1)), fx * (1 - fy)],
      [getter(cellAt(r1, c0)), (1 - fx) * fy],
      [getter(cellAt(r1, c1)), fx * fy],
    ]
    let sum = 0
    let weight = 0
    for (const [val, w] of samples) {
      if (val !== null && Number.isFinite(val)) {
        sum += val * w
        weight += w
      }
    }
    if (weight < 0.05) return null
    return sum / weight
  }

  for (let py = 0; py < height; py += 1) {
    // Equirectangular texture v=0 at top (+90°N) to v=1 at bottom (-90°S)
    const lat = 90 - ((py + 0.5) / height) * 180
    for (let px = 0; px < width; px += 1) {
      // Three.js SphereGeometry UV u=0 at -180° -> u=1 at +180°
      const lon = ((px + 0.5) / width) * 360 - 180
      const idx = (py * width + px) * 4

      if (mode === 'temperature') {
        const temp = sampleScalar(
          lat,
          lon,
          (c) => c.temperature_2m_c ?? c.sea_surface_temperature_c,
        )
        if (temp === null) {
          data[idx + 3] = 0
          continue
        }
        const [r, g, b] = sampleRamp(temp, TEMP_STOPS)
        data[idx] = r
        data[idx + 1] = g
        data[idx + 2] = b
        data[idx + 3] = 215
      } else if (mode === 'wind') {
        const wind = sampleScalar(lat, lon, (c) => c.wind_speed_kn)
        const cloud = sampleScalar(lat, lon, (c) => c.cloud_cover_pct) ?? 0
        if (wind === null) {
          data[idx + 3] = 0
          continue
        }
        const [r, g, b] = sampleRamp(wind, WIND_STOPS)
        // Subtle real cloud-cover luminance veil
        const cloudMix = Math.max(0, Math.min(0.28, (cloud / 100) * 0.28))
        data[idx] = Math.round(r * (1 - cloudMix) + 235 * cloudMix)
        data[idx + 1] = Math.round(g * (1 - cloudMix) + 244 * cloudMix)
        data[idx + 2] = Math.round(b * (1 - cloudMix) + 255 * cloudMix)
        data[idx + 3] = 225
      } else {
        const curVel = sampleScalar(lat, lon, (c) => c.ocean_current_velocity_kmh)
        const wave = sampleScalar(lat, lon, (c) => c.wave_height_m)
        if (curVel === null && wave === null) {
          data[idx + 3] = 0
          continue
        }
        // Emphasize real ocean current velocity with gentle swell energy contribution
        const composite = (curVel ?? 0) + (wave !== null ? wave * 0.22 : 0)
        const [r, g, b] = sampleRamp(composite, CURRENT_STOPS)
        data[idx] = r
        data[idx + 1] = g
        data[idx + 2] = b
        data[idx + 3] = 235
      }
    }
  }

  ctx.putImageData(img, 0, 0)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = RepeatWrapping
  texture.wrapT = ClampToEdgeWrapping
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

function sampleRamp(value: number, stops: Array<[number, Rgb]>): Rgb {
  if (value <= stops[0]![0]) return stops[0]![1]
  for (let i = 0; i < stops.length - 1; i += 1) {
    const [v0, c0] = stops[i]!
    const [v1, c1] = stops[i + 1]!
    if (value <= v1) {
      const t = (value - v0) / Math.max(v1 - v0, 1e-6)
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * t),
        Math.round(c0[1] + (c1[1] - c0[1]) * t),
        Math.round(c0[2] + (c1[2] - c0[2]) * t),
      ]
    }
  }
  return stops[stops.length - 1]![1]
}
