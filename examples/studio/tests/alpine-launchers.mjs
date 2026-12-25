import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { desktop, packagedHash } from '../../../tests/desktop.mjs'
import { createHash } from 'node:crypto'

const meta = JSON.parse(await readFile('artifacts/desktop.json', 'utf8'))
assert.equal(meta.platform, 'darwin')
const out = resolve(process.env.OUT ?? 'artifacts/alpine-launchers')
await mkdir(out, { recursive: true })
const root = process.env.APP_FOLDER ?? resolve(meta.binary, '../../../..')
const expected = createHash('sha256')
  .update(await readFile(meta.archive))
  .digest('hex')
const shots = {}
for (const [title, key] of [
  ['Jungfrau', '07-jungfrau'],
  ['Romsdalen', '08-romsdalen'],
  ['Underleaf', '07-jungfrau'],
]) {
  process.env.EVERLIGHT_EXECUTABLE = join(root, title + '.command')
  const w = JSON.parse(await readFile('examples/studio/worlds/' + key + '.json', 'utf8'))
  shots[title] = await desktop([], async ({ app, page, size, capture }) => {
    await size(1152, 590)
    await page.waitForFunction((n) => document.title === 'Everlight Player · ' + n, w.name)
    await page.waitForFunction(() => document.querySelector('canvas').width === 1152)
    await page.keyboard.press('i')
    const hud = page.locator('#hud')
    await hud.filter({ hasText: '식생 · 월드 원본' }).waitFor()
    const params = await page.evaluate(() => Object.fromEntries(new URLSearchParams(location.search)))
    assert.equal(params.world, key + '.json')
    assert.ok('gate' in params)
    assert.equal(params.bookmark, title === 'Underleaf' ? 'cushion' : undefined)
    if (params.bookmark) assert.ok((await hud.innerText()).includes('#0'))
    const sha256 = await packagedHash(app)
    assert.equal(sha256, expected)
    const bytes = await capture(join(out, title + '.png'))
    const width = bytes.readUInt32BE(16),
      height = bytes.readUInt32BE(20)
    assert.deepEqual([width, height], [1152, 480])
    return { params, sha256, width, height }
  })
  console.log('PASS', title, shots[title].params)
}
await writeFile(join(out, 'launchers.json'), JSON.stringify(shots, null, 2) + '\n')
