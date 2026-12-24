import type { Species } from './species'
import type { Element } from './spell'

// Every short sound is a pure function of a name: samples in, no device. The
// animals are source-filter models (a glottal pulse through formants), the
// weapons are heavy machinery: capacitors, discharges, pressure and rumble.
export const sampleRate = 32000
type Wave = Float32Array<ArrayBuffer>
const tau = Math.PI * 2
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
function grain(seed: number) {
  let s = (seed * 2654435761) >>> 0 || 1
  return () => {
    s ^= s << 13
    s >>>= 0
    s ^= s >>> 17
    s ^= s << 5
    s >>>= 0
    return s / 2147483648 - 1
  }
}
const make = (seconds: number, sample: (t: number, i: number) => number): Wave =>
  Float32Array.from({ length: Math.round(seconds * sampleRate) }, (_, i) => sample(i / sampleRate, i))
const mix = (...parts: readonly (readonly [Wave, number, number?])[]): Wave => {
  const out = new Float32Array(Math.max(...parts.map(([w, , at = 0]) => w.length + Math.round(at * sampleRate))))
  for (const [w, gain, at = 0] of parts) {
    const o = Math.round(at * sampleRate)
    for (let i = 0; i < w.length; i++) out[i + o] += w[i] * gain
  }
  return out
}
/** Resonant band; the centre may move while it rings. */
function band(input: Wave, centre: number | ((t: number) => number), q: number): Wave {
  const out = new Float32Array(input.length)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, b0 = 0, a1 = 0, a2 = 0
  for (let i = 0; i < input.length; i++) {
    if (i % 32 === 0) {
      const f = clamp(typeof centre === 'number' ? centre : centre(i / sampleRate), 20, sampleRate * 0.45)
      const w = (tau * f) / sampleRate, alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha
      b0 = alpha / a0
      a1 = (-2 * Math.cos(w)) / a0
      a2 = (1 - alpha) / a0
    }
    const x = input[i], y = b0 * x - b0 * x2 - a1 * y1 - a2 * y2
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    out[i] = y
  }
  return out
}
function low(input: Wave, cutoff: number | ((t: number) => number)): Wave {
  const out = new Float32Array(input.length)
  let a = 0, b = 0
  for (let i = 0; i < input.length; i++) {
    const f = typeof cutoff === 'number' ? cutoff : cutoff(i / sampleRate)
    const k = 1 - Math.exp((-tau * Math.max(20, f)) / sampleRate)
    a += (input[i] - a) * k
    b += (a - b) * k
    out[i] = b
  }
  return out
}
/** Open air: a few late reflections and a dark, quickly thinning tail. */
function outdoors(input: Wave, seconds: number, amount: number): Wave {
  const out = new Float32Array(input.length + Math.round(seconds * sampleRate))
  out.set(input)
  for (const [delay, gain] of [[0.031, 0.62], [0.047, 0.55], [0.071, 0.5], [0.113, 0.44]] as const) {
    const d = Math.round(delay * sampleRate), decay = 0.001 ** (delay / seconds)
    const line = new Float32Array(d)
    let damp = 0
    for (let i = 0; i < out.length; i++) {
      const y = line[i % d]
      damp += (y - damp) * 0.32
      line[i % d] = (i < input.length ? input[i] : 0) + damp * decay
      out[i] += y * gain * amount * 0.35
    }
  }
  return out
}
/** Remove any offset, set the peak, and fade both ends to silence. */
function finish(w: Wave, peak: number): Wave {
  let mean = 0, top = 0
  for (const x of w) mean += x
  mean /= w.length
  for (let i = 0; i < w.length; i++) top = Math.max(top, Math.abs((w[i] -= mean)))
  const edge = Math.round(0.004 * sampleRate), out = Math.round(Math.min(0.05, w.length / sampleRate / 4) * sampleRate)
  for (let i = 0; i < w.length; i++)
    w[i] *= (peak / (top || 1)) * Math.min(1, i / edge) * Math.min(1, (w.length - 1 - i) / out)
  return w
}
const noise = (seconds: number, seed: number, shape: (t: number) => number = () => 1) => {
  const g = grain(seed)
  return make(seconds, (t) => g() * shape(t))
}
const tone = (seconds: number, pitch: (t: number) => number, shape: (t: number) => number, form: (p: number) => number = (p) => Math.sin(tau * p)) => {
  let phase = 0
  return make(seconds, (t) => {
    phase += pitch(t) / sampleRate
    return form(phase % 1) * shape(t)
  })
}
/** Glottal pulse with breath, through three formants. */
function throat(
  seconds: number, seed: number, pitch: (t: number) => number, shape: (t: number) => number,
  formants: readonly (readonly [number | ((t: number) => number), number, number])[], breath = 0.12,
) {
  const g = grain(seed)
  let jitter = 0
  const source = tone(seconds, (t) => {
    jitter += (g() - jitter) * 0.02
    return pitch(t) * (1 + jitter * 0.12)
  }, shape, (p) => (p < 0.6 ? 3 * (p / 0.6) ** 2 - 2 * (p / 0.6) ** 3 : 1 - ((p - 0.6) / 0.4) ** 2) - 0.45)
  for (let i = 0; i < source.length; i++) source[i] += g() * breath * shape(i / sampleRate)
  return mix(...formants.map(([f, q, gain]) => [band(source, f, q), gain] as const))
}
const swell = (length: number, attack: number, release: number) => (t: number) =>
  clamp(t / attack) * clamp((length - t) / release)
const decay = (rate: number, attack = 0.002) => (t: number) => clamp(t / attack) * Math.exp(-t * rate)

export const calls: Record<Species['call'], () => Wave> = {
  // A llama hums through its nose, rising a little, as if it had a question.
  hum: () => throat(1.05, 3, (t) => 205 + 46 * t + 20 * Math.sin(t * 5) + 5 * Math.sin(tau * 6.2 * t), swell(1.05, 0.16, 0.34), [[330, 5, 1], [820, 6, 0.42], [2300, 8, 0.1]], 0.05),
  thump: () => mix([tone(0.2, (t) => 96 - 190 * t, decay(26)), 1], [low(noise(0.12, 5, decay(50)), 900), 0.9]),
  bark: () => throat(0.34, 7, (t) => 640 - 720 * t, (t) => decay(10, 0.012)(t), [[900, 3, 1], [1750, 4, 0.8], [3100, 5, 0.3]], 0.5),
  grunt: () => {
    const pulse = (t: number) => (0.35 + 0.65 * Math.max(0, Math.sin(tau * 5.2 * t)) ** 0.6) * swell(1.3, 0.05, 0.4)(t)
    return throat(1.3, 9, (t) => 74 - 16 * t, pulse, [[160, 2.5, 1.3], [390, 3, 0.9], [900, 4, 0.25]], 0.25)
  },
  groan: () => throat(1.5, 11, (t) => 118 + 42 * Math.sin(t * 2.3) - 22 * t, (t) => swell(1.5, 0.2, 0.5)(t) * (0.8 + 0.2 * Math.sin(tau * 17 * t)), [[(t) => 420 + 260 * Math.sin(t * 2.1), 3.5, 1], [1150, 4, 0.5], [2500, 6, 0.14]], 0.2),
  bleat: () => throat(0.95, 13, (t) => 335 - 60 * t + 16 * Math.sin(tau * 9 * t), (t) => swell(0.95, 0.05, 0.3)(t) * (0.55 + 0.45 * Math.sin(tau * 9 * t)), [[720, 4, 1], [1500, 5, 0.75], [2700, 6, 0.3]], 0.16),
  meow: () => throat(0.78, 17, (t) => 430 + 330 * Math.sin(Math.PI * clamp(t / 0.74) ** 0.7), swell(0.78, 0.07, 0.3), [[(t) => 620 + 900 * Math.sin(Math.PI * clamp(t / 0.7)), 4, 1], [2300, 5, 0.45], [3600, 7, 0.16]], 0.07),
}
export type Step = 'grass' | 'sand' | 'snow' | 'leaves' | 'water'
const steps: Record<Step, () => Wave> = {
  grass: () => mix([band(noise(0.13, 21, (t) => decay(34, 0.012)(t)), 2700, 0.8), 1], [tone(0.09, () => 92, decay(46)), 0.35]),
  sand: () => band(noise(0.2, 22, (t) => decay(20, 0.03)(t)), 1500, 0.6),
  snow: () => {
    const g = grain(23)
    return mix([band(make(0.21, (t) => (g() > 0.55 ? g() : 0) * swell(0.21, 0.02, 0.12)(t)), 1900, 1.3), 1], [band(noise(0.2, 24, decay(18, 0.02)), 620, 1), 0.7])
  },
  leaves: () => {
    const g = grain(25)
    return band(make(0.24, (t) => (g() > 0.86 ? g() * 2 : g() * 0.16) * decay(12, 0.008)(t)), 3700, 0.7)
  },
  water: () => mix([band(noise(0.26, 26, decay(15, 0.012)), (t) => 900 + 2600 * t, 1.4), 1], [tone(0.16, (t) => 420 + 2100 * t, decay(24)), 0.35]),
}
/** What each energy sounds like when it lands. */
const impacts: Record<Element, () => Wave> = {
  fire: () => mix([low(noise(0.62, 31, decay(7, 0.012)), (t) => 2600 * Math.exp(-t * 5) + 180), 1.5], [tone(0.3, (t) => 78 - 90 * t, decay(11)), 0.9]),
  ice: () => {
    const shards = Array.from({ length: 9 }, (_, i) => [tone(0.22, () => 2300 + ((i * 977) % 3900), decay(24 + i * 3)), 0.24, i * 0.017] as const)
    return mix([band(noise(0.09, 32, decay(60)), 5200, 0.8), 1.2], ...shards)
  },
  bolt: () => {
    const g = grain(33)
    let gate = 0
    return mix(
      [make(0.32, (t, i) => (i % 90 === 0 && (gate = g() > 0.1 ? 1 : 0.1), g() * gate * decay(12)(t))), 0.8],
      [tone(0.3, () => 110, decay(11), (p) => (p < 0.5 ? 1 : -1)), 0.35],
      [tone(0.05, (t) => 3800 - 60000 * t, decay(70)), 0.8],
    )
  },
  venom: () => mix([band(noise(0.32, 34, decay(13, 0.01)), (t) => 520 + 900 * Math.sin(t * 30) ** 2, 3), 1.5], [tone(0.2, (t) => 190 + 520 * t, decay(17)), 0.55]),
  gravity: () => mix([tone(0.95, (t) => 64 * Math.exp(-t * 1.1) + 5 * Math.sin(tau * 4 * t), decay(3.7, 0.04)), 1.3], [low(noise(0.8, 35, swell(0.8, 0.25, 0.4)), 210), 1.1]),
  light: () => mix([tone(0.42, (t) => 860 - 420 * t, decay(9)), 0.5], [tone(0.42, (t) => 1293 - 500 * t, decay(11)), 0.35], [band(noise(0.2, 36, decay(26)), 3100, 1), 0.7]),
  wind: () => band(noise(0.55, 37, swell(0.55, 0.12, 0.36)), (t) => 420 + 1500 * Math.sin(Math.PI * clamp(t / 0.5)), 1.1),
}
export const recipes = {
  ...Object.fromEntries(Object.entries(calls).map(([k, make_]) => ['call-' + k, () => finish(make_(), 0.72)])),
  ...Object.fromEntries(Object.entries(steps).map(([k, make_]) => ['step-' + k, () => finish(make_(), 0.6)])),
  ...Object.fromEntries(Object.entries(impacts).map(([k, make_]) => ['hit-' + k, () => finish(outdoors(make_(), 0.35, 0.5), 0.8)])),
  // Two-note phrases of three imagined small birds, never the same bar twice.
  ...Object.fromEntries(
    [0, 1, 2].map((n) => [
      'bird-' + n,
      () =>
        finish(
          outdoors(
            mix(...Array.from({ length: 4 + n * 2 }, (_, i) => [
              tone(0.075 + 0.03 * n, (t) => 3300 + n * 720 + (i % 2 ? -1 : 1) * 5200 * t + 260 * Math.sin(tau * (22 + 9 * n) * t), swell(0.075 + 0.03 * n, 0.012, 0.03)),
              0.6 + 0.1 * (i % 3), i * (0.13 - n * 0.022) + (i > 2 ? 0.09 : 0),
            ] as const)), 0.6, 0.5), 0.5),
    ]),
  ),
  insects: () => finish(make(1.7, (t) => Math.sin(tau * 4650 * t) * (Math.sin(tau * 31 * t) > 0.1 ? 1 : 0.03) * (Math.sin(tau * 2.1 * t) > -0.2 ? 1 : 0) * swell(1.7, 0.2, 0.4)(t)), 0.3),
  charge: () => {
    // Capacitors: a whine climbing against mains hum, tightening flutter.
    const n = 1.6
    return finish(mix(
      [tone(n, (t) => 130 * 2 ** (t * 2.2), (t) => clamp(t / n) ** 1.4 * clamp((n - t) / 0.02), (p) => 2 * p - 1), 0.3],
      [tone(n, (t) => 520 * 2 ** (t * 1.7), (t) => (clamp(t / n) ** 2 * (0.7 + 0.3 * Math.sin(tau * (8 + 20 * t) * t))) * clamp((n - t) / 0.02)), 0.5],
      [band(noise(n, 41, (t) => clamp(t / n) ** 2 * clamp((n - t) / 0.02)), (t) => 900 + 3000 * t, 2), 0.8],
      [tone(n, () => 60, (t) => 0.5 * clamp(t / 0.4) * clamp((n - t) / 0.02), (p) => Math.tanh(4 * Math.sin(tau * p))), 0.4],
    ), 0.6)
  },
  laser: () => finish(outdoors(mix(
    [tone(0.5, (t) => 2700 * Math.exp(-t * 26) + 170, (t) => decay(6.5)(t), (p) => 2 * p - 1), 0.62],
    [tone(0.5, (t) => 2714 * Math.exp(-t * 25) + 176, (t) => decay(6.5)(t), (p) => 2 * p - 1), 0.5],
    [low(noise(0.55, 42, decay(7)), (t) => 7500 * Math.exp(-t * 7) + 300), 1.5],
    [tone(0.6, (t) => 58 - 24 * t, decay(5.5)), 1.2],
  ), 0.8, 0.8), 0.92),
  release: () => finish(mix([tone(0.16, (t) => 980 * Math.exp(-t * 15) + 130, decay(22)), 0.8], [band(noise(0.13, 43, decay(34)), 1700, 0.8), 0.9]), 0.55),
  // An electromagnetic thud: short ring, no bell.
  shield: () => finish(mix([tone(0.24, (t) => 330 + 640 * Math.exp(-t * 40) + 24 * Math.sin(tau * 70 * t), decay(20)), 0.8], [tone(0.1, (t) => 88 - 260 * t, decay(38)), 0.9], [band(noise(0.06, 44, decay(80)), 2600, 1), 0.9]), 0.7),
  break: () => finish(outdoors(mix([band(noise(0.32, 45, decay(13)), (t) => 5200 - 9000 * t, 1.2), 1.4], [tone(0.4, (t) => 620 * Math.exp(-t * 9) + 50, decay(9)), 0.7]), 0.5, 0.6), 0.8),
  gravity: () => finish(mix([tone(1.7, (t) => 41 + 9 * Math.sin(tau * 1.7 * t) - 6 * t, swell(1.7, 0.35, 0.7)), 1], [tone(1.7, (t) => 82 + 18 * Math.sin(tau * 1.7 * t) - 12 * t, swell(1.7, 0.35, 0.7)), 0.4], [low(noise(1.7, 46, swell(1.7, 0.7, 0.5)), (t) => 120 + 260 * t), 0.9]), 0.85),
  explosion: () => finish(outdoors(mix(
    [low(noise(1.1, 47, decay(4.4)), (t) => 5200 * Math.exp(-t * 9) + 130), 2.1],
    [tone(0.9, (t) => 96 * Math.exp(-t * 4.5) + 27, decay(4.2)), 1.5],
    [noise(0.02, 48, decay(160, 0.0005)), 0.8],
  ), 2.3, 0.95), 0.96),
  thunder: () => finish(outdoors(mix(
    [noise(0.12, 49, decay(34, 0.0008)), 1], [low(noise(1.4, 50, (t) => decay(2.9)(t) * (0.6 + 0.4 * Math.sin(t * 31) * Math.sin(t * 17))), (t) => 2600 * Math.exp(-t * 6) + 150), 2],
  ), 2.4, 0.9), 0.9),
  gust: () => finish(band(noise(0.9, 51, swell(0.9, 0.25, 0.55)), (t) => 300 + 900 * Math.sin(Math.PI * clamp(t / 0.9)), 0.9), 0.5),
  pick: () => finish(mix([tone(0.07, () => 620, decay(60)), 0.7], [band(noise(0.04, 52, decay(110)), 2400, 1), 0.6]), 0.4),
} as Record<string, () => Wave>
export type Voice = keyof typeof recipes
