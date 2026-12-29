import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { err, ok, type Result } from '../src/engine'
import { fault } from '../src/ir/fault'
import { materialSourceInfo } from '../src/features/material/exchange'
import {
  materialFunction,
  materialName as as,
  materialRef,
  materialSource,
} from '../src/features/material/source'
import { color, surface } from '../src/features/material/surface'
import { applyMaterialVariant, type MaterialOverride } from '../src/features/material/variants'

const outputs = { value: { kind: 'surface' } } as const
const plaster = materialFunction(z.strictObject({ as, hue: z.number() }), outputs, (o) => ({
  value: surface.of({ color: color.rgb(o.hue, 0.4, 0.6) }),
}))
const tint = materialFunction(
  z.strictObject({ as, from: materialRef, gain: z.number().min(0).max(1) }),
  outputs,
  (o, read) => {
    const base = read(o.from, 'surface')
    return { value: surface.with(base, { color: color.scale(surface.color(base), o.gain) }) }
  },
)
const pair = materialFunction(
  z.strictObject({ as, first: materialRef, second: materialRef }),
  outputs,
  (o, read) => {
    const first = read(o.first, 'surface'),
      second = read(o.second, 'surface')
    return {
      value: surface.with(first, { color: color.mix(surface.color(first), surface.color(second), 0.5) }),
    }
  },
)
const functions = { 'plaster@1': plaster, 'tint@1': tint, 'tint@2': tint, 'mix@1': pair }
const base = { use: 'plaster@1', options: { as: 'base', hue: 0.3 } }
const paint = { use: 'tint@1', options: { as: 'paint', from: { ref: 'base' }, gain: 0.8 } }
const coat = { use: 'tint@1', options: { as: 'coat', from: { ref: 'paint' }, gain: 0.65 } }
const mix = { use: 'mix@1', options: { as: 'mix', first: { ref: 'paint' }, second: { ref: 'coat' } } }
const wall = { id: 'wall', body: { version: 1, compose: [base, paint, coat, mix] }, out: { ref: 'mix' } }
const source = {
  kind: 'rendering.source',
  version: 1,
  id: 'study',
  program: { version: 1, compose: [{ use: 'finish@1', options: wall }] },
}
const digest = materialSourceInfo(source, 'wall').digest
const override = (...changes: MaterialOverride['changes']) => ({
  finish: 'wall',
  baseDigest: digest,
  changes,
})
function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

test('an ordered batch repairs temporary missing references and validates one final proposal', () => {
  let approvals = 0
  const sourceBefore = JSON.stringify(source)
  const patch = override(
    { op: 'remove', path: ['base'], expected: base },
    {
      op: 'insert',
      path: ['paint'],
      expected: 'tint@1',
      where: 'before',
      call: { ...base, options: { as: 'next', hue: 0.4 } },
    },
    { op: 'connect', path: ['paint'], input: 'from', expected: { ref: 'base' }, value: { ref: 'next' } },
    { op: 'replace', path: ['paint'], expected: 'tint@1', use: 'tint@2' },
    { op: 'set', path: ['paint'], input: 'gain', expected: 0.8, value: 0.7 },
  )
  const result = value(
    applyMaterialVariant(source, patch, {
      functions,
      validate: (proposal) => {
        approvals++
        assert.ok(Object.isFrozen(proposal.source))
        assert.equal(proposal.plan.origins[1].use, 'tint@2')
        return ok(undefined)
      },
    }),
  )
  assert.equal(approvals, 1)
  assert.equal(JSON.stringify(source), sourceBefore)
  assert.notEqual(result.digest, digest)
  const info = materialSourceInfo(result.source, 'wall', ['paint'])
  assert.equal(result.digest, info.digest)
  assert.equal(info.selected?.options.gain, 0.7)
  assert.deepEqual(info.selected?.inputs, ['next'])
  assert.equal(applyMaterialVariant(result.source, patch, { functions }).ok, false)
})

test('conflicts, invalid redirects, incompatible signatures or host rejection leave the old source intact', () => {
  const set = { op: 'set', path: ['paint'], input: 'gain', expected: 0.8, value: 0.9 } as const
  const patch = override({ ...set, path: ['paint'] })
  const host = applyMaterialVariant(source, patch, {
    functions,
    validate: () => err(fault('host', [], 'Declined').data),
  })
  assert.ok(!host.ok && host.error.code === 'render.host')
  const failures: MaterialOverride[] = [
    override({ op: 'set', path: ['paint'], input: 'gain', expected: 0.75, value: 0.9 }),
    override({ op: 'set', path: ['paint'], input: 'gain', expected: 0.8, value: 2 }),
    override({
      op: 'set',
      path: ['paint'],
      input: 'from',
      expected: { ref: 'base' },
      value: { ref: 'coat' },
    }),
    override({
      op: 'connect',
      path: ['paint'],
      input: 'from',
      expected: { ref: 'base' },
      value: { ref: 'coat' },
    }),
    override({ op: 'remove', path: ['base'], expected: base }),
    override({ op: 'replace', path: ['paint'], expected: 'tint@1', use: 'tint@8' }),
    override({ op: 'insert', path: ['paint'], expected: 'tint@1', where: 'after', call: paint }),
    override({ op: 'inline', path: ['paint'], expected: paint }),
  ]
  for (const change of failures)
    assert.equal(applyMaterialVariant(source, change, { functions }).ok, false)
  assert.equal(materialSourceInfo(source, 'wall').digest, digest)
})

test('extract lifts inputs, exposes each outbound port, and inlining round-trips the same plan', () => {
  const original = value(materialSource({ functions }).resolve(wall))
  const extract = override({
    op: 'extract',
    path: ['paint'],
    expected: [paint, coat],
    use: 'finishLayer@1',
    as: 'panel',
    inputs: { strength: { call: 'paint', input: 'gain', min: 0, max: 1, unit: 'ratio' } },
  })
  const variant = value(applyMaterialVariant(source, extract, { functions }))
  assert.equal(variant.definitions.length, 1)
  assert.deepEqual(variant.definitions[0].inputs.base, { kind: 'surface' })
  assert.deepEqual(variant.definitions[0].outputs, { paint: { ref: 'paint' }, coat: { ref: 'coat' } })
  assert.deepEqual(variant.plan.steps, original.steps)
  const resolved = materialSource({
    functions,
    definitions: JSON.parse(JSON.stringify(variant.definitions)),
  })
  assert.deepEqual(
    value(resolved.resolve(variant.source.program.compose[0].options)).steps,
    original.steps,
  )
  const inline = override({
    op: 'inline',
    path: ['panel'],
    expected: {
      use: 'finishLayer@1',
      options: { as: 'panel', base: { ref: 'base' }, strength: 0.8 },
    },
  })
  const restored = value(
    applyMaterialVariant(
      variant.source,
      { ...inline, baseDigest: variant.digest },
      { functions, definitions: variant.definitions },
    ),
  )
  assert.equal(restored.digest, digest)
  assert.deepEqual(restored.plan.steps, original.steps)
  assert.equal(
    applyMaterialVariant(variant.source, { ...inline, baseDigest: variant.digest }, { functions }).ok,
    false,
  )
})

test('two calls to an extracted definition can be inlined independently without capturing local names', () => {
  const extract = override({
    op: 'extract',
    path: ['paint'],
    expected: [paint],
    use: 'coat@1',
    as: 'outer',
  })
  const result = value(applyMaterialVariant(source, extract, { functions }))
  const copy = { use: 'coat@1', options: { as: 'second', base: { ref: 'base' } } }
  const patch = override(
    { op: 'insert', path: ['outer'], expected: 'coat@1', where: 'before', call: copy },
    { op: 'inline', path: ['second'], expected: copy },
    {
      op: 'inline',
      path: ['outer'],
      expected: { use: 'coat@1', options: { as: 'outer', base: { ref: 'base' } } },
    },
  )
  const inline = value(
    applyMaterialVariant(
      result.source,
      { ...patch, baseDigest: result.digest },
      { functions, definitions: result.definitions },
    ),
  )
  const names = inline.plan.origins.map((x) => x.call[0])
  assert.deepEqual(names, ['base', 'paint', 'outer.paint', 'coat', 'mix'])
  const info = materialSourceInfo(inline.source, 'wall', ['coat'])
  assert.deepEqual(info.selected?.inputs, ['outer.paint'])
})
