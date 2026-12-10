import { useEffect, useState } from 'react'

import type {
  EarthquakeRecord,
  PortRecord,
  ViewportBounds,
  WeatherFieldStation,
} from '../api/spatial'

interface BoundaryFeature {
  geometry?: {
    type?: string
    coordinates?: unknown
  }
}

interface OverviewMinimapProps {
  bounds: ViewportBounds | null
  ports: PortRecord[]
  earthquakes: EarthquakeRecord[]
  weatherStations?: WeatherFieldStation[]
  onFocusCoordinate: (longitude: number, latitude: number, label: string) => void
}

const WIDTH = 360
const HEIGHT = 170

const QUICK_REGIONS = [
  { id: 'global', label: '全球', lon: 105, lat: 20 },
  { id: 'asia', label: '亚太', lon: 121.5, lat: 28 },
  { id: 'finland', label: '芬兰湾', lon: 25.0, lat: 60.0 },
  { id: 'us-gulf', label: '美湾历史', lon: -90.0, lat: 29.0 },
] as const

export function OverviewMinimap({
  bounds,
  ports,
  earthquakes,
  weatherStations = [],
  onFocusCoordinate,
}: OverviewMinimapProps) {
  const [landPaths, setLandPaths] = useState<string[]>([])

  useEffect(() => {
    const controller = new AbortController()
    fetch(`${import.meta.env.BASE_URL}assets/ne_110m_admin_0_countries.geojson`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { features?: BoundaryFeature[] } | null) => {
        if (!data?.features || controller.signal.aborted) return
        const paths: string[] = []
        for (const feature of data.features) {
          const rings = extractRings(feature.geometry?.type, feature.geometry?.coordinates)
          for (const ring of rings) {
            if (ring.length < 3) continue
            const commands: string[] = []
            for (let i = 0; i < ring.length; i += 2) {
              const pair = ring[i]
              if (!pair || pair[0] === undefined || pair[1] === undefined) continue
              const [x, y] = project(pair[0], pair[1])
              commands.push(`${commands.length === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
            }
            if (commands.length >= 3) {
              paths.push(`${commands.join('')}Z`)
            }
          }
        }
        setLandPaths(paths)
      })
      .catch(() => {
        // Optional geographic context; coverage boxes and dots remain functional.
      })
    return () => controller.abort()
  }, [])

  const finlandBox = boxRect(23.5, 59.5, 26.5, 60.5)
  const usGulfBox = boxRect(-91.0, 28.0, -89.0, 30.0)
  const viewportBox = bounds ? boxRect(bounds.west, bounds.south, bounds.east, bounds.north) : null

  return (
    <div className="minimap-shell">
      <div className="minimap-regions" role="group" aria-label="区域视角快切">
        {QUICK_REGIONS.map((region) => (
          <button
            key={region.id}
            type="button"
            className="minimap-chip"
            onClick={() => onFocusCoordinate(region.lon, region.lat, region.label)}
          >
            {region.label}
          </button>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="minimap-svg"
        role="button"
        tabIndex={0}
        aria-label="全球港航覆盖与当前视口缩略图（点击或按回车定位视口）"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          if (rect.width <= 0 || rect.height <= 0) return
          const rx = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
          const ry = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
          const lon = rx * 360 - 180
          const lat = 85 - ry * 170
          onFocusCoordinate(lon, lat, `${lat.toFixed(1)}°, ${lon.toFixed(1)}°`)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onFocusCoordinate(105, 20, '全球默认中心')
          }
        }}
      >
        <rect x="0" y="0" width={WIDTH} height={HEIGHT} fill="#0a0e16" />
        {/* Subtle graticule */}
        {[60, 120, 180, 240, 300].map((x) => (
          <line key={`v-${x}`} x1={x} y1="0" x2={x} y2={HEIGHT} stroke="rgb(148 163 184 / 9%)" />
        ))}
        {[42.5, 85, 127.5].map((y) => (
          <line key={`h-${y}`} x1="0" y1={y} x2={WIDTH} y2={y} stroke="rgb(148 163 184 / 9%)" />
        ))}
        {/* Natural Earth coastlines */}
        <g fill="#1d2638" stroke="rgb(148 163 184 / 30%)" strokeWidth="0.45">
          {landPaths.map((d, idx) => (
            <path key={idx} d={d} />
          ))}
        </g>
        {/* Coverage footprints */}
        <rect
          x={usGulfBox.x - 3}
          y={usGulfBox.y - 3}
          width={Math.max(usGulfBox.w + 6, 9)}
          height={Math.max(usGulfBox.h + 6, 8)}
          fill="rgb(245 158 11 / 26%)"
          stroke="#f59e0b"
          strokeWidth="1"
        >
          <title>NOAA MarineCadastre 历史 AIS 归档覆盖区（美国墨西哥湾）</title>
        </rect>
        <rect
          x={finlandBox.x - 3}
          y={finlandBox.y - 3}
          width={Math.max(finlandBox.w + 6, 9)}
          height={Math.max(finlandBox.h + 6, 8)}
          fill="rgb(52 211 153 / 28%)"
          stroke="#34d399"
          strokeWidth="1"
        >
          <title>Pelyr OPEN-AIS 实时试点覆盖区（芬兰湾固定边界）</title>
        </rect>
        {/* Active viewport frame */}
        {viewportBox && viewportBox.w < WIDTH - 8 && (
          <rect
            x={viewportBox.x}
            y={viewportBox.y}
            width={Math.max(viewportBox.w, 6)}
            height={Math.max(viewportBox.h, 6)}
            fill="rgb(56 189 248 / 8%)"
            stroke="#38bdf8"
            strokeWidth="1"
            strokeDasharray="3 2"
          />
        )}
        {/* Real port samples */}
        {ports.slice(0, 60).map((port) => {
          if (port.longitude === null || port.latitude === null) return null
          const [x, y] = project(port.longitude, port.latitude)
          return <circle key={port.id} cx={x} cy={y} r="1.4" fill="#38bdf8" opacity="0.82" />
        })}
        {/* Real weather vector stations */}
        {weatherStations.map((st) => {
          const [x, y] = project(st.longitude, st.latitude)
          return <circle key={st.station_id} cx={x} cy={y} r="1.9" fill="#2dd4bf" opacity="0.9" />
        })}
        {/* Real earthquake samples */}
        {earthquakes.slice(0, 50).map((eq) => {
          const [x, y] = project(eq.longitude, eq.latitude)
          return <circle key={eq.id} cx={x} cy={y} r="2.2" fill="#f43f5e" opacity="0.95" />
        })}
      </svg>
      <div className="minimap-legend">
        <span>
          <i className="swatch-green" /> 芬兰湾实船
        </span>
        <span>
          <i className="swatch-teal" /> 气象风场
        </span>
        <span>
          <i className="swatch-cyan" /> 港口
        </span>
        <span>
          <i className="swatch-coral" /> 地震
        </span>
      </div>
    </div>
  )
}

function project(lon: number, lat: number): [number, number] {
  const x = ((lon + 180) / 360) * WIDTH
  const clampedLat = Math.max(-85, Math.min(85, lat))
  const y = ((85 - clampedLat) / 170) * HEIGHT
  return [x, y]
}

function boxRect(west: number, south: number, east: number, north: number) {
  const [x1, y1] = project(west, north)
  const [x2, y2] = project(east, south)
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  }
}

function extractRings(type: string | undefined, coordinates: unknown): number[][][] {
  if (!Array.isArray(coordinates)) return []
  if (type === 'Polygon') return coordinates as number[][][]
  if (type === 'MultiPolygon') return (coordinates as number[][][][]).flat()
  return []
}
