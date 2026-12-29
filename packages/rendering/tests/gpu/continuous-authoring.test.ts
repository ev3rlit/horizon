import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from './harness'
import type { Exercise } from './continuous-authoring.entry'

for (const backend of ['webgpu', 'webgl2'] as const)
  test(
    'T02 T03 T25 | isolated vertices, surviving pixels, and native handle counts on ' + backend,
    async (t) => {
      const cycles = 1000
      await withGpuPage(
        fileURLToPath(new URL('./continuous-authoring.entry.ts', import.meta.url)),
        async (page, { browser }) => {
          const result = await page.evaluate(
            ({ backend, cycles }) =>
              (globalThis as unknown as { exercise: Exercise }).exercise(backend, cycles),
            { backend, cycles },
          )
          t.diagnostic(JSON.stringify({ backend, chrome: browser.version(), cycles, ...result }))
          assert.equal(result.uploads, 1)
          assert.equal(result.editedUploads, 2)
          assert.ok(result.changed > 0)
          assert.equal(result.permutations.length, 6)
          assert.equal(result.residual.length, 2)
          for (const row of result.residual) {
            assert.equal(row.versions, row.pinned ? 2 : 1)
            assert.equal(row.uploads, row.pinned ? 0 : cycles)
            assert.equal(row.freed, row.uploads)
            assert.equal(row.returns, cycles * 2)
          }
          assert.equal(result.vertices.pendingBytes, 0)
          assert.equal(result.vertices.bindings, 0)
          assert.deepEqual(result.end, { textures: 0, buffers: 0 })
        },
      )
    },
  )
