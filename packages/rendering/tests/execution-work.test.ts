import assert from 'node:assert/strict'
import test from 'node:test'
import { setup, run, basic } from './host-kit'
import { requiredInput } from '../src/compile/demand'
import { compilePlan } from '../src/compile'
import { webgpu, webgl } from './graph-fixtures'

const execution = { resolution: 'native', trace: 'detail', mode: 'auto' } as const
test('native policy preserves output on refusal and reports only submitted work', async () => {
  const kit = setup({ execution })
  try {
    const v = await kit.view({ size: [1920, 1080] })
    assert.equal(v.inspect().work, undefined)
    run(v)
    const report = v.inspect()
    assert.ok(report.work!.submission > 0)
    assert.deepEqual(report.renderSize, [1920, 1080])
    assert.equal(
      Object.values(report.work!.counts).reduce((n, c) => n + c, 0),
      report.passes.length,
    )
    await assert.rejects(v.update({ scale: [2, 3] }), /1:1/)
    assert.equal(v.inspect().work!.submission, report.work!.submission)
    assert.equal(report.work!.operations!.length, v.plan.work!.ops.length)
    for (const [i, op] of report.work!.operations!.entries()) {
      const tasks = op.dispatches.map((k) => report.work!.dispatches![k])
      assert.equal(tasks.length > 0, op.state === 'ran' || op.state === 'part')
      assert.ok(tasks.every((t) => t.kind === 'pass' && t.pass === v.plan.work!.ops[i].pass))
    }
  } finally {
    kit.renderer.dispose()
    kit.device.dispose()
  }
})
test('forcing one image operation preserves graph identity and changes only its physical program', () => {
  const plan = compilePlan(basic, webgpu, execution)
  const op = plan.work!.ops.find((o) => o.pass === 'output.encode')!
  const force = { work: op.key, route: 'compute' } as const
  const forced = compilePlan(basic, webgpu, { ...execution, mode: 'forced', force })
  assert.equal(plan.hash, forced.hash)
  assert.notEqual(plan.work!.hash, forced.work!.hash)
  assert.equal(forced.passes.find((p) => p.pass.id === op.pass)!.method, 'compute')
  assert.throws(() => compilePlan(basic, webgl, { ...execution, mode: 'forced', force }))
})
test('a budget failure precedes submission and never reduces native extent', async () => {
  const kit = setup({
    execution: { ...execution, limits: { totalBytes: 1, workBytes: 1, cacheBytes: 1 } },
  })
  try {
    const view = await kit.view({ size: [3840, 2160] })
    assert.throws(() => run(view), /budget/)
    assert.equal(view.inspect().execution.submitted, 0)
    assert.deepEqual(view.inspect().renderSize, [3840, 2160])
  } finally {
    kit.renderer.dispose()
    kit.device.dispose()
  }
})

test('region hints are checked against producer aliases, including JSON round trips', () => {
  const doc = JSON.parse(JSON.stringify(basic))
  const target = doc.features
    .flatMap((f: { implementations: { passes: unknown[] }[] }) =>
      f.implementations.flatMap((i) => i.passes ?? []),
    )
    .find((p: { id: string }) => p.id === 'output.encode')
  target.evaluation = {
    version: 1,
    domain: 'screen',
    consumer: 'camera',
    output: 'color',
    depends: [],
    samples: [
      {
        read: 'source',
        footprint: { kind: 'grid', step: [1, 1], shift: [0, 0], halo: [0, 0], edge: 'clamp' },
      },
    ],
  }
  const op = compilePlan(doc, webgpu, execution).work!.ops.find((op) => op.pass === 'output.encode')!
  assert.deepEqual(op.evaluation, target.evaluation)
  target.evaluation.samples[0].read = 'wrong'
  assert.throws(() => compilePlan(doc, webgpu, execution), /distinct read/)
  target.evaluation.output = 'other'
  assert.throws(() => compilePlan(doc, webgpu, execution), /name a write/)
})

test('backward demand keeps wrapped corners disjoint and treats an unknown projection as complete', () => {
  const size = { kind: 'texture', width: 8, height: 5, depth: 1, mips: 1 } as const
  const box = { x: 0, y: 0, z: 0, width: 1, height: 1, depth: 1 }
  const grid = { kind: 'grid', step: [2, 3], shift: [0, 0], halo: [1, 1], edge: 'repeat' } as const
  const parts = requiredInput(box, size, grid)
  assert.equal(parts.length, 4)
  assert.equal(
    parts.reduce((n, r) => n + r.width * r.height, 0),
    9,
  )
  assert.deepEqual(requiredInput(box, size, { ...grid, edge: 'border', shift: [-3, -3] }), [])
  assert.deepEqual(requiredInput(box, size, { ...grid, edge: 'clamp', shift: [-3, -3] }), [box])
  assert.deepEqual(requiredInput({ ...box, x: 1, y: 1, width: 2 }, size, grid), [
    { ...box, x: 1, y: 2, width: 5, height: 3 },
  ])
  assert.deepEqual(
    requiredInput(box, size, { kind: 'projection', transform: 'camera', bounds: 'box', halo: [1, 1] }),
    [{ ...box, width: 8, height: 5 }],
  )
})

test('the two additive lights share a bounded tile list with a complete route for reference and WebGL', async () => {
  const { lit, testSky } = await import('./gpu/lighting.world')
  const { deferredLighting } = await import('../src/features')
  const { tileGrid } = await import('../src/features/common/tiles')
  const { linkProgram } = await import('../src/shader/link')
  const { createRecordingDevice } = await import('../src/backend')
  const recording = (compute: boolean) => {
    const device = createRecordingDevice({ compute })
    device.dispose()
    return device.capabilities
  }
  const webgpu = recording(true),
    webgl = recording(false)
  const doc = lit('occupied', testSky, deferredLighting({ tiles: true }))
  const compiled = compilePlan(JSON.parse(JSON.stringify(doc)), webgpu, execution)
  const choice = (p: typeof compiled) =>
    p.selected.find((s) => s.feature === 'lighting.deferred')?.implementation
  const lists = (p: typeof compiled) => p.passes.filter((p) => p.pass.id === 'lighting.classify')
  assert.equal(choice(compiled), 'occupied')
  assert.equal(lists(compiled).length, 1)
  const a = compiled.work!.ops.find((o) => o.pass === 'lighting.direct')!
  const full = compilePlan(doc, webgpu, {
    ...execution,
    mode: 'forced',
    force: { work: a.key, route: 'direct' },
  })
  assert.equal(choice(full), 'complete')
  assert.equal(lists(full).length, 0)
  const b = full.work!.ops.find((o) => o.pass === 'lighting.ambient')!
  assert.equal(
    choice(
      compilePlan(doc, webgpu, { ...execution, mode: 'forced', force: { work: b.key, route: 'tiles' } }),
    ),
    'occupied',
  )
  assert.equal(choice(compilePlan(doc, webgpu, { ...execution, mode: 'reference' })), 'complete')
  assert.equal(choice(compilePlan(doc, webgl, execution)), 'complete')
  assert.throws(() =>
    compilePlan(doc, webgl, { ...execution, mode: 'forced', force: { work: b.key, route: 'tiles' } }),
  )
  assert.equal(tileGrid([1920, 1080]).count, 8160)
  assert.equal(tileGrid([3840, 2160]).count, 32400)
  assert.equal(tileGrid([17, 17]).count, 4)
  for (const id of ['lighting.direct', 'lighting.ambient']) {
    const item = compiled.passes.find((p) => p.pass.id === id)!
    assert.ok(item.pass.type === 'raster')
    assert.deepEqual(item.pass.draw, { kind: 'indirectVertices', args: 'lighting.tileDraw', count: 1 })
    assert.ok(item.reads.some((r) => r.read.resource === 'lighting.tiles'))
    const code = (p: typeof compiled) =>
      linkProgram(
        p.passes.find((row) => row.pass.id === id)!,
        0,
        p,
        'wgsl',
      ).wgsl!.source.code
    const kernel = (s: string) => s.slice(s.indexOf('fn lighting_value(')).split('\n}')[0]
    assert.match(kernel(code(compiled)), /gbuffer_load/)
    assert.equal(kernel(code(compiled)), kernel(code(full)))
  }
})

test('device reservations count two pools, shared slots once and both copies on a resize', async () => {
  const { createStoragePool } = await import('../src/host/storage')
  const { createRecordingDevice } = await import('../src/backend')
  const dev = createRecordingDevice()
  const a = createStoragePool(dev),
    b = createStoragePool(dev)
  const shape = (bytes: number) =>
    ({
      kind: 'buffer',
      copies: 1,
      description: { label: 'values', bytes, words: 1, usage: ['storage'] },
    }) as const
  const item = (bytes: number) =>
    ({ key: 'slot', grow: false, shape: shape(bytes), budget: 'work' }) as const
  const limit = { totalBytes: 128, workBytes: 64, cacheBytes: 64 }
  const left = {},
    right = {}
  a.claim('slot', left)
  a.claim('slot', right)
  b.claim('slot', right)
  try {
    const encoder = dev.begin(1)
    a.admit([item(64)], limit)
    a.ensure('slot', shape(64), encoder, false, 'work')
    encoder.submit()
    a.admit([item(64)], limit)
    assert.throws(() => a.admit([item(16)], limit), /budget/)
    assert.throws(() => b.admit([item(16)], limit), /budget/)
    b.admit([{ ...item(64), budget: 'cache' }], limit)
    assert.throws(
      () => b.admit([{ ...item(68), budget: 'cache' }], { ...limit, totalBytes: 512 }),
      /budget/,
    )
    a.release('slot', left)
    assert.throws(() => b.admit([item(16)], limit), /budget/)
    a.release('slot', right)
    b.admit([item(64)], limit)
  } finally {
    a.clear()
    b.clear()
    dev.dispose()
  }
})

test('a native reference or a constrained arena keeps GPU traversal and drops all virtual tile storage', async () => {
  const { drawn } = await import('./gpu/geometry.world')
  const { standardMaterial } = await import('../src/features')
  const { createRecordingDevice } = await import('../src/backend')
  const device = createRecordingDevice()
  try {
    const doc = drawn({ virtual: true, virtualRaster: true, occlusion: true }, standardMaterial())
    const plan = (policy: import('../src/ir/types').ExecutionPolicy) =>
      compilePlan(doc, device.capabilities, policy)
    const tiled = plan(execution)
    const op = tiled.work!.ops.find((r) => r.pass === 'geometry.virtual.classify')!
    assert.ok(op)
    for (const chosen of [
      plan({ ...execution, mode: 'reference' }),
      plan({ ...execution, mode: 'forced', force: { work: op.key, route: 'hardware' } }),
      plan({ ...execution, limits: { totalBytes: 2 ** 31, workBytes: 0, cacheBytes: 0 } }),
    ]) {
      assert.ok(chosen.resources.some((r) => r.resource.id === 'geometry.virtual.active'))
      assert.ok(!chosen.resources.some((r) => r.resource.id === 'geometry.virtual.visibility'))
      assert.ok(!chosen.passes.some((r) => r.pass.id === 'geometry.virtual.classify'))
    }
  } finally {
    device.dispose()
  }
})
