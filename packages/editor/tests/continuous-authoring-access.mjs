import assert from 'node:assert/strict'
import { join } from 'node:path'
import { withGpuLock } from '../../rendering/tools/gpu-guard.ts'
import { run } from './launch.mjs'

// X10 and T14. Drive the normal widget UI, then use the editor's actual contributor port
// to attempt writes for which the worker UI deliberately offers no button.
await withGpuLock(() =>
  run(async ({ open, dir, save }) => {
    const page = await open(1280, 900, '&project=open')
    await page.getByRole('link', { name: '위젯 변경 검토' }).click()
    const button = (name) => page.getByRole('button', { name, exact: true })
    const states = []
    const check = async (revision, gap) => {
      await page.getByRole('heading', { name: '연구동 상태 · r' + revision }).waitFor()
      const text = page.getByText('열림 · 간격 ' + gap + 'px', { exact: true })
      await text.waitFor()
      assert.equal(await text.evaluate((el) => getComputedStyle(el.parentElement).gap), gap + 'px')
      assert.equal(await page.locator('canvas').count(), 0)
      states.push([revision, gap])
    }
    await check(0, 8)
    await button('승인 후 적용').click()
    await check(1, 16)
    await button('C · 12px').click()
    await page.getByRole('alert').filter({ hasText: '충돌 · gap' }).waitFor()
    assert.ok(await button('승인 후 적용').isDisabled())
    await check(1, 16)
    await page.screenshot({ path: join(dir, 'gap-conflict.png') })
    await button('실행 취소').click()
    await check(2, 8)
    await button('다시 실행').click()
    await check(3, 16)
    const roles = await page.evaluate(async () => {
      const { contributor } = await import('/src/continuous/session.ts')
      const { openGapWidget } = await import('/src/continuous/widget.ts')
      const results = []
      for (const subject of ['human', 'agent']) {
        const doc = openGapWidget().owner,
          branch = doc.branch('B'),
          worker = contributor(branch, subject)
        async function write(id) {
          try {
            await worker.write({ values: { gap: 16 } }, id)
            return 'applied'
          } catch (e) {
            return e.message
          }
        }
        const denied = await write('A'),
          ok = await write('B')
        worker.close()
        const expired = await write('B')
        results.push([subject, denied, ok, expired, doc.read().revision, branch.read().revision])
        doc.close()
      }
      return results
    })
    assert.deepEqual(
      roles,
      ['human', 'agent'].map((s) => [s, 'live.denied', 'applied', 'live.denied', 0, 1]),
    )
    await save('widget-access', { states, roles })
  }),
)
