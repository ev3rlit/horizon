// Compare a real photo bookmark in Studio with the same external world in
// the standalone Player. The two examples never enter the built-in catalog.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { parseWorld, serializeWorld, cameraAt, surveyCamera, fps } from 'everlight-engine/core'
import { compileExample } from '../../compile.mjs'
import { desktop, packagedHash, shortcut } from '../../../tests/desktop.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

const out = resolve(process.env.OUT ?? 'artifacts/photo-worlds')
const source = 'docs/references/worlds'
const data = JSON.parse(await readFile('docs/references/terrain.json', 'utf8'))
const digest = (b) => createHash('sha256').update(b).digest('hex')
const coreOnly = process.argv.includes('--core')
const high = process.argv.includes('--reference')
if (!coreOnly)
  process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
const report = []
await mkdir(out, { recursive: true })

async function survey(input) {
  const w = parseWorld(input)
  const { terrain, rocks, plants } = await compileExample(w)
  const path = surveyCamera(w, terrain)
  assert.ok(!path.outside && !path.submerged && !path.noDirection)
  assert.ok(path.minimum.meters > 0.8)
  // A conservative bounding sphere, using the same margin as scout.
  // This is a point check, not a swept-volume or near-plane test.
  let nearest = { meters: Infinity }
  for (let frame = 0; frame < path.frames; frame++) {
    const {
      eye: [x, y, z],
    } = cameraAt(w.camera, frame / fps)
    for (const rock of rocks) {
      const [rx, ry, rz] = rock.center
      const radius = 0.8 * Math.max(...rock.scale)
      if (Math.abs(rx - x) > nearest.meters + radius) continue
      const meters = Math.hypot(rx - x, ry - y, rz - z) - radius
      if (meters < nearest.meters) nearest = { frame, meters, id: rock.id }
    }
  }
  assert.ok(rocks.length && nearest.meters > 0.8, JSON.stringify(nearest))
  const photos = []
  for (const { frame, eye, target, fov, reference } of w.bookmarks) {
    assert.deepEqual(cameraAt(w.camera, frame / fps), { eye, target, fov })
    const record = data.photos.find((r) => r.serial === reference)
    assert.ok(record, reference)
    const photo = await readFile('examples/studio/assets/references/' + reference + '.jpg')
    assert.equal(digest(photo), record.sha256)
    photos.push({ reference, sha256: record.sha256 })
  }
  return {
    sha256: digest(input),
    name: w.name,
    seed: w.seed,
    photos,
    path,
    nearest,
    triangles: terrain.indices.length / 3,
    rocks: rocks.length,
    sedge: plants.filter((p) => p.family === 'sedge').length,
    cotton: plants.filter((p) => p.family === 'cotton').length,
  }
}

// Reconstruct only one colour from the original Krossá palette. All other
// properties, including the composition, stay fixed for this comparison.
async function pick({ page, app, capture }, point, original, expected, dir) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const before = await capture(join(dir, 'before.png'))
  await button('사진에서 재질색 선택').click()
  const pic = page.locator('.guide-image img')
  const marker = page.locator('.swatch-marker circle').first()
  await marker.waitFor()
  const pos = await pic.evaluate((img, { x, y }) => {
    const { width, height } = img.getBoundingClientRect()
    const s = Math.min(width / img.naturalWidth, height / img.naturalHeight)
    return {
      x: (width - s * img.naturalWidth) / 2 + s * (x + 0.5),
      y: (height - s * img.naturalHeight) / 2 + s * (y + 0.5),
    }
  }, point)
  await pic.click({ position: pos })
  const position = () => marker.evaluate((c) => [c.cx.baseVal.value - 0.5, c.cy.baseVal.value - 0.5])
  const [x, y] = await position()
  assert.ok(Math.hypot(point.x - x, point.y - y) < 14)
  for (let i = 0; i < Math.abs(point.x - x); i++)
    await pic.press(x < point.x ? 'ArrowRight' : 'ArrowLeft')
  for (let i = 0; i < Math.abs(point.y - y); i++) await pic.press(y < point.y ? 'ArrowDown' : 'ArrowUp')
  assert.deepEqual(await position(), [point.x, point.y])
  await page.getByLabel('색을 적용할 재질').selectOption('high')
  await page.getByLabel('기존 밝기 유지').setChecked(point.preserve)
  await page.getByRole('slider', { name: '사진 색 혼합' }).fill('75')
  const color = (label) => page.getByLabel(label + ' 색', { exact: true }).textContent()
  assert.equal(await color('기존'), original)
  const sample = await color('사진')
  const pigment = await color('결과')
  assert.equal(pigment, expected.terrain.high, 'JPEG 디코딩과 sRGB 설정을 확인하세요. 표본 ' + sample)
  await button('재질에 색 적용').click()
  await page.locator('.transfer-apply', { hasText: '적용됨' }).waitFor()
  const after = await capture(join(dir, 'after.png'))
  const delta = measureRGB(before, after)
  assert.ok(delta.max > 1)
  await page.locator('.notice').waitFor({ state: 'hidden' })
  await page.screenshot({ path: join(dir, 'sample.png') })
  const saved = join(dir, 'saved.json')
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  }, saved)
  await page.locator('canvas').first().focus()
  await page.keyboard.press(shortcut + 's')
  await page.getByText('월드 저장 완료').waitFor()
  const doc = await readFile(saved, 'utf8')
  assert.deepEqual(parseWorld(doc), expected)
  await button('사진에서 재질색 선택').click()
  return {
    ...point,
    original,
    sample,
    pigment,
    amount: 75,
    delta,
    before: digest(before),
    after: digest(after),
    saved: digest(doc),
  }
}

const original = parseWorld(await readFile('examples/studio/worlds/03-krossa.json', 'utf8')).terrain.high
for (const [stem, point] of Object.entries({
  rainline: { x: 203, y: 466, preserve: false },
  cottongrass: { x: 399, y: 258, preserve: true },
})) {
  const file = resolve(source, stem + '.json')
  const input = await readFile(file, 'utf8')
  const world = parseWorld(input)
  const result = await survey(input)
  assert.equal(world.bookmarks.length, 3)
  assert.equal(world.bookmarks[0].frame, 0)
  console.log(stem, result)
  report.push(result)
  if (coreOnly) continue
  const dir = join(out, stem)
  await mkdir(dir, { recursive: true })
  const start = join(dir, 'unpainted.json')
  const base = structuredClone(world)
  base.terrain.high = original
  await writeFile(start, serializeWorld(base))
  const shots = world.bookmarks.map(({ id, frame, reference }) => ({ id, frame, reference }))
  result.shots = shots
  const ready = ([width, height]) => {
    const c = document.querySelector('canvas')
    return c?.width === width && c.height === height
  }
  const flags = ['--gate', ...(process.env.GL === '1' ? ['--webgl'] : [])]
  await desktop(['--open=' + start, ...flags], async (host) => {
    const { page, size, capture } = host
    result.archive = await packagedHash(host.app)
    page.setDefaultTimeout(90000)
    await size(1152, 750)
    await page.waitForFunction(
      (name) => document.title.endsWith(name) || !!document.querySelector('[role=alert]'),
      world.name,
    )
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.locator('.loading').waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '지형 참고 사진', exact: true }).click()
    for (const [i, shot] of shots.entries()) {
      await page.getByLabel('사진과 연결한 시점').selectOption(shot.id)
      await page.waitForFunction(({ reference, frame }) => {
        const img = document.querySelector('.guide-image img')
        return (
          img?.dataset.serial === reference &&
          img.naturalWidth > 0 &&
          img.complete &&
          Number(document.querySelector('#frame-number').value) === frame
        )
      }, shot)
      await page.waitForFunction(ready, [1152, 480])
      if (!i) result.swatch = await pick(host, point, original, world, dir)
      const bytes = await capture(join(dir, shot.id + '-studio.png'), high && i === 0)
      shot.studio = digest(bytes)
      console.log(stem, shot.id, 'Studio', shot.studio)
      if (!i) {
        await page.locator('.notice').waitFor({ state: 'hidden' })
        await page.screenshot({ path: join(dir, 'guide.png') })
        await page.getByRole('button', { name: '참고 사진 닫기', exact: true }).click()
        await page.locator('.guide-image').waitFor({ state: 'detached' })
        const closed = await capture(join(dir, 'closed.png'))
        shot.withoutGuide = compare(await readFile(join(dir, 'after.png')), closed)
        await page.getByRole('button', { name: '지형 참고 사진', exact: true }).click()
      }
    }
    assert.equal(await page.getByRole('alert').count(), 0)
  })
  await desktop(
    ['--player', '--open=' + join(dir, 'saved.json'), ...flags, '--bookmark=' + world.bookmarks[0].id],
    async ({ app, page, size, capture }) => {
      assert.equal(await packagedHash(app), result.archive)
      page.setDefaultTimeout(90000)
      await size(1152, 720)
      await page.waitForFunction(
        (name) =>
          document.title === 'Everlight Player · ' + name || !document.querySelector('#error').hidden,
        world.name,
      )
      assert.equal(await page.locator('#error').innerText(), '')
      await page.waitForFunction(ready, [1152, 480])
      await page.keyboard.press('i')
      for (const [i, shot] of shots.entries()) {
        if (i) await page.keyboard.press('b')
        await page
          .locator('#hud')
          .filter({ hasText: new RegExp('#' + shot.frame + '(?:\\s|$)') })
          .waitFor()
        if (!i && high) {
          const preview = await capture(join(dir, 'player-preview.png'))
          shot.preview = compare(await readFile(join(dir, 'after.png')), preview)
          console.log(stem, 'Player preview', shot.preview)
        }
        const bytes = await capture(join(dir, shot.id + '-player.png'), high && i === 0)
        if (!i && !high) shot.preview = compare(await readFile(join(dir, 'after.png')), bytes)
        const ref = await readFile(join(dir, shot.id + '-studio.png'))
        assert.equal(digest(ref), shot.studio)
        shot.player = digest(bytes)
        const diff = compare(ref, bytes)
        assert.deepEqual([diff.width, diff.height], high && i === 0 ? [2592, 1080] : [1152, 480])
        shot.difference = diff
        console.log(stem, shot.id, shot.frame, shot.reference, diff)
        assert.equal(await page.locator('#error').innerText(), '')
      }
      assert.equal(new Set(shots.map((s) => s.player)).size, shots.length)
    },
  )
  assert.equal(await readFile(file, 'utf8'), input)
}
await writeFile(
  join(out, coreOnly ? 'survey.json' : 'results.json'),
  JSON.stringify(report, null, 2) + '\n',
)
console.log('Verified', report.length, coreOnly ? 'camera paths' : 'external photo worlds')
