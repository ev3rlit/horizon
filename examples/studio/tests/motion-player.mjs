// Compare each saved view to the corresponding original PNG, before H.264.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { desktop, packagedHash } from '../../../tests/desktop.mjs'
import { compare } from '../../../tests/pixels.mjs'
import { hash } from '../scripts/motion/tracks.mjs'

const input = resolve(process.env.INPUT ?? 'artifacts')
const out = resolve(process.env.OUT ?? 'artifacts/motion')
const read = (path) => readFile(path, 'utf8').then(JSON.parse)
const { downloads } = await read(join(out, 'checks.json'))
const { shots, device, width, height } = await read(join(input, 'terrain-reel/results.json'))
const dir = join(out, 'player')
await mkdir(dir, { recursive: true })
process.env.EVERLIGHT_EXECUTABLE ??= (await read('artifacts/desktop.json')).binary
assert.equal(shots.length, downloads.length)
const report = []
let count = 0
for (const [i, { id, file, frame, bookmark, sha256 }] of downloads.entries()) {
  const shot = shots[i]
  assert.match(id, /^[0-9a-z-]+$/)
  assert.equal(id, shot.id)
  assert.equal(frame, shot.last)
  assert.match(bookmark, new RegExp('^motion-' + frame + '(?:-[0-9]+)?$'))
  assert.equal(file, 'Everlight-' + id + '-' + String(frame).padStart(3, '0') + '.json')
  const path = join(out, 'downloads', file)
  assert.equal(hash(await readFile(path)), sha256)
  count += shot.last - shot.first + 1
  const name = String(count - 1).padStart(4, '0') + '.png'
  const raw = await readFile(join(input, 'terrain-reel', name))
  const args = ['--player', '--open=' + path, '--bookmark=' + bookmark, '--gate']
  if (device.api === 'WebGL 2') args.push('--webgl')
  await desktop(args, async ({ app, page, size, capture }) => {
    const archive = await packagedHash(app)
    if (report.length) assert.equal(archive, report[0].archive)
    page.setDefaultTimeout(90000)
    await size(width, height + 100)
    await page.waitForFunction(
      () => document.title.startsWith('Everlight Player · ') || !document.querySelector('#error').hidden,
    )
    assert.equal(await page.locator('#error').innerText(), '')
    await page.keyboard.press('i')
    await page
      .locator('#hud')
      .filter({ hasText: new RegExp('#' + frame + '(?:\\s|$)') })
      .waitFor()
    await page.waitForFunction(
      ([w, h]) => {
        const c = document.querySelector('canvas')
        return c.width === w && c.height === h
      },
      [width, height],
    )
    const image = await capture(join(dir, name))
    const delta = compare(raw, image)
    report.push({ id, frame, file, archive, raw: hash(raw), player: hash(image), ...delta })
    console.log(file, '#' + frame, 'Player Δ', delta.mean)
  })
}
await writeFile(join(dir, 'results.json'), JSON.stringify(report, null, 2) + '\n')
