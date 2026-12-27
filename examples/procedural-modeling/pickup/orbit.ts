import { Quaternion, Vector3 } from 'three'
import { center, lens, shots, type Shot } from './studio'
import type { Size } from './viewport'

// Coordinates are always relative to the user's pivot. Neither selection nor
// geometry applies auto-fit when a new mesh arrives.
export class Orbit {
  private target = new Vector3(...center)
  private offset = new Vector3()
  constructor(shot: Shot = 'rear') {
    this.preset(shot)
  }
  preset(shot: Shot) {
    this.target.set(...center)
    this.offset.fromArray(shots[shot].eye).sub(this.target)
  }
  camera([width, height]: Size) {
    return lens(this.offset.clone().add(this.target).toArray(), this.target.toArray(), width / height)
  }
  zoom(steps: number) {
    const d = this.offset.length() * Math.exp(Math.max(-1, Math.min(1, steps * 0.00125)))
    this.offset.setLength(Math.max(0.9, Math.min(29, d)))
  }
  rotate(dx: number, dy: number) {
    const p = this.offset,
      r = p.length()
    const yaw = Math.atan2(p.x, p.z) - dx * 0.0065
    const pitch = Math.max(-0.065, Math.min(1.46, Math.asin(p.y / r) + dy * 0.0065))
    const planar = r * Math.cos(pitch)
    p.set(Math.sin(yaw) * planar, Math.sin(pitch) * r, Math.cos(yaw) * planar)
  }
  pan(dx: number, dy: number, size: Size) {
    const camera = this.camera(size)
    const distance = (2 * this.offset.length() * Math.tan(camera.fov / 2)) / size[1]
    this.target.add(
      new Vector3(-dx, dy, 0)
        .applyQuaternion(new Quaternion(...camera.rotation))
        .multiplyScalar(distance),
    )
  }
}
export function navigation(
  canvas: HTMLCanvasElement,
  orbit: Orbit,
  change: () => void,
  pick: (x: number, y: number, through: boolean) => void,
  home: () => void,
) {
  const listeners = new AbortController()
  const { signal } = listeners
  let cursor: { x: number; y: number; travel: number; pan: boolean; id: number } | undefined
  canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (cursor || e.button > 2) return
      canvas.focus({ preventScroll: true })
      canvas.setPointerCapture(e.pointerId)
      cursor = {
        x: e.clientX,
        y: e.clientY,
        travel: 0,
        pan: e.button !== 0 || e.shiftKey,
        id: e.pointerId,
      }
    },
    { signal },
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (cursor?.id !== e.pointerId) return
      const dx = e.clientX - cursor.x,
        dy = e.clientY - cursor.y
      cursor.x = e.clientX
      cursor.y = e.clientY
      cursor.travel += Math.hypot(dx, dy)
      if (cursor.travel < 3) return
      if (cursor.pan) orbit.pan(dx, dy, [canvas.clientWidth, canvas.clientHeight])
      else orbit.rotate(dx, dy)
      change()
    },
    { signal },
  )
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (cursor?.id !== e.pointerId) return
      if (cursor.travel < 3 && !cursor.pan) {
        const r = canvas.getBoundingClientRect()
        pick((e.clientX - r.x) / r.width, (e.clientY - r.y) / r.height, e.altKey)
      }
      cursor = undefined
    },
    { signal },
  )
  canvas.addEventListener(
    'lostpointercapture',
    () => {
      cursor = undefined
    },
    { signal },
  )
  canvas.addEventListener('dblclick', home, { signal })
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      orbit.zoom(e.deltaY * (e.deltaMode === 1 ? 16 : 1))
      change()
    },
    { passive: false, signal },
  )
  canvas.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Home') home()
      else if (e.key === '+' || e.key === '=') orbit.zoom(-110)
      else if (e.key === '-') orbit.zoom(110)
      else if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        const dx = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0
        const dy = e.key === 'ArrowDown' ? 19 : e.key === 'ArrowUp' ? -19 : 0
        if (e.shiftKey) orbit.pan(dx, dy, [canvas.clientWidth, canvas.clientHeight])
        else orbit.rotate(dx, dy)
      } else return
      e.preventDefault()
      change()
    },
    { signal },
  )
  return () => listeners.abort()
}
