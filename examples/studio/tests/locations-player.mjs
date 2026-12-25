// Open each exported file in the packaged Player. Visit its whole filmstrip
// through the B shortcut and compare the PNGs with the original runtime.
import { desktop, packagedHash } from '../../../tests/desktop.mjs'
import { compare } from '../../../tests/pixels.mjs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
const root = resolve(process.env.OUT ?? 'artifacts/locations')
const out = join(root, 'player')
await mkdir(out, { recursive: true })
const { entries, device } = JSON.parse(await readFile(join(root, 'results.json'), 'utf8'))
const digest = (b) => createHash('sha256').update(b).digest('hex')
const results = []
const bindings = []
const serial = (i) => String(i + 1).padStart(2, '0')
for (const [i, entry] of entries.entries()) {
  const filename = 'Everlight-field-' + serial(i) + '.json'
  const file = join(root, 'downloads', filename)
  const shots = entry.shots
  const first = Math.max(
    0,
    shots.findIndex((s) => s.id === 'vista-1'),
  )
  assert.equal(await readFile(file, 'utf8'), entry.text, 'Run test:locations first')
  const args = ['--player', '--open=' + file, '--bookmark=' + shots[first].id, '--gate']
  if (device.api === 'WebGL 2') args.push('--webgl')
  await desktop(args, async ({ app, page, size, capture }) => {
    const archive = await packagedHash(app)
    page.setDefaultTimeout(90000)
    await size(1440, 800)
    await page.waitForFunction(
      (name) => document.title === 'Everlight Player · ' + name || !document.querySelector('#error').hidden,
      entry.name,
    )
    const error = page.locator('#error')
    assert.equal(await error.innerText(), '')
    await page.waitForFunction(
      ([w, h]) => {
        const canvas = document.querySelector('canvas')
        return canvas.width === w && canvas.height === h
      },
      [shots[0].image.width, shots[0].image.height],
    )
    await page.keyboard.press('i')
    // Inspect what the compositor actually shows while paused. An export
    // could encode a valid PNG and still leave a blank viewport behind.
    const viewport = async () => {
      await page.keyboard.press('h')
      await page.locator('#hud').waitFor({ state: 'hidden' })
      await page.locator('#notice').waitFor({ state: 'hidden' })
      const png = await page.locator('canvas').screenshot({ scale: 'css' })
      await page.keyboard.press('i')
      return png
    }
    for (let j = 0; j < shots.length; j++) {
      const index = (first + j) % shots.length
      const shot = shots[index]
      const key = serial(i) + '-' + serial(index)
      const name = key + '.png'
      assert.equal(shot.png.name, name)
      const src = await readFile(join(root, name))
      assert.equal(digest(src), shot.png.sha256)
      if (j) await page.keyboard.press('b')
      await page
        .locator('#hud')
        .filter({ hasText: new RegExp('#' + shot.frame + '(?:\\s|$)') })
        .waitFor()
      const before = j === 0 ? await viewport() : undefined
      const png = await capture(join(out, name))
      assert.equal(await error.innerText(), '')
      const metrics = compare(src, png)
      const result = {
        archive,
        key,
        id: shot.id,
        frame: shot.frame,
        source: digest(src),
        player: digest(png),
        ...(before ? { visible: compare(before, await viewport()) } : {}),
        ...metrics,
      }
      results.push(result)
      console.log(key, shot.id, shot.frame, 'mean', metrics.mean, 'p99', metrics.p99, 'max', metrics.max)
    }
  })
  const linked = join(root, 'downloads', filename.replace('.json', '-linked.json'))
  const doc = JSON.parse(await readFile(linked, 'utf8'))
  const shot = shots[first]
  const id = doc.bookmarks[first].reference
  assert.ok(id && id !== shot.reference)
  const studio = ['--open=' + linked, '--gate']
  if (device.api === 'WebGL 2') studio.push('--webgl')
  await desktop(studio, async ({ app, page, size, capture }) => {
    const archive = await packagedHash(app)
    assert.equal(archive, results.at(-1).archive)
    page.setDefaultTimeout(90000)
    await size(1440, 960)
    await page.waitForFunction(
      (name) => document.title.endsWith(name) || !!document.querySelector('[role=alert]'),
      entry.name,
    )
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.locator('.loading').waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '지형 참고 사진', exact: true }).click()
    await page.getByLabel('사진과 연결한 시점').selectOption(shot.id)
    await page.waitForFunction((id) => {
      const img = document.querySelector('.guide-image img')
      return img?.dataset.serial === id && img.naturalWidth > 0 && img.complete
    }, id)
    await page.waitForFunction(
      ([width, height]) => {
        const c = document.querySelector('canvas')
        return c.width === width && c.height === height
      },
      [shot.image.width, shot.image.height],
    )
    const stem = serial(i) + '-linked'
    // Exercise a save as soon as the bookmark and guide have switched.
    // A compositor screenshot here would drain the earlier terrain draw.
    const png = await capture(join(out, stem + '.png'))
    await page.locator('.notice').waitFor({ state: 'hidden' })
    await page.screenshot({ path: join(out, stem + '-studio.png') })
    const source = await readFile(join(root, shot.png.name))
    const stats = compare(source, png)
    bindings.push({
      archive,
      key: stem,
      bookmark: shot.id,
      photo: id,
      source: digest(source),
      studio: digest(png),
      ...stats,
    })
    console.log(stem, shot.id, id, 'mean', stats.mean, 'p99', stats.p99, 'max', stats.max)
  })
}
assert.equal(new Set(results.map((r) => r.archive)).size, 1)
await writeFile(join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n')
await writeFile(join(out, 'bindings.json'), JSON.stringify(bindings, null, 2) + '\n')
console.log(results.length, 'packaged Player images checked')
