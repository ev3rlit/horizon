// Open the downloaded documents directly in both hosts. Match the angle
// chosen in the spherical viewer to a fresh native 3D draw at that pose.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { parseWorld } from 'everlight-engine/core'
import { desktop } from '../../../tests/desktop.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

const out = resolve(process.env.OUT ?? 'artifacts/panorama')
const dest = join(out, 'desktop')
const read = (path) => readFile(join(out, path), 'utf8').then(JSON.parse)
const hash = (b) => createHash('sha256').update(b).digest('hex')
const { report } = await read('checks.json')
const { device } = await read('results.json')
process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
await mkdir(dest, { recursive: true })
const results = []
for (const { number, file, id, frame, sha256, preview } of report) {
  assert.match(number, /^\d\d$/)
  assert.equal(file, 'Everlight-panorama-' + number + '.json')
  const path = join(out, 'downloads', file)
  const source = await readFile(path)
  const photo = await readFile(join(out, 'downloads', number + '-rotated.png'))
  assert.equal(hash(source), sha256)
  assert.equal(hash(photo), preview)
  const doc = parseWorld(source.toString('utf8'))
  const mark = doc.bookmarks.at(-1)
  assert.equal(mark.id, id)
  assert.equal(mark.frame, frame)
  const args = ['--open=' + path, '--bookmark=' + id, '--gate']
  if (device.api === 'WebGL 2') args.push('--webgl')
  const shot = async (player) =>
    desktop(player ? ['--player', ...args] : args, async ({ page, size, capture }) => {
      const name = number + (player ? '-player' : '-studio')
      page.setDefaultTimeout(90000)
      await size(1440, player ? 800 : 960)
      if (player) {
        await page.waitForFunction(
          (name) =>
            document.title === 'Everlight Player · ' + name || !document.querySelector('#error').hidden,
          doc.name,
        )
        assert.equal(await page.locator('#error').innerText(), '')
        await page.keyboard.press('i')
        await page
          .locator('#hud')
          .filter({ hasText: new RegExp('#' + frame + '(\\s|$)') })
          .waitFor()
      } else {
        await page.waitForFunction(
          (name) => document.title.endsWith(name) || document.querySelector('[role=alert]'),
          doc.name,
        )
        assert.equal(await page.getByRole('alert').count(), 0)
        await page.locator('.loading').waitFor({ state: 'hidden' })
        await page.waitForFunction(
          (f) => document.querySelector('#frame-number')?.value === String(f),
          frame,
        )
        await page.getByText('자유 카메라').first().waitFor()
      }
      await page.waitForFunction((resolution) => {
        const c = document.querySelector('canvas')
        return c.width === Math.round(1440 * resolution) && c.height === Math.round(600 * resolution)
      }, doc.render.resolution)
      const image = await capture(join(dest, name + '.png'))
      await page.locator(player ? '#notice' : '.notice').waitFor({ state: 'hidden' })
      await page.screenshot({ path: join(dest, name + '-window.png') })
      return image
    })
  const player = await shot(true),
    studio = await shot(false)
  const repeated = compare(player, studio)
  const rotated = doc.render.resolution === 1 ? measureRGB(player, photo) : undefined
  results.push({
    number,
    world: doc.name,
    mark,
    player: hash(player),
    studio: hash(studio),
    repeated,
    rotated,
  })
  console.log(file, id, frame, 'Studio / Player', repeated.mean, 'preview Δ', rotated?.mean.toFixed(3))
}
assert.ok(results.length > 0)
await writeFile(join(dest, 'results.json'), JSON.stringify(results, null, 2) + '\n')
