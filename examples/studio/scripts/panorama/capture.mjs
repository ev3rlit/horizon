import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readWorld } from '../../../../desktop/files.cjs'
import { parseWorld } from 'everlight-engine/core'
import { browserTest } from '../../tests/browser.mjs'
import { facePose, axes, lens } from './sphere.mjs'

const out = process.env.OUT ?? 'artifacts/panorama'
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { size: { type: 'string', default: '1536' }, bookmark: { type: 'string', multiple: true } },
})
const size = Number(values.size)
if (!Number.isInteger(size) || size < 256 || size > 2048 || size % 16)
  throw Error('한 면의 크기는 256~2048 사이에서 16의 배수로 지정하세요.')
if (!positionals.length && values.bookmark) throw Error('북마크가 있는 월드 경로를 함께 지정하세요.')
const inputs = positionals.length
  ? positionals.map((path) => [path, values.bookmark])
  : [
      ['examples/studio/worlds/03-krossa.json', ['moss', 'veil']],
      ['examples/studio/worlds/04-stokksnes.json', ['tide']],
      ['examples/studio/worlds/05-landmannalaugar.json', ['crest', 'shelter']],
    ]
const shots = []
for (const [path, ids] of inputs) {
  const { text } = await readWorld(path)
  const world = parseWorld(text)
  for (const id of ids ?? [world.bookmarks?.[0]?.id]) {
    const mark = world.bookmarks?.find((b) => b.id === id)
    if (!mark) throw Error(world.name + '의 촬영 북마크를 확인하세요.')
    shots.push({ world, mark, number: String(shots.length + 1).padStart(2, '0') })
  }
}
if (shots.length > 12) throw Error('한 파일에 촬영 지점을 최대 12곳까지 넣을 수 있습니다.')
await mkdir(out, { recursive: true })
const errors = []
await browserTest(async (browser, url) => {
  let device
  for (const shot of shots) {
    const { number, world, mark } = shot
    const page = await browser.newPage({ viewport: { width: 1440, height: 600 }, deviceScaleFactor: 1 })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        errors.push(m.text().slice(0, 320))
    })
    await page.goto(url + '/examples/studio/tests/bench.html')
    const initial = await page.evaluate(
      async ({ world, mark, gl }) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Runtime } = await import('/packages/engine/src/index.ts')
        const { generate } = await import('/src/host/worker.ts')
        const canvas = document.querySelector('canvas')
        const renderer = await ThreeRenderer.create(canvas, gl)
        renderer.resize(innerWidth, innerHeight)
        const runtime = new Runtime(renderer, generate)
        if (!(await runtime.load(JSON.stringify(world))) || !runtime.recall(mark.id))
          throw Error('북마크 준비 실패')
        const frame = runtime.frameAt(mark.frame)
        // Match a reference export, including full resolution and the
        // clamped last sample used by the regular 24 Hz time evaluator.
        frame.render = { ...frame.render, resolution: 1 }
        Object.assign(window, { runtime, renderer, frame, canvas })
        return { device: renderer.device, seconds: frame.t }
      },
      { world, mark, gl: process.env.GL === '1' },
    )
    if (device) assert.deepEqual(initial.device, device)
    else device = initial.device
    shot.seconds = initial.seconds
    shot.files = []
    const poses = [mark, ...axes.map((_, i) => facePose(mark.eye, i))]
    for (const [j, pose] of poses.entries()) {
      const png = await page.evaluate(
        ({ pose, size, first }) => {
          if (first) renderer.resize(size, size)
          runtime.draw({ ...frame, pose })
          if (canvas.width !== (pose.id ? 1440 : size) || canvas.height !== (pose.id ? 600 : size))
            throw Error('기기가 요청한 캡처 크기를 지원하지 않습니다.')
          return canvas.toDataURL('image/png')
        },
        { pose, size, first: j === 1 },
      )
      assert.deepEqual(errors, [])
      assert.ok(png.startsWith('data:image/png;base64,'))
      const bytes = Buffer.from(png.split(',')[1], 'base64')
      const name = number + '-' + j + '.png'
      await writeFile(join(out, name), bytes)
      shot.files.push({ name, sha256: createHash('sha256').update(bytes).digest('hex') })
      console.log(name, world.name, mark.id, j === 0 ? 'reference' : 'face ' + j, initial.device.api)
    }
    await page.evaluate(() => runtime.dispose())
    await page.close()
    assert.deepEqual(errors, [])
  }
  await writeFile(
    join(out, 'capture.json'),
    JSON.stringify({ size, lens, device, shots }, null, 2) + '\n',
  )
})
