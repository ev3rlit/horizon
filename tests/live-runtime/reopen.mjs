// Close the writing host before a fresh editor and fresh owners open both saved documents.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createLiveGame, createLiveWorlds } from 'everlight-engine/live'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { createLiveUI, createLiveModel } from '../../packages/editor/src/live/documents.ts'
import { talusBars } from '../../examples/procedural-modeling/pickup/authoring.ts'
import { exportSlots } from '../../scripts/live/export.mjs'
import { withWorkspace } from './model-browser.mjs'

const api = process.argv[2] ?? 'webgpu'
const root = await mkdtemp(join(tmpdir(), 'live-reopen-'))
const dir = 'artifacts/live-runtime/reopen-' + api
const getWidget = (page) => page.locator('[data-live-owner="paired"]')
const checkMeter = async (page, value) => {
  const meters = getWidget(page).locator('output')
  await meters
    .last()
    .filter({ hasText: String(value) })
    .waitFor()
  assert.deepEqual(await meters.allTextContents(), ['75', '75', String(value)])
}
const delivered = {}
let digest
try {
  await withWorkspace(
    'editor-game',
    api,
    async ({ page, host, client, apply, source, read, targets, shown }) => {
      await shown(0)
      await apply({ source: talusBars(await source()) })
      await apply({ values: { bedLength: 1780 } })
      await shown(2)
      digest = (await read()).digest
      await getWidget(page).getByText('선택값 연결').click()
      await checkMeter(page, 40)
      await getWidget(page).locator('input').fill('60')
      await getWidget(page).locator('input').blur()
      await checkMeter(page, 60)
      for (const target of targets.filter((t) => t.kind === 'model' || t.kind === 'ui')) {
        const {
          writer,
          nextSequence: sequence,
          revision: baseRevision,
        } = await client.call('live.observe', { target })
        const receipt = await client.call('live.export', {
          target,
          baseRevision,
          changeId: { writer, sequence },
          slot: target.id,
          expected: null,
          format: target.kind + '.package',
        })
        assert.equal(receipt.status, 'applied', JSON.stringify(receipt))
        const text = await readFile(join(root, receipt.file), 'utf8')
        for (const value of [host.config.session, host.config.token, host.file, process.cwd()])
          assert(!text.includes(value))
        delivered[target.kind] = text
      }
    },
    { dir: dir + '/before', host: { slots: exportSlots(root) } },
  )
  const open = readModelProjectSync({ packageText: delivered.model })
  assert.ok(open.ok)
  const owners = [
    createLiveModel({ open: open.value }),
    createLiveUI('paired', JSON.parse(delivered.ui)),
    createLiveGame('arena'),
    createLiveWorlds(),
  ]
  await withWorkspace(
    'editor-game',
    api,
    async ({ page, host, read, source, shown, client, targets, apply }) => {
      const game = targets.find((t) => t.kind === 'game')
      const ui = targets.find((t) => t.kind === 'ui')
      const state = (target) => client.call('live.observe', { target })
      const baseline = await state(game)
      await shown(0)
      assert.equal((await read()).digest, digest)
      await checkMeter(page, 40)
      const edit = page.locator('[data-field="bedLength"]')
      assert.equal(await edit.inputValue(), '1780')
      // Disconnect both subscriptions. The editor must renew its own tickets.
      const before = (await read()).views[0].view
      const until = async (predicate) => {
        const end = performance.now() + 9000
        while (!(await predicate())) {
          if (performance.now() > end)
            throw Error('Missing subscription state ' + JSON.stringify(host.session.inspect()))
          await delay(12)
        }
      }
      await page.evaluate(() => {
        for (const kind of ['model', 'ui']) window.liveSockets[kind].close()
      })
      await until(() => host.session.inspect().subscriptions === 2)
      await apply({ values: { bedLength: 1581 } }, 'rejected')
      assert.equal((await read()).digest, digest)
      await until(() => host.session.inspect().subscriptions === 4)
      await until(
        async () =>
          (await read()).views.some((v) => v.view === before && v.phase === 'confirmed') &&
          (await state(ui)).views.length === 1,
      )
      await page.waitForFunction(() => !document.querySelector('canvas').dataset.fault)
      await checkMeter(page, 40)
      await getWidget(page).locator('input').fill('60')
      await getWidget(page).locator('input').blur()
      await checkMeter(page, 60)
      await edit.fill('1580')
      await edit.press('Enter')
      await shown(1)
      const { observed, groups, placements } = await read()
      assert.deepEqual(
        [groups.length, placements, observed.rear, ...observed.bars.map((b) => b.z)],
        [27, 200, 1750, 1500, 2380],
      )
      assert.equal(observed.bars[0].mesh, observed.bars[1].mesh)
      await page.locator('[aria-label="모델 구성"]').selectOption(observed.bars[0].id)
      await page
        .locator('[data-live-owner=talus]')
        .getByText(/정의.*bars\.json/)
        .waitFor()
      assert.equal((await source()).root.values.bedLength, 1580)
      assert.deepEqual(await state(game), baseline)
      await shown(1, 'reopened')
      console.log(
        'LC12–14 reopened model + saved widget · renewed both connections · 1580 / 27 / 200 · unchanged game',
      )
    },
    {
      dir: dir + '/after',
      host: { owners },
      prepare: (page) =>
        page.addInitScript(() => {
          window.liveSockets = {}
          const send = WebSocket.prototype.send
          WebSocket.prototype.send = function (message) {
            if (this.url.endsWith('/bridge/live')) {
              const value = JSON.parse(message)
              if (value.method === 'live.subscribe') window.liveSockets[value.params.target.kind] = this
            }
            return send.call(this, message)
          }
        }),
    },
  )
} finally {
  await rm(root, { recursive: true, force: true })
}
