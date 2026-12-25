import { browserTest } from './browser.mjs'
import { PNG } from 'pngjs'
import { measureRGB } from '../../../tests/pixels.mjs'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const out = process.env.OUT ?? 'artifacts/next/micro'
const gl = process.argv.includes('--gl')
await mkdir(out, { recursive: true })
function difference(a, b) {
  const stats = measureRGB(a, b)
  const A = PNG.sync.read(a),
    B = PNG.sync.read(b)
  let crossed = 0,
    changed = 0
  for (let i = 0; i < A.data.length; i += 4) {
    if (A.data[i] >= 128 !== B.data[i] >= 128) crossed++
    if (Math.max(...[0, 1, 2].map((j) => Math.abs(A.data[i + j] - B.data[i + j]))) >= 4) changed++
  }
  return { ...stats, crossed, changed }
}

await browserTest(async (browser, url) => {
  const page = await browser.newPage()
  const errors = []
  page.on('console', (m) => {
    if (
      m.type() === 'error' ||
      /GPUValidationError|TSL:|Invalid ShaderModule|shader error|bind group .*invalid/i.test(m.text())
    ) {
      if (errors.length < 6) console.error(m.text().slice(0, 350))
      errors.push(m.text().slice(0, 180))
    }
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url + '/examples/studio/tests/bench.html')
  const { movement, device, size, photos } = await page.evaluate(
    async (gl) =>
      (await import('/examples/studio/tests/micro-probe.ts')).verifyMicro(
        document.querySelector('canvas'),
        gl,
      ),
    gl,
  )
  await page.close()
  for (const [id, data] of Object.entries(photos)) {
    photos[id] = Buffer.from(data, 'base64')
    await writeFile(join(out, id + '.png'), photos[id])
  }
  const changes = {},
    handoff = {}
  for (const pass of ['mask', 'normal', 'shadow']) {
    changes[pass] = difference(photos['flat-' + pass], photos['raised-' + pass])
    handoff[pass] = difference(photos['previous-' + pass], photos['next-' + pass])
  }
  console.log(device.api, device.name, JSON.stringify(size))
  console.log('Displacement', JSON.stringify(changes))
  console.log('Handoff', JSON.stringify(handoff))
  await writeFile(
    join(out, 'report.json'),
    JSON.stringify({ device, size, movement, changes, handoff, errors }, null, 2),
  )
  assert.deepEqual(errors, [])
  if (process.env.NATIVE_GPU === '1') assert.ok(!device.software && !device.fallback)
  assert.equal(device.api, gl ? 'WebGL 2' : 'WebGPU')
  assert.equal(movement.cold.pending, 1)
  assert.equal(movement.cold.rocks, 0)
  assert.ok(movement.warm.rocks >= 1 && movement.warm.budgetLimited > 0)
  assert.equal(movement.warm.pending, 0)
  assert.deepEqual(movement.stages, [0, 1, 2, 3, 2, 1, 0])
  assert.equal(movement.stable, 120)
  assert.deepEqual(movement.shifted, [-4096, 0, -8192])
  assert.equal(movement.mirror.rocks, 1)
  assert.equal(movement.culled.rocks, 0)
  assert.ok(movement.final.evictions > 0)
  assert.equal(movement.disposed.pending + movement.disposed.rocks + movement.disposed.bytes, 0)
  assert.ok(size.subpixel > size.front / 4 && size.triangles > 100000)
  assert.ok(changes.mask.crossed > 50, 'No geometric silhouette change')
  assert.ok(changes.normal.changed > 5000, 'No measurable normal response')
  assert.ok(changes.shadow.crossed > 50, 'No displaced shadow')
  for (const pass of ['mask', 'normal', 'shadow']) {
    assert.ok(changes[pass].sigma > 12)
    const seam = handoff[pass]
    assert.ok(seam.mean < 0.2 && seam.p99 < 3, 'Handoff in ' + pass + ': ' + JSON.stringify(seam))
  }
})
