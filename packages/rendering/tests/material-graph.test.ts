import assert from 'node:assert/strict'
import test from 'node:test'
import type { Result } from '../src/engine'
import { createMaterialGraph, type MaterialGraphCommand } from '../src/features/material/graph'
import {
  materialPrimitives as functions,
  materialPalette as palette,
} from '../src/features/material/primitives'

function value<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const start = () => createMaterialGraph({ functions, palette, finish: 'brick' })
const grid = { width: 4, height: 4, extentM: [0.04, 0.04] } as const
const recipe: MaterialGraphCommand[] = [
  { op: 'add', use: 'surface@1', as: 'brick' },
  { op: 'add', use: 'pigment@1', as: 'dye' },
  { op: 'add', use: 'cells@1', as: 'grain' },
  { op: 'connect', as: 'dye', input: 'mask', from: { ref: 'grain', port: 'random' } },
  { op: 'connect', as: 'brick', input: 'color', from: { ref: 'dye' } },
]
test('empty drafts round trip and the palette creates typed, ordered, composable calls', () => {
  const session = start()
  assert.equal(session.read().valid, false)
  const copy = createMaterialGraph({ functions, palette, source: JSON.stringify(session.save()) })
  assert.equal(copy.read().digest, session.read().digest)
  const first = value(copy.apply(recipe))
  assert.equal(first.valid, true)
  assert.deepEqual(first.out, { ref: 'brick' })
  assert.deepEqual(
    first.calls.map((c) => c.options.as),
    ['grain', 'dye', 'brick'],
  )
  const compatible = copy.compatible('brick', 'color')
  assert.deepEqual(compatible, [{ ref: 'dye', port: 'value' }])
  assert.deepEqual(copy.trace('grain').affects, ['dye', 'brick'])
  assert.deepEqual(copy.trace('brick').dependencies, ['dye', 'grain'])
  assert.ok(copy.trace('grain').channels.includes('color'))
  assert.equal(
    copy.apply({ op: 'connect', as: 'brick', input: 'color', from: { ref: 'grain', port: 'edge' } }).ok,
    false,
  )
  assert.equal(copy.apply({ op: 'connect', as: 'dye', input: 'mask', from: { ref: 'grain' } }).ok, false)
  assert.equal(copy.apply({ op: 'move', as: 'grain', index: 1 }).ok, false)
  assert.equal(copy.apply({ op: 'output', as: 'dye' }).ok, false)
  assert.equal(copy.read().digest, first.digest)
  assert.ok(
    copy.catalog('surface@1')[0].inputs.some((i) => i.id === 'roughness' && i.default !== undefined),
  )
})
test('detached edits use a single history entry, preserve the last valid plan and reject stale approvals', () => {
  const graph = start()
  const base = value(graph.apply(recipe))
  const commands: MaterialGraphCommand[] = [
    { op: 'rename', as: 'dye', name: 'ochre' },
    { op: 'duplicate', as: 'brick', name: 'tile' },
    { op: 'output', as: 'tile' },
  ]
  const proposed = value(graph.propose(commands, base.digest))
  assert.deepEqual(proposed.diff.added, ['ochre', 'tile'])
  assert.deepEqual(proposed.diff.removed, ['dye'])
  assert.equal(graph.read(), base)
  const installed = value(graph.apply(commands, base.digest))
  assert.equal(installed.digest, proposed.digest)
  assert.deepEqual(installed.calls.at(-1)?.options.color, { ref: 'ochre' })
  assert.equal(graph.apply(commands, base.digest).ok, false)
  assert.equal(value(graph.undo()).digest, base.digest)
  const restored = value(graph.redo())
  assert.equal(restored.digest, installed.digest)
  const draft = value(graph.apply({ op: 'disconnect', as: 'ochre', input: 'mask' }))
  assert.equal(draft.plan, restored.plan)
  assert.equal(draft.lastGoodDigest, installed.digest)
  assert.equal(draft.valid, false)
  assert.ok(draft.issues.length)
  assert.equal(
    value(
      graph.apply({ op: 'connect', as: 'ochre', input: 'mask', from: { ref: 'grain', port: 'edge' } }),
    ).valid,
    true,
  )
  const bad = value(graph.apply({ op: 'set', as: 'tile', input: 'roughness', value: 2 }))
  assert.equal(bad.valid, false)
  assert.equal(value(graph.undo()).valid, true)
  assert.equal(value(graph.apply({ op: 'remove', as: 'tile' })).out, undefined)
  assert.equal(graph.redo().ok, false)
  assert.equal(value(graph.apply({ op: 'output', as: 'brick' })).valid, true)
  assert.equal(
    value(graph.apply({ op: 'replace', as: 'grain', use: 'cells@1', options: { seed: 13 } })).valid,
    true,
  )
})
test('nested definitions expose parameters, survive serialization and inline without changing pixels', () => {
  const graph = start()
  value(graph.apply(recipe))
  const original = value(graph.inspect('brick', undefined, grid))
  const numeric = { call: 'grain', input: 'seed', unit: 'seed', min: 0, max: 1000 }
  const detail = value(
    graph.apply({
      op: 'extract',
      use: 'speckles@1',
      as: 'speckles',
      calls: ['grain'],
      inputs: { seed: numeric },
    }),
  )
  assert.ok(detail.valid)
  const named = value(
    graph.apply({ op: 'extract', use: 'glaze@1', as: 'glaze', calls: ['speckles', 'dye'] }),
  )
  assert.equal(named.definitions.length, 2)
  const restored = createMaterialGraph({ functions, palette, source: JSON.stringify(graph.save()) })
  assert.equal(restored.read().digest, named.digest)
  assert.deepEqual(value(restored.inspect('brick', undefined, grid)), original)
  assert.equal(restored.catalog('glaze@1')[0].outputs[0].kind, 'color')
  value(restored.apply({ op: 'inline', as: 'glaze' }))
  value(restored.apply({ op: 'inline', as: 'speckles' }))
  assert.deepEqual(value(restored.inspect('brick', undefined, grid)), original)
})
test('inspect prunes incomplete unrelated calls, caches outputs and protects stored pixel data', () => {
  const graph = start()
  value(graph.apply(recipe))
  assert.equal(graph.inspect('grain', undefined, grid).ok, false)
  const first = value(graph.inspect('grain', 'random', grid))
  const expected = structuredClone(first)
  first.planes[0].fill(-1)
  value(graph.apply({ op: 'set', as: 'brick', input: 'roughness', value: 0.8 }))
  assert.deepEqual(value(graph.inspect('grain', 'random', grid)), expected)
  assert.equal(graph.cache().hits, 1)
  value(graph.apply({ op: 'add', use: 'smooth@1', as: 'unwired' }))
  assert.ok(!graph.read().valid)
  assert.ok(graph.inspect('dye', undefined, grid).ok)
  assert.ok(graph.inspect('brick', undefined, grid).ok)
  assert.equal(graph.inspect('grain', 'random', { ...grid, budgetBytes: 1 }).ok, false)
  assert.equal(graph.inspect('grain', 'random', { ...grid, signal: AbortSignal.abort() }).ok, false)
  value(graph.apply({ op: 'set', as: 'grain', input: 'seed', value: 31 }))
  assert.notDeepEqual(value(graph.inspect('grain', 'random', grid)), expected)
})
test('cycles, malformed batches and duplicate names leave the original graph untouched', () => {
  const graph = start()
  const first = value(
    graph.apply([
      { op: 'add', as: 'a', use: 'combine@1' },
      { op: 'add', as: 'b', use: 'combine@1' },
      { op: 'connect', as: 'b', input: 'left', from: { ref: 'a' } },
    ]),
  )
  assert.equal(graph.apply({ op: 'connect', as: 'a', input: 'right', from: { ref: 'b' } }).ok, false)
  assert.equal(
    graph.apply([
      { op: 'rename', as: 'a', name: 'c' },
      { op: 'add', as: 'c', use: 'noise@1' },
    ]).ok,
    false,
  )
  assert.equal(graph.apply({ op: 'set', as: 'a', input: 'left', value: NaN }).ok, false)
  assert.equal(graph.read(), first)
})

test('incremental CPU previews prune cached branches and preserve the fresh output including CSE', () => {
  const graph = start()
  value(graph.apply(recipe))
  value(graph.inspect('brick', undefined, grid))
  const cold = graph.cache().executed
  value(graph.apply({ op: 'set', as: 'brick', input: 'roughness', value: 0.65 }))
  const updated = value(graph.inspect('brick', undefined, grid))
  assert.ok(graph.cache().reused > 0)
  assert.ok(graph.cache().pruned > 0)
  assert.ok(graph.cache().executed < cold)
  graph.clearCache()
  assert.equal(graph.cache().registers, 0)
  assert.deepEqual(value(graph.inspect('brick', undefined, grid)), updated)
  value(
    graph.apply([
      { op: 'duplicate', as: 'brick', name: 'copy' },
      {
        op: 'add',
        use: 'coat@1',
        as: 'coating',
        options: { base: { ref: 'brick' }, top: { ref: 'copy' } },
      },
      { op: 'output', as: 'coating' },
    ]),
  )
  const measured = value(graph.profile(grid))
  assert.equal(measured.outputBytes, 4 * 4 * 64)
  assert.ok(measured.stats.common > 0)
  assert.ok(measured.costs.some((c) => c.registerBytes > 0))
  assert.ok(measured.costs.every((c) => c.ms >= 0))
})

test('typed tuple components use metre fields and preserve the remaining vector', () => {
  const graph = start()
  value(
    graph.apply([
      { op: 'add', use: 'point@1', as: 'point' },
      { op: 'add', use: 'number@1', as: 'ratio' },
      { op: 'add', use: 'distance@1', as: 'offset', options: { from: { ref: 'ratio' } } },
      {
        op: 'add',
        use: 'warp@1',
        as: 'warp',
        options: { at: { ref: 'point' }, offsetM: [0.5, 0, 0.6] },
      },
    ]),
  )
  assert.equal(
    graph.apply({ op: 'connect', as: 'warp', input: 'offsetM.1', from: { ref: 'ratio' } }).ok,
    false,
  )
  assert.deepEqual(
    value(graph.apply({ op: 'connect', as: 'warp', input: 'offsetM.1', from: { ref: 'offset' } }))
      .calls[3].options.offsetM,
    [0.5, { ref: 'offset' }, 0.6],
  )
  assert.ok(graph.inspect('warp', undefined, grid).ok)
  assert.deepEqual(
    value(graph.apply({ op: 'disconnect', as: 'warp', input: 'offsetM.1' })).calls[3].options.offsetM,
    [0.5, 0, 0.6],
  )
})

test('reviewing a proposal is isolated from its caller and from later graph revisions', () => {
  const graph = start()
  const request = graph.request('Make the surface warm')
  assert.equal(request.responseSchema.type, 'object')
  const proposal = {
    kind: 'material.proposal',
    version: 1,
    title: 'Clay',
    baseDigest: request.baseDigest,
    commands: [...recipe, { op: 'rename', as: 'dye', name: 'clay' }],
  }
  const copy = structuredClone(proposal)
  const reviewed = value(graph.review(proposal))
  assert.deepEqual(proposal, copy)
  assert.deepEqual(graph.read().calls, [])
  assert.equal(
    value(graph.apply(reviewed.proposal.commands, reviewed.proposal.baseDigest)).digest,
    reviewed.after.digest,
  )
  assert.equal(graph.review(proposal).ok, false)
  assert.equal(graph.review({ ...proposal, baseDigest: graph.read().digest, extra: 'no' }).ok, false)
})

test('moving two adjacent unary layers rewires their shared application order without stealing a branch', () => {
  const graph = start()
  const commands: MaterialGraphCommand[] = [
    { op: 'add', use: 'surface@1', as: 'base' },
    { op: 'add', use: 'tint@1', as: 'a', options: { from: { ref: 'base' } } },
    { op: 'add', use: 'tint@1', as: 'b', options: { from: { ref: 'a' } } },
    { op: 'add', use: 'tint@1', as: 'c', options: { from: { ref: 'b' } } },
    { op: 'output', as: 'c' },
  ]
  value(graph.apply(commands))
  const swapped = value(graph.apply({ op: 'move', as: 'a', index: 2 }))
  assert.ok(swapped.valid)
  assert.deepEqual(graph.trace('c').dependencies, ['a', 'b', 'base'])
  value(graph.apply({ op: 'duplicate', as: 'a', name: 'fork' }))
  const before = graph.read()
  assert.equal(graph.apply({ op: 'move', as: 'b', index: 2 }).ok, false)
  assert.equal(graph.read(), before)
})
