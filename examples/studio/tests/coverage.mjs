import { browserTest } from './browser.mjs'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'

const out = process.env.OUT ?? 'artifacts/coverage'
await mkdir(out, { recursive: true })
await browserTest(async (browser, url) => {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|Multiple instances/.test(m.text()))
      errors.push(m.text())
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const stats = await page.evaluate(async (forceWebGL) => {
    const { probe } = await import('/examples/studio/tests/coverage-probe.mjs')
    return probe(forceWebGL)
  }, process.env.GL === '1')
  assert.deepEqual(errors, [])
  assert.equal(stats.rows[0].hits.length, 1)
  if (process.env.GL === '1') assert.equal(stats.device.api, 'WebGL 2')
  if (process.env.TEST_SWIFTSHADER_WEBGPU === '1') assert.equal(stats.device.api, 'WebGPU')
  for (const row of stats.rows) {
    const count = Math.max(1, row.samples)
    assert.equal(row.total, count)
    assert.equal(
      row.hits.reduce((sum, r) => sum + r.k, 0),
      count,
    )
    assert.ok(row.hits.every((r) => r.k > 0))
  }
  console.log(stats.device.api, '4x', stats.calibrated)
  await writeFile(out + '/results.json', JSON.stringify(stats, null, 2) + '\n')
})
