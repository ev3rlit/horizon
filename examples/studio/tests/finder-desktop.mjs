// Load a generated bookmark with the regular desktop file protocol.
// Compare the same view in Studio, Player and the original capture host.
import { join, resolve } from 'node:path'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { parseWorld, cameraAt, fps } from 'everlight-engine/core'
import { sha, number, json, fingerprint } from '../scripts/sequence/store.mjs'
import { desktop, packagedHash } from '../../../tests/desktop.mjs'
import { packagedBookmark } from './packaged-bookmark.mjs'
import { compare } from '../../../tests/pixels.mjs'
import { places } from '../scripts/rail/notes.mjs'

const home = resolve(process.env.OUT ?? 'artifacts/finder')
const read = (path) => readFile(path, 'utf8').then(JSON.parse)
const { html, engine, views } = await read(join(home, 'results.json'))
const { samples, html: tested } = await read(join(home, 'checks.json'))
const locations = process.env.LOCATIONS ?? 'artifacts/locations'
assert.equal(engine, await fingerprint())
assert.equal(html, tested)
assert.equal(sha(await readFile(join(home, 'everlight-finder.ko.html'))), html)
process.env.EVERLIGHT_EXECUTABLE ??= (await read('artifacts/desktop.json')).binary
const result = { html, engine, checks: [] }
for (const item of samples) {
  if (item.reason === 'alternate') continue
  const path = join(home, 'downloads', item.name)
  const text = await readFile(path, 'utf8')
  assert.equal(sha(text), item.hash)
  const world = parseWorld(text)
  const stop = world.bookmarks[0]
  assert.equal(stop.id, 'finder')
  assert.equal(stop.reference, item.serial)
  const view = views.find((v) => v.key === item.key)
  assert.equal(stop.frame, view.frame)
  const [width, height] = view.size
  const dir = join(home, 'desktop', item.serial ?? 'local')
  await mkdir(dir, { recursive: true })
  let sequence, original
  if (view.type === 'vista') {
    const { device } = await read(join(locations, 'results.json'))
    sequence = { settings: { width, height }, host: { device } }
    original = await readFile(join(locations, view.key.slice(1) + '.png'))
  } else {
    const folder =
      view.type === 'flight'
        ? join(process.env.PILOTS ?? 'artifacts/pilots', 'detail-actual')
        : join(process.env.RAIL_PILOTS ?? 'artifacts/rail-pilot', Object.keys(places)[view.world - 3])
    assert.deepEqual(view.pose, cameraAt(world.camera, view.frame / fps))
    sequence = await read(join(folder, 'results.json'))
    original = await readFile(join(folder, 'frames', number(view.frame) + '.png'))
  }
  assert.equal(sha(original), view.png)
  const report = {
    file: item.name,
    hash: item.hash,
    photo: item.serial ?? null,
    key: view.key,
    checks: [],
  }
  await packagedBookmark({ world, path, sequence, stop, original, dir, report })
  result.archive ??= report.archive
  assert.equal(result.archive, report.archive)
  const args = ['--open=' + path, '--gate', '--bookmark=finder']
  if (sequence.host.device.api === 'WebGL 2') args.push('--webgl')
  await desktop(args, async ({ app, page, size, capture }) => {
    assert.equal(await packagedHash(app), result.archive)
    page.setDefaultTimeout(90000)
    await size(width, height + 314)
    await page.waitForFunction(
      (name) => document.title.endsWith(name) || !!document.querySelector('[role=alert]'),
      world.name,
    )
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.locator('.loading').waitFor({ state: 'hidden' })
    await page.waitForFunction(
      ({ frame, width, height }) => {
        const canvas = document.querySelector('canvas')
        return (
          canvas?.width === width &&
          canvas.height === height &&
          Number(document.querySelector('#frame-number')?.value) === frame
        )
      },
      { frame: view.frame, width, height },
    )
    if (item.serial) {
      await page.getByRole('button', { name: '지형 참고 사진', exact: true }).click()
      await page.waitForFunction((serial) => {
        const img = document.querySelector('.guide-image img')
        return img?.dataset.serial === serial && img.naturalWidth > 0 && img.complete
      }, item.serial)
    }
    const studio = await capture(join(dir, 'studio.png'))
    const player = await readFile(join(dir, number(stop.frame) + '.png'))
    report.studio = sha(studio)
    report.originalToStudio = compare(original, studio)
    report.playerToStudio = compare(player, studio)
    await page.locator('.notice').waitFor({ state: 'hidden' })
    await page.screenshot({ path: join(dir, 'guide.png') })
    console.log(item.name, report.originalToStudio.max, report.playerToStudio.max)
  })
  assert.equal(sha(await readFile(path)), item.hash)
  result.checks.push(report)
}
assert.ok(result.checks.length >= 2)
await writeFile(join(home, 'desktop.json'), json(result))
