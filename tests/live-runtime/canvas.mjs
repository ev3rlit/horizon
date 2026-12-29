import assert from 'node:assert/strict'
import { visibilityTrial } from './visibility.mjs'
import { withWorkspace } from './model-browser.mjs'
import {
  talusAssembly,
  talusProject,
  talusBars,
} from '../../examples/procedural-modeling/pickup/authoring.ts'
import { connectLive } from '../../scripts/live/client.mjs'
// Hold the completion of a *real* submission at a known revision while two more
// edits are accepted. This hook is never installed in the latency experiment.
async function exerciseDevice(page) {
  await page.addInitScript(() => {
    if (!window.GPUAdapter) return
    const request = GPUAdapter.prototype.requestDevice
    GPUAdapter.prototype.requestDevice = async function (...args) {
      const device = await request.apply(this, args)
      window.dropDevice = () => device.destroy()
      return device
    }
    const work = GPUQueue.prototype.onSubmittedWorkDone
    let hold = false
    document.addEventListener('everlight:display', ({ detail }) => {
      if (detail.phase === 'submitted' && detail.revision === 13) hold = true
    })
    GPUQueue.prototype.onSubmittedWorkDone = function (...args) {
      const actual = work.apply(this, args)
      if (!hold) return actual
      hold = false
      const wait = new Promise((resolve) => {
        window.releaseFrame = resolve
      })
      return Promise.all([actual, wait]).then(() => undefined)
    }
  })
}
for (const api of process.argv[2] ? [process.argv[2]] : ['webgl2', 'webgpu']) {
  await withWorkspace(
    'canvas',
    api,
    async ({ browser, url, host, page, apply, read, source, shown }) => {
      const initial = await shown(null, '00-floor')
      assert.deepEqual([initial.width, initial.height], [1920, 1080])
      assert.equal(await page.locator('input,button,aside,header,dialog').count(), 0)
      assert.equal(await page.locator('body').innerText(), '')
      assert.equal(await page.locator('canvas').count(), 1)
      const opened = talusProject('chassis')
      await apply({ open: { ...opened, files: opened.files.slice(1) } }, 'rejected')
      await apply(
        {
          open: {
            ...opened,
            files: opened.files.map((f) =>
              f.path === opened.entry ? { ...f, text: f.text.slice(0, 45) } : f,
            ),
          },
        },
        'rejected',
      )
      await apply(
        {
          open: {
            ...opened,
            files: opened.files.map((f) =>
              f.path === opened.entry ? { ...f, text: f.text.replace('unit: mm', 'unit: invalid') } : f,
            ),
          },
        },
        'rejected',
      )
      assert.equal((await read()).revision, null)
      const edit = async () => {
        await apply({ open: opened })
        assert.equal((await shown(0, '01-chassis')).groups, '5')
        assert.equal((await read()).placements, 67)
        assert.equal((await read()).canUndo, false)
        await apply({ source: talusAssembly(await source(), 'cab') })
        await shown(1)
      }
      if (process.env.LIVE_HEADED === '1') await visibilityTrial({ browser, page, read, url }, edit)
      else await edit()
      assert.equal((await shown(1, '02-cab')).groups, '11')
      assert.equal((await read()).placements, 104)
      await apply({ source: talusAssembly(await source(), 'body') })
      assert.equal((await shown(2, '03-bed')).groups, '16')
      assert.equal((await read()).placements, 122)
      for (let bedLength = 2070; bedLength >= 1980; bedLength -= 10)
        await apply({ values: { bedLength } })
      assert.equal((await shown(12)).bed, '1980')
      const ws = await connectLive(host.file, 'ws')
      try {
        await apply({ values: { bedLength: 2080 } }, 'applied', ws)
        if (api === 'webgpu') {
          await page.waitForFunction(() => !!window.releaseFrame)
          assert.equal((await read()).views[0].revision, 12)
          assert.equal((await read()).revision, 13)
        }
        await apply({ source: talusAssembly(await source(), 'finish') }, 'applied', ws)
        await apply({ baseRevision: 13, values: { bedLength: 1780 } }, 'rejected')
        await apply({ values: { bedLength: (await read()).values.bedLength - 300 } })
        if (api === 'webgpu') {
          const pending = await read()
          assert.deepEqual([pending.views[0].revision, pending.revision], [12, 15])
          await page.evaluate(() => window.releaseFrame())
        }
        assert.equal((await shown(15, '04-short')).bed, '1780')
        assert.equal((await read()).observed.rear, 1950)
        const original = await source()
        await apply({ source: talusBars(await source()) }, 'applied', ws)
        assert.equal((await shown(16, '05-bars')).groups, '27')
        const added = await source()
        const pair = (await read()).observed.bars
        assert.equal(pair[0].mesh, pair[1].mesh)
        assert.deepEqual(
          (await read()).observed.bars.map((x) => x.z),
          [1500, 2580],
        )
        await apply({ history: 'undo' })
        assert.equal((await shown(17, '06-undo')).groups, '26')
        assert.equal((await source()).digest, original.digest)
        await apply({ history: 'redo' })
        assert.equal((await shown(18, '07-redo')).groups, '27')
        assert.equal((await source()).digest, added.digest)
        if (api === 'webgl2') {
          await page.evaluate(() =>
            document
              .querySelector('canvas')
              .getContext('webgl2')
              .getExtension('WEBGL_lose_context')
              .loseContext(),
          )
        } else await page.evaluate(() => window.dropDevice())
        await page.waitForSelector('canvas[data-device="2"]', { timeout: 45000 })
        assert.equal((await shown(18, '08-recovered')).device, '2')
        assert.equal((await read()).views[0].device, 2)
        assert.equal(
          await page.evaluate(
            () =>
              window.displayEvents.filter(
                (e) => e.device === 1 && e.phase === 'released' && e.memory.handles === 0,
              ).length,
          ),
          1,
        )
      } finally {
        ws.close()
      }
    },
    { prepare: api === 'webgpu' ? exerciseDevice : undefined },
  )
}
