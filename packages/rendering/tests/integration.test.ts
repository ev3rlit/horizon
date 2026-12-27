import assert from 'node:assert/strict'
import test from 'node:test'
import { axis, compileField, lattice, scalarField, space } from '../../engine/src/field/index'
import { cadence } from '../../engine/src/signals/index'
import { frequency } from '../../engine/src/composition/index'
import { range } from '../../engine/src/units/index'
import { z } from 'zod'
import { ok, defineCall, library, type Result } from '../src/engine'
import { render } from '../src/index'
import { rasterFeature } from '../src/features'
import { sampleRaster } from '../src/features/field/raster'
import { createWorldBinding, fieldRaster, linkRendering } from '../src/integration/binding'
import type { RenderPort } from '../src/ir/semantics'
import { openPresentation } from '../src/integration/presentation'
import { frameEvidence } from '../src/integration/evidence'
import { fault } from '../src/ir/fault'
import { setup, world, output } from './host-kit'
import { webgpu } from './graph-fixtures'

const unwrap = <T>(r: Result<T>) => {
  if (!r.ok) throw Error(r.error.code)
  return r.value
}
const ground = space('ground', 'm')
const grid = lattice(ground, axis(0, 1, 2), axis(0, 1, 2))
const soil = compileField(scalarField(grid, 'normalized', [0.2, 0.4, 0.6, 0.8], { edge: 'clamp' }))
const port = (id: string): RenderPort => ({
  id,
  components: ['value'],
  quantity: 'moisture',
  domain: { space: ground, axes: ['x', 'z'] },
  port: {
    direction: 'both',
    space: 'ground',
    range: range('normalized', 0, 1),
    clock: cadence('sim', frequency(60)),
  },
})
const scope = { id: 'a', generation: 1 }
test('the linked texture and source clock constrain each publication before it replaces the old cut', () => {
  const calls = library({
    'soil@1': defineCall(z.strictObject({}), () =>
      render.define('farm', rasterFeature('soil', { size: [2, 2], precision: 'full' }), output('soil')),
    ),
  })
  const link = unwrap(
    linkRendering(
      {
        kind: 'rendering.source',
        version: 1,
        id: 'farm',
        program: { version: 1, compose: [calls.use('soil@1', {})] },
        bindings: [{ kind: 'raster', source: 'wet', target: 'soil', sample: 'hold' }],
      },
      calls,
      { inputs: { soil: port('soil') }, outputs: { wet: port('wet') } },
      webgpu,
    ),
  )
  const large = compileField(
    scalarField(lattice(ground, axis(0, 2, 3), grid.z), 'normalized', [0, 0, 0, 0, 0, 0], {
      edge: 'clamp',
    }),
  )
  const provider = {
    read: ({ tick }: { tick: number }) => ok({ wet: tick === 1 ? soil : large }),
    dispose() {},
  }
  assert.equal(link.open({ scope, clock: 'other', provider }).ok, false)
  const binding = unwrap(link.open({ scope, clock: 'sim', provider }))
  const first = { scope, state: {}, tick: 1, at: 1000, outputs: [], stopped: false }
  unwrap(binding.publish(first))
  const oversized = binding.publish({ ...first, tick: 2, at: 2000 })
  assert.ok(!oversized.ok && oversized.error.code === 'render.fieldContract')
  assert.equal(unwrap(binding.pin()).tick, 1)
  binding.dispose()
})
test('publish the whole world cut once, pin both consumers, release the owner', () => {
  let reads = 0,
    disposed = 0
  const b = unwrap(
    createWorldBinding<{ value: number }>({
      scope,
      clock: 'sim',
      bindings: [
        { source: 'soil', target: 'ground', sample: 'hold', kind: 'raster' },
        { source: 'wet', target: 'value', sample: 'hold', kind: 'input' },
      ],
      ports: {
        inputs: { ground: port('ground'), value: port('value') },
        outputs: { soil: port('soil'), wet: port('wet') },
      },
      provider: {
        read(c) {
          reads++
          return ok({ soil, wet: c.state.value })
        },
        dispose() {
          disposed++
        },
      },
    }),
  )
  const current = { scope, at: 1000, tick: 1, state: { value: 0.2 }, outputs: [], stopped: false }
  const first = unwrap(b.publish(current))
  assert.equal(unwrap(b.publish(current)), first)
  assert.equal(reads, 1)
  const frame = unwrap(b.pin())
  assert.equal(b.publish({ ...current, tick: 2, at: 1200, state: { value: 2 } }).ok, false)
  assert.equal(unwrap(b.pin()).tick, 1)
  unwrap(b.publish({ ...current, tick: 3, at: 2000, state: { value: 0.8 } }))
  const oldWorld = { ...world(), revision: 7 }
  const rewind = { ...oldWorld, revision: 6 }
  const before = frame.apply(oldWorld)
  const after = unwrap(b.pin()).apply(rewind)
  assert.notEqual(before.revision, after.revision)
  assert.equal(frame.apply(oldWorld), before)
  const version = {
    world: oldWorld.id,
    lineage: 'session',
    base: 7,
    publication: frame.stamp,
    snapshot: 'first',
  }
  const snapshot = { kind: 'snapshot', world: oldWorld, version } as const
  const installed = frame.apply(oldWorld, snapshot)
  assert.equal(frame.apply(oldWorld, snapshot), installed)
  const next = unwrap(b.pin())
  const delta = {
    kind: 'delta',
    parent: version,
    version: { ...version, publication: next.stamp, snapshot: 'rewind', base: 6 },
    rows: [],
    environment: { 'wind.speed': 45 },
  } as const
  assert.throws(() => frame.apply(installed, delta), /pinned producer/)
  const updated = next.apply(installed, delta)
  assert.equal(next.apply(installed, delta), updated)
  assert.equal(updated.environment['wind.speed'], 45)
  assert.equal(updated.id, installed.id)
  assert.notEqual(updated.revision, installed.revision)
  assert.throws(() => next.apply(oldWorld, delta), /parent/)
  assert.throws(
    () => next.apply(installed, { ...delta, version: { ...delta.version, snapshot: 'first' } }),
    /new immutable/,
  )
  assert.equal(frame.values.value, 0.2)
  assert.equal(unwrap(b.pin()).values.value, 0.8)
  frame.raster('ground').data[0] = 0
  assert.ok(Math.abs(frame.raster('ground').data[0] - 0.2) < 1e-6)
  assert.equal(b.publish({ ...current, scope: { ...scope, generation: 0 }, tick: 4 }).ok, false)
  b.dispose()
  b.dispose()
  assert.equal(disposed, 1)
  assert.equal(b.pin().ok, false)
})
test('a linked port keeps its constraints but checks every new vector before publication', () => {
  const labels = ['x', 'z']
  const input = { ...port('motion'), components: labels }
  const output = { ...port('flow'), components: labels }
  let flow = [0, 1]
  const binding = unwrap(
    createWorldBinding({
      scope,
      clock: 'sim',
      bindings: [{ source: 'flow', target: 'motion', kind: 'input', sample: 'hold' }],
      ports: { inputs: { motion: input }, outputs: { flow: output } },
      provider: { read: () => ok({ flow }), dispose() {} },
    }),
  )
  labels.pop()
  const commit = (tick: number) => ({
    scope,
    at: tick * 1000,
    tick,
    state: {},
    outputs: [],
    stopped: false,
  })
  unwrap(binding.publish(commit(1)))
  const first = unwrap(binding.pin())
  flow[0] = -1
  assert.deepEqual(first.values.motion, [0, 1])
  for (const bad of [[0], [1, 0, 1], [1, NaN], [1, Infinity], [1, 1.01], [1, -0.1]]) {
    flow = bad
    const result = binding.publish(commit(2))
    assert.ok(!result.ok)
    assert.equal(result.error.code, bad.length === 2 ? 'render.range' : 'render.width')
    assert.deepEqual(result.error.path, bad.length === 2 ? ['flow', 1] : ['flow'])
    assert.equal(unwrap(binding.pin()), first)
  }
  flow = [1, 0]
  assert.equal(unwrap(binding.publish(commit(2))).stamp.revision, 2)
  binding.dispose()
})

test('full precision raster shares the CPU coordinate convention', () => {
  const raster = unwrap(fieldRaster(soil, port('soil')))
  const points = [
    [0, 0, 0.2],
    [1, 0, 0.4],
    [0, 1, 0.6],
    [1, 1, 0.8],
    [0.5, 0.5, 0.5],
    [-1, 0, 0.2],
  ]
  const batch = unwrap(
    soil.readMany(
      ground,
      Float64Array.from(points, (p) => p[0]),
      Float64Array.from(points, (p) => p[1]),
    ),
  )
  for (const [i, [x, z, expected]] of points.entries()) {
    assert.ok(Math.abs(batch.values[i] - expected) < 1e-12)
    assert.ok(Math.abs(unwrap(soil.read({ space: ground, x, z })).value - expected) < 1e-12)
    assert.ok(Math.abs(sampleRaster(raster, x, z) - expected) < 1e-6)
  }
  for (const f of [
    scalarField(grid, 'normalized', [0, 0, 0, 0]),
    scalarField(grid, 'normalized', [0, 0, 0, 0], { filter: 'monotone', edge: 'clamp' }),
    scalarField(lattice(ground, axis(0, 2, 2), grid.z), 'normalized', [0, 0, 0, 0], { edge: 'clamp' }),
  ])
    assert.equal(fieldRaster(compileField(f), port('soil')).ok, false)
})
test('a rejected request cannot replace the pinned inputs for a retry or an accepted frame', async () => {
  const b = unwrap(
    createWorldBinding({
      scope,
      clock: 'sim',
      bindings: [],
      ports: { inputs: {}, outputs: {} },
      provider: {
        read() {
          return ok({})
        },
        dispose() {},
      },
    }),
  )
  const commit = (tick: number) => ({
    scope,
    at: tick * 1000,
    tick,
    state: {},
    outputs: [],
    stopped: false,
  })
  unwrap(b.publish(commit(41)))
  const display = unwrap(openPresentation({ id: 'screen', generation: 1 }, b))
  const { renderer, view, device } = setup()
  const views = await Promise.all(['a', 'b'].map((id) => view({ id })))
  const base = { world: world(), committedThrough: 42000, seq: 1, time: 0, delta: 0, views }
  const next = { ...base, seq: 2, time: 0.1, delta: 0.1 }
  const begin = device.begin.bind(device)
  let calls = 0
  device.begin = (n) => {
    const encoder = begin(n)
    return {
      ...encoder,
      submit() {
        if (++calls === 2) throw fault('frameDropped', [], 'drop camera b')
        encoder.submit()
      },
    }
  }
  const drawing = display.render(base)
  unwrap(b.publish(commit(42)))
  const failure = await drawing
  assert.ok(!failure.ok && failure.error.context.retry === true)
  assert.equal((await display.render(next)).ok, false)
  const accepted = unwrap(await display.render(base))
  assert.equal(accepted.inputTick, 41)
  assert.equal(accepted.stamp.at, 41000)
  assert.deepEqual(
    accepted.group.submissions.map((r) => r.owner),
    ['a', 'b'],
  )
  const rows = frameEvidence(accepted.group, views[0].plan)
  assert.deepEqual([...new Set(rows.map((row) => row.owner))], ['a', 'b'])
  assert.ok(
    rows.every((row) => row.sourcePath[0] === 'features' && row.sequence === 1 && row.implementation),
  )
  assert.throws(() => frameEvidence(accepted.group, { ...views[0].plan, hash: 'other' }))
  const ids = accepted.group.submissions.map((r) => r.submission)
  assert.equal(ids[1] - ids[0], 2)
  assert.equal(calls, 3)
  assert.equal((await display.render({ ...base, seq: 0 })).ok, false)
  assert.equal((await display.render({ ...base, delta: 0.5 })).ok, false)
  assert.equal(unwrap(await display.render(base)).execution.notices.length, 0)
  assert.equal(calls, 3)
  await views[1].update({ cycleBudget: 0 })
  const altered = await display.render(base)
  assert.ok(!altered.ok && altered.error.code === 'render.frameIdentity')
  assert.equal(calls, 3)
  const extracted = { world: next.world, scope, at: 42000, tick: 42, revisions: { bed: 1 } }
  for (const bad of [
    { tick: 41 },
    { at: 41000 },
    { world: world() },
    { scope: { ...scope, generation: 0 } },
    { revisions: { bed: -1 } },
  ]) {
    const rejected = await display.render({ ...next, extracted: { ...extracted, ...bad } })
    assert.ok(!rejected.ok && rejected.error.code === 'render.staleInput')
    assert.equal(calls, 3)
  }
  const fresh = unwrap(await display.render({ ...next, extracted }))
  assert.equal(fresh.inputTick, 42)
  extracted.revisions.bed = 2
  assert.equal(fresh.revisions?.bed, 1)
  assert.ok(!(await display.render({ ...next, extracted })).ok)
  assert.equal(calls, 5)
  display.dispose()
  renderer.dispose()
  b.dispose()
  assert.deepEqual(device.live, [])
})
