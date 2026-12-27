import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { PNG } from 'pngjs'
import { frames, staticEnd, type Frame, type Scene, scenes } from './day'
import { distribution } from './stats'
import { errors, regions, settingChange, type RegionTape } from './regions'
import { readTape } from './yard-regions'

type Reading = {
  kind: string
  api: string
  browser: string
  adapter: {
    adapter: { vendor: string; name: string; fallback: boolean }
    viewport?: { width: number; height: number; dpr: number }
    key?: RegionTape['key']
  }
  data: {
    tape?: { seed: number; attackAt: number; windChangeAt: number; final: number }
    name: Scene
    config: (typeof scenes)[Scene]
    runs: { role: string; sequence: Frame[] }[]
  }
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
  const captures = data.runs.filter((r) => r.role === 'capture')
  assert.equal(captures.length, 1)
  const capture = captures[0].sequence
  assert.equal(capture.length, frames)
  assert.deepEqual(data.config, scenes[data.name])
  const { width, height } = data.config
  // Archived screenshots support diagnostics even though they lack a native-size witness.
  const native = !!(data.tape && adapter.viewport && adapter.key)
  if (adapter.key) {
    const { run, session, generation } = adapter.key
    assert.ok(run && session && Number.isSafeInteger(generation) && generation > 0)
  }
  if (data.tape)
    assert.deepEqual(data.tape, { seed: 17, attackAt: 10000, windChangeAt: 250000, final: 500000 })
  if (adapter.viewport) assert.deepEqual(adapter.viewport, { width, height, dpr: 1 })
  const mask = path + '.regions.json'
  const raw = existsSync(mask) ? readFileSync(mask, 'utf8') : undefined
  const masks: RegionTape | undefined = raw === undefined ? undefined : readTape(raw, capture)
  if (masks) {
    assert.equal(masks.frames.length, frames)
    assert.deepEqual(masks.key, adapter.key)
  }
  const inputs = capture.map(trace),
    history = capture.map(schedule)
  let first = 0,
    published = -1,
    completed = -1,
    part = 0
  for (const [i, frame] of inputs.entries()) {
    assert.equal(frame.seq, i)
    assert.equal(frame.through, Math.round((i * 1e6) / 60))
    assert.equal(frame.tick, i * 2)
    assert.equal(frame.revision, frame.tick + 1)
    const drift = (2 * frame.through + 2 * Math.max(0, frame.through - 250000)) / 1e6
    assert.ok(Math.abs(frame.drift - drift) < 1e-9)
    const { sky } = capture[i]
    assert.equal(sky.id, 'atmosphere.sky')
    assert.ok(Number.isInteger(sky.parts) && sky.parts >= 0)
    if (!part && sky.parts) first = i
    part += sky.parts
    if (part === data.config.parts) {
      published = first
      completed = i
      part = 0
    }
    assert.ok(part < data.config.parts && published >= 0)
    assert.equal(sky.part, part)
    assert.equal(sky.completed, completed)
    assert.equal(capture[i].published, published)
    assert.equal(capture[i].age, i - published)
    assert.ok(Number.isInteger(capture[i].age) && capture[i].age >= 0)
    if (i <= staticEnd) {
      assert.deepEqual(frame.position, inputs[0].position)
      assert.deepEqual(frame.direction, inputs[0].direction)
    } else assert.ok(frame.position[0] > inputs[i - 1].position[0])
  }
  for (const run of data.runs) {
    if (native)
      for (const f of run.sequence) {
        assert.deepEqual(f.renderSize, [width, height])
        assert.deepEqual(f.outputSize, [width, height])
      }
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
    native,
    masks,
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
        native,
        regionsSha256: raw === undefined ? null : createHash('sha256').update(raw).digest('hex'),
        sha256: hash.digest('hex'),
        completion,
        age: distribution(ages),
        maxAge: Math.max(...ages),
        windLag: change ? change.seq - 15 : null,
      }
    },
  }
}

// A moving edge is expected. Subtract the signed change of the matching edge
// in the reference before measuring residual variation. Alpha is not displayed.
export function quality(reference: string, candidate: string, mode: string) {
  assert.ok(['code', 'settings', 'api', 'baseline'].includes(mode))
  const a = read(reference),
    b = read(candidate)
  assert.deepEqual(a.inputs, b.inputs)
  assert.equal(a.browser, b.browser)
  assert.equal(a.config.width, b.config.width)
  assert.equal(a.config.height, b.config.height)
  if (mode !== 'api') {
    assert.equal(a.api, b.api)
    assert.deepEqual(a.adapter, b.adapter)
  } else assert.notEqual(a.api, b.api)
  const variable = mode === 'settings' ? settingChange(a.config, b.config) : null
  if (mode === 'baseline') {
    // Observe the two existing 03 schedules only. A multi-variable comparison has no pass grade.
    assert.equal(a.config.hz, 60)
    assert.equal(a.config.parts, 1)
    assert.deepEqual(b.config, { ...a.config, hz: 8, parts: 4 })
  } else if (mode !== 'settings') {
    assert.deepEqual(a.config, b.config)
    assert.deepEqual(a.history, b.history)
  }
  const local = regions(a.config, staticEnd, a.masks, b.masks)
  const stationary = errors(a.config.width),
    absolute = errors(a.config.width),
    temporal = errors(a.config.width)
  const timeline = []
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
      absolute.push(d, i, j)
      sum += Math.abs(d)
      if (i <= staticEnd) stationary.push(d, i, j)
      else {
        const change = d - previous![j]
        temporal.push(change, i, j)
        delta += Math.abs(change)
      }
    }
    const n = a.config.width * a.config.height * 3
    timeline.push({ i, mae: sum / n, temporal: i <= staticEnd ? null : delta / n })
    local.frame(i, a.inputs[i].through, diff, previous)
    previous = diff
  }
  const still = stationary.summary()!,
    motion = temporal.summary()!,
    all = absolute.summary()!,
    regionsReport = local.summary()
  const complete = a.native && b.native && !regionsReport.missing.length
  const sameSchedule = isDeepStrictEqual(a.history, b.history)
  const maxExtraAge = Math.max(...b.ages.map((age, i) => age - a.ages[i]))
  const left = a.finish(),
    right = b.finish()
  const pass =
    mode === 'code'
      ? complete &&
        sameSchedule &&
        still.mean <= 0.25 &&
        motion.mean <= 0.25 &&
        Math.max(still.p99, motion.p99, all.p99) <= 1
      : mode === 'settings'
        ? complete &&
          still.mean <= 1 &&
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
    summary: { pass, complete, variable, sameSchedule, maxExtraAge, still, motion, all, peak: all.peak },
    regions: regionsReport,
    timeline,
  }
}
