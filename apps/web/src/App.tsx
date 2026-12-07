import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Anchor,
  BrainCircuit,
  Clock3,
  Globe2,
  History,
  MapPin,
  RefreshCw,
  Search,
  Ship,
  Waves,
} from 'lucide-react'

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
import type { LiveAisPosition } from './api/liveAis'
import { openLiveAisSocket } from './api/liveAisSocket'
import { createInitialLiveAisState, reduceLiveAisEvent } from './api/liveAisState'
import {
  loadMarineForecast,
  loadSpatialSnapshot,
  type EarthquakeRecord,
  type LayerLoadState,
  type MarineForecastRecord,
  type PortRecord,
  type SpatialSnapshot,
  type ViewportBounds,
} from './api/spatial'
import { loadPlatformStatus, type PlatformStatus } from './api/status'
import type { CameraTarget } from './components/GlobeWorkspace'
import { AreaTrendChart, DonutBreakdownChart, MetricRingGauge } from './components/HudCharts'
import { LiveAisStatusPanel } from './components/LiveAisStatusPanel'
import { LiveAisVesselInspector } from './components/LiveAisVesselInspector'
import type { MapSelection } from './components/MapWorkspace'
import { OverviewMinimap } from './components/OverviewMinimap'
import { StateBadge } from './components/StateBadge'
import {
  DataProvenanceDrawer,
  HistoryAnalyticsDrawer,
  IntelligenceDrawer,
  RiskCenterDrawer,
} from './components/WorkspaceDrawers'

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
type TrendTab = 'history' | 'seismic' | 'marine'
type RankTab = 'viewport' | 'countries' | 'seismic'

type PlatformView =
  | { kind: 'loading' }
  | { kind: 'ready'; status: PlatformStatus }
  | { kind: 'error'; message: string }

export function App() {
  const [activeView, setActiveView] = useState<ActiveView>('overview')
  const [minimalMode, setMinimalMode] = useState(false)
  const [trendTab, setTrendTab] = useState<TrendTab>('history')
  const [rankTab, setRankTab] = useState<RankTab>('viewport')
  const [searchTerm, setSearchTerm] = useState('')
  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null)
  const [clockText, setClockText] = useState(() => formatFullUtc(new Date()))

  const [liveAis, setLiveAis] = useState(createInitialLiveAisState)
  const [liveAisTransportConnected, setLiveAisTransportConnected] = useState(false)
  const [liveAisTransportIssue, setLiveAisTransportIssue] = useState<string | null>(null)
  const [selectedLiveAisMmsi, setSelectedLiveAisMmsi] = useState<string | null>(null)

  const [platform, setPlatform] = useState<PlatformView>({ kind: 'loading' })
  const [refreshKey, setRefreshKey] = useState(0)
  const [bounds, setBounds] = useState<ViewportBounds | null>(null)
  const [spatial, setSpatial] = useState<SpatialSnapshot | null>(null)
  const [spatialLoading, setSpatialLoading] = useState(false)
  const [selected, setSelected] = useState<MapSelection | null>(null)
  const [marine, setMarine] = useState<LayerLoadState<MarineForecastRecord> | null>(null)
  const [portsVisible, setPortsVisible] = useState(true)
  const [earthquakesVisible, setEarthquakesVisible] = useState(true)
  const [inspectMarine, setInspectMarine] = useState(false)
  const [spatialMode, setSpatialMode] = useState<SpatialMode>(initialSpatialMode)
  const [rendererNotice, setRendererNotice] = useState<string | null>(null)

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

  useEffect(() => {
    const timer = window.setInterval(() => setClockText(formatFullUtc(new Date())), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const focusCoordinate = useCallback(
    (longitude: number, latitude: number, label: string, distance = 2.35) => {
      setCameraTarget({ longitude, latitude, label, distance, nonce: Date.now() })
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
    setSelectedLiveAisMmsi(null)
    setMarine(null)
    setRefreshKey((value) => value + 1)
  }, [])

  const selectMapItem = useCallback((selection: MapSelection) => {
    setMarine(null)
    setSelectedLiveAisMmsi(null)
    setSelected(selection)
    if (
      selection.kind === 'port' &&
      selection.record.longitude !== null &&
      selection.record.latitude !== null
    ) {
      setCameraTarget({
        longitude: selection.record.longitude,
        latitude: selection.record.latitude,
        label: selection.record.name,
        distance: 2.2,
        nonce: Date.now(),
      })
    } else if (selection.kind === 'earthquake') {
      setCameraTarget({
        longitude: selection.record.longitude,
        latitude: selection.record.latitude,
        label: selection.record.place ?? selection.record.event_id,
        distance: 2.3,
        nonce: Date.now(),
      })
    }
  }, [])

  const selectLiveAisPosition = useCallback((position: LiveAisPosition) => {
    setMarine(null)
    setSelected(null)
    setSelectedLiveAisMmsi(position.mmsi)
    setSpatialMode('2d')
  }, [])

  const selectSpatialMode = useCallback((mode: SpatialMode) => {
    setRendererNotice(null)
    setSpatialMode(mode)
  }, [])

  const fallBackTo2d = useCallback(() => {
    setRendererNotice('3D WEBGL 不可用，已切换到 2D 地图')
    setSpatialMode('2d')
  }, [])

  // Live AIS same-origin WebSocket
  useEffect(() => {
    const controller = new AbortController()
    let socket: ReturnType<typeof openLiveAisSocket> | null = null
    try {
      socket = openLiveAisSocket({
        pageUrl: window.location.href,
        signal: controller.signal,
        onEvent: (event) => setLiveAis((state) => reduceLiveAisEvent(state, event)),
        onConnectionChange: setLiveAisTransportConnected,
        onMalformedFrame: () =>
          setLiveAisTransportIssue('Product WebSocket closed after an unsupported frame.'),
      })
    } catch {
      queueMicrotask(() => {
        if (!controller.signal.aborted) {
          setLiveAisTransportIssue('Product WebSocket could not be opened.')
        }
      })
    }
    return () => {
      controller.abort()
      socket?.close()
    }
  }, [refreshKey])

  // Platform status + Phase 4/5/6/8/B3 analytical summaries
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
    ])
      .then(([pSum, runs, hSum, hTracks, hCorr, risks, fences, presets]) => {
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
      })
      .catch(() => {
        // Optional analytical feeds degrade cleanly to DATA UNAVAILABLE.
      })

    return () => controller.abort()
  }, [refreshKey])

  // Bounded spatial viewport snapshot (ports + earthquakes)
  useEffect(() => {
    if (!bounds) return
    const controller = new AbortController()
    let active = true
    const timer = window.setTimeout(() => {
      setSpatialLoading(true)
      void loadSpatialSnapshot(bounds, controller.signal)
        .then((snapshot) => {
          if (active) setSpatial(snapshot)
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

  // Exact-coordinate Open-Meteo Marine forecast lookup
  useEffect(() => {
    if (selected?.kind !== 'coordinate') return
    const controller = new AbortController()
    void loadMarineForecast(selected.latitude, selected.longitude, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setMarine(result)
          if (result.kind === 'ready' && result.records.length > 0) {
            setTrendTab('marine')
          }
        }
      })
      .catch(() => {
        // Ignore superseded coordinate clicks.
      })
    return () => controller.abort()
  }, [selected])

  const ports = useMemo(
    () => (spatial?.ports.kind === 'ready' ? spatial.ports.records : []),
    [spatial],
  )
  const earthquakes = useMemo(
    () => (spatial?.earthquakes.kind === 'ready' ? spatial.earthquakes.records : []),
    [spatial],
  )

  const filteredPorts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    if (!q) return ports
    return ports.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.un_locode?.toLowerCase().includes(q) ?? false) ||
        p.country_code.toLowerCase().includes(q),
    )
  }, [ports, searchTerm])

  const filteredEarthquakes = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    if (!q) return earthquakes
    return earthquakes.filter(
      (e) => (e.place?.toLowerCase().includes(q) ?? false) || e.event_id.toLowerCase().includes(q),
    )
  }, [earthquakes, searchTerm])

  const liveVesselsList = useMemo(() => Object.values(liveAis.positions), [liveAis.positions])
  const liveAisUsable =
    liveAisTransportConnected &&
    !liveAis.requiresSnapshot &&
    liveAis.status?.availability === 'AVAILABLE' &&
    liveAis.status.coverage.state === 'COVERED'

  const handleReviewRisk = useCallback(
    async (indicator: RiskIndicator, status: RiskReviewStatus) => {
      const ok = await updateRiskReview(indicator.indicator_id, {
        rule_id: indicator.rule_id,
        review_status: status,
        reviewed_by: 'analyst',
      })
      if (ok) {
        const refreshed = await loadRiskIndicators()
        if (refreshed) setRiskData(refreshed)
      }
    },
    [],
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
      const created = await createGeofence(payload)
      if (created) {
        setGeofences((prev) => [created, ...prev])
      }
    },
    [],
  )

  const handleDeleteGeofence = useCallback(async (id: string) => {
    const ok = await deleteGeofence(id)
    if (ok) {
      setGeofences((prev) => prev.filter((item) => item.id !== id))
    }
  }, [])

  const handleGenerateBrief = useCallback(
    async (presetId: string, topic: 'overview' | 'ports' | 'seismic' | 'history' | 'risk') => {
      setIntelLoading(true)
      try {
        const brief = await requestIntelligenceBrief({ preset_id: presetId, topic })
        setIntelBrief(brief)
      } finally {
        setIntelLoading(false)
      }
    },
    [],
  )

  // Derived HUD metrics (strictly computed from real API responses; null -> '—')
  const sourcesList = platform.kind === 'ready' ? platform.status.catalog.sources : []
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

  const donutSegments = useMemo(() => {
    const portCount =
      portSummary?.total_ports ?? (spatial?.ports.kind === 'ready' ? spatial.ports.total : 0)
    const histCount = historySummary?.total_positions ?? 0
    const eqCount = spatial?.earthquakes.kind === 'ready' ? spatial.earthquakes.total : 0
    const liveCount = liveAisUsable ? liveVesselsList.length : 0
    return [
      {
        id: 'ports',
        label: '公开港口',
        value: portCount,
        color: '#58c4dd',
        stateLabel: portSummary?.provenance.source_state ?? 'OFFLINE',
        detail: portCount > 0 ? `${portCount.toLocaleString()} 条` : 'OFFLINE',
      },
      {
        id: 'history',
        label: '历史 AIS',
        value: histCount,
        color: '#b6a6eb',
        stateLabel: historySummary?.provenance.source_state ?? 'OFFLINE',
        detail: histCount > 0 ? `${histCount.toLocaleString()} 条` : 'OFFLINE',
      },
      {
        id: 'live',
        label: '实时 AIS',
        value: liveCount,
        color: '#70d5b7',
        stateLabel: liveAisUsable ? (liveAis.status?.source_state ?? 'LIVE') : 'OFFLINE',
        detail: liveAisUsable ? `${liveCount} 艘` : 'OFFLINE',
      },
      {
        id: 'quakes',
        label: 'USGS 地震',
        value: eqCount,
        color: '#ff7b68',
        stateLabel: spatial?.earthquakes.kind === 'ready' ? 'LIVE' : 'OFFLINE',
        detail: spatial?.earthquakes.kind === 'ready' ? `${eqCount} 次` : 'OFFLINE',
      },
    ]
  }, [portSummary, spatial, historySummary, liveAisUsable, liveVesselsList.length, liveAis.status])

  const totalIndexedRecords = donutSegments.reduce((s, item) => s + item.value, 0)

  const trendSeries = useMemo(() => {
    if (trendTab === 'history' && historySummary && historySummary.buckets.length > 0) {
      return {
        unit: '条/桶',
        color: '#58c4dd',
        label: 'DERIVED · 美湾历史 AIS 分桶流量',
        points: historySummary.buckets.map((b) => ({
          label: formatHourMin(b.bucket_start),
          value: b.position_count,
          secondary: `${b.unique_vessels} 艘`,
        })),
      }
    }
    if (trendTab === 'marine' && marine?.kind === 'ready' && marine.records.length > 0) {
      return {
        unit: 'm',
        color: '#70d5b7',
        label: 'MODEL DATA · Open-Meteo 有效波高',
        points: marine.records.slice(0, 12).map((r) => ({
          label: formatHourMin(r.valid_at),
          value: r.wave_height_m ?? 0,
        })),
      }
    }
    // Seismic timeline fallback or explicit seismic tab
    const quakePoints = [...earthquakes]
      .filter((e) => e.magnitude !== null)
      .slice(0, 12)
      .reverse()
      .map((e) => ({
        label: formatHourMin(e.event_time),
        value: Number((e.magnitude ?? 0).toFixed(1)),
        secondary: e.place ?? e.event_id,
      }))
    return {
      unit: 'M',
      color: '#ff7b68',
      label: 'OBSERVED · USGS 地震震级序列',
      points: quakePoints,
    }
  }, [trendTab, historySummary, marine, earthquakes])

  const hasSelection = selected !== null || selectedLiveAisMmsi !== null

  return (
    <div className={`command-center ${minimalMode ? 'is-minimal-hud' : ''}`}>
      {/* TOP COMMAND HEADER */}
      <header className="command-bar">
        <div className="command-left">
          <div className="brand-lockup">
            <span className="brand-mark" aria-hidden="true">
              <Globe2 size={17} />
            </span>
            <div className="brand-copy">
              <span className="brand-name">OceanScope</span>
              <span className="real-data-pill">REAL DATA</span>
            </div>
          </div>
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
          <label className="quick-search" aria-label="过滤视口港口或地震">
            <Search size={13} aria-hidden="true" />
            <input
              type="search"
              placeholder="检索港口 / UNLOCODE…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </label>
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
          <button type="button" className="refresh-button" aria-label="刷新数据" onClick={refresh}>
            <RefreshCw size={13} className={spatialLoading ? 'spin' : ''} aria-hidden="true" />
            <span>刷新数据</span>
          </button>
        </div>
      </header>

      {/* MAIN SPATIAL WORKSPACE + HUD OVERLAYS */}
      <main className="workspace-main">
        {/* CENTRAL FULL-BLEED 3D GLOBE / 2D MAP */}
        <section className="spatial-backdrop" aria-label="主空间视图">
          {rendererNotice && (
            <div className="renderer-notice" role="status">
              {rendererNotice}
            </div>
          )}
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
                portsVisible={portsVisible}
                earthquakesVisible={earthquakesVisible}
                inspectMarine={inspectMarine}
                onBoundsChange={setBounds}
                onSelection={selectMapItem}
                onUnavailable={fallBackTo2d}
                onTogglePorts={() => setPortsVisible((v) => !v)}
                onToggleEarthquakes={() => setEarthquakesVisible((v) => !v)}
                onToggleInspectMarine={() => setInspectMarine((v) => !v)}
                minimalMode={minimalMode}
                onToggleMinimalMode={() => setMinimalMode((v) => !v)}
                historyTracks={historyTracks?.tracks ?? []}
                liveVessels={liveAisUsable ? liveVesselsList : []}
                cameraTarget={cameraTarget}
              />
            ) : (
              <MapWorkspace
                ports={filteredPorts}
                earthquakes={filteredEarthquakes}
                portsVisible={portsVisible}
                earthquakesVisible={earthquakesVisible}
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
        </section>

        {/* OVERVIEW COMMAND CENTER DUAL HUD RAILS */}
        {activeView === 'overview' && !minimalMode && (
          <>
            <aside className="hud-rail is-left" aria-label="左侧港航态势分析栏">
              {/* Card 1: Real Data Distribution Donut */}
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
                        ? platform.status.system.overall_state
                        : platform.kind === 'error'
                          ? 'DATA UNAVAILABLE'
                          : '检查中'}
                    </strong>
                  </span>
                  <span>
                    {platform.kind === 'ready'
                      ? `${availableSourcesCount}/${sourcesList.length} 源可用`
                      : 'OFFLINE'}
                  </span>
                </div>
              </section>

              {/* Card 2: Time-Series Trend Area Chart */}
              <section className="hud-card">
                <div className="hud-card-head">
                  <h2>时空态势趋势</h2>
                  <div className="mini-tabs" role="group" aria-label="趋势数据源切换">
                    <button
                      type="button"
                      className={`mini-tab ${trendTab === 'history' ? 'is-active' : ''}`}
                      onClick={() => setTrendTab('history')}
                    >
                      历史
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
                      className={`mini-tab ${trendTab === 'marine' ? 'is-active' : ''}`}
                      onClick={() => setTrendTab('marine')}
                    >
                      海况
                    </button>
                  </div>
                </div>
                <AreaTrendChart
                  ariaLabel={trendSeries.label}
                  unit={trendSeries.unit}
                  color={trendSeries.color}
                  points={trendSeries.points}
                  emptyText={
                    trendTab === 'marine' ? '开启海况点查后点击地球/地图坐标' : 'DATA UNAVAILABLE'
                  }
                />
                <div className="hud-card-foot">
                  <span>{trendSeries.label}</span>
                  <span>UTC</span>
                </div>
              </section>

              {/* Card 3: Ranked Top-5 & Accessible Viewport Records */}
              <section className="hud-card is-grow">
                <div className="hud-card-head">
                  <h2>港航热点清单</h2>
                  <div className="mini-tabs" role="group" aria-label="清单视图切换">
                    <button
                      type="button"
                      className={`mini-tab ${rankTab === 'viewport' ? 'is-active' : ''}`}
                      onClick={() => setRankTab('viewport')}
                    >
                      视口
                    </button>
                    <button
                      type="button"
                      className={`mini-tab ${rankTab === 'countries' ? 'is-active' : ''}`}
                      onClick={() => setRankTab('countries')}
                    >
                      国家TOP5
                    </button>
                    <button
                      type="button"
                      className={`mini-tab ${rankTab === 'seismic' ? 'is-active' : ''}`}
                      onClick={() => setRankTab('seismic')}
                    >
                      震级TOP5
                    </button>
                  </div>
                </div>

                {rankTab === 'countries' ? (
                  portSummary ? (
                    <div className="ranked-list">
                      {portSummary.top_countries.slice(0, 5).map((item, idx) => (
                        <div key={item.country_code} className="ranked-row">
                          <span className={`rank-badge is-r${idx + 1}`}>{idx + 1}</span>
                          <strong>{item.country_code}</strong>
                          <span>{item.total_ports.toLocaleString()} 港</span>
                          <small>
                            坐标率{' '}
                            {((item.geocoded_ports / Math.max(item.total_ports, 1)) * 100).toFixed(
                              0,
                            )}
                            %
                          </small>
                        </div>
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
                        .slice(0, 5)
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
                    <p className="record-state">当前视口暂无地震记录</p>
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
              {/* Top 4 Real KPI Mini-Cards */}
              <section className="kpi-quad" aria-label="核心真实数据概览">
                <div className="kpi-tile">
                  <Anchor size={14} className="kpi-ico is-cyan" aria-hidden="true" />
                  <span>公开港口</span>
                  <strong>
                    {portSummary
                      ? portSummary.total_ports.toLocaleString()
                      : spatial?.ports.kind === 'ready'
                        ? spatial.ports.total.toLocaleString()
                        : '—'}
                  </strong>
                </div>
                <div className="kpi-tile">
                  <Ship size={14} className="kpi-ico is-green" aria-hidden="true" />
                  <span>实时 AIS</span>
                  <strong>{liveAisUsable ? liveVesselsList.length : 'OFFLINE'}</strong>
                </div>
                <div className="kpi-tile">
                  <History size={14} className="kpi-ico is-violet" aria-hidden="true" />
                  <span>美湾历史</span>
                  <strong>
                    {historySummary ? historySummary.unique_vessels.toLocaleString() : '—'}
                  </strong>
                </div>
                <div className="kpi-tile">
                  <AlertTriangle size={14} className="kpi-ico is-coral" aria-hidden="true" />
                  <span>风险指标</span>
                  <strong>{riskData ? riskData.total_indicators : '—'}</strong>
                </div>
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
                  onFocusCoordinate={(lon, lat, label) => focusCoordinate(lon, lat, label)}
                />
              </section>

              {/* Card 2: Selection Inspector OR Situational Rings + Risk Alerts + Live AIS */}
              <section className="hud-card is-grow">
                <div className="hud-card-head">
                  <h2>{hasSelection ? '对象详情与溯源' : '运行态势与实时船舶'}</h2>
                  {hasSelection ? (
                    <button
                      type="button"
                      className="mini-tab"
                      onClick={() => {
                        setSelected(null)
                        setSelectedLiveAisMmsi(null)
                        setMarine(null)
                      }}
                    >
                      返回态势
                    </button>
                  ) : (
                    <span className="content-pill">DERIVED</span>
                  )}
                </div>

                {selected ? (
                  <SelectionInspector selected={selected} marine={marine} />
                ) : (
                  <div className="right-scroll-stack">
                    <div className="ring-quad">
                      <MetricRingGauge
                        percent={sourceAvailPct}
                        label="源可用率"
                        detail={`${availableSourcesCount}/${sourcesList.length} 官方源可用`}
                        color="#58c4dd"
                      />
                      <MetricRingGauge
                        percent={geocodePct}
                        label="港口坐标"
                        detail="UN/LOCODE 含坐标占比"
                        color="#e6b86b"
                      />
                      <MetricRingGauge
                        percent={acceptancePct}
                        label="采集接受"
                        detail="B3 近期任务平均接受率"
                        color="#b6a6eb"
                      />
                      <MetricRingGauge
                        percent={riskReviewPct}
                        label="风险已阅"
                        detail="Phase 6 人工复核完成率"
                        color="#70d5b7"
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
                              focusCoordinate(ind.longitude, ind.latitude, ind.title, 2.25)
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
                    />
                    <LiveAisVesselInspector
                      state={liveAis}
                      transportConnected={liveAisTransportConnected}
                      selectedMmsi={selectedLiveAisMmsi}
                      onSelect={selectLiveAisPosition}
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
            onReview={handleReviewRisk}
            onCreateGeofence={handleCreateGeofence}
            onDeleteGeofence={handleDeleteGeofence}
            onFocusCoordinate={(lon, lat, label) => focusCoordinate(lon, lat, label, 2.15)}
            onClose={() => setActiveView('overview')}
          />
        )}
        {activeView === 'intelligence' && (
          <IntelligenceDrawer
            presets={intelPresets}
            brief={intelBrief}
            loading={intelLoading}
            onGenerate={handleGenerateBrief}
            onFocusCoordinate={(lon, lat, label) => focusCoordinate(lon, lat, label, 2.2)}
            onClose={() => setActiveView('overview')}
          />
        )}
        {activeView === 'data' && (
          <DataProvenanceDrawer
            status={platform.kind === 'ready' ? platform.status : null}
            runs={ingestionRuns}
            onClose={() => setActiveView('overview')}
          />
        )}
      </main>

      {/* BOTTOM 5-CARD MARITIME MODULE STRIP */}
      {!minimalMode && (
        <footer className="bottom-strip" aria-label="海事功能模块快捷入口">
          <button
            type="button"
            className={`module-card ${spatialMode === '2d' && activeView === 'overview' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveView('overview')
              setSpatialMode('2d')
              focusCoordinate(25.0, 60.0, '芬兰湾 Live AIS', 2.0)
            }}
          >
            <div className="module-card-head">
              <Ship size={15} className="kpi-ico is-green" aria-hidden="true" />
              <strong>实时船舶态势</strong>
              <StateBadge
                state={liveAisUsable ? (liveAis.status?.source_state ?? 'LIVE') : 'OFFLINE'}
              />
            </div>
            <p>
              {liveAisUsable
                ? `芬兰湾试点 ${liveVesselsList.length} 艘船舶`
                : '芬兰湾固定试点 · DATA UNAVAILABLE'}
            </p>
          </button>

          <button
            type="button"
            className={`module-card ${activeView === 'overview' && rankTab === 'countries' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveView('overview')
              setRankTab('countries')
              setPortsVisible(true)
            }}
          >
            <div className="module-card-head">
              <Anchor size={15} className="kpi-ico is-cyan" aria-hidden="true" />
              <strong>港口与航道</strong>
              <StateBadge state={portSummary?.provenance.source_state ?? 'OFFLINE'} />
            </div>
            <p>
              {portSummary
                ? `${portSummary.total_ports.toLocaleString()} 个公开点位 · ${portSummary.country_count} 国家/地区`
                : 'UNECE UN/LOCODE · 视口按需加载'}
            </p>
          </button>

          <button
            type="button"
            className={`module-card ${inspectMarine ? 'is-active' : ''}`}
            aria-pressed={inspectMarine}
            onClick={() => {
              setActiveView('overview')
              setInspectMarine((v) => !v)
            }}
          >
            <div className="module-card-head">
              <Waves size={15} className="kpi-ico is-cyan" aria-hidden="true" />
              <strong>海洋环境预报</strong>
              <span className="content-pill">MODEL DATA</span>
            </div>
            <p>
              {inspectMarine
                ? '已开启坐标点查：点击地球或地图查看浪高/海流'
                : 'Open-Meteo 数值海况模型 · 点击开启坐标查询'}
            </p>
          </button>

          <button
            type="button"
            className={`module-card ${activeView === 'history' ? 'is-active' : ''}`}
            onClick={() => setActiveView('history')}
          >
            <div className="module-card-head">
              <History size={15} className="kpi-ico is-violet" aria-hidden="true" />
              <strong>历史航迹分析</strong>
              <span className="content-pill">DERIVED</span>
            </div>
            <p>
              {historySummary
                ? `美国水域 ${historySummary.unique_vessels} 艘 · 回放与时空对比`
                : 'NOAA MarineCadastre 有界归档'}
            </p>
          </button>

          <button
            type="button"
            className={`module-card ${activeView === 'risk' || activeView === 'intelligence' ? 'is-active' : ''}`}
            onClick={() => setActiveView(activeView === 'risk' ? 'intelligence' : 'risk')}
          >
            <div className="module-card-head">
              <BrainCircuit size={15} className="kpi-ico is-coral" aria-hidden="true" />
              <strong>风险与证据智能</strong>
              <span className="content-pill">
                {riskData ? `${riskData.total_indicators} 提示` : 'RULES'}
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
}: {
  selected: MapSelection
  marine: LayerLoadState<MarineForecastRecord> | null
}) {
  if (selected.kind === 'port') {
    const { record } = selected
    return (
      <div className="inspector-body">
        <div className="inspector-title">
          <Anchor size={14} aria-hidden="true" />
          <h3>{record.name}</h3>
        </div>
        <p className="inspector-sub">
          {record.un_locode ?? record.source_record_id} · {record.country_code}
        </p>
        <dl className="fact-list">
          <Fact label="坐标" value={formatCoordinate(record.latitude, record.longitude)} />
          <Fact label="功能码" value={record.function_code ?? '—'} />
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
        <a
          className="provenance-link"
          href={record.provenance.source_url}
          target="_blank"
          rel="noreferrer"
        >
          {record.provenance.attribution_text}
        </a>
      </div>
    )
  }

  if (selected.kind === 'earthquake') {
    const { record } = selected
    return (
      <div className="inspector-body">
        <div className="inspector-title">
          <Activity size={14} aria-hidden="true" />
          <h3>{record.place ?? record.event_id}</h3>
        </div>
        <p className="inspector-sub">
          M {record.magnitude?.toFixed(1) ?? '—'} · 震源深度 {record.depth_km.toFixed(1)} km
        </p>
        <dl className="fact-list">
          <Fact label="坐标" value={formatCoordinate(record.latitude, record.longitude)} />
          <Fact label="发生时间" value={formatUtc(record.event_time)} />
          <Fact
            label="来源与状态"
            value={`${record.provenance.source_display_name} · ${record.provenance.source_state}`}
          />
          <Fact label="海啸标识" value={record.tsunami ? '已标记（需核验官方通报）' : '否'} />
        </dl>
        <a
          className="provenance-link"
          href={record.detail_url ?? record.provenance.source_url}
          target="_blank"
          rel="noreferrer"
        >
          {record.provenance.attribution_text}
        </a>
      </div>
    )
  }

  // Coordinate marine forecast lookup
  return (
    <div className="inspector-body">
      <div className="inspector-title">
        <MapPin size={14} aria-hidden="true" />
        <h3>海洋环境坐标点查</h3>
      </div>
      <p className="inspector-sub">{formatCoordinate(selected.latitude, selected.longitude)}</p>
      {!marine ? (
        <p className="record-state">正在查询 Open-Meteo 海洋模型…</p>
      ) : marine.kind === 'unavailable' ? (
        <p className="record-state is-unavailable">DATA UNAVAILABLE · {marine.message}</p>
      ) : marine.records.length === 0 ? (
        <p className="record-state">
          NO COVERAGE · 该精确坐标在当前存储窗口内无 Open-Meteo Marine 格点记录（不以 0 替代）。
        </p>
      ) : (
        <>
          <span className="content-pill">MODEL DATA</span>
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
    ...ports.slice(0, 6).map((record) => ({
      key: `port-${record.id}`,
      kind: '港口',
      title: record.name || record.un_locode || record.source_record_id,
      detail: `${record.country_code} · ${record.provenance.source_state}`,
      active: selected?.kind === 'port' && selected.record.id === record.id,
      select: () => onSelect({ kind: 'port', record }),
    })),
    ...earthquakes.slice(0, 6).map((record) => ({
      key: `earthquake-${record.id}`,
      kind: '地震',
      title: record.place ?? record.event_id,
      detail: `M ${record.magnitude?.toFixed(1) ?? '—'} · ${formatUtc(record.event_time)}`,
      active: selected?.kind === 'earthquake' && selected.record.id === record.id,
      select: () => onSelect({ kind: 'earthquake', record }),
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
          <span className="record-kind">{record.kind}</span>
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
