import assert from 'node:assert/strict'
import test from 'node:test'
import {
  gradeMaterial,
  searchMaterials,
  type MaterialSearch,
  type MaterialTrial,
} from '../src/features/material/research'

const config: MaterialSearch = {
  sourceDigest: 'material@1',
  structures: ['auto', 'wind_sand', 'crystal'],
  seed: 17,
  slotsPerOrder: 4,
  parameters: {
    grain: { min: 0, max: 1, value: 0.5, unit: 'mm' },
    fixed: { min: 0, max: 1, value: 0.25, locked: true },
  },
  excluded: { crystal: 'No permitted implementation for this fixture.' },
}
function measure(t: MaterialTrial) {
  const score = 90 + (t.structure === 'wind_sand' ? 2 : 0) + 8 * t.values.grain
  return {
    report: gradeMaterial(Array(7).fill(score)),
    worstSeed: score - 1,
    gpuMs: 4 - t.values.grain,
    memoryBytes: 100,
    bytes: 500,
    operations: 6,
  }
}

test('both edit orders run the same budget with repeatable keys and actual Pareto selection', async () => {
  const first = await searchMaterials(config, measure)
  assert.deepEqual(first, await searchMaterials(config, async (x) => measure(x)))
  assert.equal(first.remaining, 0)
  assert.equal(first.evaluations, 8)
  assert.equal(first.trials.length, 8)
  assert.equal(first.trials[1].structure, 'wind_sand')
  assert.equal(first.trials[5].structure, 'auto')
  assert.ok(first.trials.every((t) => t.values.fixed === 0.25 && t.structure !== 'crystal'))
  assert.equal(first.selected?.structure, 'wind_sand')
  assert.equal(first.selected?.values.grain, 0.75)
  assert.equal(first.selected?.measurement?.report.emss, 98)
  assert.equal(first.trials[0].id, first.trials[4].id)
  assert.deepEqual(first.excluded, config.excluded)
  assert.equal(
    (await searchMaterials({ ...config, limits: { memoryBytes: 99 } }, measure)).selected,
    null,
  )
  assert.equal((await searchMaterials(config, (t) => ({ ...measure(t), gpuMs: null }))).selected, null)
})

test('partial metrics cannot win, and incomparable observations are not merged', async () => {
  const result = await searchMaterials(config, (t) => ({
    report: {
      ...gradeMaterial([null, null, 94, null, null, null, null]),
      diagnostics: {
        ...(t.structure === 'auto' ? { colorQ: 1 - t.values.grain } : { roughnessQ: 0 }),
      },
    },
  }))
  assert.equal(result.selected, null)
  assert.equal(result.proxies.length, 2)
  assert.equal(result.bestProxy?.values.grain, 0.75)
  assert.equal(result.bestProxy?.measurement?.report.emss, null)
})

test('rejections consume slots; an unimproved pair halves the next step', async () => {
  const result = await searchMaterials(
    {
      ...config,
      slotsPerOrder: 6,
      structures: ['auto', 'auto'],
      parameters: { grain: { min: 0, max: 1, value: 0 } },
    },
    (t) => {
      if (t.values.grain === 0.25) throw Error('unsupported')
      return { report: gradeMaterial(Array(7).fill(90)) }
    },
  )
  assert.equal(result.remaining, 0)
  for (const reason of ['duplicate', 'outOfRange', 'unsupported'])
    assert.ok(result.trials.some((t) => t.reason === reason))
  assert.ok(result.trials.some((t) => t.values.grain === 0.125))
  await assert.rejects(() =>
    searchMaterials({ ...config, parameters: { x: { min: 0, max: 1, value: 2 } } }, measure),
  )
})
