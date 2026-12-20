import assert from 'node:assert/strict'
import { run, ready, stats } from './launch.mjs'
import { add, button, click, loaded, shot, tool, download } from './actions.mjs'
await run(async ({ open, dir, save }) => {
  const page = await open()
  await ready(page)
  await add(page, '환경 속성 v1')
  const panel = tool(page, 'atmosphere-1')
  const haze = panel.getByLabel('안개', { exact: true })
  await haze.fill('0.6')
  assert.equal((await stats(page)).revision, 0)
  await panel.getByText('environment.haze · 1 → 0.6').waitFor()
  await shot(page, dir, 'preview')
  const body = panel.locator('.author-panel')
  assert.ok(
    await body.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    'preview and its source are visible together',
  )
  await click(panel, '변경 취소')
  assert.equal(await haze.inputValue(), '1')
  await haze.fill('0.7')
  await click(panel, '변경 적용')
  await loaded(page, 1)
  await haze.fill('0.6')
  await click(page, '게임 실행 취소')
  await loaded(page, 2)
  assert.ok(await button(panel, '변경 적용').isDisabled())
  await panel.getByText(/revision.conflict/).waitFor()
  await shot(page, dir, 'stale')
  await click(panel, '변경 취소')
  await panel.getByText(/구성 출처/).click()
  await panel.getByText(/parts.2/).waitFor()
  const world = await download(page, dir, button(page, '월드 저장'), 'environment.json-copy.json')
  assert.equal(world.environment.haze, 1)
  await save('provenance', { text: await panel.innerText(), revision: (await stats(page)).revision })
  console.log('PASS preview, cancel, apply, stale revision, history and readout paths', dir)
})
