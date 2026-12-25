import { browserTest } from './browser.mjs'
import { studies, variants } from '../scripts/studies.mjs'
import { compare } from '../../../tests/pixels.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const out = process.env.OUT ?? 'artifacts/study'
const width = 1440,
  height = 600
await mkdir(out, { recursive: true })
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 360))
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url + '/examples/studio/tests/bench.html')
  const device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    const runtime = new Runtime(renderer, generate)
    Object.assign(window, { runtime, canvas })
    return renderer.device
  }, process.env.GL === '1')
  const record = { width, height, device, browser: browser.version(), results: [] }
  for (const study of studies) {
    const { id, world, bookmark } = study
    const source = await readFile('examples/studio/worlds/' + world + '.json', 'utf8')
    const { a, b, frame } = variants(source, study)
    const bytes = []
    let pose
    for (const [suffix, doc] of [
      ['a', a],
      ['b', b],
    ]) {
      const data = await page.evaluate(
        async ({ doc, frame, bookmark }) => {
          if (!(await runtime.load(JSON.stringify(doc), true))) throw Error('Load cancelled')
          runtime.seekFrame(frame)
          if (bookmark && !runtime.recall(bookmark)) throw Error('Bookmark missing')
          const at = runtime.frameAt(frame)
          if (bookmark) at.pose = runtime.manual.pose()
          runtime.draw(at)
          return { png: canvas.toDataURL().split(',')[1], pose: at.pose }
        },
        { doc, frame, bookmark },
      )
      if (pose) assert.deepEqual(data.pose, pose)
      pose = data.pose
      bytes.push(Buffer.from(data.png, 'base64'))
      await writeFile(out + '/' + id + '-' + suffix + '.png', bytes.at(-1))
      assert.deepEqual(errors, [])
    }
    const changes = compare(...bytes, 255, 255)
    assert.ok(changes.width === width && changes.height === height && changes.sigma > 12)
    assert.ok(changes.max > 5 && changes.mean > 0.005, id + ' has no visible response')
    record.results.push({
      id,
      frame,
      pose,
      source: digest(source),
      documents: [a, b].map((doc) => digest(JSON.stringify(doc))),
      png: bytes.map(digest),
      changes,
    })
    console.log(id, frame, changes.mean.toFixed(3), changes.max)
  }
  await page.evaluate(() => runtime.dispose())
  await writeFile(out + '/results.json', JSON.stringify(record, null, 2) + '\n')
})
