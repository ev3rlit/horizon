// Stop the real 33 m/s flight after each step around the terrain, placement,
// and guide boundaries. Inspect settled native pixels separately from the
// uninterrupted benchmark. No change to the clock, camera or GPU inputs.
import { strict as assert } from 'node:assert'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { inspect, sum } from './read-layers.mjs'
import { startBrowser, renderPage, output } from './test-browser.mjs'

const [onlyApi, onlyHeight] = process.argv.slice(2)
const crossings = [
  // z in metres, start time in seconds, a little over 6 m before the line.
  [0, 2.49],
  [1024, 34.38],
  [1963, 63.57],
  [2048, 66.27],
]
const browser = await startBrowser()
try {
  for (const api of onlyApi ? [onlyApi] : ['webgpu', 'webgl2']) {
    for (const height of onlyHeight ? [Number(onlyHeight)] : [1080, 2160]) {
      const sweeps = []
      for (const [z, time] of crossings) {
        const { page, hardware, check } = await renderPage(
          browser,
          api,
          height,
          '&time=' + time + '&layers=1&paused=1',
          'meadow/?view=6',
        )
        await page.addStyleTag({ content: '.hud,#stick{display:none!important}' })
        const samples = []
        const key = api + '-' + height + '-' + z
        let previous,
          lastPng,
          crossing = -1
        for (let i = 0; i < 45; i++) {
          if (i) {
            await page.evaluate(() => {
              const button = document.getElementById('pause')
              document.addEventListener('everlight:meadow-frame', () => button.click(), { once: true })
              button.click()
            })
          }
          await page.waitForFunction((last) => {
            const s = document.body.dataset
            // The HUD clock is rounded for display, and can be greater
            // than the previous frame's unrounded time before a new step.
            const row = window.framesForTest.at(-1)
            return s.error || (s.settled === '1' && row?.paused && row.time > last)
          }, previous?.time ?? -1)
          await check()
          const {
            view,
            pose,
            time: stamp,
            wind,
            paused,
            candidates,
          } = await page.evaluate(() => window.framesForTest.at(-1))
          assert.ok(view === 6 && wind && paused)
          const png = await page.screenshot()
          const { lower, pixels } = inspect(png, hardware.size)
          const sample = { time: stamp, pose, candidates, lower, pixels }
          if (previous) {
            const distance = Math.hypot(pose.x - previous.pose.x, pose.z - previous.pose.z)
            assert.ok(
              Math.abs(distance - 33 * (stamp - previous.time)) < 0.005 &&
                distance > 0 &&
                distance < 3.31,
            )
            assert.ok(pose.z > previous.pose.z)
            if (previous.pose.z < z && pose.z >= z) {
              crossing = i
              writeFileSync(join(output, 'cross-' + key + '-before.png'), lastPng)
              writeFileSync(join(output, 'cross-' + key + '-after.png'), png)
            }
          }
          samples.push(sample)
          previous = sample
          lastPng = png
          if (pose.z >= z + 6) break
        }
        assert.ok(crossing > 0 && samples[0].pose.z < z - 6 && previous.pose.z >= z + 6)
        assert.ok(
          samples.every(
            ({ lower: l }) =>
              l.wood + l.leafage + l.trunks + l.prairie + l.sward + l.bank + l.tufts + l.blades > 0,
          ),
        )
        const plants = samples.map(({ lower: l }) => 100 * (1 - (l.relief + l.sky + l.mulch) / sum(l)))
        const shifts = plants.slice(1).map((x, i) => Math.abs(x - plants[i]))
        console.log(
          key,
          samples.length,
          'plants %',
          Math.min(...plants).toFixed(2),
          Math.max(...plants).toFixed(2),
          'step at crossing pp',
          shifts[crossing - 1].toFixed(3),
          'maximum pp',
          Math.max(...shifts).toFixed(3),
        )
        sweeps.push({ z, time, hardware, crossing, samples })
        await page.close()
      }
      writeFileSync(
        join(output, 'crossings-' + api + '-' + height + '.json.gz'),
        gzipSync(JSON.stringify(sweeps)),
      )
    }
  }
} finally {
  await browser.close()
}
