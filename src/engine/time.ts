import type { World, Vec3, Pose } from './world.js'
import { pigments } from './pigments.js'
import { timeline, type Timeline } from './composition/frame.js'
export const defaultLayers = Object.freeze({
  rock: 1,
  gravel: 1,
  sand: 1,
  lichen: 1,
  detail: 1,
  height: 51,
})
export const defaultMist = Object.freeze({ height: 216, radius: 180, density: 0.85 })
export const defaultCloudBase = 880
export const defaultCurrent = Object.freeze({ heading: 270, speed: 1.24 })
// Effective RGB extinction in inverse metres for clear, blue-green river water.
export const defaultWaterExtinction = Object.freeze([2.25, 1.02, 0.84] as const)
export const clamp = (x: number, min = 0, max = 1) => Math.min(max, Math.max(min, x))
export const rad = (x: number) => (x * Math.PI) / 180
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (a: number, b: number, t: number) => {
  const x = clamp((t - a) / (b - a))
  return x * x * (3 - 2 * x)
}

// Cubic Hermite with tangents in units per second, including unequal key spacing.
export function cameraAt(keys: World['camera'], seconds: number): Pose {
  let i = 0
  while (i + 2 < keys.length && keys[i + 1].at < seconds) i++
  const a = keys[Math.max(0, i - 1)],
    b = keys[i],
    c = keys[i + 1],
    d = keys[Math.min(keys.length - 1, i + 2)]
  const dt = c.at - b.at,
    u = clamp((seconds - b.at) / dt)
  function sample(p: number, q: number, r: number, s: number) {
    if (u === 0) return q
    if (u === 1) return r
    const m = ((r - p) * dt) / (c.at - a.at),
      n = ((s - q) * dt) / (d.at - b.at)
    return mix(q, r, u * u * (3 - 2 * u)) + u * (1 - u) * ((1 - u) * m - u * n)
  }
  const vector = (k: 'eye' | 'target') =>
    b[k].map((v, j) => sample(a[k][j], v, c[k][j], d[k][j])) as Vec3
  return {
    eye: vector('eye'),
    target: vector('target'),
    fov: clamp(sample(a.fov, b.fov, c.fov, d.fov), 10, 110),
  }
}
export function evaluate(world: World, seconds: number, manual?: Pose, playback?: Timeline) {
  const t = clamp(seconds, 0, world.camera.at(-1)!.at)
  const score = world.simulation
  const active =
    score && score.enabled !== false
      ? (playback?.score === score && playback.seed === world.seed
          ? playback
          : timeline(score, world.seed)
        ).sample(world, t)
      : world
  const e = active.environment,
    az = rad(e.azimuth),
    el = rad(e.elevation)
  const sun: Vec3 = [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)]
  return {
    t,
    pose: manual ?? cameraAt(world.camera, t),
    ...(world.projection && { projection: world.projection }),
    sun,
    drift: t * e.wind,
    snowLine: world.terrain.snowLine,
    snowDrift: world.terrain.snowDrift ?? 0,
    strata: world.terrain.strata,
    cover: world.terrain.cover ?? 0.7,
    grassHeight: world.terrain.elevation?.alpine?.grassHeight ?? 0.195,
    turfDepth: world.terrain.elevation?.alpine?.turfDepth ?? 0,
    materialLayers: { ...defaultLayers, ...world.terrain.materialLayers },
    wetness: world.terrain.wetness ?? 0.5,
    weathering: world.terrain.weathering ?? 0,
    pigments: pigments(world),
    mist: e.mist ?? defaultMist,
    cloudBase: e.cloudBase ?? defaultCloudBase,
    current: world.water?.current ?? defaultCurrent,
    ripples: world.water?.ripples ?? 1,
    shoreDepth: world.water?.shoreDepth ?? 0,
    extinction: world.water?.extinction ?? defaultWaterExtinction,
    sediment: world.water?.sediment?.density ?? 0,
    environment: e,
    render: active.render,
  }
}

export type Frame = ReturnType<typeof evaluate>

export const fps = 24
export class Transport {
  // Store fractional 24 Hz frames. Realtime playback remains continuous,
  // and advancing 1/24 second adds exactly one tick even at a loop seam.
  private ticks = 0
  get time() {
    return this.ticks === this.duration * fps ? this.duration : this.ticks / fps
  }
  set time(seconds: number) {
    this.ticks = seconds * fps
  }
  playing = false
  rate = 1
  loop = true
  constructor(public duration: number) {}
  seek(t: number) {
    this.time = clamp(t, 0, this.duration)
  }
  play() {
    if (this.time >= this.duration) this.time = 0
    this.playing = true
  }
  advance(delta: number) {
    if (!this.playing) return
    const next = this.ticks + Math.max(0, delta) * fps * this.rate
    const end = this.duration * fps
    if (next >= end && !this.loop) this.playing = false
    this.ticks = clamp(this.loop && end > 0 ? next % end : next, 0, end)
  }
}
export class FlyCamera {
  private floor?: (x: number, z: number) => number
  private offset = 1.7
  get clearance() {
    return this.floor ? this.offset : undefined
  }
  follow(floor?: (x: number, z: number) => number, clearance = 1.7) {
    if (!Number.isFinite(clearance)) throw new RangeError('지표 위 높이를 확인하세요.')
    this.floor = floor
    if (floor) this.align(clearance)
  }
  private align(clearance: number) {
    this.offset = clamp(clearance, 1, 4000)
    this.eye[0] = clamp(this.eye[0], -16000, 16000)
    this.eye[2] = clamp(this.eye[2], -16000, 16000)
    this.eye[1] = this.floor!(this.eye[0], this.eye[2]) + this.offset
  }
  private focus: number
  yaw: number
  pitch: number
  eye: Vec3
  fov: number
  constructor(pose: Pose) {
    this.eye = [...pose.eye]
    this.fov = pose.fov
    const [x, y, z] = pose.target.map((a, i) => a - this.eye[i])
    this.focus = Math.hypot(x, y, z)
    this.yaw = Math.atan2(x, -z)
    this.pitch = Math.atan2(y, Math.hypot(x, z))
  }
  look(x: number, y: number) {
    this.yaw += x * 0.003
    this.pitch = clamp(this.pitch - y * 0.003, -1.56, 1.56)
  }
  move(forward: number, right: number, up: number, distance: number) {
    const d = distance / Math.max(1, Math.hypot(forward, right, up))
    const s = Math.sin(this.yaw),
      c = Math.cos(this.yaw),
      h = this.floor ? 1 : Math.cos(this.pitch)
    this.eye[0] += d * (s * h * forward + c * right)
    this.eye[2] += d * (-c * h * forward + s * right)
    if (this.floor) this.align(this.offset + d * up)
    else this.eye[1] += d * (Math.sin(this.pitch) * forward + up)
  }
  pose(): Pose {
    const [x, y, z] = this.eye,
      h = Math.cos(this.pitch) * this.focus
    return {
      eye: [x, y, z],
      target: [
        x + Math.sin(this.yaw) * h,
        y + Math.sin(this.pitch) * this.focus,
        z - Math.cos(this.yaw) * h,
      ],
      fov: this.fov,
    }
  }
}

// Three's projection keeps the vertical angle fixed as the viewport changes.
// tan(horizontal / 2) = (width / height) * tan(vertical / 2).
function convertFov(degrees: number, scale: number) {
  if (
    !Number.isFinite(degrees) ||
    degrees <= 0 ||
    degrees >= 180 ||
    !(scale > 0) ||
    !Number.isFinite(scale)
  )
    throw new RangeError('시야각은 0~180° 사이, 화면비는 양수여야 합니다.')
  return (360 / Math.PI) * Math.atan(Math.tan(rad(degrees) / 2) * scale)
}
export const verticalFov = (horizontal: number, aspect: number) => convertFov(horizontal, 1 / aspect)
export const horizontalFov = (vertical: number, aspect: number) => convertFov(vertical, aspect)
