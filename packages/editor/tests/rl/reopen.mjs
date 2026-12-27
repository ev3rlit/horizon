// node --import tsx packages/editor/tests/rl/reopen.mjs <completed-run-folder>
// A completed example is sufficient. This test never requests a trainer or claims ownership.
import {
  button,
  fresh,
  search,
  painted,
  section,
  selectRun,
  testId,
  tile,
  trainingLayout,
} from './canvas.mjs'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { closeTrainingWindow } from './desktop-close.mjs'
import { launch } from '../../../../tests/launch.mjs'
import { serve } from '../../scripts/rl/server.mjs'

const root = resolve(import.meta.dirname, '../../../..')
const dir = join(root, 'artifacts/rl-editor-03')
mkdirSync(dir, { recursive: true })
if (!process.argv[2]) throw Error('Pass a completed 64-step experiment directory')
const folder = resolve(process.argv[2])
const asar = resolve(process.env.EDITOR_ASAR || join(root, 'artifacts/everlight-engine-0.2.0.asar'))
const base = mkdtempSync(join(dir, 'reopen-'))
const { id } = JSON.parse(readFileSync(join(folder, 'completed.json')))
console.log('Evidence', base, asar, id)
function inventory() {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile())
    .map((file) => {
      const path = join(file.parentPath, file.name)
      return [path, createHash('sha256').update(readFileSync(path)).digest('hex')]
    })
    .sort(([a], [b]) => a.localeCompare(b))
}

async function inspect(mode) {
  const app = await launch([asar, '--editor', '--user-data-dir=' + join(base, mode)])
  let page
  try {
    page = await app.firstWindow()
    page.setDefaultTimeout(18000)
    const errors = []
    const by = (key) => page.getByTestId('rl-' + key)
    page.on('pageerror', (error) => errors.push(error.message))
    await trainingLayout(page, mode === 'attached')
    const picker = tile(page, 'source')
    if (mode === 'attached') {
      await picker.getByText('관리자 연결 · 열람자', { exact: true }).waitFor()
      await selectRun(page, id)
      await picker.getByText('읽기 전용', { exact: true }).waitFor()
    } else {
      assert.equal(await picker.locator('[data-online]').count(), 0)
      await app.evaluate(({ dialog }, folder) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
      }, folder)
      await testId(tile(page, 'source'), 'open').click()
      await picker.getByText('저장된 기록', { exact: true }).waitFor()
    }
    await page.locator('[data-rl-index="63"]').waitFor()
    await page.locator('[data-rl-index="0"]').click()
    await painted(page, 0)
    assert.equal(await testId(picker, 'status').innerText(), '완료')
    const summary = await picker.locator('.rl-summary').innerText()
    assert.match(summary, /환경 스텝\s+64\b/)
    assert.match(summary, /수집\s+64\b/)
    assert.match(summary, /갱신\s+1\b/)
    assert.doesNotMatch(await tile(page, 'control').innerText(), /읽기 전용 · 읽기 전용/)
    for (const op of ['start', 'pause', 'resume', 'stop', 'confirm-stop'])
      assert.equal(await by(op).count(), 0)
    const decisions = await page.locator('[data-rl-index]').allTextContents()
    assert.equal(decisions.length, 64)
    const key = JSON.parse(await by('panel-0').getAttribute('data-rl-key'))
    assert(key.includes(id))
    assert.deepEqual(key.slice(-4), ['A', 1, 1, 1])
    await section(page, '수집과 갱신')
    await by('metrics')
      .getByText(/갱신 후 정책 1/)
      .waitFor()
    const metrics = await by('metrics').innerText()
    assert.match(metrics, /버퍼 반영 64/)
    assert.match(metrics, /갱신 후 정책 1/)
    await by('pin-0').click()
    await by('slot-B').click()
    await page.locator('[data-testid="rl-panel-1"][data-rl-slot="B"]').waitFor()
    assert.deepEqual(JSON.parse(await by('panel-0').getAttribute('data-rl-key')), key)
    await section(page, '정책 비교')
    await page.locator('[data-probe="63"]').waitFor()
    const probes = await page.locator('[data-probe]').allTextContents()
    assert.equal(probes.length, 64)
    await page.screenshot({ path: join(base, mode + '.png') })
    // The same desktop window can open a neutral record in a separate canvas.
    const board = await fresh(page)
    const input = await search(page, board, '강화학습 기본 배치', { x: 32, y: 32 })
    await input.press('Enter')
    await button(page, '여기에 삽입').click()
    const monitor = tile(page, 'session')
    if (mode === 'attached') {
      await monitor.getByLabel('등록된 실행').selectOption('balance-fixture')
    } else {
      await app.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
      }, portable)
      await testId(monitor, 'open').click()
    }
    await page.locator('[data-testid="rl-returns"][data-count="6"]').waitFor()
    await by('observation-map').waitFor()
    await by('monitor-metrics').waitFor()
    assert.equal(await by('checkpoints').locator('summary').count(), 2)
    assert.equal(await by('start').count(), 0)
    assert.equal(await by('pause').count(), 0)
    await page.screenshot({ path: join(base, mode + '-portable.png') })
    assert.equal(await by('world').count(), 0)
    if (mode === 'attached') await monitor.getByLabel('등록된 실행').selectOption(id)
    else {
      await app.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
      }, folder)
      await testId(monitor, 'open').click()
    }
    const world = page.locator(
      '[data-testid="rl-world"][data-source="record"][data-mode="3d"][data-frame]',
    )
    await world.waitFor()
    await by('environments').locator('[data-slot="B"]').click()
    await page.locator('[data-testid="rl-world"][data-slot="B"][data-frame]').waitFor()
    await button(page, '기록 일시정지').click()
    await button(page, '기록 계속').waitFor()
    const tick = Number(await world.getAttribute('data-frame'))
    await page.screenshot({ path: join(base, mode + '-replay.png') })
    assert.equal(Number(await world.getAttribute('data-frame')), tick)
    const viewport = world.locator('canvas')
    const box = await viewport.boundingBox()
    assert(box)
    const before = await viewport.screenshot()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 8 })
    await page.mouse.up()
    const rotated = await viewport.screenshot()
    assert(!rotated.equals(before))
    await page.mouse.wheel(0, -240)
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    assert(!(await viewport.screenshot()).equals(rotated))
    await button(page, '카메라 초기화').click()
    assert.equal(await world.getAttribute('data-slot'), 'B')
    assert.equal(Number(await world.getAttribute('data-frame')), tick)
    await button(page, '기록 계속').click()
    await page.waitForFunction(
      (t) => Number(document.querySelector('[data-testid="rl-world"]')?.dataset.frame) > t,
      tick,
    )
    if (mode === 'offline') {
      await viewport.evaluate((canvas) =>
        canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true })),
      )
      const map = page.locator('[data-testid="rl-world"][data-mode="map"][data-slot="B"]')
      await map.waitFor()
      await map.getByText('2D 전술 화면').waitFor()
      const previous = Number(await map.getAttribute('data-frame'))
      await page.waitForFunction(
        (t) =>
          Number(document.querySelector('[data-testid="rl-world"][data-mode="map"]')?.dataset.frame) > t,
        previous,
      )
      // The map background is transparent. Count the pixels drawn for the teams.
      assert(
        await map.locator('canvas').evaluate((canvas) => {
          const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
          let count = 0
          for (let i = 3; i < data.length; i += 4) if (data[i] > 0) count++
          return count > 1000
        }),
      )
      await page.screenshot({ path: join(base, 'fallback.png') })
    }
    await button(page, '관측값').click()
    await by('observation-map').waitFor()
    assert.deepEqual(errors, [])
    console.log(mode, decisions.length, probes.length, key.slice(-4), metrics.slice(0, 35))
    return { decisions, probes, metrics }
  } catch (error) {
    if (page && !page.isClosed()) {
      console.log((await page.locator('body').innerText()).slice(0, 1500))
      await page.screenshot({ path: join(base, mode + '-failure.png') })
    }
    throw error
  } finally {
    await closeTrainingWindow(app, page)
  }
}
const before = inventory()
const portable = join(root, 'docs/features/reinforcement-learning-editor/v3/record')
const service = await serve({ base, attach: [folder, portable] })
let attached
try {
  process.env.EVERLIGHT_RL_PORT = new URL(service.origin).port
  attached = await inspect('attached')
  assert.equal(service.runs.runs.get(id).phase, 'attached')
  assert.equal(service.runs.busy, false)
  assert.equal(service.runs.runs.size, 2)
} finally {
  delete process.env.EVERLIGHT_RL_PORT
  await service.close()
}
// Second process and new profile. The manager no longer exists.
const offline = await inspect('offline')
assert.deepEqual(offline, attached)
assert.deepEqual(inventory(), before)
console.log('Electron attached → cold offline reopen matched, unchanged files', before.length)
