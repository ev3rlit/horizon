// 04 hardware only. No CLI loop or implicit retry. One invocation reserves at
// most one attempt after the prerequisite evidence is checked.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { withGpuPage } from '../../../packages/rendering/tools/gpu-page.js'
import { acquireLock, within } from '../measure-evidence.js'
import { checkGpuProcesses } from '../verify-processes.js'
import limits from '../../../docs/features/procedural-modeling/verification/v3/design/limits.json' with { type: 'json' }
import { measureRally, type RallySamples } from './ledger.js'
import type { Frame, Submission, Sequence } from './page.js'
import { verifyGlassSamples } from '../../../packages/rendering/tests/gpu/glass.scene.js'
import { schedule, dimensions, type ShotFrame } from './shots.js'
import { motion } from './camera.js'
import { base } from './parts.js'
import { visibleRevision } from './observation.js'
import { buildCar } from './car.js'
import { compareMasks, compareMotion, compareTargets } from './compare.js'

const { samples, guardMs, screen } = limits
const [width, height] = screen.moving
type Receipt = {
  allocated: number
  released: number
  remaining: number
  peakVehicleBytes: number
  sharedBytes: number
}
type Proof = ShotFrame & Submission & { width: number; height: number; sha256: string }
type Report = {
  api: string
  build: string
  stage: string
  adapter: string
  browser: string
  frames: Proof[]
  resources: Receipt[]
  optics: Parameters<typeof verifyGlassSamples>[0]
}
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

export function verifyApi(root: string, build: string, api: 'webgl2' | 'webgpu') {
  const raw = readFileSync(join(root, api, 'report.json'))
  const report: Report = JSON.parse(raw.toString())
  assert.equal(report.api, api)
  assert.equal(report.build, build, 'Functional capture build mismatch')
  assert.equal(report.stage, 'complete')
  assert.ok(report.adapter && !/software|llvmpipe|swiftshader/i.test(report.adapter))
  const jobs = schedule()
  assert.equal(report.frames.length, jobs.length, 'Missing scheduled captures on ' + api)
  assert.ok(report.browser)
  verifyGlassSamples(report.optics)
  let previousLevel = 0,
    reduced = false,
    returned = false
  let groups = 0,
    last = ''
  for (const [i, job] of jobs.entries()) {
    const frame = report.frames[i]
    const { state, ...expected } = job
    for (const [key, value] of Object.entries(expected))
      assert.equal(frame[key as keyof Proof], value, 'Unexpected ' + key + ' at ' + i)
    const size = dimensions(job)
    assert.deepEqual([frame.width, frame.height], size)
    const group = [job.style ?? 'studio', ...size].join('-')
    if (group !== last) {
      groups++
      last = group
    }
    assert.equal(frame.revision, i + 1, 'Submission gap')
    assert.equal(frame.revision, frame.state.revision)
    const pose = {
      ...base,
      ...(job.motion !== undefined ? motion(job.motion).state : {}),
      ...state,
      revision: i + 1,
    }
    for (const [k, value] of Object.entries(pose)) {
      const actual = frame.state[k as keyof typeof pose]
      if (typeof value === 'number')
        assert.ok(
          typeof actual === 'number' && Math.abs(value - actual) < 1e-8,
          'Unexpected ' + k + ' at ' + i,
        )
      else assert.equal(actual, value)
    }
    if (job.audit) {
      assert.ok(Array.isArray(frame.writes), 'Missing device writes')
      let geometry = 0
      for (const w of frame.writes) {
        assert.ok(
          Number.isSafeInteger(w.allocation) &&
            w.allocation > 0 &&
            Number.isSafeInteger(w.offset) &&
            w.offset >= 0 &&
            Number.isSafeInteger(w.bytes) &&
            w.bytes >= 0,
        )
        if (/^scene\.(vertices|indices)$/.test(w.label)) geometry += w.bytes
      }
      assert.equal(geometry, frame.geometryBytes)
    }
    if (['steer', 'center', 'paint', 'restore'].includes(job.name)) {
      assert.equal(frame.created, 0)
      assert.equal(frame.geometryBytes, 0)
    }
    if (job.motion === undefined || job.full) assert.equal(frame.level, 0)
    else {
      assert.ok(frame.level === 0 || frame.level === 1)
      if (frame.level > previousLevel) reduced = true
      if (frame.level < previousLevel) returned = true
      previousLevel = frame.level
    }
    const bytes = readFileSync(join(root, api, job.name + '.png'))
    assert.equal(digest(bytes), frame.sha256, 'Changed ' + api + '/' + job.name)
    assert.equal(bytes.readUInt32BE(0), 0x89504e47)
    assert.equal(bytes.readUInt32BE(16), size[0])
    assert.equal(bytes.readUInt32BE(20), size[1])
    assert.equal(bytes.toString('ascii', bytes.length - 8, bytes.length - 4), 'IEND')
  }
  assert.ok(reduced && returned, 'Missing motion detail transition')
  assert.equal(report.resources.length, groups)
  for (const r of report.resources) {
    assert.ok(r.allocated > 0 && r.released === r.allocated && r.remaining === 0, 'Leaked resources')
    assert.ok(
      r.peakVehicleBytes > 0 && r.peakVehicleBytes <= limits.maxVehicleBytes && r.sharedBytes > 0,
      'Invalid allocation record',
    )
  }
  return { frames: jobs.length, adapter: report.adapter, sha256: digest(raw) }
}

/** Offline replay of the two API receipts and raw images even when A failed. */
export function verifyCaptures(root: string, build: string) {
  return { webgl2: verifyApi(root, build, 'webgl2'), webgpu: verifyApi(root, build, 'webgpu') }
}
export function prerequisites(root: string, build: string) {
  const bytes = readFileSync(join(root, 'prepare.json'))
  const prepared = JSON.parse(bytes.toString())
  assert.equal(prepared.build, build, 'Prepare build mismatch')
  assert.equal(prepared.complete, true, 'Incomplete quality evidence')
  return { prepare: digest(bytes), ...verifyCaptures(root, build) }
}
export function intervals(record: Sequence, levels: readonly number[]) {
  const { warmup, frames, timestamps } = record
  assert.equal(warmup, samples.warmup)
  assert.equal(timestamps.length, samples.frameMs + 1)
  assert.equal(frames.length, samples.frameMs)
  return frames.map((f, i) => {
    assert.equal(f.level, levels[i], 'Unexpected level at ' + i)
    assert.equal(f.revision, f.state.revision)
    if (i) assert.equal(f.revision, frames[i - 1].revision + 1, 'Skipped frame')
    const elapsed = timestamps[i + 1] - timestamps[i]
    assert.ok(
      Number.isFinite(elapsed) && elapsed > 0 && elapsed <= guardMs.frame,
      'Invalid display interval',
    )
    return elapsed
  })
}
export function difference(a: PNG, b: PNG) {
  assert.equal(a.width, b.width)
  assert.equal(a.height, b.height)
  const histogram = new Uint32Array(256)
  let total = 0,
    max = 0,
    worst = 0,
    variedA = false,
    variedB = false
  for (let i = 0; i < a.data.length; i += 4) {
    for (let c = i; c < i + 3; c++) {
      const d = Math.abs(a.data[c] - b.data[c])
      variedA ||= a.data[c] !== a.data[c % 4]
      variedB ||= b.data[c] !== b.data[c % 4]
      total += d
      histogram[d]++
      if (d > max) {
        max = d
        worst = c
      }
    }
  }
  assert.ok(variedA && variedB, 'Empty presentation')
  const n = a.width * a.height * 3
  let p99 = 0,
    k = Math.ceil(n * 0.99)
  while (k > histogram[p99]) k -= histogram[p99++]
  return {
    samples: n,
    mean: total / n,
    p99,
    max,
    worst: [Math.floor(worst / 4) % a.width, Math.floor(worst / 4 / a.width), worst % 4],
  }
}

export async function measure(root: string, build: string) {
  const proof = prerequisites(root, build)
  const car = buildCar()
  const masks = compareMasks(car),
    targets = compareTargets(car)
  assert.ok(
    Object.values(masks).every((m) => m.pass) && targets.every((t) => t.pass),
    'Quality mismatch',
  )
  const pairs = compareMotion(car)
  assert.ok(
    pairs.every((p) => p.matches === 45 && p.openings && p.errorPx <= limits.maxLodPx),
    'Motion mismatch',
  )
  return measureRally(root, build, async ({ dir, slot, api, step }) => {
    const files: string[] = []
    function store(name: string, value: unknown) {
      writeFileSync(join(dir, name), Buffer.isBuffer(value) ? value : JSON.stringify(value), {
        flag: 'wx',
      })
      files.push(name)
    }
    store('quality.json', { build, proof, masks, targets })
    store('pairs.json', pairs)
    step('gpu lock')
    const release = acquireLock(join(tmpdir(), 'everlight-execution-gpu.lock'), {
      pid: process.pid,
      api,
      dir,
      slot,
    })
    try {
      checkGpuProcesses()
      step('browser')
      return await withGpuPage(
        fileURLToPath(new URL('./page.ts', import.meta.url)),
        async (page, { browser }) => {
          assert.equal('Chrome ' + browser.version(), limits.device.browser)
          const call = <T>(name: string, arg?: unknown) =>
            page.evaluate<T>('globalThis.' + name + '(' + JSON.stringify(arg ?? null) + ')')
          const draw = (frame: Frame) =>
            within('frame', guardMs.frame, () => call<Submission>('draw', frame))
          const setup = (edits: boolean) =>
            within('open', guardMs.open, () => call('setup', [width, height, 'studio', edits]))
          const close = async () => {
            const r = await within('close', guardMs.frame, () => call<Receipt>('closeScene'))
            assert.ok(r.allocated > 0 && r.allocated === r.released && r.remaining === 0)
            return r
          }
          step('probe')
          const adapter = await within('probe', guardMs.probe, () => call<string>('probe', api))
          assert.ok(
            adapter && !/software|llvmpipe|swiftshader/i.test(adapter),
            'Hardware adapter required',
          )
          const clock = await within('refresh', guardMs.frame, () =>
            call<{ hz: number; scale: number }>('screenClock'),
          )
          assert.equal(clock.hz, limits.device.hz)
          assert.equal(clock.scale, limits.device.scale)
          store('clock.json', { adapter, browser: browser.version(), clock })
          step('setup')
          await setup(false)
          let watchdog: NodeJS.Timeout | undefined
          await page.exposeFunction('motionTick', () => watchdog?.refresh() && true)
          step('warmup and timing')
          // No screenshots, disk writes or readback during the timing loop.
          const sequence = await Promise.race([
            call<Sequence>('sequence'),
            new Promise<never>((_, reject) => {
              watchdog = setTimeout(() => reject(Error('Stalled presentation')), guardMs.frame)
            }),
          ]).finally(() => clearTimeout(watchdog))
          store('timing.json', sequence)
          const frameMs = intervals(
            sequence,
            pairs.map((p) => p.level),
          )
          // Replay the full trajectory first. Interleaving would invalidate
          // motion history and force two residency transitions on every frame.
          const screens = [],
            references: Submission[] = []
          for (const full of [true, false])
            for (const { index, level } of pairs) {
              const suffix = String(index).padStart(3, '0') + '.png'
              const name = (full ? 'reference-' : 'automatic-') + suffix
              step(name)
              const sample = await draw({ shot: 'Bfront', motion: index, full })
              assert.equal(sample.level, full ? 0 : level)
              const bytes = await page.screenshot({ timeout: guardMs.frame })
              store(name, bytes)
              if (full) {
                references.push(sample)
                continue
              }
              const reference = references[index]
              assert.deepEqual({ ...reference.state, revision: 0 }, { ...sample.state, revision: 0 })
              const image = PNG.sync.read(bytes)
              assert.equal(image.width, width)
              assert.equal(image.height, height)
              const rgb = difference(
                PNG.sync.read(readFileSync(join(dir, 'reference-' + suffix))),
                image,
              )
              screens.push({ index, reference, automatic: sample, rgb })
            }
          store('screens.json', screens)
          step('steering')
          await draw({ shot: 'Bfront' })
          const still = async (frame: Frame) => {
            const data = await draw(frame)
            assert.equal(data.created, 0, 'New geometry during pose or paint')
            assert.equal(data.geometryBytes, 0, 'Geometry upload during pose or paint')
            return data
          }
          const steering = []
          for (let i = 0; i < samples.steering; i++) {
            const angle = i % 2 ? 0 : limits.steerRad
            const row = await still({ shot: 'Bfront', state: { steer: angle } })
            assert.equal(row.state.steer, angle)
            steering.push({ ...row, angle })
          }
          const paint = await still({ shot: 'Bfront', state: { red: true } })
          assert.ok(paint.state.red)
          const moving = await close()
          store('pose.json', { steering, paint, moving })
          step('editor setup')
          await setup(true)
          await draw({ shot: 'Dgap' })
          const edits = []
          for (let i = 0; i < samples.fullMs; i++) {
            step('wing ' + i)
            const mm = i % 2 ? 0 : limits.editMm
            const stamp = async (preview: boolean) => {
              const sample = await draw({ shot: 'Dgap', preview, state: { flare: mm } })
              const bytes = await page.screenshot({
                clip: { x: 0, y: 0, width: 144, height: 8 },
                timeout: guardMs.frame,
              })
              const seen = await page.evaluate(() => performance.now())
              const revision = visibleRevision(PNG.sync.read(bytes))
              assert.equal(revision, sample.revision)
              assert.ok(
                sample.wing && Math.abs(sample.wing.mm - (920 + mm)) < 0.001,
                'Wrong wing displacement',
              )
              return { bytes, record: { sample, seen, revision }, vertices: sample.wing.vertices }
            }
            const a = await stamp(true),
              b = await stamp(false)
            assert.ok(b.vertices > a.vertices && b.record.revision === a.record.revision + 1)
            const start = a.record.sample.before
            const previewMs = a.record.seen - start,
              fullMs = b.record.seen - start
            assert.ok(fullMs <= guardMs.frame && previewMs > 0 && fullMs > previewMs)
            store('preview-' + i + '.png', a.bytes)
            store('final-' + i + '.png', b.bytes)
            edits.push({ mm, previewMs, fullMs, preview: a.record, final: b.record })
          }
          const editor = await close()
          store('editor.json', { edits, editor })
          await within('release', guardMs.frame, () => call('release'))
          assert.deepEqual(prerequisites(root, build), proof, 'Changed functional evidence')
          return {
            adapter,
            device: { ...limits.device, hz: clock.hz, scale: clock.scale },
            warmup: sequence.warmup,
            frameMs,
            pairs: pairs.map(({ rays, ...metrics }) => metrics),
            steering,
            paint,
            edits,
            peakVehicleBytes: Math.max(moving.peakVehicleBytes, editor.peakVehicleBytes),
            sharedBytes: Math.max(moving.sharedBytes, editor.sharedBytes),
            quality: true,
            files,
          } satisfies RallySamples
        },
        { viewport: { width, height } },
      )
    } finally {
      release()
    }
  })
}
