import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  AttributionControl,
  FullscreenControl,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  setWorkerUrl,
  type MapMouseEvent,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'

import type { GeofenceItem, HistoryCorridorCell, VesselTrack } from '../api/analytics'
import type { LiveAisPosition } from '../api/liveAis'
import type { LiveAisClientState } from '../api/liveAisState'
import { safeExternalUrl } from '../api/safeUrl'
import type {
  EarthquakeRecord,
  PortRecord,
  ViewportBounds,
  WeatherFieldStation,
} from '../api/spatial'
import type { CameraTarget } from './GlobeWorkspace'
import { LiveAisFollowControl } from './LiveAisFollowControl'
import {
  LIVE_AIS_MAP_LIMIT,
  mountLiveAisVesselLayer,
  visibleLiveAisPositions,
} from './liveAisVesselLayer'

// MapLibre 6's sibling-worker lookup cannot resolve Vite's bundled module paths.
setWorkerUrl(workerUrl)

export type MapSelection =
  | { kind: 'port'; record: PortRecord }
  | { kind: 'earthquake'; record: EarthquakeRecord }
  | { kind: 'weather'; station: WeatherFieldStation }
  | { kind: 'coordinate'; longitude: number; latitude: number }

interface MapWorkspaceProps {
  ports: PortRecord[]
  earthquakes: EarthquakeRecord[]
  weatherStations?: WeatherFieldStation[]
  portsVisible: boolean
  earthquakesVisible: boolean
  weatherVisible?: boolean
  vesselsVisible?: boolean
  inspectMarine: boolean
  onBoundsChange: (bounds: ViewportBounds) => void
  onSelection: (selection: MapSelection) => void
  liveAis?: { state: LiveAisClientState; transportConnected: boolean }
  onVesselSelection?: (position: LiveAisPosition) => void
  selectedVesselMmsi?: string | null
  cameraTarget?: CameraTarget | null
  historyTracks?: VesselTrack[]
  corridorCells?: HistoryCorridorCell[]
  geofences?: GeofenceItem[]
  playbackIso?: string | null
  showHistoryLayers?: boolean
}

interface MapCallbacks {
  onBoundsChange: (bounds: ViewportBounds) => void
  onSelection: (selection: MapSelection) => void
}

export function MapWorkspace({
  ports,
  earthquakes,
  weatherStations = [],
  portsVisible,
  earthquakesVisible,
  weatherVisible = true,
  vesselsVisible = true,
  inspectMarine,
  onBoundsChange,
  onSelection,
  liveAis,
  onVesselSelection,
  selectedVesselMmsi,
  cameraTarget = null,
  historyTracks = [],
  corridorCells = [],
  geofences = [],
  playbackIso = null,
  showHistoryLayers = false,
}: MapWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const markersRef = useRef<{ ports: Marker[]; earthquakes: Marker[]; weather: Marker[] }>({
    ports: [],
    earthquakes: [],
    weather: [],
  })
  const callbacksRef = useRef({ onBoundsChange, onSelection })
  const recordsRef = useRef({ ports, earthquakes, weatherStations, inspectMarine })
  const liveAisLayerRef = useRef<ReturnType<typeof mountLiveAisVesselLayer> | null>(null)
  const liveAisRef = useRef({ liveAis, onVesselSelection, vesselsVisible })
  const [now, setNow] = useState(() => Date.now())
  const [coordinates, setCoordinates] = useState('0.0000°, 0.0000°')
  const [basemapUnavailable, setBasemapUnavailable] = useState(false)
  const [readyMap, setReadyMap] = useState<MapLibreMap | null>(null)
  const hasLiveAis = Boolean(liveAis)
  const visibleVessels = useMemo(
    () => (liveAis ? visibleLiveAisPositions(liveAis.state, now, liveAis.transportConnected) : []),
    [liveAis, now],
  )
  const displayedVessels = useMemo(
    () => (vesselsVisible ? visibleVessels : []),
    [vesselsVisible, visibleVessels],
  )
  const selectedVessel = displayedVessels.find((position) => position.mmsi === selectedVesselMmsi)

  useEffect(() => {
    callbacksRef.current = { onBoundsChange, onSelection }
  }, [onBoundsChange, onSelection])

  useEffect(() => {
    recordsRef.current = { ports, earthquakes, weatherStations, inspectMarine }
  }, [ports, earthquakes, weatherStations, inspectMarine])

  useEffect(() => {
    liveAisRef.current = { liveAis, onVesselSelection, vesselsVisible }
  }, [liveAis, onVesselSelection, vesselsVisible])

  useEffect(() => {
    if (!hasLiveAis) return
    const timer = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [hasLiveAis])

  useEffect(() => {
    if (!containerRef.current) return

    const map = new MapLibreMap({
      container: containerRef.current,
      center: [112, 24],
      zoom: 2.35,
      minZoom: 1.25,
      maxZoom: 12,
      attributionControl: false,
      style: {
        version: 8,
        sources: {},
        layers: [
          {
            id: 'background',
            type: 'background',
            paint: { 'background-color': 'rgba(6, 16, 24, 0.42)' },
          },
        ],
      },
    })
    mapRef.current = map
    map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right')
    map.addControl(new FullscreenControl(), 'top-right')
    map.addControl(new AttributionControl({ compact: true }), 'bottom-right')

    const emitBounds = () => {
      const bounds = map.getBounds()
      if (!bounds) return
      const rawWest = bounds.getWest()
      const rawEast = bounds.getEast()
      const south = Math.max(-90, Math.min(90, bounds.getSouth()))
      const north = Math.max(-90, Math.min(90, bounds.getNorth()))
      if (south >= north) return
      if (rawEast - rawWest >= 360) {
        callbacksRef.current.onBoundsChange({ west: -180, south, east: 180, north })
        return
      }
      const west = normalizeLongitude(rawWest)
      const east = normalizeLongitude(rawEast)
      if (west < east) {
        callbacksRef.current.onBoundsChange({ west, south, east, north })
      } else {
        // Antimeridian crossing: query full longitude band in this latitude strip instead of freezing
        callbacksRef.current.onBoundsChange({ west: -180, south, east: 180, north })
      }
    }

    const basemapController = new AbortController()
    const activeMarkers = markersRef.current
    map.on('load', () => {
      setReadyMap(map)
      liveAisLayerRef.current = mountLiveAisVesselLayer(map, (position) => {
        liveAisRef.current.onVesselSelection?.(position)
      })
      liveAisLayerRef.current.update(
        liveAisRef.current.vesselsVisible && liveAisRef.current.liveAis
          ? visibleLiveAisPositions(
              liveAisRef.current.liveAis.state,
              Date.now(),
              liveAisRef.current.liveAis.transportConnected,
            )
          : [],
      )
      emitBounds()
      void attachOpenStreetMap(map, basemapController.signal).then((unavailable) => {
        if (!basemapController.signal.aborted) setBasemapUnavailable(unavailable)
      })
    })

    map.on('moveend', emitBounds)
    map.on('mousemove', (event: MapMouseEvent) => {
      const lon = normalizeLongitude(event.lngLat.lng)
      const lat = Math.max(-90, Math.min(90, event.lngLat.lat))
      setCoordinates(`${lat.toFixed(4)}°, ${lon.toFixed(4)}°`)
    })
    map.on('click', (event: MapMouseEvent) => {
      if (!recordsRef.current.inspectMarine) return
      const lon = normalizeLongitude(event.lngLat.lng)
      const lat = Math.max(-90, Math.min(90, event.lngLat.lat))
      callbacksRef.current.onSelection({
        kind: 'coordinate',
        longitude: lon,
        latitude: lat,
      })
    })

    return () => {
      basemapController.abort()
      clearMarkers(activeMarkers.ports)
      clearMarkers(activeMarkers.earthquakes)
      clearMarkers(activeMarkers.weather)
      activeMarkers.ports = []
      activeMarkers.earthquakes = []
      activeMarkers.weather = []
      liveAisLayerRef.current?.remove()
      liveAisLayerRef.current = null
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!readyMap) return
    clearMarkers(markersRef.current.ports)
    markersRef.current.ports = createPortMarkers(readyMap, ports, portsVisible, callbacksRef)
  }, [readyMap, ports, portsVisible])

  useEffect(() => {
    if (!readyMap) return
    clearMarkers(markersRef.current.earthquakes)
    markersRef.current.earthquakes = createEarthquakeMarkers(
      readyMap,
      earthquakes,
      earthquakesVisible,
      callbacksRef,
    )
  }, [readyMap, earthquakes, earthquakesVisible])

  useEffect(() => {
    if (!readyMap) return
    clearMarkers(markersRef.current.weather)
    markersRef.current.weather = createWeatherMarkers(
      readyMap,
      weatherStations,
      weatherVisible,
      callbacksRef,
    )
  }, [readyMap, weatherStations, weatherVisible])

  useEffect(() => {
    liveAisLayerRef.current?.update(displayedVessels)
  }, [displayedVessels])

  useEffect(() => {
    if (!readyMap || !cameraTarget || typeof readyMap.jumpTo !== 'function') return
    const targetZoom =
      cameraTarget.distance !== undefined
        ? Math.max(2, Math.min(9, 10.5 - cameraTarget.distance * 2.1))
        : 5.5
    readyMap.jumpTo({
      center: [normalizeLongitude(cameraTarget.longitude), cameraTarget.latitude],
      zoom: targetZoom,
    })
  }, [readyMap, cameraTarget])

  useEffect(() => {
    if (
      !readyMap ||
      typeof readyMap.getSource !== 'function' ||
      typeof readyMap.addSource !== 'function' ||
      typeof readyMap.addLayer !== 'function'
    ) {
      return
    }
    syncAnalyticalLayers(readyMap, {
      historyTracks: showHistoryLayers ? historyTracks : [],
      corridorCells: showHistoryLayers ? corridorCells : [],
      geofences,
      playbackIso: showHistoryLayers ? playbackIso : null,
    })
  }, [readyMap, historyTracks, corridorCells, geofences, playbackIso, showHistoryLayers])
  const aisUsable =
    liveAis?.transportConnected &&
    !liveAis.state.requiresSnapshot &&
    liveAis.state.status?.connection_state === 'CONNECTED' &&
    liveAis.state.status.availability === 'AVAILABLE' &&
    liveAis.state.status.coverage.state === 'COVERED'
  const attributions = new Map(
    visibleVessels.map((position) => [
      `${position.provenance.source_slug}:${position.provenance.attribution_text}`,
      { url: position.provenance.source_url, label: position.provenance.attribution_text },
    ]),
  )
  const observationTimes = visibleVessels
    .map((position) => Date.parse(position.observed_at))
    .sort((a, b) => a - b)
  const aisStatus = liveAis?.state.status
  const statusAge = aisStatus ? (now - Date.parse(aisStatus.emitted_at)) / 1_000 : NaN
  const cacheAge =
    aisStatus?.source_state === 'CACHED' &&
    aisStatus.cache_age_seconds !== null &&
    Number.isFinite(statusAge)
      ? Math.max(0, Math.floor(aisStatus.cache_age_seconds + Math.max(0, statusAge)))
      : null

  return (
    <div className={`map-stage ${inspectMarine ? 'is-inspecting' : ''}`}>
      <div className="map-grid" aria-hidden="true" />
      <div ref={containerRef} className="map-canvas" aria-label="OceanScope 交互式海事地图" />
      {readyMap && selectedVessel && (
        <LiveAisFollowControl
          key={`${liveAis?.state.streamEpoch}:${liveAis?.state.snapshotSequence}:${selectedVessel.mmsi}`}
          map={readyMap}
          position={selectedVessel}
        />
      )}
      {basemapUnavailable && <div className="map-basemap-state">BASEMAP OFFLINE · WGS 84</div>}
      {liveAis && (
        <div className="map-ais-state" aria-label="AIS map layer status">
          <span>
            AIS{' '}
            {liveAis.transportConnected
              ? (liveAis.state.status?.source_state ?? 'OFFLINE')
              : 'OFFLINE'}
            {' · '}
            {liveAis.state.status?.coverage.state ?? 'DATA UNAVAILABLE'}
            {' · '}
            {aisUsable ? `${visibleVessels.length} observations` : 'positions not displayed'}
            {(liveAis.state.truncated ||
              Object.keys(liveAis.state.positions).length > LIVE_AIS_MAP_LIMIT) &&
              ' · TRUNCATED'}
          </span>
          {liveAis.state.status?.coverage.effective_at && (
            <span>Coverage effective {liveAis.state.status.coverage.effective_at}</span>
          )}
          {cacheAge !== null && <span>Cache age {cacheAge} s</span>}
          {observationTimes[0] !== undefined && (
            <span>
              Observed {new Date(observationTimes[0]).toISOString()} to{' '}
              {new Date(observationTimes.at(-1)!).toISOString()}
            </span>
          )}
          {attributions.size > 0 && (
            <span>
              Source{' '}
              {[...attributions].map(([key, attribution]) => {
                const href = safeExternalUrl(attribution.url)
                return href ? (
                  <a key={key} href={href} target="_blank" rel="noopener noreferrer">
                    {attribution.label}
                  </a>
                ) : (
                  <span key={key}>{attribution.label} </span>
                )
              })}
            </span>
          )}
        </div>
      )}
      <div className="coordinate-readout" aria-live="off">
        WGS 84&nbsp; {coordinates}
      </div>
    </div>
  )
}

function normalizeLongitude(lng: number): number {
  if (!Number.isFinite(lng)) return 0
  return ((((lng + 180) % 360) + 360) % 360) - 180
}

async function attachOpenStreetMap(map: MapLibreMap, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch('https://tile.openstreetmap.org/0/0/0.png', {
      cache: 'force-cache',
      signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
    })
    if (!response.ok || signal.aborted) return true
    map.addSource('osm', {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '&copy; OpenStreetMap contributors',
    })
    map.addLayer(
      {
        id: 'osm',
        type: 'raster',
        source: 'osm',
        paint: { 'raster-opacity': 0.62, 'raster-saturation': -0.7, 'raster-contrast': 0.2 },
      },
      'live-ais-vessel-points',
    )
    return false
  } catch {
    if (signal.aborted) return true
    return true
  }
}

function createPortMarkers(
  map: MapLibreMap,
  records: PortRecord[],
  visible: boolean,
  callbacks: RefObject<MapCallbacks>,
) {
  if (!visible) return []
  return records.flatMap((record) => {
    if (record.longitude === null || record.latitude === null) return []
    const element = markerElement('port', record.name)
    element.addEventListener('click', (event) => {
      event.stopPropagation()
      callbacks.current.onSelection({ kind: 'port', record })
    })
    return [new Marker({ element }).setLngLat([record.longitude, record.latitude]).addTo(map)]
  })
}

function createEarthquakeMarkers(
  map: MapLibreMap,
  records: EarthquakeRecord[],
  visible: boolean,
  callbacks: RefObject<MapCallbacks>,
) {
  if (!visible) return []
  return records.map((record) => {
    const size = Math.max(8, Math.min(22, 8 + (record.magnitude ?? 0) * 2))
    const element = markerElement('earthquake', record.place ?? record.event_id)
    element.style.width = `${size}px`
    element.style.height = `${size}px`
    element.addEventListener('click', (event) => {
      event.stopPropagation()
      callbacks.current.onSelection({ kind: 'earthquake', record })
    })
    return new Marker({ element }).setLngLat([record.longitude, record.latitude]).addTo(map)
  })
}

function createWeatherMarkers(
  map: MapLibreMap,
  stations: WeatherFieldStation[],
  visible: boolean,
  callbacks: RefObject<MapCallbacks>,
) {
  if (!visible) return []
  return stations.map((station) => {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'spatial-marker weather'
    const speedKn = station.wind_speed_kn
    const flowDeg = ((station.wind_direction_deg ?? 0) + 180) % 360
    const arrow = document.createElement('span')
    arrow.className = 'weather-arrow-glyph'
    arrow.textContent = '↑'
    arrow.style.transform = `rotate(${flowDeg.toFixed(0)}deg)`
    const label = document.createElement('span')
    label.textContent = speedKn !== null ? `${speedKn.toFixed(0)}kt` : '—'
    element.append(arrow, label)
    element.setAttribute(
      'aria-label',
      `${station.name} 风速 ${speedKn !== null ? `${speedKn.toFixed(1)} kt` : '未知'}`,
    )
    element.addEventListener('click', (event) => {
      event.stopPropagation()
      callbacks.current.onSelection({ kind: 'weather', station })
    })
    return new Marker({ element }).setLngLat([station.longitude, station.latitude]).addTo(map)
  })
}

function markerElement(kind: 'port' | 'earthquake', label: string) {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = `spatial-marker ${kind}`
  element.setAttribute('aria-label', label)
  return element
}

function clearMarkers(markers: Marker[]) {
  for (const marker of markers) marker.remove()
}

function syncAnalyticalLayers(
  map: MapLibreMap,
  payload: {
    historyTracks: VesselTrack[]
    corridorCells: HistoryCorridorCell[]
    geofences: GeofenceItem[]
    playbackIso: string | null
  },
) {
  const trackFeatures = payload.historyTracks.flatMap((track) =>
    track.segments
      .filter((segment) => segment.length >= 2)
      .map((segment) => ({
        type: 'Feature' as const,
        properties: { mmsi: track.mmsi, name: track.vessel_name ?? track.mmsi },
        geometry: {
          type: 'LineString' as const,
          coordinates: segment.map((pt) => [pt.longitude, pt.latitude]),
        },
      })),
  )
  const corridorFeatures = payload.corridorCells.map((cell) => ({
    type: 'Feature' as const,
    properties: { density: cell.density_share, positions: cell.position_count },
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [cell.min_longitude, cell.min_latitude],
          [cell.max_longitude, cell.min_latitude],
          [cell.max_longitude, cell.max_latitude],
          [cell.min_longitude, cell.max_latitude],
          [cell.min_longitude, cell.min_latitude],
        ],
      ],
    },
  }))
  const playbackMs = payload.playbackIso ? Date.parse(payload.playbackIso) : NaN
  const playbackFeatures = Number.isFinite(playbackMs)
    ? payload.historyTracks.flatMap((track) => {
        const allPts = track.segments.flat()
        const latest = allPts.filter((pt) => Date.parse(pt.observed_at) <= playbackMs).at(-1)
        if (!latest) return []
        return [
          {
            type: 'Feature' as const,
            properties: { mmsi: track.mmsi },
            geometry: {
              type: 'Point' as const,
              coordinates: [latest.longitude, latest.latitude],
            },
          },
        ]
      })
    : []
  const geofenceFeatures = payload.geofences.map((fence) => ({
    type: 'Feature' as const,
    properties: { name: fence.name },
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [fence.min_longitude, fence.min_latitude],
          [fence.max_longitude, fence.min_latitude],
          [fence.max_longitude, fence.max_latitude],
          [fence.min_longitude, fence.max_latitude],
          [fence.min_longitude, fence.min_latitude],
        ],
      ],
    },
  }))

  upsertGeoJson(map, 'oceanscope-corridors', corridorFeatures, {
    id: 'oceanscope-corridors-fill',
    type: 'fill',
    source: 'oceanscope-corridors',
    paint: {
      'fill-color': '#58c4dd',
      'fill-opacity': ['min', 0.55, ['max', 0.12, ['*', ['get', 'density'], 3.2]]],
    },
  })
  upsertGeoJson(map, 'oceanscope-tracks', trackFeatures, {
    id: 'oceanscope-tracks-line',
    type: 'line',
    source: 'oceanscope-tracks',
    paint: { 'line-color': '#e6b86b', 'line-width': 2, 'line-opacity': 0.85 },
  })
  upsertGeoJson(map, 'oceanscope-playback', playbackFeatures, {
    id: 'oceanscope-playback-dots',
    type: 'circle',
    source: 'oceanscope-playback',
    paint: {
      'circle-radius': 4.5,
      'circle-color': '#ffe08a',
      'circle-stroke-color': '#04111c',
      'circle-stroke-width': 1.2,
    },
  })
  upsertGeoJson(map, 'oceanscope-geofences', geofenceFeatures, {
    id: 'oceanscope-geofences-line',
    type: 'line',
    source: 'oceanscope-geofences',
    paint: {
      'line-color': '#b6a6eb',
      'line-width': 1.8,
      'line-dasharray': [3, 2],
    },
  })
}

function upsertGeoJson(
  map: MapLibreMap,
  sourceId: string,
  features: unknown[],
  layerSpec: Parameters<MapLibreMap['addLayer']>[0],
) {
  const collection = { type: 'FeatureCollection' as const, features }
  const existing = map.getSource(sourceId) as { setData?: (data: unknown) => void } | undefined
  if (existing && typeof existing.setData === 'function') {
    existing.setData(collection)
    return
  }
  try {
    map.addSource(sourceId, { type: 'geojson', data: collection as never })
    map.addLayer(layerSpec)
  } catch {
    // Style may still be initializing; next state sync will attach cleanly.
  }
}
