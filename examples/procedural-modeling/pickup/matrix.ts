// Replay each source control through its actual number field. Hash the most
// recently submitted mesh buffers, independently of the host's screen size.
import assert from 'node:assert/strict'
import { session } from './browser'
import { inspect, close } from './proof'
import { keys, bounds, defaults, presets } from './parameters'
await session(
  process.argv.slice(2),
  async ({ page, click, waitPhase, step }) => {
    const first = await inspect(page)
    step('initial', first)
    for (const k of keys) {
      const field = page.locator('[data-key="' + k + '"] input[type=number]')
      const size = bounds(k, defaults)
      const shapes: Record<string, string> = {}
      for (const n of [size.min, size.max, defaults[k]]) {
        const revision = await page.locator('canvas').getAttribute('data-revision')
        await field.fill(String(n))
        await field.press('Enter')
        await page.waitForFunction(
          (prev) => document.querySelector('canvas')!.dataset.revision !== prev,
          revision,
        )
        await waitPhase('drawn')
        assert.equal(await page.locator('#talus-' + k).inputValue(), String(n))
        shapes[n] = (await inspect(page)).hash
      }
      assert.equal(shapes[defaults[k]], first.hash)
      assert.equal(new Set(Object.values(shapes)).size, 3)
      step(k, shapes)
    }
    for (const item of [presets[1], presets[2], presets[0]]) {
      await click(item.name)
      await waitPhase('settled', item.values.bedLength)
      const snapshot = await inspect(page)
      if (item.name === presets[0].name) assert.equal(snapshot.hash, first.hash)
      step(item.name, snapshot.hash)
    }
    await close(page, step)
  },
  true,
)
