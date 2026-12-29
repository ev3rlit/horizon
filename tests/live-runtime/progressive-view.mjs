// Hardware-only PC08b/c. Hold input between stages, never the host's commit or the render loop.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { connectLive } from '../../scripts/live/client.mjs'
import { motorcycleProject } from '../../examples/procedural-modeling/motorcycle/design.ts'
import { fixtures } from '../../examples/procedural-modeling/motorcycle/fixtures.ts'
import { withWorkspace } from './model-browser.mjs'

const begin = {
  kind: 'start',
  input: 'open',
  sections: [],
  binding: 'modelParts',
  partition: 'sections',
}
const add = (index) => ({
  kind: 'append',
  section: 'finish',
  items: [fixtures[index]],
  ...(index < 2 ? { more: true } : {}),
})

async function start(read, apply) {
  const run = (await read()).nextSequence
  await apply({ progress: { ...begin, run, expectedVersion: 0 } })
  const send = async (step) =>
    apply({ progress: { ...step, run, expectedVersion: (await read()).progress.version } })
  return { run, send }
}

// The inspector edits the committed seat even while a new lamp is visible beside it.
async function editorPreview(api, dir) {
  await withWorkspace(
    'editor-game',
    api,
    async ({ page, apply, read, source, shown }) => {
      await shown(0)
      const base = await source()
      const select = page.locator('[aria-label="모델 구성"]')
      const options = select.locator('option')
      const count = await options.count()
      await select.selectOption(
        await options.filter({ hasText: '가죽 시트' }).first().getAttribute('value'),
      )
      const field = page.locator('[data-field="saddleHeight"]')
      const { send } = await start(read, apply)
      await send(add(0))
      const seen = new Set()
      for (const [revision, height] of [790, 840, 790].entries()) {
        if (revision) {
          await field.fill(String(height))
          await field.press('Enter')
        }
        await page.waitForSelector('canvas[data-preview-id][data-revision="' + revision + '"]')
        const frame = await shown(revision, 'seat-' + revision)
        const state = await read()
        assert.equal(frame.previewId, state.progress.previewId)
        seen.add(frame.previewId)
        assert.equal(frame.placements, '99')
        assert.equal(state.placements, 90)
        assert.equal(state.values.saddleHeight, height)
        assert.equal(await field.inputValue(), String(height))
        assert.equal(await options.count(), count)
      }
      assert.equal(seen.size, 3)
      await send({ kind: 'stop' })
      await page.waitForSelector('canvas[data-revision="2"]:not([data-preview-id])')
      assert.equal((await shown(2)).placements, '90')
      assert.equal((await source()).digest, base.digest)
    },
    { dir: dir + '/editor', host: { model: 'ember', project: motorcycleProject('body') } },
  )
}

const watch = process.argv.includes('--watch')
const selected = process.argv.slice(2).find((arg) => !arg.startsWith('--'))
if (selected && !['webgpu', 'webgl2'].includes(selected)) throw Error('Expected webgpu or webgl2')
for (const api of selected ? [selected] : watch ? ['webgpu'] : ['webgpu', 'webgl2']) {
  if (watch) {
    const { watchMotorcycle } = await import('./progressive-view-watch.mjs')
    await watchMotorcycle(api, start, add)
    continue
  }
  const dir = 'artifacts/live-runtime/progressive-view-' + api
  await editorPreview(api, dir)
  if (process.argv.includes('--editor')) continue
  await withWorkspace(
    'canvas',
    api,
    async ({ page, host, apply, target, read, source, client, shown }) => {
      await shown(0)
      assert.equal(await page.locator('input,button,aside,dialog').count(), 0)
      await apply({ values: { saddleHeight: 840 } })
      const base = await source()
      const displayed = async (revision, groups, placements, previewId, name) => {
        const expected = { revision: String(revision), previewId }
        await page.waitForFunction(
          ({ revision, previewId }) => {
            const data = document.querySelector('.live-stage canvas')?.dataset
            if (data?.fault) throw Error(data.fault)
            return data?.revision === revision && data.previewId === previewId
          },
          expected,
          { timeout: 60000 },
        )
        const data = await page.locator('.live-stage canvas').evaluate((c) => ({ ...c.dataset }))
        assert.equal(Number(data.groups), groups)
        assert.equal(Number(data.placements), placements)
        const until = performance.now() + 6000
        while (
          !(await read()).views.some(
            (v) =>
              v.revision === revision &&
              v.previewId === previewId &&
              v.phase === 'confirmed' &&
              v.device === Number(data.device) &&
              v.frame === Number(data.frame),
          )
        ) {
          if (performance.now() > until) assert.fail('Missing display receipt: ' + JSON.stringify(data))
          await delay(25)
        }
        console.log(api, data.adapter, revision, groups, placements, previewId ? 'preview' : 'detail')
        if (name) {
          await page.waitForSelector('.live-stage canvas[data-phase="settled"]')
          return page.screenshot({ path: dir + '/' + name + '.png' })
        }
      }
      const body = await displayed(1, 15, 90, undefined, '01-body')

      // Revoking the author invalidates the candidate without a new revision, even for another reader.
      const grant = await host.issue({
        writer: 'temporary',
        permissions: ['read', 'edit'],
        targets: [target],
      })
      const author = await connectLive(grant.file, 'http')
      try {
        for (const [i, step] of [begin, add(0)].entries()) {
          const r = await author.call('live.apply', {
            target,
            baseRevision: 1,
            changeId: { writer: 'temporary', sequence: i + 1 },
            progress: { ...step, run: 1, expectedVersion: i },
          })
          assert.equal(r.status, 'applied', JSON.stringify(r))
        }
        const id = (await read()).progress.previewId
        assert.ok(id)
        await displayed(1, 16, 99, id)
        await page.reload()
        await displayed(1, 16, 99, id)
      } finally {
        grant.revoke()
        author.close()
      }
      await displayed(1, 15, 90, undefined)
      assert.equal((await source()).digest, base.digest)
      // A burst need not show every candidate. The final frame must return to the same
      // committed input version even if an earlier candidate read is still in flight.
      const burst = await start(read, apply)
      await burst.send(add(0))
      await burst.send(add(1))
      await displayed(1, 17, 108, (await read()).progress.previewId)
      await burst.send({ kind: 'stop' })
      await displayed(1, 15, 90, undefined)
      assert.equal((await source()).digest, base.digest)
      assert.equal((await read()).progress.previewId, undefined)

      const { send } = await start(read, apply)
      const preview = async (index, placements, name) => {
        await send(add(index))
        const state = await read()
        assert.equal(state.placements, 90)
        assert.equal(state.values.saddleHeight, 840)
        assert.equal(state.revision, 1)
        assert.equal(state.inputVersion, 2)
        const id = state.progress.previewId
        assert.ok(id)
        const image = await displayed(1, 16 + index, placements, id, name)
        assert.equal((await source()).digest, base.digest)
        return { id, image }
      }
      const lamp = await preview(0, 99, '02-lamp')
      const bars = await preview(1, 108, '03-handlebar')
      assert.notEqual(lamp.id, bars.id)
      assert.ok(!body.equals(lamp.image) && !lamp.image.equals(bars.image))

      // The old candidate report has a *higher* frame number. It must still be ignored.
      const report = async (frame, previewId, revision, device = 1, phase = 'confirmed') => {
        const { writer, nextSequence } = await read()
        const result = await client.call('live.execute', {
          target,
          changeId: { writer, sequence: nextSequence },
          operation: {
            kind: 'display',
            view: 'late',
            device,
            frame,
            phase,
            inputVersion: revision + 1,
            revision,
            previewId,
          },
        })
        assert.equal(result.status, 'applied', JSON.stringify(result))
        return (await read()).views.find((v) => v.view === 'late')
      }
      const latest = await report(1, bars.id, 1)
      assert.equal(latest.previewId, bars.id)
      assert.deepEqual(await report(2, lamp.id, 1), latest)
      assert.equal((await report(3, bars.id, 1, 1, 'failed')).phase, 'failed')
      const recovered = await report(4, bars.id, 1, 2)
      assert.equal(recovered.phase, 'confirmed')
      assert.deepEqual(await report(5, bars.id, 1), recovered)
      assert.equal(await report(6, bars.id, 1, 2, 'closed'), undefined)
      const finish = await send(add(2))
      assert.equal(finish.revision, 2)
      assert.equal(finish.progress.historyAdded, 1)
      const final = await displayed(2, 18, 112, undefined, '04-finish')
      const original = await source()
      assert.ok(!bars.image.equals(final))
      const detail = await report(7, undefined, 2, 2)
      assert.equal(detail.revision, 2)
      assert.deepEqual(await report(8, bars.id, 1, 2), detail)
      await send({ kind: 'end' })
      assert.equal((await read()).progress.state, 'done')
      await apply({ history: 'undo' })
      await displayed(3, 15, 90, undefined, '05-undo')
      assert.equal((await source()).digest, base.digest)

      // Change the lamp profile while it exists only on the canvas. The published model has
      // one new revision, but the editor can step back to both the original finish and the body.
      const { run, send: edit } = await start(read, apply)
      await edit(add(0))
      const pending = await client.call('live.query', { target, query: { progress: { run } } })
      await displayed(3, 16, 99, pending.previewId)
      const [{ key, digest }] = pending.pending
      const item = structuredClone(fixtures[0])
      const profile = item.definition.result.compose[1][4]
      const point = profile.find((p) => p[1] === 103 && p[2] === 6)
      assert.deepEqual(point, ['list', 103, 6])
      point[1] = 110
      const change = await edit({ kind: 'revise', edits: [{ key, beforeDigest: digest, item }] })
      assert.notEqual(change.progress.previewId, pending.previewId)
      assert.ok(change.progress.previewId)
      await displayed(3, 16, 99, change.progress.previewId)
      assert.equal((await source()).digest, base.digest)
      await edit(add(1))
      const closed = await edit(add(2))
      assert.equal(closed.revision, 4)
      assert.equal(closed.progress.historyAdded, 2)
      await edit({ kind: 'end' })
      await displayed(4, 18, 112, undefined, '06-revised')
      const revised = await source()
      assert.notEqual(revised.digest, original.digest)
      for (const [n, expected] of [original, base, original, revised].entries()) {
        await apply({ history: n < 2 ? 'undo' : 'redo' })
        const count = expected.root.groups.length
        await displayed(n + 5, count, count === 15 ? 90 : 112, undefined)
        assert.equal((await source()).digest, expected.digest)
      }
    },
    { dir, host: { model: 'ember', project: motorcycleProject('body') } },
  )
}
