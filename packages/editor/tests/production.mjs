import { run, ready, root, settle, stats } from './launch.mjs'
import { field, shot, loaded, click } from './actions.mjs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

async function resources(page) {
  return page.evaluate(() => {
    const items = performance.getEntriesByType('resource').map((r) => ({
      name: new URL(r.name).pathname,
      decoded: r.decodedBodySize,
      transfer: r.transferSize,
      duration: r.duration,
      init: r.initiatorType,
    }))
    const js = items.filter((i) => i.name.endsWith('.js'))
    return {
      items,
      scriptBytes: js.reduce((n, i) => n + i.decoded, 0),
      elapsed: performance.now(),
      title: document.title,
      scriptPolicy: document.querySelector('meta[http-equiv="Content-Security-Policy"]').content,
    }
  })
}
process.env.PRODUCTION = '1'
await run(async ({ open, dir, log, save }) => {
  const page = await open(1440, 900, '&project=open')
  const chooser = page.locator('input[aria-label="프로젝트 월드 파일"]')
  await chooser.waitFor({ state: 'attached' })
  await settle(page)
  await shot(page, dir, 'chooser')
  const before = await resources(page)
  assert.ok(before.items.some((r) => /^\/assets\/index-.*\.js$/.test(r.name)))
  assert.ok(!before.items.some((r) => r.name.includes('/src/')))
  assert.equal(log.filter(([, type]) => type === 'worker').length, 0)
  await chooser.setInputFiles(join(root, 'examples/studio/worlds/01-boreal.json'))
  await ready(page)
  await page.waitForFunction(() => window.editorMetrics().views[0]?.draws > 0)
  const after = await resources(page)
  const start = await stats(page)
  await field(page, 'following').fill('515')
  await field(page, 'following').press('Enter')
  await loaded(page, 1)
  await click(page, '오른쪽으로 분할')
  await page.waitForFunction(() => window.editorMetrics().views[1]?.draws > 0)
  const end = await stats(page)
  assert.equal(end.installations, start.installations + 1)
  assert.equal(await field(page, 'following').inputValue(), '515')
  assert.ok(
    log.some(([, type, url]) => type === 'worker' && /\/assets\/generator.worker-.*\.js/.test(url)),
  )
  await shot(page, dir, 'split')
  await save('report', { before, after, start, end })
  console.log(
    'Scripts before opening and after first frame (decoded bytes)',
    before.scriptBytes,
    after.scriptBytes,
  )
  assert.ok(
    before.scriptBytes < after.scriptBytes * 0.15,
    'the world picker should defer the editor and renderer',
  )
  assert.ok(!before.items.some((t) => /alpine-archive|session-|renderer-/.test(t.name)))
  assert.doesNotMatch(before.scriptPolicy, /script-src[^;]*unsafe-inline/)
  assert.doesNotMatch(before.scriptPolicy, /connect-src[^;]*ws:/)
  // Verify the public URL also works without the optional metrics hook.
  await page.goto(new URL('/', page.url()).href)
  await page.locator('[data-tool="view"] canvas.scene').waitFor()
  assert.equal(await page.evaluate(() => typeof window.editorMetrics), 'undefined')
  await field(page, 'pinned').fill('510')
  await field(page, 'pinned').press('Enter')
  await page.waitForFunction(() => !document.querySelector('.pending'))
  await click(page, '새 캔버스')
  await page.getByRole('tab', { name: '캔버스 1' }).click()
  await settle(page)
  assert.equal(await field(page, 'pinned').inputValue(), '510')
  await shot(page, dir, 'public')
  console.log('PASS built project picker, worker, 3D editing and tab split', dir)
})
