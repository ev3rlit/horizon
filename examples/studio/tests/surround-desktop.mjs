// Start on an external view. Add the surround and move the cloud deck
// through Studio controls, save, then inspect the same image in Player.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { parseWorld, serializeWorld } from 'everlight-engine/core'
import { compare, measureRGB } from '../../../tests/pixels.mjs'
import { desktop, packagedHash, shortcut } from '../../../tests/desktop.mjs'
import { sha, json } from '../scripts/sequence/store.mjs'
const input = process.env.INPUT ?? 'artifacts/surround'
const out = resolve(process.env.OUT ?? join(input, 'desktop'))
const expected = JSON.parse(await readFile(join(input, 'results.json'), 'utf8'))
const { width, height } = expected
await mkdir(out, { recursive: true })
process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
const flags = ['--gate', '--bookmark=outer']
if (expected.device.api === 'WebGL 2') flags.push('--webgl')
const report = { width, height, views: [] }
for (const { id, on, centre, surround } of expected.results) {
  const base = await readFile(join(input, id + '.json'), 'utf8')
  assert.equal(sha(base), on)
  const world = parseWorld(base)
  const level = world.environment.cloudBase
  const src = parseWorld(base)
  delete src.environment.cloudBase
  delete src.terrain.elevation.surround
  const original = join(out, id + '-start.json')
  const saved = join(out, id + '-saved.json')
  const png = (label) => join(out, id + '-' + label + '.png')
  await writeFile(original, serializeWorld(src))
  await rm(saved, { force: true })
  const view = { id, on }
  const ready = async (page) => {
    page.setDefaultTimeout(120000)
    await page.waitForFunction(
      (name) => document.title.endsWith(name) || !!document.querySelector('[role=alert]:not([hidden])'),
      world.name,
    )
    await page.locator('.loading').waitFor({ state: 'hidden' })
    assert.ok((await page.title()).endsWith(world.name))
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.waitForFunction(
      ([w, h]) => {
        const c = document.querySelector('#surface canvas') ?? document.querySelector('canvas')
        return c?.width === w && c.height === h
      },
      [width, height],
    )
  }
  const check = async (app) => {
    const value = await packagedHash(app)
    report.archive ??= value
    assert.equal(value, report.archive)
  }
  const gold = await readFile(join(input, id + '-surround.png'))
  const short = await readFile(join(input, id + '-centre.png'))
  assert.equal(sha(gold), surround.sha)
  assert.equal(sha(short), centre.sha)
  let studio
  await desktop(['--open=' + original, ...flags], async ({ app, page, size, capture }) => {
    await check(app)
    await size(width, 870)
    await ready(page)
    const initial = await capture(png('initial'))
    const action = (name) => page.getByRole('button', { name, exact: true })
    await action('속성 (I)').click()
    await action('환경').click()
    const slider = page.getByRole('slider', { name: '구름 밑면 높이', exact: true })
    assert.equal(await slider.inputValue(), '880')
    await slider.fill(String(level))
    await page.waitForFunction(
      (level) => Number(document.querySelector('input[aria-label="구름 밑면 높이"]').value) === level,
      level,
    )
    await page.locator('.notice').waitFor({ state: 'hidden' })
    await page.screenshot({ path: png('cloud') })
    await action('속성 닫기').click()
    await ready(page)
    const raised = await capture(png('raised'))
    view.cloud = measureRGB(initial, raised)
    view.centre = compare(short, raised)
    assert.ok(view.cloud.max >= 8)
    await action('속성 (I)').click()
    await action('생성').click()
    const wide = page.getByRole('checkbox', { name: '원경 확장', exact: true })
    assert.equal(await wide.isChecked(), false)
    await wide.check()
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    }, saved)
    await page.locator('#surface > canvas').focus()
    await page.keyboard.press(shortcut + 's')
    await page.getByText('월드 저장 완료').waitFor()
    const text = await readFile(saved, 'utf8')
    assert.deepEqual(parseWorld(text), world)
    assert.equal(sha(text), on)
    await page.locator('.notice').waitFor({ state: 'hidden' })
    await wide.scrollIntoViewIfNeeded()
    await page.mouse.move(1, 1)
    await page.screenshot({ path: png('panel') })
    await action('속성 닫기').click()
    await ready(page)
    studio = await capture(png('studio'))
    view.edit = compare(gold, studio)
    view.studio = sha(studio)
  })
  await desktop(['--player', '--open=' + saved, ...flags], async ({ app, page, size, capture }) => {
    await check(app)
    await size(width, 720)
    await ready(page)
    const photo = await capture(png('player'))
    view.player = sha(photo)
    view.replay = compare(studio, photo)
    view.reload = compare(gold, photo)
  })
  console.log(
    id,
    'cloud',
    view.cloud.mean,
    'edit',
    view.edit.max,
    'replay',
    view.replay.max,
    view.player,
  )
  report.views.push(view)
  await writeFile(join(out, 'results.json'), json(report))
}
