import * as T from 'three'
import type { MeshoptSimplifier } from 'meshoptimizer/simplifier'
import type { Combat as Battle, Fighter } from './battle'
import { choreography } from './cast'
import { brushes } from './energy'
import { clamp } from './flight'
import { habitats, type Habitat, type HabitatId } from './habitats'
import { loadHerd, position, sizeFor, troupe } from './herd'
import { land, loadScenery } from './land'
import { lens } from './lens'
import type { Observation } from './presentation'
import { trace as emptyTrace } from './reactions'
import type { SpeciesId } from './species'

const compactBelow = { width: 760, height: 580 }
/** A plain sky and bounce light for each place, as an environment map. */
function atmosphere(renderer: T.WebGLRenderer) {
  const maker = new T.PMREMGenerator(renderer)
  const cache = new Map<Habitat, T.WebGLRenderTarget>()
  function textureFor(place: Habitat) {
    const known = cache.get(place)
    if (known) return known.texture
    const { light } = place
    const room = new T.Scene()
    const sky = new T.Mesh(
      new T.SphereGeometry(10, 24, 16),
      new T.ShaderMaterial({
        side: T.BackSide,
        uniforms: {
          top: { value: new T.Color(light.sky) },
          rim: { value: new T.Color(place.air.haze) },
          floor: { value: new T.Color(light.bounce) },
          warm: { value: new T.Color(light.sun) },
          sun: { value: sunlight(place) },
        },
        vertexShader:
          'varying vec3 d; void main() { d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
        fragmentShader: `varying vec3 d; uniform vec3 top, rim, floor, warm, sun;
          void main() {
            vec3 v = normalize(d);
            vec3 c = mix(rim * 1.15, top, smoothstep(0., .7, v.y));
            c = mix(c, floor * .55, smoothstep(.04, -.2, v.y));
            c += warm * (pow(max(0., dot(v, sun)), 18.) * 2.4);
            gl_FragColor = vec4(c, 1.);
          }`,
      }),
    )
    room.add(sky)
    const target = maker.fromScene(room, 0.03)
    sky.geometry.dispose()
    sky.material.dispose()
    cache.set(place, target)
    return target.texture
  }
  return {
    textureFor,
    dispose() {
      for (const target of cache.values()) target.dispose()
      cache.clear()
      maker.dispose()
    },
  }
}
const sunlight = ({ light }: Habitat) =>
  new T.Vector3(
    Math.sin(light.angle) * Math.cos(light.height),
    Math.sin(light.height),
    Math.cos(light.angle) * Math.cos(light.height) * 0.55,
  ).normalize()

export async function createViewport(
  canvas: HTMLCanvasElement,
  options: {
    simplify?: typeof MeshoptSimplifier
    embedded?: boolean
  } = {},
) {
  const { simplify, embedded = false } = options
  const [herd, scenery] = await Promise.all([loadHerd(), loadScenery(), simplify?.ready])
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
  })
  const scene = new T.Scene()
  const warp = new T.Scene()
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 220)
  renderer.outputColorSpace = T.SRGBColorSpace
  renderer.toneMapping = T.NeutralToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const environment = atmosphere(renderer)
  const haze = (scene.fog = new T.Fog('#fff', 1, 100))
  scene.background = new T.Color('#fff')
  const sun = new T.DirectionalLight(0xffffff, 3)
  sun.castShadow = true
  Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 14, bottom: -14, near: 1, far: 90 })
  sun.shadow.bias = -0.0005
  sun.shadow.normalBias = 0.03
  sun.shadow.radius = 3.2
  const fill = new T.HemisphereLight(0xffffff, 0xffffff, 1)
  scene.add(sun, sun.target, fill)

  const trace = emptyTrace()
  const world = land(scene, scenery, trace)
  const animals = troupe(scene, herd, simplify)
  const village = new T.Group(),
    warnings = new T.Group()
  scene.add(village, warnings)
  const brush = brushes(scene, warp, scenery.props.rock)
  const magic = choreography(brush, trace)
  const pipeline = lens(renderer)
  const sunDirection = new T.Vector3()
  let post = !embedded
  let warmed = false
  let width = 0,
    height = 0,
    compact = false
  let yaw = 0,
    pitch = 0,
    zoom = 1,
    manual = false,
    pan = 0
  let dirty = true
  const target = new T.Vector3(),
    point = new T.Vector3()
  let travel = 0,
    closeRange = 0,
    closeAngle = 0
  let lastFight: Battle | undefined
  let place: Habitat | undefined
  const needsRender = () => dirty || canvas.clientWidth !== width || canvas.clientHeight !== height
  function reset() {
    yaw = pitch = pan = 0
    zoom = 1
    manual = false
    dirty = true
  }
  function takeCamera() {
    // Picking up the moving spectator camera keeps the current viewpoint.
    if (!manual) {
      yaw += pan
      pan = 0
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
    compact = embedded || w < compactBelow.width || h < compactBelow.height
    // Hair needs more samples than text: a large window never drops below 1.35.
    const { devicePixelRatio: dots } = window
    renderer.setPixelRatio(compact ? Math.min(dots, 1.5) : clamp(dots, 1.35, 1.75))
    renderer.setSize(width, height, false)
    const pixels = embedded ? 512 : compact ? 1024 : 2048
    if (sun.shadow.mapSize.x !== pixels) {
      sun.shadow.map?.dispose()
      sun.shadow.map = null
      sun.shadow.mapSize.set(pixels, pixels)
    }
  }
  let sunset = false
  function move(id: HabitatId, dusk = false, focus?: T.Vector3) {
    world.settle(id, compact, !!focus)
    // One sun follows the travelling party. Entering a new patch of soil
    // must not swap the sky or move the shadow frustum back to the ranch.
    const next = habitats[focus ? 'farm' : id]
    sun.target.position.set(focus?.x ?? 0, 0, focus?.z ?? 0)
    sun.position.copy(sunDirection).multiplyScalar(42).add(sun.target.position)
    if (next === place && sunset === dusk) return
    sunset = dusk
    place = next
    const { light, air } = place
    scene.environment = environment.textureFor(place)
    scene.environmentIntensity = 0.5 * light.ambient
    ;(scene.background as T.Color).set(air.haze)
    haze.color.set(air.haze)
    sun.color.set(light.sun)
    sun.intensity = light.power
    sunDirection.copy(sunlight(place))
    fill.color.set(light.sky)
    fill.groundColor.set(light.bounce)
    fill.intensity = 0.55 * light.ambient
    renderer.toneMappingExposure = light.exposure
    if (dusk) {
      sun.color.set('#ffb265')
      sunDirection.y *= 0.44
      sunDirection.normalize()
      fill.color.set('#edb4bc')
      haze.color.set('#ffb373')
      ;(scene.background as T.Color).copy(haze.color)
    }
    sun.position.copy(sunDirection).multiplyScalar(42).add(sun.target.position)
  }
  /** The preferred angle, or the nearest one no other animal stands in. */
  function clearView(fight: Battle, subject: Fighter, preferred: number) {
    const blocked = (angle: number) =>
      fight.fighters.reduce((sum, u) => {
        if (u === subject) return sum
        const dx = (u.x - subject.x) / 40,
          dz = (u.z - subject.z) / 40
        const toward = dx * Math.sin(angle) + dz * Math.cos(angle)
        const beside = Math.abs(dx * Math.cos(angle) - dz * Math.sin(angle))
        return sum + (toward > 0 && toward < 7 ? clamp(2.6 - beside, 0, 2.6) : 0)
      }, 0)
    let best = preferred,
      least = Infinity
    for (const turn of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05]) {
      const cost = blocked(preferred + turn) + Math.abs(turn) * 0.5
      if (cost < least - 0.001) {
        least = cost
        best = preferred + turn
      }
    }
    return best
  }
  type Frame = {
    observation: Observation
    seconds: number
    dt: number
    calm: boolean
    after: number
    director: boolean
    habitat: HabitatId
    focus?: Fighter
    stamp?: (actor: Fighter) => number
  }
  function render(
    fight: Battle,
    { observation, seconds, dt, calm, after, director, habitat, focus, stamp }: Frame,
  ) {
    resize()
    world.roads()
    village.visible = false
    warnings.visible = true
    dirty = false
    if (fight !== lastFight) {
      lastFight = fight
      travel = 0
    }
    move(habitat)
    const aspect = width / height
    const portrait = aspect < 0.96
    const crowd = clamp((fight.fighters.length - 6) / 21, 0, 1)
    pan = director && !manual && !calm ? (portrait ? 0.05 : 0.11) * Math.sin(seconds * 0.17) : 0
    const opening = portrait ? Math.PI / 2 + 0.12 : 0.34
    const ease = calm ? 1 : 1 - Math.exp(-dt * 7.4)
    if (focus) {
      const s = sizeFor(focus),
        side = focus.side === 'dawn' ? 1 : -1
      const aim = position(focus, animals.top(focus) * 0.52)
      aim.x += side * (portrait ? 0.2 : 0.85) * s
      const angle = clearView(fight, focus, side * 0.62)
      closeAngle = travel === 0 ? angle : T.MathUtils.lerp(closeAngle, angle, ease)
      point.lerp(aim, travel === 0 ? 1 : ease)
      closeRange = Math.max(2.15 * s, (1.5 * s) / aspect)
      if (point.distanceToSquared(aim) > 0.00001) dirty = true
    }
    const goal = focus ? 1 : 0
    travel = calm ? goal : clamp(travel + ((goal ? 1 : -1) * dt) / 0.85, 0, 1)
    if (travel !== goal) dirty = true
    const framing = T.MathUtils.smoothstep(travel, 0, 1)
    const a = yaw + T.MathUtils.lerp(opening, closeAngle, framing) + pan
    const tilt = clamp(
      pitch + T.MathUtils.lerp((portrait ? 0.86 : 0.66) + crowd * 0.1, 0.36, framing),
      0.24,
      1.38,
    )
    // Fit the meadow between the two bars of the interface. Insets are CSS
    // pixels, so the result does not depend on the pixel ratio.
    const top = width <= 740 ? 134 : height <= 520 ? 62 : 112,
      bottom = width <= 740 ? 164 : height <= 520 ? 50 : 122
    const x = (portrait ? 7.9 : 7.4) + crowd * 2.4,
      z = 4.5 + crowd * 0.8
    const across =
      x * Math.abs(Math.cos(opening)) + z * Math.abs(Math.sin(opening)) + (portrait ? 0.7 : 1.3)
    const deep =
      (x * Math.abs(Math.sin(opening)) + z * Math.abs(Math.cos(opening))) * Math.sin(tilt) + 1.25
    const usable = Math.max(0.3, (height - top - bottom) / height)
    const overview = Math.max(across / aspect, deep / usable)
    const half = T.MathUtils.lerp(overview, closeRange, framing) / zoom
    camera.top = half
    camera.bottom = -half
    camera.left = -half * aspect
    camera.right = half * aspect
    target.set(0, 0.7, 0).lerp(point, framing)
    const far = 70
    camera.position
      .set(Math.sin(a) * Math.cos(tilt), Math.sin(tilt), Math.cos(a) * Math.cos(tilt))
      .multiplyScalar(far)
      .add(target)
    camera.up.set(0, 1, 0)
    camera.lookAt(target)
    // Centre between the bars rather than behind them.
    const lift = ((bottom - top) / height) * half * (1 - framing)
    camera.top -= lift
    camera.bottom -= lift
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    haze.near = far + place!.air.near * 0.36
    haze.far = far + place!.air.far * 0.8
    animals.resolve((height * renderer.getPixelRatio()) / (2 * half))
    animals.draw(fight, seconds, calm, compact, after, world.wind(), focus, stamp)
    brush.begin(seconds, sunDirection)
    const visual = magic.draw(fight, seconds, calm, after, observation, place!, animals)
    brush.end()
    world.render(seconds, calm, trace.version, visual.particles > 0.04 || !fight.missiles.length)
    if (!warmed) pipeline.warm(scene, warp, camera)
    warmed = true
    pipeline.draw(
      scene,
      brush.refracting() ? warp : undefined,
      camera,
      post,
      visual.glow,
      framing * (observation.mode === 'analysis' ? 0 : 1),
      0.5,
    )
    return visual
  }
  function step(fight: Battle, habitat: HabitatId) {
    magic.follow(fight, habitats[habitat], animals)
    animals.step(fight)
    magic.step(fight)
  }
  // Field metres and encounter coordinates share a camera, HDR pipeline and rig pool.
  function explore(
    id: HabitatId,
    seconds: number,
    calm: boolean,
    frame: (aspect: number) => {
      center: T.Vector3
      angle: number
      tilt: number
      half: number
      close: boolean
      dusk?: boolean
    },
    compose: (
      animals: ReturnType<typeof troupe>,
      brush: ReturnType<typeof brushes>,
      camera: T.OrthographicCamera,
    ) => void,
  ) {
    resize()
    if (!width || !height) return
    dirty = false
    if (lastFight) {
      magic.release()
      lastFight = undefined
    }
    village.visible = true
    warnings.visible = false
    const aspect = width / height
    const shot = frame(aspect)
    move(id, shot.dusk, embedded || shot.close ? undefined : shot.center)
    const half = shot.half / (shot.close ? 1 : zoom)
    const a = shot.angle + (shot.close ? 0 : yaw)
    const tilt = shot.close ? shot.tilt : clamp(shot.tilt + pitch, 0.46, 1.36)
    camera.left = -half * aspect
    camera.right = half * aspect
    camera.top = half
    camera.bottom = -half
    camera.position
      .set(Math.sin(a) * Math.cos(tilt), Math.sin(tilt), Math.cos(a) * Math.cos(tilt))
      .multiplyScalar(70)
      .add(shot.center)
    camera.lookAt(shot.center)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    haze.near = 70 + (shot.close ? 1.5 : place!.air.near * 0.36)
    haze.far = 70 + place!.air.far * (shot.close ? 0.43 : 0.8)
    animals.resolve((height * renderer.getPixelRatio()) / (2 * half))
    animals.begin(calm ? 0 : seconds, calm ? 0 : world.wind())
    brush.begin(seconds, sunDirection)
    compose(animals, brush, camera)
    animals.end(
      embedded ? 8 : shot.close ? 34 : compact ? 15 : 26,
      shot.close ? 1 : compact ? 0.6 : 1,
      true,
    )
    brush.end()
    world.render(seconds, calm, trace.version, true)
    pipeline.draw(scene, undefined, camera, post, 0.3, shot.close ? 0.78 : 0, 0.49)
  }
  function projectGround(p: { x: number; z: number }, y = 0) {
    const v = new T.Vector3(p.x, y, p.z).project(camera)
    return { x: ((1 + v.x) * width) / 2, y: ((1 - v.y) * height) / 2 }
  }
  // All walkable points lie on the flat part of the terrain. Use the camera
  // that rendered this frame, including orbit, pitch, zoom and CSS scaling.
  function groundAt(clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const ray = new T.Raycaster()
    ray.setFromCamera(
      new T.Vector2(
        (2 * (clientX - rect.left)) / rect.width - 1,
        1 - (2 * (clientY - rect.top)) / rect.height,
      ),
      camera,
    )
    const p = ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0)), new T.Vector3())
    if (p) return { x: p.x, z: p.z }
  }
  function project(u: Fighter, y: number) {
    const p = position(u, y).project(camera)
    return {
      x: ((1 + p.x) * width) / 2,
      y: ((1 - p.y) * height) / 2,
      visible: p.z >= -1 && p.z <= 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1,
    }
  }

  // --- field guide photographs, taken from the same models ---
  const photos = new Map<string, string>()
  let studio:
    | {
        scene: T.Scene
        camera: T.OrthographicCamera
        animals: ReturnType<typeof troupe>
        film: T.WebGLRenderTarget
      }
    | undefined
  function photograph(kind: SpeciesId, coat: number, pixels = 176) {
    const key = kind + coat
    const known = photos.get(key)
    if (known) return known
    if (!studio) {
      const room = new T.Scene()
      const key_ = new T.DirectionalLight(0xfff2dd, 2.7)
      key_.position.set(2, 4, 5)
      room.add(key_, new T.HemisphereLight(0xe6f1ff, 0xc3b591, 1.5))
      studio = {
        scene: room,
        camera: new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 40),
        animals: troupe(room, herd, simplify),
        film: new T.WebGLRenderTarget(pixels, pixels, { type: T.FloatType, samples: 4 }),
      }
    }
    const { animals: model, film, camera: eye } = studio
    model.begin(0, 0)
    const still = {
      time: 1.3,
      steps: 0,
      moving: 0,
      wave: 0,
      charge: 0,
      release: 0,
      hurt: 0,
      peace: 0,
      down: 0,
    }
    const { sockets, top } = model.seat(kind, still, new T.Vector3(), 0.42, 1, coat)
    model.end(34, 1, false)
    const face = sockets.muzzle.clone().lerp(sockets.crown, 0.5)
    const half = Math.max(0.7, (top - sockets.muzzle.y) * 1.3)
    eye.left = eye.bottom = -half
    eye.right = eye.top = half
    eye.updateProjectionMatrix()
    model.resolve(pixels / (2 * half))
    eye.position.copy(face).add(new T.Vector3(1.2, 3.2, 12))
    eye.lookAt(face)
    const before = renderer.getRenderTarget()
    renderer.setRenderTarget(film)
    renderer.setClearColor(0, 0)
    renderer.clear()
    renderer.render(studio.scene, eye)
    const raw = new Float32Array(pixels * pixels * 4)
    renderer.readRenderTargetPixels(film, 0, 0, pixels, pixels, raw)
    renderer.setRenderTarget(before)
    const sheet = document.createElement('canvas')
    sheet.width = sheet.height = pixels
    const ctx = sheet.getContext('2d')!
    const image = ctx.createImageData(pixels, pixels)
    for (let y = 0; y < pixels; y++)
      for (let i = 0; i < pixels; i++) {
        const from = ((pixels - 1 - y) * pixels + i) * 4,
          to = (y * pixels + i) * 4
        const alpha = Math.min(1, raw[from + 3])
        for (let k = 0; k < 3; k++) {
          const v = Math.min(1, Math.max(0, raw[from + k] / Math.max(alpha, 0.001)))
          image.data[to + k] = 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
        }
        image.data[to + 3] = alpha * 255
      }
    ctx.putImageData(image, 0, 0)
    const url = sheet.toDataURL('image/webp', 0.9)
    photos.set(key, url)
    return url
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
    if (before > 0) zoom = clamp((zoom * span()) / before, 0.75, 2.6)
    else {
      yaw -= (e.clientX - start[0]) * 0.006
      pitch = clamp(pitch + (e.clientY - start[1]) * 0.005, -0.36, 0.7)
    }
  }
  canvas.onlostpointercapture = (e) => pointers.delete(e.pointerId)
  canvas.onwheel = (e) => {
    e.preventDefault()
    takeCamera()
    zoom = clamp(zoom * Math.exp(-e.deltaY * 0.001), 0.75, 2.6)
  }
  function diagnostics() {
    const { render, memory } = renderer.info
    return {
      ...brush.counts(),
      ...render,
      ...memory,
      blades: world.blades(),
      programs: renderer.info.programs?.length,
      dpr: renderer.getPixelRatio(),
      shadowMap: sun.shadow.mapSize.width,
      shadowLights: 1,
      postPasses: Number(post && pipeline.supported),
    }
  }
  return {
    render,
    village,
    vegetation: world.vegetation,
    roads: world.roads,
    warnings,
    explore,
    projectGround,
    groundAt,
    angle: () => yaw,
    rotate(radians: number) {
      takeCamera()
      yaw += radians
    },
    dispose() {
      pointers.clear()
      canvas.onpointerdown = canvas.onpointermove = canvas.onlostpointercapture = canvas.onwheel = null
      studio?.film.dispose()
      studio?.animals.dispose()
      animals.dispose()
      sun.shadow.dispose()
      environment.dispose()
      if (embedded) {
        for (const root of [scene, warp])
          root.traverse((object) => {
            if (!(object instanceof T.Mesh)) return
            if (object instanceof T.InstancedMesh) object.dispose()
            object.geometry.dispose()
            for (const material of [object.material].flat()) material.dispose()
          })
        scenery.sand.dispose()
        scenery.shingle.dispose()
      }
      renderer.dispose()
      if (embedded) renderer.forceContextLoss()
    },
    reset,
    project,
    diagnostics,
    needsRender,
    step,
    photograph,
    top: animals.top,
    setPost: (on: boolean) => {
      post = on
    },
  }
}
