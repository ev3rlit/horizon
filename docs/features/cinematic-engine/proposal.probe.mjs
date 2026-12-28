// From the repository root: node --import tsx --test docs/features/cinematic-engine/proposal.probe.mjs
// Inspect current source, not a built SDK. No proposed camera or sequencer API is used here.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'
import { trajectory } from '../../../packages/trajectory/src/index.ts'
import { clip } from '../../../packages/motion/src/index.ts'
import { curve } from '../../../packages/engine/src/curves/index.ts'
import { time } from '../../../packages/engine/src/chrono/index.ts'
import { exactTicks } from '../../../packages/engine/src/chrono/ticks.ts'
import { declarationReader, declarationWriter } from '../../../packages/engine/src/authoring.ts'
import { game, entity, component } from '../../../packages/engine/src/composition/index.ts'
import { memoryStore } from '../../../packages/engine/src/persistence/store.ts'
import {
  asset, chunk, compileStreaming, grid, meters, streaming,
} from '../../../packages/engine/src/streaming/index.ts'
import { ok } from '../../../packages/engine/src/result.ts'
import { compileProjection, perspective, orthographic } from '../../../packages/engine/src/projection.ts'
import { splitPosition, transform } from '../../../packages/rendering/src/scene/math.ts'
import { cameraValues } from '../../../packages/rendering/src/scene/camera.ts'
import { historyStep } from '../../../packages/rendering/src/features/temporal/policy.ts'
import { duration, sample, shots } from '../../../examples/passage/sequence.ts'
import { startJourney } from '../../../examples/passage/vehicle.ts'
import { arrive, follow } from '../../../examples/passage/walk.ts'
import config from '../../../examples/passage/vite.config.ts'

function value(r) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

test('C1 · fixed lens, dolly, zoom and constant subject size at 1080 lines', () => {
  const rail = trajectory.fromPath([[0, 0, 8], [0, 0, 4]], 2)
  const rows = []
  for (const [t, halfTan] of [[0, 0.5], [2, 0.5], [0, 0.25], [2, 1]]) {
    const position = trajectory.sample(rail, t)
    const fov = 2 * Math.atan(halfTan)
    const gate = compileProjection(perspective(fov * 180 / Math.PI), 16/9, { near: 0.1, far: 500 })
    const { next } = cameraValues(
      { position, rotation: [0, 0, 0, 1], fov, near: gate.near },
      { render: [1280, 720], output: [1920, 1080], frame: 3, time: t, delta: 0, jitter: true, previous: null },
    )
    const heights = [0, -8].map(z => {
      const distance = position[2] - z
      const [, y, , w] = transform(next.stableViewProjection, [0, 1, -distance, 1])
      const pixels = 1080 * y / w // symmetric points at y = ±1
      assert.ok(Math.abs(pixels - 1080 * gate.near / (gate.top * distance)) < 1e-8)
      return Math.round(pixels)
    })
    rows.push([position[2], ...heights])
  }
  assert.deepEqual(rows, [[8, 270, 135], [4, 540, 180], [8, 540, 270], [4, 270, 90]])
  const flat = compileProjection(orthographic(8), 16/9)
  assert.equal(1080 * 2 / (flat.top - flat.bottom), 270)
})

test('W1 · selection is a query, focus changes the running cells', async () => {
  const local = game(entity('Van', component('cargo', 2)))
  const doc = streaming('Road', grid(meters(64)),
    chunk('east', 0, 0, local), chunk('west', -1, 0, asset('garage')))
  const read = declarationReader(compileStreaming)
  const plans = ['json', 'yaml'].map(fmt => read[fmt](value(declarationWriter(fmt)(doc))))
  assert.deepEqual(plans[0].ir, plans[1].ir)
  const store = memoryStore()
  let loads = 0, writes = 0
  const plan = plans[0]
  const session = plan.open({
    read: store.read,
    write(...args) { writes++; return store.write(...args) },
  }, { load(id) { assert.equal(id, 'garage'); loads++; return ok(local) } })
  try {
    value(await session.focus(0, 0))
    const east = value(session.get('east'))
    const before = value(east.snapshot())
    for (const x of [-0.25, -63, -64]) assert.deepEqual(value(plan.select(x, 0)), ['west'])
    assert.deepEqual(session.active, ['east'])
    assert.deepEqual(value(east.snapshot()), before)
    assert.deepEqual([loads, writes], [0, 0])
    value(await session.focus(-0.25, 0))
    assert.deepEqual(session.active, ['west'])
    assert.deepEqual([loads, writes], [1, 1])
    assert.deepEqual(splitPosition([-0.25, 0, 1024]), { cell: [-1, 0, 1], local: [1023.75, 0, 0] })
  } finally { value(session.discard()) }
})

test('S1 · absolute frame conversion and an independently counted audio clock', () => {
  const tick = i => time.scale({ numerator: 1_001_000_000, denominator: 24_000 }, 0, i)
  assert.equal(exactTicks(1001 / 24000), undefined)
  assert.deepEqual([tick(1), tick(2), tick(3)], [41708, 83417, 125125])
  assert.equal(tick(24000), 1_001_000_000)
  assert.equal(tick(24000) - 24000 * tick(1), 8000)
  for (let i = 0; i <= 24000; i++) {
    // 48 kHz has exactly 2002 samples per frame at 24000/1001 fps.
    assert.ok(Math.abs(tick(i) * 48000 - i * 2002 * 1_000_000) <= 24000)
  }
})

test('S2 · sampling has no cursor, directed crossings and split seams preserve identity', () => {
  const x = curve.keyframes([{ x: 0, y: 0 }, { x: 2, y: 4 }], 's', 'm')
  const source = clip.define(2, { x }, [clip.marker('touch', 1)])
  const [left, right] = clip.split(source, 1)
  assert.deepEqual([left.markers.length, right.markers.length], [1, 0])
  assert.deepEqual([2, 1, 0, 1].map(t => clip.sample(source, t).x), [4, 2, 0, 2])
  assert.deepEqual([[0, 1], [1, 2], [2, 1], [1, 0], [1, 1]].map(([a, b]) =>
    clip.event(source, a, b).length), [1, 0, 1, 0, 0])
  const folded = clip.retime(source, curve.keyframes(
    [{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 0 }], 's', 's'))
  assert.deepEqual(folded.markers.map(m => [m.at, folded.markerSources[m.id]]), [[1, 'touch'], [3, 'touch']])
  assert.deepEqual(time.crossings(0, 5, [1], 2).map(m => m.at), [1, 3, 5])
})

test('D1 · Passage passes a cut flag to a recording view, tested separately from history policy', async t => {
  const entry = fileURLToPath(new URL('../../../examples/passage/scene.ts', import.meta.url))
  const { module: scene } = await runnerImport(entry, { configFile: false, resolve: config.resolve })
  const film = scene.production()
  const flat = () => 8
  film.survey(flat)
  const move = (at, continuity) => ({
    time: at, continuity, scale: [1, 1], sameScope: true, sameProjectionModel: true,
  })
  for (const [at, kind, expected] of [
    [45, 'cameraCut', 'reset'], [108, 'continuous', 'keep'], [120, 'handoff', 'keep'],
  ]) {
    const last = at - 1 / 60
    const frames = [], cameras = []
    const view = {
      update({ camera }) { cameras.push(camera) },
      render(frame) { frames.push(frame) },
    }
    await film.drawAt(view, last, at)
    assert.equal(frames.length, 1)
    const step = historyStep(move(last, 'continuous'), move(at, kind))
    assert.equal(step.storage, expected)
    assert.equal(typeof frames[0].cut, 'boolean')
    // Preserve the 108 s discrepancy as a diagnostic. Fixing it should not break this probe.
    if (at !== 108) assert.equal(frames[0].cut, step.cut)
    if (at === 120) {
      // main.ts presents the final intro sample before enabling vehicle and walking input.
      await film.drawAt(view, at, at, startJourney(flat))
      assert.equal(frames.length, 2)
      assert.equal(frames[1].cut, false)
      assert.equal(frames[1].delta, 0)
      for (const key of ['position', 'rotation']) {
        assert.ok(cameras[0][key].every((v, i) => Math.abs(v - cameras[1][key][i]) < 1e-10))
      }
      assert.equal(cameras[0].fov, cameras[1].fov)
    }
    t.diagnostic(JSON.stringify({ at, observedCut: frames[0].cut, declared: kind, history: step.storage }))
  }
  const a = sample(108 - 1/60), b = sample(108)
  assert.notEqual(a.index, b.index)
  assert.ok(Math.hypot(...a.position.map((p, i) => p - b.position[i])) < 0.000025)
  assert.equal(a.fov, b.fov)
  const walk = follow(arrive(), flat)
  for (const key of ['position', 'target']) {
    assert.ok(walk[key].every((v, i) => Math.abs(v - sample(120)[key][i]) < 1e-10))
  }
  assert.equal(sample(120).fov, walk.fov)
  assert.equal(historyStep(move(107, 'continuous'), move(108, 'seek')).storage, 'reset')
  assert.equal(historyStep(move(107, 'continuous'), { ...move(108, 'handoff'), sameScope: false }).storage, 'reset')
})

test('E1 · the draft edit in the document matches the actual shot and audio boundaries', () => {
  const markdown = readFileSync(new URL('./proposal.ko.md', import.meta.url), 'utf8')
  const yaml = markdown.split('```yaml\n')[1].split('\n```')[0]
  // Generic source interchange and independent arithmetic, not a cinematic compiler.
  const read = declarationReader(doc => doc)
  const doc = read.yaml(yaml)
  assert.deepEqual(read.json(value(declarationWriter('json')(doc))), doc)
  const { clock, edit, end, uses } = doc
  const [num, den] = clock.framesPerSecond
  assert.deepEqual(edit.map(s => s.at * den / num), shots.map(([t]) => t))
  assert.equal(end.at * den, duration * num)
  assert.equal(end.at, 2880)
  assert.equal(end.at * den * clock.audioHz / num, 5_760_000)
  for (let i = 0; i < end.at; i++) {
    assert.equal(edit.findLastIndex(s => s.at <= i), sample(i * den / num).index)
  }
  assert.equal(edit.find(s => s.at === 1080).entry, 'cameraCut')
  assert.equal(edit.find(s => s.at === 2592).entry, 'continuous')
  assert.equal(uses.play.exit, 'handoff')
  assert.deepEqual(uses.preview.borrow, [])
  assert.deepEqual(uses.master.borrow, [])
})
