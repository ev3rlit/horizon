import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { parseWorld, evaluate, fps } from 'everlight-engine/core'
import { compileExample } from '../../compile.mjs'
import { lightMeter, suggest, transect } from '../../cloud-light.mjs'
import { browserTest } from './browser.mjs'

const gl = process.env.GL === '1'
const out = process.env.OUT ?? 'artifacts/cloud-light'
const files = ['03-krossa', '04-stokksnes', '05-landmannalaugar'].map(
  (id) => 'examples/studio/worlds/' + id + '.json',
)
if (!process.argv.includes('--catalog'))
  files.push(
    ...['rainline', 'cottongrass', 'cloudbreak'].map((id) => 'docs/references/worlds/' + id + '.json'),
  )
const samples = []
const summary = []
for (const file of files) {
  const bytes = await readFile(file, 'utf8')
  const world = parseWorld(bytes)
  const { terrain, noise } = await compileExample(world)
  const meter = lightMeter(noise)
  const first = world.bookmarks[0],
    last = world.bookmarks.at(-1)
  const initial = transect(world, terrain, first)
  const table = suggest(world, first, initial, meter)
  const recommendation = table[1] ?? { ...table[0], azimuth: (table[0].azimuth + 450) % 360 }
  const records = []
  summary.push({ file, sha256: createHash('sha256').update(bytes).digest('hex'), table, records })
  for (const [kind, mark, change] of [
    ['first', first, {}],
    [
      table[1] ? 'candidate' : 'quarterTurn',
      first,
      { azimuth: recommendation.azimuth, elevation: recommendation.elevation },
    ],
    ['last', last, {}],
    ['clear', last, { clouds: 0 }],
  ]) {
    const w = { ...world, environment: { ...world.environment, ...change } }
    const frame = evaluate(w, mark.frame / fps, mark)
    const bands = transect(w, terrain, mark)
    const points = bands.flat()
    const estimates = points.map((p) => meter(p, frame))
    assert.ok(estimates.every((v) => v >= 0.12 - 1e-6 && v <= 1))
    if (kind === 'clear') assert.ok(estimates.every((v) => v === 1))
    records.push({ kind, id: mark.id, frame: mark.frame, counts: bands.map((b) => b.length), estimates })
    samples.push({ world: w, points, sun: frame.sun, drift: frame.drift })
  }
}
await browserTest(async (browser, url) => {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 512))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const { device, results } = await page.evaluate(
    async (args) => {
      const { measure } = await import('/examples/studio/tests/light-probe.js')
      return measure(args.samples, args.gl)
    },
    { samples, gl },
  )
  assert.deepEqual(errors, [])
  if (gl) assert.equal(device.api, 'WebGL 2')
  if (process.env.TEST_SWIFTSHADER_WEBGPU === '1') assert.equal(device.api, 'WebGPU')
  if (process.env.NATIVE_GPU === '1') assert.ok(!device.software && !device.fallback)
  assert.equal(results.length, samples.length)
  const diffs = []
  let controls = 0
  for (const [i, r] of summary.flatMap((w) => w.records).entries()) {
    r.measured = results[i]
    assert.equal(r.measured.length, r.estimates.length)
    const delta = r.measured.map((v, j) => Math.abs(v - r.estimates[j]))
    r.max = Math.max(...delta)
    if (r.kind === 'clear') {
      controls += r.measured.length
      assert.equal(r.max, 0)
    } else diffs.push(...delta)
  }
  diffs.sort((a, b) => a - b)
  const stats = {
    controls,
    points: diffs.length,
    mean: diffs.reduce((t, d) => t + d) / diffs.length,
    p95: diffs[Math.ceil(0.95 * diffs.length) - 1],
    max: diffs.at(-1),
  }
  await mkdir(out, { recursive: true })
  await writeFile(
    join(out, 'results.json'),
    JSON.stringify({ device, browser: browser.version(), stats, summary }, null, 2) + '\n',
  )
  console.log(device.api, stats)
  // The CPU interpolates an ideal first mip in doubles. The real texture
  // path rounds its mip to UNORM8 and may round the filtering weights.
  assert.ok(stats.mean < 0.025 && stats.max < 0.12)
})
