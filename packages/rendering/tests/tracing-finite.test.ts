import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accumulate } from '../src/tracing/film'
import { path, readPolicy } from '../src/tracing/policy'

const run = (guide: Float32Array, chunk: Float32Array, spp = 1) =>
  accumulate(1, 1, 'probe', readPolicy(path(spp)), async (b) => (b.guides ? guide : chunk), {})
test('a nonfinite lane fails the tile including reserved fields, guide metadata and corrections', async () => {
  for (const bad of [NaN, Infinity, -Infinity])
    for (let i = 0; i < 16; i++) {
      const a = new Float32Array(16),
        b = new Float32Array(16)
      b[i] = bad
      await assert.rejects(run(b, a), /Invalid guide/)
      await assert.rejects(run(a, b), /Invalid device/)
    }
  const data = new Float32Array(16)
  const guide = new Float32Array(16)
  data[3] = 1
  await assert.rejects(run(guide, data), /traversal exceeded/)
  data[3] = 0
  guide[10] = 1
  await assert.rejects(run(guide, data), /traversal overflow/)
  guide[10] = 0
  data[0] = 3e38
  await assert.rejects(run(guide, data, 2), /Accumulator overflow/)
  data[4] = 3e38
  await assert.rejects(run(guide, data), /Radiance overflow/)
})
test('indexed checks preserve E+D+I and moments across independent reductions', async () => {
  const guide = new Float32Array(16)
  const data = Float32Array.of(3, 2, 1, 0, 1, 1, 1, 2, 2, 2, 2, 6, 0, 0, 0, 0)
  const { film } = await run(guide, data, 2)
  assert.deepEqual(film.radiance, Float32Array.of(6, 5, 4))
  assert.deepEqual(film.varianceDirect, Float32Array.of(1))
  assert.deepEqual(film.varianceIndirect, Float32Array.of(2))
  assert.equal(film.paths, 2)
})
