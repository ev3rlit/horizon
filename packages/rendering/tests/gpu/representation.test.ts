import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from './harness'
import type { SampleRun } from './representation.entry'

const entry = fileURLToPath(new URL('./representation.entry.ts', import.meta.url))
const close = (value: number, expected: number, tolerance = 1e-5) =>
  assert.ok(Math.abs(value - expected) <= tolerance, `${value} differs from ${expected}`)

test(
  'sampled surfaces and absorbing cells reach both native device paths',
  { timeout: 180_000 },
  async (t) => {
    await withGpuPage(entry, async (page) => {
      for (const api of ['webgpu', 'webgl2'] as const) {
        await t.test(api, async () => {
          const result = await page.evaluate(
            (backend) => (globalThis as unknown as { sampleRun: SampleRun }).sampleRun(backend),
            api,
          )
          assert.equal(result.backend, api)
          assert.equal(result.streamed.offer, 'composite')
          assert.equal(result.streamed.reads, 3)
          assert.deepEqual(result.streamed.base, [1, 1, 0, 1])
          close(result.streamed.depth, 0.05)
          close(result.streamed.transmission, 0.5)
          const {
            ids,
            first,
            hole,
            side,
            repeated,
            filtered,
            tinted,
            revealed,
            cleared,
            inside,
            parallel,
            outside,
          } = result
          assert.equal(ids[first.token[0]], 'leaf')
          assert.deepEqual(first.base, [1, 0, 0, 1])
          assert.deepEqual(hole, [0])
          assert.deepEqual(side, [0, 1, 0, 1])
          close(first.depth, 0.05)
          close(first.transmission, 0.5)
          close(first.color[0], 0.5, 0.001)
          close(first.color[1], 0.5, 0.001)
          close(first.roughness, 0, 0.001)
          assert.deepEqual(repeated.color, first.color)
          assert.equal(repeated.metrics['render.sampled.pointBytes'] ?? 0, 0)
          assert.equal(repeated.metrics['render.sampled.densityBytes'] ?? 0, 0)
          close(filtered.roughness, Math.sqrt(0.5), 0.001)
          assert.deepEqual(filtered.base, first.base)
          assert.deepEqual(tinted.base, [1, 1, 0, 1])
          close(tinted.roughness, 0, 0.001)
          close(tinted.depth, first.depth)
          assert.equal(ids[revealed.token[0]], 'bark')
          assert.deepEqual(revealed.base, [0, 0, 1, 1])
          close(revealed.depth, 0.025)
          close(revealed.transmission, 0.25)
          close(revealed.color[2], 0.25, 0.001)
          close(revealed.color[1], 0.75, 0.001)
          close(cleared.depth, 0)
          close(cleared.transmission, 1)
          close(inside.transmission, 0.5)
          close(parallel.transmission, 0.25)
          close(outside, 1)
          // x + z + 2 = 0, intersected by the ray (6/65, 0, -1).
          close(result.slopedDepth, 0.05 * (1 - 6 / 65))
          assert.deepEqual(result.backFacingBase, revealed.base)
          close(result.overFace.depth, 0.05)
          close(result.overFace.transmission, 0.5)
          assert.deepEqual(result.overFace.base, first.base)
          close(result.behindFace.depth, 0.04)
          close(result.behindFace.transmission, 2 ** -1.5)
          assert.equal(result.behindFace.token, 0)
          assert.deepEqual(result.behindFace.base, [0, 1, 1, 1])
        })
      }
    })
  },
)
