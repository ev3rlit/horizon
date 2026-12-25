// Reopen an exported document in both packaged hosts, including the selected
// field-guide source when present. Compare the ordinary Shift+P downloads.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { parseWorld, surveyCamera } from 'everlight-engine/core'
import { compileExample } from '../../compile.mjs'
import { desktop, packagedHash } from '../../../tests/desktop.mjs'
import { compare } from '../../../tests/pixels.mjs'

const doc = resolve(process.argv[2] ?? 'docs/references/worlds/dune.json')
const path = resolve(process.env.OUT ?? 'artifacts/visit')
await mkdir(path, { recursive: true })
const raw = await readFile(doc)
const sha = (v) => createHash('sha256').update(v).digest('hex')
const world = parseWorld(raw.toString())
const { terrain, rocks, plants } = await compileExample(world)
const sight = surveyCamera(world, terrain)
assert.ok(!sight.outside && !sight.submerged && !sight.noDirection && sight.minimum.meters > 0.8)
const proof = {
  source: sha(raw),
  sight,
  rocks: rocks.length,
  plants: plants.length,
  terrain: (terrain.surround ?? terrain).indices.length / 3,
  views: [],
}
process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json')).binary
const stops =
  process.argv.length > 3 ? process.argv.slice(3) : [world.bookmarks[0].id, world.bookmarks.at(-1).id]
for (const id of stops) {
  const mark = world.bookmarks?.find((m) => m.id === id)
  assert.ok(mark)
  const selected = { id, frame: mark.frame, reference: mark.reference }
  const frames = []
  for (const host of ['player', 'studio']) {
    const args = ['--open=' + doc, '--bookmark=' + id, '--gate']
    if (host === 'player') args.unshift('--player')
    if (process.env.GL === '1') args.push('--webgl')
    await desktop(args, async ({ app, page, capture, size }) => {
      const archive = await packagedHash(app)
      proof.archive ??= archive
      assert.equal(archive, proof.archive)
      page.setDefaultTimeout(90000)
      await size(1152, 750)
      await page.waitForFunction(
        (name) =>
          document.title.endsWith(name) ||
          !!document.querySelector('[role=alert]:not([hidden])')?.textContent,
        world.name,
      )
      assert.equal(await page.getByRole('alert').count(), 0)
      if (host === 'studio') {
        await page.locator('.loading').waitFor({ state: 'hidden' })
        await page.waitForFunction(
          (f) => Number(document.querySelector('#frame-number')?.value) === f,
          mark.frame,
        )
        if (mark.reference) {
          await page.getByRole('button', { name: '지형 참고 사진', exact: true }).click()
          if (mark.reference !== world.bookmarks.find((b) => b.reference)?.reference)
            await page.getByRole('combobox', { name: '사진과 연결한 시점' }).selectOption(mark.id)
          await page.waitForFunction((serial) => {
            const photo = document.querySelector('.guide-image img')
            return photo?.dataset.serial === serial && photo.complete && photo.naturalWidth > 0
          }, mark.reference)
        }
      } else {
        await page.keyboard.press('i')
        await page
          .locator('#hud')
          .filter({ hasText: new RegExp('#' + mark.frame + '(?:\\s|$)') })
          .waitFor()
      }
      const png = await capture(join(path, id + '-' + host + '.png'), true)
      frames.push(png)
      selected[host] = sha(png)
      if (host === 'studio') {
        await page.locator('.notice').waitFor({ state: 'hidden' })
        await page.screenshot({ path: join(path, id + '-guide.png') })
      }
      console.log(id, host, selected[host].slice(0, 16))
    })
  }
  selected.difference = compare(...frames)
  assert.deepEqual([selected.difference.width, selected.difference.height], [2592, 1080])
  proof.views.push(selected)
}
assert.equal(sha(await readFile(doc)), proof.source)
await writeFile(join(path, 'checks.json'), JSON.stringify(proof, null, 2) + '\n')
