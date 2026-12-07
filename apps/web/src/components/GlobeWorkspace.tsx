import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import {
  Activity,
  Anchor,
  Compass,
  Eye,
  Globe2,
  Grid2x2,
  MapPin,
  Minimize2,
  RotateCcw,
  Route,
  Ship,
  Sparkles,
  SunMoon,
  Tag,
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
import type { LiveAisPosition } from '../api/liveAis'
import type {
  EarthquakeRecord,
  PortRecord,
  ViewportBounds,
  WeatherFieldStation,
} from '../api/spatial'
import type { MapSelection } from './MapWorkspace'

export interface CameraTarget {
  longitude: number
  latitude: number
  distance?: number
  label?: string
  nonce: number
}

interface GlobeWorkspaceProps {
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
  tone: 'coverage' | 'port' | 'earthquake' | 'weather'
  lon: number
  lat: number
  selection?: MapSelection
  x: number
  y: number
}

const EARTH_RADIUS = 1
const INITIAL_LONGITUDE = 105
const INITIAL_DISTANCE = 3.45
const PRESENTATION_ROTATION_SPEED = 0.36
const AUTO_ROTATION_RESUME_DELAY_MS = 6_000
const GLOBAL_BOUNDS: ViewportBounds = { west: -180, south: -85, east: 180, north: 85 }

const COVERAGE_ZONES = [
  {
    id: 'cov-finland',
    name: '芬兰湾',
    subtext: 'Live AIS 实时试点',
    west: 23.5,
    south: 59.5,
    east: 26.5,
    north: 60.5,
    color: 0x34d399,
  },
  {
    id: 'cov-us-gulf',
    name: '美国墨西哥湾',
    subtext: '历史 AIS 归档',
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
  cameraTarget = null,
  onFeedback,
}: GlobeWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<Scene | null>(null)
  const globeRef = useRef<Group | null>(null)
  const rendererRef = useRef<WebGLRenderer | null>(null)
  const cameraRef = useRef<PerspectiveCamera | null>(null)
  const markersRef = useRef<Group | null>(null)
  const weatherGroupRef = useRef<Group | null>(null)
  const tracksGroupRef = useRef<Group | null>(null)
  const graticuleRef = useRef<Group | null>(null)
  const boundariesRef = useRef<Group | null>(null)
  const atmosphereRef = useRef<Mesh | null>(null)
  const starsRef = useRef<Points | null>(null)
  const earthShaderRef = useRef<ShaderMaterial | null>(null)
  const atmosphereShaderRef = useRef<ShaderMaterial | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)
  const desiredCameraPosRef = useRef<Vector3 | null>(null)
  const callbacksRef = useRef({ onSelection, onVesselSelection, onUnavailable })
  const recordsRef = useRef({
    ports,
    earthquakes,
    weatherStations,
    portsVisible,
    earthquakesVisible,
    weatherVisible,
    vesselsVisible,
    liveVessels,
  })
  const tracksDataRef = useRef({ historyTracks, showTracks: true })
  const inspectMarineRef = useRef(inspectMarine)
  const showLabelsRef = useRef(true)
  const minimalModeRef = useRef(minimalMode)

  const [coordinates, setCoordinates] = useState(`${INITIAL_LONGITUDE.toFixed(2)}°, 20.00°`)
  const [reducedMotion] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  const [autoRotateEnabled, setAutoRotateEnabled] = useState(() => !reducedMotion)
  const [showTracks, setShowTracks] = useState(true)
  const [showGraticule, setShowGraticule] = useState(true)
  const [showStars, setShowStars] = useState(true)
  const [showDayNight, setShowDayNight] = useState(true)
  const [showBoundaries, setShowBoundaries] = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  const [showAtmosphere, setShowAtmosphere] = useState(true)
  const [projectedLabels, setProjectedLabels] = useState<ProjectedLabel[]>([])

  useEffect(() => {
    callbacksRef.current = { onSelection, onVesselSelection, onUnavailable }
  }, [onSelection, onVesselSelection, onUnavailable])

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
    }
    if (sceneRef.current && globeRef.current) {
      replaceMarkers(globeRef.current, markersRef, recordsRef.current)
      replaceWeatherVectors(globeRef.current, weatherGroupRef, weatherStations, weatherVisible)
    }
  }, [
    earthquakes,
    earthquakesVisible,
    liveVessels,
    ports,
    portsVisible,
    vesselsVisible,
    weatherStations,
    weatherVisible,
  ])

  useEffect(() => {
    tracksDataRef.current = { historyTracks, showTracks }
    if (globeRef.current) {
      replaceTracksAndCoverage(globeRef.current, tracksGroupRef, historyTracks, showTracks)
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
    const uMix = earthShaderRef.current?.uniforms.uDayNightMix
    if (uMix) uMix.value = showDayNight ? 1.0 : 0.0
    const uAtmoMix = atmosphereShaderRef.current?.uniforms.uDayNightMix
    if (uAtmoMix) uAtmoMix.value = showDayNight ? 1.0 : 0.0
  }, [showDayNight])

  useEffect(() => {
    if (!cameraTarget || !globeRef.current || !cameraRef.current || !controlsRef.current) return
    const globe = globeRef.current
    const dist = cameraTarget.distance ?? 2.35
    const localUnit = lonLatToVector(cameraTarget.longitude, cameraTarget.latitude, 1).normalize()
    const worldDir = localUnit.clone().applyEuler(globe.rotation).normalize()
    const targetPos = worldDir.multiplyScalar(dist)
    controlsRef.current.autoRotate = false
    desiredCameraPosRef.current = targetPos
    if (reducedMotion) {
      cameraRef.current.position.copy(targetPos)
      controlsRef.current.target.set(0, 0, 0)
      controlsRef.current.update()
      desiredCameraPosRef.current = null
    }
  }, [cameraTarget, reducedMotion])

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
    camera.position.set(0, 0.34, INITIAL_DISTANCE)
    cameraRef.current = camera

    const globe = new Group()
    globe.rotation.y = degreesToRadians(-INITIAL_LONGITUDE)
    scene.add(globe)
    globeRef.current = globe

    const fallbackTex = createFallbackEarthTexture()
    const sunDir = computeUtcSunDirection(new Date())

    // Physical-inspired Orbital Earth Shader:
    // 1. 4-tap Sobel relief bump normal perturbation from NASA Blue Marble albedo gradients
    // 2. Ocean vs landmass specular separation (sun-glint on oceans, matte relief on continents)
    // 3. Smooth Rayleigh sunset/twilight scattering along solar terminator + thin horizon scatter
    const earthShader = new ShaderMaterial({
      uniforms: {
        uEarthMap: { value: fallbackTex },
        uSunDir: { value: sunDir },
        uDayNightMix: { value: 1.0 },
        uTexelSize: { value: new Vector2(1 / 2048, 1 / 1024) },
      },
      vertexShader: `
        uniform vec3 uSunDir;
        varying vec2 vUv;
        varying vec3 vLocalNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying vec3 vWorldSunDir;
        void main() {
          vUv = uv;
          vLocalNormal = normalize(normal);
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - worldPos.xyz);
          vWorldSunDir = normalize(mat3(modelMatrix) * normalize(uSunDir));
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uEarthMap;
        uniform vec3 uSunDir;
        uniform float uDayNightMix;
        uniform vec2 uTexelSize;
        varying vec2 vUv;
        varying vec3 vLocalNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying vec3 vWorldSunDir;

        float luma(vec3 c) {
          return dot(c, vec3(0.299, 0.587, 0.114));
        }

        void main() {
          vec3 tex = texture2D(uEarthMap, vUv).rgb;

          // Detect ocean vs landmass from NASA Blue Marble chromaticity
          float blueDominance = tex.b - max(tex.r * 1.08, tex.g * 0.96);
          float darkWater = 1.0 - smoothstep(0.18, 0.44, luma(tex));
          float oceanMask = clamp(smoothstep(-0.02, 0.09, blueDominance) * 0.85 + darkWater * 0.25, 0.0, 1.0);
          float landMask = 1.0 - oceanMask;

          // 4-tap topographic relief gradient from surface texture luminance (mountain ridges, coastlines)
          float hL = luma(texture2D(uEarthMap, vUv + vec2(-uTexelSize.x * 1.4, 0.0)).rgb);
          float hR = luma(texture2D(uEarthMap, vUv + vec2(uTexelSize.x * 1.4, 0.0)).rgb);
          float hD = luma(texture2D(uEarthMap, vUv + vec2(0.0, -uTexelSize.y * 1.4)).rgb);
          float hU = luma(texture2D(uEarthMap, vUv + vec2(0.0, uTexelSize.y * 1.4)).rgb);

          vec3 N = normalize(vLocalNormal);
          vec3 upRef = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 T = normalize(cross(upRef, N));
          vec3 B = normalize(cross(N, T));

          // Apply strong tactile topographic relief to continents, calm micro-swell to oceans
          float reliefStrength = mix(0.22, 4.8, landMask);
          vec3 bumpedLocal = normalize(N + T * ((hL - hR) * reliefStrength) + B * ((hD - hU) * reliefStrength));

          vec3 sunLocal = normalize(uSunDir);
          float ndotlSmooth = dot(N, sunLocal);
          float ndotlRelief = dot(bumpedLocal, sunLocal);

          // In uniform daylight mode, lift lighting using camera-side soft orbital key light
          vec3 uniformSun = normalize(vec3(0.35, 0.45, 0.82));
          float dayDiffuse = mix(
            0.52 + 0.56 * max(dot(bumpedLocal, uniformSun), 0.0),
            max(ndotlRelief, 0.0),
            uDayNightMix
          );

          // Enrich Blue Marble color balance: deeper natural ocean + crisp warm terrain contrast
          vec3 oceanTint = mix(vec3(0.025, 0.085, 0.175), tex * vec3(0.76, 0.92, 1.14), 0.72);
          vec3 landTint = pow(max(tex, vec3(0.001)), vec3(0.94)) * vec3(1.08, 1.04, 0.96);
          vec3 albedo = mix(landTint, oceanTint, oceanMask);

          // Day hemisphere shading with subtle ridge relief contrast
          float ridgeAccent = clamp((ndotlRelief - ndotlSmooth) * 1.55, -0.25, 0.38) * landMask;
          vec3 dayColor = albedo * (0.28 + 0.94 * dayDiffuse + ridgeAccent);

          // Blinn-Phong solar specular glint exclusively over oceans
          vec3 worldSun = normalize(vWorldSunDir);
          vec3 activeWorldLight = normalize(mix(normalize(vViewDir + vec3(0.25, 0.3, 0.2)), worldSun, uDayNightMix));
          vec3 halfVec = normalize(activeWorldLight + normalize(vViewDir));
          float specBase = pow(max(dot(normalize(vWorldNormal), halfVec), 0.0), 42.0);
          float dayGate = mix(0.65, smoothstep(-0.08, 0.35, ndotlSmooth), uDayNightMix);
          dayColor += vec3(0.76, 0.88, 0.98) * specBase * oceanMask * dayGate * 0.48;

          // Night hemisphere: readable deep charcoal-indigo bathymetry (zero fabricated city dots)
          vec3 nightColor = albedo * vec3(0.18, 0.24, 0.34) + vec3(0.010, 0.017, 0.028);
          float dayFactor = mix(1.0, smoothstep(-0.18, 0.22, ndotlSmooth), uDayNightMix);
          vec3 surface = mix(nightColor, dayColor, dayFactor);

          // Warm physical Rayleigh sunset scattering strictly along solar terminator
          float twilight = exp(-pow((ndotlSmooth - 0.02) * 7.8, 2.0)) * uDayNightMix;
          surface += vec3(0.48, 0.24, 0.10) * twilight * 0.30;

          // Subtle physical Rayleigh surface horizon haze (modulated by sunlight, zero neon ring)
          float viewDot = max(dot(normalize(vWorldNormal), normalize(vViewDir)), 0.0);
          float fresnel = pow(1.0 - viewDot, 4.4);
          float sunLitLimb = mix(0.76, smoothstep(-0.28, 0.55, ndotlSmooth), uDayNightMix);
          vec3 scatterTint = mix(vec3(0.18, 0.40, 0.72), vec3(0.44, 0.72, 0.98), sunLitLimb);
          surface += scatterTint * fresnel * (0.12 + 0.30 * sunLitLimb);

          gl_FragColor = vec4(surface, 1.0);
        }
      `,
    })
    earthShaderRef.current = earthShader

    const earth = new Mesh(new SphereGeometry(EARTH_RADIUS, 128, 80), earthShader)
    earth.name = 'earth-surface'
    globe.add(earth)

    const textureLoader = new TextureLoader()
    textureLoader.load(
      '/assets/land_ocean_ice_2048.png',
      (texture) => {
        texture.colorSpace = SRGBColorSpace
        texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
        const earthMapUniform = earthShader.uniforms.uEarthMap
        if (earthMapUniform) earthMapUniform.value = texture
        earthShader.needsUpdate = true
        fallbackTex.dispose()
      },
      undefined,
      () => callbacksRef.current.onUnavailable(),
    )

    // Physically proportioned thin Rayleigh atmosphere limb (1.038x radius)
    // Smoothly vanishes to 0 alpha at outer silhouette so there is NEVER a hard ring edge.
    const atmosphereShader = new ShaderMaterial({
      transparent: true,
      side: BackSide,
      blending: AdditiveBlending,
      depthWrite: false,
      uniforms: {
        uSunWorldDir: { value: sunDir.clone().applyEuler(globe.rotation).normalize() },
        uDayNightMix: { value: 1.0 },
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
          // On BackSide, dot(-N, V) is 0 at outer silhouette edge and increases inward toward planet limb
          float edgeFade = max(dot(-normalize(vWorldNormal), normalize(vViewDir)), 0.0);
          float softBell = pow(edgeFade, 3.8) * 1.15;
          float sunLit = mix(0.75, smoothstep(-0.32, 0.55, dot(normalize(vWorldNormal), normalize(uSunWorldDir))), uDayNightMix);
          float dusk = exp(-pow(dot(normalize(vWorldNormal), normalize(uSunWorldDir)) * 4.2, 2.0)) * uDayNightMix;
          vec3 dayAtmo = vec3(0.32, 0.64, 0.96);
          vec3 duskAtmo = vec3(0.86, 0.48, 0.24);
          vec3 color = mix(dayAtmo, duskAtmo, dusk * 0.42);
          float alpha = clamp(softBell * (0.12 + 0.52 * sunLit), 0.0, 0.58);
          gl_FragColor = vec4(color, alpha);
        }
      `,
    })
    atmosphereShaderRef.current = atmosphereShader
    const atmosphere = new Mesh(new SphereGeometry(EARTH_RADIUS * 1.038, 96, 64), atmosphereShader)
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
    void loadBoundaries(globe, boundariesRef, boundaryController.signal)
    replaceMarkers(globe, markersRef, recordsRef.current)
    replaceWeatherVectors(
      globe,
      weatherGroupRef,
      recordsRef.current.weatherStations,
      recordsRef.current.weatherVisible,
    )
    replaceTracksAndCoverage(
      globe,
      tracksGroupRef,
      tracksDataRef.current.historyTracks,
      tracksDataRef.current.showTracks,
    )

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.055
    controls.enablePan = false
    controls.minDistance = 1.42
    controls.maxDistance = 5.2
    controls.autoRotate = !reducedMotion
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
      if (reducedMotion) return
      resumeRotationTimer = window.setTimeout(() => {
        if (!desiredCameraPosRef.current) {
          controls.autoRotate = true
          setAutoRotateEnabled(true)
        }
        resumeRotationTimer = undefined
      }, AUTO_ROTATION_RESUME_DELAY_MS)
    }
    controls.addEventListener('start', stopAutomaticMotion)
    controls.addEventListener('end', scheduleAutomaticMotion)

    const raycaster = new Raycaster()
    const pointer = new Vector2()
    const setPointer = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
    }
    const intersectSelectable = () => {
      const targets: Object3D[] = [
        ...(markersRef.current?.children ?? []),
        ...(weatherGroupRef.current?.children ?? []),
      ]
      return firstSelectable(raycaster.intersectObjects(targets, true))
    }
    const handlePointerMove = (event: PointerEvent) => {
      setPointer(event)
      const hitObj = intersectSelectable()
      renderer.domElement.style.cursor = hitObj
        ? 'pointer'
        : inspectMarineRef.current
          ? 'crosshair'
          : 'grab'
      const hit = raycaster.intersectObject(earth, false)[0]
      if (!hit) return
      const local = globe.worldToLocal(hit.point.clone()).normalize()
      const { longitude, latitude } = vectorToLonLat(local)
      setCoordinates(`${longitude.toFixed(2)}°, ${latitude.toFixed(2)}°`)
    }
    const handleClick = (event: PointerEvent) => {
      setPointer(event)
      const hitObj = intersectSelectable()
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
      if (!inspectMarineRef.current) return
      const hit = raycaster.intersectObject(earth, false)[0]
      if (!hit) return
      const { longitude, latitude } = vectorToLonLat(
        globe.worldToLocal(hit.point.clone()).normalize(),
      )
      callbacksRef.current.onSelection({ kind: 'coordinate', longitude, latitude })
    }
    renderer.domElement.addEventListener('pointermove', handlePointerMove)
    renderer.domElement.addEventListener('click', handleClick)

    const resizeObserver = new ResizeObserver(() => {
      const width = container.clientWidth
      const height = container.clientHeight
      if (width === 0 || height === 0) return
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      renderer.setSize(width, height, false)
    })
    resizeObserver.observe(container)

    let animationFrame = 0
    let frameCount = 0
    let hidden = document.hidden
    const onVisibilityChange = () => {
      hidden = document.hidden
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    const render = () => {
      animationFrame = window.requestAnimationFrame(render)
      if (hidden) return
      frameCount += 1

      if (desiredCameraPosRef.current) {
        camera.position.lerp(desiredCameraPosRef.current, 0.085)
        if (camera.position.distanceTo(desiredCameraPosRef.current) < 0.022) {
          camera.position.copy(desiredCameraPosRef.current)
          desiredCameraPosRef.current = null
        }
      }

      if (frameCount % 180 === 0 && earthShaderRef.current) {
        const nextSun = computeUtcSunDirection(new Date())
        const sunUniform = earthShaderRef.current.uniforms.uSunDir
        if (sunUniform) sunUniform.value = nextSun
        const atmoSun = atmosphereShaderRef.current?.uniforms.uSunWorldDir
        if (atmoSun) atmoSun.value = nextSun.clone().applyEuler(globe.rotation).normalize()
      }

      controls.update()
      renderer.render(scene, camera)

      if (showLabelsRef.current && frameCount % 8 === 0) {
        const width = container.clientWidth
        const height = container.clientHeight
        if (width > 0 && height > 0) {
          setProjectedLabels(
            projectLabels(globe, camera, width, height, recordsRef.current, minimalModeRef.current),
          )
        }
      }
    }
    render()
    onBoundsChange(GLOBAL_BOUNDS)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      boundaryController.abort()
      window.cancelAnimationFrame(animationFrame)
      resizeObserver.disconnect()
      renderer.domElement.removeEventListener('pointermove', handlePointerMove)
      renderer.domElement.removeEventListener('click', handleClick)
      controls.removeEventListener('start', stopAutomaticMotion)
      controls.removeEventListener('end', scheduleAutomaticMotion)
      if (resumeRotationTimer !== undefined) window.clearTimeout(resumeRotationTimer)
      controls.dispose()
      earthShader.dispose()
      atmosphereShader.dispose()
      disposeObject(scene)
      renderer.dispose()
      renderer.domElement.remove()
      sceneRef.current = null
      globeRef.current = null
      rendererRef.current = null
      cameraRef.current = null
      markersRef.current = null
      weatherGroupRef.current = null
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

  const resetView = () => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    const globe = globeRef.current
    if (!camera || !controls || !globe) return
    desiredCameraPosRef.current = null
    camera.position.set(0, 0.34, INITIAL_DISTANCE)
    globe.rotation.set(0, degreesToRadians(-INITIAL_LONGITUDE), 0)
    controls.target.set(0, 0, 0)
    controls.update()
    onFeedback?.('视角已还原至全球默认中心', 'default')
  }

  return (
    <div className={`globe-workspace ${minimalMode ? 'is-minimal' : ''}`}>
      <div className="globe-stage" ref={containerRef} />
      <div className="globe-vignette" aria-hidden="true" />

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
                if (item.selection) {
                  onSelection(item.selection)
                } else {
                  const globe = globeRef.current
                  if (globe) {
                    const worldDir = lonLatToVector(item.lon, item.lat, 1)
                      .normalize()
                      .applyEuler(globe.rotation)
                      .normalize()
                    desiredCameraPosRef.current = worldDir.multiplyScalar(2.15)
                    setAutoRotateEnabled(false)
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

      {/* Left floating pill controls (real maritime data layers, each with its own domain hue) */}
      <div className="globe-pill-column is-left" role="toolbar" aria-label="三维图层控制">
        {onTogglePorts && (
          <GlobePillButton
            icon={<Anchor size={14} />}
            label="港口"
            tone="cobalt"
            active={portsVisible}
            count={ports.length > 0 ? ports.length : undefined}
            onClick={onTogglePorts}
          />
        )}
        {onToggleEarthquakes && (
          <GlobePillButton
            icon={<Activity size={14} />}
            label="地震"
            tone="coral"
            active={earthquakesVisible}
            count={earthquakes.length > 0 ? earthquakes.length : undefined}
            onClick={onToggleEarthquakes}
          />
        )}
        {onToggleWeather && (
          <GlobePillButton
            icon={<Wind size={14} />}
            label="风场"
            tone="teal"
            active={weatherVisible}
            count={weatherStations.length > 0 ? weatherStations.length : undefined}
            onClick={onToggleWeather}
          />
        )}
        <GlobePillButton
          icon={<Route size={14} />}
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
            icon={<Ship size={14} />}
            label="实船"
            tone="emerald"
            active={vesselsVisible}
            count={liveVessels.length > 0 ? liveVessels.length : undefined}
            onClick={onToggleVessels}
          />
        )}
        <GlobePillButton
          icon={<Compass size={14} />}
          label="自转"
          active={!reducedMotion && autoRotateEnabled}
          disabled={reducedMotion}
          onClick={() => {
            const next = !autoRotateEnabled
            setAutoRotateEnabled(next)
            onFeedback?.(next ? '已恢复地球平滑自转' : '已暂停自转（可自由拖拽观察）')
          }}
        />
        <GlobePillButton
          icon={<Grid2x2 size={14} />}
          label="网格"
          active={showGraticule}
          onClick={() => {
            const next = !showGraticule
            setShowGraticule(next)
            onFeedback?.(next ? '已显示 WGS 84 经纬网' : '已隐藏经纬网')
          }}
        />
      </div>

      {/* Right floating pill controls (earth visuals & HUD mode) */}
      <div className="globe-pill-column is-right" role="toolbar" aria-label="三维视图控制">
        <GlobePillButton icon={<RotateCcw size={14} />} label="还原" onClick={resetView} />
        <GlobePillButton
          icon={<SunMoon size={14} />}
          label="昼夜"
          tone="amber"
          active={showDayNight}
          onClick={() => {
            const next = !showDayNight
            setShowDayNight(next)
            onFeedback?.(
              next ? '已开启 UTC 天文昼夜晨昏线 (MODEL DATA)' : '已切换为全昼地形浮雕光照',
            )
          }}
        />
        <GlobePillButton
          icon={<Globe2 size={14} />}
          label="边界"
          active={showBoundaries}
          onClick={() => {
            const next = !showBoundaries
            setShowBoundaries(next)
            onFeedback?.(next ? '已显示 Natural Earth 国界海岸线' : '已隐藏国界线')
          }}
        />
        <GlobePillButton
          icon={<Tag size={14} />}
          label="标注"
          active={showLabels}
          onClick={() => {
            const next = !showLabels
            setShowLabels(next)
            onFeedback?.(next ? '已开启三维热点悬浮标注' : '已隐藏悬浮标注')
          }}
        />
        <GlobePillButton
          icon={<Eye size={14} />}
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
          icon={<Sparkles size={14} />}
          label="星空"
          active={showStars}
          onClick={() => {
            const next = !showStars
            setShowStars(next)
            onFeedback?.(next ? '已显示深空星场' : '已隐藏星场背景')
          }}
        />
        {onToggleMinimalMode && (
          <GlobePillButton
            icon={<Minimize2 size={14} />}
            label="极简"
            tone="violet"
            active={minimalMode}
            onClick={onToggleMinimalMode}
          />
        )}
      </div>

      <div className="globe-bottom-strip">
        <div className="coordinate-readout" aria-live="polite">
          <MapPin size={12} aria-hidden="true" />
          <span>WGS 84</span>
          <strong>{coordinates}</strong>
        </div>
        <div className="globe-status-chips">
          {weatherVisible && weatherStations.length > 0 && (
            <span className="globe-chip is-weather">
              风场 {weatherStations.length} · MODEL DATA
            </span>
          )}
          {showDayNight && <span className="globe-chip is-amber">昼夜 · MODEL</span>}
          <span className="globe-chip">
            {reducedMotion ? '静态' : autoRotateEnabled ? '自转中' : '手动'}
          </span>
        </div>
        <div className="map-attribution">NASA · Open-Meteo · USGS</div>
      </div>
    </div>
  )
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

function replaceMarkers(
  globe: Group,
  markersRef: MutableRefObject<Group | null>,
  records: {
    ports: PortRecord[]
    earthquakes: EarthquakeRecord[]
    portsVisible: boolean
    earthquakesVisible: boolean
    vesselsVisible: boolean
    liveVessels: LiveAisPosition[]
  },
) {
  if (markersRef.current) {
    globe.remove(markersRef.current)
    disposeObject(markersRef.current)
    markersRef.current = null
  }
  const group = new Group()
  group.name = 'spatial-markers'

  const portGlow = createGlowTexture('#38bdf8')
  const quakeGlow = createGlowTexture('#f43f5e')
  const vesselGlow = createGlowTexture('#34d399')

  if (records.portsVisible) {
    for (const record of records.ports.slice(0, 120)) {
      if (record.longitude === null || record.latitude === null) continue
      group.add(
        createMarker(
          record.longitude,
          record.latitude,
          0x38bdf8,
          portGlow,
          { kind: 'port', record },
          0.01,
        ),
      )
    }
  }

  if (records.earthquakesVisible) {
    for (const record of records.earthquakes.slice(0, 100)) {
      const mag = record.magnitude ?? 2.0
      const radius = Math.min(0.028, Math.max(0.011, 0.008 + mag * 0.0032))
      const marker = createMarker(
        record.longitude,
        record.latitude,
        mag >= 4.5 ? 0xf43f5e : 0xfb7185,
        quakeGlow,
        { kind: 'earthquake', record },
        radius,
      )
      // Add subtle seismic epicenter ring for M >= 4.0 real earthquakes
      if (mag >= 4.0) {
        const ring = createTangentRing(
          record.longitude,
          record.latitude,
          0.022 + (mag - 3.5) * 0.01,
          0xf43f5e,
        )
        group.add(ring)
      }
      group.add(marker)
    }
  }

  if (records.vesselsVisible) {
    for (const vessel of records.liveVessels.slice(0, 120)) {
      const marker = new Group()
      marker.position.copy(lonLatToVector(vessel.longitude, vessel.latitude, EARTH_RADIUS * 1.016))
      marker.userData.vessel = vessel
      const dot = new Mesh(
        new SphereGeometry(0.009, 10, 8),
        new MeshBasicMaterial({ color: 0x34d399, toneMapped: false }),
      )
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
      halo.scale.setScalar(0.048)
      halo.userData.vessel = vessel
      marker.add(halo)
      group.add(marker)
    }
  }

  globe.add(group)
  markersRef.current = group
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

  for (const station of stations) {
    const speedKn = station.wind_speed_kn ?? 0
    const colorHex = windSpeedColorHex(speedKn)
    const selection: MapSelection = { kind: 'weather', station }

    // Anchor node at real maritime station coordinate
    const origin = lonLatToVector(station.longitude, station.latitude, EARTH_RADIUS * 1.019)
    const normal = origin.clone().normalize()
    const worldNorth = new Vector3(0, 1, 0)
    const east = new Vector3().crossVectors(worldNorth, normal).normalize()
    const north = new Vector3().crossVectors(normal, east).normalize()

    // Meteorological wind direction is "coming FROM"; arrow points toward flow direction (+180°)
    const flowDeg = ((station.wind_direction_deg ?? 0) + 180) % 360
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
      .multiplyScalar(EARTH_RADIUS * 1.02)
    const wingBase = origin
      .clone()
      .addScaledVector(dirVec, arrowLen * 0.7)
      .normalize()
      .multiplyScalar(EARTH_RADIUS * 1.02)
    const wingLeft = wingBase.clone().addScaledVector(perpVec, 0.017)
    const wingRight = wingBase.clone().addScaledVector(perpVec, -0.017)

    const lineMat = new LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.92 })
    const shaft = new Line(new BufferGeometry().setFromPoints([origin, tip]), lineMat)
    shaft.userData.selection = selection
    group.add(shaft)

    const head = new Line(new BufferGeometry().setFromPoints([wingLeft, tip, wingRight]), lineMat)
    head.userData.selection = selection
    group.add(head)

    // Interactive station pin
    const dot = new Mesh(
      new SphereGeometry(0.011, 10, 8),
      new MeshBasicMaterial({ color: colorHex, toneMapped: false }),
    )
    dot.position.copy(origin)
    dot.userData.selection = selection
    group.add(dot)

    const halo = new Sprite(
      new SpriteMaterial({ map: tealGlow, transparent: true, depthWrite: false, opacity: 0.52 }),
    )
    halo.position.copy(origin)
    halo.scale.setScalar(0.056)
    halo.userData.selection = selection
    group.add(halo)
  }

  globe.add(group)
  weatherGroupRef.current = group
}

function createTangentRing(lon: number, lat: number, radius: number, colorHex: number) {
  const center = lonLatToVector(lon, lat, EARTH_RADIUS * 1.015)
  const normal = center.clone().normalize()
  const ref = Math.abs(normal.y) < 0.95 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
  const u = new Vector3().crossVectors(ref, normal).normalize()
  const v = new Vector3().crossVectors(normal, u).normalize()
  const pts: Vector3[] = []
  for (let i = 0; i <= 28; i += 1) {
    const a = (i / 28) * Math.PI * 2
    pts.push(
      center
        .clone()
        .addScaledVector(u, Math.cos(a) * radius)
        .addScaledVector(v, Math.sin(a) * radius)
        .normalize()
        .multiplyScalar(EARTH_RADIUS * 1.015),
    )
  }
  return new Line(
    new BufferGeometry().setFromPoints(pts),
    new LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.62 }),
  )
}

function windSpeedColorHex(speedKn: number): number {
  if (speedKn >= 28) return 0xf43f5e
  if (speedKn >= 18) return 0xf59e0b
  if (speedKn >= 10) return 0x38bdf8
  return 0x2dd4bf
}

function replaceTracksAndCoverage(
  globe: Group,
  tracksGroupRef: MutableRefObject<Group | null>,
  tracks: VesselTrack[],
  visible: boolean,
) {
  if (tracksGroupRef.current) {
    globe.remove(tracksGroupRef.current)
    disposeObject(tracksGroupRef.current)
    tracksGroupRef.current = null
  }
  const group = new Group()
  group.name = 'tracks-and-coverage'
  group.visible = visible

  for (const zone of COVERAGE_ZONES) {
    const ringPoints = [
      lonLatToVector(zone.west, zone.south, EARTH_RADIUS * 1.007),
      lonLatToVector(zone.east, zone.south, EARTH_RADIUS * 1.007),
      lonLatToVector(zone.east, zone.north, EARTH_RADIUS * 1.007),
      lonLatToVector(zone.west, zone.north, EARTH_RADIUS * 1.007),
      lonLatToVector(zone.west, zone.south, EARTH_RADIUS * 1.007),
    ]
    const line = new Line(
      new BufferGeometry().setFromPoints(ringPoints),
      new LineBasicMaterial({ color: zone.color, transparent: true, opacity: 0.88 }),
    )
    group.add(line)
  }

  // Real segmented MarineCadastre historical vessel tracks (never interpolated over gaps)
  const trackMaterial = new LineBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.86,
  })
  for (const track of tracks.slice(0, 24)) {
    for (const segment of track.segments) {
      if (segment.length < 2) continue
      const pts = segment.map((p) => lonLatToVector(p.longitude, p.latitude, EARTH_RADIUS * 1.01))
      group.add(new Line(new BufferGeometry().setFromPoints(pts), trackMaterial))
    }
  }

  globe.add(group)
  tracksGroupRef.current = group
}

function createGraticuleAndOrbitRing() {
  const group = new Group()
  group.name = 'graticule'
  const gridMat = new LineBasicMaterial({
    color: 0x94a3b8,
    transparent: true,
    opacity: 0.12,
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
        opacity: 0.16,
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
    portsVisible: boolean
    earthquakesVisible: boolean
    weatherVisible: boolean
  },
  minimalMode: boolean,
): ProjectedLabel[] {
  const candidates: Array<{
    id: string
    text: string
    subtext: string
    tone: 'coverage' | 'port' | 'earthquake' | 'weather'
    lon: number
    lat: number
    selection?: MapSelection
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

  // Keep callouts inside the unobstructed center globe viewport between side HUD rails + pill columns
  const safeLeft = minimalMode ? 110 : Math.min(width * 0.34, 420)
  const safeRight = minimalMode ? width - 170 : Math.max(width * 0.62, width - 510)

  for (const item of candidates) {
    const local = lonLatToVector(item.lon, item.lat, EARTH_RADIUS * 1.032)
    const world = local.clone().applyMatrix4(globe.matrixWorld)
    const facing = world.clone().normalize().dot(cameraDir)
    if (facing < 0.34) continue
    const projected = world.project(camera)
    if (projected.z > 1) continue
    const x = (projected.x * 0.5 + 0.5) * width
    const y = (-projected.y * 0.5 + 0.5) * height
    if (x < safeLeft || x > safeRight || y < 56 || y > height - 72) continue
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

function createFallbackEarthTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 4
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#0c1f36'
    ctx.fillRect(0, 0, 4, 4)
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
  signal: AbortSignal,
) {
  try {
    const response = await fetch('/assets/ne_110m_admin_0_countries.geojson', { signal })
    if (!response.ok) return
    const collection = (await response.json()) as BoundaryCollection
    if (signal.aborted) return
    const material = new LineBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    })
    const boundaries = new Group()
    boundaries.name = 'country-boundaries'
    for (const feature of collection.features ?? []) {
      for (const ring of geometryRings(feature.geometry?.type, feature.geometry?.coordinates)) {
        const points = ring.flatMap((coordinate) => {
          const longitude = coordinate[0]
          const latitude = coordinate[1]
          return longitude === undefined || latitude === undefined
            ? []
            : [lonLatToVector(longitude, latitude, EARTH_RADIUS * 1.002)]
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
  return {
    longitude: radiansToDegrees(Math.atan2(vector.x, vector.z)),
    latitude: radiansToDegrees(Math.asin(vector.y)),
  }
}

function firstSelectable(intersections: Array<{ object: Object3D }>) {
  return intersections.find(({ object }) => object.userData.selection || object.userData.vessel)
    ?.object
}

function disposeObject(object: Object3D) {
  object.traverse((child) => {
    const disposable = child as Object3D & {
      geometry?: BufferGeometry
      material?: Material | Material[]
    }
    disposable.geometry?.dispose()
    if (disposable.material) {
      const materials = Array.isArray(disposable.material)
        ? disposable.material
        : [disposable.material]
      for (const material of materials) {
        const texture = (material as Material & { map?: Texture | null }).map
        texture?.dispose()
        material.dispose()
      }
    }
  })
}

function degreesToRadians(value: number) {
  return (value * Math.PI) / 180
}

function radiansToDegrees(value: number) {
  return (value * 180) / Math.PI
}
