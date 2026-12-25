import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'

// Bundle only the recorded measurements and the two image pairs.
// No network requests, local paths, external scripts or chart dependencies.
const load = (path) => readFile(path, 'utf8')
const version = '0.1.1' // Historical camera and terrain precision baseline.
const root = 'docs/measurements/v' + version
const records = async (name) => JSON.parse(await load(join(root, name + '.json')))
const profiles = {}
const precision = {}
for (const api of ['webgl2', 'webgpu']) {
  const profile = await records(api + '/results')
  const { system, options, device, results } = profile
  assert.equal(system.version, version)
  assert.ok(device.software && device.reversedDepth)
  assert.ok(options.width === 1920 && options.height === 800 && options.frames === 24)
  assert.equal(device.api, api === 'webgpu' ? 'WebGPU' : 'WebGL 2')
  assert.equal(results.length, api === 'webgpu' ? 2 : 17)
  profiles[api] = {
    label: device.api,
    revision: system.revision,
    cpu: system.cpu,
    os: system.os,
    browser: system.browser,
    first: options.first,
    step: options.stride,
    rows: results.map(
      ({ id, variant, width, height, summary, intervals, cpu, calls, triangles, gpu, seed }) => {
        assert.equal(intervals.length, options.frames)
        return {
          id,
          variant,
          width,
          height,
          seed,
          summary,
          intervals,
          cpu,
          calls,
          triangles,
          queries: gpu.length,
        }
      },
    ),
  }
  const suffix = api === 'webgpu' ? 'webgpu' : 'gl'
  const data = await records('precision-' + suffix)
  const depths = await records('depth-' + suffix)
  const shots = depths.frames.filter((s) => s.id === '01-boreal' && s.frame === 240)
  precision[api] = {
    jitter: data.tests[0].jitter.filter((row) => row.mode === 'world' || row.mode === 'engine'),
    depths: data.tests.map((test) => test.depths.map((d) => [d.distance, d.stableFrom])),
    corrected: shots.find((s) => s.mode === 'reversed').diff.mean,
    control: shots.find((s) => s.mode === 'unadjusted').diff.mean,
  }
}
const terrain = await records('terrain')
assert.equal(terrain.comparisons[0].worst.frame, 3)
assert.deepEqual(terrain.comparisons[0].cells, [192, 384])
const payload = JSON.stringify({ version, profiles, precision, terrain }).replaceAll('<', '\\u003c')
const loadCSS = await load('examples/studio/scripts/report/client.css')
const client = (await load('examples/studio/scripts/report/client.js')).replace(/\r\n?/g, '\n')
const hash = createHash('sha256').update(client).digest('base64')
const image = async (name) =>
  'data:image/jpeg;base64,' + (await readFile('docs/stills/' + name + '.jpg')).toString('base64')
const html = (await load('examples/studio/scripts/report/index.html'))
  .replace('<!-- STYLE -->', () => loadCSS)
  .replace('<!-- DATA -->', () => payload)
  .replace(/<script>\s*<!-- SCRIPT -->\s*<\/script>/, () => '<script>' + client + '</script>')
  .replace('SCRIPT_HASH', () => hash)
  .replace('BEFORE_IMG', await image('depth-unadjusted'))
  .replace('AFTER_IMG', await image('depth-reversed'))
  .replace('COARSE_IMG', await image('terrain-192'))
  .replace('FINE_IMG', await image('terrain-384'))
await mkdir('artifacts', { recursive: true })
const file = 'artifacts/everlight-engine-' + version + '-lab.ko.html'
await writeFile(file, html)
console.log(file)
