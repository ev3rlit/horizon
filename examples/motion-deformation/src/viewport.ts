import * as T from 'three'
import { WebGPURenderer } from 'three/webgpu'
import type { Control } from './types'
import { measure, type Trace } from './measure'
import { visibleControls } from './bench'
import { snap, type Hall } from './hall'
import type { World } from '../../../packages/engine/src/world'
import { buildRoom, freeRoom } from './room'

type Actions = {
  select: (id: string, part: string, key?: string) => void
  change: (control: Control, n: number) => void
  reset: () => void
  error: (e: unknown) => void
  status: (s: string) => void
  trace?: Trace
}
// All editor views observe the same scene graph. A second viewport must not reparent the first one's meshes.
const rooms = new WeakMap<Hall, { scene: T.Scene; users: number; version: number }>()
function acquireRoom(hall: Hall, world: World) {
  let room = rooms.get(hall)
  if (!room || room.version !== hall.structure) {
    room = { ...buildRoom(hall, world), version: hall.structure, users: 0 }
    rooms.set(hall, room)
  }
  room.users++
  const active = room
  return {
    scene: room.scene,
    release() {
      if (--active.users === 0) {
        if (rooms.get(hall) === active) rooms.delete(hall)
        freeRoom(active.scene)
      }
    },
  }
}
export function viewport(canvas: HTMLCanvasElement, hall: Hall, world: World, actions: Actions) {
  const forceWebGL = new URLSearchParams(location.search).get('gl') === '1'
  const renderer = new WebGPURenderer({
    canvas,
    antialias: true,
    forceWebGL,
    alpha: false,
    trackTimestamp: !!actions.trace && !forceWebGL,
  })
  const camera = new T.PerspectiveCamera(world.camera[0].fov, 1, 0.04, 90)
  camera.rotation.order = 'YXZ'
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.04
  const { scene, release } = acquireRoom(hall, world)
  const abort = new AbortController(),
    keys = new Set<string>()
  const { signal } = abort
  const cast = new T.Raycaster(),
    pointer = new T.Vector2(),
    forward = new T.Vector3(),
    right = new T.Vector3()
  let orbit = false,
    heading = 0,
    elevation = 0.23,
    distance = 5.65
  const origin = new T.Vector3(),
    saved = new T.Vector3(),
    savedAngle = new T.Euler()
  function home() {
    camera.fov = world.camera[0].fov
    camera.updateProjectionMatrix()
    camera.position.fromArray(hall.layout.spawn)
    camera.lookAt(...world.camera[0].target)
    orbit = false
  }
  home()
  function aim() {
    const d = distance * Math.cos(elevation)
    camera.position
      .set(d * Math.sin(heading), distance * Math.sin(elevation), d * Math.cos(heading))
      .add(origin)
    camera.lookAt(origin)
  }
  function focus(id: string, part = '', key?: string) {
    if (!orbit) {
      saved.copy(camera.position)
      savedAngle.copy(camera.rotation)
    }
    orbit = true
    const p = hall.poses.pose(id)
    camera.fov = 48
    camera.updateProjectionMatrix()
    const kind = hall.items.get(id)!.device.id
    heading = p.ry + (kind === 'step' ? 0.47 : kind === 'bench' ? 0.31 : 0)
    elevation = kind === 'bench' ? 0.35 : 0.22
    distance =
      kind === 'drop' || kind === 'wind' ? 6.25 : kind === 'step' || kind === 'bench' ? 4.98 : 5.5
    origin.set(
      p.x,
      p.y + (kind === 'drop' ? 1.79 : kind === 'wind' ? 1.67 : kind === 'twist' ? 1.51 : 1.36),
      p.z,
    )
    aim()
    actions.select(id, part, key)
    canvas.focus()
  }
  function saveCamera() {
    const p = camera.position.clone(),
      r = camera.rotation.clone(),
      look = origin.clone()
    const settings = { orbit, heading, elevation, distance }
    const fov = camera.fov
    const old = saved.clone(),
      angle = savedAngle.clone()
    return () => {
      camera.fov = fov
      camera.updateProjectionMatrix()
      camera.position.copy(p)
      camera.rotation.copy(r)
      origin.copy(look)
      saved.copy(old)
      savedAngle.copy(angle)
      ;({ orbit, heading, elevation, distance } = settings)
    }
  }
  function free() {
    if (!orbit) return
    orbit = false
    camera.fov = world.camera[0].fov
    camera.updateProjectionMatrix()
    camera.position.copy(saved)
    camera.rotation.copy(savedAngle)
  }
  const hit = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect()
    pointer.set(
      (2 * (e.clientX - rect.left)) / rect.width - 1,
      1 - (2 * (e.clientY - rect.top)) / rect.height,
    )
    cast.setFromCamera(pointer, camera)
    for (const intersection of cast.intersectObjects(scene.children, true)) {
      const { object } = intersection
      let item: T.Object3D | null = object,
        part = '',
        key: string | undefined,
        station: string | undefined,
        visible = true
      while (item) {
        if (!item.visible) {
          visible = false
          break
        }
        key ??= item.userData.control
        station ??= item.userData.station
        if (!part) part = item.name
        item = item.parent
      }
      if (visible && station)
        return {
          id: station,
          key,
          part: object.userData.pickPart?.(intersection) ?? part,
          choice: object.userData.choice as number | undefined,
        }
    }
  }
  let held:
    | {
        x: number
        y: number
        control?: Control
        initial: number
        start?: ReturnType<typeof hit>
        moved: boolean
        id: number
      }
    | undefined
  function finish() {
    if (held && canvas.hasPointerCapture(held.id)) canvas.releasePointerCapture(held.id)
    held = undefined
    keys.clear()
  }
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      canvas.focus()
      const start = e.button === 0 ? hit(e) : undefined
      let control: Control | undefined,
        initial = 0
      if (start) {
        const a = hall.items.get(start.id)!
        actions.select(start.id, start.part, start.key)
        control = a.device.controls.find((c) => c.key === start.key)
        if (control) initial = hall.sliders(start.id)[control.key]
      }
      canvas.setPointerCapture(e.pointerId)
      held = { start, control, x: e.clientX, y: e.clientY, initial, moved: false, id: e.pointerId }
    },
    { signal },
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (!held || held.id !== e.pointerId) return
      const dx = e.clientX - held.x,
        dy = e.clientY - held.y
      if (!held.moved && Math.hypot(dx, dy) < 3) return
      held.moved = true
      const c = held.control
      if (c) {
        if (!c.action) actions.change(c, snap(c, held.initial + ((dx - dy) * (c.max - c.min)) / 230))
        return
      }
      if (orbit) {
        heading -= dx * 0.008
        elevation = T.MathUtils.clamp(elevation + dy * 0.007, -0.1, 1.42)
        aim()
      } else {
        camera.rotation.y -= dx * 0.004
        camera.rotation.x = T.MathUtils.clamp(camera.rotation.x - dy * 0.004, -1.4, 1.4)
      }
      held.x = e.clientX
      held.y = e.clientY
    },
    { signal },
  )
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (held && held.id === e.pointerId && !held.moved && held.start) {
        const c = held.control
        if (c?.action) actions.change(c, held.initial + 1)
        else if (c?.options)
          actions.change(c, held.start.choice ?? (held.initial >= c.max ? c.min : held.initial + c.step))
        else if (!c && !orbit) focus(held.start.id, held.start.part, held.start.key)
      }
      finish()
    },
    { signal },
  )
  canvas.addEventListener('pointercancel', finish, { signal })
  canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      if (!orbit) focus(hall.focus)
      distance = T.MathUtils.clamp(distance * Math.exp(e.deltaY * 0.001), 1.4, 13)
      aim()
    },
    { signal, passive: false },
  )
  canvas.addEventListener('blur', finish, { signal })
  window.addEventListener('blur', finish, { signal })
  const pressed = (s: string) => Number(keys.has('Key' + s))
  let selected = 0
  canvas.addEventListener(
    'keydown',
    (e) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return
      const item = hall.items.get(hall.focus)!
      if (
        ![
          'KeyW',
          'KeyA',
          'KeyS',
          'KeyD',
          'KeyE',
          'KeyR',
          'Escape',
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'Enter',
          'Home',
        ].includes(e.code)
      )
        return
      e.preventDefault()
      e.stopPropagation()
      if (e.code === 'Escape') {
        if (held?.control && !held.control.action) actions.change(held.control, held.initial)
        else free()
        finish()
      } else if (e.code === 'KeyR' && !e.repeat) actions.reset()
      else if (e.code === 'Home') home()
      else if (e.code === 'KeyE' && !e.repeat) {
        selected = 0
        focus(hall.focus)
      } else if (e.code.startsWith('Arrow') || e.code === 'Enter') {
        const list = item.device.controls.filter(
          (c) => item.device.id !== 'bench' || visibleControls(item.values, c.key),
        )
        selected =
          (selected + Number(e.code === 'ArrowDown') - Number(e.code === 'ArrowUp') + list.length) %
          list.length
        const c = list[selected]
        actions.select(hall.focus, c.label, c.key)
        if (!c.action && (e.code === 'ArrowLeft' || e.code === 'ArrowRight'))
          actions.change(
            c,
            snap(c, hall.sliders(hall.focus)[c.key] + (e.code === 'ArrowLeft' ? -1 : 1) * c.step),
          )
        if (c.action && e.code === 'Enter' && !e.repeat)
          actions.change(c, hall.sliders(hall.focus)[c.key] + 1)
      } else keys.add(e.code)
    },
    { signal },
  )
  canvas.addEventListener('keyup', (e) => keys.delete(e.code), { signal })
  const collides = (x: number, z: number) =>
    hall.layout.placements.some((p) => {
      const dx = x - p.position[0],
        dz = z - p.position[2],
        c = Math.cos(p.yaw),
        s = Math.sin(p.yaw)
      return Math.abs(dx * c - dz * s) < 2.9 && Math.abs(dx * s + dz * c) < 2.04
    })
  function move(dt: number) {
    const x = pressed('D') - pressed('A'),
      z = pressed('W') - pressed('S')
    if (!x && !z) return
    orbit = false
    const p = camera.position
    camera.getWorldDirection(forward)
    forward.y = 0
    forward.normalize()
    right.crossVectors(forward, camera.up)
    const dir = forward
      .multiplyScalar(z)
      .addScaledVector(right, x)
      .normalize()
      .multiplyScalar(dt * 4)
    if (!collides(p.x + dir.x, p.z)) p.x = T.MathUtils.clamp(p.x + dir.x, -17, 17)
    if (!collides(p.x, p.z + dir.z)) p.z = T.MathUtils.clamp(p.z + dir.z, -13.3, 13.3)
    p.y = 1.76
    let best = Infinity,
      nearest = hall.focus
    for (const a of hall.layout.placements) {
      const dist = Math.hypot(p.x - a.position[0], p.z - a.position[2])
      if (dist < best) {
        best = dist
        nearest = a.id
      }
    }
    if (nearest !== hall.focus) actions.select(nearest, '')
  }
  let meter: ReturnType<typeof measure> | undefined
  let disposed = false,
    ready = false,
    raf = 0,
    last = 0
  const draw = (now: number) => {
    if (disposed) return
    try {
      move(Math.min(0.05, (now - last) / 1000))
      last = now
      if (actions.trace)
        actions.trace.camera = {
          x: camera.position.x,
          z: camera.position.z,
          yaw: camera.rotation.y,
          focus: hall.focus,
        }
      const w = canvas.clientWidth,
        h = canvas.clientHeight
      if (w && h) {
        if (canvas.width !== w || canvas.height !== h) {
          renderer.setSize(w, h, false)
          camera.aspect = w / h
          camera.updateProjectionMatrix()
        }
        if (meter) meter.draw(now, hall.tick, () => renderer.render(scene, camera))
        else renderer.render(scene, camera)
        if (!ready) {
          ready = true
          const gpu = 'isWebGPUBackend' in renderer.backend
          actions.status(gpu ? 'WebGPU' : 'WebGL 2')
          canvas.dataset.api = gpu ? 'webgpu' : 'webgl2'
        }
      }
      raf = requestAnimationFrame(draw)
    } catch (error) {
      actions.error(error)
    }
  }
  void renderer
    .init()
    .then(() => {
      if (disposed) {
        renderer.dispose()
        return
      }
      if (actions.trace) {
        actions.trace.released = false
        meter = measure(renderer, actions.trace)
      }
      renderer.onDeviceLost = (info) => {
        cancelAnimationFrame(raf)
        if (!disposed) actions.error(new Error(String(info.message)))
      }
      raf = requestAnimationFrame(draw)
    })
    .catch(actions.error)
  return {
    focus,
    free,
    home,
    finish,
    saveCamera,
    dispose() {
      disposed = true
      abort.abort()
      cancelAnimationFrame(raf)
      meter?.dispose()
      delete canvas.dataset.api
      release()
      if (renderer.initialized) renderer.dispose()
    },
  }
}
