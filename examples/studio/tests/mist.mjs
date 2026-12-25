import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { browserTest } from './browser.mjs'

const out = process.env.OUT ?? 'artifacts/mist'
await mkdir(out, { recursive: true })
// Four equally spaced midpoints at -3,-1,1,3 miss the whole bank.
const rays = [
  [-4, 4],
  [4, -4],
]
for (const a of [-12, -3, -1.00001, -1, -0.96, -0.5, -0.1, 0, 0.13, 0.5, 0.96, 1, 1.00001, 4, 15]) {
  for (const b of [-13, -1, -0.32, 0, 0.812, 1, 9, a, a + 1e-6, a - 0.001, a + 0.003, a - 0.006])
    rays.push([Math.fround(a), Math.fround(b)])
}
const count = 32768
// Independent numerical midpoint integration. Check both the total and
// the fraction of mass to the left of each computed sample.
function integral(a, b, t = 1) {
  let mass = 0
  for (let i = 0; i < count; i++) {
    const y = a + ((b - a) * t * (i + 0.5)) / count
    mass += Math.max(0, 1 - Math.abs(y))
  }
  return (t * mass) / count
}
await browserTest(async (browser, url) => {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 320))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const { device, traces } = await page.evaluate(
    async ({ rays, gl }) => {
      const { exercise } = await import('/examples/studio/tests/mist-probe.js')
      return exercise(rays, gl)
    },
    { rays, gl: process.env.GL === '1' },
  )
  assert.deepEqual(errors, [])
  let totalError = 0,
    stepError = 0,
    worstNaive = 0
  for (const [i, { a, b, weight, taps }] of traces.entries()) {
    assert.deepEqual([a, b], rays[i])
    assert.ok(taps.every((t) => Number.isFinite(t) && t >= 0 && t <= 1))
    const mass = integral(a, b)
    const naive = [0.125, 0.375, 0.625, 0.875].reduce(
      (sum, t) => sum + Math.max(0, 1 - Math.abs(a + (b - a) * t)) * 0.25,
      0,
    )
    totalError = Math.max(totalError, Math.abs(weight - mass))
    worstNaive = Math.max(worstNaive, Math.abs(naive - mass))
    for (const [j, t] of taps.entries()) {
      const left = integral(a, b, t)
      stepError = Math.max(stepError, Math.abs(left - (mass * (j + 0.5)) / 4))
    }
  }
  const summary = { rays: rays.length, count, totalError, stepError, worstNaive }
  await writeFile(out + '/results.json', JSON.stringify({ device, summary, traces }, null, 2) + '\n')
  console.log(device.api, summary)
  assert.ok(totalError < 0.001 && stepError < 0.001 && worstNaive > 0.1)
})
