import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { within } from '../../tools/gpu-guard'
import type { Check } from './tracing.entry'
import { withGpuPage } from './harness'

const entry = fileURLToPath(new URL('./tracing.entry.ts', import.meta.url))
// Other GPU suites share this checkout. Wait only for initial admission. A
// browser error, timeout or assertion after opening the page must fail the run.
async function plates(api: Parameters<Check>[0]) {
  const end = Date.now() + 180000
  for (;;) {
    try {
      return await withGpuPage(
        entry,
        (page) =>
          within('tracing visibility', 90_000, () =>
            page.evaluate(
              (backend) => (globalThis as typeof globalThis & { check: Check }).check(backend),
              api,
            ),
          ),
        { viewport: { width: 1920, height: 1080 } },
      )
    } catch (error) {
      if (
        !(error instanceof Error) ||
        Date.now() > end ||
        !/^(GPU lock is held by |A GPU test or headless browser is already in use)/.test(error.message)
      )
        throw error
      await wait(450)
    }
  }
}
for (const api of ['webgpu', 'webgl2'] as const)
  test(`${api} traversal preserves masks, clip planes, mirrored and tied surfaces at every pixel`, async () => {
    const rows = await plates(api)
    assert.equal(rows.length, 2)
    for (const row of rows) {
      assert.equal(row.api, api)
      assert.equal(row.paths, 1920 * 1080)
      assert.deepEqual(
        row.counts.map((n, i) => (n ? i - 1 : null)).filter((n) => n !== null),
        [-1, 0, 1, 2, 3, 7],
      )
    }
    assert.deepEqual(rows[0], rows[1])
  })
