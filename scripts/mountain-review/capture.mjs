// Render the fitted documents with identical, *absolute* cameras at
// altitude. The authored near views are shown only on the original seed.
import { browserTest } from '../../tests/browser.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { fingerprint, sha } from '../sequence/store.mjs'

const dir = process.env.OUT ?? 'artifacts/mountain-study'
const read = (name) => readFile(dir + '/' + name)
const json = await read('measurements.json')
const report = JSON.parse(json)
const reference = await readFile(report.file)
assert.equal(sha(reference), report.documentSha256)
const doc = JSON.parse(reference)
const aerial = ['range', 'channel']
const ground = [
  'screeField',
  'washFloor',
  'gravel',
  'sandSheet',
  'basin',
  'cracks',
  'highPass',
  'folds',
  'divide',
]
const masks = ['beauty', 'relief', 'materials', 'sediment']
const width = 1680,
  height = 700
const errors = []
const shots = {}
const engine = await fingerprint()
await mkdir(dir + '/images', { recursive: true })
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|shader error|GL_INVALID/i.test(m.text()))
      errors.push(m.text().slice(0, 350))
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url + '/tests/bench.html')
  const device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const api = await import('/src/engine/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    const runtime = new api.Runtime(renderer, generate)
    window.loadSurvey = async (raw) => {
      renderer.sandInspection = false
      await runtime.load(raw, true)
      await renderer.submitted()
      return runtime.terrain.triangles
    }
    window.studyShot = async (shot, mask) => {
      if (shot.eye[1] <= runtime.terrain.bed(shot.eye[0], shot.eye[2]))
        throw Error('지표 아래의 고정 시점 ' + shot.id)
      renderer.sandInspection = mask === 'beauty' ? false : mask
      const frame = api.evaluate(runtime.world, shot.frame / api.fps, shot)
      runtime.draw(frame)
      await renderer.submitted()
      runtime.draw(frame)
      if (canvas.width !== innerWidth || canvas.height !== innerHeight)
        throw Error('비교 해상도가 일치하지 않습니다.')
      return canvas.toDataURL('image/jpeg', 0.94).split(',')[1]
    }
    window.finish = () => runtime.dispose()
    return renderer.device
  }, process.env.GL === '1')
  if (process.env.NATIVE_GPU === '1') assert.equal(device.software, false)
  for (const row of report.results) {
    if (row.name === 'sandstone') continue // compare the underlying shape on the untextured plate
    const bytes = await read('worlds/' + row.name + '.json')
    assert.equal(sha(bytes), row.worldSha256)
    const triangles = await page.evaluate((raw) => window.loadSurvey(raw), bytes.toString())
    assert.equal(triangles, row.triangles)
    const views = row.name === 'variant0' ? [...aerial, ...ground] : aerial
    for (const id of views)
      for (const mask of aerial.includes(id) ? masks : ['beauty']) {
        const mark = doc.bookmarks.find((x) => x.id === id)
        const image = Buffer.from(
          await page.evaluate(([shot, mask]) => window.studyShot(shot, mask), [mark, mask]),
          'base64',
        )
        const key = [row.name, id, mask].join('-')
        assert.ok(image.length > 3500, key)
        shots[key] = sha(image)
        await writeFile(dir + '/images/' + key + '.jpg', image)
      }
    console.log(row.name, triangles, device.api, Object.keys(shots).length)
  }
  await page.evaluate(() => window.finish())
  await page.close()
  assert.deepEqual(errors, [])
  const manifest = {
    measurements: sha(json),
    engine,
    width,
    height,
    aerial,
    ground,
    masks,
    device,
    shots,
  }
  await writeFile(dir + '/shots.json', JSON.stringify(manifest, null, 2) + '\n')
})
