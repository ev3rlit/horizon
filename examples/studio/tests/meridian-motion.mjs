// A repeatable sub-pixel pan. Freeze the sun and wind to isolate sampling noise.
import { chromium } from 'playwright'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'

const server = await createServer({
  configFile: 'examples/studio/vite.config.ts',
  server: { host: '127.0.0.1', port: 5283, strictPort: true, hmr: false },
})
await server.listen()
const root = 'http://127.0.0.1:5283/examples/studio/meridian.html?qa&clean&sweep'
const b = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
try {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  async function run(aa) {
    const shots = []
    await p.goto(root + (aa ? '' : '&noTemporal'))
    for (let i = 0; i < 17; i++) {
      if (i) await p.keyboard.press('Period')
      await p.waitForFunction(
        (n) => Number(JSON.parse(document.querySelector('canvas').dataset.state || '{}').frames) === n,
        16 + i,
        { timeout: 9000 },
      )
      const shot = await p.screenshot({
        path:
          i === 0 || i === 16 ? '/tmp/meridian-' + (aa ? 'taa' : 'msaa') + '-' + i + '.png' : undefined,
      })
      const img = PNG.sync.read(shot)
      const l = new Float32Array(img.width * img.height)
      for (let k = 0; k < l.length; k++)
        l[k] = 0.2126 * img.data[4 * k] + 0.7152 * img.data[4 * k + 1] + 0.0722 * img.data[4 * k + 2]
      shots.push(l)
    }
    const results = {}
    for (const [name, x0, y0, x1, y1] of [
      ['rungs', 902, 201, 1070, 567],
      ['truck', 540, 535, 737, 621],
      ['plates', 528, 51, 905, 201],
      ['receiver', 80, 397, 463, 576],
      ['sand', 180, 614, 903, 660],
    ]) {
      let n = 0,
        second = 0,
        contrast = 0,
        deriv = 0
      for (let i = 1; i < shots.length - 1; i++) {
        for (let y = y0; y < y1; y++)
          for (let x = x0; x < x1; x++) {
            const k = x + y * 1280
            second += (shots[i - 1][k] + shots[i + 1][k] - 2 * shots[i][k]) ** 2
            contrast +=
              (shots[i][k + 1] - shots[i][k - 1]) ** 2 + (shots[i][k + 1280] - shots[i][k - 1280]) ** 2
            deriv += Math.abs(shots[i + 1][k] - shots[i][k])
            n++
          }
      }
      const rms = Math.sqrt(second / n),
        detail = Math.sqrt(contrast / n)
      assert(detail > 1 && deriv > 0)
      results[name] = [rms, detail, deriv / n].map((x) => Number(x.toFixed(3)))
    }
    return results
  }
  const msaa = await run(false)
  const taa = await run(true)
  console.log({ msaa, taa })
  // Reducing frame differences by smearing the image is not a win.
  for (const region of Object.keys(msaa)) {
    assert(taa[region][0] < msaa[region][0], 'Higher temporal error on ' + region)
    assert(taa[region][1] >= msaa[region][1] * 0.78, 'Excess contrast loss on ' + region)
  }
  assert.deepEqual(errors, [])
} finally {
  await b.close()
  await server.close()
}
