import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Anchor,
  BrainCircuit,
  ChevronLeft,
  ChevronRight,
  Clock3,
  CloudDownload,
  Compass,
  History,
  MapPin,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Ship,
  Wind,
} from 'lucide-react'

import type { PendingMapFocus } from './AppShell'
import type { AdminTabId } from './api/ops'

import {
  createGeofence,
  deleteGeofence,
  loadGeofences,
  loadHistoryCorridors,
  loadHistorySummary,
  loadHistoryTracks,
  loadIngestionRuns,
  loadIntelligencePresets,
  loadPortSummary,
  loadRiskIndicators,
  requestIntelligenceBrief,
  updateRiskReview,
  type GeofenceItem,
  type HistoryCorridorsData,
  type HistorySummaryData,
  type HistoryTracksData,
  type IngestionDiagnosticsData,
  type IntelligenceBriefData,
  type PortSummaryData,
  type RegionPreset,
  type RiskIndicator,
  type RiskIndicatorsData,
  type RiskReviewStatus,
} from './api/analytics'
import { fetchLiveFlights, type LiveAircraftRecord, type LiveFlightsResponse } from './api/aviation'
import {
  fetchAuroraSnapshot,
  fetchEonetEvents,
  fetchNdbcBuoys,
  type AuroraSnapshotResponse,
  type EonetEventRecord,
  type EonetSnapshotResponse,
  type NdbcBuoyRecord,
  type NdbcBuoysSnapshotResponse,
} from './api/earthLive'
import type { LiveAisPosition } from './api/liveAis'
import { openLiveAisSocket } from './api/liveAisSocket'
import {
  createInitialLiveAisState,
  pruneExpiredPositions,
  reduceLiveAisEvent,
} from './api/liveAisState'
import { safeExternalUrl } from './api/safeUrl'
import {
  fetchFintrafficAis,
  fetchGdacsHazards,
  fetchMaritimeCorridors,
  fetchRealShipVoyages,
  fetchRoutePlan,
  fetchSubmarineCables,
  type FintrafficAisResponse,
  type FintrafficVessel,
  type GdacsHazardEvent,
  type GdacsHazardResponse,
  type MaritimeCorridor,
  type MaritimeCorridorsResponse,
  type RealShipVoyage,
  type RealShipVoyagesResponse,
  type RoutePlanResponse,
  type SubmarineCable,
  type SubmarineCablesResponse,
} from './api/maritimeLive'
import {
  fetchLiveSatellites,
  fetchSatellitePasses,
  type SatelliteOrbitRecord,
  type SatellitePassEvent,
  type SatellitesSnapshotResponse,
} from './api/space'
import {
  loadCountryPorts,
  loadGlobalWeatherGrid,
  loadMarineForecast,
  loadPointWeather,
  loadSpatialSnapshot,
  loadWeatherField,
  refreshEarthquakesFeed,
  searchGlobalPorts,
  type EarthquakeRecord,
  type GlobalWeatherGridData,
  type LayerLoadState,
  type MarineForecastRecord,
  type PointWeatherData,
  type PortRecord,
  type SpatialSnapshot,
  type ViewportBounds,
  type WeatherFieldData,
} from './api/spatial'
import { loadPlatformStatus, type PlatformStatus, type SourceState } from './api/status'
import { AVIATION_HUB_NAME_ZH } from './components/aviationProfiles'
import { ErrorBoundary } from './components/ErrorBoundary'
import type { CameraTarget, DemoSceneItem, EarthLayerMode } from './components/GlobeWorkspace'
import type { MeasurePointDraft } from './components/globeInteractiveOverlays'
import { AreaTrendChart, DonutBreakdownChart, MetricRingGauge } from './components/HudCharts'
import { LiveAisStatusPanel } from './components/LiveAisStatusPanel'
import { LiveAisVesselInspector } from './components/LiveAisVesselInspector'
import { visibleLiveAisPositions } from './components/liveAisVesselLayer'
import type { MapSelection } from './components/MapWorkspace'
import { MultiDomainInspector, type MultiDomainSelection } from './components/MultiDomainInspector'
import { OceanScopeLogo } from './components/OceanScopeLogo'
import { OverviewMinimap } from './components/OverviewMinimap'
import { StateBadge } from './components/StateBadge'
import {
  DataProvenanceDrawer,
  HistoryAnalyticsDrawer,
  IntelligenceDrawer,
  RiskCenterDrawer,
  type LiveFeedHealthItem,
} from './components/WorkspaceDrawers'
import {
  decodeUnLocodeFunctions,
  getEarthquakeAssessment,
  getSeaWeatherAssessment,
} from './components/domainProfiles'
import { ALERT_LEVEL_ZH } from './components/zhLabels'

const MapWorkspace = lazy(async () => {
  const module = await import('./components/MapWorkspace')
  return { default: module.MapWorkspace }
})

const GlobeWorkspace = lazy(async () => {
  const module = await import('./components/GlobeWorkspace')
  return { default: module.GlobeWorkspace }
})

type SpatialMode = '3d' | '2d'
type ActiveView = 'overview' | 'history' | 'risk' | 'intelligence' | 'data'
type TrendTab = 'weather' | 'history' | 'seismic'
type RankTab =
  | 'viewport'
  | 'satellites'
  | 'voyages'
  | 'flights'
  | 'corridors'
  | 'cables'
  | 'buoys'
  | 'eonet'
  | 'hazards'
  | 'weather'
  | 'seismic'
  | 'countries'
type ToastTone = 'default' | 'teal' | 'coral' | 'emerald'
type FeedLoadStatus = 'loading' | 'ready' | 'unavailable'
type FeedKey =
  | 'satellites'
  | 'voyages'
  | 'cables'
  | 'buoys'
  | 'eonet'
  | 'flights'
  | 'corridors'
  | 'hazards'
  | 'aurora'
  | 'fintraffic'

const INITIAL_FEED_STATUS: Record<FeedKey, FeedLoadStatus> = {
  satellites: 'loading',
  voyages: 'loading',
  cables: 'loading',
  buoys: 'loading',
  eonet: 'loading',
  flights: 'loading',
  corridors: 'loading',
  hazards: 'loading',
  aurora: 'loading',
  fintraffic: 'loading',
}

type PlatformView =
  | { kind: 'loading' }
  | { kind: 'ready'; status: PlatformStatus }
  | { kind: 'error'; message: string }

type MissionPresetId = 'all' | 'maritime' | 'hazards' | 'space'

export interface AppProps {
  onOpenAdmin?: (tab?: AdminTabId) => void
  initialFocus?: PendingMapFocus | null
}

export function App({ onOpenAdmin, initialFocus = null }: AppProps = {}) {
  const [activeView, setActiveView] = useState<ActiveView>('overview')
  const [missionPreset, setMissionPreset] = useState<MissionPresetId>('all')
  const [tourStepIdx, setTourStepIdx] = useState(0)
  const [tourStepLabel, setTourStepLabel] = useState('')
  const [minimalMode, setMinimalMode] = useState(false)
  const [trendTab, setTrendTab] = useState<TrendTab>('weather')
  const [rankTab, setRankTab] = useState<RankTab>('viewport')
  const [searchTerm, setSearchTerm] = useState('')
  const [globalSearchResults, setGlobalSearchResults] = useState<PortRecord[]>([])
  const [globalSearchQuery, setGlobalSearchQuery] = useState('')
  const [globalSearchStatus, setGlobalSearchStatus] = useState<
    'idle' | 'loading' | 'ready' | 'unavailable'
  >('idle')
  const [searchActiveIdx, setSearchActiveIdx] = useState(-1)
  const [searchOpen, setSearchOpen] = useState(false)
  const searchBlurTimerRef = useRef<number | null>(null)
  const [countryFocusPorts, setCountryFocusPorts] = useState<{
    code: string
    records: PortRecord[]
  } | null>(null)
  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null)
  const [clockText, setClockText] = useState(() => formatFullUtc(new Date()))
  const [actionToast, setActionToast] = useState<{ text: string; tone: ToastTone } | null>(null)

  const [liveAis, setLiveAis] = useState(createInitialLiveAisState)
  const [liveAisTransportConnected, setLiveAisTransportConnected] = useState(false)
  const [liveAisTransportIssue, setLiveAisTransportIssue] = useState<string | null>(null)
  const [liveAisReconnectKey, setLiveAisReconnectKey] = useState(0)
  const [liveAisNowMs, setLiveAisNowMs] = useState(() => Date.now())
  const liveAisBackoffRef = useRef(0)
  const [selectedLiveAisMmsi, setSelectedLiveAisMmsi] = useState<string | null>(null)

  const [platform, setPlatform] = useState<PlatformView>({ kind: 'loading' })
  const [refreshKey, setRefreshKey] = useState(0)
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(true)
  const [syncingFeeds, setSyncingFeeds] = useState(false)
  const [bounds, setBounds] = useState<ViewportBounds | null>(null)
  const boundsRef = useRef<ViewportBounds | null>(null)
  const spatialSeqRef = useRef(0)
  const [spatial, setSpatial] = useState<SpatialSnapshot | null>(null)
  const [spatialLoading, setSpatialLoading] = useState(false)
  const [selected, setSelected] = useState<MapSelection | null>(null)
  const [marine, setMarine] = useState<LayerLoadState<MarineForecastRecord> | null>(null)
  const [pointWeather, setPointWeather] = useState<PointWeatherData | null>(null)
  const [pointWeatherLoading, setPointWeatherLoading] = useState(false)
  const [weatherField, setWeatherField] = useState<WeatherFieldData | null>(null)
  const [globalGrid, setGlobalGrid] = useState<GlobalWeatherGridData | null>(null)
  const [earthMode, setEarthMode] = useState<EarthLayerMode>('satellite')
  const [feedStatuses, setFeedStatuses] =
    useState<Record<FeedKey, FeedLoadStatus>>(INITIAL_FEED_STATUS)

  // Async action cancellation refs to prevent stale response overwrites
  const measureAbortRef = useRef<AbortController | null>(null)
  const passesAbortRef = useRef<AbortController | null>(null)
  const countryAbortRef = useRef<AbortController | null>(null)
  const briefAbortRef = useRef<AbortController | null>(null)
  const reviewAbortRef = useRef<AbortController | null>(null)
  const [riskActionError, setRiskActionError] = useState<string | null>(null)
  const [intelActionError, setIntelActionError] = useState<string | null>(null)

  // Interactive Spatial Layers
  const [portsVisible, setPortsVisible] = useState(true)
  const [earthquakesVisible, setEarthquakesVisible] = useState(true)
  const [weatherVisible, setWeatherVisible] = useState(true)
  const [vesselsVisible, setVesselsVisible] = useState(true)
  const [flightsVisible, setFlightsVisible] = useState(true)
  const [hazardsVisible, setHazardsVisible] = useState(true)
  const [corridorsVisible, setCorridorsVisible] = useState(true)
  const [satellitesVisible, setSatellitesVisible] = useState(true)
  const [voyagesVisible, setVoyagesVisible] = useState(true)
  const [cablesVisible, setCablesVisible] = useState(true)
  const [auroraVisible, setAuroraVisible] = useState(true)
  const [eonetVisible, setEonetVisible] = useState(true)
  const [buoysVisible, setBuoysVisible] = useState(true)
  const [tourActive, setTourActive] = useState(false)
  const [inspectMarine, setInspectMarine] = useState(false)
  const [spatialMode, setSpatialMode] = useState<SpatialMode>(initialSpatialMode)
  const [rendererNotice, setRendererNotice] = useState<string | null>(null)

  // Multi-domain real live feeds
  const [flightsData, setFlightsData] = useState<LiveFlightsResponse | null>(null)
  const [hazardsData, setHazardsData] = useState<GdacsHazardResponse | null>(null)
  const [fintrafficData, setFintrafficData] = useState<FintrafficAisResponse | null>(null)
  const [corridorsData, setCorridorsData] = useState<MaritimeCorridorsResponse | null>(null)
  const [satellitesData, setSatellitesData] = useState<SatellitesSnapshotResponse | null>(null)
  const [voyagesData, setVoyagesData] = useState<RealShipVoyagesResponse | null>(null)
  const [cablesData, setCablesData] = useState<SubmarineCablesResponse | null>(null)
  const [auroraData, setAuroraData] = useState<AuroraSnapshotResponse | null>(null)
  const [eonetData, setEonetData] = useState<EonetSnapshotResponse | null>(null)
  const [buoysData, setBuoysData] = useState<NdbcBuoysSnapshotResponse | null>(null)
  const [measureMode, setMeasureMode] = useState(false)
  const [measureOrigin, setMeasureOrigin] = useState<MeasurePointDraft | null>(null)
  const [routePlan, setRoutePlan] = useState<RoutePlanResponse | null>(null)
  const [highlightedPass, setHighlightedPass] = useState<{
    observer: { latitude: number; longitude: number }
    pass: SatellitePassEvent
  } | null>(null)
  const [timeOffsetMinutes, setTimeOffsetMinutes] = useState(0)
  const [multiSelection, setMultiSelection] = useState<MultiDomainSelection | null>(null)

  // Phase 4/5/6/8/B3 real backend analytical states
  const [portSummary, setPortSummary] = useState<PortSummaryData | null>(null)
  const [ingestionRuns, setIngestionRuns] = useState<IngestionDiagnosticsData | null>(null)
  const [historySummary, setHistorySummary] = useState<HistorySummaryData | null>(null)
  const [historyTracks, setHistoryTracks] = useState<HistoryTracksData | null>(null)
  const [historyCorridors, setHistoryCorridors] = useState<HistoryCorridorsData | null>(null)
  const [playbackIso, setPlaybackIso] = useState<string | null>(null)
  const [riskData, setRiskData] = useState<RiskIndicatorsData | null>(null)
  const [geofences, setGeofences] = useState<GeofenceItem[]>([])
  const [intelPresets, setIntelPresets] = useState<RegionPreset[]>([])
  const [intelBrief, setIntelBrief] = useState<IntelligenceBriefData | null>(null)
  const [intelLoading, setIntelLoading] = useState(false)

  const tourDataRef = useRef({
    satellitesData,
    hazardsData,
    voyagesData,
  })
  useEffect(() => {
    tourDataRef.current = { satellitesData, hazardsData, voyagesData }
  }, [satellitesData, hazardsData, voyagesData])

  useEffect(() => {
    boundsRef.current = bounds
  }, [bounds])

  // Cleanup pending async requests & timers on unmount
  useEffect(() => {
    return () => {
      measureAbortRef.current?.abort()
      passesAbortRef.current?.abort()
      countryAbortRef.current?.abort()
      briefAbortRef.current?.abort()
      reviewAbortRef.current?.abort()
      if (searchBlurTimerRef.current !== null) {
        window.clearTimeout(searchBlurTimerRef.current)
      }
    }
  }, [])

  // Periodically prune expired Live AIS vessels (>5 min) and advance freshness clock
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now()
      setLiveAisNowMs(now)
      setLiveAis((state) => pruneExpiredPositions(state, now))
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [])

  const notify = useCallback((text: string, tone: ToastTone = 'default') => {
    setActionToast({ text, tone })
  }, [])

  useEffect(() => {
    if (!actionToast) return
    const id = window.setTimeout(() => setActionToast(null), 3400)
    return () => window.clearTimeout(id)
  }, [actionToast])

  useEffect(() => {
    const timer = window.setInterval(() => setClockText(formatFullUtc(new Date())), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const focusCoordinate = useCallback(
    (
      longitude: number,
      latitude: number,
      label: string,
      distance = 2.45,
      preserveDistance = false,
    ) => {
      setCameraTarget({ longitude, latitude, label, distance, preserveDistance, nonce: Date.now() })
    },
    [],
  )

  const refresh = useCallback(() => {
    setLiveAis(createInitialLiveAisState())
    setLiveAisTransportConnected(false)
    setLiveAisTransportIssue(null)
    setPlatform({ kind: 'loading' })
    setSpatial(null)
    setSelected(null)
    setMultiSelection(null)
    setSelectedLiveAisMmsi(null)
    setMarine(null)
    setPointWeather(null)
    setCountryFocusPorts(null)
    setRefreshKey((value) => value + 1)
    notify('正在重新加载全部实时与数据库源…', 'default')
  }, [notify])

  const syncOfficialFeeds = useCallback(async () => {
    if (syncingFeeds) return
    setSyncingFeeds(true)
    notify('正在向 USGS 地震局与 Open-Meteo 拉取最新官方数据…', 'teal')
    try {
      const [
        eqReport,
        freshWeather,
        freshGlobal,
        freshFlights,
        freshHazards,
        freshFintraffic,
        freshCorridors,
        freshSatellites,
        freshVoyages,
        freshCables,
        freshAurora,
        freshEonet,
        freshBuoys,
      ] = await Promise.all([
        refreshEarthquakesFeed('day'),
        loadWeatherField(true),
        loadGlobalWeatherGrid(true),
        fetchLiveFlights({ refresh: true }).catch(() => null),
        fetchGdacsHazards({ refresh: true }).catch(() => null),
        fetchFintrafficAis({ refresh: true, limit: 400 }).catch(() => null),
        fetchMaritimeCorridors().catch(() => null),
        fetchLiveSatellites({ refresh: true }).catch(() => null),
        fetchRealShipVoyages({ refresh: true }).catch(() => null),
        fetchSubmarineCables({ refresh: true }).catch(() => null),
        fetchAuroraSnapshot({ refresh: true }).catch(() => null),
        fetchEonetEvents({ refresh: true }).catch(() => null),
        fetchNdbcBuoys({ refresh: true }).catch(() => null),
      ])
      if (freshWeather && Array.isArray(freshWeather.stations)) {
        setWeatherField(freshWeather)
      }
      if (freshGlobal && Array.isArray(freshGlobal.cells)) {
        setGlobalGrid(freshGlobal)
      }
      if (freshFlights && Array.isArray(freshFlights.flights)) {
        setFlightsData(freshFlights)
        setFeedStatuses((prev) => ({ ...prev, flights: 'ready' }))
      }
      if (freshHazards && Array.isArray(freshHazards.events)) {
        setHazardsData(freshHazards)
        setFeedStatuses((prev) => ({ ...prev, hazards: 'ready' }))
      }
      if (freshFintraffic && Array.isArray(freshFintraffic.vessels)) {
        setFintrafficData(freshFintraffic)
        setFeedStatuses((prev) => ({ ...prev, fintraffic: 'ready' }))
      }
      if (freshCorridors && Array.isArray(freshCorridors.corridors)) {
        setCorridorsData(freshCorridors)
        setFeedStatuses((prev) => ({ ...prev, corridors: 'ready' }))
      }
      if (freshSatellites && Array.isArray(freshSatellites.satellites)) {
        setSatellitesData(freshSatellites)
        setFeedStatuses((prev) => ({ ...prev, satellites: 'ready' }))
      }
      if (freshVoyages && Array.isArray(freshVoyages.voyages)) {
        setVoyagesData(freshVoyages)
        setFeedStatuses((prev) => ({ ...prev, voyages: 'ready' }))
      }
      if (freshCables && Array.isArray(freshCables.cables)) {
        setCablesData(freshCables)
        setFeedStatuses((prev) => ({ ...prev, cables: 'ready' }))
      }
      if (freshAurora && Array.isArray(freshAurora.points)) {
        setAuroraData(freshAurora)
        setFeedStatuses((prev) => ({ ...prev, aurora: 'ready' }))
      }
      if (freshEonet && Array.isArray(freshEonet.events)) {
        setEonetData(freshEonet)
        setFeedStatuses((prev) => ({ ...prev, eonet: 'ready' }))
      }
      if (freshBuoys && Array.isArray(freshBuoys.buoys)) {
        setBuoysData(freshBuoys)
        setFeedStatuses((prev) => ({ ...prev, buoys: 'ready' }))
      }

      // Refresh only DB-backed status/runs/risk & current viewport (avoid full 22-request storm & WS teardown)
      const currentBounds = boundsRef.current
      const seq = ++spatialSeqRef.current
      void Promise.all([
        loadPlatformStatus().catch(() => null),
        loadIngestionRuns(undefined, 25).catch(() => null),
        loadRiskIndicators().catch(() => null),
        currentBounds
          ? loadSpatialSnapshot(currentBounds).catch(() => null)
          : Promise.resolve(null),
      ]).then(([nextStatus, nextRuns, nextRisks, nextSpatial]) => {
        if (nextStatus) setPlatform({ kind: 'ready', status: nextStatus })
        if (nextRuns) setIngestionRuns(nextRuns)
        if (nextRisks) setRiskData(nextRisks)
        if (nextSpatial && spatialSeqRef.current === seq) setSpatial(nextSpatial)
      })

      if (eqReport && freshWeather) {
        notify(
          `官源同步成功：USGS 24h 地震 ${eqReport.records_accepted} 条 · 全球气象网格 ${freshGlobal?.cells.length ?? 0} 点`,
          'emerald',
        )
      } else if (eqReport) {
        notify(`USGS 地震已更新 (${eqReport.records_accepted} 条)，气象风场暂不可用`, 'default')
      } else if (freshWeather) {
        notify(`海洋风场已刷新 (${freshWeather.stations.length} 航道)，USGS 刷新失败`, 'default')
      } else {
        notify('官方源同步失败（网络或上游暂不可达，未填充假数据）', 'coral')
      }
    } finally {
      setSyncingFeeds(false)
    }
  }, [notify, syncingFeeds])

  const clearSelection = useCallback(() => {
    setSelected(null)
    setMultiSelection(null)
    setSelectedLiveAisMmsi(null)
    setMarine(null)
    setPointWeather(null)
    setHighlightedPass(null)
  }, [])

  const selectMapItem = useCallback(
    (selection: MapSelection) => {
      setMarine(null)
      setPointWeather(null)
      setPointWeatherLoading(selection.kind === 'coordinate' || selection.kind === 'weather')
      setSelectedLiveAisMmsi(null)
      setMultiSelection(null)
      setHighlightedPass(null)
      setSelected(selection)
      if (
        selection.kind === 'port' &&
        selection.record.longitude !== null &&
        selection.record.latitude !== null
      ) {
        focusCoordinate(
          selection.record.longitude,
          selection.record.latitude,
          selection.record.name,
          2.45,
          true,
        )
        notify(
          `已选中港口：${selection.record.name} (${selection.record.un_locode ?? selection.record.country_code})`,
        )
      } else if (selection.kind === 'earthquake') {
        focusCoordinate(
          selection.record.longitude,
          selection.record.latitude,
          selection.record.place ?? selection.record.event_id,
          2.45,
          true,
        )
        notify(
          `地震事件 M${selection.record.magnitude?.toFixed(1) ?? '—'} · ${selection.record.place ?? selection.record.event_id}`,
          'coral',
        )
      } else if (selection.kind === 'weather') {
        focusCoordinate(
          selection.station.longitude,
          selection.station.latitude,
          selection.station.name,
          2.45,
          true,
        )
        setTrendTab('weather')
        notify(
          `${selection.station.name} 实时风场 ${selection.station.wind_speed_kn?.toFixed(1) ?? '—'} kt · 浪高 ${selection.station.wave_height_m?.toFixed(2) ?? '—'} m`,
          'teal',
        )
      } else if (selection.kind === 'coordinate') {
        notify(
          `正在查询 ${selection.latitude.toFixed(2)}°, ${selection.longitude.toFixed(2)}° 的 Open-Meteo 气象海况…`,
          'teal',
        )
      }
    },
    [focusCoordinate, notify],
  )

  const selectLiveAisPosition = useCallback(
    (position: LiveAisPosition) => {
      setMarine(null)
      setPointWeather(null)
      setSelected(null)
      setMultiSelection(null)
      setHighlightedPass(null)
      setSelectedLiveAisMmsi(position.mmsi)
      setSpatialMode('2d')
      notify(`已选中实时船舶 MMSI ${position.mmsi}（可点击“定位船舶 / 跟随船舶”）`, 'emerald')
    },
    [notify],
  )

  const selectLiveFlight = useCallback(
    (flight: LiveAircraftRecord) => {
      setSelected(null)
      setSelectedLiveAisMmsi(null)
      setMarine(null)
      setPointWeather(null)
      setHighlightedPass(null)
      setMultiSelection({
        kind: 'flight',
        flight,
        sourceState: flightsData?.source_state ?? 'OFFLINE',
        attribution: flightsData?.attribution_text ?? 'adsb.lol (ODbL 1.0) + adsbdb.com',
        coverage: flightsData?.coverage ?? '9 个国际枢纽空域（250 NM）',
      })
      focusCoordinate(
        flight.longitude,
        flight.latitude,
        flight.callsign ?? flight.icao_hex,
        2.35,
        true,
      )
      const routeText = flight.route
        ? ` · ${flight.route.origin_iata ?? flight.route.origin_icao}→${flight.route.destination_iata ?? flight.route.destination_icao}`
        : ''
      notify(
        `航班 ${flight.callsign ?? flight.icao_hex}${routeText}（${flight.altitude_ft !== null ? `${flight.altitude_ft.toLocaleString()} 英尺` : '高度未知'}）`,
        'default',
      )
    },
    [flightsData, focusCoordinate, notify],
  )

  const selectGdacsHazard = useCallback(
    (hazard: GdacsHazardEvent) => {
      setSelected(null)
      setSelectedLiveAisMmsi(null)
      setMarine(null)
      setPointWeather(null)
      setHighlightedPass(null)
      setMultiSelection({
        kind: 'hazard',
        hazard,
        sourceState: hazardsData?.source_state ?? 'OFFLINE',
        attribution: hazardsData?.attribution_text ?? 'UN / European Commission GDACS',
      })
      focusCoordinate(hazard.longitude, hazard.latitude, hazard.name, 2.35, true)
      notify(
        `GDACS ${ALERT_LEVEL_ZH[hazard.alert_level] ?? hazard.alert_level}：${hazard.name}`,
        'coral',
      )
    },
    [focusCoordinate, hazardsData, notify],
  )

  const selectFintrafficVessel = useCallback(
    (vessel: FintrafficVessel) => {
      setSelected(null)
      setSelectedLiveAisMmsi(null)
      setMarine(null)
      setPointWeather(null)
      setHighlightedPass(null)
      setMultiSelection({
        kind: 'fintraffic',
        vessel,
        sourceState: fintrafficData?.source_state ?? 'OFFLINE',
        attribution:
          fintrafficData?.attribution_text ?? 'Fintraffic (meri.digitraffic.fi), CC BY 4.0',
        coverage: fintrafficData?.coverage ?? '芬兰水域与波罗的海 AIS 网络',
      })
      focusCoordinate(vessel.longitude, vessel.latitude, vessel.name ?? vessel.mmsi, 2.15, true)
      notify(
        `Fintraffic 实船：${vessel.name ?? `MMSI ${vessel.mmsi}`} · ${vessel.sog_kn?.toFixed(1) ?? '—'} kt`,
        'emerald',
      )
    },
    [fintrafficData, focusCoordinate, notify],
  )

  const selectMaritimeCorridor = useCallback(
    (corridor: MaritimeCorridor) => {
      setSelected(null)
      setSelectedLiveAisMmsi(null)
      setMarine(null)
      setPointWeather(null)
      setHighlightedPass(null)
      setMultiSelection({
        kind: 'corridor',
        corridor,
        weatherState: corridorsData?.weather_source_state ?? 'OFFLINE',
        attribution:
          corridorsData?.attribution_text ?? 'UN/LOCODE 参考海运走廊 + Open-Meteo MODEL DATA',
      })
      const mid = corridor.waypoints[Math.floor(corridor.waypoints.length / 2)]
      if (mid) focusCoordinate(mid.longitude, mid.latitude, corridor.name, 2.45, true)
      notify(`${corridor.name} · ${corridor.sea_state_summary}`, 'teal')
    },
    [corridorsData, focusCoordinate, notify],
  )

  const selectSatellite = useCallback(
    (satellite: SatelliteOrbitRecord) => {
      setSelected(null)
      setSelectedLiveAisMmsi(null)
      setMarine(null)
      setPointWeather(null)
      setHighlightedPass(null)
      setTourActive(false)
      setMultiSelection({
        kind: 'satellite',
        satellite,
        sourceState: satellitesData?.source_state ?? 'OFFLINE',
        attribution: satellitesData?.attribution_text ?? 'CelesTrak NORAD GP Ephemeris',
      })
      focusCoordinate(satellite.longitude, satellite.latitude, satellite.display_name, 3.28, false)
      notify(
        `在轨航天器：${satellite.display_name} · 高度 ${Math.round(satellite.altitude_km)} km · 速度 ${satellite.velocity_kms.toFixed(2)} km/s`,
        'default',
      )
    },
    [focusCoordinate, notify, satellitesData],
  )

  const selectRealVoyage = useCallback(
    (voyage: RealShipVoyage) => {
      setSelected(null)
      setSelectedLiveAisMmsi(null)
      setMarine(null)
      setPointWeather(null)
      setHighlightedPass(null)
      setTourActive(false)
      setMultiSelection({
        kind: 'voyage',
        voyage,
        sourceState: voyagesData?.source_state ?? 'OFFLINE',
        attribution:
          voyagesData?.attribution_text ??
          'Fintraffic (CC BY 4.0) 实船靠港计划 + UNECE UN/LOCODE 真实港口坐标',
      })
      const mid = voyage.waypoints[Math.floor(voyage.waypoints.length / 2)]
      if (mid) focusCoordinate(mid.longitude, mid.latitude, voyage.vessel_name, 2.08, false)
      const chain = voyage.stops.map((s) => s.un_locode).join(' → ')
      notify(`真实单船航次：${voyage.vessel_name} (${chain})`, 'emerald')
    },
    [focusCoordinate, notify, voyagesData],
  )

  const selectSubmarineCable = useCallback(
    (cable: SubmarineCable) => {
      setSelected(null)
      setSelectedLiveAisMmsi(null)
      setMarine(null)
      setPointWeather(null)
      setHighlightedPass(null)
      setTourActive(false)
      setMultiSelection({
        kind: 'cable',
        cable,
        sourceState: cablesData?.source_state ?? 'OFFLINE',
        attribution: cablesData?.attribution_text ?? 'TeleGeography Submarine Cable Map',
      })
      const firstSeg = cable.segments[0]
      const mid = firstSeg?.[Math.floor(firstSeg.length / 2)]
      if (mid) focusCoordinate(mid.longitude, mid.latitude, cable.name, 2.55, false)
      notify(
        `海底光缆干线：${cable.name}（约 ${cable.length_km_est.toLocaleString()} km · ${cable.segments.length} 段）`,
        'coral',
      )
    },
    [cablesData, focusCoordinate, notify],
  )

  const selectEonetEvent = useCallback(
    (event: EonetEventRecord) => {
      setSelected(null)
      setSelectedLiveAisMmsi(null)
      setMarine(null)
      setPointWeather(null)
      setHighlightedPass(null)
      setTourActive(false)
      setMultiSelection({
        kind: 'eonet',
        event,
        sourceState: eonetData?.source_state ?? 'OFFLINE',
        attribution: eonetData?.attribution_text ?? 'NASA Earth Observatory EONET v3',
      })
      focusCoordinate(event.longitude, event.latitude, event.title, 2.25, false)
      notify(`NASA 自然异动：${event.title}`, 'coral')
    },
    [eonetData, focusCoordinate, notify],
  )

  const selectNdbcBuoy = useCallback(
    (buoy: NdbcBuoyRecord) => {
      setSelected(null)
      setSelectedLiveAisMmsi(null)
      setMarine(null)
      setPointWeather(null)
      setHighlightedPass(null)
      setTourActive(false)
      setMultiSelection({
        kind: 'buoy',
        buoy,
        sourceState: buoysData?.source_state ?? 'OFFLINE',
        attribution: buoysData?.attribution_text ?? 'NOAA National Data Buoy Center (NDBC)',
      })
      focusCoordinate(buoy.longitude, buoy.latitude, `浮标 #${buoy.station_id}`, 2.18, false)
      notify(
        `NOAA 实体浮标 #${buoy.station_id} · 浪 ${buoy.wave_height_m !== null ? `${buoy.wave_height_m.toFixed(1)}m` : '—'} · 风 ${buoy.wind_speed_kn !== null ? `${buoy.wind_speed_kn.toFixed(0)}kt` : '—'}`,
        'emerald',
      )
    },
    [buoysData, focusCoordinate, notify],
  )

  const inspectAurora = useCallback(() => {
    if (!auroraData) return
    setSelected(null)
    setSelectedLiveAisMmsi(null)
    setMarine(null)
    setPointWeather(null)
    setHighlightedPass(null)
    setTourActive(false)
    setAuroraVisible(true)
    setMultiSelection({ kind: 'aurora', aurora: auroraData })
    focusCoordinate(18, 70, '北极极光椭圆', 3.1, false)
    notify(
      `NOAA 空间天气：${auroraData.storm_scale} · 北极光最高 ${auroraData.max_probability_north}% / 南极光最高 ${auroraData.max_probability_south}%`,
      'emerald',
    )
  }, [auroraData, focusCoordinate, notify])

  const handleMeasurePoint = useCallback(
    async (point: MeasurePointDraft) => {
      if (!measureOrigin) {
        setMeasureOrigin(point)
        setRoutePlan(null)
        notify(`起点已选：${point.label} · 请点击地球上任意港口或海域作为终点`, 'teal')
        return
      }
      measureAbortRef.current?.abort()
      const controller = new AbortController()
      measureAbortRef.current = controller
      setMeasureMode(false)
      notify(`正在计算 ${measureOrigin.label} ↔ ${point.label} 大圆航程与沿线海况风险…`, 'teal')
      try {
        const plan = await fetchRoutePlan({
          fromLat: measureOrigin.latitude,
          fromLon: measureOrigin.longitude,
          toLat: point.latitude,
          toLon: point.longitude,
          fromLabel: measureOrigin.label,
          toLabel: point.label,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        setRoutePlan(plan)
        setSelected(null)
        setSelectedLiveAisMmsi(null)
        setHighlightedPass(null)
        setMultiSelection({ kind: 'route', plan })
        const mid = plan.waypoints[Math.floor(plan.waypoints.length / 2)]
        if (mid)
          focusCoordinate(
            mid.longitude,
            mid.latitude,
            `${plan.from_label}→${plan.to_label}`,
            2.75,
            false,
          )
        notify(
          `航线规划完成：${plan.distance_nm.toLocaleString()} 海里（18 节约 ${plan.eta_estimates[1]?.days.toFixed(1) ?? '—'} 天）`,
          'emerald',
        )
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
        if (!controller.signal.aborted) {
          setMeasureOrigin(null)
          notify('航线规划请求失败，请检查后端服务状态', 'coral')
        }
      }
    },
    [focusCoordinate, measureOrigin, notify],
  )

  const handleStartMeasureFrom = useCallback(
    (lat: number, lon: number, label: string) => {
      setSpatialMode('3d')
      setMeasureOrigin({ latitude: lat, longitude: lon, label })
      setRoutePlan(null)
      setHighlightedPass(null)
      setMeasureMode(true)
      notify(`已将 ${label} 设为测距起点，请在三维地球点击任意终点港口或海域`, 'teal')
    },
    [notify],
  )

  const handlePredictPasses = useCallback(
    async (lat: number, lon: number, label: string) => {
      passesAbortRef.current?.abort()
      const controller = new AbortController()
      passesAbortRef.current = controller
      notify(`正在基于 CelesTrak 星历推演 ${label} 未来 24h 空间站/卫星过境…`, 'teal')
      try {
        const snapshot = await fetchSatellitePasses({
          latitude: lat,
          longitude: lon,
          hours: 24,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        const stationIdx = snapshot.passes.findIndex((p) => p.category === 'station')
        const activeIdx = stationIdx >= 0 ? stationIdx : 0
        const activePass = snapshot.passes[activeIdx] ?? null
        setSelected(null)
        setSelectedLiveAisMmsi(null)
        setSpatialMode('3d')
        setSatellitesVisible(true)
        setMultiSelection({ kind: 'passes', label, snapshot, activePassIndex: activeIdx })
        setHighlightedPass(
          activePass ? { observer: { latitude: lat, longitude: lon }, pass: activePass } : null,
        )
        focusCoordinate(lon, lat, `${label} 卫星过境`, 3.08, false)
        notify(
          snapshot.total_passes > 0
            ? `已预测 ${label} 未来 24h 共 ${snapshot.total_passes} 次重点过境（已高亮首条过境弧）`
            : `${label} 未来 24h 暂无仰角 ≥ 10° 重点卫星过境`,
          'emerald',
        )
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
        if (!controller.signal.aborted) {
          notify('卫星过境预测暂不可用（CelesTrak 星历未就绪）', 'coral')
        }
      }
    },
    [focusCoordinate, notify],
  )

  const selectSpatialMode = useCallback(
    (mode: SpatialMode) => {
      setRendererNotice(null)
      setSpatialMode(mode)
      notify(mode === '3d' ? '已切换至 3D 全球数字地球视图' : '已切换至 2D MapLibre 海图视图')
    },
    [notify],
  )

  const fallBackTo2d = useCallback(() => {
    setRendererNotice('3D WEBGL 不可用，已切换到 2D 地图')
    setSpatialMode('2d')
  }, [])

  // Live AIS same-origin WebSocket with bounded exponential-backoff auto-reconnect
  useEffect(() => {
    if (import.meta.env.VITE_STATIC_PAGES_MODE === 'true') {
      return
    }
    const controller = new AbortController()
    let socket: ReturnType<typeof openLiveAisSocket> | null = null
    let reconnectTimer: number | null = null

    const scheduleReconnect = () => {
      if (controller.signal.aborted || reconnectTimer !== null) return
      const attempt = Math.min(liveAisBackoffRef.current, 4)
      const delayMs = Math.min(30_000, 2_000 * 2 ** attempt)
      liveAisBackoffRef.current = attempt + 1
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null
        if (!controller.signal.aborted) {
          setLiveAisReconnectKey((v) => v + 1)
        }
      }, delayMs)
    }

    try {
      socket = openLiveAisSocket({
        pageUrl: window.location.href,
        signal: controller.signal,
        onEvent: (event) => {
          setLiveAis((state) => {
            const next = reduceLiveAisEvent(state, event)
            if (next.requiresSnapshot && !state.requiresSnapshot) {
              scheduleReconnect()
            }
            return next
          })
        },
        onConnectionChange: (connected) => {
          setLiveAisTransportConnected(connected)
          if (connected) {
            liveAisBackoffRef.current = 0
            setLiveAisTransportIssue(null)
          } else if (!controller.signal.aborted) {
            scheduleReconnect()
          }
        },
        onMalformedFrame: () =>
          setLiveAisTransportIssue('实时船舶 WebSocket 收到不支持的帧格式，连接已关闭。'),
      })
    } catch {
      queueMicrotask(() => {
        if (!controller.signal.aborted) {
          setLiveAisTransportIssue('无法建立实时船舶 WebSocket 连接。')
          scheduleReconnect()
        }
      })
    }
    return () => {
      controller.abort()
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
      socket?.close()
    }
  }, [refreshKey, liveAisReconnectKey])

  // Platform status + Phase 4/5/6/8/B3 analytical summaries + Open-Meteo global wind/wave vector field
  useEffect(() => {
    const controller = new AbortController()
    void loadPlatformStatus(controller.signal)
      .then((status) => setPlatform({ kind: 'ready', status }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setPlatform({
            kind: 'error',
            message: error instanceof Error ? error.message : '平台状态请求失败',
          })
        }
      })

    void Promise.all([
      loadPortSummary(controller.signal),
      loadIngestionRuns(controller.signal, 25),
      loadHistorySummary(2, controller.signal),
      loadHistoryTracks(18, controller.signal),
      loadHistoryCorridors(0.15, controller.signal),
      loadRiskIndicators(controller.signal),
      loadGeofences(controller.signal),
      loadIntelligencePresets(controller.signal),
      loadWeatherField(false, controller.signal),
      loadGlobalWeatherGrid(false, controller.signal),
    ])
      .then(([pSum, runs, hSum, hTracks, hCorr, risks, fences, presets, wField, gGrid]) => {
        if (controller.signal.aborted) return
        setPortSummary(pSum)
        setIngestionRuns(runs)
        setHistorySummary(hSum)
        setHistoryTracks(hTracks)
        setHistoryCorridors(hCorr)
        if (hSum?.coverage.latest_at) setPlaybackIso(hSum.coverage.latest_at)
        setRiskData(risks)
        setGeofences(fences ?? [])
        setIntelPresets(presets ?? [])
        setWeatherField(wField && Array.isArray(wField.stations) ? wField : null)
        setGlobalGrid(gGrid && Array.isArray(gGrid.cells) ? gGrid : null)
      })
      .catch(() => {
        // Optional analytical feeds degrade cleanly to DATA UNAVAILABLE.
      })

    // Non-blocking multi-domain real feeds with explicit ready/unavailable tracking
    const markFeed = (key: FeedKey, status: FeedLoadStatus) => {
      if (!controller.signal.aborted) {
        setFeedStatuses((prev) => (prev[key] === status ? prev : { ...prev, [key]: status }))
      }
    }
    void fetchMaritimeCorridors({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data.corridors)) {
          setCorridorsData(data)
          markFeed('corridors', 'ready')
        }
      })
      .catch(() => markFeed('corridors', 'unavailable'))
    void fetchGdacsHazards({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data.events)) {
          setHazardsData(data)
          markFeed('hazards', 'ready')
        }
      })
      .catch(() => markFeed('hazards', 'unavailable'))
    void fetchFintrafficAis({ limit: 400, signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data.vessels)) {
          setFintrafficData(data)
          markFeed('fintraffic', 'ready')
        }
      })
      .catch(() => markFeed('fintraffic', 'unavailable'))
    void fetchLiveFlights({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data.flights)) {
          setFlightsData(data)
          markFeed('flights', 'ready')
        }
      })
      .catch(() => markFeed('flights', 'unavailable'))
    void fetchLiveSatellites({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data.satellites)) {
          setSatellitesData(data)
          markFeed('satellites', 'ready')
        }
      })
      .catch(() => markFeed('satellites', 'unavailable'))
    void fetchRealShipVoyages({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data.voyages)) {
          setVoyagesData(data)
          markFeed('voyages', 'ready')
        }
      })
      .catch(() => markFeed('voyages', 'unavailable'))
    void fetchSubmarineCables({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data.cables)) {
          setCablesData(data)
          markFeed('cables', 'ready')
        }
      })
      .catch(() => markFeed('cables', 'unavailable'))
    void fetchAuroraSnapshot({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data.points)) {
          setAuroraData(data)
          markFeed('aurora', 'ready')
        }
      })
      .catch(() => markFeed('aurora', 'unavailable'))
    void fetchEonetEvents({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data.events)) {
          setEonetData(data)
          markFeed('eonet', 'ready')
        }
      })
      .catch(() => markFeed('eonet', 'unavailable'))
    void fetchNdbcBuoys({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data.buoys)) {
          setBuoysData(data)
          markFeed('buoys', 'ready')
        }
      })
      .catch(() => markFeed('buoys', 'unavailable'))

    return () => controller.abort()
  }, [refreshKey])

  // Polite visibility-aware live auto-refresh scheduler (uses boundsRef so panning never resets cadence)
  useEffect(() => {
    if (!autoRefreshEnabled) return
    let tickCount = 0
    const intervalId = window.setInterval(() => {
      if (document.hidden) return
      tickCount += 1

      // Every 1 min: refresh keyless Fintraffic Baltic live AIS vessel positions
      void fetchFintrafficAis({ limit: 400 })
        .then((data) => {
          if (Array.isArray(data.vessels)) {
            setFintrafficData(data)
            setFeedStatuses((prev) => ({ ...prev, fintraffic: 'ready' }))
          }
        })
        .catch(() => {})

      // Every 2 min: silent platform status, risk indicators, viewport snapshot & real voyages update
      if (tickCount % 2 === 0) {
        void loadPlatformStatus()
          .then((status) => setPlatform({ kind: 'ready', status }))
          .catch(() => {})
        void loadRiskIndicators()
          .then((risks) => {
            if (risks) setRiskData(risks)
          })
          .catch(() => {})
        const activeBounds = boundsRef.current
        if (activeBounds) {
          const seq = ++spatialSeqRef.current
          void loadSpatialSnapshot(activeBounds)
            .then((snapshot) => {
              if (spatialSeqRef.current === seq) setSpatial(snapshot)
            })
            .catch(() => {})
        }
        void fetchRealShipVoyages()
          .then((data) => {
            if (Array.isArray(data.voyages)) {
              setVoyagesData(data)
              setFeedStatuses((prev) => ({ ...prev, voyages: 'ready' }))
            }
          })
          .catch(() => {})
      }

      // Every 4 min (tick 4, 8, 12...): pull fresh official USGS 24h feed & live ADS-B flights
      if (tickCount % 4 === 0) {
        void refreshEarthquakesFeed('day').catch(() => {})
        void fetchLiveFlights({ refresh: false })
          .then((data) => {
            if (Array.isArray(data.flights)) {
              setFlightsData(data)
              setFeedStatuses((prev) => ({ ...prev, flights: 'ready' }))
            }
          })
          .catch(() => {})
      }

      // Every 10 min (tick 10, 20, 30...): refresh Open-Meteo global grid, GDACS hazards, corridors & satellites
      if (tickCount % 10 === 0) {
        void Promise.all([loadWeatherField(false), loadGlobalWeatherGrid(false)])
          .then(([wField, gGrid]) => {
            if (wField && Array.isArray(wField.stations)) setWeatherField(wField)
            if (gGrid && Array.isArray(gGrid.cells)) setGlobalGrid(gGrid)
          })
          .catch(() => {})
        void fetchGdacsHazards({ refresh: false })
          .then((data) => {
            if (Array.isArray(data.events)) {
              setHazardsData(data)
              setFeedStatuses((prev) => ({ ...prev, hazards: 'ready' }))
            }
          })
          .catch(() => {})
        void fetchMaritimeCorridors()
          .then((data) => {
            if (Array.isArray(data.corridors)) {
              setCorridorsData(data)
              setFeedStatuses((prev) => ({ ...prev, corridors: 'ready' }))
            }
          })
          .catch(() => {})
        void fetchLiveSatellites({ refresh: false })
          .then((data) => {
            if (Array.isArray(data.satellites)) {
              setSatellitesData(data)
              setFeedStatuses((prev) => ({ ...prev, satellites: 'ready' }))
            }
          })
          .catch(() => {})
        void fetchAuroraSnapshot({ refresh: false })
          .then((data) => {
            if (Array.isArray(data.points)) {
              setAuroraData(data)
              setFeedStatuses((prev) => ({ ...prev, aurora: 'ready' }))
            }
          })
          .catch(() => {})
        void fetchEonetEvents({ refresh: false })
          .then((data) => {
            if (Array.isArray(data.events)) {
              setEonetData(data)
              setFeedStatuses((prev) => ({ ...prev, eonet: 'ready' }))
            }
          })
          .catch(() => {})
        void fetchNdbcBuoys({ refresh: false })
          .then((data) => {
            if (Array.isArray(data.buoys)) {
              setBuoysData(data)
              setFeedStatuses((prev) => ({ ...prev, buoys: 'ready' }))
            }
          })
          .catch(() => {})
      }
    }, 60_000)

    return () => window.clearInterval(intervalId)
  }, [autoRefreshEnabled])

  const buildTourStops = useCallback(() => {
    const { satellitesData: sat, hazardsData: haz, voyagesData: voy } = tourDataRef.current
    const tiangong = sat?.satellites.find(
      (s) => s.object_name.includes('TIANHE') || s.category === 'station',
    )
    const activeHazard = haz?.events[0]
    const firstVoyage = voy?.voyages[0]
    const firstVoyMid = firstVoyage?.waypoints[Math.floor(firstVoyage.waypoints.length / 2)]

    return [
      {
        lon: tiangong?.longitude ?? 116.0,
        lat: tiangong?.latitude ?? 30.0,
        dist: 3.1,
        label: tiangong ? `在轨航天器 · ${tiangong.display_name}` : '近地轨道卫星网',
        desc: tiangong
          ? `巡航 1/7：飞掠 ${tiangong.display_name}（轨高 ${Math.round(tiangong.altitude_km)} km）`
          : '巡航 1/7：近地轨道真实在轨卫星与空间站（CelesTrak NORAD）',
      },
      {
        lon: firstVoyMid?.longitude ?? 22.5,
        lat: firstVoyMid?.latitude ?? 59.5,
        dist: 2.1,
        label: '波罗的海实船航次与 AIS',
        desc: firstVoyage
          ? `巡航 2/7：波罗的海真实单船航次 · ${firstVoyage.vessel_name}（Fintraffic）`
          : '巡航 2/7：芬兰湾与波罗的海实时船舶与实船航次',
      },
      {
        lon: activeHazard?.longitude ?? 138.0,
        lat: activeHazard?.latitude ?? 34.0,
        dist: 2.35,
        label: activeHazard ? activeHazard.name : '环太平洋地震与灾情带',
        desc: activeHazard
          ? `巡航 3/7：GDACS 活跃预警 · ${activeHazard.name}`
          : '巡航 3/7：环太平洋 USGS 24h 实时地震与气象监测带',
      },
      {
        lon: 119.0,
        lat: 25.0,
        dist: 2.35,
        label: '东亚空海走廊',
        desc: '巡航 4/7：东亚国际实测 ADS-B 航班与远东干线航道',
      },
      {
        lon: 38.0,
        lat: 21.0,
        dist: 2.4,
        label: '红海苏伊士海底光缆与航运咽喉',
        desc: '巡航 5/7：红海与苏伊士运河 · 洲际海底光缆与欧亚主干航道',
      },
      {
        lon: 103.8,
        lat: 1.3,
        dist: 2.25,
        label: '马六甲海峡与新加坡枢纽',
        desc: '巡航 6/7：马六甲海峡 · 全球港口网络与实时海况监测',
      },
      {
        lon: -90.0,
        lat: 28.8,
        dist: 2.25,
        label: '美国墨西哥湾历史 AIS',
        desc: '巡航 7/7：美国墨西哥湾 MarineCadastre 历史航迹与风场',
      },
    ]
  }, [])

  const visitTourStep = useCallback(
    (stepIdx: number) => {
      const stops = buildTourStops()
      const normalized = ((stepIdx % stops.length) + stops.length) % stops.length
      const s = stops[normalized]!
      setTourStepIdx(normalized)
      setTourStepLabel(s.label)
      focusCoordinate(s.lon, s.lat, s.label, s.dist, false)
      notify(s.desc, 'teal')
    },
    [buildTourStops, focusCoordinate, notify],
  )

  // Guided Global Auto-Tour (reads live hotspots via tourDataRef so background refreshes never reset to Stop 1)
  useEffect(() => {
    if (!tourActive) return
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const stepMs = reducedMotion ? 12000 : 7500
    let idx = tourStepIdx
    const kick = window.setTimeout(() => visitTourStep(idx), 0)
    const timerId = window.setInterval(() => {
      if (document.hidden) return
      idx = (idx + 1) % 7
      visitTourStep(idx)
    }, stepMs)

    return () => {
      window.clearTimeout(kick)
      window.clearInterval(timerId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourActive, visitTourStep])

  // Apply map focus handed off from /admin (e.g. clicking "大屏定位" on a Geofence or Risk Indicator)
  useEffect(() => {
    if (!initialFocus) return
    const timer = window.setTimeout(() => {
      setActiveView('overview')
      setTourActive(false)
      focusCoordinate(initialFocus.longitude, initialFocus.latitude, initialFocus.label, 2.2, false)
      notify(`已从后台定位至：${initialFocus.label}`, 'teal')
    }, 0)
    return () => window.clearTimeout(timer)
  }, [initialFocus, focusCoordinate, notify])

  const applyMissionPreset = useCallback(
    (preset: MissionPresetId) => {
      setMissionPreset(preset)
      setActiveView('overview')
      setTourActive(false)
      setMeasureMode(false)
      setMeasureOrigin(null)
      setHighlightedPass(null)
      if (preset === 'maritime') {
        setEarthMode('satellite')
        setPortsVisible(true)
        setVesselsVisible(true)
        setVoyagesVisible(true)
        setCorridorsVisible(true)
        setCablesVisible(true)
        setWeatherVisible(true)
        setBuoysVisible(true)
        setEarthquakesVisible(false)
        setHazardsVisible(false)
        setEonetVisible(false)
        setFlightsVisible(false)
        setSatellitesVisible(false)
        setAuroraVisible(false)
        focusCoordinate(23.0, 59.5, '港航调度预设 · 波罗的海与主干航道', 2.2, false)
        notify('已切换「港航调度」预设：聚焦港口、实船 AIS、单船航次、主干航道与海缆', 'emerald')
        return
      }
      if (preset === 'hazards') {
        setEarthMode('currents')
        setEarthquakesVisible(true)
        setHazardsVisible(true)
        setEonetVisible(true)
        setBuoysVisible(true)
        setWeatherVisible(true)
        setPortsVisible(true)
        setVesselsVisible(false)
        setVoyagesVisible(false)
        setCorridorsVisible(false)
        setCablesVisible(false)
        setFlightsVisible(false)
        setSatellitesVisible(false)
        setAuroraVisible(false)
        const topHazard = hazardsData?.events[0]
        if (topHazard) {
          focusCoordinate(
            topHazard.longitude,
            topHazard.latitude,
            `防灾应急 · ${topHazard.name}`,
            2.35,
            false,
          )
        } else {
          focusCoordinate(138.0, 34.0, '防灾应急预设 · 环太平洋灾害带', 2.45, false)
        }
        notify('已切换「防灾应急」预设：突出地震、台风多灾、EONET、海浪洋流与实测浮标', 'coral')
        return
      }
      if (preset === 'space') {
        setEarthMode('satellite')
        setSpatialMode('3d')
        setSatellitesVisible(true)
        setAuroraVisible(true)
        setPortsVisible(false)
        setEarthquakesVisible(false)
        setWeatherVisible(false)
        setVesselsVisible(false)
        setVoyagesVisible(false)
        setCorridorsVisible(false)
        setCablesVisible(false)
        setHazardsVisible(false)
        setEonetVisible(false)
        setBuoysVisible(false)
        setFlightsVisible(false)
        const css =
          satellitesData?.satellites.find((s) => s.object_name.includes('TIANHE')) ??
          satellitesData?.satellites[0]
        focusCoordinate(
          css?.longitude ?? 116.0,
          css?.latitude ?? 32.0,
          '空间轨道预设 · 近地卫星与极光',
          3.35,
          false,
        )
        notify('已切换「空间轨道」预设：聚焦空间站/海洋卫星实时轨道与 NOAA 极光椭圆', 'teal')
        return
      }
      setEarthMode('satellite')
      setPortsVisible(true)
      setEarthquakesVisible(true)
      setWeatherVisible(true)
      setVesselsVisible(true)
      setFlightsVisible(true)
      setHazardsVisible(true)
      setCorridorsVisible(true)
      setSatellitesVisible(true)
      setVoyagesVisible(true)
      setCablesVisible(true)
      setAuroraVisible(true)
      setEonetVisible(true)
      setBuoysVisible(true)
      focusCoordinate(105.0, 22.0, '全域态势总览', 2.95, false)
      notify('已恢复「全域态势」：全空天海地多域官源图层同步显示', 'default')
    },
    [focusCoordinate, hazardsData, notify, satellitesData],
  )

  // Bounded spatial viewport snapshot (ports + earthquakes)
  useEffect(() => {
    if (!bounds) return
    const controller = new AbortController()
    const seq = ++spatialSeqRef.current
    let active = true
    const timer = window.setTimeout(() => {
      setSpatialLoading(true)
      void loadSpatialSnapshot(bounds, controller.signal)
        .then((snapshot) => {
          if (active && spatialSeqRef.current === seq) setSpatial(snapshot)
        })
        .catch(() => {
          // Aborted viewport requests are replaced by the latest bounds.
        })
        .finally(() => {
          if (active) setSpatialLoading(false)
        })
    }, 140)
    return () => {
      active = false
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [bounds, refreshKey])

  // Debounced full-catalog backend port search (queries all 17,600+ ports, distinguishes 503 vs empty)
  useEffect(() => {
    const trimmed = searchTerm.trim()
    if (trimmed.length < 2) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setGlobalSearchStatus('loading')
      void searchGlobalPorts(trimmed, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return
          setGlobalSearchQuery(trimmed)
          if (result.kind === 'ready') {
            setGlobalSearchResults(result.records)
            setGlobalSearchStatus('ready')
          } else {
            setGlobalSearchResults([])
            setGlobalSearchStatus('unavailable')
          }
          setSearchActiveIdx(-1)
        })
        .catch(() => {
          // Aborted search request
        })
    }, 220)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [searchTerm])

  // Coordinate OR Weather Station Open-Meteo 24h forecast lookup
  useEffect(() => {
    if (!selected || (selected.kind !== 'coordinate' && selected.kind !== 'weather')) return
    const lat = selected.kind === 'weather' ? selected.station.latitude : selected.latitude
    const lon = selected.kind === 'weather' ? selected.station.longitude : selected.longitude
    const controller = new AbortController()
    void Promise.all([
      selected.kind === 'coordinate' ? loadMarineForecast(lat, lon, controller.signal) : null,
      loadPointWeather(lat, lon, controller.signal),
    ])
      .then(([storedMarine, livePoint]) => {
        if (controller.signal.aborted) return
        if (storedMarine) setMarine(storedMarine)
        const validPoint = livePoint && Array.isArray(livePoint.hours) ? livePoint : null
        setPointWeather(validPoint)
        if (validPoint && validPoint.hours.length > 0) {
          setTrendTab('weather')
        }
      })
      .catch(() => {
        // Ignore superseded clicks.
      })
      .finally(() => {
        if (!controller.signal.aborted) setPointWeatherLoading(false)
      })
    return () => controller.abort()
  }, [selected])

  const ports = useMemo(() => {
    if (countryFocusPorts) return countryFocusPorts.records
    return spatial?.ports.kind === 'ready' ? spatial.ports.records : []
  }, [countryFocusPorts, spatial])

  const earthquakes = useMemo(
    () => (spatial?.earthquakes.kind === 'ready' ? spatial.earthquakes.records : []),
    [spatial],
  )

  const weatherStations = useMemo(() => weatherField?.stations ?? [], [weatherField])

  const filteredPorts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    if (!q) return ports
    if (globalSearchResults.length > 0) return globalSearchResults
    return ports.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.un_locode?.toLowerCase().includes(q) ?? false) ||
        p.country_code.toLowerCase().includes(q),
    )
  }, [ports, searchTerm, globalSearchResults])

  const filteredEarthquakes = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    if (!q) return earthquakes
    return earthquakes.filter(
      (e) => (e.place?.toLowerCase().includes(q) ?? false) || e.event_id.toLowerCase().includes(q),
    )
  }, [earthquakes, searchTerm])

  const liveVesselsList = useMemo(
    () => visibleLiveAisPositions(liveAis, liveAisNowMs, liveAisTransportConnected),
    [liveAis, liveAisNowMs, liveAisTransportConnected],
  )
  const liveAisUsable =
    liveAisTransportConnected &&
    !liveAis.requiresSnapshot &&
    liveAis.status?.availability === 'AVAILABLE' &&
    liveAis.status.coverage.state === 'COVERED'

  const handleSelectCountryTop = useCallback(
    async (countryCode: string) => {
      countryAbortRef.current?.abort()
      const controller = new AbortController()
      countryAbortRef.current = controller
      notify(`正在检索 ${countryCode} 公开港口并定位…`)
      try {
        const result = await loadCountryPorts(countryCode, controller.signal)
        if (controller.signal.aborted) return
        if (result.kind === 'unavailable') {
          notify(`${countryCode} 港口检索失败：DATA UNAVAILABLE (${result.message})`, 'coral')
          return
        }
        const records = result.records
        if (records.length === 0) {
          notify(`${countryCode} 暂无可定位的公开港口坐标`, 'coral')
          return
        }
        setCountryFocusPorts({ code: countryCode, records })
        setPortsVisible(true)
        setRankTab('viewport')
        const first = records.find((r) => r.longitude !== null && r.latitude !== null)
        if (first && first.longitude !== null && first.latitude !== null) {
          focusCoordinate(first.longitude, first.latitude, `${countryCode} · ${first.name}`, 2.3)
          setSelected({ kind: 'port', record: first })
          setHighlightedPass(null)
        }
        notify(
          `已载入 ${countryCode} 港口 ${records.length} 处（点击“清除筛选”恢复全球视口）`,
          'emerald',
        )
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
        notify(`${countryCode} 港口检索失败`, 'coral')
      }
    },
    [focusCoordinate, notify],
  )

  const handleReviewRisk = useCallback(
    async (indicator: RiskIndicator, status: RiskReviewStatus) => {
      reviewAbortRef.current?.abort()
      const controller = new AbortController()
      reviewAbortRef.current = controller
      setRiskActionError(null)
      try {
        const result = await updateRiskReview(
          indicator.indicator_id,
          {
            rule_id: indicator.rule_id,
            review_status: status,
          },
          controller.signal,
        )
        if (controller.signal.aborted) return
        if (result.ok) {
          const refreshed = await loadRiskIndicators(controller.signal)
          if (!controller.signal.aborted && refreshed) setRiskData(refreshed)
          notify(`已更新复核状态：${status}`, 'emerald')
        } else {
          const msg = result.error ?? '更新风险复核状态失败'
          setRiskActionError(msg)
          notify(msg, 'coral')
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setRiskActionError('更新风险复核状态失败')
        notify('更新风险复核状态失败', 'coral')
      }
    },
    [notify],
  )

  const handleCreateGeofence = useCallback(
    async (payload: {
      name: string
      description?: string
      min_longitude: number
      min_latitude: number
      max_longitude: number
      max_latitude: number
    }) => {
      setRiskActionError(null)
      const result = await createGeofence(payload)
      if (result.ok && result.data) {
        setGeofences((prev) => [result.data!, ...prev])
        notify(`已创建 PostGIS 电子围栏：${result.data.name}`, 'emerald')
      } else {
        const msg = result.error ?? '创建电子围栏失败'
        setRiskActionError(msg)
        notify(msg, 'coral')
      }
    },
    [notify],
  )

  const handleDeleteGeofence = useCallback(
    async (id: string) => {
      setRiskActionError(null)
      const result = await deleteGeofence(id)
      if (result.ok) {
        setGeofences((prev) => prev.filter((item) => item.id !== id))
        notify('已删除电子围栏')
      } else {
        const msg = result.error ?? '删除电子围栏失败'
        setRiskActionError(msg)
        notify(msg, 'coral')
      }
    },
    [notify],
  )

  const handleGenerateBrief = useCallback(
    async (presetId: string, topic: 'overview' | 'ports' | 'seismic' | 'history' | 'risk') => {
      briefAbortRef.current?.abort()
      const controller = new AbortController()
      briefAbortRef.current = controller
      setIntelLoading(true)
      setIntelActionError(null)
      try {
        const result = await requestIntelligenceBrief(
          { preset_id: presetId, topic },
          controller.signal,
        )
        if (controller.signal.aborted) return
        if (result.ok && result.data) {
          setIntelBrief(result.data)
        } else {
          const msg = result.error ?? '生成证据简报失败（DATA UNAVAILABLE）'
          setIntelActionError(msg)
          notify(msg, 'coral')
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
        if (!controller.signal.aborted) {
          setIntelActionError('生成证据简报请求失败')
          notify('生成证据简报请求失败', 'coral')
        }
      } finally {
        if (!controller.signal.aborted) setIntelLoading(false)
      }
    },
    [notify],
  )

  // Derived HUD metrics (strictly computed from real API responses; null -> '—')
  const sourcesList = useMemo(
    () => (platform.kind === 'ready' ? platform.status.catalog.sources : []),
    [platform],
  )
  const availableSourcesCount = sourcesList.filter((s) => s.has_usable_data).length
  const sourceAvailPct =
    sourcesList.length > 0 ? (availableSourcesCount / sourcesList.length) * 100 : null
  const geocodePct =
    portSummary && portSummary.total_ports > 0
      ? (portSummary.geocoded_ports / portSummary.total_ports) * 100
      : null
  const acceptancePct = useMemo(() => {
    if (!ingestionRuns || ingestionRuns.runs.length === 0) return null
    const valid = ingestionRuns.runs.filter((r) => r.acceptance_rate !== null)
    if (valid.length === 0) return null
    const avg = valid.reduce((sum, r) => sum + (r.acceptance_rate ?? 0), 0) / valid.length
    return avg * 100
  }, [ingestionRuns])
  const riskReviewPct = useMemo(() => {
    if (!riskData || riskData.total_indicators === 0) return null
    const reviewed =
      (riskData.counts_by_review_status.acknowledged ?? 0) +
      (riskData.counts_by_review_status.dismissed ?? 0)
    return (reviewed / riskData.total_indicators) * 100
  }, [riskData])

  const strongestEarthquake = useMemo(
    () =>
      [...earthquakes]
        .filter((e) => e.magnitude !== null)
        .sort((a, b) => (b.magnitude ?? 0) - (a.magnitude ?? 0))[0] ?? null,
    [earthquakes],
  )

  const maxWindStation = useMemo(
    () =>
      [...weatherStations]
        .filter((s) => s.wind_speed_kn !== null)
        .sort((a, b) => (b.wind_speed_kn ?? 0) - (a.wind_speed_kn ?? 0))[0] ?? null,
    [weatherStations],
  )

  const earthquakeSourceState: SourceState = useMemo(() => {
    const usgs = sourcesList.find((s) => s.slug === 'usgs-earthquakes')
    if (usgs) return usgs.state
    if (spatial?.earthquakes.kind === 'ready' && spatial.earthquakes.records[0]) {
      return spatial.earthquakes.records[0].provenance.source_state
    }
    return 'OFFLINE'
  }, [sourcesList, spatial])

  const donutSegments = useMemo(() => {
    const portCount =
      portSummary?.total_ports ?? (spatial?.ports.kind === 'ready' ? spatial.ports.total : 0)
    const histCount = historySummary?.total_positions ?? 0
    const eqCount = spatial?.earthquakes.kind === 'ready' ? spatial.earthquakes.total : 0
    const fintrafficCount = fintrafficData?.total_live_vessels ?? 0
    const liveCount = liveAisUsable ? liveVesselsList.length : fintrafficCount
    const liveStateLabel = liveAisUsable
      ? (liveAis.status?.source_state ?? 'OFFLINE')
      : (fintrafficData?.source_state ?? 'OFFLINE')
    return [
      {
        id: 'ports',
        label: '公开港口',
        value: portCount,
        color: '#38bdf8',
        stateLabel: portSummary?.provenance.source_state ?? 'OFFLINE',
        detail: portCount > 0 ? `${portCount.toLocaleString()} 条` : 'OFFLINE',
        onClick: () => {
          setPortsVisible(true)
          setRankTab('countries')
          notify('已切换至全球港口国家 TOP5（点击国家可直接飞掠定位）')
        },
      },
      {
        id: 'history',
        label: '历史 AIS',
        value: histCount,
        color: '#f59e0b',
        stateLabel: historySummary?.provenance.source_state ?? 'OFFLINE',
        detail:
          historySummary?.coverage_status === 'NO COVERAGE'
            ? 'NO COVERAGE'
            : histCount > 0
              ? `${histCount.toLocaleString()} 条`
              : 'OFFLINE',
        onClick: () => {
          focusCoordinate(-90.0, 29.0, '美湾历史 AIS', 2.15)
          setActiveView('history')
        },
      },
      {
        id: 'quakes',
        label: 'USGS 地震',
        value: eqCount,
        color: '#f43f5e',
        stateLabel: spatial?.earthquakes.kind === 'ready' ? earthquakeSourceState : 'OFFLINE',
        detail: spatial?.earthquakes.kind === 'ready' ? `${eqCount} 次` : 'OFFLINE',
        onClick: () => {
          setEarthquakesVisible(true)
          setRankTab('seismic')
          setTrendTab('seismic')
          if (strongestEarthquake) {
            selectMapItem({ kind: 'earthquake', record: strongestEarthquake })
          } else {
            notify('当前地震源暂未拉取，点击右上角“同步官源”立即拉取 USGS 24h 地震', 'coral')
          }
        },
      },
      {
        id: 'live',
        label: '实时 AIS',
        value: liveCount,
        color: '#34d399',
        stateLabel: liveStateLabel,
        detail: liveCount > 0 ? `${liveCount.toLocaleString()} 艘` : 'OFFLINE',
        onClick: () => {
          setVesselsVisible(true)
          focusCoordinate(25.0, 60.0, '芬兰湾 Live AIS', 2.05)
          notify(
            liveAisUsable
              ? '已定位芬兰湾 Pelyr Live AIS 实时船舶区'
              : '已定位芬兰湾 Fintraffic 官方实时船舶区',
            'emerald',
          )
        },
      },
    ]
  }, [
    portSummary,
    spatial,
    historySummary,
    earthquakeSourceState,
    liveAisUsable,
    liveVesselsList.length,
    liveAis.status,
    fintrafficData,
    strongestEarthquake,
    focusCoordinate,
    selectMapItem,
    notify,
  ])

  const totalIndexedRecords = donutSegments.reduce((s, item) => s + item.value, 0)

  const trendSeries = useMemo(() => {
    if (trendTab === 'weather') {
      if (pointWeather && pointWeather.hours.length > 0) {
        return {
          unit: 'kt',
          color: '#2dd4bf',
          label: `MODEL DATA · 选中点 24h 实时风速 (${pointWeather.requested_latitude.toFixed(1)}°, ${pointWeather.requested_longitude.toFixed(1)}°)`,
          points: pointWeather.hours
            .slice(0, 12)
            .filter((h): h is typeof h & { wind_speed_kn: number } => h.wind_speed_kn !== null)
            .map((h) => ({
              label: formatHourMin(h.valid_at),
              value: Number(h.wind_speed_kn.toFixed(1)),
              secondary:
                h.wave_height_m !== null ? `浪 ${h.wave_height_m.toFixed(2)}m` : '内陆风场',
            })),
        }
      }
      if (weatherStations.length > 0) {
        const sorted = [...weatherStations]
          .filter((s): s is typeof s & { wind_speed_kn: number } => s.wind_speed_kn !== null)
          .sort((a, b) => b.wind_speed_kn - a.wind_speed_kn)
          .slice(0, 10)
        return {
          unit: 'kt',
          color: '#2dd4bf',
          label: 'MODEL DATA · Open-Meteo 全球主要航道风速分布',
          points: sorted.map((s) => ({
            label: s.name.slice(0, 4),
            value: Number(s.wind_speed_kn.toFixed(1)),
            secondary: s.wave_height_m !== null ? `浪 ${s.wave_height_m.toFixed(1)}m` : s.region,
          })),
        }
      }
      if (marine?.kind === 'ready' && marine.records.length > 0) {
        return {
          unit: 'm',
          color: '#2dd4bf',
          label: 'MODEL DATA · Open-Meteo 有效波高',
          points: marine.records
            .slice(0, 12)
            .filter((r): r is typeof r & { wave_height_m: number } => r.wave_height_m !== null)
            .map((r) => ({
              label: formatHourMin(r.valid_at),
              value: r.wave_height_m,
            })),
        }
      }
    }
    if (trendTab === 'history' && historySummary && historySummary.buckets.length > 0) {
      return {
        unit: '条/桶',
        color: '#f59e0b',
        label: 'DERIVED · 美湾历史 AIS 分桶流量',
        points: historySummary.buckets.map((b) => ({
          label: formatHourMin(b.bucket_start),
          value: b.position_count,
          secondary: `${b.unique_vessels} 艘`,
        })),
      }
    }
    const quakePoints = [...earthquakes]
      .filter((e): e is typeof e & { magnitude: number } => e.magnitude !== null)
      .slice(0, 14)
      .reverse()
      .map((e) => ({
        label: formatHourMin(e.event_time),
        value: Number(e.magnitude.toFixed(1)),
        secondary: e.place ?? e.event_id,
      }))
    return {
      unit: 'M',
      color: '#f43f5e',
      label: '实测 · USGS 24小时地震震级序列',
      points: quakePoints,
    }
  }, [trendTab, pointWeather, weatherStations, marine, historySummary, earthquakes])

  const hasSelection = selected !== null || multiSelection !== null || selectedLiveAisMmsi !== null
  const totalLiveVesselCount =
    (liveAisUsable ? liveVesselsList.length : 0) + (fintrafficData?.total_live_vessels ?? 0)

  const demoScenes: DemoSceneItem[] = useMemo(
    () => [
      { id: 'tiangong', label: '天宫过境', description: '飞掠中国天宫空间站并展开官方航天器档案' },
      { id: 'aurora', label: '南北极光', description: '查看 NOAA 实时极光椭圆环与地磁暴等级' },
      {
        id: 'baltic-voyages',
        label: '波罗的海千船',
        description: '聚焦波罗的海实时 AIS 与单船多港航次',
      },
      {
        id: 'ndbc-buoy',
        label: '实测浮标海况',
        description: '切换全球洋流并对比 NOAA 实体浮标实测与模型',
      },
      {
        id: 'suez-cables',
        label: '红海苏伊士海缆',
        description: '聚焦欧亚苏伊士黄金航道与跨洋海底光缆',
      },
      {
        id: 'pacific-quake',
        label: '环太平洋震中',
        description: '定位 24h 最强 USGS 地震并查看震情分级解读',
      },
    ],
    [],
  )

  const handleSelectDemoScene = useCallback(
    (sceneId: string) => {
      setActiveView('overview')
      setSpatialMode('3d')
      setTourActive(false)
      setMeasureMode(false)
      setMeasureOrigin(null)
      setHighlightedPass(null)
      if (sceneId === 'tiangong') {
        setEarthMode('satellite')
        setSatellitesVisible(true)
        const css =
          satellitesData?.satellites.find((s) => s.object_name.includes('TIANHE')) ??
          satellitesData?.satellites[0]
        if (css) {
          selectSatellite(css)
        } else {
          focusCoordinate(116, 30, '近地轨道卫星网', 3.28, false)
          notify('已飞掠至近地轨道视角（卫星星历同步中）')
        }
        return
      }
      if (sceneId === 'aurora') {
        setEarthMode('satellite')
        setAuroraVisible(true)
        if (auroraData) {
          inspectAurora()
        } else {
          focusCoordinate(18, 72, '北极极光椭圆', 3.1, false)
          notify('已飞掠至北极圈极光带（NOAA SWPC 数据同步中）', 'emerald')
        }
        return
      }
      if (sceneId === 'baltic-voyages') {
        setEarthMode('satellite')
        setVesselsVisible(true)
        setVoyagesVisible(true)
        setRankTab('voyages')
        const firstVoy = voyagesData?.voyages[0]
        if (firstVoy) {
          selectRealVoyage(firstVoy)
        } else {
          focusCoordinate(22.5, 59.5, '波罗的海实船与航次', 2.08, false)
          notify('已飞掠至波罗的海实时船舶与航次密集区', 'emerald')
        }
        return
      }
      if (sceneId === 'ndbc-buoy') {
        setEarthMode('currents')
        setBuoysVisible(true)
        setRankTab('buoys')
        const topBuoy = buoysData?.buoys[0]
        if (topBuoy) {
          selectNdbcBuoy(topBuoy)
        } else {
          focusCoordinate(-145, 42, '北太平洋海洋浮标网', 2.4, false)
          notify('已切换全球洋流地球并展示 NOAA NDBC 实体浮标', 'teal')
        }
        return
      }
      if (sceneId === 'suez-cables') {
        setEarthMode('satellite')
        setCablesVisible(true)
        setCorridorsVisible(true)
        const suez =
          corridorsData?.corridors.find((c) => c.corridor_id === 'asia-europe-suez') ??
          corridorsData?.corridors[0]
        if (suez) {
          selectMaritimeCorridor(suez)
          focusCoordinate(36.5, 22.0, '红海苏伊士海缆与航道', 2.35, false)
        } else {
          focusCoordinate(36.5, 22.0, '红海苏伊士海缆与航道', 2.35, false)
        }
        return
      }
      if (sceneId === 'pacific-quake') {
        setEarthMode('satellite')
        setEarthquakesVisible(true)
        setEonetVisible(true)
        setRankTab('seismic')
        if (strongestEarthquake) {
          selectMapItem({ kind: 'earthquake', record: strongestEarthquake })
          focusCoordinate(
            strongestEarthquake.longitude,
            strongestEarthquake.latitude,
            strongestEarthquake.place ?? strongestEarthquake.event_id,
            2.15,
            false,
          )
        } else {
          focusCoordinate(140, 20, '环太平洋地震带', 2.6, false)
          notify('当前视口暂无活跃地震记录，可点击“同步官源”拉取 USGS 24h 数据', 'coral')
        }
      }
    },
    [
      auroraData,
      buoysData,
      corridorsData,
      focusCoordinate,
      inspectAurora,
      notify,
      satellitesData,
      selectMapItem,
      selectMaritimeCorridor,
      selectNdbcBuoy,
      selectRealVoyage,
      selectSatellite,
      strongestEarthquake,
      voyagesData,
    ],
  )

  const liveFeedHealth: LiveFeedHealthItem[] = useMemo(
    () => [
      {
        id: 'celestrak-satellites',
        name: 'CelesTrak NORAD 在轨卫星与空间站',
        domain: '近地空间',
        state: satellitesData ? satellitesData.source_state : 'OFFLINE',
        contentLabel: 'MODEL DATA',
        countText: satellitesData ? `${satellitesData.total_satellites} 颗航天器` : 'OFFLINE',
        cacheAgeSec: satellitesData?.cache_age_seconds ?? null,
        retrievedAt: satellitesData?.retrieved_at ?? null,
        coverage: '全球 LEO 空间站（天宫/ISS）与海洋气象极轨星',
      },
      {
        id: 'noaa-aurora',
        name: 'NOAA SWPC 极光椭圆与行星 Kp 指数',
        domain: '空间天气',
        state: auroraData ? auroraData.source_state : 'OFFLINE',
        contentLabel: 'MODEL DATA',
        countText: auroraData
          ? `${auroraData.storm_scale} · ${auroraData.total_points} 网格`
          : 'OFFLINE',
        cacheAgeSec: auroraData?.cache_age_seconds ?? null,
        retrievedAt: auroraData?.retrieved_at ?? null,
        coverage: '南北极高纬极光椭圆带与 1 分钟地磁估算',
      },
      {
        id: 'noaa-ndbc-buoys',
        name: 'NOAA NDBC 远洋实体物理浮标网',
        domain: '海洋实测',
        state: buoysData ? buoysData.source_state : 'OFFLINE',
        contentLabel: '物理实测',
        countText: buoysData
          ? `${buoysData.returned_stations} / ${buoysData.total_catalog_stations} 浮标`
          : 'OFFLINE',
        cacheAgeSec: buoysData?.cache_age_seconds ?? null,
        retrievedAt: buoysData?.retrieved_at ?? null,
        coverage: '太平洋、大西洋、墨西哥湾、印度洋与极区实测浮标',
      },
      {
        id: 'nasa-eonet',
        name: 'NASA EONET v3 全球自然异动事件',
        domain: '生态与灾情',
        state: eonetData ? eonetData.source_state : 'OFFLINE',
        contentLabel: '官源监测',
        countText: eonetData
          ? `${eonetData.total_events} 起（冰山 ${eonetData.iceberg_count} / 火山 ${eonetData.volcano_count}）`
          : 'OFFLINE',
        cacheAgeSec: eonetData?.cache_age_seconds ?? null,
        retrievedAt: eonetData?.retrieved_at ?? null,
        coverage: '全球活跃海冰/冰山、火山、风暴与大型林火',
      },
      {
        id: 'fintraffic-ais',
        name: 'Fintraffic 芬兰与波罗的海免密钥 AIS',
        domain: '实时船舶',
        state: fintrafficData ? fintrafficData.source_state : 'OFFLINE',
        contentLabel: '实时观测',
        countText: fintrafficData
          ? `${fintrafficData.total_live_vessels} 艘实船 · ${fintrafficData.total_port_calls} 靠港`
          : 'OFFLINE',
        cacheAgeSec: fintrafficData?.cache_age_seconds ?? null,
        retrievedAt: fintrafficData?.retrieved_at ?? null,
        coverage: '芬兰水域、芬兰湾与波罗的海官方接收网（区外 NO COVERAGE）',
      },
      {
        id: 'fintraffic-voyages',
        name: '单船多港真实航次链 (Fintraffic + UN/LOCODE)',
        domain: '船舶航次',
        state: voyagesData ? voyagesData.source_state : 'OFFLINE',
        contentLabel: 'DERIVED',
        countText: voyagesData ? `${voyagesData.total_voyages} 条实船航次` : 'OFFLINE',
        cacheAgeSec: voyagesData?.cache_age_seconds ?? null,
        retrievedAt: voyagesData?.generated_at ?? null,
        coverage: '北欧至西欧/北海跨海挂靠港口链',
      },
      {
        id: 'telegeography-cables',
        name: 'TeleGeography 全球海底光缆网络',
        domain: '海底设施',
        state: cablesData ? cablesData.source_state : 'OFFLINE',
        contentLabel: '公开测绘',
        countText: cablesData
          ? `${cablesData.returned_cables} / ${cablesData.total_catalog_cables} 条海缆`
          : 'OFFLINE',
        cacheAgeSec: cablesData?.cache_age_seconds ?? null,
        retrievedAt: cablesData?.retrieved_at ?? null,
        coverage: '全球主要跨洋通信海底光缆抽稀干线',
      },
      {
        id: 'adsb-flights',
        name: 'adsb.lol + adsbdb 独立实时国际航班',
        domain: '独立航空',
        state: flightsData ? flightsData.source_state : 'OFFLINE',
        contentLabel: 'ADS-B 实测',
        countText: flightsData
          ? `${flightsData.total_aircraft} 架在飞 · ${flightsData.routed_count} 条航线弧`
          : 'OFFLINE',
        cacheAgeSec: flightsData?.cache_age_seconds ?? null,
        retrievedAt: flightsData?.retrieved_at ?? null,
        coverage: '全球 9 大国际枢纽空域 250 海里半径（区外 NO COVERAGE）',
      },
      {
        id: 'gdacs-hazards',
        name: 'UN / EU GDACS 全球热带气旋与多灾预警',
        domain: '官方预警',
        state: hazardsData ? hazardsData.source_state : 'OFFLINE',
        contentLabel: '官方预警',
        countText: hazardsData
          ? `${hazardsData.total_events} 起预警（台风 ${hazardsData.cyclone_count}）`
          : 'OFFLINE',
        cacheAgeSec: hazardsData?.cache_age_seconds ?? null,
        retrievedAt: hazardsData?.retrieved_at ?? null,
        coverage: '全球活跃热带气旋、洪水、火山与海啸预警',
      },
      {
        id: 'openmeteo-global-grid',
        name: 'Open-Meteo 全球 162 点气象与表层洋流网',
        domain: '全球气象',
        state: globalGrid ? globalGrid.source_state : 'OFFLINE',
        contentLabel: 'MODEL DATA',
        countText: globalGrid ? `${globalGrid.cells.length} 全球网格点` : 'OFFLINE',
        cacheAgeSec: globalGrid?.cache_age_seconds ?? null,
        retrievedAt: globalGrid?.retrieved_at ?? null,
        coverage: '全球 360° 气温、风场、表层洋流与有效波高数值网格',
      },
    ],
    [
      auroraData,
      buoysData,
      cablesData,
      eonetData,
      fintrafficData,
      flightsData,
      globalGrid,
      hazardsData,
      satellitesData,
      voyagesData,
    ],
  )

  const showMissionRibbon = activeView === 'overview' && !minimalMode

  return (
    <div
      className={`command-center ${minimalMode ? 'is-minimal-hud' : ''} ${showMissionRibbon ? 'has-mission-ribbon' : ''}`}
    >
      {/* TOP COMMAND HEADER */}
      <header className="command-bar">
        <div className="command-left">
          <button
            type="button"
            className="brand-lockup"
            aria-label="OceanScope 返回态势总览"
            onClick={() => {
              setActiveView('overview')
              setMinimalMode(false)
              clearSelection()
              setCountryFocusPorts(null)
            }}
          >
            <OceanScopeLogo size={30} />
            <div className="brand-copy">
              <span className="brand-name">OceanScope</span>
              <span className="real-data-pill">真实官源</span>
            </div>
          </button>

          <nav className="view-nav" aria-label="功能模块切换">
            {(
              [
                { id: 'overview', label: '态势总览' },
                { id: 'history', label: '历史航迹' },
                { id: 'risk', label: '风险中心' },
                { id: 'intelligence', label: '证据智能' },
                { id: 'data', label: '数据溯源' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`mode-button ${activeView === tab.id ? 'active' : ''}`}
                aria-pressed={activeView === tab.id}
                onClick={() => {
                  setActiveView(tab.id)
                  if (tab.id === 'intelligence' && !intelBrief && !intelLoading) {
                    void handleGenerateBrief('us-gulf-ais', 'overview')
                  }
                }}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="command-title-plate">
          <h1>全球港航态势感知与智能分析平台</h1>
        </div>

        <div className="command-actions">
          <div className="search-wrap">
            <label className="quick-search" aria-label="检索全球 17,600 公开港口或 UN/LOCODE">
              <Search size={13} aria-hidden="true" />
              <input
                type="search"
                role="combobox"
                aria-expanded={searchOpen && searchTerm.trim().length >= 2}
                aria-controls="global-port-search-listbox"
                aria-autocomplete="list"
                placeholder="搜全球港口（上海 / 新加坡 / CNSHA）…"
                value={searchTerm}
                onFocus={() => {
                  if (searchBlurTimerRef.current !== null) {
                    window.clearTimeout(searchBlurTimerRef.current)
                    searchBlurTimerRef.current = null
                  }
                  setSearchOpen(true)
                }}
                onBlur={() => {
                  searchBlurTimerRef.current = window.setTimeout(() => {
                    searchBlurTimerRef.current = null
                    setSearchOpen(false)
                  }, 180)
                }}
                onChange={(e) => {
                  const val = e.target.value
                  setSearchTerm(val)
                  setSearchActiveIdx(-1)
                  if (val.trim().length < 2) {
                    setGlobalSearchResults([])
                    setGlobalSearchQuery('')
                    setGlobalSearchStatus('idle')
                  }
                  setSearchOpen(true)
                }}
                onKeyDown={(e) => {
                  const freshResults =
                    globalSearchQuery === searchTerm.trim() ? globalSearchResults : []
                  if (e.key === 'ArrowDown' && freshResults.length > 0) {
                    e.preventDefault()
                    setSearchActiveIdx((idx) => (idx + 1) % freshResults.length)
                  } else if (e.key === 'ArrowUp' && freshResults.length > 0) {
                    e.preventDefault()
                    setSearchActiveIdx((idx) => (idx <= 0 ? freshResults.length - 1 : idx - 1))
                  } else if (e.key === 'Escape') {
                    setSearchOpen(false)
                  } else if (e.key === 'Enter' && freshResults.length > 0) {
                    const target = freshResults[searchActiveIdx >= 0 ? searchActiveIdx : 0]
                    if (target) {
                      selectMapItem({ kind: 'port', record: target })
                      setSearchOpen(false)
                    }
                  }
                }}
              />
            </label>
            {searchOpen && searchTerm.trim().length >= 2 && (
              <div
                id="global-port-search-listbox"
                className="search-dropdown"
                role="listbox"
                aria-label="港口全库检索结果"
              >
                <div className="search-dropdown-head">
                  <span>全库 UN/LOCODE 匹配 ({globalSearchResults.length})</span>
                  <span>点击直飞定位</span>
                </div>
                {globalSearchStatus === 'loading' ? (
                  <p className="record-state">正在检索 UN/LOCODE 港口库…</p>
                ) : globalSearchStatus === 'unavailable' ? (
                  <p className="record-state is-unavailable">
                    DATA UNAVAILABLE · 港口搜索服务暂不可达
                  </p>
                ) : globalSearchResults.length === 0 ? (
                  <p className="record-state">未匹配到带坐标的公开港口</p>
                ) : (
                  globalSearchResults.map((port, idx) => (
                    <button
                      key={port.id}
                      type="button"
                      role="option"
                      aria-selected={idx === searchActiveIdx}
                      className={`search-option ${idx === searchActiveIdx ? 'is-focused' : ''}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        selectMapItem({ kind: 'port', record: port })
                        setSearchOpen(false)
                      }}
                    >
                      <span>
                        <strong>{port.name}</strong>
                        <small>
                          {port.country_code} ·{' '}
                          {port.latitude !== null && port.longitude !== null
                            ? `${port.latitude.toFixed(2)}°, ${port.longitude.toFixed(2)}°`
                            : '无坐标'}
                        </small>
                      </span>
                      <span className="search-code-pill">
                        {port.un_locode ?? port.source_record_id}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <span className="utc-clock" aria-label="当前 UTC 时间">
            <Clock3 size={13} aria-hidden="true" />
            {clockText}
          </span>

          <div className="dimension-switch" role="group" aria-label="空间视图模式">
            <button
              type="button"
              className={`dim-btn ${spatialMode === '3d' ? 'is-active' : ''}`}
              aria-pressed={spatialMode === '3d'}
              onClick={() => selectSpatialMode('3d')}
            >
              3D
            </button>
            <button
              type="button"
              className={`dim-btn ${spatialMode === '2d' ? 'is-active' : ''}`}
              aria-pressed={spatialMode === '2d'}
              onClick={() => selectSpatialMode('2d')}
            >
              2D
            </button>
          </div>

          <button
            type="button"
            className={`refresh-button ${autoRefreshEnabled ? 'is-auto-on' : ''}`}
            aria-pressed={autoRefreshEnabled}
            onClick={() => {
              const next = !autoRefreshEnabled
              setAutoRefreshEnabled(next)
              notify(
                next
                  ? '已开启实时自动更新（AIS 流实时 · 地震 4 分钟 · 全球洋流/气象 10 分钟）'
                  : '已暂停后台定时自动更新（仍可随时手动点击“同步官源”）',
                next ? 'emerald' : 'default',
              )
            }}
            title="后台定时刷新实时地震、全球洋流与气象网格（切后台自动暂停）"
          >
            <span className={`auto-dot ${autoRefreshEnabled ? 'is-on' : ''}`} aria-hidden="true" />
            <span>{autoRefreshEnabled ? '自动更新' : '手动更新'}</span>
          </button>

          <button
            type="button"
            className="refresh-button is-sync"
            aria-label="同步官源"
            disabled={syncingFeeds}
            onClick={() => void syncOfficialFeeds()}
            title="向 USGS 官方地震流与 Open-Meteo 气象场拉取最新真实数据"
          >
            <CloudDownload size={13} className={syncingFeeds ? 'spin' : ''} aria-hidden="true" />
            <span>同步官源</span>
          </button>

          <button type="button" className="refresh-button" aria-label="刷新数据" onClick={refresh}>
            <RefreshCw size={13} className={spatialLoading ? 'spin' : ''} aria-hidden="true" />
            <span>刷新数据</span>
          </button>

          {onOpenAdmin && (
            <button
              type="button"
              className="refresh-button is-admin-entry"
              aria-label="打开运维管理后台"
              onClick={() => onOpenAdmin('overview')}
              title="进入 /admin 后台：数据源同步、定时调度、围栏告警批量审批、缓存与审计日志"
            >
              <ShieldCheck size={13} aria-hidden="true" />
              <span>管理后台</span>
            </button>
          )}
        </div>
      </header>

      {showMissionRibbon && (
        <div className="mission-ribbon" role="region" aria-label="态势场景预设与演示导览">
          <div className="mission-preset-group" role="group" aria-label="态势场景模式切换">
            <span className="mission-ribbon-label">
              <Compass size={12} aria-hidden="true" /> 场景预设
            </span>
            {(
              [
                { id: 'all', label: '全域态势' },
                { id: 'maritime', label: '港航调度' },
                { id: 'hazards', label: '防灾应急' },
                { id: 'space', label: '空间轨道' },
              ] as const
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`mission-chip ${missionPreset === preset.id ? 'is-active' : ''}`}
                aria-pressed={missionPreset === preset.id}
                onClick={() => applyMissionPreset(preset.id)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="mission-tour-group" role="group" aria-label="演示导览控制">
            {tourActive && (
              <>
                <span className="mission-tour-status">
                  巡航 {tourStepIdx + 1}/7 · {tourStepLabel || '准备就绪'}
                </span>
                <button
                  type="button"
                  className="mission-chip is-icon"
                  aria-label="上一导览点"
                  onClick={() => visitTourStep(tourStepIdx - 1)}
                >
                  <ChevronLeft size={13} />
                </button>
                <button
                  type="button"
                  className="mission-chip is-icon"
                  aria-label="下一导览点"
                  onClick={() => visitTourStep(tourStepIdx + 1)}
                >
                  <ChevronRight size={13} />
                </button>
              </>
            )}
            <button
              type="button"
              className={`mission-chip is-tour ${tourActive ? 'is-active' : ''}`}
              aria-pressed={tourActive}
              onClick={() => {
                setTourActive((prev) => {
                  const next = !prev
                  if (!next) notify('已暂停全球演示导览', 'default')
                  return next
                })
              }}
            >
              {tourActive ? <Pause size={12} /> : <Play size={12} />}
              <span>{tourActive ? '暂停导览' : '一键演示导览'}</span>
            </button>
          </div>
        </div>
      )}

      {/* MAIN SPATIAL WORKSPACE + HUD OVERLAYS */}
      <main className="workspace-main">
        {/* CENTRAL FULL-BLEED 3D GLOBE / 2D MAP */}
        <section className="spatial-backdrop" aria-label="主空间视图">
          {rendererNotice && (
            <div className="renderer-notice" role="status">
              {rendererNotice}
            </div>
          )}
          {actionToast && !rendererNotice && (
            <div className={`action-toast is-${actionToast.tone}`} role="status">
              {actionToast.text}
            </div>
          )}
          <ErrorBoundary
            title="空间渲染视图加载异常"
            description="三维 WebGL 或二维海图模块发生异常，可立即切换至 2D 海图视图继续使用所有态势分析功能。"
            fallbackActionLabel={spatialMode === '3d' ? '切换到 2D 地图' : '重试加载地图'}
            onFallbackAction={() => {
              if (spatialMode === '3d') fallBackTo2d()
            }}
          >
            <Suspense
              fallback={
                <div className="spatial-loading-fallback">
                  <span>正在加载空间渲染引擎…</span>
                </div>
              }
            >
              {spatialMode === '3d' ? (
                <GlobeWorkspace
                  ports={filteredPorts}
                  earthquakes={filteredEarthquakes}
                  weatherStations={weatherStations}
                  globalGrid={globalGrid}
                  earthMode={earthMode}
                  onEarthModeChange={(mode) => {
                    setEarthMode(mode)
                    const messages: Record<EarthLayerMode, { text: string; tone: ToastTone }> = {
                      satellite: {
                        text: '卫星地球：NASA Blue Marble + Natural Earth 50m 全球立体浮雕',
                        tone: 'default',
                      },
                      terrain: {
                        text: '全球地形：Natural Earth 1:50m 360° 陆地海拔与海底海沟/中脊测深图',
                        tone: 'emerald',
                      },
                      temperature: {
                        text: '全球温度：Open-Meteo 162 点实时全球气温热力场 (MODEL DATA · 点击查 24h)',
                        tone: 'coral',
                      },
                      wind: {
                        text: '全球气象：Open-Meteo 实时全球风速、云量与 162 点风向矢量 (MODEL DATA)',
                        tone: 'teal',
                      },
                      currents: {
                        text: '全球洋流：Open-Meteo Marine 全球表层洋流流速、流向与有效波高 (MODEL DATA)',
                        tone: 'teal',
                      },
                    }
                    const info = messages[mode]
                    if (mode === 'temperature' || mode === 'wind' || mode === 'currents') {
                      setTrendTab('weather')
                    }
                    notify(info.text, info.tone)
                  }}
                  portsVisible={portsVisible}
                  earthquakesVisible={earthquakesVisible}
                  weatherVisible={weatherVisible}
                  vesselsVisible={vesselsVisible}
                  inspectMarine={inspectMarine}
                  onBoundsChange={setBounds}
                  onSelection={selectMapItem}
                  onVesselSelection={selectLiveAisPosition}
                  onUnavailable={fallBackTo2d}
                  onTogglePorts={() => {
                    const next = !portsVisible
                    setPortsVisible(next)
                    notify(
                      next ? `港口图层已开启 (${filteredPorts.length} 视口点位)` : '港口图层已隐藏',
                    )
                  }}
                  onToggleEarthquakes={() => {
                    const next = !earthquakesVisible
                    setEarthquakesVisible(next)
                    if (next && earthquakes.length === 0) {
                      notify(
                        'USGS 地震图层已开启；点击右上角“同步官源”可立即拉取最新 24h 地震',
                        'coral',
                      )
                    } else {
                      notify(
                        next
                          ? `USGS 地震图层已开启 (${earthquakes.length} 条真实记录)`
                          : '地震图层已隐藏',
                        next ? 'coral' : 'default',
                      )
                    }
                  }}
                  onToggleWeather={() => {
                    const next = !weatherVisible
                    setWeatherVisible(next)
                    setInspectMarine(next)
                    if (next) setTrendTab('weather')
                    notify(
                      next
                        ? `全球气象风场矢量已开启 (${weatherStations.length} 航道 · 点击任意海域查 24h 风浪)`
                        : '气象风场矢量与点查已关闭',
                      next ? 'teal' : 'default',
                    )
                  }}
                  onToggleVessels={() => {
                    const next = !vesselsVisible
                    setVesselsVisible(next)
                    if (next) focusCoordinate(25.0, 60.0, '芬兰湾 Live AIS', 2.08)
                    notify(
                      next
                        ? `芬兰湾实时船舶图层已开启 (${liveVesselsList.length} 艘 · 已飞掠定位)`
                        : '实时船舶图层已隐藏',
                      next ? 'emerald' : 'default',
                    )
                  }}
                  onToggleTracksNotice={(visible) => {
                    if (visible) {
                      focusCoordinate(-90.0, 29.0, '美湾历史航迹', 2.2)
                      notify('已开启美湾历史 AIS 航迹并飞掠定位', 'default')
                    } else {
                      notify('已隐藏历史航迹与覆盖框')
                    }
                  }}
                  minimalMode={minimalMode}
                  onToggleMinimalMode={() => {
                    const next = !minimalMode
                    setMinimalMode(next)
                    notify(
                      next ? '已进入极简沉浸地球模式（再点“极简”恢复）' : '已恢复双侧态势仪表栏',
                    )
                  }}
                  historyTracks={historyTracks?.tracks ?? []}
                  liveVessels={liveAisUsable ? liveVesselsList : []}
                  flights={flightsData?.flights ?? []}
                  flightsVisible={flightsVisible}
                  onToggleFlights={() => {
                    const next = !flightsVisible
                    setFlightsVisible(next)
                    notify(
                      next
                        ? `独立实时航班图层已开启 (${flightsData?.total_aircraft ?? 0} 架 · ${flightsData?.routed_count ?? 0} 条实测航线弧)`
                        : '实时航班图层已隐藏',
                    )
                  }}
                  onFlightSelection={selectLiveFlight}
                  hazards={hazardsData?.events ?? []}
                  hazardsVisible={hazardsVisible}
                  onToggleHazards={() => {
                    const next = !hazardsVisible
                    setHazardsVisible(next)
                    notify(
                      next
                        ? `GDACS 全球台风与灾情预警已开启 (${hazardsData?.total_events ?? 0} 起)`
                        : 'GDACS 灾情预警已隐藏',
                      next ? 'coral' : 'default',
                    )
                  }}
                  onHazardSelection={selectGdacsHazard}
                  fintrafficVessels={fintrafficData?.vessels ?? []}
                  onFintrafficVesselSelection={selectFintrafficVessel}
                  corridors={corridorsData?.corridors ?? []}
                  corridorsVisible={corridorsVisible}
                  onToggleCorridors={() => {
                    const next = !corridorsVisible
                    setCorridorsVisible(next)
                    notify(
                      next
                        ? `全球参考海运核心航道已开启 (${corridorsData?.total_corridors ?? 0} 条)`
                        : '海运核心航道已隐藏',
                      next ? 'teal' : 'default',
                    )
                  }}
                  onCorridorSelection={selectMaritimeCorridor}
                  satellites={satellitesData?.satellites ?? []}
                  satellitesVisible={satellitesVisible}
                  onToggleSatellites={() => {
                    const next = !satellitesVisible
                    setSatellitesVisible(next)
                    notify(
                      next
                        ? `在轨卫星与空间站图层已开启 (${satellitesData?.total_satellites ?? 0} 颗 · CelesTrak NORAD)`
                        : '在轨卫星图层已隐藏',
                      next ? 'default' : 'default',
                    )
                  }}
                  onSatelliteSelection={selectSatellite}
                  voyages={voyagesData?.voyages ?? []}
                  voyagesVisible={voyagesVisible}
                  onToggleVoyages={() => {
                    const next = !voyagesVisible
                    setVoyagesVisible(next)
                    if (next) focusCoordinate(22.5, 59.5, '波罗的海实船航次', 2.1, false)
                    notify(
                      next
                        ? `真实单船航次已开启 (${voyagesData?.total_voyages ?? 0} 条 Fintraffic 靠港链路)`
                        : '真实单船航次已隐藏',
                      next ? 'emerald' : 'default',
                    )
                  }}
                  onVoyageSelection={selectRealVoyage}
                  cables={cablesData?.cables ?? []}
                  cablesVisible={cablesVisible}
                  onToggleCables={() => {
                    const next = !cablesVisible
                    setCablesVisible(next)
                    notify(
                      next
                        ? `全球海底光缆网络已开启 (${cablesData?.returned_cables ?? 0} / ${cablesData?.total_catalog_cables ?? 0} 条 · TeleGeography)`
                        : '全球海底光缆网络已隐藏',
                      next ? 'coral' : 'default',
                    )
                  }}
                  aurora={auroraData}
                  auroraVisible={auroraVisible}
                  onToggleAurora={() => {
                    const next = !auroraVisible
                    setAuroraVisible(next)
                    if (next && auroraData) {
                      setMultiSelection({ kind: 'aurora', aurora: auroraData })
                      focusCoordinate(18, 70, '北极极光椭圆', 3.1, false)
                    }
                    notify(
                      next
                        ? `NOAA 实时南北极光椭圆已开启 (${auroraData?.storm_scale ?? 'MODEL DATA'})`
                        : '南北极光椭圆已隐藏',
                      next ? 'emerald' : 'default',
                    )
                  }}
                  onAuroraInspect={inspectAurora}
                  eonetEvents={eonetData?.events ?? []}
                  eonetVisible={eonetVisible}
                  onToggleEonet={() => {
                    const next = !eonetVisible
                    setEonetVisible(next)
                    notify(
                      next
                        ? `NASA EONET 自然异动已开启 (${eonetData?.total_events ?? 0} 起：冰山/火山/风暴/林火)`
                        : 'NASA 自然异动图层已隐藏',
                      next ? 'coral' : 'default',
                    )
                  }}
                  onEonetSelection={selectEonetEvent}
                  buoys={buoysData?.buoys ?? []}
                  buoysVisible={buoysVisible}
                  onToggleBuoys={() => {
                    const next = !buoysVisible
                    setBuoysVisible(next)
                    notify(
                      next
                        ? `NOAA NDBC 实体物理海洋浮标已开启 (${buoysData?.returned_stations ?? 0} 座实测站)`
                        : 'NOAA 实体浮标图层已隐藏',
                      next ? 'emerald' : 'default',
                    )
                  }}
                  onBuoySelection={selectNdbcBuoy}
                  measureMode={measureMode}
                  onToggleMeasureMode={() => {
                    const next = !measureMode
                    setMeasureMode(next)
                    if (next) {
                      setMeasureOrigin(null)
                      setRoutePlan(null)
                      setTourActive(false)
                      notify('已开启三维两点航线测距模式：请依次点击起点与终点', 'teal')
                    } else {
                      setMeasureOrigin(null)
                      notify('已退出航线测距模式')
                    }
                  }}
                  measureOrigin={measureOrigin}
                  routePlan={routePlan}
                  onMeasurePoint={(pt) => void handleMeasurePoint(pt)}
                  highlightedPass={highlightedPass}
                  timeOffsetMinutes={timeOffsetMinutes}
                  onTimeOffsetChange={setTimeOffsetMinutes}
                  demoScenes={demoScenes}
                  onSelectDemoScene={handleSelectDemoScene}
                  tourActive={tourActive}
                  onToggleTour={() => {
                    setTourActive((prev) => {
                      const next = !prev
                      if (!next) notify('已暂停全球自动巡航（可自由拖拽观察）', 'default')
                      return next
                    })
                  }}
                  onUserInteract={() => {
                    setTourActive((prev) => (prev ? false : prev))
                  }}
                  cameraTarget={cameraTarget}
                  onFeedback={notify}
                />
              ) : (
                <MapWorkspace
                  ports={filteredPorts}
                  earthquakes={filteredEarthquakes}
                  weatherStations={weatherStations}
                  portsVisible={portsVisible}
                  earthquakesVisible={earthquakesVisible}
                  weatherVisible={weatherVisible}
                  vesselsVisible={vesselsVisible}
                  inspectMarine={inspectMarine}
                  onBoundsChange={setBounds}
                  onSelection={selectMapItem}
                  liveAis={{ state: liveAis, transportConnected: liveAisTransportConnected }}
                  onVesselSelection={selectLiveAisPosition}
                  selectedVesselMmsi={selectedLiveAisMmsi}
                  cameraTarget={cameraTarget}
                  historyTracks={historyTracks?.tracks ?? []}
                  corridorCells={historyCorridors?.cells ?? []}
                  geofences={geofences}
                  playbackIso={playbackIso}
                  showHistoryLayers={activeView === 'history' || activeView === 'risk'}
                />
              )}
            </Suspense>
          </ErrorBoundary>
        </section>

        {/* OVERVIEW COMMAND CENTER DUAL HUD RAILS */}
        {activeView === 'overview' && !minimalMode && (
          <>
            <aside className="hud-rail is-left" aria-label="左侧港航态势分析栏">
              {/* Card 1: Real Data Distribution Donut (Every Row Clickable!) */}
              <section className="hud-card">
                <div className="hud-card-head">
                  <h2>实时港航数据分布</h2>
                  <span className="content-pill">DERIVED</span>
                </div>
                <DonutBreakdownChart
                  segments={donutSegments}
                  centerValue={totalIndexedRecords.toLocaleString()}
                  centerLabel="已核验记录"
                />
                <div className="hud-card-foot">
                  <span>
                    平台状态：
                    <strong>
                      {platform.kind === 'ready'
                        ? platform.status.system.overall_state === 'READY'
                          ? '运行正常'
                          : platform.status.system.overall_state === 'DEGRADED'
                            ? '部分降级'
                            : platform.status.system.overall_state
                        : platform.kind === 'error'
                          ? 'DATA UNAVAILABLE'
                          : '检查中'}
                    </strong>
                  </span>
                  <span>
                    {platform.kind === 'ready'
                      ? `${availableSourcesCount}/${sourcesList.length} 官源可用`
                      : 'OFFLINE'}
                  </span>
                </div>
              </section>

              {/* Card 2: Time-Series Trend Area Chart (Wind/Wave + History + Quakes) */}
              <section className="hud-card">
                <div className="hud-card-head">
                  <h2>时空态势趋势</h2>
                  <div className="mini-tabs" role="group" aria-label="趋势数据源切换">
                    <button
                      type="button"
                      className={`mini-tab ${trendTab === 'weather' ? 'is-active' : ''}`}
                      onClick={() => setTrendTab('weather')}
                    >
                      风浪
                    </button>
                    <button
                      type="button"
                      className={`mini-tab ${trendTab === 'seismic' ? 'is-active' : ''}`}
                      onClick={() => setTrendTab('seismic')}
                    >
                      地震
                    </button>
                    <button
                      type="button"
                      className={`mini-tab ${trendTab === 'history' ? 'is-active' : ''}`}
                      onClick={() => setTrendTab('history')}
                    >
                      航迹
                    </button>
                  </div>
                </div>
                <AreaTrendChart
                  ariaLabel={trendSeries.label}
                  unit={trendSeries.unit}
                  color={trendSeries.color}
                  points={trendSeries.points}
                  emptyText="DATA UNAVAILABLE"
                />
                <div className="hud-card-foot">
                  <span>{trendSeries.label}</span>
                  <span>UTC</span>
                </div>
              </section>

              {/* Card 3: Ranked Top-5, Multi-Domain Feeds & Accessible Viewport Records */}
              <section className="hud-card is-grow">
                <div className="hud-card-head is-stacked">
                  <div className="hud-card-title-row">
                    <h2>全球实时热点清单</h2>
                    <span className="bounds-tag">点击直飞</span>
                  </div>
                  <div className="mini-tabs is-wrap" role="group" aria-label="清单视图切换">
                    {(
                      [
                        { id: 'viewport', label: '视口' },
                        { id: 'satellites', label: '卫星' },
                        { id: 'voyages', label: '航次' },
                        { id: 'flights', label: '航班' },
                        { id: 'corridors', label: '航道' },
                        { id: 'cables', label: '光缆' },
                        { id: 'buoys', label: '浮标' },
                        { id: 'eonet', label: '异动' },
                        { id: 'hazards', label: '灾情' },
                        { id: 'weather', label: '风场' },
                        { id: 'seismic', label: '地震' },
                        { id: 'countries', label: '国家' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        className={`mini-tab ${rankTab === tab.id ? 'is-active' : ''}`}
                        onClick={() => setRankTab(tab.id)}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {countryFocusPorts && rankTab === 'viewport' && (
                  <div className="hud-card-foot" style={{ borderTop: 0, paddingTop: 0 }}>
                    <span>国家筛选：{countryFocusPorts.code}</span>
                    <button
                      type="button"
                      className="mini-tab"
                      onClick={() => {
                        setCountryFocusPorts(null)
                        notify('已恢复全球视口记录')
                      }}
                    >
                      清除筛选
                    </button>
                  </div>
                )}

                {rankTab === 'satellites' ? (
                  satellitesData && satellitesData.satellites.length > 0 ? (
                    <div className="ranked-list">
                      {satellitesData.satellites.map((sat, idx) => (
                        <button
                          key={sat.norad_id}
                          type="button"
                          className="ranked-row is-clickable"
                          onClick={() => selectSatellite(sat)}
                        >
                          <span className={`rank-badge is-r${Math.min(idx + 1, 5)}`}>
                            {sat.category === 'station' ? '站' : idx + 1}
                          </span>
                          <strong>{sat.display_name}</strong>
                          <span>{Math.round(sat.altitude_km)} km</span>
                          <small>{sat.velocity_kms.toFixed(1)} km/s</small>
                        </button>
                      ))}
                    </div>
                  ) : feedStatuses.satellites === 'unavailable' ? (
                    <p className="record-state is-unavailable">
                      DATA UNAVAILABLE · CelesTrak 卫星星历服务暂不可达
                    </p>
                  ) : (
                    <p className="record-state">正在同步 CelesTrak NORAD 真实在轨卫星星历…</p>
                  )
                ) : rankTab === 'voyages' ? (
                  voyagesData && voyagesData.voyages.length > 0 ? (
                    <div className="ranked-list">
                      {voyagesData.voyages.slice(0, 12).map((voy, idx) => (
                        <button
                          key={voy.voyage_id}
                          type="button"
                          className="ranked-row is-clickable"
                          onClick={() => selectRealVoyage(voy)}
                        >
                          <span className={`rank-badge is-r${Math.min(idx + 1, 5)}`}>
                            {idx + 1}
                          </span>
                          <strong>{voy.vessel_name}</strong>
                          <span>
                            {voy.stops[0]?.un_locode}→{voy.stops[voy.stops.length - 1]?.un_locode}
                          </span>
                          <small>{voy.distance_nm} NM</small>
                        </button>
                      ))}
                    </div>
                  ) : feedStatuses.voyages === 'unavailable' ? (
                    <p className="record-state is-unavailable">
                      DATA UNAVAILABLE · Fintraffic 实船航次暂不可达
                    </p>
                  ) : (
                    <p className="record-state">正在同步 Fintraffic 实船靠港与航次路径…</p>
                  )
                ) : rankTab === 'cables' ? (
                  cablesData && cablesData.cables.length > 0 ? (
                    <div className="ranked-list">
                      {cablesData.cables.slice(0, 14).map((cab, idx) => (
                        <button
                          key={cab.cable_id}
                          type="button"
                          className="ranked-row is-clickable"
                          onClick={() => selectSubmarineCable(cab)}
                        >
                          <span className={`rank-badge is-r${Math.min(idx + 1, 5)}`}>
                            {idx + 1}
                          </span>
                          <strong>{cab.name}</strong>
                          <span>{cab.length_km_est.toLocaleString()} km</span>
                          <small>{cab.segments.length} 段</small>
                        </button>
                      ))}
                    </div>
                  ) : feedStatuses.cables === 'unavailable' ? (
                    <p className="record-state is-unavailable">
                      DATA UNAVAILABLE · TeleGeography 海缆源暂不可达
                    </p>
                  ) : (
                    <p className="record-state">正在同步 TeleGeography 全球海底光缆网络…</p>
                  )
                ) : rankTab === 'buoys' ? (
                  buoysData && buoysData.buoys.length > 0 ? (
                    <div className="ranked-list">
                      {buoysData.buoys.slice(0, 14).map((buoy, idx) => (
                        <button
                          key={buoy.station_id}
                          type="button"
                          className="ranked-row is-clickable"
                          onClick={() => selectNdbcBuoy(buoy)}
                        >
                          <span className={`rank-badge is-r${Math.min(idx + 1, 5)}`}>
                            {idx + 1}
                          </span>
                          <strong>浮标 #{buoy.station_id}</strong>
                          <span>
                            {buoy.wave_height_m !== null
                              ? `浪 ${buoy.wave_height_m.toFixed(1)}m`
                              : buoy.water_temp_c !== null
                                ? `水 ${buoy.water_temp_c.toFixed(1)}°C`
                                : buoysData.source_state}
                          </span>
                          <small>
                            {buoy.wind_speed_kn !== null
                              ? `${buoy.wind_speed_kn.toFixed(0)} kt`
                              : `${buoy.latitude.toFixed(0)}°`}
                          </small>
                        </button>
                      ))}
                    </div>
                  ) : feedStatuses.buoys === 'unavailable' ? (
                    <p className="record-state is-unavailable">
                      DATA UNAVAILABLE · NOAA NDBC 浮标源暂不可达
                    </p>
                  ) : (
                    <p className="record-state">正在同步 NOAA NDBC 全球实体物理浮标…</p>
                  )
                ) : rankTab === 'eonet' ? (
                  eonetData && eonetData.events.length > 0 ? (
                    <div className="ranked-list">
                      {eonetData.events.slice(0, 14).map((ev, idx) => (
                        <button
                          key={ev.event_id}
                          type="button"
                          className="ranked-row is-clickable"
                          onClick={() => selectEonetEvent(ev)}
                        >
                          <span className={`rank-badge is-r${Math.min(idx + 1, 5)}`}>
                            {ev.category_id === 'seaLakeIce'
                              ? '冰'
                              : ev.category_id === 'volcanoes'
                                ? '火'
                                : ev.category_id === 'severeStorms'
                                  ? '风'
                                  : '林'}
                          </span>
                          <strong>{ev.title}</strong>
                          <span>{ev.track_points.length} 点</span>
                          <small>{ev.latest_date ? ev.latest_date.slice(5, 10) : 'NASA'}</small>
                        </button>
                      ))}
                    </div>
                  ) : feedStatuses.eonet === 'unavailable' ? (
                    <p className="record-state is-unavailable">
                      DATA UNAVAILABLE · NASA EONET 自然异动源暂不可达
                    </p>
                  ) : (
                    <p className="record-state">正在同步 NASA EONET 全球自然异动事件…</p>
                  )
                ) : rankTab === 'flights' ? (
                  flightsData && flightsData.flights.length > 0 ? (
                    <div className="ranked-list">
                      {flightsData.flights.slice(0, 10).map((fl, idx) => (
                        <button
                          key={fl.icao_hex}
                          type="button"
                          className="ranked-row is-clickable"
                          onClick={() => selectLiveFlight(fl)}
                        >
                          <span className={`rank-badge is-r${Math.min(idx + 1, 5)}`}>
                            {idx + 1}
                          </span>
                          <strong>
                            {fl.callsign ?? fl.icao_hex}
                            {fl.route
                              ? ` · ${fl.route.origin_iata ?? fl.route.origin_icao}→${fl.route.destination_iata ?? fl.route.destination_icao}`
                              : ''}
                          </strong>
                          <span>
                            {fl.altitude_ft !== null
                              ? `${Math.round(fl.altitude_ft / 100) * 100} 英尺`
                              : '—'}
                          </span>
                          <small>
                            {fl.aircraft_type ?? AVIATION_HUB_NAME_ZH[fl.hub_name] ?? fl.hub_name}
                          </small>
                        </button>
                      ))}
                    </div>
                  ) : feedStatuses.flights === 'unavailable' ? (
                    <p className="record-state is-unavailable">
                      DATA UNAVAILABLE · ADS-B 实时航班源暂不可达
                    </p>
                  ) : (
                    <p className="record-state">正在同步全球 9 枢纽真实 ADS-B 航班与航线…</p>
                  )
                ) : rankTab === 'corridors' ? (
                  corridorsData && corridorsData.corridors.length > 0 ? (
                    <div className="ranked-list">
                      {corridorsData.corridors.map((corr, idx) => (
                        <button
                          key={corr.corridor_id}
                          type="button"
                          className="ranked-row is-clickable"
                          onClick={() => selectMaritimeCorridor(corr)}
                        >
                          <span className={`rank-badge is-r${Math.min(idx + 1, 5)}`}>
                            {idx + 1}
                          </span>
                          <strong>{corr.name}</strong>
                          <span>{corr.distance_nm.toLocaleString()} NM</span>
                          <small>
                            {corr.wave_height_m !== null
                              ? `浪 ${corr.wave_height_m.toFixed(1)}m`
                              : corr.origin_locode}
                          </small>
                        </button>
                      ))}
                    </div>
                  ) : feedStatuses.corridors === 'unavailable' ? (
                    <p className="record-state is-unavailable">
                      DATA UNAVAILABLE · 海运走廊数据暂不可达
                    </p>
                  ) : (
                    <p className="record-state">正在加载全球参考海运走廊…</p>
                  )
                ) : rankTab === 'hazards' ? (
                  hazardsData && hazardsData.events.length > 0 ? (
                    <div className="ranked-list">
                      {hazardsData.events.slice(0, 10).map((haz, idx) => (
                        <button
                          key={haz.event_uid}
                          type="button"
                          className="ranked-row is-clickable"
                          onClick={() => selectGdacsHazard(haz)}
                        >
                          <span className={`rank-badge is-r${Math.min(idx + 1, 5)}`}>
                            {haz.event_type === 'TC'
                              ? '台风'
                              : haz.event_type === 'FL'
                                ? '洪水'
                                : haz.event_type === 'VO'
                                  ? '火山'
                                  : haz.event_type === 'TS'
                                    ? '海啸'
                                    : haz.event_type}
                          </span>
                          <strong>{haz.name}</strong>
                          <span>{ALERT_LEVEL_ZH[haz.alert_level] ?? haz.alert_level}</span>
                          <small>
                            {haz.severity_value !== null && haz.severity_unit
                              ? `${haz.severity_value.toFixed(0)} ${haz.severity_unit}`
                              : (haz.country ?? '远洋')}
                          </small>
                        </button>
                      ))}
                    </div>
                  ) : feedStatuses.hazards === 'unavailable' ? (
                    <p className="record-state is-unavailable">
                      DATA UNAVAILABLE · GDACS 官方灾情预警源暂不可达
                    </p>
                  ) : feedStatuses.hazards === 'loading' ? (
                    <p className="record-state">正在同步 GDACS 全球热带气旋与灾情预警…</p>
                  ) : (
                    <p className="record-state">当前无活跃 GDACS 热带气旋/海啸/洪水预警</p>
                  )
                ) : rankTab === 'countries' ? (
                  portSummary ? (
                    <div className="ranked-list">
                      {portSummary.top_countries.slice(0, 6).map((item, idx) => (
                        <button
                          key={item.country_code}
                          type="button"
                          className="ranked-row is-clickable"
                          onClick={() => void handleSelectCountryTop(item.country_code)}
                        >
                          <span className={`rank-badge is-r${idx + 1}`}>{idx + 1}</span>
                          <strong>{item.country_code} 港口群</strong>
                          <span>{item.total_ports.toLocaleString()} 港</span>
                          <small>
                            坐标{' '}
                            {((item.geocoded_ports / Math.max(item.total_ports, 1)) * 100).toFixed(
                              0,
                            )}
                            %
                          </small>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="record-state is-unavailable">DATA UNAVAILABLE</p>
                  )
                ) : rankTab === 'weather' ? (
                  weatherStations.length > 0 ? (
                    <div className="ranked-list">
                      {[...weatherStations]
                        .sort((a, b) => (b.wind_speed_kn ?? 0) - (a.wind_speed_kn ?? 0))
                        .slice(0, 8)
                        .map((st, idx) => (
                          <button
                            key={st.station_id}
                            type="button"
                            className="ranked-row is-clickable"
                            onClick={() => selectMapItem({ kind: 'weather', station: st })}
                          >
                            <span className={`rank-badge is-r${idx + 1}`}>{idx + 1}</span>
                            <strong>{st.name}</strong>
                            <span>
                              {st.wind_speed_kn !== null
                                ? `${st.wind_speed_kn.toFixed(0)} kt`
                                : '—'}
                            </span>
                            <small>
                              {st.wave_height_m !== null
                                ? `浪 ${st.wave_height_m.toFixed(1)}m`
                                : formatCompass(st.wind_direction_deg)}
                            </small>
                          </button>
                        ))}
                    </div>
                  ) : (
                    <p className="record-state is-unavailable">DATA UNAVAILABLE</p>
                  )
                ) : rankTab === 'seismic' ? (
                  filteredEarthquakes.length > 0 ? (
                    <div className="ranked-list">
                      {[...filteredEarthquakes]
                        .sort((a, b) => (b.magnitude ?? 0) - (a.magnitude ?? 0))
                        .slice(0, 8)
                        .map((eq, idx) => (
                          <button
                            key={eq.id}
                            type="button"
                            className="ranked-row is-clickable"
                            onClick={() => selectMapItem({ kind: 'earthquake', record: eq })}
                          >
                            <span className={`rank-badge is-r${idx + 1}`}>{idx + 1}</span>
                            <strong>{eq.place ?? eq.event_id}</strong>
                            <span>M {eq.magnitude?.toFixed(1) ?? '—'}</span>
                            <small>{eq.depth_km.toFixed(0)} km</small>
                          </button>
                        ))}
                    </div>
                  ) : (
                    <p className="record-state">
                      当前视口暂无地震记录（可点击右上角“同步官源”拉取 USGS 24h 地震）
                    </p>
                  )
                ) : (
                  <ViewportRecordsList
                    ports={filteredPorts}
                    earthquakes={filteredEarthquakes}
                    portsState={spatial?.ports}
                    earthquakesState={spatial?.earthquakes}
                    selected={selected}
                    onSelect={selectMapItem}
                  />
                )}
              </section>
            </aside>

            <aside className="hud-rail is-right" aria-label="右侧情报与状态监控栏">
              {/* Top 4 Real Clickable Multi-Hue KPI Tiles */}
              <section className="kpi-quad" aria-label="核心真实数据概览">
                <button
                  type="button"
                  className="kpi-tile is-ports"
                  onClick={() => {
                    setPortsVisible(true)
                    setRankTab('countries')
                    notify('公开港口：UNECE UN/LOCODE 17,600 个真实记录')
                  }}
                >
                  <Anchor size={14} className="kpi-ico is-cyan" aria-hidden="true" />
                  <span>公开港口</span>
                  <strong>
                    {portSummary
                      ? portSummary.total_ports.toLocaleString()
                      : spatial?.ports.kind === 'ready'
                        ? spatial.ports.total.toLocaleString()
                        : '—'}
                  </strong>
                </button>
                <button
                  type="button"
                  className="kpi-tile is-live"
                  onClick={() => {
                    setVesselsVisible(true)
                    focusCoordinate(25.0, 60.0, '芬兰湾 Live AIS', 2.05)
                    notify(
                      liveAisUsable
                        ? '已飞往芬兰湾查看 Pelyr 实时船舶'
                        : '已飞往芬兰湾查看 Fintraffic 官方实时船舶',
                      'emerald',
                    )
                  }}
                >
                  <Ship size={14} className="kpi-ico is-green" aria-hidden="true" />
                  <span>实时 AIS</span>
                  <strong>
                    {totalLiveVesselCount > 0 ? totalLiveVesselCount.toLocaleString() : 'OFFLINE'}
                  </strong>
                </button>
                <button
                  type="button"
                  className="kpi-tile is-quakes"
                  onClick={() => {
                    setEarthquakesVisible(true)
                    setRankTab('seismic')
                    setTrendTab('seismic')
                    if (strongestEarthquake) {
                      selectMapItem({ kind: 'earthquake', record: strongestEarthquake })
                    } else {
                      notify('当前无有效地震缓存，点击“同步官源”立即拉取 USGS', 'coral')
                    }
                  }}
                >
                  <Activity size={14} className="kpi-ico is-coral" aria-hidden="true" />
                  <span>24h 地震</span>
                  <strong>
                    {spatial?.earthquakes.kind === 'ready' ? spatial.earthquakes.total : 'OFFLINE'}
                  </strong>
                </button>
                <button
                  type="button"
                  className="kpi-tile is-risk"
                  onClick={() => setActiveView('risk')}
                >
                  <AlertTriangle size={14} className="kpi-ico is-amber" aria-hidden="true" />
                  <span>风险指标</span>
                  <strong>{riskData ? riskData.total_indicators : '—'}</strong>
                </button>
              </section>

              {/* Card 1: Synchronized 2D Overview World Minimap */}
              <section className="hud-card">
                <div className="hud-card-head">
                  <h2>全球覆盖分布</h2>
                  <span className="bounds-tag">{bounds ? formatBounds(bounds) : 'WGS 84'}</span>
                </div>
                <OverviewMinimap
                  bounds={bounds}
                  ports={ports}
                  earthquakes={earthquakes}
                  weatherStations={weatherStations}
                  onFocusCoordinate={(lon, lat, label) => {
                    focusCoordinate(lon, lat, label)
                    notify(`视角已飞掠至 ${label}`)
                  }}
                />
              </section>

              {/* Card 2: Selection Inspector OR Situational Rings + Risk Alerts + Live AIS */}
              <section className="hud-card is-grow">
                <div className="hud-card-head">
                  <h2>{hasSelection ? '对象详情与溯源' : '运行态势与实时船舶'}</h2>
                  {hasSelection ? (
                    <button
                      type="button"
                      className="mini-tab is-return-btn"
                      onClick={(event) => {
                        event.stopPropagation()
                        clearSelection()
                        notify('已返回运行态势与实时船舶总览')
                      }}
                    >
                      返回态势
                    </button>
                  ) : (
                    <span className="content-pill">DERIVED</span>
                  )}
                </div>

                {multiSelection ? (
                  <MultiDomainInspector
                    selection={multiSelection}
                    liveGlobalGrid={globalGrid}
                    onFocusCoordinate={(lon, lat, label, dist) =>
                      focusCoordinate(lon, lat, label, dist ?? 2.2)
                    }
                    onSelectPassIndex={(index, pass) => {
                      if (multiSelection.kind === 'passes') {
                        setMultiSelection({ ...multiSelection, activePassIndex: index })
                        setHighlightedPass({
                          observer: {
                            latitude: multiSelection.snapshot.observer_latitude,
                            longitude: multiSelection.snapshot.observer_longitude,
                          },
                          pass,
                        })
                      }
                    }}
                    onRestartMeasure={() => {
                      setMeasureOrigin(null)
                      setRoutePlan(null)
                      setMeasureMode(true)
                      setMultiSelection(null)
                      notify('请重新点击地球上任意两个港口或海域规划航线', 'teal')
                    }}
                    onClearRoute={() => {
                      setMeasureOrigin(null)
                      setRoutePlan(null)
                      setMeasureMode(false)
                      clearSelection()
                      notify('已清除三维规划航线')
                    }}
                    onClose={() => {
                      clearSelection()
                      notify('已返回运行态势与实时船舶总览')
                    }}
                  />
                ) : selected ? (
                  <SelectionInspector
                    selected={selected}
                    marine={marine}
                    pointWeather={pointWeather}
                    pointWeatherLoading={pointWeatherLoading}
                    weatherMeta={weatherField}
                    onFocusCoordinate={(lon, lat, label, dist) =>
                      focusCoordinate(lon, lat, label, dist ?? 2.15, false)
                    }
                    onPredictPasses={(lat, lon, label) => void handlePredictPasses(lat, lon, label)}
                    onStartMeasureFrom={handleStartMeasureFrom}
                  />
                ) : (
                  <div className="right-scroll-stack">
                    <div className="ring-quad">
                      <MetricRingGauge
                        percent={sourceAvailPct}
                        label="官源可用"
                        detail={`${availableSourcesCount}/${sourcesList.length} 官方源可用`}
                        color="#38bdf8"
                      />
                      <MetricRingGauge
                        percent={geocodePct}
                        label="港口坐标"
                        detail="UN/LOCODE 含坐标占比"
                        color="#f59e0b"
                      />
                      <MetricRingGauge
                        percent={acceptancePct}
                        label="采集接受"
                        detail="近期采集任务平均接受率"
                        color="#a78bfa"
                      />
                      <MetricRingGauge
                        percent={riskReviewPct}
                        label="风险已阅"
                        detail="风险规则人工复核完成率"
                        color="#34d399"
                      />
                    </div>

                    {riskData && riskData.indicators.length > 0 && (
                      <div className="alert-strip" aria-label="近期风险规则提示">
                        {riskData.indicators.slice(0, 3).map((ind) => (
                          <button
                            key={ind.indicator_id}
                            type="button"
                            className={`alert-line is-${ind.severity}`}
                            onClick={() => {
                              focusCoordinate(ind.longitude, ind.latitude, ind.title, 2.2)
                              setActiveView('risk')
                            }}
                          >
                            <AlertTriangle size={12} aria-hidden="true" />
                            <span>{ind.title}</span>
                            <small>{ind.content_label}</small>
                          </button>
                        ))}
                      </div>
                    )}

                    <LiveAisStatusPanel
                      status={liveAis.status}
                      gap={liveAis.gap}
                      transportConnected={liveAisTransportConnected}
                      transportIssue={liveAisTransportIssue}
                      fintrafficFallback={fintrafficData}
                      staticPagesMode={import.meta.env.VITE_STATIC_PAGES_MODE === 'true'}
                    />
                    <LiveAisVesselInspector
                      state={liveAis}
                      transportConnected={liveAisTransportConnected}
                      selectedMmsi={selectedLiveAisMmsi}
                      onSelect={selectLiveAisPosition}
                      fintrafficFallback={fintrafficData}
                      selectedFintrafficMmsi={null}
                      onSelectFintraffic={selectFintrafficVessel}
                    />
                  </div>
                )}
              </section>
            </aside>
          </>
        )}

        {/* DEDICATED PHASE 5 / 6 / 8 / B3 WORKSPACE DRAWERS */}
        {activeView === 'history' && (
          <HistoryAnalyticsDrawer
            summary={historySummary}
            tracks={historyTracks}
            corridors={historyCorridors}
            playbackIso={playbackIso}
            onPlaybackChange={setPlaybackIso}
            onFocusCoordinate={(lon, lat, label) => {
              focusCoordinate(lon, lat, label, 2.05)
              setSpatialMode('2d')
            }}
            onClose={() => setActiveView('overview')}
          />
        )}
        {activeView === 'risk' && (
          <RiskCenterDrawer
            riskData={riskData}
            geofences={geofences}
            actionError={riskActionError}
            onReview={handleReviewRisk}
            onCreateGeofence={handleCreateGeofence}
            onDeleteGeofence={handleDeleteGeofence}
            onFocusCoordinate={(lon, lat, label) => focusCoordinate(lon, lat, label, 2.15)}
            onOpenAdmin={onOpenAdmin}
            onClose={() => setActiveView('overview')}
          />
        )}
        {activeView === 'intelligence' && (
          <IntelligenceDrawer
            presets={intelPresets}
            brief={intelBrief}
            loading={intelLoading}
            actionError={intelActionError}
            onGenerate={handleGenerateBrief}
            onFocusCoordinate={(lon, lat, label) => focusCoordinate(lon, lat, label, 2.2)}
            onClose={() => setActiveView('overview')}
          />
        )}
        {activeView === 'data' && (
          <DataProvenanceDrawer
            status={platform.kind === 'ready' ? platform.status : null}
            runs={ingestionRuns}
            liveFeeds={liveFeedHealth}
            onOpenAdmin={onOpenAdmin}
            onClose={() => setActiveView('overview')}
          />
        )}
      </main>

      {/* BOTTOM 5-CARD MARITIME MODULE STRIP (Each domain color-coded & functional) */}
      {!minimalMode && (
        <footer className="bottom-strip" aria-label="海事功能模块快捷入口">
          <button
            type="button"
            className={`module-card is-live ${spatialMode === '2d' && activeView === 'overview' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveView('overview')
              setVesselsVisible(true)
              setSpatialMode('2d')
              focusCoordinate(25.0, 60.0, '芬兰湾 Live AIS', 2.0)
              notify('已切换 2D 海图并定位芬兰湾实时船舶试点', 'emerald')
            }}
          >
            <div className="module-card-head">
              <Ship size={15} className="kpi-ico is-green" aria-hidden="true" />
              <strong>实时船舶态势</strong>
              <StateBadge
                state={
                  liveAisUsable
                    ? (liveAis.status?.source_state ?? 'OFFLINE')
                    : (fintrafficData?.source_state ?? 'OFFLINE')
                }
              />
            </div>
            <p>
              {totalLiveVesselCount > 0
                ? `波罗的海/芬兰湾实时 AIS ${totalLiveVesselCount.toLocaleString()} 艘${fintrafficData ? ` · 靠港 ${fintrafficData.total_port_calls}` : ''}`
                : '芬兰湾固定试点 · DATA UNAVAILABLE'}
            </p>
          </button>

          <button
            type="button"
            className={`module-card is-weather ${earthMode === 'temperature' || earthMode === 'wind' || earthMode === 'currents' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveView('overview')
              setSpatialMode('3d')
              const nextMode: EarthLayerMode =
                earthMode === 'temperature'
                  ? 'wind'
                  : earthMode === 'wind'
                    ? 'currents'
                    : 'temperature'
              setEarthMode(nextMode)
              setWeatherVisible(true)
              setInspectMarine(true)
              setTrendTab('weather')
              setRankTab('weather')
              notify(
                nextMode === 'temperature'
                  ? '已切换至全球温度地球（再点切换全球风场 / 全球洋流）'
                  : nextMode === 'wind'
                    ? '已切换至全球气象风场地球（再点切换全球洋流）'
                    : '已切换至全球洋流与浪高地球（点击海域查 24h 数据）',
                'teal',
              )
            }}
          >
            <div className="module-card-head">
              <Wind size={15} className="kpi-ico is-teal" aria-hidden="true" />
              <strong>全球气象与洋流</strong>
              <span className="content-pill is-model">MODEL DATA</span>
            </div>
            <p>
              {maxWindStation
                ? `162 全球网格 · 最高风速 ${maxWindStation.name} ${maxWindStation.wind_speed_kn?.toFixed(0) ?? '—'} kt`
                : 'Open-Meteo 全球温度 / 风场 / 洋流专题切换'}
            </p>
          </button>

          <button
            type="button"
            className={`module-card is-quake ${activeView === 'overview' && rankTab === 'seismic' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveView('overview')
              setEarthquakesVisible(true)
              setRankTab('seismic')
              setTrendTab('seismic')
              if (strongestEarthquake) {
                selectMapItem({ kind: 'earthquake', record: strongestEarthquake })
              } else {
                void syncOfficialFeeds()
              }
            }}
          >
            <div className="module-card-head">
              <Activity size={15} className="kpi-ico is-coral" aria-hidden="true" />
              <strong>全球地震监测</strong>
              <StateBadge
                state={spatial?.earthquakes.kind === 'ready' ? earthquakeSourceState : 'OFFLINE'}
              />
            </div>
            <p>
              {strongestEarthquake
                ? `24h ${spatial?.earthquakes.kind === 'ready' ? spatial.earthquakes.total : earthquakes.length} 次 · 最强 M${strongestEarthquake.magnitude?.toFixed(1) ?? '—'} ${strongestEarthquake.place ?? ''}`
                : 'USGS 官方 24h 地震流 · 点击立即拉取'}
            </p>
          </button>

          <button
            type="button"
            className={`module-card is-history ${activeView === 'history' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveView('history')
              focusCoordinate(-90.0, 29.0, '美湾历史航迹', 2.1)
            }}
          >
            <div className="module-card-head">
              <History size={15} className="kpi-ico is-amber" aria-hidden="true" />
              <strong>历史航迹分析</strong>
              <span className="content-pill">DERIVED</span>
            </div>
            <p>
              {historySummary
                ? `美国水域 ${historySummary.unique_vessels} 艘 · 真实航迹回放与对比`
                : 'NOAA MarineCadastre 有界归档'}
            </p>
          </button>

          <button
            type="button"
            className={`module-card is-risk ${activeView === 'risk' || activeView === 'intelligence' ? 'is-active' : ''}`}
            onClick={() => setActiveView(activeView === 'risk' ? 'intelligence' : 'risk')}
          >
            <div className="module-card-head">
              <BrainCircuit size={15} className="kpi-ico is-violet" aria-hidden="true" />
              <strong>风险与证据智能</strong>
              <span className="content-pill is-alert">
                {riskData ? `${riskData.total_indicators} 提示` : '规则引擎'}
              </span>
            </div>
            <p>确定性规则复核 · PostGIS 围栏 · 零幻觉证据简报</p>
          </button>
        </footer>
      )}
    </div>
  )
}

function SelectionInspector({
  selected,
  marine,
  pointWeather,
  pointWeatherLoading,
  weatherMeta,
  onFocusCoordinate,
  onPredictPasses,
  onStartMeasureFrom,
}: {
  selected: MapSelection
  marine: LayerLoadState<MarineForecastRecord> | null
  pointWeather: PointWeatherData | null
  pointWeatherLoading: boolean
  weatherMeta: WeatherFieldData | null
  onFocusCoordinate: (lon: number, lat: number, label: string, dist?: number) => void
  onPredictPasses: (lat: number, lon: number, label: string) => void
  onStartMeasureFrom: (lat: number, lon: number, label: string) => void
}) {
  if (selected.kind === 'port') {
    const { record } = selected
    const decodedFn = decodeUnLocodeFunctions(record.function_code)
    return (
      <div className="inspector-body detail-card">
        <div className="inspector-title">
          <Anchor size={14} aria-hidden="true" />
          <h3>{record.name}</h3>
        </div>
        <p className="inspector-sub">
          {record.un_locode ?? record.source_record_id} · {record.country_code}
        </p>
        <div className="detail-brief-box">
          <span className="detail-brief-tag">港口口岸简介 · UN/LOCODE 官方登记</span>
          <p>
            联合国欧洲经济委员会 (UNECE) 登记的国际贸易与海事口岸节点，具备
            <strong>{decodedFn}</strong>
            等物流枢纽职能，用于全球港口定位与航次起讫点核验。
          </p>
        </div>
        <dl className="fact-list">
          <Fact label="坐标" value={formatCoordinate(record.latitude, record.longitude)} />
          <Fact label="口岸功能" value={decodedFn} />
          <Fact
            label="来源与状态"
            value={`${record.provenance.source_display_name} · ${record.provenance.source_state}`}
          />
          <Fact label="数据版本" value={record.provenance.data_version} />
          <Fact label="入库时间" value={formatUtc(record.provenance.ingested_at)} />
          <Fact
            label="质量标记"
            value={record.quality_flags.length > 0 ? record.quality_flags.join(', ') : '无异常标记'}
          />
        </dl>
        {record.longitude !== null && record.latitude !== null && (
          <div className="detail-actions">
            <button
              type="button"
              className="mini-action-btn"
              onClick={() =>
                onFocusCoordinate(record.longitude!, record.latitude!, record.name, 2.05)
              }
            >
              拉近定位港口
            </button>
            <button
              type="button"
              className="mini-action-btn"
              onClick={() =>
                onPredictPasses(
                  record.latitude!,
                  record.longitude!,
                  `${record.name} (${record.un_locode ?? record.country_code})`,
                )
              }
            >
              预测 24h 天宫/卫星过境
            </button>
            <button
              type="button"
              className="mini-action-btn"
              onClick={() =>
                onStartMeasureFrom(
                  record.latitude!,
                  record.longitude!,
                  `${record.name} (${record.un_locode ?? record.country_code})`,
                )
              }
            >
              设为测距起点
            </button>
          </div>
        )}
        {safeExternalUrl(record.provenance.source_url) && (
          <a
            className="provenance-link"
            href={safeExternalUrl(record.provenance.source_url)!}
            target="_blank"
            rel="noopener noreferrer"
          >
            {record.provenance.attribution_text}
          </a>
        )}
      </div>
    )
  }

  if (selected.kind === 'earthquake') {
    const { record } = selected
    const assessment = getEarthquakeAssessment(record.magnitude, record.depth_km)
    return (
      <div className="inspector-body detail-card">
        <div className="inspector-title">
          <Activity size={14} aria-hidden="true" />
          <h3>{record.place ?? record.event_id}</h3>
        </div>
        <p className="inspector-sub">
          M {record.magnitude?.toFixed(1) ?? '—'} · 震源深度 {record.depth_km.toFixed(1)} km
        </p>
        <div className="detail-brief-box is-alert">
          <span className="detail-brief-tag">
            震情分级解读 · DERIVED · {assessment.magnitudeClass}
          </span>
          <p>
            <strong>{assessment.depthClass}</strong>：{assessment.summary}
          </p>
        </div>
        <dl className="fact-list">
          <Fact label="坐标" value={formatCoordinate(record.latitude, record.longitude)} />
          <Fact label="发生时间" value={formatUtc(record.event_time)} />
          <Fact
            label="来源与状态"
            value={`${record.provenance.source_display_name} · ${record.provenance.source_state}`}
          />
          <Fact label="海啸标识" value={record.tsunami ? '已标记（需核验官方通报）' : '否'} />
        </dl>
        <div className="detail-actions">
          <button
            type="button"
            className="mini-action-btn"
            onClick={() =>
              onFocusCoordinate(
                record.longitude,
                record.latitude,
                record.place ?? record.event_id,
                2.05,
              )
            }
          >
            拉近查看震中
          </button>
          {safeExternalUrl(record.detail_url ?? record.provenance.source_url) && (
            <a
              className="mini-action-btn"
              href={safeExternalUrl(record.detail_url ?? record.provenance.source_url)!}
              target="_blank"
              rel="noopener noreferrer"
            >
              USGS 官方震情 ↗
            </a>
          )}
        </div>
        {safeExternalUrl(record.detail_url ?? record.provenance.source_url) && (
          <a
            className="provenance-link"
            href={safeExternalUrl(record.detail_url ?? record.provenance.source_url)!}
            target="_blank"
            rel="noopener noreferrer"
          >
            {record.provenance.attribution_text}
          </a>
        )}
      </div>
    )
  }

  if (selected.kind === 'weather') {
    const { station } = selected
    const seaAssess = getSeaWeatherAssessment(station.wind_speed_kn, station.wave_height_m)
    return (
      <div className="inspector-body detail-card">
        <div className="inspector-title">
          <Wind size={14} aria-hidden="true" />
          <h3>{station.name}</h3>
        </div>
        <p className="inspector-sub">
          {station.region} · {formatCoordinate(station.latitude, station.longitude)}
        </p>
        <div className="inspector-badges">
          <span className="content-pill is-model">MODEL DATA</span>
          {weatherMeta && <StateBadge state={weatherMeta.source_state} />}
        </div>
        <div className="detail-brief-box is-teal">
          <span className="detail-brief-tag">
            海况风级解读 · DERIVED · {seaAssess.beaufort} / {seaAssess.seaState}
          </span>
          <p>{seaAssess.summary}</p>
        </div>
        <dl className="fact-list">
          <Fact
            label="10m 风速 / 阵风"
            value={`${formatMeasure(station.wind_speed_kn, 'kt')} / ${formatMeasure(station.wind_gusts_kn, 'kt')}`}
          />
          <Fact
            label="风向（来向）"
            value={
              station.wind_direction_deg !== null
                ? `${station.wind_direction_deg.toFixed(0)}° (${formatCompass(station.wind_direction_deg)})`
                : '—'
            }
          />
          <Fact
            label="有效波高 / 周期"
            value={`${formatMeasure(station.wave_height_m, 'm')} / ${formatMeasure(station.wave_period_s, 's')}`}
          />
          <Fact
            label="海流流速 / 流向"
            value={`${formatMeasure(station.ocean_current_velocity_kmh, 'km/h')} · ${formatCompass(station.ocean_current_direction_deg)}`}
          />
          <Fact
            label="海表温度 / 气温"
            value={`${formatMeasure(station.sea_surface_temperature_c, '°C')} / ${formatMeasure(station.air_temperature_c, '°C')}`}
          />
          <Fact label="海平面气压" value={formatMeasure(station.pressure_hpa, 'hPa')} />
          <Fact
            label="有效时刻"
            value={station.observed_at ? formatUtc(station.observed_at) : '—'}
          />
        </dl>
        <p className="provenance-footnote">
          {weatherMeta?.warning ?? '数值模型预报，仅作态势参考，不得用于航行避碰或应急决策。'}
        </p>
        <a
          className="provenance-link"
          href="https://open-meteo.com/en/docs/marine-weather-api"
          target="_blank"
          rel="noopener noreferrer"
        >
          {weatherMeta?.attribution_text ??
            'Weather & marine model data by Open-Meteo.com (CC BY 4.0)'}
        </a>
      </div>
    )
  }

  // Coordinate live Open-Meteo wind + marine point lookup
  const firstHour = pointWeather?.hours[0] ?? null
  return (
    <div className="inspector-body">
      <div className="inspector-title">
        <MapPin size={14} aria-hidden="true" />
        <h3>任意坐标气象海况点查</h3>
      </div>
      <p className="inspector-sub">{formatCoordinate(selected.latitude, selected.longitude)}</p>
      {pointWeatherLoading && !pointWeather && !marine ? (
        <p className="record-state">正在向 Open-Meteo 查询实时风场与海洋模型…</p>
      ) : pointWeather && firstHour ? (
        <>
          <div className="inspector-badges">
            <span className="content-pill is-model">MODEL DATA</span>
            <StateBadge state={pointWeather.source_state} />
            {pointWeather.marine_coverage === 'NO COVERAGE' && (
              <span className="content-pill is-alert">海域 NO COVERAGE</span>
            )}
            {pointWeather.marine_coverage === 'DATA UNAVAILABLE' && (
              <span className="content-pill is-alert">海域 DATA UNAVAILABLE</span>
            )}
          </div>
          <dl className="fact-list">
            <Fact label="有效时刻" value={formatUtc(firstHour.valid_at)} />
            <Fact
              label="10m 风速 / 风向"
              value={`${formatMeasure(firstHour.wind_speed_kn, 'kt')} · ${formatCompass(firstHour.wind_direction_deg)}`}
            />
            <Fact label="海平面气压" value={formatMeasure(firstHour.pressure_hpa, 'hPa')} />
            <Fact label="气温" value={formatMeasure(firstHour.air_temperature_c, '°C')} />
            <Fact
              label="有效波高"
              value={
                pointWeather.marine_coverage === 'NO COVERAGE'
                  ? 'NO COVERAGE (非海域格点)'
                  : pointWeather.marine_coverage === 'DATA UNAVAILABLE'
                    ? 'DATA UNAVAILABLE (海洋模型暂不可达)'
                    : formatMeasure(firstHour.wave_height_m, 'm')
              }
            />
            <Fact
              label="海表温度"
              value={formatMeasure(firstHour.sea_surface_temperature_c, '°C')}
            />
            <Fact
              label="海流流速"
              value={formatMeasure(firstHour.ocean_current_velocity_kmh, 'km/h')}
            />
          </dl>
          <p className="provenance-footnote">{pointWeather.warning}</p>
        </>
      ) : !marine ? (
        <p className="record-state">正在查询 Open-Meteo 海洋模型…</p>
      ) : marine.kind === 'unavailable' ? (
        <p className="record-state is-unavailable">DATA UNAVAILABLE · {marine.message}</p>
      ) : marine.records.length === 0 ? (
        <p className="record-state">
          NO COVERAGE · 该精确坐标在当前存储窗口内无 Open-Meteo Marine 格点记录（不以 0 替代）。
        </p>
      ) : (
        <>
          <span className="content-pill is-model">MODEL DATA</span>
          <dl className="fact-list">
            <Fact label="模型" value={marine.records[0]!.model} />
            <Fact label="有效时刻" value={formatUtc(marine.records[0]!.valid_at)} />
            <Fact label="有效波高" value={formatMeasure(marine.records[0]!.wave_height_m, 'm')} />
            <Fact
              label="海表温度"
              value={formatMeasure(marine.records[0]!.sea_surface_temperature_c, '°C')}
            />
            <Fact
              label="海流流速"
              value={formatMeasure(marine.records[0]!.ocean_current_velocity_kmh, 'km/h')}
            />
          </dl>
        </>
      )}
    </div>
  )
}

function ViewportRecordsList({
  ports,
  earthquakes,
  portsState,
  earthquakesState,
  selected,
  onSelect,
}: {
  ports: PortRecord[]
  earthquakes: EarthquakeRecord[]
  portsState: LayerLoadState<PortRecord> | undefined
  earthquakesState: LayerLoadState<EarthquakeRecord> | undefined
  selected: MapSelection | null
  onSelect: (selection: MapSelection) => void
}) {
  const records = [
    ...earthquakes.slice(0, 4).map((record) => ({
      key: `earthquake-${record.id}`,
      kind: '地震',
      kindClass: 'is-quake',
      title: record.place ?? record.event_id,
      detail: `M ${record.magnitude?.toFixed(1) ?? '—'} · ${formatUtc(record.event_time)}`,
      active: selected?.kind === 'earthquake' && selected.record.id === record.id,
      select: () => onSelect({ kind: 'earthquake', record }),
    })),
    ...ports.slice(0, 6).map((record) => ({
      key: `port-${record.id}`,
      kind: '港口',
      kindClass: '',
      title: record.name || record.un_locode || record.source_record_id,
      detail: `${record.country_code} · ${record.provenance.source_state}`,
      active: selected?.kind === 'port' && selected.record.id === record.id,
      select: () => onSelect({ kind: 'port', record }),
    })),
  ]

  if (!portsState && !earthquakesState) {
    return <p className="record-state">等待视口数据…</p>
  }
  if (records.length === 0) {
    const unavailable =
      portsState?.kind === 'unavailable' && earthquakesState?.kind === 'unavailable'
    return (
      <p className={`record-state ${unavailable ? 'is-unavailable' : ''}`}>
        {unavailable ? 'DATA UNAVAILABLE' : '当前视口内没有公开记录'}
      </p>
    )
  }
  return (
    <div className="viewport-records" aria-label="当前视口记录">
      {records.map((record) => (
        <button
          key={record.key}
          className="record-row"
          type="button"
          aria-pressed={record.active}
          onClick={record.select}
        >
          <span className={`record-kind ${record.kindClass}`}>{record.kind}</span>
          <span className="record-copy">
            <strong>{record.title}</strong>
            <small>{record.detail}</small>
          </span>
        </button>
      ))}
      {ports.length + earthquakes.length > records.length && (
        <p className="record-overflow">
          视口内另有 {ports.length + earthquakes.length - records.length} 条公开记录
        </p>
      )}
    </div>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

function formatBounds(bounds: ViewportBounds) {
  return `${bounds.west.toFixed(0)}°…${bounds.east.toFixed(0)}° / ${bounds.south.toFixed(0)}°…${bounds.north.toFixed(0)}°`
}

function formatCoordinate(latitude: number | null, longitude: number | null) {
  return latitude === null || longitude === null
    ? 'DATA UNAVAILABLE'
    : `${latitude.toFixed(4)}°, ${longitude.toFixed(4)}° WGS 84`
}

function formatMeasure(value: number | null, unit: string) {
  return value === null ? '—' : `${value.toFixed(1)} ${unit}`
}

function formatCompass(deg: number | null) {
  if (deg === null) return '—'
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8
  return dirs[idx]!
}

function formatHourMin(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(date)
}

function formatFullUtc(date: Date) {
  return `${new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(date)} UTC`
}

function formatUtc(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? '时间不可用'
    : `${new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'UTC',
      }).format(date)} UTC`
}

function initialSpatialMode(): SpatialMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return '2d'
  return window.matchMedia('(min-width: 769px)').matches ? '3d' : '2d'
}
