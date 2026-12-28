// Offline comparison of calibrated linear transects. A display PNG cannot supply
// scene luminance, a camera response or the physical width of a pixel.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const sha = z.string().regex(/^[0-9a-f]{64}$/)
const scale = z.number().positive().finite()
const angles = [15, 45, 75] as const
const sample = z.strictObject({
  source: sha,
  angle: z.union([z.literal(15), z.literal(45), z.literal(75)]),
  linear: z.array(z.number().finite().nonnegative()).min(10),
  card: scale,
  sensorClipped: z.literal(false),
  // Only paint within the frozen mask is counted. Neither lamp nor sky is eligible.
  anyChannel255: z.number().int().nonnegative(),
})
const setup = z.strictObject({
  calibration: sha,
  illumination: sha,
  display: sha,
  mask: sha,
  mmPerPixel: scale,
  validPixels: z.number().int().positive(),
})
const reference = z.strictObject({ setup, readings: z.array(sample).length(9) })
const candidate = z.strictObject({
  setup,
  build: z.string().regex(/^[0-9a-f]{40}$/),
  api: z.enum(['webgl2', 'webgpu']),
  readings: z.array(sample).length(3),
})
type Reading = z.infer<typeof sample>

function median(list: number[]) {
  const sorted = [...list].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2
}

export function profile(reading: Reading, validPixels: number) {
  const { linear, card, anyChannel255 } = sample.parse(reading)
  if (!Number.isSafeInteger(validPixels) || validPixels <= 0 || anyChannel255 > validPixels)
    throw Error('Invalid paint mask')
  const n = Math.floor(linear.length / 10)
  const floor = median([...linear.slice(0, n), ...linear.slice(-n)])
  const peak = linear.reduce((a, b) => Math.max(a, b)) - floor
  if (!(peak > 0 && Number.isFinite(peak / card))) throw Error('Missing highlight')
  const half = floor + peak / 2
  const crossings: number[] = []
  for (let i = 1; i < linear.length; i++) {
    const a = linear[i - 1],
      b = linear[i]
    if (a < half !== b < half) crossings.push(i - 1 + (half - a) / (b - a))
  }
  if (linear[0] >= half || linear.at(-1)! >= half || crossings.length !== 2)
    throw Error('Incomplete or split highlight')
  return {
    widthPx: crossings[1] - crossings[0],
    height: peak / card,
    clipped: anyChannel255 / validPixels,
  }
}
function rows(input: z.infer<typeof reference>, repeats: number) {
  const { validPixels } = input.setup
  const { readings } = input
  if (new Set(readings.map((r) => r.source)).size !== readings.length) throw Error('Reused source')
  if (readings.some((r) => r.linear.length !== readings[0].linear.length))
    throw Error('Unequal transects')
  return angles.map((angle) => {
    const list = readings.filter((r) => r.angle === angle)
    if (list.length !== repeats) throw Error('Wrong repeat count at ' + angle)
    return { angle, values: list.map((r) => profile(r, validPixels)) }
  })
}
function bounds(items: number[], tolerance: number) {
  return [Math.min(...items) - tolerance, Math.max(...items) + tolerance] as const
}

export function calibration(data: unknown) {
  const ref = reference.parse(data)
  const windows = rows(ref, 3).map(({ angle, values }) => {
    const heights = values.map((v) => v.height)
    return {
      angle,
      widthPx: bounds(
        values.map((v) => v.widthPx),
        1,
      ),
      height: bounds(heights, 0.05 * median(heights)),
      clipped: bounds(
        values.map((v) => v.clipped),
        0.005,
      ),
    }
  })
  return { setup: ref.setup, samples: ref.readings[0].linear.length, windows }
}
export function judge(ref: unknown, trial: unknown) {
  const lock = calibration(ref)
  const run = candidate.parse(trial)
  if (
    JSON.stringify(run.setup) !== JSON.stringify(lock.setup) ||
    run.readings[0].linear.length !== lock.samples
  )
    throw Error('Physical scale, calibration, framing or exposure changed')
  const external = new Set(reference.parse(ref).readings.map((r) => r.source))
  if (run.readings.some((r) => external.has(r.source))) throw Error('Reference reused as candidate')
  const observations = rows(run, 1).map(({ angle, values: [actual] }, i) => {
    const missed = (['widthPx', 'height', 'clipped'] as const).filter((name) => {
      const [lower, upper] = lock.windows[i][name]
      return actual[name] < lower || actual[name] > upper
    })
    return { angle, actual, missed }
  })
  return {
    api: run.api,
    build: run.build,
    observations,
    pass: observations.every((r) => !r.missed.length),
  }
}

// Recalculate windows from the archived measurement file before using a pinned seal.
// Publication and custody of the seal belong to the independent reviewer.
if (import.meta.main) {
  const [mode, file, seal, trial, pin, ...unexpected] = process.argv.slice(2)
  if (!file || !seal || unexpected.length) throw Error('Expected measurements and seal')
  const bytes = readFileSync(file)
  const original = JSON.parse(bytes.toString())
  const locked = Buffer.from(JSON.stringify({ source: digest(bytes), ...calibration(original) }) + '\n')
  if (mode === '--seal' && !trial && !pin) {
    writeFileSync(seal, locked, { flag: 'wx' })
    console.log(digest(locked))
  } else if (mode === '--compare' && trial && pin) {
    if (digest(locked) !== pin || !readFileSync(seal).equals(locked)) throw Error('Invalid seal')
    const proposed = readFileSync(trial)
    const result = judge(original, JSON.parse(proposed.toString()))
    console.log(JSON.stringify({ pin, source: digest(proposed), ...result }, null, 2))
    if (!result.pass) process.exitCode = 1
  } else throw Error('Expected --seal measurements seal, or --compare measurements seal trial pin')
}
