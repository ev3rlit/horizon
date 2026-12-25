// Compare two standalone builds at the exact same eight points in the tour.
// Freeze the clock while the HDR probe faces and history buffers fill up.
import { chromium } from 'playwright'
import { preview } from 'vite'
import { PNG } from 'pngjs'
import { copyFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const outDir = await mkdtemp(join(tmpdir(), 'meridian-compare-'))
const baseline = process.argv[2] ?? 'dist/meridian-offline.html'
await copyFile(baseline, join(outDir, 'before.html'))
await copyFile(process.argv[3] ?? baseline, join(outDir, 'after.html'))
const server = await preview({
  configFile: false,
  build: { outDir },
  preview: { host: '127.0.0.1', port: 5287, strictPort: true },
})
const b = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
try {
  const page = await b.newPage({ viewport: { width: 1280, height: 720 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  async function capture(stage, second) {
    const compareAll = !process.argv[3] && stage === 'before'
    const url =
      'http://127.0.0.1:5287/' +
      stage +
      '.html?qa&clean&reel&seconds=' +
      second +
      (compareAll ? '&allSpans' : '')
    await page.goto(url)
    await page.waitForFunction(
      () => JSON.parse(document.querySelector('canvas').dataset.state || '{}').frames === 16,
    )
    const s = await page.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.state))
    const { data } = PNG.sync.read(
      await page.screenshot({ path: join(outDir, stage + '-' + second + '.png') }),
    )
    return { s, data }
  }
  console.log(outDir)
  let worst = 0
  for (const second of [0, 7.5, 12.5, 17.5, 22.5, 27.5, 32.5, 37.5]) {
    const a = await capture('before', second)
    const b = await capture('after', second)
    for (const key of ['x', 'h', 'z', 'yaw', 'pitch', 'time']) assert.equal(a.s[key], b.s[key])
    assert.equal(a.s.time, second)
    if (!process.argv[3]) assert(a.s.submitted > b.s.submitted)
    let changed = 0,
      peak = 0,
      total = 0
    for (let k = 0; k < a.data.length; k += 4) {
      const err = Math.max(...[0, 1, 2].map((j) => Math.abs(a.data[k + j] - b.data[k + j])))
      if (err) changed++
      peak = Math.max(peak, err)
      total += err
    }
    worst = Math.max(worst, peak)
    console.log(second, 's', a.s.submitted, '->', b.s.submitted, {
      changed,
      peak,
      mean: total / (a.data.length / 4),
    })
  }
  assert.deepEqual(errors, [])
  assert(worst <= 1, 'Images diverged by more than one display code')
} finally {
  await b.close()
  await server.close()
}
