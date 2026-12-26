import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from './harness'
import type { TerrainTests } from './terrain.entry'

const entry = fileURLToPath(new URL('./terrain.entry.ts', import.meta.url))
const run = <K extends keyof TerrainTests>(
  name: K,
  backend: 'webgpu' | 'webgl2',
): ReturnType<TerrainTests[K]> => {
  let result: unknown
  return withGpuPage(entry, async (page) => {
    result = await page.evaluate(
      ([key, value]) =>
        (globalThis as unknown as { tests: Record<string, (backend: string) => unknown> }).tests[key](
          value,
        ),
      [name as string, backend],
    )
  }).then(() => result) as ReturnType<TerrainTests[K]>
}

for (const backend of ['webgpu', 'webgl2'] as const)
  describe(`Terrain on ${backend}`, { concurrency: 3, timeout: 240_000 }, () => {
    test('No pixel is off by more than the limit, and none shows a crack', async () => {
      const views = await run('shapes', backend)
      for (const view of views) {
        const text = JSON.stringify(view)
        assert.ok(view.count > 40_000, text)
        // The limit is 2 pixels, and it was not raised.
        assert.equal(view.pixelError, 2, text)
        assert.ok(view.worst <= 2.02, text)
        assert.ok(view.worst > 0.3, `Nothing was left out: ${text}`)
        assert.equal(view.cracks, 0, text)
      }
    })
    test('Levels slide into each other without a jump', async () => {
      const { jumps, moved, levels } = await run('slides', backend)
      const text = JSON.stringify({ jumps, moved, levels })
      assert.ok(levels >= 10 && moved > 0.005, `Too little happened: ${text}`)
      // An outline that uncovers a bump right behind it accounts for single pixels.
      assert.ok(jumps < 20, text)
    })
    test('An edited part equals a fresh upload', async () => {
      const { uploaded, changed, gaps, mips, error } = await run('edits', backend)
      assert.equal(uploaded, 41 * 41)
      assert.ok(changed > 0.2, String(changed))
      assert.deepEqual(gaps, [0, 0])
      assert.deepEqual(mips, [0, 0, 0, 0, 0, 0])
      assert.ok(error.worst <= 2.02, JSON.stringify(error))
    })
    test('The host knows the ground that shaders see', async () => {
      const { height, normal, detail } = await run('slots', backend)
      assert.ok(height < 2e-3, `${height} m`)
      assert.ok(normal < 2e-4, String(normal))
      assert.ok(detail > 0.1, 'The detail is missing')
    })
    test('The ground casts shadows as rays towards the sun do', async () => {
      const { lit, dark } = await run('shadows', backend)
      const text = JSON.stringify({ lit, dark })
      assert.ok(lit.count > 1500 && dark.count > 300, text)
      assert.ok(lit.wrong / lit.count < 0.01 && dark.wrong / dark.count < 0.02, text)
    })
    test('A hill that rises later is drawn into the shadow maps', async () => {
      const { told, untold } = await run('casters', backend)
      assert.equal(told, 0)
      assert.ok(untold > 500, `The maps are drawn again anyway: ${untold}`)
    })
  })
