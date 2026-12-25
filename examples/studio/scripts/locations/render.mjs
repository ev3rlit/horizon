import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { parseArgs } from 'node:util'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { browserTest } from '../../tests/browser.mjs'
import { readWorld } from '../../../../desktop/files.cjs'
import { parseWorld } from 'everlight-engine/core'
import { scoutingOptions, scoutWorld } from '../viewpoints.mjs'

// Resolve project files in the host only. Neither names nor IDs from the
// incoming documents are ever used for output paths or network requests.
const { positionals, values, tokens } = parseArgs({
  allowPositionals: true,
  tokens: true,
  options: { scout: { type: 'boolean' }, ...scoutingOptions },
})
if (!values.scout && tokens.some((t) => t.kind === 'option'))
  throw Error('새 시점의 탐색 조건은 --scout과 함께 지정하세요.')
const inputs = positionals.length
  ? positionals
  : [
      'examples/studio/worlds/03-krossa.json',
      'examples/studio/worlds/04-stokksnes.json',
      'examples/studio/worlds/05-landmannalaugar.json',
    ]
const out = process.env.OUT ?? 'artifacts/locations'
const width = 1440,
  height = 600,
  side = 768
const entries = []
for (const path of inputs) {
  const source = await readWorld(path)
  const picks = values.scout ? await scoutWorld(source.text, values) : undefined
  const text = picks?.json ?? source.text
  const doc = parseWorld(text)
  if (!doc.bookmarks?.length) throw Error(doc.name + '에 북마크를 하나 이상 저장하세요.')
  if (picks) console.log(doc.name, picks.views.length, 'new views', picks.ms.toFixed(1), 'ms')
  entries.push({
    name: doc.name,
    text,
    shots: [],
    scouting: picks && { values, views: picks.views, ms: picks.ms },
  })
}
await mkdir(out, { recursive: true })
function stats(png) {
  const { data, width, height } = PNG.sync.read(png)
  let sum = 0,
    square = 0
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i + 3], 255, 'Transparent pixel in bookmark capture')
    const y = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722
    sum += y
    square += y * y
  }
  const mean = sum / (width * height)
  return { width, height, mean, sigma: Math.sqrt(Math.max(0, square / (width * height) - mean ** 2)) }
}
async function file(name, data) {
  const b = Buffer.from(data.split(',')[1], 'base64')
  await writeFile(join(out, name), b)
  return { name, sha256: createHash('sha256').update(b).digest('hex') }
}
const errors = []
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 320))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { chart, relief } = await import('/examples/studio/app/topography.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    const runtime = new Runtime(renderer, generate)
    Object.assign(window, { runtime, canvas, chart, relief })
    return renderer.device
  }, process.env.GL === '1')
  for (const [index, entry] of entries.entries()) {
    const prefix = String(index + 1).padStart(2, '0')
    const raster = await page.evaluate(
      async ({ text, side }) => {
        if (!(await runtime.load(text))) throw Error('World load cancelled')
        const map = document.createElement('canvas')
        map.width = map.height = side
        const ctx = map.getContext('2d'),
          image = ctx.createImageData(side, side)
        for (const _ of relief(runtime.terrain, chart(0, 0, 32000), side, image.data)) {
        }
        ctx.putImageData(image, 0, 0)
        return map.toDataURL()
      },
      { text: entry.text, side },
    )
    entry.map = await file(prefix + '-map.png', raster)
    const doc = parseWorld(entry.text)
    for (const [j, mark] of doc.bookmarks.entries()) {
      const key = prefix + '-' + String(j + 1).padStart(2, '0')
      const shot = await page.evaluate((id) => {
        if (!runtime.recall(id)) throw Error('Bookmark recall failed')
        runtime.draw()
        const pose = runtime.manual.pose()
        const [x, y, z] = pose.eye
        const inside = Math.max(Math.abs(x), Math.abs(z)) <= 16000
        return {
          pose,
          frame: Math.round(24 * runtime.clock.time),
          span: inside ? runtime.terrain.probe(x, z).span : null,
          clearance: inside ? y - runtime.terrain.floor(x, z) : null,
          png: canvas.toDataURL('image/png'),
          preview: canvas.toDataURL('image/jpeg', 0.94),
        }
      }, mark.id)
      assert.deepEqual(errors, [])
      assert.deepEqual(shot.pose.eye, mark.eye)
      assert.equal(shot.pose.fov, mark.fov)
      assert.ok(shot.pose.target.every((axis, k) => Math.abs(axis - mark.target[k]) < 1e-7))
      assert.equal(shot.frame, mark.frame)
      const { png, preview, ...info } = shot
      const image = stats(Buffer.from(png.split(',')[1], 'base64'))
      assert.equal(image.width, Math.round(doc.render.resolution * width))
      assert.equal(image.height, Math.round(doc.render.resolution * height))
      assert.ok(image.sigma > 0, 'Unexpected empty bookmark capture')
      entry.shots.push({
        id: mark.id,
        label: mark.label,
        reference: mark.reference,
        ...info,
        image,
        png: await file(key + '.png', png),
        preview: await file(key + '.jpg', preview),
      })
      console.log(key, doc.name, mark.id, '#' + mark.frame, 'σ', image.sigma.toFixed(1))
    }
  }
  await page.evaluate(() => runtime.dispose())
  assert.deepEqual(errors, [])
  const result = { browser: browser.version(), device, entries }
  await writeFile(join(out, 'results.json'), JSON.stringify(result, null, 2) + '\n')
})
