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
  Sparkles,
  SunMoon,
  Tag,
  Waves,
} from 'lucide-react'
import {
  AdditiveBlending,
  AmbientLight,
  BackSide,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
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
import type { EarthquakeRecord, PortRecord, ViewportBounds } from '../api/spatial'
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
  portsVisible: boolean
  earthquakesVisible: boolean
  inspectMarine: boolean
  onBoundsChange: (bounds: ViewportBounds) => void
  onSelection: (selection: MapSelection) => void
  onUnavailable: () => void
  onTogglePorts?: () => void
  onToggleEarthquakes?: () => void
  onToggleInspectMarine?: () => void
  minimalMode?: boolean
  onToggleMinimalMode?: () => void
  historyTracks?: VesselTrack[]
  liveVessels?: LiveAisPosition[]
  cameraTarget?: CameraTarget | null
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
  tone: 'coverage' | 'port' | 'earthquake'
  x: number
  y: number
}

const EARTH_RADIUS = 1
const INITIAL_LONGITUDE = 105
const INITIAL_DISTANCE = 3.55
const PRESENTATION_ROTATION_SPEED = 0.45
const AUTO_ROTATION_RESUME_DELAY_MS = 5_000
const GLOBAL_BOUNDS: ViewportBounds = { west: -180, south: -85, east: 180, north: 85 }

const COVERAGE_ZONES = [
  {
    id: 'cov-finland',
    name: '芬兰湾',
    subtext: 'Live AIS 试点',
    west: 23.5,
    south: 59.5,
    east: 26.5,
    north: 60.5,
    color: 0x70d5b7,
  },
  {
    id: 'cov-us-gulf',
    name: '美国墨西哥湾',
    subtext: '历史 AIS 归档',
    west: -91.0,
    south: 28.0,
    east: -89.0,
    north: 30.0,
    color: 0xb6a6eb,
  },
] as const

export function GlobeWorkspace({
  ports,
  earthquakes,
  portsVisible,
  earthquakesVisible,
  inspectMarine,
  onBoundsChange,
  onSelection,
  onUnavailable,
  onTogglePorts,
  onToggleEarthquakes,
  onToggleInspectMarine,
  minimalMode = false,
  onToggleMinimalMode,
  historyTracks = [],
  liveVessels = [],
  cameraTarget = null,
}: GlobeWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<Scene | null>(null)
  const globeRef = useRef<Group | null>(null)
  const rendererRef = useRef<WebGLRenderer | null>(null)
  const cameraRef = useRef<PerspectiveCamera | null>(null)
  const markersRef = useRef<Group | null>(null)
  const tracksGroupRef = useRef<Group | null>(null)
  const graticuleRef = useRef<Group | null>(null)
  const boundariesRef = useRef<Group | null>(null)
  const atmosphereRef = useRef<Mesh | null>(null)
  const starsRef = useRef<Points | null>(null)
  const earthMeshRef = useRef<Mesh | null>(null)
  const dayNightMaterialRef = useRef<ShaderMaterial | null>(null)
  const phongMaterialRef = useRef<MeshPhongMaterial | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)
  const desiredCameraPosRef = useRef<Vector3 | null>(null)
  const callbacksRef = useRef({ onSelection, onUnavailable })
  const recordsRef = useRef({
    ports,
    earthquakes,
    portsVisible,
    earthquakesVisible,
    liveVessels,
  })
  const tracksDataRef = useRef({ historyTracks, showTracks: true })
  const inspectMarineRef = useRef(inspectMarine)
  const showLabelsRef = useRef(true)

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
    callbacksRef.current = { onSelection, onUnavailable }
  }, [onSelection, onUnavailable])

  useEffect(() => {
    recordsRef.current = { ports, earthquakes, portsVisible, earthquakesVisible, liveVessels }
    if (sceneRef.current && globeRef.current) {
      replaceMarkers(globeRef.current, markersRef, recordsRef.current)
    }
  }, [earthquakes, earthquakesVisible, liveVessels, ports, portsVisible])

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
    const earth = earthMeshRef.current
    if (!earth) return
    if (showDayNight && dayNightMaterialRef.current) {
      earth.material = dayNightMaterialRef.current
    } else if (phongMaterialRef.current) {
      earth.material = phongMaterialRef.current
    }
  }, [showDayNight])

  useEffect(() => {
    if (!cameraTarget || !globeRef.current || !cameraRef.current || !controlsRef.current) return
    const globe = globeRef.current
    const dist = cameraTarget.distance ?? 2.45
    const localUnit = lonLatToVector(cameraTarget.longitude, cameraTarget.latitude, 1).normalize()
    const worldDir = localUnit.clone().applyEuler(globe.rotation).normalize()
    const targetPos = worldDir.multiplyScalar(dist)
    controlsRef.current.autoRotate = false
    setAutoRotateEnabled(false)
    if (reducedMotion) {
      cameraRef.current.position.copy(targetPos)
      controlsRef.current.target.set(0, 0, 0)
      controlsRef.current.update()
      desiredCameraPosRef.current = null
    } else {
      desiredCameraPosRef.current = targetPos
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

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    renderer.setSize(container.clientWidth, container.clientHeight, false)
    renderer.outputColorSpace = SRGBColorSpace
    renderer.domElement.className = 'globe-canvas'
    renderer.domElement.setAttribute('aria-label', 'OceanScope 交互式三维地球')
    container.append(renderer.domElement)
    rendererRef.current = renderer

    const scene = new Scene()
    sceneRef.current = scene
    const camera = new PerspectiveCamera(
      37,
      Math.max(container.clientWidth, 1) / Math.max(container.clientHeight, 1),
      0.01,
      100,
    )
    camera.position.set(0, 0.32, INITIAL_DISTANCE)
    cameraRef.current = camera

    const globe = new Group()
    globe.rotation.y = degreesToRadians(-INITIAL_LONGITUDE)
    scene.add(globe)
    globeRef.current = globe

    scene.add(new AmbientLight(0x88b4d0, 1.15))
    const keyLight = new DirectionalLight(0xe4f6ff, 2.4)
    keyLight.position.set(-2.5, 1.8, 3.5)
    scene.add(keyLight)
    const rimLight = new DirectionalLight(0x2d7dff, 1.65)
    rimLight.position.set(3, -1, -2)
    scene.add(rimLight)

    const fallbackTex = createFallbackEarthTexture()
    const phongMaterial = new MeshPhongMaterial({
      color: 0xffffff,
      map: fallbackTex,
      emissive: new Color(0x030b14),
      emissiveIntensity: 0.22,
      shininess: 10,
      specular: new Color(0x16415c),
    })
    phongMaterialRef.current = phongMaterial

    const sunDir = computeUtcSunDirection(new Date())
    const dayNightMaterial = new ShaderMaterial({
      uniforms: {
        uEarthMap: { value: fallbackTex },
        uSunDir: { value: sunDir },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vLocalNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vLocalNormal = normalize(normal);
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uEarthMap;
        uniform vec3 uSunDir;
        varying vec2 vUv;
        varying vec3 vLocalNormal;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vec3 tex = texture2D(uEarthMap, vUv).rgb;
          float ndotl = dot(normalize(vLocalNormal), normalize(uSunDir));
          float dayFactor = smoothstep(-0.16, 0.24, ndotl);
          float twilight = exp(-pow(ndotl * 7.5, 2.0));
          vec3 dayColor = tex * (0.86 + 0.28 * max(ndotl, 0.0));
          // Keep night hemisphere softly readable in dark maritime navy so coastlines stay legible.
          vec3 nightColor = tex * vec3(0.24, 0.34, 0.48) + vec3(0.012, 0.028, 0.052);
          vec3 base = mix(nightColor, dayColor, dayFactor);
          base += vec3(0.18, 0.24, 0.30) * twilight * 0.22;
          // Restrained Fresnel atmospheric rim on limb
          float rim = pow(1.0 - max(dot(normalize(vWorldNormal), normalize(vViewDir)), 0.0), 3.4);
          base += vec3(0.16, 0.56, 0.88) * rim * 0.42;
          gl_FragColor = vec4(base, 1.0);
        }
      `,
    })
    dayNightMaterialRef.current = dayNightMaterial

    const earth = new Mesh(new SphereGeometry(EARTH_RADIUS, 96, 64), dayNightMaterial)
    earth.name = 'earth-surface'
    globe.add(earth)
    earthMeshRef.current = earth

    const textureLoader = new TextureLoader()
    textureLoader.load(
      '/assets/land_ocean_ice_2048.png',
      (texture) => {
        texture.colorSpace = SRGBColorSpace
        phongMaterial.map = texture
        phongMaterial.needsUpdate = true
        const earthMapUniform = dayNightMaterial.uniforms.uEarthMap
        if (earthMapUniform) earthMapUniform.value = texture
        dayNightMaterial.needsUpdate = true
        fallbackTex.dispose()
      },
      undefined,
      () => callbacksRef.current.onUnavailable(),
    )

    const atmosphere = new Mesh(
      new SphereGeometry(EARTH_RADIUS * 1.1, 64, 48),
      new ShaderMaterial({
        transparent: true,
        side: BackSide,
        blending: AdditiveBlending,
        depthWrite: false,
        uniforms: {
          glowColor: { value: new Color(0x47bfff) },
          intensity: { value: 0.72 },
        },
        vertexShader: `
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            vec4 worldPosition = modelMatrix * vec4(position, 1.0);
            vNormal = normalize(mat3(modelMatrix) * normal);
            vView = normalize(cameraPosition - worldPosition.xyz);
            gl_Position = projectionMatrix * viewMatrix * worldPosition;
          }
        `,
        fragmentShader: `
          uniform vec3 glowColor;
          uniform float intensity;
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            float rim = pow(1.0 - abs(dot(vNormal, vView)), 3.2);
            gl_FragColor = vec4(glowColor, rim * intensity);
          }
        `,
      }),
    )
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
    controls.minDistance = 1.48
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
    const handlePointerMove = (event: PointerEvent) => {
      setPointer(event)
      const marker = firstSelectable(
        raycaster.intersectObjects(markersRef.current?.children ?? [], true),
      )
      renderer.domElement.style.cursor = marker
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
      const marker = firstSelectable(
        raycaster.intersectObjects(markersRef.current?.children ?? [], true),
      )
      const selection = marker?.userData.selection as MapSelection | undefined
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
        camera.position.lerp(desiredCameraPosRef.current, 0.08)
        if (camera.position.distanceTo(desiredCameraPosRef.current) < 0.025) {
          camera.position.copy(desiredCameraPosRef.current)
          desiredCameraPosRef.current = null
        }
      }

      if (frameCount % 180 === 0 && dayNightMaterialRef.current) {
        const sunUniform = dayNightMaterialRef.current.uniforms.uSunDir
        if (sunUniform) sunUniform.value = computeUtcSunDirection(new Date())
      }

      controls.update()
      renderer.render(scene, camera)

      if (showLabelsRef.current && frameCount % 8 === 0) {
        const width = container.clientWidth
        const height = container.clientHeight
        if (width > 0 && height > 0) {
          setProjectedLabels(projectLabels(globe, camera, width, height, recordsRef.current))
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
      dayNightMaterial.dispose()
      phongMaterial.dispose()
      disposeObject(scene)
      renderer.dispose()
      renderer.domElement.remove()
      sceneRef.current = null
      globeRef.current = null
      rendererRef.current = null
      cameraRef.current = null
      markersRef.current = null
      tracksGroupRef.current = null
      graticuleRef.current = null
      boundariesRef.current = null
      atmosphereRef.current = null
      starsRef.current = null
      earthMeshRef.current = null
      dayNightMaterialRef.current = null
      phongMaterialRef.current = null
      controlsRef.current = null
    }
  }, [onBoundsChange, reducedMotion])

  const resetView = () => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    const globe = globeRef.current
    if (!camera || !controls || !globe) return
    desiredCameraPosRef.current = null
    camera.position.set(0, 0.32, INITIAL_DISTANCE)
    globe.rotation.set(0, degreesToRadians(-INITIAL_LONGITUDE), 0)
    controls.target.set(0, 0, 0)
    controls.update()
  }

  return (
    <div className={`globe-workspace ${minimalMode ? 'is-minimal' : ''}`}>
      <div className="globe-stage" ref={containerRef} />
      <div className="globe-vignette" aria-hidden="true" />

      {/* Projected non-overlapping 3D callout tags */}
      {showLabels && projectedLabels.length > 0 && (
        <div className="globe-labels-layer" aria-hidden="true">
          {projectedLabels.map((item) => (
            <div
              key={item.id}
              className={`globe-callout is-${item.tone}`}
              style={{ transform: `translate3d(${item.x}px, ${item.y}px, 0)` }}
            >
              <strong>{item.text}</strong>
              <span>{item.subtext}</span>
            </div>
          ))}
        </div>
      )}

      {/* Left floating pill controls (maritime data & globe display) */}
      <div className="globe-pill-column is-left" role="toolbar" aria-label="三维图层控制">
        {onTogglePorts && (
          <GlobePillButton
            icon={<Anchor size={14} />}
            label="港口"
            active={portsVisible}
            onClick={onTogglePorts}
          />
        )}
        {onToggleEarthquakes && (
          <GlobePillButton
            icon={<Activity size={14} />}
            label="地震"
            active={earthquakesVisible}
            onClick={onToggleEarthquakes}
          />
        )}
        <GlobePillButton
          icon={<Route size={14} />}
          label="轨迹"
          active={showTracks}
          onClick={() => setShowTracks((v) => !v)}
        />
        {onToggleInspectMarine && (
          <GlobePillButton
            icon={<Waves size={14} />}
            label="海况"
            active={inspectMarine}
            onClick={onToggleInspectMarine}
          />
        )}
        <GlobePillButton
          icon={<Compass size={14} />}
          label="自转"
          active={!reducedMotion && autoRotateEnabled}
          disabled={reducedMotion}
          onClick={() => setAutoRotateEnabled((v) => !v)}
        />
        <GlobePillButton
          icon={<Grid2x2 size={14} />}
          label="网格"
          active={showGraticule}
          onClick={() => setShowGraticule((v) => !v)}
        />
        <GlobePillButton
          icon={<Sparkles size={14} />}
          label="星空"
          active={showStars}
          onClick={() => setShowStars((v) => !v)}
        />
      </div>

      {/* Right floating pill controls (globe aesthetics & HUD mode) */}
      <div className="globe-pill-column is-right" role="toolbar" aria-label="三维视图控制">
        <GlobePillButton icon={<RotateCcw size={14} />} label="还原" onClick={resetView} />
        <GlobePillButton
          icon={<SunMoon size={14} />}
          label="昼夜"
          active={showDayNight}
          onClick={() => setShowDayNight((v) => !v)}
        />
        <GlobePillButton
          icon={<Globe2 size={14} />}
          label="边界"
          active={showBoundaries}
          onClick={() => setShowBoundaries((v) => !v)}
        />
        <GlobePillButton
          icon={<Tag size={14} />}
          label="标注"
          active={showLabels}
          onClick={() => setShowLabels((v) => !v)}
        />
        <GlobePillButton
          icon={<Eye size={14} />}
          label="光晕"
          active={showAtmosphere}
          onClick={() => setShowAtmosphere((v) => !v)}
        />
        {onToggleMinimalMode && (
          <GlobePillButton
            icon={<Minimize2 size={14} />}
            label="极简"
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
          {showDayNight && <span className="globe-chip">昼夜光照 · MODEL DATA</span>}
          <span className="globe-chip">
            {reducedMotion ? '静态视图 · 减少动态' : autoRotateEnabled ? '地球自转中' : '手动观察'}
          </span>
        </div>
        <div className="map-attribution">NASA Earth Observatory · Natural Earth · WGS 84</div>
      </div>
    </div>
  )
}

function GlobePillButton({
  icon,
  label,
  active = false,
  disabled = false,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  active?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={`globe-pill-btn ${active ? 'is-active' : ''}`}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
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
  const portGlow = createGlowTexture('#76d6dc')
  const quakeGlow = createGlowTexture('#ff7b68')
  const vesselGlow = createGlowTexture('#70d5b7')

  if (records.portsVisible) {
    for (const record of records.ports.slice(0, 120)) {
      if (record.longitude === null || record.latitude === null) continue
      group.add(
        createMarker(
          record.longitude,
          record.latitude,
          0x76d6dc,
          portGlow,
          { kind: 'port', record },
          0.011,
        ),
      )
    }
  }

  if (records.earthquakesVisible) {
    for (const record of records.earthquakes.slice(0, 80)) {
      const mag = record.magnitude ?? 2.5
      const radius = Math.min(0.028, Math.max(0.012, 0.008 + mag * 0.003))
      group.add(
        createMarker(
          record.longitude,
          record.latitude,
          0xff7b68,
          quakeGlow,
          { kind: 'earthquake', record },
          radius,
        ),
      )
    }
  }

  for (const vessel of records.liveVessels.slice(0, 120)) {
    const marker = new Group()
    marker.position.copy(lonLatToVector(vessel.longitude, vessel.latitude, EARTH_RADIUS * 1.016))
    const dot = new Mesh(
      new SphereGeometry(0.009, 10, 8),
      new MeshBasicMaterial({ color: 0x70d5b7, toneMapped: false }),
    )
    marker.add(dot)
    const halo = new Sprite(
      new SpriteMaterial({ map: vesselGlow, transparent: true, depthWrite: false, opacity: 0.72 }),
    )
    halo.scale.setScalar(0.052)
    marker.add(halo)
    group.add(marker)
  }

  globe.add(group)
  markersRef.current = group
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

  // Real coverage bounding outlines on sphere
  for (const zone of COVERAGE_ZONES) {
    const ringPoints = [
      lonLatToVector(zone.west, zone.south, EARTH_RADIUS * 1.006),
      lonLatToVector(zone.east, zone.south, EARTH_RADIUS * 1.006),
      lonLatToVector(zone.east, zone.north, EARTH_RADIUS * 1.006),
      lonLatToVector(zone.west, zone.north, EARTH_RADIUS * 1.006),
      lonLatToVector(zone.west, zone.south, EARTH_RADIUS * 1.006),
    ]
    const line = new Line(
      new BufferGeometry().setFromPoints(ringPoints),
      new LineBasicMaterial({ color: zone.color, transparent: true, opacity: 0.85 }),
    )
    group.add(line)
  }

  // Real segmented MarineCadastre historical vessel tracks (never interpolated over gaps)
  const trackMaterial = new LineBasicMaterial({
    color: 0xe6b86b,
    transparent: true,
    opacity: 0.78,
  })
  for (const track of tracks.slice(0, 20)) {
    for (const segment of track.segments) {
      if (segment.length < 2) continue
      const pts = segment.map((p) => lonLatToVector(p.longitude, p.latitude, EARTH_RADIUS * 1.008))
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
    color: 0x4ca6c8,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  })
  // Parallels every 30 deg
  for (const lat of [-60, -30, 0, 30, 60]) {
    const pts: Vector3[] = []
    for (let lon = -180; lon <= 180; lon += 6) {
      pts.push(lonLatToVector(lon, lat, EARTH_RADIUS * 1.003))
    }
    group.add(new Line(new BufferGeometry().setFromPoints(pts), gridMat))
  }
  // Meridians every 30 deg
  for (let lon = -180; lon < 180; lon += 30) {
    const pts: Vector3[] = []
    for (let lat = -84; lat <= 84; lat += 6) {
      pts.push(lonLatToVector(lon, lat, EARTH_RADIUS * 1.003))
    }
    group.add(new Line(new BufferGeometry().setFromPoints(pts), gridMat))
  }
  // Subtle tilted equatorial measurement ring (echoes reference orbital ring cleanly)
  const orbitPts: Vector3[] = []
  for (let deg = 0; deg <= 360; deg += 4) {
    const rad = degreesToRadians(deg)
    orbitPts.push(new Vector3(Math.cos(rad) * 1.24, Math.sin(rad) * 0.14, Math.sin(rad) * 1.24))
  }
  group.add(
    new Line(
      new BufferGeometry().setFromPoints(orbitPts),
      new LineBasicMaterial({
        color: 0x56b9df,
        transparent: true,
        opacity: 0.24,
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
    portsVisible: boolean
    earthquakesVisible: boolean
  },
): ProjectedLabel[] {
  const candidates: Array<{
    id: string
    text: string
    subtext: string
    tone: 'coverage' | 'port' | 'earthquake'
    lon: number
    lat: number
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
      .slice(0, 3)
    for (const eq of strongest) {
      candidates.push({
        id: `eq-${eq.id}`,
        text: `M${eq.magnitude?.toFixed(1)}`,
        subtext: (eq.place ?? eq.event_id).slice(0, 18),
        tone: 'earthquake',
        lon: eq.longitude,
        lat: eq.latitude,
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
      })
    }
  }

  const placed: ProjectedLabel[] = []
  const cameraDir = camera.position.clone().normalize()
  globe.updateMatrixWorld()

  for (const item of candidates) {
    const local = lonLatToVector(item.lon, item.lat, EARTH_RADIUS * 1.03)
    const world = local.clone().applyMatrix4(globe.matrixWorld)
    const facing = world.clone().normalize().dot(cameraDir)
    if (facing < 0.28) continue
    const projected = world.project(camera)
    if (projected.z > 1) continue
    const x = (projected.x * 0.5 + 0.5) * width
    const y = (-projected.y * 0.5 + 0.5) * height
    if (x < 96 || x > width - 96 || y < 36 || y > height - 56) continue
    // Simple non-overlap collision avoidance
    const overlaps = placed.some((p) => Math.abs(p.x - x) < 105 && Math.abs(p.y - y) < 34)
    if (overlaps) continue
    placed.push({ id: item.id, text: item.text, subtext: item.subtext, tone: item.tone, x, y })
    if (placed.length >= 7) break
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
    ctx.fillStyle = '#0d2a42'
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
    new SpriteMaterial({ map: glowTexture, transparent: true, depthWrite: false, opacity: 0.72 }),
  )
  halo.scale.setScalar(radius * 6.0)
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
    gradient.addColorStop(0.18, color)
    gradient.addColorStop(0.45, `${color}88`)
    gradient.addColorStop(1, `${color}00`)
    context.fillStyle = gradient
    context.fillRect(0, 0, 64, 64)
  }
  return new CanvasTexture(canvas)
}

function createStars() {
  const positions: number[] = []
  for (let index = 0; index < 800; index += 1) {
    const y = 1 - (index / 799) * 2
    const radius = Math.sqrt(1 - y * y)
    const angle = index * 2.399963229728653
    const distance = 7.5 + ((index * 37) % 100) / 40
    positions.push(
      Math.cos(angle) * radius * distance,
      y * distance,
      Math.sin(angle) * radius * distance,
    )
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  const material = new PointsMaterial({
    color: 0x89bad6,
    size: 0.017,
    transparent: true,
    opacity: 0.62,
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
      color: 0x7fd4e6,
      transparent: true,
      opacity: 0.28,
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
  return intersections.find(({ object }) => object.userData.selection)?.object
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
