// Trusted pointer gestures in the production UI. The two calibration screenshots
// read the engine's revision stamp. No readback, file I/O or screenshots mid-run.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { PNG } from 'pngjs'
import { visibleRevision } from '../rally/observation'
import { within } from '../../../packages/rendering/tools/gpu-guard'
import { session } from './browser'
import { summary, type Round, type Display } from './results'
import { controls } from './parameters'
import { inspect, close } from './proof'

declare global {
  interface Window {
    pickupTrace: Round
  }
}

await session(
  process.argv.slice(2),
  async ({ page, step, waitPhase, folder }) => {
    const canvas = page.locator('.tp-stage canvas')
    const slider = page.locator('#talus-bedLength')
    const rect = await slider.boundingBox()
    assert.ok(rect)
    const { min, max } = controls.bedLength
    const y = rect.y + rect.height / 2,
      x = (v: number) => rect.x + 7.5 + ((rect.width - 15) * (v - min)) / (max - min)
    const { mouse } = page
    step('initial', await inspect(page))
    await page.evaluate(() => {
      const canvas = document.querySelector('.tp-stage canvas')!
      const slider = document.querySelector<HTMLInputElement>('#talus-bedLength')!
      window.pickupTrace = { inputs: [], display: [], up: -1, target: 0 }
      slider.addEventListener('input', (e) =>
        window.pickupTrace.inputs.push({
          at: e.timeStamp,
          value: slider.valueAsNumber,
          trusted: e.isTrusted,
        }),
      )
      window.addEventListener('pointerup', (e) => {
        window.pickupTrace.up = e.timeStamp
      })
      canvas.addEventListener('pickup:display', (e) =>
        window.pickupTrace.display.push((e as CustomEvent<Display>).detail),
      )
    })
    const stamp = async (name: string) => {
      const bytes = await canvas.screenshot({ path: join(folder, name + '.png') })
      const x = visibleRevision(PNG.sync.read(bytes))
      assert.equal(x, Number(await canvas.getAttribute('data-revision')))
      step(name, x)
    }
    // Warm both levels of detail and confirm which revision was in the canvas.
    await mouse.move(x(1580), y)
    await mouse.down()
    await mouse.move(x(2040), y, { steps: 12 })
    await waitPhase('preview', 2040)
    await stamp('preview')
    await mouse.up()
    await waitPhase('settled', 2040)
    await stamp('detail')
    const raw: Round[] = []
    let current = 2040
    for (const [i, goal] of [1490, 2100, 1500, 2090, 1510, 1580].entries()) {
      step('drag-' + i)
      await mouse.move(x(current), y)
      await mouse.down()
      await page.evaluate((target) => {
        window.pickupTrace = { inputs: [], display: [], up: -1, target }
      }, goal)
      const start = performance.now()
      const duration = 1260
      while (true) {
        const u = Math.min(1, (performance.now() - start) / duration)
        const n =
          i === 5
            ? 1510 + 590 * (1 - Math.abs(2 * ((u * 3) % 1) - 1)) + 70 * u
            : current + (goal - current) * u
        await mouse.move(x(Math.min(max, n)), y)
        if (u === 1) break
        await delay(5)
      }
      // Saturate the queue in both directions, then release on a new, known value.
      if (i === 5) for (const n of [2100, 1520, 2050, 1580]) await mouse.move(x(n), y)
      await mouse.up()
      await waitPhase('settled', goal)
      const row = await page.evaluate(() => window.pickupTrace)
      raw.push(row)
      writeFileSync(join(folder, 'trace.json'), JSON.stringify(raw))
      current = goal
    }
    step('timing', summary(raw))
    const end = await inspect(page)
    step('restored', end)
    await within('close', 15000, () => close(page, step))
  },
  true,
)
