// Validate the exact JSON a user saved in the offline tool. Both processes
// open the same unmodified file through the ordinary desktop file protocol.
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseWorld } from 'astra-engine/core'
import { sha, json, fingerprint } from '../scripts/sequence/store.mjs'
import { desktop, packagedHash } from './desktop.mjs'
import { compare } from './pixels.mjs'
const home = resolve(process.env.OUT ?? 'artifacts/ridge')
const read = async (path) => JSON.parse(await readFile(join(home, path)))
const { guides, engine, html } = await read('results.json')
assert.equal(engine, await fingerprint())
const tested = await read('checks.json')
assert.equal(tested.html, html)
assert.equal(sha(await readFile(join(home, 'astra-ridge.ko.html'))), html)
process.env.ASTRA_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json')).binary
const report = { engine, html, views: [] }
for (const g of [...guides, { ref: 'local' }]) {
  const { ref } = g
  const file = join(home, 'downloads', ref + '.json')
  const bytes = await readFile(file)
  assert.equal(sha(bytes), tested.samples.find((s) => s.tag === ref).sha)
  const doc = parseWorld(bytes.toString('utf8'))
  const stop = doc.bookmarks[0]
  const dir = join(home, 'desktop', ref)
  await mkdir(dir, { recursive: true })
  assert.equal(stop.id, 'ridge')
  assert.equal(stop.reference, ref === 'local' ? undefined : ref)
  const row = { ref, source: sha(bytes), stop }
  const images = []
  for (const player of [true, false]) {
    const args = ['--open=' + file, '--gate', '--bookmark=ridge']
    if (player) args.unshift('--player')
    if (process.env.GL === '1') args.push('--webgl')
    const kind = player ? 'player' : 'studio'
    await desktop(args, async ({ app, page, size, capture }) => {
      const archive = await packagedHash(app)
      report.archive ??= archive
      assert.equal(archive, report.archive)
      page.setDefaultTimeout(90000)
      await size(1440, player ? 700 : 914)
      await page.waitForFunction(
        ({ name, player }) =>
          document.title === (player ? 'Astra Player · ' : 'Astra Studio · ') + name ||
          document.title.endsWith(name) ||
          !!document.querySelector('[role=alert]') ||
          document.querySelector('#error')?.hidden === false,
        { name: doc.name, player },
      )
      await page.waitForFunction(() => {
        const c = document.querySelector('canvas')
        return c?.width === 1440 && c.height === 600
      })
      if (player) {
        assert.equal(await page.locator('#error').innerText(), '')
        await page.keyboard.press('i')
        await page
          .locator('#hud')
          .filter({ hasText: new RegExp('#' + stop.frame + '(?:\\s|$)') })
          .waitFor()
      } else {
        assert.equal(await page.getByRole('alert').count(), 0)
        await page.locator('.loading').waitFor({ state: 'hidden' })
        await page.waitForFunction(
          (f) => Number(document.querySelector('#frame-number')?.value) === f,
          stop.frame,
        )
        if (stop.reference) {
          await page.getByRole('button', { name: '지형 참고 사진', exact: true }).click()
          await page.waitForFunction((serial) => {
            const img = document.querySelector('.guide-image img')
            return img?.dataset.serial === serial && img.naturalWidth > 0 && img.complete
          }, stop.reference)
        }
      }
      const pixels = await capture(join(dir, kind + '.png'), true)
      images.push(pixels)
      row[kind] = sha(pixels)
      if (!player) {
        await page.locator('.notice').waitFor({ state: 'hidden' })
        await page.screenshot({ path: join(dir, 'guide.png') })
      }
      console.log(ref, kind, row[kind].slice(0, 16))
    })
  }
  row.delta = compare(...images)
  assert.deepEqual([row.delta.width, row.delta.height], [2592, 1080])
  assert.equal(sha(await readFile(file)), row.source)
  report.views.push(row)
  await writeFile(join(home, 'desktop.json'), json(report))
}
