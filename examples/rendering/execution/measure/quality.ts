import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { PNG } from 'pngjs'
import { frames, staticEnd, type Frame, type Scene, scenes } from './day'
import { distribution } from './stats'

type Reading = {
  kind: string
  api: string
  browser: string
  adapter: { adapter: { vendor: string; name: string; fallback: boolean } }
  data: { name: Scene; config: (typeof scenes)[Scene]; runs: { role: string; sequence: Frame[] }[] }
}
const trace = ({ seq, tick, revision, through, position, direction, drift }: Frame) => ({
  seq,
  tick,
  revision,
  through,
  position,
  direction,
  drift,
})
const schedule = ({ sky, age, published }: Frame) => ({ sky, age, published })

function read(path: string) {
  const { kind, api, browser, adapter, data }: Reading = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(kind, 'day')
  const capture = data.runs.find((r) => r.role === 'capture')!.sequence
  assert.equal(capture.length, frames)
  assert.deepEqual(data.config, scenes[data.name])
  const inputs = capture.map(trace),
    history = capture.map(schedule)
  for (const [i, frame] of inputs.entries()) {
    assert.equal(frame.seq, i)
    assert.equal(frame.through, Math.round((i * 1e6) / 60))
    assert.equal(frame.tick, i * 2)
    assert.equal(frame.revision, frame.tick + 1)
    if (i <= staticEnd) {
      assert.deepEqual(frame.position, inputs[0].position)
      assert.deepEqual(frame.direction, inputs[0].direction)
    } else assert.ok(frame.position[0] > inputs[i - 1].position[0])
  }
  for (const run of data.runs) {
    assert.deepEqual(run.sequence.map(trace), inputs)
    assert.deepEqual(run.sequence.map(schedule), history)
  }
  const ages = capture.map((frame) => frame.age)
  const change = capture.find((f) => f.published >= 15)
  const completion = capture.filter((f) => f.sky.completed === f.seq).map((f) => [f.published, f.seq])
  const hash = createHash('sha256')
  return {
    api,
    browser,
    adapter: adapter.adapter,
    config: data.config,
    inputs,
    history,
    ages,
    image(i: number) {
      const image = PNG.sync.read(readFileSync(join(path + '.frames', i + '.png')))
      assert.equal(image.width, data.config.width)
      assert.equal(image.height, data.config.height)
      hash.update(image.data)
      return image.data
    },
    finish() {
      return {
        file: basename(path),
        api,
        name: data.name,
        sha256: hash.digest('hex'),
        completion,
        age: distribution(ages),
        maxAge: Math.max(...ages),
        windLag: change ? change.seq - 15 : null,
      }
    },
  }
}

function errors() {
  const bins = new Uint32Array(511)
  let sum = 0,
    n = 0,
    max = 0
  return {
    push(value: number) {
      const error = Math.abs(value)
      bins[error]++
      n++
      sum += error
      max = Math.max(max, error)
    },
    summary() {
      let p99 = 0,
        total = bins[0]
      while (total < Math.ceil(n * 0.99)) total += bins[++p99]
      const above = (limit: number) => bins.subarray(limit + 1).reduce((a, b) => a + b, 0)
      return {
        n,
        mean: sum / n,
        p99,
        max,
        changed: n - bins[0],
        aboveOne: above(1),
        aboveEight: above(8),
        above32: above(32),
      }
    },
  }
}

// A moving edge is expected. Subtract the signed change of the matching edge
// in the reference before measuring residual variation. Alpha is not displayed.
export function quality(reference: string, candidate: string, mode: string) {
  assert.ok(['code', 'settings', 'api'].includes(mode))
  const a = read(reference),
    b = read(candidate)
  assert.deepEqual(a.inputs, b.inputs)
  assert.equal(a.browser, b.browser)
  assert.equal(a.config.width, b.config.width)
  assert.equal(a.config.height, b.config.height)
  if (mode !== 'api') {
    assert.equal(a.api, b.api)
    assert.deepEqual(a.adapter, b.adapter)
  }
  if (mode !== 'settings') assert.deepEqual(a.config, b.config)
  else {
    assert.equal(a.config.hz, 60)
    assert.equal(a.config.parts, 1)
  }
  const stationary = errors(),
    absolute = errors(),
    temporal = errors()
  const timeline = []
  let peak = { frame: 0, x: 0, y: 0, channel: 0, error: 0 }
  let previous: Int16Array | undefined
  for (let i = 0; i < frames; i++) {
    const expected = a.image(i),
      actual = b.image(i)
    const diff = new Int16Array(expected.length)
    let sum = 0,
      delta = 0
    for (let j = 0; j < diff.length; j++) {
      if (j % 4 === 3) continue
      const d = (diff[j] = actual[j] - expected[j])
      if (Math.abs(d) > peak.error) {
        const pixel = Math.floor(j / 4)
        peak = {
          frame: i,
          x: pixel % a.config.width,
          y: Math.floor(pixel / a.config.width),
          channel: j % 4,
          error: Math.abs(d),
        }
      }
      absolute.push(d)
      sum += Math.abs(d)
      if (i <= staticEnd) stationary.push(d)
      else {
        const change = d - previous![j]
        temporal.push(change)
        delta += Math.abs(change)
      }
    }
    const n = a.config.width * a.config.height * 3
    timeline.push({ i, mae: sum / n, temporal: i <= staticEnd ? null : delta / n })
    previous = diff
  }
  const still = stationary.summary(),
    motion = temporal.summary(),
    all = absolute.summary()
  const sameSchedule = JSON.stringify(a.history) === JSON.stringify(b.history)
  const maxExtraAge = Math.max(...b.ages.map((age, i) => age - a.ages[i]))
  const left = a.finish(),
    right = b.finish()
  const pass =
    mode === 'code'
      ? sameSchedule &&
        still.mean <= 0.25 &&
        motion.mean <= 0.25 &&
        Math.max(still.p99, motion.p99, all.p99) <= 1
      : mode === 'settings'
        ? still.mean <= 1 &&
          motion.mean <= 1 &&
          maxExtraAge <= 1 &&
          left.windLag !== null &&
          right.windLag !== null &&
          right.windLag - left.windLag <= 1
        : null
  return {
    kind: 'quality',
    mode,
    reference: left,
    candidate: right,
    summary: { pass, sameSchedule, maxExtraAge, still, motion, all, peak },
    timeline,
  }
}
