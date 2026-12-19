import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { browserTest } from './browser.mjs'
import { launch } from './launch.mjs'
import { stringify } from 'yaml'
import {
  network,
  replicate,
  serverOnly,
  visibleTo,
  replicationContract,
} from '../src/engine/network/index.ts'
import {
  game,
  entity,
  component,
  compileGame,
  ref,
  rule,
  when,
  at,
  seconds,
  reject,
  onError,
  fail,
  recover,
} from '../src/engine/composition/index.ts'

const output = process.env.OUT ?? 'artifacts/studio-source'
await mkdir(output, { recursive: true })
const gameText = JSON.stringify(
  game(
    entity(
      'Gate',
      component('supply', 2),
      rule(
        'shelter',
        when(
          at(seconds(1)),
          recover(reject('gate.locked'), onError('gate.locked', fail('key.missing'))),
        ),
      ),
    ),
  ),
  null,
  2,
)
const duplicate =
  'version: 1\ncompose:\n  - use: traveller\n    options: { id: Scout, heat: 90, pace: 3 }\n  - use: traveller\n    options: { id: Scout, heat: 65, pace: 3 }\n'
const count = ref('Pack', 'count')
const shared = network(
  entity('Pack', component('count', 2)),
  replicate(count, serverOnly()),
  replicationContract('carry.pack', 2, replicate(count, serverOnly(), visibleTo('Ada'))),
)
const paused = compileGame(JSON.parse(gameText)).create()
paused.advanceTo(0.5)
const snapshot = paused.snapshot()
paused.dispose()
const camp = {
  kind: 'everlight.save',
  version: 1,
  id: 'freezingPass',
  slot: 'west',
  revision: 9,
  gameVersion: 3,
  snapshot,
}
const savedText = JSON.stringify(camp, null, 2)
const samples = [
  ['gate.json', gameText],
  ['camp.json', savedText],
  ['damaged.yaml', stringify({ ...camp, snapshot: { ...snapshot, cursor: 77 } })],
  ['storage.yaml', stringify(shared), '--peer=Ada'],
  ['route.yaml', duplicate],
]
const references = []
for (const [name, text, ...args] of samples) {
  const file = join(output, name)
  await writeFile(file, text)
  const run = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/inspect-game.ts', file, '--at=1s', ...args],
    { encoding: 'utf8' },
  )
  assert.equal(run.status, 1, run.stderr)
  const result = JSON.parse(run.stdout)
  if (name === 'camp.json') {
    assert.deepEqual(
      result.locations.map((x) => x.code),
      ['key.missing', 'gate.locked'],
    )
    assert.deepEqual(result.locations[0].source.slice(0, 3), ['snapshot', 'game', 'entities'])
  }
  if (name === 'damaged.yaml') {
    assert.deepEqual(result.locations[0].source, ['snapshot', 'cursor'])
    assert.equal(result.locations[0].code, 'snapshot.invalid')
  }
  if (name === 'storage.yaml')
    assert.deepEqual(
      result.locations.map((l) => l.code),
      ['network.contractScope', 'network.contract'],
    )
  references.push(
    result.locations.map((x) => ({
      code: x.code,
      match: x.match,
      selection: text.slice(x.start.offset, x.end.offset),
      line: x.start.line,
      column: x.start.column,
    })),
  )
}

async function check(page, app) {
  const errors = []
  const workers = new Set()
  let started = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 240))
  })
  page.on('worker', (worker) => {
    if (!/review|source/i.test(worker.url().split('/').at(-1))) return
    workers.add(worker)
    started++
    worker.on('close', () => workers.delete(worker))
  })
  page.setDefaultTimeout(12000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const opener = button('선언 검사')
  await button('속성 (I)').waitFor({ timeout: 90000 })
  await page.waitForFunction(
    () => document.querySelector('[aria-label="선언 검사"]')?.disabled === false,
    undefined,
    { timeout: 90000 },
  )
  const current = await button('월드 선택').innerText()
  assert.match(current, /Boreal Reach/)
  await opener.click()
  const panel = page.getByRole('dialog', { name: '선언 검사' })
  const editor = panel.getByRole('textbox', { name: '선언 원문' })
  const time = panel.getByRole('spinbutton', { name: '검사 시각 (초)' })
  const start = button('검사 실행')
  const report = panel.getByRole('status')
  const select = async (index) => {
    const row = panel.locator('[data-diagnostic]').nth(index)
    await row.click()
    return editor.evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd))
  }
  await panel.waitFor()
  const original = JSON.parse(await editor.inputValue())
  assert.ok(original.terrain)
  await time.fill('1')
  await start.click()
  await report.filter({ hasText: '검사 통과' }).waitFor()
  await time.fill('')
  await panel.locator('input[type=file]').setInputFiles(join(output, 'camp.json'))
  await page.waitForFunction(
    (text) => document.querySelector('dialog textarea')?.value === text,
    savedText,
  )
  await start.click()
  await report.filter({ hasText: '검사 통과' }).waitFor()
  const preview = await panel.locator('.source-report dd').allTextContents()
  assert.deepEqual(preview, [
    '게임 저장 파일',
    'freezingPass',
    '3',
    'west',
    '9',
    '0.5초',
    '1',
    '1',
    '0',
    '0',
  ])
  await page.screenshot({ path: join(output, 'saved.png') })
  await time.fill('1')
  const selected = []
  for (const [i, [name]] of samples.entries()) {
    await panel.locator('input[type=file]').setInputFiles(join(output, name))
    await page.waitForFunction(
      (text) => document.querySelector('dialog textarea')?.value === text,
      samples[i][1],
    )
    await start.click()
    await panel.locator('[data-diagnostic]').first().waitFor()
    assert.equal(await panel.locator('[data-diagnostic]').count(), references[i].length)
    for (const [n, expected] of references[i].entries()) {
      const row = panel.locator('[data-diagnostic]').nth(n)
      assert.ok((await row.innerText()).includes(expected.code))
      assert.ok((await row.innerText()).includes(expected.line + '행 ' + expected.column + '열'))
      const range = await select(n)
      assert.equal(range, expected.selection)
      const marker = await editor.evaluate((area) => {
        const row = document.querySelector('dialog .marked')
        const { lineHeight, paddingTop } = getComputedStyle(area)
        const line = area.value.slice(0, area.selectionStart).split('\n').length
        const start =
          area.getBoundingClientRect().top +
          parseFloat(paddingTop) +
          parseFloat(lineHeight) * (line - 1) -
          area.scrollTop
        return {
          line: Number(row.textContent),
          difference: Math.abs(row.getBoundingClientRect().top - start),
        }
      })
      assert.equal(marker.line, expected.line)
      assert.ok(marker.difference < 1, JSON.stringify(marker))
      selected.push({ ...expected, selection: range })
    }
    await page.screenshot({ path: join(output, name + '.png') })
  }
  // Editing discards stale locations. Ctrl/Cmd+Enter checks a fresh worker.
  const fixed = duplicate.replace('Scout, heat: 65', 'Porter, heat: 65')
  await editor.fill(fixed)
  assert.equal(await panel.locator('[data-diagnostic]').count(), 0)
  await editor.press('Control+Enter')
  await report.filter({ hasText: '검사 통과' }).waitFor()
  assert.match(await panel.innerText(), /엔티티\s*2/)
  if (app) {
    await app.evaluate(
      ({ session }, filename) => {
        globalThis.copySaved = new Promise((resolve) => {
          session.defaultSession.once('will-download', (_event, download) => {
            download.setSavePath(filename)
            download.once('done', (_e, state) => resolve(state))
          })
          setTimeout(() => resolve('timeout'), 15000).unref()
        })
      },
      resolve(output, 'fixed.yaml'),
    )
    await button('사본 저장').click()
    assert.equal(await app.evaluate(() => globalThis.copySaved), 'completed')
  } else {
    const [asset] = await Promise.all([page.waitForEvent('download'), button('사본 저장').click()])
    await asset.saveAs(join(output, 'fixed.yaml'))
  }
  assert.equal(await readFile(join(output, 'fixed.yaml'), 'utf8'), fixed)
  await page.screenshot({ path: join(output, 'fixed.png') })
  await editor.press('End')
  await editor.press('Space')
  await page.keyboard.type('h')
  assert.ok(await panel.isVisible())
  await editor.fill('speed: 4\nspeed: 6')
  await start.click()
  await report.filter({ hasText: '문제' }).waitFor()
  assert.equal(await select(0), 'speed')
  await editor.fill(fixed)
  await page.evaluate(() => {
    const find = (text) =>
      [...document.querySelectorAll('dialog button')].find((b) => b.textContent.trim() === text)
    find('검사 실행').click()
  })
  await button('검사 중지').click({ timeout: 2000 })
  await report.filter({ hasText: '중지' }).waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await button('월드 선택').innerText(), current)
  await opener.click()
  assert.deepEqual(JSON.parse(await editor.inputValue()), original)
  await start.click()
  await button('검사 닫기').click()
  await panel.waitFor({ state: 'hidden' })
  assert.ok(started >= 5, 'Check the real worker lifecycle')
  for (let i = 0; workers.size && i < 100; i++) await page.waitForTimeout(30)
  assert.equal(workers.size, 0)
  assert.deepEqual(errors, [])
  await writeFile(
    join(output, 'result.json'),
    JSON.stringify({ current, preview, selected, started, workers: workers.size, errors }, null, 2),
  )
  console.log(
    'PASS Studio source selection and CLI parity',
    current,
    selected.map((s) => s.code).join(','),
    workers.size,
    'workers left',
  )
}
if (process.env.ASAR) {
  const app = await launch([process.env.ASAR, '--world=01-boreal.json'])
  try {
    await check(await app.firstWindow(), app)
  } finally {
    await app.close()
  }
} else
  await browserTest(async (browser, url) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, acceptDownloads: true })
    await page.goto(url + '/?world=01-boreal.json' + (process.env.GL ? '&gl' : ''))
    await check(page)
  })
