// Hold the native range control at its lower endpoint, then use numeric input.
// Compare the submitted geometry separately from camera and viewport size.
import assert from 'node:assert/strict'
import { session } from './browser'
import { inspect, close } from './proof'
import { keys, bounds, defaults, presets } from './parameters'
await session(
  process.argv.slice(2),
  async ({ page, click, waitPhase, step }) => {
    const first = await inspect(page)
    step('initial', first)
    const previews: Record<string, string> = {}
    for (const k of keys) {
      const slider = page.locator('#talus-' + k)
      const field = page.locator('[data-key="' + k + '"] input[type=number]')
      const size = bounds(k, defaults)
      const shapes: Record<string, string> = {}
      for (const n of [size.min, size.max, defaults[k]]) {
        const revision = await page.locator('canvas').getAttribute('data-revision')
        if (n === size.min) {
          await slider.focus()
          await page.keyboard.down('Home')
          await waitPhase('preview')
          assert.equal(await slider.inputValue(), String(n))
          previews[k] = (await inspect(page)).hash
          await page.keyboard.up('Home')
        } else {
          await field.fill(String(n))
          await field.press('Enter')
        }
        await page.waitForFunction(
          (prev) => document.querySelector('canvas')!.dataset.revision !== prev,
          revision,
        )
        await waitPhase('drawn')
        assert.equal(await slider.inputValue(), String(n))
        shapes[n] = (await inspect(page)).hash
      }
      assert.notEqual(previews[k], shapes[size.min])
      assert.equal(shapes[defaults[k]], first.hash)
      assert.equal(new Set(Object.values(shapes)).size, 3)
      step(k, shapes)
    }
    assert.equal(new Set(Object.values(previews)).size, keys.length)
    step('previews', previews)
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
