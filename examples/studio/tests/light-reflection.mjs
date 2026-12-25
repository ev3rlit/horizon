// Do we pay to draw a reflected scene that cannot be seen at the two
// comparison viewpoints? Check all three key poses, not only the still.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { parseWorld, serializeWorld } from 'everlight-engine/core'
import { PNG } from 'pngjs'
import { browserTest } from './browser.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'

const hash = (b) => createHash('sha256').update(b).digest('hex')
const out = process.env.OUT ?? 'artifacts/light-reflection'
const file = await readFile('docs/references/worlds/cloudbreak.json', 'utf8')
const off = parseWorld(file)
assert.deepEqual(off.render.passes, { reflections: false })
const on = structuredClone(off)
delete on.render.passes
const poses = [
  ...off.bookmarks.map(({ frame }) => ({ frame })),
  { frame: 0, azimuth: 12, elevation: 23 },
]
const width = 1152,
  height = 480
await mkdir(out, { recursive: true })

await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 500))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    window.lightProbe = { runtime: new Runtime(renderer, generate), renderer, canvas }
    return renderer.device
  }, process.env.GL === '1')
  if (process.env.GL === '1') assert.equal(device.api, 'WebGL 2')
  if (process.env.NATIVE_GPU === '1') assert.ok(!device.software && !device.fallback)
  const views = poses.map((shot) => ({ shot }))
  const frames = []
  for (const [key, world] of [
    ['withReflection', on],
    ['horizon', off],
  ]) {
    const src = serializeWorld(world)
    await page.evaluate((text) => window.lightProbe.runtime.load(text), src)
    for (const [i, shot] of poses.entries()) {
      const { image, ...stats } = await page.evaluate(({ frame, azimuth, elevation }) => {
        const { runtime, renderer, canvas } = window.lightProbe
        if (azimuth !== undefined) {
          const next = structuredClone(runtime.world)
          Object.assign(next.environment, { azimuth, elevation })
          if (!runtime.update(JSON.stringify(next))) throw Error('태양 조정 실패')
        }
        const f = runtime.frameAt(frame)
        runtime.draw(f)
        const { calls, triangles } = renderer.stats
        return { image: canvas.toDataURL().split(',')[1], calls, triangles, eye: f.pose.eye, sun: f.sun }
      }, shot)
      const bytes = Buffer.from(image, 'base64')
      await writeFile(join(out, key + '-' + i + '.png'), bytes)
      assert.deepEqual(errors, [])
      const row = views[i]
      row[key] = { ...stats, world: hash(src), png: hash(bytes) }
      if (key === 'withReflection') {
        frames.push(bytes)
        continue
      }
      assert.deepEqual(row.withReflection.eye, stats.eye)
      assert.deepEqual(row.withReflection.sun, stats.sun)
      assert.ok(stats.triangles < row.withReflection.triangles)
      const diff = measureRGB(frames[i], bytes)
      const a = PNG.sync.read(frames[i]),
        b = PNG.sync.read(bytes)
      assert.deepEqual([diff.width, diff.height], [width, height])
      let changed = 0
      for (let k = 0; k < a.data.length; k += 4)
        if (a.data.readUInt32LE(k) !== b.data.readUInt32LE(k)) changed++
      row.difference = { ...diff, changed }
      console.log(shot, row.withReflection.triangles, '→', stats.triangles, changed, diff.mean, diff.max)
    }
  }
  await page.evaluate(() => window.lightProbe.runtime.dispose())
  assert.deepEqual(errors, [])
  await writeFile(
    join(out, 'results.json'),
    JSON.stringify({ device, browser: browser.version(), sha256: hash(file), views }, null, 2) + '\n',
  )
  for (const { difference } of views) {
    assert.ok(difference.sigma > 12)
    assert.ok(difference.mean <= 0.5 && difference.p99 <= 3)
  }
})
