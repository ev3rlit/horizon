// Two public extension points. No engine registry edits and no persisted host callbacks.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import * as animation from 'everlight-engine/animation'
import * as operation from 'everlight-engine/operation'
import { rows } from 'everlight-engine/composition'
import { geometry } from 'everlight-engine/geometry'
import { deform } from '@everlight/deformation'
import { garden } from '../../../examples/motion/reed.ts'

function get(r) {
  assert.ok(r.ok, JSON.stringify(r.error))
  return r.value
}
const expr = rows.op('stretchY', operation.geometry.box(2), 1.5)
const ports = { stretchY: rows.port('query', {}, 2, () => (g, k) => deform.stretch(1, k, g)) }
const data = JSON.parse(JSON.stringify(get(operation.compile(expr, { ports })).document))
const missing = operation.compile(data)
assert.ok(!missing.ok)
assert.equal(missing.error.code, 'operation.failed')
const box = get(operation.execute(get(operation.compile(data, { ports })), {}))
assert.equal(box.bounds.max[1] - box.bounds.min[1], 3)
console.log('query', { unlinked: missing.error.code, height: 3 })

// Extend an existing five-node source, leaving the original sockets accessible.
const source = JSON.parse(
  readFileSync(new URL('../character-animation/reed.source.json', import.meta.url), 'utf8'),
)
const plant = geometry.create({
  key: 'stem',
  revision: 7,
  positions: [
    [0, 0, 0],
    [1, 0, 0.125],
    [2, 0, 0],
    [0, 0.5, 0],
    [1, 0.5, 0],
    [2, 0.5, 0],
  ],
  corners: [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4],
})
const ref = animation.animationRefSchema
const stretch = animation.animationOperation(
  z.strictObject({ id: z.string(), mesh: ref, factor: ref }),
  {
    revision: '1',
    sockets: (o) => ({
      mesh: { ref: o.mesh, path: ['mesh'], expect: { kind: 'geometry' } },
      factor: {
        ref: o.factor,
        path: ['factor'],
        expect: { kind: 'scalar', unit: 'ratio', clock: 'growth' },
      },
    }),
    outputs: (_, p) => ({ geometry: p.mesh }),
    evaluate: (_, p) => ({ geometry: deform.stretch(1, p.factor, p.mesh) }),
  },
)
const factor = { source: 'amount', unit: 'ratio', clock: 'growth' }
source.inputs.factor = factor
source.program.compose.push({
  use: 'sample.stretch@1',
  options: { id: 'adjust', mesh: source.outputs.stem, factor: { input: 'factor' } },
})
source.outputs.changed = { from: 'adjust', output: 'geometry' }
const provider = {
  ...garden,
  operations: { ...garden.operations, 'sample.stretch@1': stretch },
  inputs: {
    ...garden.inputs,
    factor: {
      declaration: factor,
      port: { kind: 'scalar', unit: 'ratio', clock: 'growth' },
      validate: (x) => Number.isFinite(x) && x > 0,
    },
  },
}
const plan = get(animation.compileAnimationSource(JSON.parse(JSON.stringify(source)), provider))
const bound = get(plan.bind({ plant: { revision: 7, value: plant } }))
const signals = { angle: 90, factor: 2 }
const sockets = get(bound.evaluate(signals, ['sockets']))
const shape = get(bound.evaluate(signals, ['stem', 'changed', 'changed']))
assert.deepEqual(sockets.executed, ['axis', 'bent', 'placed'])
assert.equal(shape.executed.length, 6)
assert.equal(shape.values.stem.stage, 'skeleton')
assert.equal(shape.values.changed.stage, 'skeleton')
assert.ok(Math.abs(shape.values.changed.positions[1][1] - 1) < 1e-10)
assert.equal(bound.evaluate({ ...signals, factor: 0 }).ok, false)
assert.deepEqual(
  get(bound.evaluate({ ...signals, factor: 1 }, ['changed'])).values.changed.positions,
  shape.values.stem.positions,
)
const invalid = animation.compileAnimationSource(source, {
  ...provider,
  inputs: {
    ...provider.inputs,
    factor: { ...provider.inputs.factor, port: { ...provider.inputs.factor.port, clock: 'preview' } },
  },
})
assert.ok(!invalid.ok)
assert.equal(invalid.error.code, 'animation.portMismatch')
assert.deepEqual(invalid.error.path, ['inputs', 'factor'])
console.log('animation', {
  sockets: sockets.executed,
  shape: shape.executed,
  stage: shape.values.changed.stage,
  point: shape.values.changed.positions[1],
  clockMismatch: invalid.error.code,
  path: invalid.error.path,
})
