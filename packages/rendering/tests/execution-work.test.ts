import assert from 'node:assert/strict'
import test from 'node:test'
import { setup, run, basic } from './host-kit'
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
