// v5 comparison only. Both production builds run the same six trusted gestures.
// Read stamps outside the timed path, and keep all raw events, including misses.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { within } from '../../../packages/rendering/tools/gpu-guard'
import { visibleRevision } from '../rally/observation'
import { session } from './browser'
import { controls } from './parameters'
import { close, inspect } from './proof'
import { endpoints, schedule, type Gesture, type Frame } from './comparison-v5'

declare global {
  interface Window {
    talusGesture: Gesture
  }
}
const [host, api, output, snapshot] = process.argv.slice(2)
if (!snapshot || !['editor', 'example'].includes(host)) throw Error('Expected host api output snapshot')
await session(
  [host, api, output],
  async ({ page, step, click, waitPhase, folder, snap }) => {
    const canvas = page.locator('.tp-stage canvas')
    const slider = page.locator('#talus-bedLength')
    // Give the editor exactly the same drawing area as the example.
    if (host === 'editor') {
      await click('모델 구성 표시')
      await page.getByRole('tree', { name: '모델 구성' }).waitFor({ state: 'hidden' })
      await page.evaluate(
        () => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))),
      )
    }
    const [short, long] = endpoints
    await waitPhase('settled', short)
    const rect = await slider.boundingBox()
    assert.ok(rect)
    const { min, max } = controls.bedLength
    const y = rect.y + rect.height / 2
    const x = (v: number) => rect.x + 7.5 + ((rect.width - 15) * (v - min)) / (max - min)
    step('fixture', {
      slider: rect,
      canvas: await canvas.boundingBox(),
      ...(await canvas.evaluate((c: HTMLCanvasElement) => ({
        width: c.width,
        height: c.height,
        dpr: devicePixelRatio,
        hidden: document.hidden,
      }))),
    })
    step('initial', await inspect(page))
    const stamp = async (name: string) => {
      const bytes = await canvas.screenshot({ path: join(folder, name + '.png') })
      const revision = visibleRevision(PNG.sync.read(bytes))
      assert.equal(revision, Number(await canvas.getAttribute('data-revision')))
      step(name, { revision, sha256: createHash('sha256').update(bytes).digest('hex') })
    }
    let current = short as number
    for (const goal of [long, short]) {
      await page.mouse.move(x(current), y)
      await page.mouse.down()
      await page.mouse.move(x(goal), y, { steps: 12 })
      await waitPhase('preview', goal)
      if (goal === long) await stamp('preview')
      await page.mouse.up()
      await waitPhase('settled', goal)
      if (goal === long) await stamp('detail')
      step('warm-' + goal, await inspect(page))
      current = goal
    }
    await page.evaluate(() => {
      const canvas = document.querySelector('.tp-stage canvas')!
      const slider = document.querySelector<HTMLInputElement>('#talus-bedLength')!
      slider.addEventListener('input', (e) =>
        window.talusGesture.inputs.push({
          at: e.timeStamp,
          value: slider.valueAsNumber,
          trusted: e.isTrusted,
        }),
      )
      slider.addEventListener('pointerdown', (e) => {
        window.talusGesture.down = e.timeStamp
        window.talusGesture.downTrusted = e.isTrusted
      })
      window.addEventListener('pointerup', (e) => {
        window.talusGesture.up = e.timeStamp
        window.talusGesture.upTrusted = e.isTrusted
      })
      canvas.addEventListener('pickup:display', (e) =>
        window.talusGesture.display.push((e as CustomEvent<Frame>).detail),
      )
    })
    const cdp = await page.context().newCDPSession(page)
    const raw: Gesture[] = []
    for (let i = 0; i < 6; i++) {
      const goal = i % 2 ? short : long
      await waitPhase('settled', current)
      await page.mouse.move(x(current), y)
      await slider.evaluate((el: HTMLInputElement, target) => {
        window.talusGesture = {
          from: el.valueAsNumber,
          target,
          down: -1,
          up: -1,
          downTrusted: false,
          upTrusted: false,
          inputs: [],
          display: [],
          sent: [],
        }
      }, goal)
      step('drag-' + i)
      const path = schedule(current, goal)
      const sent: number[] = []
      // Schedule dispatches from one clock. Do not add a round trip to each
      // interval or override the browser's own trusted timestamps.
      await within('gesture', 15000, async () => {
        const start = performance.now()
        await Promise.all(
          path.map(
            ({ type, at, value }) =>
              new Promise<void>((resolve, reject) => {
                setTimeout(
                  () => {
                    sent.push(performance.now() - start)
                    cdp
                      .send('Input.dispatchMouseEvent', {
                        type,
                        button: 'left',
                        buttons: type === 'mouseReleased' ? 0 : 1,
                        clickCount: type === 'mouseMoved' ? 0 : 1,
                        x: x(value),
                        y,
                      })
                      .then(() => resolve(), reject)
                  },
                  Math.max(0, at - (performance.now() - start)),
                )
              }),
          ),
        )
      })
      await waitPhase('settled', goal)
      const trace = await page.evaluate(() => window.talusGesture)
      raw.push({ ...trace, sent })
      writeFileSync(join(folder, 'trace.json'), JSON.stringify(raw))
      step('result-' + i, await inspect(page))
      if (i === 0) await snap('extended')
      current = goal
    }
    await cdp.detach()
    await snap('restored')
    await close(page, step)
  },
  true,
  snapshot,
)
