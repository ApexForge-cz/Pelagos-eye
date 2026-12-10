import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import {
  Activity,
  Anchor,
  Bookmark,
  Cable,
  Camera,
  Clock3,
  CloudLightning,
  Compass,
  Eye,
  Flame,
  Globe2,
  Grid2x2,
  MapPin,
  Minimize2,
  Mountain,
  Navigation,
  Orbit,
  Pause,
  Plane,
  Play,
  Radio,
  RotateCcw,
  Route,
  Ruler,
  Satellite,
  Ship,
  Sparkles,
  SunMoon,
  Tag,
  Thermometer,
  Waves,
  Wind,
} from 'lucide-react'
import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Material,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  Raycaster,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

import type { VesselTrack } from '../api/analytics'
import type { LiveAircraftRecord } from '../api/aviation'
import type { AuroraSnapshotResponse, EonetEventRecord, NdbcBuoyRecord } from '../api/earthLive'
import type { LiveAisPosition } from '../api/liveAis'
import type {
  FintrafficVessel,
  GdacsHazardEvent,
  MaritimeCorridor,
  RealShipVoyage,
  RoutePlanResponse,
  SubmarineCable,
} from '../api/maritimeLive'
import type { SatelliteOrbitRecord, SatellitePassEvent } from '../api/space'
import type {
  EarthquakeRecord,
  GlobalWeatherGridData,
  PortRecord,
  ViewportBounds,
  WeatherFieldStation,
} from '../api/spatial'
import { buildAviationFlightsGroup, type FlightArcPulse } from './globeAviationLayer'
import {
  buildAuroraOvalGroup,
  buildEonetEventsGroup,
  buildNdbcBuoysGroup,
} from './globeEarthPhenomena'
import { buildGlobalFieldTexture, EARTH_MODES, type EarthLayerMode } from './globeFieldTextures'
import {
  AnimatedGlobeStreamlines,
  sampleGlobalGridPoint,
  type HoverMeteoSample,
} from './globeFlowField'
import {
  buildFintrafficVesselsGroup,
  buildGdacsHazardsGroup,
  buildMaritimeCorridorsGroup,
  buildRealShipVoyagesGroup,
  buildSubmarineCablesGroup,
  type CorridorPulse,
  type CycloneVortex,
} from './globeMaritimeOverlays'
import {
  buildRoutePlanGroup,
  buildSatellitePassArcGroup,
  type MeasurePointDraft,
} from './globeInteractiveOverlays'
import {
  buildSatellitesGroup,
  stepAnimatedSatellites,
  type AnimatedSatelliteOrbiter,
} from './globeSpaceLayer'
import {
  GLOBE_LINE_HIT_THRESHOLD,
  GLOBE_POINTS_HIT_THRESHOLD,
  pickBestSelectableHit,
} from './globeRaycast'
import type { MapSelection } from './MapWorkspace'

export type { EarthLayerMode }

export interface CameraTarget {
  longitude: number
  latitude: number
  distance?: number
  preserveDistance?: boolean
  label?: string
  nonce: number
}

export interface DemoSceneItem {
  id: string
  label: string
  description: string
}

interface GlobeWorkspaceProps {
  ports: PortRecord[]
  earthquakes: EarthquakeRecord[]
  weatherStations?: WeatherFieldStation[]
  globalGrid?: GlobalWeatherGridData | null
  earthMode?: EarthLayerMode
  onEarthModeChange?: (mode: EarthLayerMode) => void
  portsVisible: boolean
  earthquakesVisible: boolean
  weatherVisible?: boolean
  vesselsVisible?: boolean
  inspectMarine: boolean
  onBoundsChange: (bounds: ViewportBounds) => void
  onSelection: (selection: MapSelection) => void
  onVesselSelection?: (position: LiveAisPosition) => void
  onUnavailable: () => void
  onTogglePorts?: () => void
  onToggleEarthquakes?: () => void
  onToggleWeather?: () => void
  onToggleVessels?: () => void
  onToggleTracksNotice?: (visible: boolean) => void
  minimalMode?: boolean
  onToggleMinimalMode?: () => void
  historyTracks?: VesselTrack[]
  liveVessels?: LiveAisPosition[]
  flights?: LiveAircraftRecord[]
  flightsVisible?: boolean
  onToggleFlights?: () => void
  onFlightSelection?: (flight: LiveAircraftRecord) => void
  hazards?: GdacsHazardEvent[]
  hazardsVisible?: boolean
  onToggleHazards?: () => void
  onHazardSelection?: (hazard: GdacsHazardEvent) => void
  fintrafficVessels?: FintrafficVessel[]
  onFintrafficVesselSelection?: (vessel: FintrafficVessel) => void
  corridors?: MaritimeCorridor[]
  corridorsVisible?: boolean
  onToggleCorridors?: () => void
  onCorridorSelection?: (corridor: MaritimeCorridor) => void
  satellites?: SatelliteOrbitRecord[]
  satellitesVisible?: boolean
  onToggleSatellites?: () => void
  onSatelliteSelection?: (satellite: SatelliteOrbitRecord) => void
  voyages?: RealShipVoyage[]
  voyagesVisible?: boolean
  onToggleVoyages?: () => void
  onVoyageSelection?: (voyage: RealShipVoyage) => void
  cables?: SubmarineCable[]
  cablesVisible?: boolean
  onToggleCables?: () => void
  aurora?: AuroraSnapshotResponse | null
  auroraVisible?: boolean
  onToggleAurora?: () => void
  onAuroraInspect?: () => void
  eonetEvents?: EonetEventRecord[]
  eonetVisible?: boolean
  onToggleEonet?: () => void
  onEonetSelection?: (event: EonetEventRecord) => void
  buoys?: NdbcBuoyRecord[]
  buoysVisible?: boolean
  onToggleBuoys?: () => void
  onBuoySelection?: (buoy: NdbcBuoyRecord) => void
  measureMode?: boolean
  onToggleMeasureMode?: () => void
  measureOrigin?: MeasurePointDraft | null
  routePlan?: RoutePlanResponse | null
  onMeasurePoint?: (point: MeasurePointDraft) => void
  highlightedPass?: {
    observer: { latitude: number; longitude: number }
    pass: SatellitePassEvent
  } | null
  timeOffsetMinutes?: number
  onTimeOffsetChange?: (minutes: number) => void
  demoScenes?: DemoSceneItem[]
  onSelectDemoScene?: (sceneId: string) => void
  tourActive?: boolean
  onToggleTour?: () => void
  onUserInteract?: () => void
  cameraTarget?: CameraTarget | null
  onFeedback?: (message: string, tone?: 'default' | 'teal' | 'coral' | 'emerald') => void
}

interface BoundaryCollection {
  features?: Array<{
    geometry?: {
      type?: string
      coordinates?: unknown
    }
  }>
}

interface ProjectedLabel {
  id: string
  text: string
  subtext: string
  tone: 'coverage' | 'port' | 'earthquake' | 'weather' | 'hazard' | 'flight' | 'satellite'
  lon: number
  lat: number
  selection?: MapSelection
  hazard?: GdacsHazardEvent
  flight?: LiveAircraftRecord
  satellite?: SatelliteOrbitRecord
  x: number
  y: number
}

const EARTH_RADIUS = 1
const INITIAL_LONGITUDE = 108
const INITIAL_LATITUDE = 18
const INITIAL_DISTANCE = 3.45
const PRESENTATION_ROTATION_SPEED = 0.34
const AUTO_ROTATION_RESUME_DELAY_MS = 6_000
const GLOBAL_BOUNDS: ViewportBounds = { west: -180, south: -85, east: 180, north: 85 }

const EARTH_MODE_INDEX: Record<EarthLayerMode, number> = {
  satellite: 0,
  terrain: 1,
  temperature: 2,
  wind: 3,
  currents: 4,
}

const COVERAGE_ZONES = [
  {
    id: 'cov-finland',
    name: '芬兰湾',
    subtext: '实时船舶试点',
    west: 23.5,
    south: 59.5,
    east: 26.5,
    north: 60.5,
    color: 0x34d399,
  },
  {
    id: 'cov-us-gulf',
    name: '美国墨西哥湾',
    subtext: '历史航迹归档',
    west: -91.0,
    south: 28.0,
    east: -89.0,
    north: 30.0,
    color: 0xf59e0b,
  },
] as const

export function GlobeWorkspace({
  ports,
  earthquakes,
  weatherStations = [],
  globalGrid = null,
  earthMode = 'satellite',
  onEarthModeChange,
  portsVisible,
  earthquakesVisible,
  weatherVisible = true,
  vesselsVisible = true,
  inspectMarine,
  onBoundsChange,
  onSelection,
  onVesselSelection,
  onUnavailable,
  onTogglePorts,
  onToggleEarthquakes,
  onToggleWeather,
  onToggleVessels,
  onToggleTracksNotice,
  minimalMode = false,
  onToggleMinimalMode,
  historyTracks = [],
  liveVessels = [],
  flights = [],
  flightsVisible = true,
  onToggleFlights,
  onFlightSelection,
  hazards = [],
  hazardsVisible = true,
  onToggleHazards,
  onHazardSelection,
  fintrafficVessels = [],
  onFintrafficVesselSelection,
  corridors = [],
  corridorsVisible = true,
  onToggleCorridors,
  onCorridorSelection,
  satellites = [],
  satellitesVisible = true,
  onToggleSatellites,
  onSatelliteSelection,
  voyages = [],
  voyagesVisible = true,
  onToggleVoyages,
  onVoyageSelection,
  cables = [],
  cablesVisible = true,
  onToggleCables,
  aurora = null,
  auroraVisible = true,
  onToggleAurora,
  onAuroraInspect,
  eonetEvents = [],
  eonetVisible = true,
  onToggleEonet,
  onEonetSelection,
  buoys = [],
  buoysVisible = true,
  onToggleBuoys,
  onBuoySelection,
  measureMode = false,
  onToggleMeasureMode,
  measureOrigin = null,
  routePlan = null,
  onMeasurePoint,
  highlightedPass = null,
  timeOffsetMinutes = 0,
  onTimeOffsetChange,
  demoScenes = [],
  onSelectDemoScene,
  tourActive = false,
  onToggleTour,
  onUserInteract,
  cameraTarget = null,
  onFeedback,
}: GlobeWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<Scene | null>(null)
  const globeRef = useRef<Group | null>(null)
  const rendererRef = useRef<WebGLRenderer | null>(null)
  const cameraRef = useRef<PerspectiveCamera | null>(null)
  const markersRef = useRef<Group | null>(null)
  const liveVesselsGroupRef = useRef<Group | null>(null)
  const weatherGroupRef = useRef<Group | null>(null)
  const globalFlowRef = useRef<Group | null>(null)
  const streamlinesRef = useRef<AnimatedGlobeStreamlines | null>(null)
  const seismicRingsRef = useRef<Array<{ mesh: Line; phase: number }>>([])
  const trackPulsesRef = useRef<Array<{ dot: Mesh; pts: Vector3[]; phase: number }>>([])
  const aviationGroupRef = useRef<Group | null>(null)
  const flightPulsesRef = useRef<FlightArcPulse[]>([])
  const corridorsGroupRef = useRef<Group | null>(null)
  const corridorPulsesRef = useRef<CorridorPulse[]>([])
  const hazardsGroupRef = useRef<Group | null>(null)
  const cycloneVorticesRef = useRef<CycloneVortex[]>([])
  const fintrafficGroupRef = useRef<Group | null>(null)
  const satellitesGroupRef = useRef<Group | null>(null)
  const satelliteOrbitersRef = useRef<AnimatedSatelliteOrbiter[]>([])
  const voyagesGroupRef = useRef<Group | null>(null)
  const voyagePulsesRef = useRef<CorridorPulse[]>([])
  const cablesGroupRef = useRef<Group | null>(null)
  const auroraGroupRef = useRef<Group | null>(null)
  const auroraMatRef = useRef<PointsMaterial | null>(null)
  const eonetGroupRef = useRef<Group | null>(null)
  const buoysGroupRef = useRef<Group | null>(null)
  const routePlanGroupRef = useRef<Group | null>(null)
  const routePulseRef = useRef<CorridorPulse | null>(null)
  const passArcGroupRef = useRef<Group | null>(null)
  const measureModeRef = useRef(measureMode)
  const timeOffsetMinutesRef = useRef(timeOffsetMinutes)
  const tracksGroupRef = useRef<Group | null>(null)
  const graticuleRef = useRef<Group | null>(null)
  const boundariesRef = useRef<Group | null>(null)
  const atmosphereRef = useRef<Mesh | null>(null)
  const starsRef = useRef<Points | null>(null)
  const earthShaderRef = useRef<ShaderMaterial | null>(null)
  const atmosphereShaderRef = useRef<ShaderMaterial | null>(null)
  const dataTextureRef = useRef<CanvasTexture | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)
  const desiredCameraPosRef = useRef<Vector3 | null>(null)
  const globalGridRef = useRef<GlobalWeatherGridData | null>(globalGrid)
  const callbacksRef = useRef({
    onSelection,
    onVesselSelection,
    onFlightSelection,
    onHazardSelection,
    onFintrafficVesselSelection,
    onCorridorSelection,
    onSatelliteSelection,
    onVoyageSelection,
    onEonetSelection,
    onBuoySelection,
    onMeasurePoint,
    onUserInteract,
    onUnavailable,
  })
  const recordsRef = useRef({
    ports,
    earthquakes,
    weatherStations,
    portsVisible,
    earthquakesVisible,
    weatherVisible,
    vesselsVisible,
    liveVessels,
    flights,
    flightsVisible,
    hazards,
    hazardsVisible,
    fintrafficVessels,
    corridors,
    corridorsVisible,
    satellites,
    satellitesVisible,
    voyages,
    voyagesVisible,
    cables,
    cablesVisible,
    aurora,
    auroraVisible,
    eonetEvents,
    eonetVisible,
    buoys,
    buoysVisible,
  })
  const tracksDataRef = useRef({ historyTracks, showTracks: true })
  const inspectMarineRef = useRef(inspectMarine)
  const earthModeRef = useRef<EarthLayerMode>(earthMode)
  const showLabelsRef = useRef(true)
  const minimalModeRef = useRef(minimalMode)

  const [coordinates, setCoordinates] = useState(
    `${INITIAL_LONGITUDE.toFixed(2)}°, ${INITIAL_LATITUDE.toFixed(2)}°`,
  )
  const [hoverMeteo, setHoverMeteo] = useState<HoverMeteoSample | null>(null)
  const [reducedMotion] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  const [autoRotateEnabled, setAutoRotateEnabled] = useState(() => !reducedMotion)
  const autoRotatePrefRef = useRef(!reducedMotion)
  const [contextLost, setContextLost] = useState(false)
  const [showTracks, setShowTracks] = useState(true)
  const [showGraticule, setShowGraticule] = useState(true)
  const [showStars, setShowStars] = useState(true)
  // Default FALSE so 100% of the 360° globe is brightly visible (user can opt-in to UTC day/night terminator)
  const [showDayNight, setShowDayNight] = useState(false)
  const [showBoundaries, setShowBoundaries] = useState(true)
  const showBoundariesRef = useRef(true)
  const [showLabels, setShowLabels] = useState(true)
  const [showAtmosphere, setShowAtmosphere] = useState(true)
  const [timelineOpen, setTimelineOpen] = useState(false)
  const [timelinePlaying, setTimelinePlaying] = useState(false)
  const [scenesOpen, setScenesOpen] = useState(false)
  const [projectedLabels, setProjectedLabels] = useState<ProjectedLabel[]>([])
  const lastProjectedRef = useRef<ProjectedLabel[]>([])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let renderer: WebGLRenderer
    try {
      renderer = new WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      })
    } catch {
      callbacksRef.current.onUnavailable()
      return
    }
    if (!renderer.capabilities.isWebGL2) {
      renderer.dispose()
      callbacksRef.current.onUnavailable()
      return
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(container.clientWidth, container.clientHeight, false)
    renderer.outputColorSpace = SRGBColorSpace
    renderer.domElement.className = 'globe-canvas'
    renderer.domElement.setAttribute('aria-label', 'OceanScope 交互式三维地球')
    container.append(renderer.domElement)
    rendererRef.current = renderer

    const scene = new Scene()
    sceneRef.current = scene
    const camera = new PerspectiveCamera(
      36,
      Math.max(container.clientWidth, 1) / Math.max(container.clientHeight, 1),
      0.01,
      100,
    )
    const initialCam = lonLatToVector(INITIAL_LONGITUDE, INITIAL_LATITUDE, INITIAL_DISTANCE)
    camera.position.copy(initialCam)
    cameraRef.current = camera

    const globe = new Group()
    scene.add(globe)
    globeRef.current = globe

    const fallbackSat = createSolidTexture('#13304d')
    const fallbackTopo = createSolidTexture('#1d3b52')
    const fallbackRelief = createSolidTexture('#808080')
    const fallbackData = createSolidTexture('#000000', 0)
    const sunWorldDir = computeUtcSunDirection(new Date())

    // Unified 5-Mode Global Earth Shader with exact -90° Y alignment to WGS 84 lonLatToVector
    const earthShader = new ShaderMaterial({
      uniforms: {
        uSatMap: { value: fallbackSat },
        uTopoMap: { value: fallbackTopo },
        uReliefMap: { value: fallbackRelief },
        uDataMap: { value: fallbackData },
        uHasDataMap: { value: 0.0 },
        uEarthMode: { value: 0.0 },
        uSunWorldDir: { value: sunWorldDir },
        uDayNightMix: { value: 0.0 },
        uTexelSize: { value: new Vector2(1 / 2048, 1 / 1024) },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uSatMap;
        uniform sampler2D uTopoMap;
        uniform sampler2D uReliefMap;
        uniform sampler2D uDataMap;
        uniform float uHasDataMap;
        uniform float uEarthMode;
        uniform vec3 uSunWorldDir;
        uniform float uDayNightMix;
        uniform vec2 uTexelSize;
        varying vec2 vUv;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;

        void main() {
          vec3 satTex = texture2D(uSatMap, vUv).rgb;
          vec3 topoTex = texture2D(uTopoMap, vUv).rgb;
          float relief = texture2D(uReliefMap, vUv).r;
          vec4 dataSample = texture2D(uDataMap, vUv);

          // Exact global land/ocean separation from Natural Earth 1:50m GRAY_50M_SR_OB:
          // oceans ~0.26-0.47, continents ~0.55-1.00 (including Greenland & Antarctica!)
          float landMask = smoothstep(0.47, 0.56, relief);
          float oceanMask = 1.0 - landMask;

          // True 360° physical topographic & bathymetric bump normal from Natural Earth 1:50m relief
          float hL = texture2D(uReliefMap, vUv + vec2(-uTexelSize.x * 1.5, 0.0)).r;
          float hR = texture2D(uReliefMap, vUv + vec2(uTexelSize.x * 1.5, 0.0)).r;
          float hD = texture2D(uReliefMap, vUv + vec2(0.0, -uTexelSize.y * 1.5)).r;
          float hU = texture2D(uReliefMap, vUv + vec2(0.0, uTexelSize.y * 1.5)).r;

          vec3 N = normalize(vWorldNormal);
          vec3 upRef = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 T = normalize(cross(upRef, N));
          vec3 B = normalize(cross(N, T));
          float bumpGain = mix(2.2, 5.2, landMask) * (uEarthMode > 0.5 && uEarthMode < 1.5 ? 1.45 : 1.0);
          vec3 bumpedN = normalize(N + T * ((hL - hR) * bumpGain) + B * ((hD - hU) * bumpGain));

          // Select global base albedo according to active 360° Earth Mode
          vec3 albedo = satTex;
          float specMask = oceanMask;

          if (uEarthMode < 0.5) {
            // Mode 0: Satellite Earth (NASA Blue Marble + deeper bathymetric ocean tint)
            vec3 richOcean = mix(vec3(0.04, 0.13, 0.26), satTex * vec3(0.84, 0.98, 1.18), 0.78);
            vec3 richLand = pow(max(satTex, vec3(0.001)), vec3(0.90)) * vec3(1.12, 1.08, 1.00);
            albedo = mix(richOcean, richLand, landMask);
          } else if (uEarthMode < 1.5) {
            // Mode 1: Global Topography & Bathymetry (Natural Earth 1:50m Hypso + Ocean Bottom)
            albedo = topoTex * vec3(1.04, 1.03, 1.02);
            specMask = oceanMask * 0.45;
          } else if (uEarthMode < 2.5) {
            // Mode 2: Global Temperature Field (Open-Meteo 162-cell smooth thermal map + shaded relief)
            vec3 slateBase = mix(vec3(0.08, 0.14, 0.24), vec3(0.24, 0.28, 0.34), landMask) * (0.68 + 0.55 * relief);
            float blendA = uHasDataMap * dataSample.a * 0.80;
            albedo = mix(slateBase, dataSample.rgb * (0.78 + 0.32 * relief), blendA);
            specMask = oceanMask * 0.22;
          } else if (uEarthMode < 3.5) {
            // Mode 3: Global Weather & Wind Field (Open-Meteo wind speed + cloud veil over dark relief)
            vec3 darkBase = mix(vec3(0.05, 0.09, 0.16), vec3(0.16, 0.20, 0.26), landMask) * (0.65 + 0.55 * relief);
            float blendA = uHasDataMap * dataSample.a * 0.84;
            albedo = mix(darkBase, dataSample.rgb * (0.82 + 0.28 * relief), blendA);
            specMask = oceanMask * 0.25;
          } else {
            // Mode 4: Global Ocean Currents & Waves (vivid marine current/wave heatmap strictly on oceans, crisp dark matte continents)
            vec3 continentRelief = vec3(0.14, 0.17, 0.22) * (0.55 + 0.85 * relief);
            vec3 oceanFallback = topoTex * vec3(0.55, 0.68, 0.84);
            vec3 oceanHeat = mix(oceanFallback, dataSample.rgb * (0.84 + 0.26 * relief), uHasDataMap * dataSample.a);
            albedo = mix(oceanHeat, continentRelief, landMask);
            specMask = oceanMask * 0.32;
          }

          // Camera-anchored studio orbital key light (keeps ENTIRE 360° globe evenly legible when day/night is OFF)
          vec3 V = normalize(vViewDir);
          vec3 studioLight = normalize(V + normalize(cross(vec3(0.0, 1.0, 0.0), V)) * 0.32 + vec3(0.0, 0.35, 0.0));
          float studioDiff = 0.54 + 0.52 * max(dot(bumpedN, studioLight), 0.0);
          float reliefContrast = clamp((dot(bumpedN, studioLight) - dot(N, studioLight)) * 1.4, -0.22, 0.32);

          vec3 sunW = normalize(uSunWorldDir);
          float ndotlSmooth = dot(N, sunW);
          float ndotlBumped = dot(bumpedN, sunW);
          float solarDiff = 0.22 + 0.96 * max(ndotlBumped, 0.0);

          vec3 litDay = albedo * mix(studioDiff + reliefContrast, solarDiff, uDayNightMix);

          // Blinn-Phong solar specular glint exclusively over oceans
          vec3 activeLight = normalize(mix(studioLight, sunW, uDayNightMix));
          vec3 halfVec = normalize(activeLight + V);
          float spec = pow(max(dot(N, halfVec), 0.0), 46.0);
          float specGate = mix(0.75, smoothstep(-0.05, 0.35, ndotlSmooth), uDayNightMix);
          litDay += vec3(0.76, 0.88, 0.98) * spec * specMask * specGate * 0.38;

          // Optional UTC Night hemisphere (only active when user enables '昼夜')
          vec3 nightSide = albedo * vec3(0.20, 0.26, 0.36) + vec3(0.010, 0.016, 0.026);
          float dayFactor = mix(1.0, smoothstep(-0.18, 0.22, ndotlSmooth), uDayNightMix);
          vec3 surface = mix(nightSide, litDay, dayFactor);

          // Warm physical Rayleigh sunset scattering along solar terminator (only when '昼夜' ON)
          float twilight = exp(-pow((ndotlSmooth - 0.02) * 7.8, 2.0)) * uDayNightMix;
          surface += vec3(0.46, 0.23, 0.10) * twilight * 0.28;

          // Subtle thin Rayleigh surface horizon scatter
          float viewDot = max(dot(N, V), 0.0);
          float fresnel = pow(1.0 - viewDot, 4.6);
          float limbSun = mix(0.82, smoothstep(-0.26, 0.55, ndotlSmooth), uDayNightMix);
          surface += vec3(0.36, 0.68, 0.96) * fresnel * (0.10 + 0.26 * limbSun);

          gl_FragColor = vec4(surface, 1.0);
        }
      `,
    })
    earthShaderRef.current = earthShader

    const earth = new Mesh(new SphereGeometry(EARTH_RADIUS, 128, 80), earthShader)
    earth.name = 'earth-surface'
    // Critical WGS 84 alignment: Three.js SphereGeometry u=0.5 (0° lon) starts at +X;
    // rotating -90° around Y aligns u=(lon+180)/360 to exact lonLatToVector(lon, lat) with 0.000000 error!
    earth.rotation.y = -Math.PI / 2
    globe.add(earth)

    const textureLoader = new TextureLoader()
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy())
    let disposed = false

    const assetBase = `${import.meta.env.BASE_URL}assets/`
    textureLoader.load(
      `${assetBase}land_ocean_ice_2048.png`,
      (texture) => {
        if (disposed) {
          texture.dispose()
          return
        }
        texture.colorSpace = SRGBColorSpace
        texture.anisotropy = maxAniso
        const u = earthShader.uniforms.uSatMap
        if (u) u.value = texture
        fallbackSat.dispose()
      },
      undefined,
      () => {
        if (!disposed) callbacksRef.current.onUnavailable()
      },
    )
    textureLoader.load(`${assetBase}ne_50m_topo_bathy_2048.jpg`, (texture) => {
      if (disposed) {
        texture.dispose()
        return
      }
      texture.colorSpace = SRGBColorSpace
      texture.anisotropy = maxAniso
      const u = earthShader.uniforms.uTopoMap
      if (u) u.value = texture
      fallbackTopo.dispose()
    })
    textureLoader.load(`${assetBase}ne_50m_relief_2048.jpg`, (texture) => {
      if (disposed) {
        texture.dispose()
        return
      }
      texture.anisotropy = maxAniso
      const u = earthShader.uniforms.uReliefMap
      if (u) u.value = texture
      fallbackRelief.dispose()
    })

    // Physically proportioned thin Rayleigh atmosphere limb (1.036x radius, fades smoothly to 0 at edge)
    const atmosphereShader = new ShaderMaterial({
      transparent: true,
      side: BackSide,
      blending: AdditiveBlending,
      depthWrite: false,
      uniforms: {
        uSunWorldDir: { value: sunWorldDir },
        uDayNightMix: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunWorldDir;
        uniform float uDayNightMix;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          float edgeFade = max(dot(-normalize(vWorldNormal), normalize(vViewDir)), 0.0);
          float softBell = pow(edgeFade, 4.0) * 1.1;
          float sunLit = mix(0.80, smoothstep(-0.30, 0.55, dot(normalize(vWorldNormal), normalize(uSunWorldDir))), uDayNightMix);
          float dusk = exp(-pow(dot(normalize(vWorldNormal), normalize(uSunWorldDir)) * 4.2, 2.0)) * uDayNightMix;
          vec3 color = mix(vec3(0.32, 0.64, 0.96), vec3(0.86, 0.48, 0.24), dusk * 0.42);
          float alpha = clamp(softBell * (0.10 + 0.44 * sunLit), 0.0, 0.52);
          gl_FragColor = vec4(color, alpha);
        }
      `,
    })
    atmosphereShaderRef.current = atmosphereShader
    const atmosphere = new Mesh(new SphereGeometry(EARTH_RADIUS * 1.036, 96, 64), atmosphereShader)
    atmosphere.name = 'rayleigh-atmosphere'
    scene.add(atmosphere)
    atmosphereRef.current = atmosphere

    const graticule = createGraticuleAndOrbitRing()
    globe.add(graticule)
    graticuleRef.current = graticule

    const stars = createStars()
    scene.add(stars)
    starsRef.current = stars

    const boundaryController = new AbortController()
    void loadBoundaries(globe, boundariesRef, showBoundariesRef, boundaryController.signal)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.06
    controls.rotateSpeed = 0.65
    controls.zoomSpeed = 0.7
    controls.enablePan = false
    controls.minDistance = 1.42
    controls.maxDistance = 5.2
    controls.autoRotate = !reducedMotion && autoRotatePrefRef.current
    controls.autoRotateSpeed = PRESENTATION_ROTATION_SPEED
    controlsRef.current = controls

    let resumeRotationTimer: number | undefined
    const stopAutomaticMotion = () => {
      desiredCameraPosRef.current = null
      if (resumeRotationTimer !== undefined) {
        window.clearTimeout(resumeRotationTimer)
        resumeRotationTimer = undefined
      }
      controls.autoRotate = false
    }
    const scheduleAutomaticMotion = () => {
      if (reducedMotion || !autoRotatePrefRef.current) return
      resumeRotationTimer = window.setTimeout(() => {
        if (!desiredCameraPosRef.current && autoRotatePrefRef.current) {
          controls.autoRotate = true
          setAutoRotateEnabled(true)
        }
        resumeRotationTimer = undefined
      }, AUTO_ROTATION_RESUME_DELAY_MS)
    }
    controls.addEventListener('start', stopAutomaticMotion)
    controls.addEventListener('end', scheduleAutomaticMotion)

    // Strict drag-vs-click discrimination so rotating the globe with the mouse NEVER triggers marker click/zoom!
    let pointerDownX = 0
    let pointerDownY = 0
    let draggedSinceDown = false
    const handlePointerDown = (event: PointerEvent) => {
      pointerDownX = event.clientX
      pointerDownY = event.clientY
      draggedSinceDown = false
      desiredCameraPosRef.current = null
      callbacksRef.current.onUserInteract?.()
    }
    const handleWheel = () => {
      desiredCameraPosRef.current = null
      callbacksRef.current.onUserInteract?.()
    }

    const raycaster = new Raycaster()
    raycaster.params.Line.threshold = GLOBE_LINE_HIT_THRESHOLD
    raycaster.params.Points.threshold = GLOBE_POINTS_HIT_THRESHOLD
    const pointer = new Vector2()
    const setPointer = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
    }
    const intersectSelectable = (earthHitDistance: number | null) => {
      const targets: Object3D[] = [
        ...(markersRef.current?.visible ? markersRef.current.children : []),
        ...(liveVesselsGroupRef.current?.visible ? liveVesselsGroupRef.current.children : []),
        ...(buoysGroupRef.current?.visible ? buoysGroupRef.current.children : []),
        ...(eonetGroupRef.current?.visible ? eonetGroupRef.current.children : []),
        ...(weatherGroupRef.current?.visible ? weatherGroupRef.current.children : []),
        ...(hazardsGroupRef.current?.visible ? hazardsGroupRef.current.children : []),
        ...(fintrafficGroupRef.current?.visible ? fintrafficGroupRef.current.children : []),
        ...(aviationGroupRef.current?.visible ? aviationGroupRef.current.children : []),
        ...(voyagesGroupRef.current?.visible ? voyagesGroupRef.current.children : []),
        ...(corridorsGroupRef.current?.visible ? corridorsGroupRef.current.children : []),
        ...(satellitesGroupRef.current?.visible ? satellitesGroupRef.current.children : []),
      ]
      return pickBestSelectableHit(raycaster.intersectObjects(targets, true), earthHitDistance)
    }
    const isMeteoClickActive = () =>
      inspectMarineRef.current ||
      earthModeRef.current === 'temperature' ||
      earthModeRef.current === 'wind' ||
      earthModeRef.current === 'currents'

    let lastHoverSampleMs = 0
    const handlePointerMove = (event: PointerEvent) => {
      if (
        event.buttons > 0 &&
        Math.hypot(event.clientX - pointerDownX, event.clientY - pointerDownY) > 5
      ) {
        draggedSinceDown = true
        renderer.domElement.style.cursor = 'grabbing'
        return
      }
      setPointer(event)
      const hit = raycaster.intersectObject(earth, false)[0]
      const hitObj = intersectSelectable(hit ? hit.distance : null)
      renderer.domElement.style.cursor = measureModeRef.current
        ? 'crosshair'
        : hitObj
          ? 'pointer'
          : isMeteoClickActive()
            ? 'crosshair'
            : 'grab'
      if (!hit) {
        setHoverMeteo(null)
        return
      }
      const local = globe.worldToLocal(hit.point.clone()).normalize()
      const { longitude, latitude } = vectorToLonLat(local)
      setCoordinates(`${longitude.toFixed(2)}°, ${latitude.toFixed(2)}°`)

      const nowMs = performance.now()
      if (globalGridRef.current && nowMs - lastHoverSampleMs > 85) {
        lastHoverSampleMs = nowMs
        setHoverMeteo(sampleGlobalGridPoint(globalGridRef.current, longitude, latitude))
      }
    }
    const handleClick = (event: PointerEvent) => {
      // Ignore synthetic click emitted at the end of a mouse drag rotation!
      if (
        draggedSinceDown ||
        Math.hypot(event.clientX - pointerDownX, event.clientY - pointerDownY) > 5
      ) {
        draggedSinceDown = false
        return
      }
      setPointer(event)
      const hit = raycaster.intersectObject(earth, false)[0]
      const hitObj = intersectSelectable(hit ? hit.distance : null)

      // Interactive two-point great-circle route measurement mode: click any port or ocean point
      if (measureModeRef.current && callbacksRef.current.onMeasurePoint) {
        const sel = hitObj?.userData.selection as MapSelection | undefined
        if (sel?.kind === 'port' && sel.record.latitude !== null && sel.record.longitude !== null) {
          callbacksRef.current.onMeasurePoint({
            latitude: sel.record.latitude,
            longitude: sel.record.longitude,
            label: `${sel.record.name} (${sel.record.un_locode ?? sel.record.country_code})`,
          })
          return
        }
        if (hit) {
          const { longitude, latitude } = vectorToLonLat(
            globe.worldToLocal(hit.point.clone()).normalize(),
          )
          callbacksRef.current.onMeasurePoint({
            latitude,
            longitude,
            label: `${latitude.toFixed(2)}°, ${longitude.toFixed(2)}°`,
          })
        }
        return
      }
      const eonet = hitObj?.userData.eonet as EonetEventRecord | undefined
      if (eonet) {
        callbacksRef.current.onEonetSelection?.(eonet)
        return
      }
      const buoy = hitObj?.userData.buoy as NdbcBuoyRecord | undefined
      if (buoy) {
        callbacksRef.current.onBuoySelection?.(buoy)
        return
      }
      const satellite = hitObj?.userData.satellite as SatelliteOrbitRecord | undefined
      if (satellite) {
        callbacksRef.current.onSatelliteSelection?.(satellite)
        return
      }
      const voyage = hitObj?.userData.voyage as RealShipVoyage | undefined
      if (voyage) {
        callbacksRef.current.onVoyageSelection?.(voyage)
        return
      }
      const flight = hitObj?.userData.flight as LiveAircraftRecord | undefined
      if (flight) {
        callbacksRef.current.onFlightSelection?.(flight)
        return
      }
      const hazard = hitObj?.userData.hazard as GdacsHazardEvent | undefined
      if (hazard) {
        callbacksRef.current.onHazardSelection?.(hazard)
        return
      }
      const ftVessel = hitObj?.userData.fintrafficVessel as FintrafficVessel | undefined
      if (ftVessel) {
        callbacksRef.current.onFintrafficVesselSelection?.(ftVessel)
        return
      }
      const corridor = hitObj?.userData.corridor as MaritimeCorridor | undefined
      if (corridor) {
        callbacksRef.current.onCorridorSelection?.(corridor)
        return
      }
      const vessel = hitObj?.userData.vessel as LiveAisPosition | undefined
      if (vessel) {
        callbacksRef.current.onVesselSelection?.(vessel)
        return
      }
      const selection = hitObj?.userData.selection as MapSelection | undefined
      if (selection) {
        callbacksRef.current.onSelection(selection)
        return
      }
      if (!isMeteoClickActive()) return
      if (!hit) return
      const { longitude, latitude } = vectorToLonLat(
        globe.worldToLocal(hit.point.clone()).normalize(),
      )
      callbacksRef.current.onSelection({ kind: 'coordinate', longitude, latitude })
    }
    renderer.domElement.addEventListener('pointerdown', handlePointerDown)
    renderer.domElement.addEventListener('wheel', handleWheel, { passive: true })
    renderer.domElement.addEventListener('pointermove', handlePointerMove)
    renderer.domElement.addEventListener('click', handleClick)

    const handleContextLost = (event: Event) => {
      event.preventDefault()
      setContextLost(true)
      if (animationFrame) {
        window.cancelAnimationFrame(animationFrame)
        animationFrame = 0
      }
    }
    const handleContextRestored = () => {
      setContextLost(false)
      lastFrameMs = performance.now()
      if (!hidden && !disposed && animationFrame === 0) {
        animationFrame = window.requestAnimationFrame(render)
      }
    }
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost)
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored)

    const resizeObserver = new ResizeObserver(() => {
      const width = container.clientWidth
      const height = container.clientHeight
      if (width === 0 || height === 0) return
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      renderer.setSize(width, height, false)
    })
    resizeObserver.observe(container)

    let animationFrame = 0
    let frameCount = 0
    let lastFrameMs = performance.now()
    let hidden = document.hidden
    const onVisibilityChange = () => {
      hidden = document.hidden
      if (hidden) {
        if (animationFrame) {
          window.cancelAnimationFrame(animationFrame)
          animationFrame = 0
        }
      } else if (!disposed && !renderer.getContext().isContextLost() && animationFrame === 0) {
        lastFrameMs = performance.now()
        animationFrame = window.requestAnimationFrame(render)
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    const render = () => {
      animationFrame = 0
      if (hidden || disposed || renderer.getContext().isContextLost()) return
      animationFrame = window.requestAnimationFrame(render)
      const nowMs = performance.now()
      const dt = Math.min(0.05, Math.max(0.008, (nowMs - lastFrameMs) / 1000))
      lastFrameMs = nowMs
      frameCount += 1

      if (desiredCameraPosRef.current) {
        camera.position.lerp(desiredCameraPosRef.current, 0.085)
        if (camera.position.distanceTo(desiredCameraPosRef.current) < 0.022) {
          camera.position.copy(desiredCameraPosRef.current)
          desiredCameraPosRef.current = null
        }
      }

      // Real-data dynamic animations (paused cleanly under prefers-reduced-motion)
      if (!reducedMotion) {
        if (streamlinesRef.current) {
          streamlinesRef.current.step(dt)
        }
        const elapsedSec = nowMs * 0.001
        for (const ring of seismicRingsRef.current) {
          const cycle = (elapsedSec * 0.36 + ring.phase) % 1
          ring.mesh.scale.setScalar(0.85 + cycle * 1.95)
          const mat = ring.mesh.material as LineBasicMaterial
          mat.opacity = (1 - cycle) * 0.72
        }
        for (const pulse of trackPulsesRef.current) {
          if (pulse.pts.length < 2) continue
          const t = ((elapsedSec * 0.22 + pulse.phase) % 1) * (pulse.pts.length - 1)
          const i0 = Math.floor(t)
          const i1 = Math.min(pulse.pts.length - 1, i0 + 1)
          pulse.dot.position.lerpVectors(pulse.pts[i0]!, pulse.pts[i1]!, t - i0)
        }
        for (const fPulse of flightPulsesRef.current) {
          if (fPulse.pts.length < 2) continue
          const t = ((elapsedSec * fPulse.speed + fPulse.phase) % 1) * (fPulse.pts.length - 1)
          const i0 = Math.floor(t)
          const i1 = Math.min(fPulse.pts.length - 1, i0 + 1)
          fPulse.dot.position.lerpVectors(fPulse.pts[i0]!, fPulse.pts[i1]!, t - i0)
        }
        for (const cPulse of corridorPulsesRef.current) {
          if (cPulse.pts.length < 2) continue
          const t = ((elapsedSec * cPulse.speed + cPulse.phase) % 1) * (cPulse.pts.length - 1)
          const i0 = Math.floor(t)
          const i1 = Math.min(cPulse.pts.length - 1, i0 + 1)
          cPulse.dot.position.lerpVectors(cPulse.pts[i0]!, cPulse.pts[i1]!, t - i0)
        }
        for (const vPulse of voyagePulsesRef.current) {
          if (vPulse.pts.length < 2) continue
          const t = ((elapsedSec * vPulse.speed + vPulse.phase) % 1) * (vPulse.pts.length - 1)
          const i0 = Math.floor(t)
          const i1 = Math.min(vPulse.pts.length - 1, i0 + 1)
          vPulse.dot.position.lerpVectors(vPulse.pts[i0]!, vPulse.pts[i1]!, t - i0)
        }
        if (routePulseRef.current && routePulseRef.current.pts.length >= 2) {
          const rp = routePulseRef.current
          const t = ((elapsedSec * rp.speed + rp.phase) % 1) * (rp.pts.length - 1)
          const i0 = Math.floor(t)
          const i1 = Math.min(rp.pts.length - 1, i0 + 1)
          rp.dot.position.lerpVectors(rp.pts[i0]!, rp.pts[i1]!, t - i0)
        }
        for (const vortex of cycloneVorticesRef.current) {
          vortex.spinner.rotateOnWorldAxis(vortex.axis, vortex.speed * dt)
        }
        if (satelliteOrbitersRef.current.length > 0) {
          stepAnimatedSatellites(
            satelliteOrbitersRef.current,
            elapsedSec,
            timeOffsetMinutesRef.current,
          )
        }
        if (auroraMatRef.current) {
          auroraMatRef.current.opacity = 0.48 + 0.16 * Math.sin(elapsedSec * 1.15)
        }
      }

      if (frameCount % 180 === 0 && earthShaderRef.current) {
        const nextSun = computeUtcSunDirection(
          new Date(Date.now() + timeOffsetMinutesRef.current * 60_000),
        )
        const sunUniform = earthShaderRef.current.uniforms.uSunWorldDir
        if (sunUniform) sunUniform.value = nextSun
        const atmoSun = atmosphereShaderRef.current?.uniforms.uSunWorldDir
        if (atmoSun) atmoSun.value = nextSun
      }

      controls.update()
      renderer.render(scene, camera)

      if (showLabelsRef.current && frameCount % 8 === 0) {
        const width = container.clientWidth
        const height = container.clientHeight
        if (width > 0 && height > 0) {
          const nextLabels = projectLabels(
            globe,
            camera,
            width,
            height,
            recordsRef.current,
            minimalModeRef.current,
            satelliteOrbitersRef.current,
          )
          if (!projectedLabelsEqual(lastProjectedRef.current, nextLabels)) {
            lastProjectedRef.current = nextLabels
            setProjectedLabels(nextLabels)
          }
        }
      }
    }
    if (!hidden) render()
    onBoundsChange(GLOBAL_BOUNDS)

    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVisibilityChange)
      boundaryController.abort()
      if (animationFrame) window.cancelAnimationFrame(animationFrame)
      resizeObserver.disconnect()
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost)
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored)
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown)
      renderer.domElement.removeEventListener('wheel', handleWheel)
      renderer.domElement.removeEventListener('pointermove', handlePointerMove)
      renderer.domElement.removeEventListener('click', handleClick)
      controls.removeEventListener('start', stopAutomaticMotion)
      controls.removeEventListener('end', scheduleAutomaticMotion)
      if (resumeRotationTimer !== undefined) window.clearTimeout(resumeRotationTimer)
      controls.dispose()
      streamlinesRef.current?.dispose()
      streamlinesRef.current = null
      seismicRingsRef.current = []
      trackPulsesRef.current = []
      flightPulsesRef.current = []
      corridorPulsesRef.current = []
      voyagePulsesRef.current = []
      satelliteOrbitersRef.current = []
      cycloneVorticesRef.current = []
      aviationGroupRef.current = null
      corridorsGroupRef.current = null
      hazardsGroupRef.current = null
      fintrafficGroupRef.current = null
      satellitesGroupRef.current = null
      voyagesGroupRef.current = null
      cablesGroupRef.current = null
      auroraGroupRef.current = null
      auroraMatRef.current = null
      eonetGroupRef.current = null
      buoysGroupRef.current = null
      routePlanGroupRef.current = null
      routePulseRef.current = null
      passArcGroupRef.current = null
      dataTextureRef.current?.dispose()
      dataTextureRef.current = null
      disposeObject(scene)
      fallbackSat.dispose()
      fallbackTopo.dispose()
      fallbackRelief.dispose()
      fallbackData.dispose()
      earthShader.dispose()
      atmosphereShader.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      sceneRef.current = null
      globeRef.current = null
      rendererRef.current = null
      cameraRef.current = null
      markersRef.current = null
      liveVesselsGroupRef.current = null
      weatherGroupRef.current = null
      globalFlowRef.current = null
      tracksGroupRef.current = null
      graticuleRef.current = null
      boundariesRef.current = null
      atmosphereRef.current = null
      starsRef.current = null
      earthShaderRef.current = null
      atmosphereShaderRef.current = null
      controlsRef.current = null
    }
  }, [onBoundsChange, reducedMotion])

  useEffect(() => {
    measureModeRef.current = measureMode
  }, [measureMode])

  useEffect(() => {
    timeOffsetMinutesRef.current = timeOffsetMinutes
    const simulated = new Date(Date.now() + timeOffsetMinutes * 60_000)
    const nextSun = computeUtcSunDirection(simulated)
    setShaderUniform(earthShaderRef.current, 'uSunWorldDir', nextSun)
    setShaderUniform(atmosphereShaderRef.current, 'uSunWorldDir', nextSun)
    if (satelliteOrbitersRef.current.length > 0) {
      stepAnimatedSatellites(
        satelliteOrbitersRef.current,
        performance.now() * 0.001,
        timeOffsetMinutes,
      )
    }
  }, [timeOffsetMinutes])

  useEffect(() => {
    if (!timelinePlaying || reducedMotion || !onTimeOffsetChange) return
    const timer = window.setInterval(() => {
      const next = timeOffsetMinutesRef.current + 12
      onTimeOffsetChange(next > 720 ? -720 : next)
    }, 220)
    return () => window.clearInterval(timer)
  }, [timelinePlaying, reducedMotion, onTimeOffsetChange])

  useEffect(() => {
    callbacksRef.current = {
      onSelection,
      onVesselSelection,
      onFlightSelection,
      onHazardSelection,
      onFintrafficVesselSelection,
      onCorridorSelection,
      onSatelliteSelection,
      onVoyageSelection,
      onEonetSelection,
      onBuoySelection,
      onMeasurePoint,
      onUserInteract,
      onUnavailable,
    }
  }, [
    onBuoySelection,
    onCorridorSelection,
    onEonetSelection,
    onFintrafficVesselSelection,
    onFlightSelection,
    onHazardSelection,
    onMeasurePoint,
    onSatelliteSelection,
    onSelection,
    onUnavailable,
    onUserInteract,
    onVesselSelection,
    onVoyageSelection,
  ])

  // Keep projected-label snapshot ref fresh without rebuilding any GPU geometry
  useEffect(() => {
    recordsRef.current = {
      ports,
      earthquakes,
      weatherStations,
      portsVisible,
      earthquakesVisible,
      weatherVisible,
      vesselsVisible,
      liveVessels,
      flights,
      flightsVisible,
      hazards,
      hazardsVisible,
      fintrafficVessels,
      corridors,
      corridorsVisible,
      satellites,
      satellitesVisible,
      voyages,
      voyagesVisible,
      cables,
      cablesVisible,
      aurora,
      auroraVisible,
      eonetEvents,
      eonetVisible,
      buoys,
      buoysVisible,
    }
  }, [
    aurora,
    auroraVisible,
    buoys,
    buoysVisible,
    cables,
    cablesVisible,
    corridors,
    corridorsVisible,
    earthquakes,
    earthquakesVisible,
    eonetEvents,
    eonetVisible,
    fintrafficVessels,
    flights,
    flightsVisible,
    hazards,
    hazardsVisible,
    liveVessels,
    ports,
    portsVisible,
    satellites,
    satellitesVisible,
    vesselsVisible,
    voyages,
    voyagesVisible,
    weatherStations,
    weatherVisible,
  ])

  // Sync static port & earthquake markers independently of high-frequency Live AIS frames
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    seismicRingsRef.current = replaceStaticMarkers(globe, markersRef, {
      ports,
      earthquakes,
      portsVisible,
      earthquakesVisible,
    })
  }, [ports, earthquakes, portsVisible, earthquakesVisible])

  // Sync Live AIS WebSocket vessels in their own isolated group
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    replaceLiveVessels(globe, liveVesselsGroupRef, liveVessels, vesselsVisible)
  }, [liveVessels, vesselsVisible])

  // Sync weather wind vectors independently
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    replaceWeatherVectors(globe, weatherGroupRef, weatherStations, weatherVisible)
  }, [weatherStations, weatherVisible])

  // Sync isolated 3D live aviation flight arcs
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (aviationGroupRef.current) {
      globe.remove(aviationGroupRef.current)
      disposeObject(aviationGroupRef.current)
      aviationGroupRef.current = null
    }
    const built = buildAviationFlightsGroup(flights, flightsVisible)
    globe.add(built.group)
    aviationGroupRef.current = built.group
    flightPulsesRef.current = built.pulses
  }, [flights, flightsVisible])

  // Sync reference global maritime corridors
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (corridorsGroupRef.current) {
      globe.remove(corridorsGroupRef.current)
      disposeObject(corridorsGroupRef.current)
      corridorsGroupRef.current = null
    }
    const built = buildMaritimeCorridorsGroup(corridors, corridorsVisible)
    globe.add(built.group)
    corridorsGroupRef.current = built.group
    corridorPulsesRef.current = built.pulses
  }, [corridors, corridorsVisible])

  // Sync GDACS global tropical cyclones & multi-hazard alerts
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (hazardsGroupRef.current) {
      globe.remove(hazardsGroupRef.current)
      disposeObject(hazardsGroupRef.current)
      hazardsGroupRef.current = null
    }
    const built = buildGdacsHazardsGroup(hazards, hazardsVisible)
    globe.add(built.group)
    hazardsGroupRef.current = built.group
    cycloneVorticesRef.current = built.vortices
  }, [hazards, hazardsVisible])

  // Sync Fintraffic keyless Baltic/Finland live AIS vessels
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (fintrafficGroupRef.current) {
      globe.remove(fintrafficGroupRef.current)
      disposeObject(fintrafficGroupRef.current)
      fintrafficGroupRef.current = null
    }
    const group = buildFintrafficVesselsGroup(fintrafficVessels, vesselsVisible)
    globe.add(group)
    fintrafficGroupRef.current = group
  }, [fintrafficVessels, vesselsVisible])

  // Sync CelesTrak NORAD GP live orbiting 3D satellites & space stations
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (satellitesGroupRef.current) {
      globe.remove(satellitesGroupRef.current)
      disposeObject(satellitesGroupRef.current)
      satellitesGroupRef.current = null
    }
    const built = buildSatellitesGroup(satellites, satellitesVisible)
    globe.add(built.group)
    satellitesGroupRef.current = built.group
    satelliteOrbitersRef.current = built.orbiters
  }, [satellites, satellitesVisible])

  // Sync real single-ship Fintraffic + UN/LOCODE port-to-port voyages
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (voyagesGroupRef.current) {
      globe.remove(voyagesGroupRef.current)
      disposeObject(voyagesGroupRef.current)
      voyagesGroupRef.current = null
    }
    const built = buildRealShipVoyagesGroup(voyages, voyagesVisible)
    globe.add(built.group)
    voyagesGroupRef.current = built.group
    voyagePulsesRef.current = built.pulses
  }, [voyages, voyagesVisible])

  // Sync TeleGeography global submarine fiber-optic cables (1 single GPU draw call)
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (cablesGroupRef.current) {
      globe.remove(cablesGroupRef.current)
      disposeObject(cablesGroupRef.current)
      cablesGroupRef.current = null
    }
    const group = buildSubmarineCablesGroup(cables, cablesVisible)
    globe.add(group)
    cablesGroupRef.current = group
  }, [cables, cablesVisible])

  // Sync NOAA SWPC real-time polar aurora oval
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (auroraGroupRef.current) {
      globe.remove(auroraGroupRef.current)
      disposeObject(auroraGroupRef.current)
      auroraGroupRef.current = null
      auroraMatRef.current = null
    }
    const built = buildAuroraOvalGroup(aurora, auroraVisible)
    globe.add(built.group)
    auroraGroupRef.current = built.group
    auroraMatRef.current = built.material
  }, [aurora, auroraVisible])

  // Sync NASA EONET global natural events (icebergs, volcanoes, storms, wildfires)
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (eonetGroupRef.current) {
      globe.remove(eonetGroupRef.current)
      disposeObject(eonetGroupRef.current)
      eonetGroupRef.current = null
    }
    const group = buildEonetEventsGroup(eonetEvents, eonetVisible)
    globe.add(group)
    eonetGroupRef.current = group
  }, [eonetEvents, eonetVisible])

  // Sync NOAA NDBC real-time physical marine buoys
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (buoysGroupRef.current) {
      globe.remove(buoysGroupRef.current)
      disposeObject(buoysGroupRef.current)
      buoysGroupRef.current = null
    }
    const group = buildNdbcBuoysGroup(buoys, buoysVisible)
    globe.add(group)
    buoysGroupRef.current = group
  }, [buoys, buoysVisible])

  // Sync interactive two-point great-circle route planner arc
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (routePlanGroupRef.current) {
      globe.remove(routePlanGroupRef.current)
      disposeObject(routePlanGroupRef.current)
      routePlanGroupRef.current = null
      routePulseRef.current = null
    }
    const built = buildRoutePlanGroup(measureOrigin, routePlan)
    globe.add(built.group)
    routePlanGroupRef.current = built.group
    routePulseRef.current = built.pulse
  }, [measureOrigin, routePlan])

  // Sync highlighted 3D satellite overhead pass arc
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    if (passArcGroupRef.current) {
      globe.remove(passArcGroupRef.current)
      disposeObject(passArcGroupRef.current)
      passArcGroupRef.current = null
    }
    const group = buildSatellitePassArcGroup(
      highlightedPass?.observer ?? null,
      highlightedPass?.pass ?? null,
    )
    globe.add(group)
    passArcGroupRef.current = group
  }, [highlightedPass])

  // Sync 5-mode Global Earth Shader + GPU Heatmap + Animated Ocean Current / Wind Streamlines
  useEffect(() => {
    earthModeRef.current = earthMode
    globalGridRef.current = globalGrid
    setShaderUniform(earthShaderRef.current, 'uEarthMode', EARTH_MODE_INDEX[earthMode])
    if (
      globalGrid &&
      (earthMode === 'temperature' || earthMode === 'wind' || earthMode === 'currents')
    ) {
      const nextTex = buildGlobalFieldTexture(globalGrid, earthMode)
      if (dataTextureRef.current) dataTextureRef.current.dispose()
      dataTextureRef.current = nextTex
      setShaderUniform(earthShaderRef.current, 'uDataMap', nextTex)
      setShaderUniform(earthShaderRef.current, 'uHasDataMap', 1.0)
    } else {
      setShaderUniform(earthShaderRef.current, 'uHasDataMap', 0.0)
    }

    if (globeRef.current) {
      replaceGlobalFlowVectors(globeRef.current, globalFlowRef, globalGrid, earthMode)
      if (streamlinesRef.current) {
        globeRef.current.remove(streamlinesRef.current.mesh)
        streamlinesRef.current.dispose()
        streamlinesRef.current = null
      }
      if (globalGrid) {
        if (earthMode === 'currents') {
          const streams = new AnimatedGlobeStreamlines(globalGrid, 'currents', 1100)
          globeRef.current.add(streams.mesh)
          streamlinesRef.current = streams
        } else if (earthMode === 'wind') {
          const streams = new AnimatedGlobeStreamlines(globalGrid, 'wind', 1200)
          globeRef.current.add(streams.mesh)
          streamlinesRef.current = streams
        } else if (weatherVisible) {
          // Gentle ambient real-data wind flow when wind layer is enabled in satellite/terrain/temp modes
          const streams = new AnimatedGlobeStreamlines(globalGrid, 'wind', 380)
          globeRef.current.add(streams.mesh)
          streamlinesRef.current = streams
        }
      }
    }
  }, [earthMode, globalGrid, weatherVisible])

  useEffect(() => {
    tracksDataRef.current = { historyTracks, showTracks }
    if (globeRef.current) {
      trackPulsesRef.current = replaceTracksAndCoverage(
        globeRef.current,
        tracksGroupRef,
        historyTracks,
        showTracks,
      )
    }
  }, [historyTracks, showTracks])

  useEffect(() => {
    inspectMarineRef.current = inspectMarine
  }, [inspectMarine])

  useEffect(() => {
    showLabelsRef.current = showLabels
  }, [showLabels])

  useEffect(() => {
    minimalModeRef.current = minimalMode
  }, [minimalMode])

  useEffect(() => {
    if (graticuleRef.current) graticuleRef.current.visible = showGraticule
  }, [showGraticule])

  useEffect(() => {
    showBoundariesRef.current = showBoundaries
    if (boundariesRef.current) boundariesRef.current.visible = showBoundaries
  }, [showBoundaries])

  useEffect(() => {
    if (atmosphereRef.current) atmosphereRef.current.visible = showAtmosphere
  }, [showAtmosphere])

  useEffect(() => {
    if (starsRef.current) starsRef.current.visible = showStars
  }, [showStars])

  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.autoRotate = !reducedMotion && autoRotateEnabled
    }
  }, [autoRotateEnabled, reducedMotion])

  useEffect(() => {
    const mixVal = showDayNight ? 1.0 : 0.0
    setShaderUniform(earthShaderRef.current, 'uDayNightMix', mixVal)
    setShaderUniform(atmosphereShaderRef.current, 'uDayNightMix', mixVal)
  }, [showDayNight])

  useEffect(() => {
    if (!cameraTarget || !globeRef.current || !cameraRef.current || !controlsRef.current) return
    const globe = globeRef.current
    const currentDist = cameraRef.current.position.length()
    // Preserve user's current zoom level when selecting markers directly on the globe (no jarring auto-zoom!)
    const dist = cameraTarget.preserveDistance
      ? currentDist
      : (cameraTarget.distance ?? currentDist)
    const localUnit = lonLatToVector(cameraTarget.longitude, cameraTarget.latitude, 1).normalize()
    const worldDir = localUnit.clone().applyEuler(globe.rotation).normalize()
    const targetPos = worldDir.multiplyScalar(Math.max(1.55, Math.min(4.8, dist)))
    controlsRef.current.autoRotate = false
    desiredCameraPosRef.current = targetPos
    if (reducedMotion) {
      cameraRef.current.position.copy(targetPos)
      controlsRef.current.target.set(0, 0, 0)
      controlsRef.current.update()
      desiredCameraPosRef.current = null
    }
  }, [cameraTarget, reducedMotion])

  const resetView = () => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    if (!camera || !controls) return
    desiredCameraPosRef.current = null
    camera.position.copy(lonLatToVector(INITIAL_LONGITUDE, INITIAL_LATITUDE, INITIAL_DISTANCE))
    controls.target.set(0, 0, 0)
    controls.update()
    onFeedback?.('视角已还原至亚太与全球默认中心', 'default')
  }

  const exportEvidencePng = () => {
    const renderer = rendererRef.current
    const scene = sceneRef.current
    const camera = cameraRef.current
    if (!renderer || !scene || !camera || contextLost || renderer.getContext().isContextLost()) {
      onFeedback?.('三维渲染上下文尚未就绪或已丢失，暂无法导出截图', 'coral')
      return
    }
    try {
      renderer.render(scene, camera)
      const glCanvas = renderer.domElement
      if (glCanvas.width <= 0 || glCanvas.height <= 0) {
        onFeedback?.('三维画布尺寸无效，暂无法导出截图', 'coral')
        return
      }
      const out = document.createElement('canvas')
      out.width = glCanvas.width
      out.height = glCanvas.height
      const ctx = out.getContext('2d')
      if (!ctx) return

      ctx.fillStyle = '#060b14'
      ctx.fillRect(0, 0, out.width, out.height)
      ctx.drawImage(glCanvas, 0, 0)

      // Clean non-intrusive provenance & timestamp banner at bottom of exported evidence image
      const barH = Math.max(46, Math.round(out.height * 0.068))
      ctx.fillStyle = 'rgba(6, 11, 20, 0.86)'
      ctx.fillRect(0, out.height - barH, out.width, barH)
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, out.height - barH)
      ctx.lineTo(out.width, out.height - barH)
      ctx.stroke()

      const now = new Date()
      const stampUtc = now.toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
      const pad = Math.round(out.width * 0.018)
      const titleFont = Math.max(14, Math.round(barH * 0.34))
      const subFont = Math.max(11, Math.round(barH * 0.25))

      ctx.fillStyle = '#e2e8f0'
      ctx.font = `700 ${titleFont}px system-ui, -apple-system, "Segoe UI", sans-serif`
      ctx.fillText(
        `OceanScope 全球港航与空天态势证据图 · ${activeMeta.label}`,
        pad,
        out.height - barH + Math.round(barH * 0.44),
      )

      ctx.fillStyle = '#94a3b8'
      ctx.font = `500 ${subFont}px system-ui, -apple-system, "Segoe UI", sans-serif`
      const countsText = `卫星 ${satellites.length} · 航次 ${voyages.length} · 浮标 ${buoys.length} · 航班 ${flights.length} · 地震 ${earthquakes.length} · 光缆 ${cables.length}`
      ctx.fillText(
        `${stampUtc}  |  ${countsText}  |  LIVE / MODEL DATA / DERIVED  |  NASA · NOAA · Open-Meteo · USGS · CelesTrak · Fintraffic`,
        pad,
        out.height - Math.round(barH * 0.18),
      )

      const link = document.createElement('a')
      const fileStamp = now.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
      link.download = `oceanscope-evidence-${fileStamp}.png`
      link.href = out.toDataURL('image/png')
      link.click()
      onFeedback?.(`已导出高清态势证据图 (${out.width}×${out.height} PNG)`, 'emerald')
    } catch {
      onFeedback?.('导出截图失败（浏览器安全策略限制）', 'coral')
    }
  }

  const activeMeta = EARTH_MODES.find((m) => m.id === earthMode) ?? EARTH_MODES[0]!
  const meteoGridMissing =
    (earthMode === 'temperature' || earthMode === 'wind' || earthMode === 'currents') && !globalGrid

  return (
    <div className={`globe-workspace ${minimalMode ? 'is-minimal' : ''}`}>
      <div className="globe-stage" ref={containerRef} />
      <div className="globe-vignette" aria-hidden="true" />

      {/* Top-Center 5-Mode Global 3D Earth Switcher */}
      {onEarthModeChange && (
        <div className="globe-mode-switcher" role="group" aria-label="全球三维地球专题模式切换">
          {EARTH_MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              className={`earth-mode-pill is-mode-${mode.id} ${earthMode === mode.id ? 'is-active' : ''}`}
              aria-pressed={earthMode === mode.id}
              title={mode.description}
              onClick={() => onEarthModeChange(mode.id)}
            >
              <EarthModeIcon mode={mode.id} />
              <span>{mode.label}</span>
            </button>
          ))}
        </div>
      )}

      {scenesOpen && demoScenes.length > 0 && onSelectDemoScene && (
        <div className="globe-scene-dock" role="toolbar" aria-label="演示热点快切场景">
          {demoScenes.map((sceneItem) => (
            <button
              key={sceneItem.id}
              type="button"
              className="scene-chip-btn"
              title={sceneItem.description}
              onClick={() => onSelectDemoScene(sceneItem.id)}
            >
              {sceneItem.label}
            </button>
          ))}
        </div>
      )}

      {/* Clickable projected non-overlapping 3D callout tags */}
      {showLabels && projectedLabels.length > 0 && (
        <div className="globe-labels-layer">
          {projectedLabels.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`globe-callout is-${item.tone}`}
              style={{ transform: `translate3d(${item.x}px, ${item.y}px, 0)` }}
              onClick={() => {
                if (measureMode && onMeasurePoint) {
                  onMeasurePoint({
                    latitude: item.lat,
                    longitude: item.lon,
                    label: item.text,
                  })
                  return
                }
                if (item.satellite) {
                  onSatelliteSelection?.(item.satellite)
                } else if (item.flight) {
                  onFlightSelection?.(item.flight)
                } else if (item.hazard) {
                  onHazardSelection?.(item.hazard)
                } else if (item.selection) {
                  onSelection(item.selection)
                } else {
                  const targetPos = lonLatToVector(item.lon, item.lat, 2.15)
                  autoRotatePrefRef.current = false
                  setAutoRotateEnabled(false)
                  if (reducedMotion && cameraRef.current && controlsRef.current) {
                    cameraRef.current.position.copy(targetPos)
                    controlsRef.current.target.set(0, 0, 0)
                    controlsRef.current.update()
                    desiredCameraPosRef.current = null
                  } else {
                    desiredCameraPosRef.current = targetPos
                  }
                  onFeedback?.(`已定位至 ${item.text} · ${item.subtext}`, 'emerald')
                }
              }}
            >
              <strong>{item.text}</strong>
              <span>{item.subtext}</span>
            </button>
          ))}
        </div>
      )}

      {/* Left floating pill controls (real multi-domain data layers, each with its own domain hue) */}
      <div className="globe-pill-column is-left" role="toolbar" aria-label="三维图层控制">
        {onTogglePorts && (
          <GlobePillButton
            icon={<Anchor size={13} />}
            label="港口"
            tone="cobalt"
            active={portsVisible}
            count={ports.length > 0 ? ports.length : undefined}
            onClick={onTogglePorts}
          />
        )}
        {onToggleEarthquakes && (
          <GlobePillButton
            icon={<Activity size={13} />}
            label="地震"
            tone="coral"
            active={earthquakesVisible}
            count={earthquakes.length > 0 ? earthquakes.length : undefined}
            onClick={onToggleEarthquakes}
          />
        )}
        {onToggleWeather && (
          <GlobePillButton
            icon={<Wind size={13} />}
            label="风场"
            tone="teal"
            active={weatherVisible}
            count={weatherStations.length > 0 ? weatherStations.length : undefined}
            onClick={onToggleWeather}
          />
        )}
        <GlobePillButton
          icon={<Route size={13} />}
          label="航迹"
          tone="amber"
          active={showTracks}
          onClick={() => {
            const next = !showTracks
            setShowTracks(next)
            onToggleTracksNotice?.(next)
          }}
        />
        {onToggleVessels && (
          <GlobePillButton
            icon={<Ship size={13} />}
            label="实船"
            tone="emerald"
            active={vesselsVisible}
            count={
              liveVessels.length + fintrafficVessels.length > 0
                ? liveVessels.length + fintrafficVessels.length
                : undefined
            }
            onClick={onToggleVessels}
          />
        )}
        {onToggleVoyages && (
          <GlobePillButton
            icon={<Route size={13} />}
            label="航次"
            tone="amber"
            active={voyagesVisible}
            count={voyages.length > 0 ? voyages.length : undefined}
            onClick={onToggleVoyages}
          />
        )}
        {onToggleCorridors && (
          <GlobePillButton
            icon={<Navigation size={13} />}
            label="航道"
            tone="teal"
            active={corridorsVisible}
            count={corridors.length > 0 ? corridors.length : undefined}
            onClick={onToggleCorridors}
          />
        )}
        {onToggleCables && (
          <GlobePillButton
            icon={<Cable size={13} />}
            label="光缆"
            tone="coral"
            active={cablesVisible}
            count={cables.length > 0 ? cables.length : undefined}
            onClick={onToggleCables}
          />
        )}
        {onToggleHazards && (
          <GlobePillButton
            icon={<CloudLightning size={13} />}
            label="灾情"
            tone="violet"
            active={hazardsVisible}
            count={hazards.length > 0 ? hazards.length : undefined}
            onClick={onToggleHazards}
          />
        )}
        {onToggleFlights && (
          <GlobePillButton
            icon={<Plane size={13} />}
            label="航班"
            tone="cobalt"
            active={flightsVisible}
            count={flights.length > 0 ? flights.length : undefined}
            onClick={onToggleFlights}
          />
        )}
        {onToggleSatellites && (
          <GlobePillButton
            icon={<Satellite size={13} />}
            label="卫星"
            tone="amber"
            active={satellitesVisible}
            count={satellites.length > 0 ? satellites.length : undefined}
            onClick={onToggleSatellites}
          />
        )}
        {onToggleBuoys && (
          <GlobePillButton
            icon={<Radio size={13} />}
            label="浮标"
            tone="amber"
            active={buoysVisible}
            count={buoys.length > 0 ? buoys.length : undefined}
            onClick={onToggleBuoys}
          />
        )}
        {onToggleEonet && (
          <GlobePillButton
            icon={<Flame size={13} />}
            label="异动"
            tone="coral"
            active={eonetVisible}
            count={eonetEvents.length > 0 ? eonetEvents.length : undefined}
            onClick={onToggleEonet}
          />
        )}
        {onToggleAurora && (
          <GlobePillButton
            icon={<Sparkles size={13} />}
            label="极光"
            tone="emerald"
            active={auroraVisible}
            onClick={onToggleAurora}
          />
        )}
      </div>

      {/* Right floating pill controls (earth visuals, auto-tour, measure, timeline & HUD mode) */}
      <div className="globe-pill-column is-right" role="toolbar" aria-label="三维视图控制">
        {onToggleTour && (
          <GlobePillButton
            icon={tourActive ? <Orbit size={13} /> : <Play size={13} />}
            label="巡航"
            tone="amber"
            active={tourActive}
            disabled={reducedMotion}
            onClick={onToggleTour}
          />
        )}
        {onToggleMeasureMode && (
          <GlobePillButton
            icon={<Ruler size={13} />}
            label="测距"
            tone="cobalt"
            active={measureMode}
            onClick={onToggleMeasureMode}
          />
        )}
        {onTimeOffsetChange && (
          <GlobePillButton
            icon={<Clock3 size={13} />}
            label="时间轴"
            tone="teal"
            active={timelineOpen || timeOffsetMinutes !== 0}
            onClick={() => {
              const next = !timelineOpen
              setTimelineOpen(next)
              if (next) {
                setShowDayNight(true)
                onFeedback?.('已展开时空推演时间轴（可拖动联动昼夜晨昏线与在轨卫星位置）', 'teal')
              } else {
                setTimelinePlaying(false)
              }
            }}
          />
        )}
        <GlobePillButton icon={<RotateCcw size={13} />} label="还原" onClick={resetView} />
        <GlobePillButton
          icon={<Compass size={13} />}
          label="自转"
          active={!reducedMotion && autoRotateEnabled}
          disabled={reducedMotion}
          onClick={() => {
            const next = !autoRotateEnabled
            autoRotatePrefRef.current = next
            setAutoRotateEnabled(next)
            onFeedback?.(next ? '已恢复地球平滑自转' : '已暂停自转（可自由拖拽观察）')
          }}
        />
        <GlobePillButton
          icon={<SunMoon size={13} />}
          label="昼夜"
          tone="amber"
          active={showDayNight}
          onClick={() => {
            const next = !showDayNight
            setShowDayNight(next)
            onFeedback?.(
              next ? '已开启实时 UTC 太阳昼夜晨昏线 (MODEL DATA)' : '已恢复 360° 全球均匀地形光照',
            )
          }}
        />
        <GlobePillButton
          icon={<Grid2x2 size={13} />}
          label="网格"
          active={showGraticule}
          onClick={() => {
            const next = !showGraticule
            setShowGraticule(next)
            onFeedback?.(next ? '已显示 WGS 84 经纬网' : '已隐藏经纬网')
          }}
        />
        <GlobePillButton
          icon={<Globe2 size={13} />}
          label="边界"
          active={showBoundaries}
          onClick={() => {
            const next = !showBoundaries
            setShowBoundaries(next)
            onFeedback?.(next ? '已显示 Natural Earth 国界海岸线' : '已隐藏国界线')
          }}
        />
        <GlobePillButton
          icon={<Tag size={13} />}
          label="标注"
          active={showLabels}
          onClick={() => {
            const next = !showLabels
            setShowLabels(next)
            onFeedback?.(next ? '已开启三维热点悬浮标注' : '已隐藏悬浮标注')
          }}
        />
        <GlobePillButton
          icon={<Eye size={13} />}
          label="大气"
          tone="cobalt"
          active={showAtmosphere}
          onClick={() => {
            const next = !showAtmosphere
            setShowAtmosphere(next)
            onFeedback?.(next ? '已开启瑞利散射大气层' : '已关闭大气层边缘散射')
          }}
        />
        <GlobePillButton
          icon={<Sparkles size={13} />}
          label="星空"
          active={showStars}
          onClick={() => {
            const next = !showStars
            setShowStars(next)
            onFeedback?.(next ? '已显示深空星场' : '已隐藏星场背景')
          }}
        />
        {demoScenes.length > 0 && onSelectDemoScene && (
          <GlobePillButton
            icon={<Bookmark size={13} />}
            label="场景"
            tone="violet"
            active={scenesOpen}
            onClick={() => {
              const next = !scenesOpen
              setScenesOpen(next)
              onFeedback?.(next ? '已展开 6 大演示热点快切书签栏' : '已收起演示场景栏')
            }}
          />
        )}
        <GlobePillButton
          icon={<Camera size={13} />}
          label="截图"
          tone="emerald"
          onClick={exportEvidencePng}
        />
        {onToggleMinimalMode && (
          <GlobePillButton
            icon={<Minimize2 size={13} />}
            label="极简"
            tone="violet"
            active={minimalMode}
            onClick={onToggleMinimalMode}
          />
        )}
      </div>

      {/* Physical Meteorological / Topographic Colorbar Legend */}
      {activeMeta.gradient && (
        <div className="globe-colorbar" role="region" aria-label={`${activeMeta.label}图例`}>
          <div className="colorbar-head">
            <strong>{activeMeta.label}</strong>
            <span className="colorbar-badge">
              {meteoGridMissing ? 'DATA UNAVAILABLE' : activeMeta.badge}
            </span>
            {globalGrid && earthMode !== 'terrain' && (
              <span className="colorbar-meta">
                {globalGrid.source_state} · 162 全球网格 · 点击地球任意点查 24h 数据
              </span>
            )}
          </div>
          <div className="colorbar-track" style={{ background: activeMeta.gradient }} />
          <div className="colorbar-ticks">
            {activeMeta.ticks.map((tick) => (
              <span key={tick}>{tick}</span>
            ))}
          </div>
        </div>
      )}

      {measureMode && (
        <div className="globe-measure-banner" role="status">
          <Ruler size={13} aria-hidden="true" />
          <span>
            {measureOrigin
              ? `起点已定：${measureOrigin.label} · 请点击地球上任意港口或海域作为终点`
              : '测距规划模式：请点击地球上任意港口或海域作为起点'}
          </span>
        </div>
      )}

      {timelineOpen && onTimeOffsetChange && (
        <div className="globe-timeline-bar" role="region" aria-label="时空推演时间轴">
          <button
            type="button"
            className="timeline-btn"
            aria-label={timelinePlaying ? '暂停推演' : '播放推演'}
            disabled={reducedMotion}
            onClick={() => setTimelinePlaying((v) => !v)}
          >
            {timelinePlaying ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <span className="timeline-offset-tag">
            {timeOffsetMinutes === 0
              ? '此刻 LIVE'
              : `${timeOffsetMinutes > 0 ? '+' : ''}${(timeOffsetMinutes / 60).toFixed(1)}h`}
          </span>
          <input
            type="range"
            className="timeline-slider"
            min={-720}
            max={720}
            step={15}
            value={timeOffsetMinutes}
            aria-label="时空偏移分钟"
            onChange={(e) => {
              setTimelinePlaying(false)
              setShowDayNight(true)
              onTimeOffsetChange(Number(e.target.value))
            }}
          />
          <span className="timeline-clock-readout">{formatSimulatedTime(timeOffsetMinutes)}</span>
          <button
            type="button"
            className="timeline-reset-btn"
            onClick={() => {
              setTimelinePlaying(false)
              onTimeOffsetChange(0)
            }}
          >
            回到此刻
          </button>
        </div>
      )}

      <div className="globe-bottom-strip">
        <div className="coordinate-readout" aria-live="off">
          <MapPin size={12} aria-hidden="true" />
          <span>WGS 84</span>
          <strong>{coordinates}</strong>
        </div>
        {hoverMeteo &&
          (hoverMeteo.temperatureC !== null ||
            hoverMeteo.windSpeedKn !== null ||
            hoverMeteo.currentVelKmh !== null) && (
            <div
              className="globe-hover-telemetry"
              aria-label="指针位置 Open-Meteo 数值模型读数 (MODEL DATA)"
            >
              <span className="telemetry-model-tag">MODEL DATA</span>
              {hoverMeteo.temperatureC !== null && (
                <span>{hoverMeteo.temperatureC.toFixed(1)}°C</span>
              )}
              {hoverMeteo.windSpeedKn !== null && (
                <span>风 {hoverMeteo.windSpeedKn.toFixed(0)}kt</span>
              )}
              {hoverMeteo.currentVelKmh !== null && (
                <span>流 {hoverMeteo.currentVelKmh.toFixed(1)}km/h</span>
              )}
            </div>
          )}
        <div className="globe-status-chips">
          <span className="globe-chip is-weather">{activeMeta.label}</span>
          {aurora && (
            <button
              type="button"
              className="globe-chip is-aurora"
              title="查看 NOAA SWPC 空间天气与极光详情"
              onClick={() => onAuroraInspect?.()}
            >
              极光 {aurora.storm_scale}
              {aurora.kp_index !== null ? ` · Kp ${aurora.kp_index.toFixed(1)}` : ''}
            </button>
          )}
          {tourActive && <span className="globe-chip is-amber">全球巡航中</span>}
          {showDayNight && <span className="globe-chip is-amber">昼夜 · MODEL</span>}
          <span className="globe-chip">
            {reducedMotion ? '静态' : autoRotateEnabled ? '自转中' : '手动'}
          </span>
        </div>
        <div className="map-attribution">
          NASA · NOAA · Natural Earth · Open-Meteo · USGS · CelesTrak
        </div>
      </div>
    </div>
  )
}

function EarthModeIcon({ mode }: { mode: EarthLayerMode }) {
  if (mode === 'terrain') return <Mountain size={13} aria-hidden="true" />
  if (mode === 'temperature') return <Thermometer size={13} aria-hidden="true" />
  if (mode === 'wind') return <Wind size={13} aria-hidden="true" />
  if (mode === 'currents') return <Waves size={13} aria-hidden="true" />
  return <Globe2 size={13} aria-hidden="true" />
}

function GlobePillButton({
  icon,
  label,
  tone,
  count,
  active = false,
  disabled = false,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  tone?: 'cobalt' | 'coral' | 'teal' | 'amber' | 'emerald' | 'violet'
  count?: number
  active?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={`globe-pill-btn ${active ? 'is-active' : ''} ${tone ? `is-tone-${tone}` : ''}`}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
      {count !== undefined && <em className="pill-badge-count">{count}</em>}
    </button>
  )
}

function replaceGlobalFlowVectors(
  globe: Group,
  flowRef: MutableRefObject<Group | null>,
  grid: GlobalWeatherGridData | null,
  mode: EarthLayerMode,
) {
  if (flowRef.current) {
    globe.remove(flowRef.current)
    disposeObject(flowRef.current)
    flowRef.current = null
  }
  const group = new Group()
  group.name = 'global-flow-vectors'

  if (!grid || (mode !== 'wind' && mode !== 'currents')) {
    globe.add(group)
    flowRef.current = group
    return
  }

  for (const cell of grid.cells) {
    const speed = mode === 'wind' ? cell.wind_speed_kn : cell.ocean_current_velocity_kmh
    const rawDir = mode === 'wind' ? cell.wind_direction_deg : cell.ocean_current_direction_deg
    if (speed === null || rawDir === null || speed < 0.05) continue

    // Meteorological wind is "FROM" (+180° to point downwind); ocean currents are "TOWARD"
    const flowDeg = mode === 'wind' ? (rawDir + 180) % 360 : rawDir
    const colorHex = mode === 'wind' ? windSpeedColorHex(speed) : oceanCurrentColorHex(speed)
    const arrowLen =
      mode === 'wind'
        ? Math.min(0.11, Math.max(0.036, 0.03 + speed * 0.0022))
        : Math.min(0.12, Math.max(0.042, 0.036 + speed * 0.026))

    const origin = lonLatToVector(cell.longitude, cell.latitude, EARTH_RADIUS * 1.015)
    const normal = origin.clone().normalize()
    const ref = Math.abs(normal.y) < 0.99 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
    const east = new Vector3().crossVectors(ref, normal).normalize()
    const north = new Vector3().crossVectors(normal, east).normalize()
    const rad = degreesToRadians(flowDeg)
    const dirVec = north
      .clone()
      .multiplyScalar(Math.cos(rad))
      .addScaledVector(east, Math.sin(rad))
      .normalize()
    const perp = new Vector3().crossVectors(normal, dirVec).normalize()

    const tip = origin
      .clone()
      .addScaledVector(dirVec, arrowLen)
      .normalize()
      .multiplyScalar(EARTH_RADIUS * 1.016)
    const wingBase = origin
      .clone()
      .addScaledVector(dirVec, arrowLen * 0.68)
      .normalize()
      .multiplyScalar(EARTH_RADIUS * 1.016)
    const wingL = wingBase.clone().addScaledVector(perp, 0.014)
    const wingR = wingBase.clone().addScaledVector(perp, -0.014)

    const mat = new LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.92 })
    group.add(new Line(new BufferGeometry().setFromPoints([origin, tip]), mat))
    group.add(new Line(new BufferGeometry().setFromPoints([wingL, tip, wingR]), mat))
  }

  globe.add(group)
  flowRef.current = group
}

function replaceStaticMarkers(
  globe: Group,
  markersRef: MutableRefObject<Group | null>,
  records: {
    ports: PortRecord[]
    earthquakes: EarthquakeRecord[]
    portsVisible: boolean
    earthquakesVisible: boolean
  },
): Array<{ mesh: Line; phase: number }> {
  if (markersRef.current) {
    globe.remove(markersRef.current)
    disposeObject(markersRef.current)
    markersRef.current = null
  }
  const group = new Group()
  group.name = 'spatial-markers'
  const animatedRings: Array<{ mesh: Line; phase: number }> = []

  if (records.portsVisible) {
    const geocodedPorts = records.ports
      .slice(0, 120)
      .filter((r) => r.longitude !== null && r.latitude !== null)
    if (geocodedPorts.length > 0) {
      const portGlow = createGlowTexture('#38bdf8')
      for (const record of geocodedPorts) {
        group.add(
          createMarker(
            record.longitude!,
            record.latitude!,
            0x38bdf8,
            portGlow,
            { kind: 'port', record },
            0.01,
          ),
        )
      }
    }
  }

  if (records.earthquakesVisible && records.earthquakes.length > 0) {
    const quakeGlow = createGlowTexture('#f43f5e')
    let ringIdx = 0
    for (const record of records.earthquakes.slice(0, 100)) {
      const mag = record.magnitude
      const radius = mag !== null ? Math.min(0.028, Math.max(0.011, 0.008 + mag * 0.0032)) : 0.012
      const marker = createMarker(
        record.longitude,
        record.latitude,
        mag !== null && mag >= 4.5 ? 0xf43f5e : 0xfb7185,
        quakeGlow,
        { kind: 'earthquake', record },
        radius,
      )
      if (mag !== null && mag >= 4.0) {
        const ripple = createTangentRing(
          record.longitude,
          record.latitude,
          0.02 + (mag - 3.5) * 0.008,
          0xf43f5e,
        )
        group.add(ripple)
        animatedRings.push({ mesh: ripple, phase: (ringIdx * 0.19) % 1 })
        ringIdx += 1
      }
      group.add(marker)
    }
  }

  globe.add(group)
  markersRef.current = group
  return animatedRings
}

function replaceLiveVessels(
  globe: Group,
  vesselsGroupRef: MutableRefObject<Group | null>,
  liveVessels: LiveAisPosition[],
  visible: boolean,
) {
  if (vesselsGroupRef.current) {
    globe.remove(vesselsGroupRef.current)
    disposeObject(vesselsGroupRef.current)
    vesselsGroupRef.current = null
  }
  const group = new Group()
  group.name = 'live-ais-vessels'
  group.visible = visible

  if (visible && liveVessels.length > 0) {
    const vesselGlow = createGlowTexture('#34d399')
    const dotGeo = new SphereGeometry(0.0085, 10, 8)
    const dotMat = new MeshBasicMaterial({ color: 0x34d399, toneMapped: false })
    let headingMat: LineBasicMaterial | null = null

    for (const vessel of liveVessels.slice(0, 120)) {
      const pos = lonLatToVector(vessel.longitude, vessel.latitude, EARTH_RADIUS * 1.016)
      const marker = new Group()
      marker.position.copy(pos)
      marker.userData.vessel = vessel
      const dot = new Mesh(dotGeo, dotMat)
      dot.userData.vessel = vessel
      marker.add(dot)
      const halo = new Sprite(
        new SpriteMaterial({
          map: vesselGlow,
          transparent: true,
          depthWrite: false,
          opacity: 0.72,
        }),
      )
      halo.scale.setScalar(0.044)
      halo.userData.vessel = vessel
      marker.add(halo)
      group.add(marker)

      // Real COG heading vector tick for moving live AIS vessels (SOG > 0.5 kt)
      if (
        vessel.course_over_ground_deg !== null &&
        vessel.speed_over_ground_knots !== null &&
        vessel.speed_over_ground_knots > 0.5
      ) {
        headingMat ??= new LineBasicMaterial({ color: 0x6ee7b7, transparent: true, opacity: 0.9 })
        const normal = pos.clone().normalize()
        const ref = Math.abs(normal.y) < 0.99 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
        const east = new Vector3().crossVectors(ref, normal).normalize()
        const north = new Vector3().crossVectors(normal, east).normalize()
        const cogRad = degreesToRadians(vessel.course_over_ground_deg)
        const dir = north
          .clone()
          .multiplyScalar(Math.cos(cogRad))
          .addScaledVector(east, Math.sin(cogRad))
          .normalize()
        const tickLen = Math.min(0.048, 0.014 + vessel.speed_over_ground_knots * 0.0014)
        const tip = pos
          .clone()
          .addScaledVector(dir, tickLen)
          .normalize()
          .multiplyScalar(EARTH_RADIUS * 1.017)
        group.add(new Line(new BufferGeometry().setFromPoints([pos, tip]), headingMat))
      }
    }
  }

  globe.add(group)
  vesselsGroupRef.current = group
}

function replaceWeatherVectors(
  globe: Group,
  weatherGroupRef: MutableRefObject<Group | null>,
  stations: WeatherFieldStation[],
  visible: boolean,
) {
  if (weatherGroupRef.current) {
    globe.remove(weatherGroupRef.current)
    disposeObject(weatherGroupRef.current)
    weatherGroupRef.current = null
  }
  const group = new Group()
  group.name = 'weather-wind-vectors'
  group.visible = visible

  if (!visible || stations.length === 0) {
    globe.add(group)
    weatherGroupRef.current = group
    return
  }

  const tealGlow = createGlowTexture('#2dd4bf')
  const stationDotGeo = new SphereGeometry(0.011, 10, 8)

  for (const station of stations) {
    const speedKn = station.wind_speed_kn
    const colorHex = speedKn !== null ? windSpeedColorHex(speedKn) : 0x64748b
    const selection: MapSelection = { kind: 'weather', station }

    const origin = lonLatToVector(station.longitude, station.latitude, EARTH_RADIUS * 1.02)

    // Never fabricate a 0° wind direction arrow when upstream wind_direction_deg is missing
    if (station.wind_direction_deg !== null && speedKn !== null) {
      const normal = origin.clone().normalize()
      const ref = Math.abs(normal.y) < 0.99 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
      const east = new Vector3().crossVectors(ref, normal).normalize()
      const north = new Vector3().crossVectors(normal, east).normalize()

      const flowDeg = (station.wind_direction_deg + 180) % 360
      const flowRad = degreesToRadians(flowDeg)
      const dirVec = north
        .clone()
        .multiplyScalar(Math.cos(flowRad))
        .addScaledVector(east, Math.sin(flowRad))
        .normalize()
      const perpVec = new Vector3().crossVectors(normal, dirVec).normalize()

      const arrowLen = Math.min(0.115, Math.max(0.048, 0.042 + speedKn * 0.0024))
      const tip = origin
        .clone()
        .addScaledVector(dirVec, arrowLen)
        .normalize()
        .multiplyScalar(EARTH_RADIUS * 1.021)
      const wingBase = origin
        .clone()
        .addScaledVector(dirVec, arrowLen * 0.7)
        .normalize()
        .multiplyScalar(EARTH_RADIUS * 1.021)
      const wingLeft = wingBase.clone().addScaledVector(perpVec, 0.017)
      const wingRight = wingBase.clone().addScaledVector(perpVec, -0.017)

      const lineMat = new LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.94 })
      const shaft = new Line(new BufferGeometry().setFromPoints([origin, tip]), lineMat)
      shaft.userData.selection = selection
      group.add(shaft)

      const head = new Line(new BufferGeometry().setFromPoints([wingLeft, tip, wingRight]), lineMat)
      head.userData.selection = selection
      group.add(head)
    }

    const dot = new Mesh(
      stationDotGeo,
      new MeshBasicMaterial({ color: colorHex, toneMapped: false }),
    )
    dot.position.copy(origin)
    dot.userData.selection = selection
    group.add(dot)

    const halo = new Sprite(
      new SpriteMaterial({ map: tealGlow, transparent: true, depthWrite: false, opacity: 0.52 }),
    )
    halo.position.copy(origin)
    halo.scale.setScalar(0.054)
    halo.userData.selection = selection
    group.add(halo)
  }

  globe.add(group)
  weatherGroupRef.current = group
}

function createTangentRing(lon: number, lat: number, radius: number, colorHex: number) {
  const center = lonLatToVector(lon, lat, EARTH_RADIUS * 1.017)
  const normal = center.clone().normalize()
  const ref = Math.abs(normal.y) < 0.95 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
  const u = new Vector3().crossVectors(ref, normal).normalize()
  const v = new Vector3().crossVectors(normal, u).normalize()
  // Build ring in local coordinates around center so smooth scale expansion stays tangent on sphere
  const pts: Vector3[] = []
  for (let i = 0; i <= 32; i += 1) {
    const a = (i / 32) * Math.PI * 2
    pts.push(
      new Vector3()
        .addScaledVector(u, Math.cos(a) * radius)
        .addScaledVector(v, Math.sin(a) * radius),
    )
  }
  const ring = new Line(
    new BufferGeometry().setFromPoints(pts),
    new LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.65, depthWrite: false }),
  )
  ring.position.copy(center)
  return ring
}

function windSpeedColorHex(speedKn: number): number {
  if (speedKn >= 28) return 0xf43f5e
  if (speedKn >= 18) return 0xf59e0b
  if (speedKn >= 10) return 0x38bdf8
  return 0x2dd4bf
}

function oceanCurrentColorHex(velKmh: number): number {
  if (velKmh >= 3.2) return 0xf43f5e
  if (velKmh >= 2.0) return 0xfbbf24
  if (velKmh >= 1.0) return 0x2dd4bf
  return 0x38bdf8
}

function replaceTracksAndCoverage(
  globe: Group,
  tracksGroupRef: MutableRefObject<Group | null>,
  tracks: VesselTrack[],
  visible: boolean,
): Array<{ dot: Mesh; pts: Vector3[]; phase: number }> {
  if (tracksGroupRef.current) {
    globe.remove(tracksGroupRef.current)
    disposeObject(tracksGroupRef.current)
    tracksGroupRef.current = null
  }
  const group = new Group()
  group.name = 'tracks-and-coverage'
  group.visible = visible
  const pulses: Array<{ dot: Mesh; pts: Vector3[]; phase: number }> = []

  for (const zone of COVERAGE_ZONES) {
    const ringPoints = [
      lonLatToVector(zone.west, zone.south, EARTH_RADIUS * 1.007),
      lonLatToVector(zone.east, zone.south, EARTH_RADIUS * 1.007),
      lonLatToVector(zone.east, zone.north, EARTH_RADIUS * 1.007),
      lonLatToVector(zone.west, zone.north, EARTH_RADIUS * 1.007),
      lonLatToVector(zone.west, zone.south, EARTH_RADIUS * 1.007),
    ]
    group.add(
      new Line(
        new BufferGeometry().setFromPoints(ringPoints),
        new LineBasicMaterial({ color: zone.color, transparent: true, opacity: 0.88 }),
      ),
    )
  }

  let trackMaterial: LineBasicMaterial | null = null
  let pulseGeo: SphereGeometry | null = null
  let pulseMat: MeshBasicMaterial | null = null
  let pulseIdx = 0

  for (const track of tracks.slice(0, 24)) {
    for (const segment of track.segments) {
      if (segment.length < 2) continue
      trackMaterial ??= new LineBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.72,
      })
      const pts = segment.map((p) => lonLatToVector(p.longitude, p.latitude, EARTH_RADIUS * 1.01))
      group.add(new Line(new BufferGeometry().setFromPoints(pts), trackMaterial))
      if (pulses.length < 28) {
        pulseGeo ??= new SphereGeometry(0.0065, 8, 6)
        pulseMat ??= new MeshBasicMaterial({ color: 0xfef08a, toneMapped: false })
        const dot = new Mesh(pulseGeo, pulseMat)
        dot.position.copy(pts[0]!)
        group.add(dot)
        pulses.push({ dot, pts, phase: (pulseIdx * 0.13) % 1 })
        pulseIdx += 1
      }
    }
  }

  globe.add(group)
  tracksGroupRef.current = group
  return pulses
}

function createGraticuleAndOrbitRing() {
  const group = new Group()
  group.name = 'graticule'
  const gridMat = new LineBasicMaterial({
    color: 0xcbd5e1,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
  })
  for (const lat of [-60, -30, 0, 30, 60]) {
    const pts: Vector3[] = []
    for (let lon = -180; lon <= 180; lon += 6) {
      pts.push(lonLatToVector(lon, lat, EARTH_RADIUS * 1.003))
    }
    group.add(new Line(new BufferGeometry().setFromPoints(pts), gridMat))
  }
  for (let lon = -180; lon < 180; lon += 30) {
    const pts: Vector3[] = []
    for (let lat = -84; lat <= 84; lat += 6) {
      pts.push(lonLatToVector(lon, lat, EARTH_RADIUS * 1.003))
    }
    group.add(new Line(new BufferGeometry().setFromPoints(pts), gridMat))
  }
  const orbitPts: Vector3[] = []
  for (let deg = 0; deg <= 360; deg += 4) {
    const rad = degreesToRadians(deg)
    orbitPts.push(new Vector3(Math.cos(rad) * 1.22, Math.sin(rad) * 0.13, Math.sin(rad) * 1.22))
  }
  group.add(
    new Line(
      new BufferGeometry().setFromPoints(orbitPts),
      new LineBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.15,
        depthWrite: false,
      }),
    ),
  )
  return group
}

function projectLabels(
  globe: Group,
  camera: PerspectiveCamera,
  width: number,
  height: number,
  records: {
    ports: PortRecord[]
    earthquakes: EarthquakeRecord[]
    weatherStations: WeatherFieldStation[]
    flights: LiveAircraftRecord[]
    hazards: GdacsHazardEvent[]
    satellites: SatelliteOrbitRecord[]
    portsVisible: boolean
    earthquakesVisible: boolean
    weatherVisible: boolean
    flightsVisible: boolean
    hazardsVisible: boolean
    satellitesVisible: boolean
  },
  minimalMode: boolean,
  satelliteOrbiters: AnimatedSatelliteOrbiter[] = [],
): ProjectedLabel[] {
  const candidates: Array<{
    id: string
    text: string
    subtext: string
    tone: 'coverage' | 'port' | 'earthquake' | 'weather' | 'hazard' | 'flight' | 'satellite'
    lon: number
    lat: number
    localPos?: Vector3
    selection?: MapSelection
    hazard?: GdacsHazardEvent
    flight?: LiveAircraftRecord
    satellite?: SatelliteOrbitRecord
  }> = [
    ...COVERAGE_ZONES.map((z) => ({
      id: z.id,
      text: z.name,
      subtext: z.subtext,
      tone: 'coverage' as const,
      lon: (z.west + z.east) / 2,
      lat: (z.south + z.north) / 2,
    })),
  ]

  if (records.satellitesVisible) {
    const stations = records.satellites.filter((s) => s.category === 'station').slice(0, 2)
    for (const sat of stations) {
      const orbiter = satelliteOrbiters.find(
        (o) =>
          (o.craftGroup.userData.satellite as SatelliteOrbitRecord | undefined)?.norad_id ===
          sat.norad_id,
      )
      candidates.push({
        id: `sat-${sat.norad_id}`,
        text: sat.display_name,
        subtext: `在轨 ${Math.round(sat.altitude_km)} km · ${sat.velocity_kms.toFixed(1)} km/s`,
        tone: 'satellite',
        lon: sat.longitude,
        lat: sat.latitude,
        localPos:
          orbiter?.craftGroup.position.clone() ??
          lonLatToVector(
            sat.longitude,
            sat.latitude,
            EARTH_RADIUS * (1.1 + Math.min(0.16, Math.max(0.05, sat.altitude_km / 5400))),
          ),
        satellite: sat,
      })
    }
  }

  if (records.hazardsVisible) {
    const levelZh: Record<string, string> = { Green: '绿色', Orange: '橙色', Red: '红色' }
    for (const haz of records.hazards.slice(0, 3)) {
      const lv = levelZh[haz.alert_level] ?? haz.alert_level
      candidates.push({
        id: `haz-${haz.event_uid}`,
        text:
          haz.event_type === 'TC'
            ? `台风 ${haz.name.replace(/^Tropical Cyclone\s+/i, '')}`
            : haz.name.slice(0, 16),
        subtext:
          haz.severity_value !== null && haz.severity_unit
            ? `${lv}预警 · ${haz.severity_value.toFixed(0)} ${haz.severity_unit}`
            : `GDACS ${lv}预警`,
        tone: 'hazard',
        lon: haz.longitude,
        lat: haz.latitude,
        hazard: haz,
      })
    }
  }

  if (records.flightsVisible) {
    const routed = records.flights.filter((f) => f.route !== null).slice(0, 4)
    for (const fl of routed) {
      const oCode = fl.route?.origin_iata ?? fl.route?.origin_icao ?? 'ORIG'
      const dCode = fl.route?.destination_iata ?? fl.route?.destination_icao ?? 'DEST'
      candidates.push({
        id: `fl-${fl.icao_hex}`,
        text: `${fl.callsign ?? fl.icao_hex} · ${oCode}→${dCode}`,
        subtext: `${fl.aircraft_type ?? 'ADS-B'} · ${fl.altitude_ft ? `${Math.round(fl.altitude_ft / 100) * 100} ft` : '在飞'}`,
        tone: 'flight',
        lon: fl.longitude,
        lat: fl.latitude,
        flight: fl,
      })
    }
  }

  if (records.earthquakesVisible) {
    const strongest = [...records.earthquakes]
      .filter((e) => e.magnitude !== null)
      .sort((a, b) => (b.magnitude ?? 0) - (a.magnitude ?? 0))
      .slice(0, 4)
    for (const eq of strongest) {
      candidates.push({
        id: `eq-${eq.id}`,
        text: `M${eq.magnitude?.toFixed(1)} 地震`,
        subtext: (eq.place ?? eq.event_id).slice(0, 18),
        tone: 'earthquake',
        lon: eq.longitude,
        lat: eq.latitude,
        selection: { kind: 'earthquake', record: eq },
      })
    }
  }

  if (records.weatherVisible) {
    const windiest = [...records.weatherStations]
      .sort((a, b) => (b.wind_speed_kn ?? 0) - (a.wind_speed_kn ?? 0))
      .slice(0, 5)
    for (const st of windiest) {
      const windTxt = st.wind_speed_kn !== null ? `${st.wind_speed_kn.toFixed(0)} kt` : '—'
      const waveTxt = st.wave_height_m !== null ? ` · 浪 ${st.wave_height_m.toFixed(1)}m` : ''
      candidates.push({
        id: `wx-${st.station_id}`,
        text: st.name,
        subtext: `风 ${windTxt}${waveTxt}`,
        tone: 'weather',
        lon: st.longitude,
        lat: st.latitude,
        selection: { kind: 'weather', station: st },
      })
    }
  }

  if (records.portsVisible) {
    for (const port of records.ports.slice(0, 4)) {
      if (port.longitude === null || port.latitude === null) continue
      candidates.push({
        id: `port-${port.id}`,
        text: port.name.slice(0, 14),
        subtext: port.un_locode ?? port.country_code,
        tone: 'port',
        lon: port.longitude,
        lat: port.latitude,
        selection: { kind: 'port', record: port },
      })
    }
  }

  const placed: ProjectedLabel[] = []
  const cameraDir = camera.position.clone().normalize()
  globe.updateMatrixWorld()

  const safeLeft = minimalMode ? 110 : Math.min(width * 0.34, 420)
  const safeRight = minimalMode ? width - 170 : Math.max(width * 0.62, width - 510)

  for (const item of candidates) {
    const local = item.localPos ?? lonLatToVector(item.lon, item.lat, EARTH_RADIUS * 1.032)
    const world = local.clone().applyMatrix4(globe.matrixWorld)
    const facing = world.clone().normalize().dot(cameraDir)
    if (facing < 0.34) continue
    const projected = world.project(camera)
    if (projected.z > 1) continue
    const x = (projected.x * 0.5 + 0.5) * width
    const y = (-projected.y * 0.5 + 0.5) * height
    if (x < safeLeft || x > safeRight || y < 68 || y > height - 108) continue
    const overlaps = placed.some((p) => Math.abs(p.x - x) < 118 && Math.abs(p.y - y) < 38)
    if (overlaps) continue
    placed.push({ ...item, x, y })
    if (placed.length >= 6) break
  }
  return placed
}

function computeUtcSunDirection(now: Date): Vector3 {
  const dayOfYear = Math.floor(
    (Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
      Date.UTC(now.getUTCFullYear(), 0, 0)) /
      86_400_000,
  )
  const declination = -23.44 * Math.cos(degreesToRadians((360 / 365) * (dayOfYear + 10)))
  const utcHours = now.getUTCHours() + now.getUTCMinutes() / 60
  const subSolarLon = (((12 - utcHours) * 15 + 540) % 360) - 180
  return lonLatToVector(subSolarLon, declination, 1).normalize()
}

function createSolidTexture(color: string, alpha = 1) {
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 4
  const ctx = canvas.getContext('2d')
  if (ctx) {
    if (alpha <= 0) {
      ctx.clearRect(0, 0, 4, 4)
    } else {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 4, 4)
    }
  }
  return new CanvasTexture(canvas)
}

function createMarker(
  longitude: number,
  latitude: number,
  color: number,
  glowTexture: CanvasTexture,
  selection: MapSelection,
  radius: number,
) {
  const marker = new Group()
  marker.position.copy(lonLatToVector(longitude, latitude, EARTH_RADIUS * 1.018))
  marker.userData.selection = selection
  const core = new Mesh(
    new SphereGeometry(radius, 12, 8),
    new MeshBasicMaterial({ color, toneMapped: false }),
  )
  core.userData.selection = selection
  marker.add(core)
  const halo = new Sprite(
    new SpriteMaterial({ map: glowTexture, transparent: true, depthWrite: false, opacity: 0.68 }),
  )
  halo.scale.setScalar(radius * 5.6)
  halo.userData.selection = selection
  marker.add(halo)
  return marker
}

function createGlowTexture(color: string) {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 1, 32, 32, 31)
    gradient.addColorStop(0, '#ffffff')
    gradient.addColorStop(0.2, color)
    gradient.addColorStop(0.48, `${color}77`)
    gradient.addColorStop(1, `${color}00`)
    context.fillStyle = gradient
    context.fillRect(0, 0, 64, 64)
  }
  return new CanvasTexture(canvas)
}

function createStars() {
  const positions: number[] = []
  const colors: number[] = []
  const palette = [new Color(0xe2e8f0), new Color(0xbfdbfe), new Color(0xfef3c7)]
  for (let index = 0; index < 850; index += 1) {
    const y = 1 - (index / 849) * 2
    const radius = Math.sqrt(1 - y * y)
    const angle = index * 2.399963229728653
    const distance = 8.0 + ((index * 37) % 100) / 36
    positions.push(
      Math.cos(angle) * radius * distance,
      y * distance,
      Math.sin(angle) * radius * distance,
    )
    const c = palette[index % palette.length]!
    colors.push(c.r, c.g, c.b)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  const material = new PointsMaterial({
    vertexColors: true,
    size: 0.016,
    transparent: true,
    opacity: 0.56,
    sizeAttenuation: true,
  })
  return new Points(geometry, material)
}

async function loadBoundaries(
  globe: Group,
  boundariesRef: MutableRefObject<Group | null>,
  showBoundariesRef: MutableRefObject<boolean>,
  signal: AbortSignal,
) {
  try {
    const response = await fetch(
      `${import.meta.env.BASE_URL}assets/ne_110m_admin_0_countries.geojson`,
      {
        signal,
      },
    )
    if (!response.ok) return
    const collection = (await response.json()) as BoundaryCollection
    if (signal.aborted) return
    const material = new LineBasicMaterial({
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    })
    const boundaries = new Group()
    boundaries.name = 'country-boundaries'
    boundaries.visible = showBoundariesRef.current
    for (const feature of collection.features ?? []) {
      for (const ring of geometryRings(feature.geometry?.type, feature.geometry?.coordinates)) {
        const points = ring.flatMap((coordinate) => {
          const longitude = coordinate[0]
          const latitude = coordinate[1]
          return longitude === undefined || latitude === undefined
            ? []
            : [lonLatToVector(longitude, latitude, EARTH_RADIUS * 1.003)]
        })
        if (points.length > 1) {
          boundaries.add(new Line(new BufferGeometry().setFromPoints(points), material))
        }
      }
    }
    globe.add(boundaries)
    boundariesRef.current = boundaries
  } catch {
    // Boundaries are optional visual context; the textured globe and data remain usable.
  }
}

function projectedLabelsEqual(a: ProjectedLabel[], b: ProjectedLabel[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!
    const y = b[i]!
    if (
      x.id !== y.id ||
      x.text !== y.text ||
      x.subtext !== y.subtext ||
      Math.abs(x.x - y.x) >= 1 ||
      Math.abs(x.y - y.y) >= 1
    ) {
      return false
    }
  }
  return true
}

function geometryRings(type: string | undefined, coordinates: unknown): number[][][] {
  if (!Array.isArray(coordinates)) return []
  if (type === 'Polygon') return coordinates as number[][][]
  if (type === 'MultiPolygon') return (coordinates as number[][][][]).flat()
  return []
}

function lonLatToVector(longitude: number, latitude: number, radius: number) {
  const longitudeRadians = degreesToRadians(longitude)
  const latitudeRadians = degreesToRadians(latitude)
  const latitudeRadius = Math.cos(latitudeRadians) * radius
  return new Vector3(
    latitudeRadius * Math.sin(longitudeRadians),
    Math.sin(latitudeRadians) * radius,
    latitudeRadius * Math.cos(longitudeRadians),
  )
}

function vectorToLonLat(vector: Vector3) {
  const clampedY = Math.max(-1, Math.min(1, vector.y))
  return {
    longitude: radiansToDegrees(Math.atan2(vector.x, vector.z)),
    latitude: radiansToDegrees(Math.asin(clampedY)),
  }
}

function disposeObject(object: Object3D) {
  const disposedGeometries = new Set<BufferGeometry>()
  const disposedMaterials = new Set<Material>()
  const disposedTextures = new Set<Texture>()

  object.traverse((child) => {
    const disposable = child as Object3D & {
      geometry?: BufferGeometry
      material?: Material | Material[]
    }
    if (disposable.geometry && !disposedGeometries.has(disposable.geometry)) {
      disposedGeometries.add(disposable.geometry)
      disposable.geometry.dispose()
    }
    if (disposable.material) {
      const materials = Array.isArray(disposable.material)
        ? disposable.material
        : [disposable.material]
      for (const material of materials) {
        if (disposedMaterials.has(material)) continue
        disposedMaterials.add(material)
        const mapTex = (material as Material & { map?: Texture | null }).map
        if (mapTex && !disposedTextures.has(mapTex)) {
          disposedTextures.add(mapTex)
          mapTex.dispose()
        }
        const uniforms = (material as ShaderMaterial).uniforms
        if (uniforms) {
          for (const uniform of Object.values(uniforms)) {
            const val = uniform?.value as { isTexture?: boolean; dispose?: () => void } | null
            if (val && val.isTexture && typeof val.dispose === 'function') {
              const tex = val as Texture
              if (!disposedTextures.has(tex)) {
                disposedTextures.add(tex)
                tex.dispose()
              }
            }
          }
        }
        material.dispose()
      }
    }
  })
}

function setShaderUniform(shader: ShaderMaterial | null, key: string, value: unknown) {
  const uniform = shader?.uniforms[key]
  if (uniform) {
    uniform.value = value
  }
}

function degreesToRadians(value: number) {
  return (value * Math.PI) / 180
}

function radiansToDegrees(value: number) {
  return (value * 180) / Math.PI
}

function formatSimulatedTime(offsetMinutes: number): string {
  const sim = new Date(Date.now() + offsetMinutes * 60_000)
  const utc = `${String(sim.getUTCHours()).padStart(2, '0')}:${String(sim.getUTCMinutes()).padStart(2, '0')} UTC`
  const bjtDate = new Date(sim.getTime() + 8 * 3600_000)
  const bjt = `${String(bjtDate.getUTCHours()).padStart(2, '0')}:${String(bjtDate.getUTCMinutes()).padStart(2, '0')} 北京`
  return `${bjt} · ${utc}`
}
