import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from './harness'
import type { Scope } from './radiance-gi.entry'

const entry = fileURLToPath(new URL('./radiance-gi.entry.ts', import.meta.url))
for (const backend of ['webgpu', 'webgl2'] as const)
  test(
    'Radiance G02/G03 native feedback, completion and indirect contribution on ' + backend,
    async (t) => {
      const result = await withGpuPage(entry, async (page) =>
        page.evaluate((api) => (globalThis as unknown as Scope).radianceGI(api), backend),
      )
      t.diagnostic(JSON.stringify(result))
      assert(result.acquired && result.published && result.completed)
      for (const id of [
        ...Array.from({ length: 6 }, (_, i) => 'probes.face' + i),
        'lighting.partial',
        'lighting.reduce',
        'lighting.publish',
        'lighting.hitPublish',
        'lighting.filter0',
        'lighting.filter1',
        'lighting.filter2',
      ])
        assert(result.passes.includes(id), id)
      assert(result.peak > 0 && result.litPixels > 0)
      assert(result.supported >= result.litPixels)
      assert.equal(result.wrongOwner, 0)
      assert(result.emission > 0 && result.direct > 0)
      assert(result.closure < 0.01)
      for (const value of [
        result.firstContribution,
        result.emissionDelta,
        result.directDelta,
        result.unlinkedDelta,
        result.restoredCold,
        result.changedRows,
        result.changedSupport,
      ])
        assert.equal(value, 0)
    },
  )
