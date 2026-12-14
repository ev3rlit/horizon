// An actual WebGPU closure test against analytic and ray/triangle oracles.
// Unobstructed plane, opaque lid above the eye and an edge casting a
// known shadow. No images, Quixel assets or author-picked tolerances
// from a specific mountain view are used as expected values.
import assert from 'node:assert/strict'
import { browserTest } from './browser.mjs'
import { readFile } from 'node:fs/promises'

const world = JSON.parse(await readFile('worlds/09-black-mountains.json', 'utf8'))
process.env.NATIVE_GPU = '1'
await browserTest(async (browser, url) => {
  const page = await browser.newPage()
  await page.goto(url + '/tests/bench.html')
  const result = await page.evaluate(async (w) => {
    const { run } = await import('/tests/transport-case.mjs')
    return run(w)
  }, world)
  console.log(JSON.stringify(result, null, 2))
  for (const c of [0, 1, 2]) assert.ok(Math.abs(result.clear.values[c] / result.analytic[c] - 1) < 0.01)
  assert.equal(result.clear.values[3], 1)
  assert.equal(result.closed.max, 0)
  assert.equal(result.unshadowed, true)
  assert.equal(result.closed.values[3], 0)
  assert.ok(Math.abs(result.half.values[3] - 0.5) < 0.002)
  assert.ok(result.half.partial > 0)
  assert.equal(result.half.wrong + result.closed.wrong + result.clear.wrong, 0)
  assert.ok(result.error256 < result.error32 && result.error32 < result.error4)
  assert.ok(result.two > result.none)
  for (const gl of [false, true]) {
    const f = await page.evaluate(
      async (gl) => (await import('/tests/transport-case.mjs')).relief(gl),
      gl,
    )
    console.log(JSON.stringify(f))
    assert.equal(f.api, gl ? 'WebGL2' : 'WebGPU')
    assert.deepEqual(f.clear, [255, 255, 0, 180])
    for (const axis of ['x', 'z'])
      for (const sign of [1, -1]) {
        const line = f[axis + sign]
        assert.deepEqual(
          line.map((p) => p[0]),
          sign > 0 ? [255, 0, 255, 255, 255] : [255, 255, 255, 0, 255],
        )
        assert.ok(line[1][1] < line[0][1] && line[3][1] < line[4][1])
        assert.ok(line[1][2] + line[3][2] > 0)
      }
  }
})
