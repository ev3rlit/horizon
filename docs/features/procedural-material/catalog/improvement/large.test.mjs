import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roster, validatePair, checkBatch, summarizeLarge } from './large-report.mjs'
const input = roster()[0]
const sheet = {
  index: 0,
  browser: 'test',
  script: 'client',
  build: 'a'.repeat(64),
  size: 2048,
  samples: 4,
  jobs: [],
}
function pair() {
  const sha = ['a'.repeat(64), 'a'.repeat(64)]
  return {
    input,
    glFirst: false,
    key: input.key,
    span: 0.4,
    ms: [200, 1050],
    rangeM: [
      [0, 0.001],
      [0, 0.001],
    ],
    coverage: [1024, 1024],
    channels: Object.fromEntries(
      ['color', 'normal', 'orm', 'height'].map((k) => [k, { sha: [...sha], abs: 0, max: 0, severe: 0 }]),
    ),
  }
}
test('a 2K measurement must match the input bundle, every plane and both readbacks', () => {
  const a = pair()
  checkBatch({ ...sheet, jobs: [a] }, [input], 0, 'client')
  for (const update of [
    { input: { ...input, bundle: 'changed' } },
    { key: 'other' },
    { span: 0 },
    {
      rangeM: [
        [0.003, 0.001],
        [0, 0.001],
      ],
    },
    { ms: [7, NaN] },
    { ms: [8] },
    { coverage: [1, 2048 ** 2 + 1] },
    { coverage: [0, 1] },
    { channels: {} },
  ]) {
    assert.throws(() => validatePair(input, { ...a, ...update }))
  }
  for (const update of [
    { size: 128 },
    { samples: 1 },
    { jobs: [] },
    { jobs: [{ ...a, glFirst: true }] },
  ]) {
    assert.throws(() => checkBatch({ ...sheet, jobs: [a], ...update }, [input], 0, 'client'))
  }
  const broken = pair()
  broken.channels.height.sha[1] = 'b'.repeat(64)
  assert.throws(() => validatePair(input, broken))
  broken.channels.height.abs = 4
  broken.channels.height.max = 4
  assert.throws(() => validatePair(input, broken))
  broken.channels.height.severe = 1
  validatePair(input, broken)
})
test('2K channel differences, an empty crop and slow jobs are visible without granting an editor grade', () => {
  const a = { ...pair(), cold: true },
    b = { ...pair(), cold: false }
  b.ms = [1000, 500]
  b.coverage = [0, 0]
  b.channels.normal = { sha: ['a'.repeat(64), 'b'.repeat(64)], max: 255, abs: 255, severe: 1 }
  validatePair(input, b)
  const metrics = summarizeLarge([a, b])
  assert.deepEqual(
    [metrics.jobs, metrics.bothWithin, metrics.all.webgl2.p95, metrics.rest.webgpu.over1000],
    [4, 1, 1050, 0],
  )
  assert.deepEqual(metrics.empty, [input.name])
  assert.equal(metrics.perMap.normal.overTwo, 1)
  assert.equal(metrics.perMap.normal.identical, 1)
  assert.equal(metrics.perMap.normal.maxByte, 255)
})
