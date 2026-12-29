import { useEffect, useState } from 'react'

/** Yaw and pitch in degrees. Zero yaw faces -Z and a positive turn points toward +X. */
export type Pose = { x: number; y: number; z: number; yaw: number; pitch: number; fov: number }

const home: Pose = Object.freeze({ x: 0.65, y: 1.7, z: 9.8, yaw: -4, pitch: 11, fov: 52 })
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v))
const movement = /^(Key[WASD]|Arrow(Up|Down|Left|Right))$/

/** Interpolate the eye path between tread edges to keep a constant climb rate on each flight. */
export function tourFloor(z: number) {
  const steps = (start: number) => clamp((start - z) / 0.37, 0, 11)
  return 0.17 * (steps(5.55) + steps(0.22))
}
const inForm = (target: EventTarget | null) =>
  target &&
  'closest' in target &&
  typeof target.closest === 'function' &&
  target.closest(
    'form,input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=slider]',
  )

type Host = EventTarget & Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame'>

/** One walking camera per mounted tour. Movement never mutates the editor's saved viewpoint. */
export function tourController(changed: (pose: Pose) => void, initial: Pose = home) {
  const keys = new Set<string>()
  let pose = initial,
    vx = 0,
    vz = 0,
    fast = false
  function publish(next: Pose) {
    pose = next
    changed(next)
  }
  function stop() {
    keys.clear()
    fast = false
    vx = vz = 0
  }
  function walk(dt: number) {
    const held = (code: string, arrow: string) => Number(keys.has(code) || keys.has(arrow))
    const forward = held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown')
    const right = held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft')
    const length = Math.hypot(forward, right)
    const speed = (fast ? 5.8 : 3.15) / Math.max(1, length)
    const a = (pose.yaw * Math.PI) / 180
    const tx = (Math.sin(a) * forward + Math.cos(a) * right) * speed
    const tz = (-Math.cos(a) * forward + Math.sin(a) * right) * speed
    // Exact integral of exponential acceleration for this interval. Diagonals have unit length.
    const rate = length ? 14 : 22
    const k = 1 - Math.exp(-dt * rate)
    const dx = tx * dt + ((vx - tx) * k) / rate,
      dz = tz * dt + ((vz - tz) * k) / rate
    vx += (tx - vx) * k
    vz += (tz - vz) * k
    let x = clamp(pose.x + dx, -3.65, 3.65)
    let z = clamp(pose.z + dz, -8.6, 11.5)
    // The left canopy post (1.16, -8.27) reaches the back limit after adding 25 cm clearance.
    // Slide along each face in turn. A capped step is at most 29 cm, less than half its width.
    if (pose.z < -7.93) x = pose.x <= 1.16 ? Math.min(x, 0.83) : Math.max(x, 1.49)
    if (x > 0.83 && x < 1.49) z = Math.max(z, -7.93)
    if (x !== pose.x + dx) vx = 0
    if (z !== pose.z + dz) vz = 0
    if (x !== pose.x || z !== pose.z) publish({ ...pose, x, z, y: home.y + tourFloor(z) })
    if (!length && Math.hypot(vx, vz) < 0.002) vx = vz = 0
    return length > 0 || vx !== 0 || vz !== 0
  }
  function bind(host: Host, screen: EventTarget & { hidden: boolean }) {
    let token: number | undefined, last: number | undefined
    const request = () => {
      token = host.requestAnimationFrame(tick)
    }
    function tick(now: number) {
      token = undefined
      const dt = last === undefined ? 0 : clamp((now - last) / 1000, 0, 0.05)
      last = now
      if (walk(dt)) request()
      else last = undefined
    }
    function release() {
      stop()
      if (token !== undefined) host.cancelAnimationFrame(token)
      token = last = undefined
    }
    function key(event: Event) {
      const e = event as KeyboardEvent
      const down = e.type === 'keydown'
      if (
        down &&
        (e.defaultPrevented ||
          e.isComposing ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          screen.hidden ||
          inForm(e.target))
      )
        return
      fast = e.shiftKey
      if (!movement.test(e.code)) return
      if (!down && !keys.has(e.code)) return
      e.preventDefault()
      if (down) keys.add(e.code)
      else keys.delete(e.code)
      if (token === undefined) request()
    }
    const focus = (event: Event) => {
      if (inForm(event.target)) release()
    }
    host.addEventListener('keydown', key)
    host.addEventListener('keyup', key)
    host.addEventListener('focusin', focus)
    host.addEventListener('blur', release)
    screen.addEventListener('visibilitychange', release)
    return () => {
      host.removeEventListener('keydown', key)
      host.removeEventListener('keyup', key)
      host.removeEventListener('focusin', focus)
      host.removeEventListener('blur', release)
      screen.removeEventListener('visibilitychange', release)
      release()
    }
  }
  return {
    bind,
    look(dx: number, dy: number) {
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
      const scale = pose.fov / 360
      const yaw = pose.yaw + dx * scale
      publish({
        ...pose,
        yaw: ((((yaw + 180) % 360) + 360) % 360) - 180,
        pitch: clamp(pose.pitch - dy * scale, -78, 78),
      })
    },
    zoom(dy: number) {
      if (Number.isFinite(dy)) publish({ ...pose, fov: clamp(pose.fov * Math.exp(dy * 0.001), 28, 78) })
    },
    recall(snapshot: Readonly<Pose>) {
      stop()
      publish({ ...snapshot })
    },
    reset() {
      stop()
      publish(home)
    },
  }
}

export function useTour(active: boolean, initial: Pose = home) {
  const [pose, update] = useState(initial)
  const [controls] = useState(() => tourController(update, initial))
  useEffect(() => {
    if (active) return controls.bind(window, document)
  }, [active, controls])
  return {
    pose,
    look: controls.look,
    zoom: controls.zoom,
    reset: controls.reset,
    recall: controls.recall,
  }
}
