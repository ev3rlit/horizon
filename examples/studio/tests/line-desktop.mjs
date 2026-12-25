// Reconstruct the selected flight entirely through the Studio map. Compare
// the exported file and pixels with a separate Player and sequence host.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { lineFromTrack, parseWorld, serializeWorld } from 'everlight-engine/core'
import { sha, json, number } from '../scripts/sequence/store.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'
import { desktop, packagedHash, shortcut } from '../../../tests/desktop.mjs'

const dir = resolve(process.env.OUT ?? 'artifacts/crossing/line-desktop')
const reference = process.env.INPUT ?? 'artifacts/pilots/detail-actual'
const file = await readFile('docs/references/worlds/crossing-detail.json', 'utf8')
const goal = parseWorld(file)
const { frame, id } = goal.bookmarks.find((b) => b.id === 'crown')
const source = structuredClone(goal)
const field = source.terrain.elevation
assert.deepEqual(lineFromTrack(source.camera), field.detailLine)
delete field.detailLine
const start = join(dir, '지점만.json'),
  end = join(dir, '정밀 구간.json')
await mkdir(dir, { recursive: true })
await rm(end, { force: true })
await writeFile(start, serializeWorld(source))
const report = { before: sha(await readFile(start)), world: sha(file), frame }
const pilot = JSON.parse(await readFile(join(reference, 'results.json'), 'utf8'))
assert.equal(pilot.world, report.world)
const { width, height } = pilot.settings
process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
const flags = ['--bookmark=' + id, '--gate']
if (pilot.host.device.api === 'WebGL 2') flags.push('--webgl')
const canvas = ([w, h]) => {
  const c = document.querySelector('canvas')
  return c?.width === w && c.height === h
}
const png = (name) => join(dir, name + '.png')
let studio
await desktop(['--open=' + start, ...flags], async ({ app, page, size, capture }) => {
  report.archive = await packagedHash(app)
  page.setDefaultTimeout(90000)
  await size(width, 910)
  await page.waitForFunction(
    (name) => document.title.endsWith(name) || !!document.querySelector('[role=alert]'),
    source.name,
  )
  assert.equal(await page.getByRole('alert').count(), 0)
  await page.locator('.loading').waitFor({ state: 'hidden' })
  await page.waitForFunction(canvas, [width, height])
  const button = (name) => page.getByRole('button', { name, exact: true })
  const key = async (k) => {
    await page.locator('#surface > canvas').focus()
    await page.keyboard.press(k)
  }
  const checkFrame = async () =>
    assert.equal(Number(await page.locator('#frame-number').inputValue()), frame)
  await checkFrame()
  const before = await capture(png('points'))
  await key('m')
  const line = page.locator('g.map-line')
  const controls = page.locator('.terrain-map')
  const radius = controls.getByRole('combobox', { name: '기준 거리', exact: true })
  const ready = async (expected) => {
    await page.waitForFunction((value) => {
      const panel = document.querySelector('.terrain-map')
      return (
        panel &&
        !panel.querySelector('.map-square')?.disabled &&
        (panel.querySelector('.map-radius select')?.value ?? '') === value
      )
    }, expected)
    assert.equal(await line.count(), expected ? 1 : 0)
    assert.equal(await page.getByRole('alert').count(), 0)
    await checkFrame()
  }
  await ready('')
  const add = button('경로 양 끝 연결')
  await add.click()
  await ready('256')
  console.log('Added segment', id, frame)
  const first = await capture(png('line'))
  report.delta = measureRGB(before, first)
  assert.ok(report.delta.max > 5)
  assert.equal(await radius.inputValue({ timeout: 5000 }), '256')
  await radius.selectOption('512')
  await ready('512')
  await key(shortcut + 'z')
  await ready('256')
  await key(shortcut + 'Shift+z')
  await ready('512')
  console.log('Edited radius, undo and redo restored', await radius.inputValue())
  await button('정밀 구간 해제').click()
  await ready('')
  report.reverted = compare(before, await capture(png('cleared')))
  await add.click()
  await ready('256')
  const points = await line.locator('polyline').last().getAttribute('points')
  const screen = points.split(' ').map((v) => v.split(',').map(Number))
  const path = goal.terrain.elevation.detailLine
  for (const [i, p] of [path.from, path.to].entries()) {
    for (let k = 0; k < 2; k++)
      assert.ok(Math.abs(screen[i][k] - ((p[k] + 16000) * 384) / 32000) < 0.001)
  }
  report.overlay = screen
  await controls.locator('.map-radius').scrollIntoViewIfNeeded()
  await page.mouse.move(1, 1)
  await page.locator('.notice').waitFor({ state: 'hidden' })
  await page.screenshot({ path: png('studio-map') })
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  }, end)
  await key(shortcut + 's')
  await page.getByText('월드 저장 완료').waitFor()
  const saved = await readFile(end, 'utf8')
  assert.deepEqual(parseWorld(saved), goal)
  assert.equal(sha(saved), report.world)
  studio = await capture(png('studio'))
  report.studio = sha(studio)
  report.repeated = compare(first, studio)
  console.log('Reconstructed', report.world, report.studio)
})
await desktop(['--player', '--open=' + end, ...flags], async ({ app, page, size, capture }) => {
  assert.equal(await packagedHash(app), report.archive)
  page.setDefaultTimeout(90000)
  await size(width, 720)
  await page.waitForFunction(
    (name) => document.title === 'Everlight Player · ' + name || !document.querySelector('#error').hidden,
    goal.name,
  )
  assert.equal(await page.locator('#error').innerText(), '')
  await page.waitForFunction(canvas, [width, height])
  await page.keyboard.press('i')
  await page
    .locator('#hud')
    .filter({ hasText: new RegExp('#' + frame + '(?:\\s|$)') })
    .waitFor()
  const other = await capture(png('player'))
  report.player = sha(other)
  report.pair = compare(studio, other)
})
const independent = await readFile(join(reference, 'frames', number(frame) + '.png'))
report.sequence = sha(independent)
report.third = compare(studio, independent)
await writeFile(join(dir, 'results.json'), json(report))
console.log(report)
