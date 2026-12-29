import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { castellaProject } from '../../examples/procedural-modeling/castella/design.ts'
import { measureRGB } from '../pixels.mjs'
import { withWorkspace } from './model-browser.mjs'

// Compare the same side view before and after changing only spotSize.
// The green channel separates caramel from cream, including on the cheek.
function checkMarkings(before, after) {
  const a = PNG.sync.read(before)
  const b = PNG.sync.read(after)
  assert.deepEqual([a.width, a.height, b.width, b.height], [1920, 1080, 1920, 1080])
  function meanChange(x0, y0, x1, y1) {
    let total = 0
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * a.width + x) * 4 + 1
        total += Math.abs(a.data[i] - b.data[i])
      }
    }
    return total / ((x1 - x0) * (y1 - y0))
  }
  assert.ok(meanChange(1120, 146, 1234, 256) > 10, 'cheek markings did not change')
  assert.ok(meanChange(775, 521, 1040, 690) > 10, 'body markings did not change')
  assert.ok(meanChange(980, 837, 1010, 928) < 4, 'markings leaked onto the sock')
}

for (const api of process.argv[2] ? [process.argv[2]] : ['webgpu', 'webgl2']) {
  await withWorkspace(
    'canvas',
    api,
    async ({ page, dir, shown, read, apply, url }) => {
      const history = async () => {
        const { revision, digest, canUndo, canRedo, values } = await read()
        return { revision, digest, canUndo, canRedo, values }
      }
      // Camera input alone does not advance the document revision. Wait for a
      // different settled pose, including after the asynchronous wheel event.
      async function shot(name, revision, camera, from) {
        await page.waitForFunction(
          ({ revision, camera, from }) => {
            const data = document.querySelector('.live-stage canvas')?.dataset
            if (data?.fault) throw Error(data.fault)
            return (
              data?.revision === String(revision) &&
              data.phase === 'settled' &&
              data.camera === camera &&
              data.pose &&
              data.pose !== from
            )
          },
          { revision, camera, from },
          { timeout: 60000 },
        )
        const { pose } = await shown(revision, name)
        return { pose, pixels: await readFile(dir + '/' + name + '.png') }
      }
      function changed(a, b) {
        const stats = measureRGB(a.pixels, b.pixels)
        assert.ok(stats.p99 > 12, JSON.stringify(stats))
      }

      const home = await shot('home', 0, 'home')
      const original = await history()
      await page.mouse.move(960, 540)
      await page.mouse.down()
      await page.mouse.move(1240, 455, { steps: 8 })
      await page.mouse.up()
      const orbit = await shot('orbit', 0, 'free', home.pose)
      changed(home, orbit)
      await page.mouse.wheel(0, -180)
      const zoom = await shot('zoom', 0, 'free', orbit.pose)
      changed(orbit, zoom)
      assert.deepEqual(await history(), original)

      await page.keyboard.down('Shift')
      await page.mouse.down()
      await page.mouse.move(1160, 510, { steps: 4 })
      await page.mouse.up()
      await page.keyboard.up('Shift')
      const pan = await shot('pan', 0, 'free', zoom.pose)
      changed(zoom, pan)
      const touch = await page.context().newCDPSession(page)
      const fingers = (type, distance) =>
        touch.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: distance ? [-1, 1].map((s, i) => ({ x: 960 + s * distance, y: 540, id: i })) : [],
        })
      await fingers('touchStart', 150)
      await fingers('touchMove', 180)
      await fingers('touchEnd', 0)
      await touch.detach()
      const pinch = await shot('pinch', 0, 'free', pan.pose)
      changed(pan, pinch)
      assert.deepEqual(await history(), original)

      const spotSize = original.values.spotSize < 170 ? 230 : 110
      await apply({ values: { spotSize } })
      const edited = await shot('edited', 1, 'free')
      assert.equal(edited.pose, pinch.pose)
      changed(pinch, edited)
      const modified = await history()
      assert.equal(modified.values.spotSize, spotSize)
      await page.mouse.dblclick(960, 540)
      const reset = await shot('reset', 1, 'home', edited.pose)
      assert.equal(reset.pose, home.pose)
      changed(edited, reset)
      checkMarkings(home.pixels, reset.pixels)
      assert.deepEqual(await history(), modified)

      await apply({ history: 'undo' })
      const restored = await shot('restored', 2, 'home')
      assert.equal(restored.pose, home.pose)
      assert.equal((await history()).digest, original.digest)
      const difference = measureRGB(home.pixels, restored.pixels)
      assert.ok(difference.p99 < 10, JSON.stringify(difference))
      for (const preset of ['front', 'face', 'box']) {
        await page.goto(url + '&shot=' + preset)
        await shot(preset, 2, 'home')
      }

      // Keep replacing the camera on every frame until the model edit is visible.
      // A queue that discards all in-flight work on each gesture will starve here.
      await page.evaluate(() => {
        const stage = document.querySelector('.live-stage')
        let steps = 0
        function scroll() {
          if (stage.querySelector('canvas').dataset.revision === '3') return
          const deltaY = ++steps % 2 ? -15 : 15
          stage.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: 960, clientY: 540 }))
          requestAnimationFrame(scroll)
        }
        scroll()
      })
      await apply({ values: { spotSize } })
      await shot('during-motion', 3, 'free')
      assert.equal((await history()).values.spotSize, spotSize)
    },
    {
      dir: 'artifacts/live-runtime/castella-camera-' + api,
      prepare: (page) => page.emulateMedia({ reducedMotion: 'reduce' }),
      host: { model: 'castella', project: castellaProject() },
    },
  )
}
