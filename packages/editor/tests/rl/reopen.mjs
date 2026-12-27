// node --import tsx packages/editor/tests/rl/reopen.mjs <completed-run-folder>
// A completed example is sufficient. This test never requests a trainer or claims ownership.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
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
  const app = await launch([asar, '--editor', '--rl', '--user-data-dir=' + join(base, mode)])
  let page
  try {
    page = await app.firstWindow()
    page.setDefaultTimeout(18000)
    const errors = []
    const by = (key) => page.getByTestId('rl-' + key)
    page.on('pageerror', (error) => errors.push(error.message))
    if (mode === 'attached') {
      await page.getByText('관리자 연결 · 열람자', { exact: true }).waitFor()
      await by('run-' + id).click()
      await page.getByText('읽기 전용', { exact: true }).waitFor()
    } else {
      await page.getByText('오프라인', { exact: true }).waitFor()
      await app.evaluate(({ dialog }, folder) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
      }, folder)
      await by('open').click()
      await page.getByText('저장된 기록', { exact: true }).waitFor()
    }
    await page.locator('[data-rl-index="63"]').waitFor()
    await page.locator('[data-rl-index="0"]').click()
    await page.locator('[data-rl-painted="0"]').waitFor()
    assert.equal(await by('status').innerText(), '완료')
    for (const op of ['start', 'pause', 'resume', 'stop', 'confirm-stop'])
      assert.equal(await by(op).count(), 0)
    const decisions = await page.locator('[data-rl-index]').allTextContents()
    assert.equal(decisions.length, 64)
    const key = JSON.parse(await by('panel-0').getAttribute('data-rl-key'))
    assert(key.includes(id))
    assert.deepEqual(key.slice(-4), ['A', 1, 1, 1])
    await by('training').click()
    const metrics = await by('metrics').innerText()
    assert.match(metrics, /버퍼 반영 64/)
    assert.match(metrics, /갱신 후 정책 1/)
    await by('pin-0').click()
    await by('slot-B').click()
    await page.locator('[data-testid="rl-panel-1"][data-rl-slot="B"]').waitFor()
    assert.deepEqual(JSON.parse(await by('panel-0').getAttribute('data-rl-key')), key)
    await by('compare').click()
    await page.locator('[data-probe="63"]').waitFor()
    const probes = await page.locator('[data-probe]').allTextContents()
    assert.equal(probes.length, 64)
    await page.screenshot({ path: join(base, mode + '.png') })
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
    await app.close()
  }
}
const before = inventory()
const service = await serve({ base, attach: [folder] })
let attached
try {
  process.env.EVERLIGHT_RL_PORT = new URL(service.origin).port
  attached = await inspect('attached')
  assert.equal(service.runs.runs.get(id).phase, 'attached')
  assert.equal(service.runs.busy, false)
  assert.equal(service.runs.runs.size, 1)
} finally {
  delete process.env.EVERLIGHT_RL_PORT
  await service.close()
}
// Second process and new profile. The manager no longer exists.
const offline = await inspect('offline')
assert.deepEqual(offline, attached)
assert.deepEqual(inventory(), before)
console.log('Electron attached → cold offline reopen matched, unchanged files', before.length)
