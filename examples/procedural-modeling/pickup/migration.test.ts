import { test } from 'node:test'
import assert from 'node:assert/strict'
import { presets, read, keys, controls, defaults } from './parameters'
import { source } from './source'
import { readLegacyValues, importLegacyPickup } from './migration'
import {
  readModelProjectSync,
  packModelProject,
  projectDigest,
} from '../../../packages/engine/src/modeling/project-source'

// Small standard template for validating the migration boundary independent of truck rendering.
function template() {
  const root = {
    kind: 'modeling.project',
    version: 1,
    id: 'talus',
    seed: 42,
    library: 'workshop@4',
    lock: { vocabulary: 'modeling.standard@1', definitions: 'everlight.modeling/4', modules: {} },
    inputs: Object.fromEntries(
      keys.map((k) => {
        const { min, initial, max, label, step, unit } = controls[k]
        return [
          k,
          {
            min,
            default: initial,
            max,
            label,
            step,
            type: unit === '°' ? 'angle.deg' : 'length.' + unit,
          },
        ]
      }),
    ),
    values: defaults,
    groups: [
      {
        id: 'deck',
        title: '적재함 바닥',
        prototype: {
          solid: {
            compose: [{ use: 'shape.box@1', options: { id: 'deck', width: 1, height: 1, depth: 1 } }],
            output: 'deck',
          },
        },
        sites: [{ site: ['self'], position: [0, 0, 0], unit: 'mm' }],
      },
    ],
  }
  return read(
    readModelProjectSync({
      entry: 'talus.json',
      files: [{ path: 'talus.json', text: JSON.stringify(root) }],
    }),
  )
}
test('explicit legacy import preserves the trusted template and all 17 typed values', () => {
  const original = template()
  for (const p of [...presets.map((x) => x.values), { ...defaults, bedLength: 1820 }]) {
    const data = JSON.stringify(source(p), null, 2)
    const { source: output, report } = read(importLegacyPickup(data, original, '6493ad43'))
    assert.equal(report.inputDigest, projectDigest(data))
    assert.equal(report.templateDigest, original.digest)
    assert.equal(report.mapped.length, 17)
    assert.deepEqual(report.unmatched, [])
    const packageText = read(packModelProject(output))
    assert.deepEqual(read(readModelProjectSync({ packageText })).root.values, p)
    assert.deepEqual(original.root.values, defaults)
  }
})
test('legacy import rejects unknown versions, extra/missing fields and coupled invalid values', () => {
  const original = template(),
    input = source()
  assert.equal(importLegacyPickup(input, original, undefined as never).ok, false)
  assert.equal(importLegacyPickup(input, original, 'wrong' as never).ok, false)
  for (const bad of [
    { ...input, library: 'other' },
    { ...input, seed: 0 },
    { ...input, extra: 1 },
    source({ ...defaults, tire: 740, rim: 22 }),
    source({ ...defaults, bedLength: 1581 }),
    source({ ...defaults, bedLength: undefined as never }),
  ]) {
    assert.throws(() => readLegacyValues(bad))
    assert.equal(importLegacyPickup(bad, original, '6493ad43').ok, false)
  }
})
