import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { onLandscape } from './landscape-host.mjs'
import { digest, positive, timed } from './landscape-metrics.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'

// Compare the shipping valley and its previous settings. Shader compilation,
// loading, timestamp queries and image readback are outside the timed loop.
const source = await readFile('examples/studio/worlds/08-romsdalen.json')
const on = JSON.parse(source)
const off = structuredClone(on)
delete off.render.rockPixelError
Object.assign(off.render.passes, { rockBRDF: false, waterRefraction: false })
const width = positive('WIDTH', 1920, 480, 8192)
const height = positive('HEIGHT', 800, 200, 8192)
const frames = Array.from({ length: 36 }, (_, i) => 370 + i)
const order = ['off', 'on', 'on', 'off', 'on', 'off', 'off', 'on']
const viewpoints = {
  stones: 'stones',
  reach: 'reach',
  shore: { frame: 397, pose: { eye: [3344, 0.61, 2191.8], target: [3345, 0.02, 2188.5], fov: 48 } },
  close: { frame: 397, pose: { eye: [3334.43, 1.23, 2184.04], target: [3337.4, 0, 2181.8], fov: 52 } },
}
const warmup = 12
const settings = { width, height, frames, order, warmup }
const setups = { off, on }
const output = process.env.OUT ?? 'artifacts/river-quality'
const playback = process.argv.includes('--playback')
const compareOnly = process.argv.includes('--compare')
assert.ok(!(playback && compareOnly), 'Use --playback or --compare separately')
for (const gl of compareOnly ? [] : [false, true]) {
  const dir = join(output, gl ? 'webgl' : 'webgpu')
  await mkdir(dir, { recursive: true })
  await onLandscape({ ...settings, gl }, async ({ page, system, device, load, errors }) => {
    if (playback) {
      await load(on)
      const duration = on.camera.at(-1).at
      const sample = await page.evaluate((seconds) => go.playback(seconds), duration)
      const summary = timed([{ sample }], true)
      const result = { system, device, width, height, worldSha256: digest(source), summary, sample }
      await writeFile(join(dir, 'playback.json'), JSON.stringify(result, null, 2) + '\n')
      assert.ok(sample.clock >= duration - 1 / 24)
      assert.deepEqual(errors, [])
      console.log('full rail', sample.clock, 'seconds', summary.fps, 'fps', summary.interval)
      return
    }
    const runs = { off: [], on: [] }
    const report = { settings, device, system, worldSha256: digest(source), shots: {}, timings: {} }
    let current
    for (const key of order) {
      if (key !== current) {
        const next = await load(setups[key], true)
        if (current) assert.ok(next.shared, 'recompiled the terrain')
        current = key
      }
      const sample = await page.evaluate((opts) => go.measure(opts), { mode: 'queue', frames, warmup })
      const query = device.timestamp
        ? await page.evaluate(
            (keys) => go.query(keys, true),
            frames.filter((_, i) => i % 6 === 0),
          )
        : []
      for (const q of query) if (q.elapsed !== null) assert.ok(q.elapsed <= q.wall + 0.2)
      runs[key].push({ sample, query })
      assert.deepEqual(errors, [])
    }
    await writeFile(join(dir, 'samples.json'), JSON.stringify(runs))
    for (const [key, list] of Object.entries(runs)) {
      const { interval, cpu, gpu, triangles, calls, passes, queries } = timed(list)
      report.timings[key] = { complete: interval, cpu, gpu, triangles, calls, passes, queries }
      assert.equal(interval.n, (order.length / 2) * frames.length)
      console.log(
        key,
        'completion p50 / p95',
        interval.p50,
        interval.p95,
        'GPU n',
        gpu?.n ?? 0,
        'of',
        queries ?? 0,
      )
    }
    const images = {}
    for (const key of ['on', 'off']) {
      await load(setups[key], true)
      for (const [id, pose] of Object.entries(viewpoints)) {
        const { image, ...info } = await page.evaluate((k) => go.snapshot(k), pose)
        const png = Buffer.from(image, 'base64')
        const file = id + '-' + key + '.png'
        await writeFile(join(dir, file), png)
        report.shots[file] = { ...info, sha256: digest(png) }
        if (key === 'on') images[id] = png
        else {
          const base = report.shots[id + '-on.png']
          assert.deepEqual(info.pose, base.pose)
          assert.equal(info.seconds, base.seconds)
          base.delta = measureRGB(png, images[id])
          assert.ok(base.delta.mean > 0.05)
        }
      }
    }
    assert.deepEqual(errors, [])
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  })
}

// A self-contained viewer next to the PNGs works from file:// without Vite.
// Rebuild it from an archived run with --compare, checking the provenance
// of the two image sets before displaying them side by side.
if (!playback) {
  const devices = {}
  let reference
  for (const key of ['webgpu', 'webgl']) {
    const dir = join(output, key)
    const { device, system, settings, shots, worldSha256 } = JSON.parse(
      await readFile(join(dir, 'report.json'), 'utf8'),
    )
    const signature = [worldSha256, settings.width, settings.height]
    reference ??= signature
    assert.deepEqual(signature, reference)
    for (const id of Object.keys(viewpoints)) {
      for (const setting of ['off', 'on']) {
        const file = id + '-' + setting + '.png'
        assert.equal(digest(await readFile(join(dir, file))), shots[file].sha256, file)
      }
    }
    devices[key] = [
      device.api,
      device.software ? '소프트웨어' : system.cpu,
      'Chromium ' + system.browser.split('.')[0],
      'MSAA ' + device.samples + '×',
    ].join(' · ')
  }
  const viewer = await readFile(new URL('./river-compare.html', import.meta.url), 'utf8')
  const marker = '/* devices */ {}'
  assert.ok(viewer.includes(marker))
  const html = viewer.replace(marker, () => JSON.stringify(devices).replaceAll('<', '\\u003c'))
  await writeFile(join(output, 'compare.html'), html)
}
