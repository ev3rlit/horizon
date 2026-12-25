// Hold terrain, frame, lens, colour and weather fixed. Change only the
// direction of the sun in Studio using the first suggestion from the CPU.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { parseWorld, surveyCamera } from 'everlight-engine/core'
import { compileExample } from '../../compile.mjs'
import { lightMeter, suggest, transect } from '../../cloud-light.mjs'
import { desktop, packagedHash, shortcut } from '../../../tests/desktop.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

const out = resolve(process.env.OUT ?? 'artifacts/light-desktop')
const original = resolve('docs/references/worlds/cloudbreak.json')
const saved = join(out, 'cloudbreak-side.json')
const high = process.argv.includes('--reference')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const input = await readFile(original)
const world = parseWorld(input.toString())
const { terrain, noise } = await compileExample(world)
const sight = surveyCamera(world, terrain)
assert.ok(!sight.outside && !sight.submerged && !sight.noDirection && sight.minimum.meters > 0.8)
const mark = world.bookmarks[0]
assert.equal(mark.frame, 0)
const points = transect(world, terrain, mark)
const [initial, side] = suggest(world, mark, points, lightMeter(noise))
assert.ok(side, '이 조명 실습에는 방향 후보가 필요합니다.')
const output = structuredClone(world)
Object.assign(output.environment, { azimuth: side.azimuth, elevation: side.elevation })
assert.notDeepEqual(output, world)
const flags = ['--gate', '--bookmark=' + mark.id, ...(process.env.GL === '1' ? ['--webgl'] : [])]
if (!process.env.EVERLIGHT_EXECUTABLE)
  process.env.EVERLIGHT_EXECUTABLE = JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
await mkdir(out, { recursive: true })
const result = { frame: mark.frame, reference: mark.reference, sight, initial, side, files: [] }
console.log(initial, side)
const ready = () => {
  const c = document.querySelector('canvas')
  return c?.width === 1152 && c.height === 480
}
const frames = await desktop(['--open=' + original, ...flags], async ({ page, app, capture, size }) => {
  result.archive = await packagedHash(app)
  page.setDefaultTimeout(90000)
  await size(1152, 750)
  await page.waitForFunction(
    (name) => document.title.endsWith(name) || !!document.querySelector('[role=alert]'),
    world.name,
  )
  assert.equal(await page.getByRole('alert').count(), 0)
  await page.locator('.loading').waitFor({ state: 'hidden' })
  await page.waitForFunction(ready)
  const before = await capture(join(out, 'cloudbreak.png'), high)
  console.log('Studio original', sha(before))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const slider = (name) => page.getByRole('slider', { name, exact: true })
  await button('속성 (I)').click()
  await button('환경').click()
  await slider('태양 고도').fill(String(side.elevation))
  await slider('방위각').fill(String(side.azimuth))
  await page.locator('canvas').first().focus()
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  }, saved)
  await page.keyboard.press(shortcut + 's')
  await page.getByText('월드 저장 완료').waitFor()
  assert.deepEqual(parseWorld(await readFile(saved, 'utf8')), output)
  await page.keyboard.press('i')
  await page.waitForFunction(ready)
  const after = await capture(join(out, 'cloudbreak-side.png'), high)
  console.log('Studio edited', sha(after))
  result.delta = measureRGB(before, after)
  assert.ok(result.delta.mean > 2)
  assert.equal(await page.getByRole('alert').count(), 0)
  return [before, after]
})
assert.equal(sha(await readFile(original)), sha(input))
for (const [i, name] of ['cloudbreak', 'cloudbreak-side'].entries()) {
  const file = [original, saved][i]
  await desktop(['--player', '--open=' + file, ...flags], async ({ app, page, capture, size }) => {
    assert.equal(await packagedHash(app), result.archive)
    page.setDefaultTimeout(90000)
    await size(1152, 720)
    await page.waitForFunction(
      (name) => document.title === 'Everlight Player · ' + name || !document.querySelector('#error').hidden,
      world.name,
    )
    assert.equal(await page.locator('#error').innerText(), '')
    await page.waitForFunction(ready)
    const player = await capture(join(out, name + '-player.png'), high)
    const difference = compare(frames[i], player)
    assert.deepEqual([difference.width, difference.height], high ? [2592, 1080] : [1152, 480])
    result.files.push({
      name,
      world: sha(await readFile(file)),
      studio: sha(frames[i]),
      player: sha(player),
      difference,
    })
    console.log(name, difference)
  })
}
await writeFile(join(out, 'results.json'), JSON.stringify(result, null, 2) + '\n')
console.log('Controlled sun direction change', result.delta)
