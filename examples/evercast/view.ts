import type { Observation } from './presentation'
import { brushes, finish } from './light'
import { enchant } from './enchant'
import { garden } from './garden'
import * as T from 'three'
import { MeshoptSimplifier } from 'meshoptimizer/simplifier'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { clamp } from './flight'
import { position, sizeFor, troupe } from './mages'
import { enamel } from './sculpt'
import { loadArt, temple } from './temple'
import { champion, type Battle, type Fighter } from './battle'

export async function viewport(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
  })
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(35, 1, 0.2, 180)
  const [maps] = await Promise.all([loadArt(), MeshoptSimplifier.ready])
  const paint = enamel(0.012)
  renderer.outputColorSpace = T.SRGBColorSpace
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.065
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const pmrem = new T.PMREMGenerator(renderer)
  const studio = new RoomEnvironment()
  const probe = pmrem.fromScene(studio, 0.04)
  scene.environment = probe.texture
  scene.environmentIntensity = 0.23
  studio.dispose()
  pmrem.dispose()
  scene.background = new T.Color('#7082b4')
  const mist = (scene.fog = new T.Fog('#35467c', 27, 80))
  const key = new T.DirectionalLight(0xc3d5ff, 1.73)
  key.position.set(-9, 17, -8)
  key.castShadow = true
  Object.assign(key.shadow.camera, { left: -16, right: 16, top: 15, bottom: -15, near: 0.5, far: 47 })
  key.shadow.camera.updateProjectionMatrix()
  key.shadow.bias = -0.00032
  key.shadow.normalBias = 0.018
  key.shadow.radius = 2
  const edge = new T.DirectionalLight(0x839eff, 0.97)
  edge.position.set(3, 7, -10)
  const fill = new T.HemisphereLight(0xa7bcff, 0x9d669e, 0.78)
  scene.add(key, edge, fill)
  const set = temple(scene, maps, paint)
  const leaves = garden(scene, paint)
  const pose = troupe(scene)
  const b = brushes(scene),
    magic = enchant(b, set.lights),
    pipeline = finish(renderer)
  let post = true
  const target = new T.Vector3()
  let width = 0,
    height = 0,
    compact = false
  let yaw = 0,
    pitch = 0,
    zoom = 1,
    manual = false,
    pan = 0,
    lift = 0
  let dirty = true
  const point = new T.Vector3()
  let travel = 0,
    closeRange = 0,
    closeAngle = 0,
    lastFight: Battle | undefined
  const needsRender = () => dirty || canvas.clientWidth !== width || canvas.clientHeight !== height
  function reset() {
    yaw = 0
    pitch = 0
    zoom = 1
    pan = 0
    lift = 0
    manual = false
    dirty = true
  }
  function takeCamera() {
    // Picking up the moving spectator camera keeps the current viewpoint.
    if (!manual) {
      yaw += pan
      pitch += lift
      pan = 0
      lift = 0
    }
    manual = true
    dirty = true
  }
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h || (width === w && height === h)) return
    width = w
    height = h
    compact = w < 760 || h < 580
    camera.aspect = w / h
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, compact ? 1.35 : 1.7))
    renderer.setSize(width, height, false)
    const pixels = compact ? 1024 : 2048
    if (key.shadow.mapSize.x !== pixels) {
      key.shadow.map?.dispose()
      key.shadow.map = null
      key.shadow.mapSize.set(pixels, pixels)
    }
    camera.updateProjectionMatrix()
  }
  // The guardian's eclipse and the intervening dawns use the same scene
  // geometry. Change key, horizon and rim together on a round boundary.
  const skies = [
    { sky: 0x746da8, key: 0xc3d5ff, edge: 0x839eff, fill: 0xa7bcff, fog: 0x35467c },
    { sky: 0xd486a5, key: 0xffd3b7, edge: 0xfda2ec, fill: 0xc1baff, fog: 0x7f4b7b },
    { sky: 0x53afbb, key: 0xb4fff5, edge: 0x7ca4ff, fill: 0x8aaefd, fog: 0x256580 },
    { sky: 0xbb437c, key: 0xf2b6ea, edge: 0xff645e, fill: 0x949fff, fog: 0x672653 },
  ]
  let sky = -1
  type Frame = {
    observation: Observation
    seconds: number
    dt: number
    calm: boolean
    after: number
    director: boolean
    focus?: Fighter
  }
  function render(fight: Battle, { observation, seconds, dt, calm, after, director, focus }: Frame) {
    resize()
    dirty = false
    if (fight !== lastFight) {
      lastFight = fight
      travel = 0
    }
    const phase = champion(fight.round) ? 3 : Math.floor((fight.round - 1) / 5) % 3
    if (phase !== sky) {
      sky = phase
      const colors = skies[phase]
      key.color.setHex(colors.key)
      edge.color.setHex(colors.edge)
      fill.color.setHex(colors.fill)
      mist.color.setHex(colors.fog)
      set.horizon.setHex(colors.sky)
    }
    const portrait = camera.aspect < 0.96
    const tour = director && !manual && !calm ? 1 : 0
    pan = tour * (portrait ? 0.053 : 0.132) * Math.sin(seconds * 0.19)
    lift = tour * 0.024 * (1 + Math.sin(seconds * 0.28))
    const opening = portrait ? Math.PI * 0.5 : 0
    const high = clamp((fight.fighters.length - 6) / 21, 0, 1)
    // Dolly in over real presentation time, independently of battle speed.
    // The caster keeps some lead room on the side their bolts travel toward.
    const ease = calm ? 1 : 1 - Math.exp(-dt * 7.4)
    if (focus) {
      const s = sizeFor(focus)
      const aim = position(focus, (portrait ? 1.03 : 1.39) * s)
      aim.x += (focus.side === 'dawn' ? 1 : -1) * (portrait ? 0.67 : 1.72) * s
      // Face the caster from across the aisle rather than looking past the
      // nearer row's hats. A drag remains a relative offset from this angle.
      const angle = (focus.side === 'dawn' ? 1 : -1) * 1.04
      closeAngle = travel === 0 ? angle : T.MathUtils.lerp(closeAngle, angle, ease)
      point.lerp(aim, travel === 0 ? 1 : ease)
      closeRange = (portrait ? Math.max(15.9, 6.4 / camera.aspect) : 11.8) * (0.45 + 0.55 * s)
      if (point.distanceToSquared(aim) > 0.00001) dirty = true
    }
    const goal = focus ? 1 : 0
    travel = calm ? goal : clamp(travel + ((goal ? 1 : -1) * dt) / 0.85, 0, 1)
    if (travel !== goal) dirty = true
    const framing = T.MathUtils.smoothstep(travel, 0, 1)
    const a = yaw + T.MathUtils.lerp(opening, closeAngle, framing) + pan
    const overview = (portrait ? 0.727 : 0.456) + high * (portrait ? 0.066 : 0.29)
    const tilt = clamp(
      pitch + T.MathUtils.lerp(overview, (portrait ? 0.5 : 0.37) + 0.17 * high, framing) + lift,
      0.21,
      1.36,
    )
    // Fit the near row and its ground markers above the two-line touch HUD,
    // even at 320×568. The inset is measured in CSS pixels, independent of DPR.
    const inset = width <= 740 ? 161 : 130
    const vertical = (height * 8.58) / Math.max(88, height * 0.5 - inset) + 5
    const range = portrait
      ? Math.max(31.5, 18.8 / camera.aspect, vertical)
      : Math.max(24.2, 30.52 / camera.aspect)
    const d = T.MathUtils.lerp((1 + high * (portrait ? 0.19 : 0.14)) * range, closeRange, framing) / zoom
    mist.near = d + 3
    mist.far = d + 62
    target.set(0, portrait ? 0.88 : 1.6, 0).lerp(point, framing)
    camera.position.set(
      target.x + d * Math.cos(tilt) * Math.sin(a),
      target.y + d * Math.sin(tilt),
      target.z + d * Math.cos(tilt) * Math.cos(a),
    )
    camera.lookAt(target)
    camera.updateMatrixWorld()
    leaves(seconds, a)
    pose(fight, seconds, calm, compact, after)
    set.render(seconds, camera.position, a, tilt)
    b.begin(camera)
    const visual = magic.draw(fight, seconds, calm, after, observation)
    b.end()
    pipeline.draw(scene, camera, post, visual.glow)
    return visual
  }
  function project(u: Fighter, y: number) {
    const p = position(u, sizeFor(u) * y).project(camera)
    return {
      x: ((1 + p.x) * width) / 2,
      y: ((1 - p.y) * height) / 2,
      visible: p.z >= -1 && p.z <= 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1,
    }
  }
  const pointers = new Map<number, [number, number]>()
  const span = () => {
    const [a, b] = pointers.values()
    return Math.hypot(a[0] - b[0], a[1] - b[1])
  }
  canvas.onpointerdown = (e) => {
    takeCamera()
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, [e.clientX, e.clientY])
  }
  canvas.onpointermove = (e) => {
    const start = pointers.get(e.pointerId)
    if (!start) return
    dirty = true
    const before = pointers.size === 2 ? span() : 0
    pointers.set(e.pointerId, [e.clientX, e.clientY])
    if (before > 0) zoom = clamp((zoom * span()) / before, 0.72, 1.85)
    else {
      yaw -= (e.clientX - start[0]) * 0.006
      pitch = clamp(pitch + (e.clientY - start[1]) * 0.005, -0.32, 0.74)
    }
  }
  canvas.onlostpointercapture = (e) => pointers.delete(e.pointerId)
  canvas.onwheel = (e) => {
    e.preventDefault()
    takeCamera()
    zoom = clamp(zoom * Math.exp(-e.deltaY * 0.001), 0.72, 1.85)
  }
  function diagnostics() {
    const { render, memory } = renderer.info
    return {
      ...b.counts(),
      ...render,
      ...memory,
      programs: renderer.info.programs?.length,
      dpr: renderer.getPixelRatio(),
      shadowMap: key.shadow.mapSize.width,
      shadowLights: 1,
      postPasses: Number(post && pipeline.supported),
    }
  }
  return {
    render,
    reset,
    project,
    diagnostics,
    needsRender,
    step: magic.step,
    setPost: (on: boolean) => {
      post = on
    },
  }
}
