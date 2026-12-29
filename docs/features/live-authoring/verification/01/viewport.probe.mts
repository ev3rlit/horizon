// 01 only. File import into the existing editor is the control, never a live session.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { packModelProject } from 'everlight-engine/authoring'
import { session } from '../../../../../examples/procedural-modeling/pickup/browser.ts'
import { inspect, close } from '../../../../../examples/procedural-modeling/pickup/proof.ts'
import { visibleRevision } from '../../../../../examples/procedural-modeling/rally/observation.ts'
import { value } from '../../../../../tests/support/operation.ts'
import { bars, body, original, sourceFor } from './fixtures.ts'

const [snapshot, api, output] = process.argv.slice(2)
assert.ok(snapshot && (api === 'webgl2' || api === 'webgpu') && output)
const inputs = [
  { name: 'body', groups: body, length: 2080 },
  { name: 'finish', groups: original.root.groups, length: 2080 },
  { name: 'short', groups: original.root.groups, length: 1780 },
  { name: 'bars', groups: [...original.root.groups, bars], length: 1780 },
].map(({ name, groups, length }) => ({
  name,
  length,
  bytes: Buffer.from(value(packModelProject(sourceFor(groups, length)))),
}))

await session(
  ['editor', api, output],
  async ({ page, click, step, waitPhase, folder, snap }) => {
    const canvas = page.locator('.tp-stage canvas')
    const file = page.locator('input[type=file]')
    const details = () =>
      page.evaluate(() => {
        const el = document.querySelector<HTMLCanvasElement>('.tp-stage canvas')!
        const { x, y, width, height } = el.getBoundingClientRect()
        const visible = (s: string) =>
          [...document.querySelectorAll(s)].filter((x) => x.getClientRects().length > 0).length
        return {
          x,
          y,
          width,
          height,
          host: [innerWidth, innerHeight],
          fullscreen: !!document.fullscreenElement,
          hidden: document.hidden,
          focus: document.hasFocus(),
          toolbar: visible('.tp-toolbar'),
          buttons: visible('button'),
          stageButtons: visible('.tp-stage button'),
          bed: el.dataset.bed,
          revision: el.dataset.revision,
          undo: !document.querySelector<HTMLButtonElement>('button[aria-label="실행 취소"]')?.disabled,
          treeRows: document.querySelectorAll('[role="treeitem"]').length,
          treeHasBars: document.querySelector('[role=tree]')?.textContent?.includes('적재함 가로대'),
        }
      })
    step('initial', await details())
    await click('측면')
    await waitPhase('settled', 1580)
    let hash = (await inspect(page)).hash
    for (const { name, bytes, length } of inputs) {
      const old = await canvas.getAttribute('data-revision')
      await file.setInputFiles({
        name: name + '.model.json',
        mimeType: 'application/json',
        buffer: bytes,
      })
      await page.waitForFunction(
        (prev) => {
          const d = document.querySelector<HTMLCanvasElement>('.tp-stage canvas')?.dataset
          return d?.phase === 'error' || (d?.revision && d.revision !== prev)
        },
        old,
        { timeout: 45000 },
      )
      await waitPhase('settled', length, 45000)
      const state = await details()
      const actual = await inspect(page)
      const stamp = visibleRevision(
        PNG.sync.read(await canvas.screenshot({ path: join(folder, name + '.png') })),
      )
      step(name, { ...state, hash: actual.hash, stamp })
      assert.equal(stamp, Number(state.revision))
      assert.notEqual(hash, actual.hash)
      hash = actual.hash
    }
    await click('뷰포트 확대')
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
    await waitPhase('settled', 1780, 45000)
    step('wide', await details())
    await snap('wide-window')
    await close(page, step)
  },
  true,
  snapshot,
)
