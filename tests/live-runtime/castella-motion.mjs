import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { withWorkspace } from './model-browser.mjs'
import { castellaProject } from '../../examples/procedural-modeling/castella/design.ts'

// The browser owns time. Pin only this document's animation timeline so camera
// input, device fences, the renderer and the live session continue as usual.
async function prepare(page) {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    window.motionClock = { time: 0, reads: 0 }
    Object.defineProperty(document.timeline, 'currentTime', {
      configurable: true,
      get() {
        const clock = window.motionClock
        clock.reads++
        return clock.time
      },
    })
  })
}

function difference(a, b, [l, t, r, bottom]) {
  let changed = 0
  for (let y = t; y < bottom; y++)
    for (let x = l; x < r; x++) {
      const i = 4 * (y * a.width + x)
      if (Math.abs(a.data[i + 1] - b.data[i + 1]) > 32) changed++
    }
  return changed
}

for (const api of process.argv[2] ? [process.argv[2]] : ['webgpu', 'webgl2']) {
  await withWorkspace(
    'canvas',
    api,
    async ({ page, dir, shown, read, apply, url }) => {
      await page.setViewportSize({ width: 1280, height: 720 })
      async function at(ms, name) {
        await page.evaluate((t) => {
          window.motionClock = { time: t, reads: 0 }
        }, ms)
        // The queue is serialized. A subsequent read follows the GPU fence.
        await page.waitForFunction(() => {
          const data = document.querySelector('.live-stage canvas')?.dataset
          if (data?.fault) throw Error(data.fault)
          return window.motionClock.reads >= 3
        })
        const data = await page.screenshot({ path: dir + '/' + name + '.png' })
        return PNG.sync.read(data)
      }
      const history = async () => {
        const { revision, digest, canUndo, canRedo, values } = await read()
        return { revision, digest, canUndo, canRedo, values }
      }
      await page.goto(url + '&motion=play&shot=face')
      await shown(0, 'portrait')
      const original = await history()
      const open = await at(0, 'open')
      const ear = await at(563, 'listen')
      await at(1005, 'flick')
      await at(1167, 'half')
      const closed = await at(1240, 'closed')
      const again = await at(1580, 'again')
      const eyes = [470, 228, 825, 405]
      // The calf's left ear is on the right of this frontal view.
      const ears = [766, 154, 915, 290]
      const stats = {
        eyes: difference(open, closed, eyes),
        ears: difference(open, ear, ears),
        reopened: difference(open, again, eyes),
      }
      console.log(api, stats)
      assert.ok(stats.eyes > 2000 && stats.ears > 500 && stats.reopened < stats.eyes * 0.1)
      await page.goto(url + '&motion=play&shot=front')
      await shown(0, 'body')
      const rest = await at(0, 'rest')
      const swish = await at(2520, 'swish')
      const back = await at(3150, 'back')
      const tail = [320, 290, 603, 596]
      assert.ok(difference(rest, swish, tail) > 700)
      assert.ok(difference(back, swish, tail) > 700)
      assert.deepEqual(await history(), original)
      await page.mouse.move(640, 360)
      await page.mouse.down()
      await page.mouse.move(745, 310, { steps: 6 })
      await page.mouse.up()
      await at(4510, 'orbit')
      const pose = () => page.locator('.live-stage canvas').getAttribute('data-pose')
      const turned = await pose()
      await apply({ values: { earSpan: 179, eyeSize: 48, neckLength: 610 } })
      await shown(1, 'edited')
      await at(4640, 'edited-closed')
      assert.equal(await pose(), turned)
      await apply({ history: 'undo' })
      await shown(2, 'undo')
      await at(5190, 'after-undo')
      assert.equal(await pose(), turned)
      assert.equal((await history()).digest, original.digest)

      // Walk in a tracking shot, come to a planted halt, blink, then
      // resume without a document edit or an intervening camera reset.
      await page.goto(url + '&shot=side&motion=walk')
      await shown(2, 'side')
      const beforeWalk = await history()
      const stage = page.locator('.live-stage canvas')
      const side = await pose()
      const feet = [342, 506, 892, 696]
      const start = await at(0, 'step-start')
      const forward = await at(350, 'step-forward')
      assert.equal(await stage.getAttribute('data-action'), 'walk')
      assert.ok(difference(start, forward, feet) > 2500)
      await page.keyboard.press('Space')
      const stopped = await at(975, 'stop')
      assert.equal(await stage.getAttribute('data-action'), 'stand')
      const blink = await at(1240, 'standing-blink')
      assert.ok(difference(stopped, blink, feet) < 500)
      assert.ok(difference(stopped, blink, [665, 42, 951, 230]) > 200)
      await page.keyboard.press('Space')
      const resumed = await at(1630, 'resume')
      assert.equal(await stage.getAttribute('data-action'), 'walk')
      assert.ok(difference(stopped, resumed, feet) > 2500)
      assert.equal(await pose(), side)
      assert.deepEqual(await history(), beforeWalk)
    },
    {
      dir: 'artifacts/live-runtime/castella-motion-' + api,
      prepare,
      host: { model: 'castella', project: castellaProject() },
    },
  )
}
