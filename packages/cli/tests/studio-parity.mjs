// Optional integration check. Compare independent Studio and CLI serializations.
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sourceParity } from './studio-locations.mjs'
import { studioHost } from './studio-host.mjs'
import { cli, root } from './process.ts'

const base = join(root, 'artifacts/cli')
await mkdir(base, { recursive: true })
const dir = await mkdtemp(join(base, 'studio-'))
const file = join(dir, 'cli.json')
const source = join(root, 'examples/studio/worlds/01-boreal.json')
const original = await readFile(source, 'utf8')
await copyFile(source, file)
const edit = ['feature', 'east-guard', 'height', '510m', '--project', dir, '-f', 'cli.json']
const { baseRevision } = cli(['plan', ...edit]).value
const { applied } = cli(['set', ...edit, '--expected-revision', baseRevision]).value
assert.ok(applied)
await studioHost(root, dir, false, async ({ page, origin, browser, button, select, height }) => {
  await page.goto(origin + '?world=01-boreal.json&gl')
  await button('속성 (I)').click({ timeout: 90000 })
  await button('생성').click()
  await select.selectOption('east-guard')
  assert.equal(await height.inputValue(), '470')
  await height.fill('510')
  await height.press('Enter')
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 90000 }),
    page.locator('aside .file-actions button').first().click(),
  ])
  await download.saveAs(join(dir, 'studio.json'))
  const saved = await readFile(join(dir, 'studio.json'), 'utf8')
  assert.equal(saved, await readFile(file, 'utf8'))
  await select.selectOption('west-guard')
  assert.equal(await height.inputValue(), '470')
  await select.selectOption('east-guard')
  assert.equal(await height.inputValue(), '510')
  const locations = await sourceParity({ page, button }, dir, saved)
  assert.equal(await height.inputValue(), '510')
  assert.equal(await readFile(source, 'utf8'), original)
  const report = {
    browser: browser.version(),
    backend: await page.locator('.backend').innerText(),
    east: 510,
    west: 470,
    bytes: Buffer.byteLength(saved),
    identical: true,
    locations,
  }
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(dir, { ...report, locations: locations.length })
})
