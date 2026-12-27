import assert from 'node:assert/strict'
import { test } from 'node:test'
import { comparisons, compareAll } from './compare-v3.mjs'

const input = (file) => ({ file, native: true, sha256: file, regionsSha256: 'mask-' + file })
const read = (left, right, mode) => ({
  mode,
  reference: input(left),
  candidate: input(right),
  summary: { pass: mode === 'code' ? true : null },
  regions: { fixed: [], missing: [], absent: ['wheel'], groups: {} },
})

test('Both visits are compared per resolution, never across pixel grids', () => {
  const work = comparisons()
  assert.equal(new Set(work.map((w) => JSON.stringify(w))).size, 48)
  const { inputs, pairs } = compareAll(read)
  assert.equal(Object.keys(inputs).length, 32)
  for (const mode of ['api', 'baseline', 'code'])
    assert.equal(pairs.filter((p) => p.mode === mode).length, 16)
  for (const { mode, left, right, summary } of pairs) {
    const [apiA, settingA, first] = left.split('-')
    const [apiB, settingB, last] = right.split('-')
    assert.equal(apiA === apiB, mode !== 'api')
    if (mode === 'baseline')
      assert.equal(settingA, 'reference' + settingB.replace(/^base/, '').replace('half', 'Half'))
    else assert.equal(settingA, settingB)
    assert.equal(first === last, mode !== 'code')
    if (mode !== 'code') assert.equal(summary.pass, null)
  }
})

test('Reused names cannot hide new pixels, masks, settings or swapped visits', () => {
  for (const change of [
    { sha256: 'other' },
    { regionsSha256: 'other' },
    { file: 'webgpu-half-2.json' },
    { native: false },
    { name: 'base' },
  ]) {
    assert.throws(() =>
      compareAll((a, b, mode) => {
        const row = read(a, b, mode)
        if (mode === 'api' && a === 'webgpu-half-1.json') Object.assign(row.reference, change)
        return row
      }),
    )
  }
})
