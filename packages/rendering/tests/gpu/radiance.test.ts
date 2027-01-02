import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from './harness'
import type { Scope } from './radiance.entry'

const entry = fileURLToPath(new URL('./radiance.entry.ts', import.meta.url))
for (const backend of ['webgpu', 'webgl2'] as const)
  test('Radiance T03 pre-tonemap visibility of 1, 4 and 64 pieces on ' + backend, async (t) => {
    const result = await withGpuPage(entry, async (page) =>
      page.evaluate((api) => (globalThis as unknown as Scope).radianceVisibility(api), backend),
    )
    t.diagnostic(JSON.stringify(result))
    assert(Number.isFinite(result.reference) && result.reference > 0)
    assert(Math.abs(result.open - 1.125) < 0.003)
    // This is the known leak in the unchanged direct-lighting control.
    assert(Math.abs(result.control - 1.125) < 0.003)
    assert.equal(result.missing, 64)
    for (const value of [...result.blocked, result.fallback]) assert(Math.abs(value - 1) < 0.003)
  })
