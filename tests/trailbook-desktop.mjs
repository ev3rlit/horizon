// Inspect exported JSON files with the desktop executable, independently
// of the browser used to create the book. The four views cover both hosts,
// two directions along the path, and all three resolution choices.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { desktop, packagedHash } from './desktop.mjs'
import { compare } from './pixels.mjs'

const dir = resolve(process.env.OUT ?? 'artifacts/trailbook')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const report = await json(join(dir, 'results.json'))
const page = await json(join(dir, 'page.json'))
const out = join(dir, 'desktop')
await mkdir(out, { recursive: true })
process.env.ASTRA_EXECUTABLE ??= (await json('artifacts/desktop.json')).binary
const result = []
for (const [id, mark, percent, host] of [
  ['06-skye', 'trail-8', 50, 'studio'],
  ['07-wadi-rum', 'return-8', 50, 'player'],
  ['07-wadi-rum', 'gate', 75, 'studio'],
  ['06-skye', 'pass', 100, 'player'],
]) {
  const stem = id + '-' + mark + '-' + percent
  const document = join(dir, 'worlds', stem + '.json')
  const w = await json(document)
  const proof = page.trials.find((v) => v.name === stem + '.json')
  assert.equal(proof.world, hash(await readFile(document)))
  const original = await readFile(join(dir, 'frames', stem + '.png'))
  assert.equal(hash(original), proof.image)
  const player = host === 'player'
  const args = ['--open=' + document, '--bookmark=' + mark, '--gate', ...(player ? ['--player'] : [])]
  if (report.device.api === 'WebGL 2') args.push('--webgl')
  const row = await desktop(args, async ({ page, app, size, capture }) => {
    page.setDefaultTimeout(90000)
    const asar = await packagedHash(app)
    await size(report.size.width, report.size.height + 180)
    if (player) {
      await page.waitForFunction(
        (n) => document.title.endsWith(n) || !document.querySelector('#error')?.hidden,
        w.name,
      )
      assert.equal(await page.locator('#error').innerText(), '')
    } else {
      await page
        .getByRole('button', { name: '월드 선택', exact: true })
        .filter({ hasText: w.name })
        .waitFor()
      await page.locator('.loading').waitFor({ state: 'hidden' })
      assert.equal(await page.getByRole('alert').count(), 0)
    }
    await page.waitForFunction(
      ([width, height]) => {
        const image = document.querySelector('canvas')
        return image?.width === width && image?.height === height
      },
      [(report.size.width * percent) / 100, (report.size.height * percent) / 100],
    )
    const bytes = await capture(join(out, stem + '.png'))
    return {
      host,
      asar,
      name: proof.name,
      frame: proof.frame,
      world: proof.world,
      original: proof.image,
      capture: hash(bytes),
      delta: compare(original, bytes),
    }
  })
  result.push(row)
  console.log(host, stem, row.delta)
}
assert.equal(new Set(result.map((r) => r.asar)).size, 1)
await writeFile(join(out, 'results.json'), JSON.stringify(result, null, 2) + '\n')
