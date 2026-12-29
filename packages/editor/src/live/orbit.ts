import { evaluate, perspective, type Vec3 } from 'everlight-engine/camera'
import type { Camera } from '@everlight/rendering/host'

const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x))
type Orbit = { focus: Vec3; yaw: number; altitude: number; distance: number }
function initial(eye: Vec3, focus: Vec3): Orbit {
  const [x, y, z] = eye.map((v, i) => v - focus[i])
  return {
    focus,
    yaw: Math.atan2(x, z),
    altitude: Math.atan2(y, Math.hypot(x, z)),
    distance: Math.hypot(x, y, z),
  }
}

// The orbit belongs to this viewer. Only its render camera leaves the controller.
export function localOrbit(node: HTMLElement, home: Camera, pivot: Vec3, request: () => void) {
  const start = initial(home.position, pivot)
  const limitDistance = (distance: number) =>
    clamp(distance, start.distance * 0.085, Math.min(20, start.distance * 5))
  let state = start
  let fov = home.fov
  const contacts = new Map<number, PointerEvent>()
  const ctrl = new AbortController()
  const options = { signal: ctrl.signal }
  function update(next: Orbit) {
    const distance = limitDistance(next.distance)
    const low = Math.asin(clamp((0.055 - next.focus[1]) / distance, -0.998, 0.998))
    state = { ...next, distance, altitude: clamp(next.altitude, low, 1.545) }
    request()
  }
  function shift(dx: number, dy: number, distance = state.distance) {
    const { focus, yaw, altitude } = state
    const unit = (2 * Math.tan(fov / 2) * state.distance) / Math.max(1, node.clientHeight)
    const a = Math.sin(yaw),
      b = Math.cos(yaw),
      s = Math.sin(altitude)
    update({
      ...state,
      distance,
      focus: [
        focus[0] - unit * (dx * b + dy * s * a),
        Math.max(0.06, focus[1] + unit * dy * Math.cos(altitude)),
        focus[2] + unit * (dx * a - dy * s * b),
      ],
    })
  }
  function zoom(scale: number, x: number, y: number, dx = 0, dy = 0) {
    const distance = limitDistance(state.distance * scale)
    const rect = node.getBoundingClientRect()
    const k = distance / state.distance - 1
    shift(dx + k * (x - rect.left - rect.width / 2), dy + k * (y - rect.top - rect.height / 2), distance)
  }
  node.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? node.clientHeight : 1)
      zoom(Math.exp(clamp(pixels * (e.ctrlKey ? 0.009 : 0.0016), -0.8, 0.8)), e.clientX, e.clientY)
    },
    { ...options, passive: false },
  )
  node.addEventListener('contextmenu', (e) => e.preventDefault(), options)
  node.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button > 2 || contacts.size >= 2) return
      node.setPointerCapture(e.pointerId)
      contacts.set(e.pointerId, e)
      node.style.cursor = 'grabbing'
    },
    options,
  )
  node.addEventListener(
    'pointermove',
    (e) => {
      const prev = contacts.get(e.pointerId)
      if (!prev) return
      contacts.set(e.pointerId, e)
      const dx = e.clientX - prev.clientX,
        dy = e.clientY - prev.clientY
      if (!dx && !dy) return
      const other = [...contacts.values()].find((p) => p.pointerId !== e.pointerId)
      if (other) {
        const span = (p: PointerEvent) =>
          Math.max(2, Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY))
        zoom(
          span(prev) / span(e),
          (prev.clientX + other.clientX) / 2,
          (prev.clientY + other.clientY) / 2,
          dx / 2,
          dy / 2,
        )
      } else if (e.shiftKey || e.buttons & 6) shift(dx, dy)
      else {
        const rate = Math.PI / Math.max(1, node.clientHeight)
        update({ ...state, yaw: state.yaw - dx * rate, altitude: state.altitude + dy * rate })
      }
    },
    options,
  )
  function release(e: PointerEvent) {
    contacts.delete(e.pointerId)
    if (!contacts.size) node.style.cursor = ''
  }
  node.addEventListener('pointerup', release, options)
  node.addEventListener('pointercancel', release, options)
  node.addEventListener('lostpointercapture', release, options)
  node.addEventListener(
    'dblclick',
    () => {
      state = start
      request()
    },
    options,
  )
  return {
    camera(base: Camera, aspect: number) {
      fov = base.fov
      if (state === start) return base
      const { yaw, altitude, distance, focus } = state
      const result = evaluate(
        {
          mode: 'orbit',
          lens: perspective(fov, base.near),
          offset: [0, 0, distance],
          yaw,
          pitch: -altitude,
        },
        { generation: 0, target: focus },
        { seq: 0, dt: 0, aspect },
      )
      if (!result.ok) return base
      const { position, rotation } = result.value.display
      return { ...base, position, rotation }
    },
    dispose() {
      ctrl.abort()
      contacts.clear()
      node.style.cursor = ''
    },
  }
}
