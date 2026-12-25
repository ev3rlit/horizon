// Capture the same files that are offered as downloads. A new window per
// document exercises the exact --open, --bookmark or --frame launch path.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { desktop, packagedHash } from '../../../tests/desktop.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'
import { hash, width, height, views } from '../scripts/sections/views.mjs'

const root = process.env.INPUT ?? 'artifacts'
const kit = process.env.KIT ?? 'artifacts/Everlight-Terrain'
const movie = process.env.MOTION ?? 'artifacts/motion'
const out = process.env.OUT ?? 'artifacts/sections'
await mkdir(out, { recursive: true })
process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
const shots = await views(root, kit, movie)
const report = { width, height, shots: [] }
assert.equal(shots.length, 24)
assert.equal(new Set(shots.map((s) => s.info.sha256)).size, shots.length)
const source = join(out, 'worlds')
await mkdir(source, { recursive: true })
for (const { source: doc, world, info } of shots) {
  const file = resolve(source, info.file)
  await writeFile(file, doc)
  const args = ['--player', '--open=' + file, info.flag, '--gate']
  if (process.env.GL === '1') args.push('--webgl')
  const target = join(out, info.id + '.png')
  await desktop(args, async ({ app, page, size, capture }) => {
    const archive = await packagedHash(app)
    report.archive ??= archive
    assert.equal(report.archive, archive)
    page.setDefaultTimeout(90000)
    await size(width, 720)
    await page.waitForFunction(
      (name) => document.title === 'Everlight Player · ' + name || !document.querySelector('#error').hidden,
      world.name,
    )
    assert.equal(await page.locator('#error').innerText(), '')
    await page.waitForFunction(
      ([w, h]) => {
        const c = document.querySelector('canvas')
        return c.width === w && c.height === h
      },
      [width, height],
    )
    await page.keyboard.press('i')
    const hud = page.locator('#hud').filter({ hasText: new RegExp('#' + info.frame + '(?:\\s|$)') })
    await hud.waitFor()
    const status = await hud.innerText()
    const png = await capture(target)
    const stats = measureRGB(png, png)
    assert.ok(stats.sigma > 12)
    assert.deepEqual([stats.width, stats.height], [width, height])
    assert.equal(hash(await readFile(file)), info.sha256)
    report.shots.push({ ...info, png: hash(png), sigma: stats.sigma, device: status.split('\n')[1] })
    await writeFile(join(out, 'desktop.json'), JSON.stringify(report, null, 2) + '\n')
    console.log(info.id, info.flag, info.frame, hash(png).slice(0, 12))
  })
}
assert.equal(report.shots.length, 24)
console.log('Captured all', report.shots.length, 'world files with', report.archive)
