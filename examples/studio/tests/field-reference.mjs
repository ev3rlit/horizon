// Cross-check the saved document in a third host, then capture a full-size
// frame using the same Runtime API. Never enlarge the desktop PNG.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { parseWorld } from 'everlight-engine/core'
import { browserTest } from './browser.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

const hash = (b) => createHash('sha256').update(b).digest('hex')
const field = process.env.PHOTO_WORLDS ?? 'artifacts/photo-worlds'
const light = process.env.LIGHT_DESKTOP ?? 'artifacts/light-desktop'
const out = process.env.OUT ?? 'artifacts/field-reference'
const inputs = ['cloudbreak', 'cloudbreak-side', 'rainline', 'cottongrass']
await mkdir(out, { recursive: true })
const shots = []
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 1152, height: 480 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text())) {
      errors.push(m.text().slice(0, 500))
      console.warn(errors.at(-1))
    }
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    window.stills = { runtime: new Runtime(renderer, generate), renderer, canvas }
    return renderer.device
  }, process.env.GL === '1')
  if (process.env.GL === '1') assert.equal(device.api, 'WebGL 2')
  if (process.env.NATIVE_GPU === '1') assert.ok(!device.software && !device.fallback)
  const report = { browser: browser.version(), device, shots }
  const desktopLighting = JSON.parse(await readFile(join(light, 'results.json'), 'utf8'))
  report.archive = desktopLighting.archive
  assert.match(report.archive, /^[a-f0-9]{64}$/)
  const desktopPhotos = JSON.parse(await readFile(join(field, 'results.json'), 'utf8'))
  for (const shot of desktopPhotos) assert.equal(shot.archive, report.archive)
  console.log(device.api, device.name)
  const capture = async (quality) =>
    Buffer.from(
      await page.evaluate(async (quality) => {
        const { runtime, renderer, canvas } = window.stills
        const frame = await runtime.capture({ frame: 0, manual: true, quality })
        await renderer.submitted()
        if (
          canvas.width !== 1152 ||
          canvas.height !== 480 ||
          runtime.clock.time !== 0 ||
          !runtime.manual
        )
          throw new Error('캡처 뒤 시점, 해상도 또는 시간이 바뀌었습니다.')
        return new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(new Blob([frame], { type: 'image/png' }))
        })
      }, quality),
      'base64',
    )
  for (const name of inputs) {
    const photo = !name.startsWith('cloudbreak')
    const file = photo
      ? join(field, name, 'saved.json')
      : join(name === 'cloudbreak' ? 'docs/references/worlds' : light, name + '.json')
    const studio = await readFile(
      photo ? join(field, name, 'field-studio.png') : join(light, name + '.png'),
    )
    const player = await readFile(
      photo ? join(field, name, 'field-player.png') : join(light, name + '-player.png'),
    )
    const text = await readFile(file, 'utf8')
    const world = parseWorld(text)
    assert.equal(world.bookmarks[0].id, 'field')
    assert.equal(world.bookmarks[0].frame, 0)
    const pose = await page.evaluate(async (text) => {
      const { runtime, renderer } = window.stills
      if (!(await runtime.load(text)) || !runtime.recall('field')) throw new Error('월드 로드 실패')
      await renderer.submitted()
      return runtime.manual.pose()
    }, text)
    assert.deepEqual(pose.eye, world.bookmarks[0].eye)
    const preview = await capture('preview')
    console.log(name, 'preview', hash(preview))
    const desktop = compare(studio, player)
    assert.deepEqual([desktop.width, desktop.height], [1152, 480])
    const browserPreview = compare(studio, preview)
    await writeFile(join(out, name + '-preview.png'), preview)
    const png = await capture('reference')
    const stats = compare(png, png)
    assert.deepEqual([stats.width, stats.height], [2592, 1080])
    await writeFile(join(out, name + '.png'), png)
    const restore = compare(preview, await capture('preview'))
    assert.deepEqual(errors, [])
    shots.push({
      name,
      world: hash(text),
      pose,
      frame: 0,
      studio: hash(studio),
      player: hash(player),
      preview: hash(preview),
      reference: hash(png),
      desktop,
      browserPreview,
      restore,
      width: stats.width,
      height: stats.height,
      sigma: stats.sigma,
    })
    console.log(name, 'reference', hash(png), browserPreview.max, restore.max)
    if (name === 'cloudbreak-side') {
      report.delta = measureRGB(await readFile(join(out, 'cloudbreak.png')), png)
      assert.ok(report.delta.mean > 2)
    }
    await writeFile(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n')
  }
  await page.evaluate(() => window.stills.runtime.dispose())
  assert.deepEqual(errors, [])
})
