// World-fixed snowpack. Easting and northing are metres. R stores depth
// above the steel deck in millimetres. G records irreversible compaction.
// A stride is a local update, independent of the number of previous steps.
export const deck = { x: -6.9, d: 0.5, width: 8.18, length: 51.5, columns: 768, rows: 4096 } as const
const dx = deck.width / deck.columns,
  dz = deck.length / deck.rows
const clamp = (x: number) => Math.max(0, Math.min(1, x))
const fade = (t: number) => t * t * (3 - 2 * t)
function hash(x: number, z: number) {
  let k = Math.imul(x, 92837111) ^ Math.imul(z, 689287499)
  k = Math.imul(k ^ (k >>> 16), 0x7feb352d)
  k = Math.imul(k ^ (k >>> 15), 0x846ca68b)
  return ((k ^ (k >>> 16)) >>> 0) / 4294967296
}
function noise(x: number, z: number) {
  const a = Math.floor(x),
    b = Math.floor(z)
  const u = fade(x - a),
    v = fade(z - b)
  return (
    (hash(a, b) * (1 - u) + hash(a + 1, b) * u) * (1 - v) +
    (hash(a, b + 1) * (1 - u) + hash(a + 1, b + 1) * u) * v
  )
}
export type Step = { x: number; d: number; angle: number; side: number }
export type Patch = { left: number; top: number; width: number; height: number }
export function packedSnow() {
  return new Uint8Array(deck.columns * deck.rows * 2)
}
export function offset(x: number, d: number) {
  const i = Math.floor((x - deck.x) / dx),
    j = Math.floor((d - deck.d) / dz)
  if (i < 0 || j < 0 || i >= deck.columns || j >= deck.rows) return -1
  return (j * deck.columns + i) * 2
}

// The heel and forefoot load separate lobes. Snow leaves the contact
// region, raising a broken rim. Overlapping prints saturate at the deck.
export function press(snow: Uint8Array, step: Step, strength = 1): Patch | undefined {
  const { x, d, angle, side } = step
  if (!Number.isFinite(x + d + angle + side + strength) || offset(x, d) < 0 || strength <= 0) return
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const left = Math.max(0, Math.floor((x - deck.x - 0.235) / dx))
  const top = Math.max(0, Math.floor((d - deck.d - 0.235) / dz))
  const right = Math.min(deck.columns, Math.ceil((x - deck.x + 0.235) / dx))
  const bottom = Math.min(deck.rows, Math.ceil((d - deck.d + 0.235) / dz))
  for (let j = top; j < bottom; j++)
    for (let i = left; i < right; i++) {
      const a = deck.x + (i + 0.5) * dx - x,
        b = deck.d + (j + 0.5) * dz - d
      const u = (a * c - b * s) * side,
        t = a * s + b * c
      const heel = Math.hypot(u / 0.057, (t + 0.098) / 0.063)
      const toe = Math.hypot((u + 0.004) / 0.065, (t - 0.066) / 0.104)
      const arch = Math.hypot((u - 0.015) / 0.044, (t + 0.025) / 0.067)
      const dist = Math.min(heel, toe, arch) + 0.18 * (hash(i, j) - 0.5)
      if (dist >= 1.72) continue
      const k = 2 * (j * deck.columns + i)
      const pressure = fade(clamp((1.21 - dist) / 0.54))
      const lug =
        (Math.cos((t + 0.53 * Math.abs(u)) * 161) > 0.08 ? 0.17 : 0) + (Math.abs(u) > 0.041 ? 0.1 : 0)
      const amount = clamp(pressure * strength * (0.82 + lug))
      const fresh = 1 - snow[k + 1] / 255
      const drop = Math.min(46, Math.max(0, snow[k] - 3) * 0.86) * amount * (0.24 + 0.76 * fresh)
      // A second impression compacts the lip. Once the loose powder is
      // exhausted the same stamp cannot keep growing a ridge on the spot.
      const push = Math.exp(-(((dist - 1.23) * 4.6) ** 2)) * clamp(strength)
      const rim = push * (5 + hash(j, i) * 10) * clamp(3 * fresh - 2)
      snow[k] = Math.round(Math.max(2, Math.min(238, snow[k] - drop + rim)))
      snow[k + 1] = Math.round(255 * (1 - fresh * (1 - Math.max(amount, push * 0.24))))
    }
  return { left, top, width: right - left, height: bottom - top }
}

export function laySnow() {
  const snow = packedSnow()
  for (let j = 0; j < deck.rows; j++) {
    const d = deck.d + (j + 0.5) * dz
    for (let i = 0; i < deck.columns; i++) {
      const x = deck.x + (i + 0.5) * dx,
        k = (j * deck.columns + i) * 2
      const edge = Math.min(x - deck.x, deck.x + deck.width - x)
      const wind = noise(0.86 * x + 0.13 * d, d * 0.4)
      const drift = noise(3.94 * x + 0.7 * d, 1.24 * d)
      const grit = noise(x * 20 + d * 0.8, d * 8)
      // Wind leaves patches of exposed grit across the traffic lanes.
      // Distort and interrupt the streaks so they do not become tyre tracks.
      const bank = (68 + 68 * wind + 24 * drift) * Math.exp(-edge * (2.65 + 2 * wind))
      const road = x + 2.42 + 0.57 * (wind - 0.5) + 0.58 * (drift - 0.5)
      const path = Math.max(
        0.81 * Math.exp(-((road + 0.87) ** 2) * 2.1),
        Math.exp(-((road - 1.12) ** 2) * 1.5),
      )
      const other = Math.exp(-((x + 5.64 - 0.28 * Math.cos(d * 0.83)) ** 2) * 4) * 0.7
      const packed = clamp(
        (Math.max(path, other) + 0.33 * drift + 0.16 * wind - 0.29) * (0.75 + 0.65 * grit),
      )
      const scratch =
        0.42 * noise(24 * x + 1.36 * d + drift, 3.17 * d) +
        0.27 * grit +
        0.2 * noise(6 * x, 2.15 * d) +
        0.11 * hash(i, j)
      const scour =
        clamp((scratch - 0.582) * 7.9) *
        (0.47 + 0.72 * packed) *
        (1 - 0.81 * Math.exp(-((x + 2.03 + 0.42 * Math.sin(0.298 * d)) ** 2) * 6))
      const depth = 33 + 20 * wind + 11 * drift + 7 * grit + bank - 14 * packed - 32 * scour
      snow[k] = Math.round(Math.max(2, Math.min(222, depth)))
      snow[k + 1] = Math.round(255 * Math.min(0.54, 0.14 * packed + 0.41 * scour))
    }
  }
  return snow
}

export function trails(snow: Uint8Array) {
  const route: Step[] = []
  for (const [lane, begin, end, power] of [
    [-2.03, 0.8, 29, 1.13],
    [-3.53, 1.77, 20.18, 0.74],
    [-5.74, 7.08, 31, 0.61],
  ]) {
    let i = 0
    for (let d = begin; d < end; d += 0.59 + 0.14 * hash(i, 473)) {
      const side = i++ & 1 ? 1 : -1
      const x = lane + 0.117 * side - 0.42 * Math.sin(0.298 * d) + 0.11 * (hash(i, 17) - 0.5)
      const angle = -0.125 * Math.cos(0.298 * d) + side * 0.1 + 0.16 * (hash(i, 8) - 0.5)
      const step = { x, d, angle, side }
      press(snow, step, power * (0.79 + 0.21 * hash(i, Math.round(-lane * 10))))
      route.push(step)
    }
  }
  return route
}

// World-space step ruler for pointer paths and keyboard walking.
export const strideMetres = 0.635
export class Steps {
  private side = 1
  private remainder = 0
  private last?: [number, number]
  reset() {
    this.last = undefined
    this.side = 1
    this.remainder = 0
  }
  move(x: number, d: number, put: (s: Step) => void) {
    if (!Number.isFinite(x + d) || offset(x, d) < 0) {
      this.reset()
      return
    }
    const start = this.last
    this.last = [x, d]
    const place = (x: number, d: number, angle: number) => {
      const side = this.side
      put({
        x: x + 0.106 * side * Math.cos(angle),
        d: d - 0.106 * side * Math.sin(angle),
        side,
        angle: angle + 0.105 * side,
      })
      this.side *= -1
    }
    if (!start) {
      place(x, d, 0)
      return
    }
    const u = x - start[0],
      v = d - start[1],
      length = Math.hypot(u, v)
    if (length < 1e-9) return
    const angle = Math.atan2(u, v)
    const stride = strideMetres
    for (let r = stride - this.remainder; r <= length; r += stride)
      place(start[0] + (u * r) / length, start[1] + (v * r) / length, angle)
    this.remainder = (this.remainder + length) % stride
  }
}
