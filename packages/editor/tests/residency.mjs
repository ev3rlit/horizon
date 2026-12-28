import assert from 'node:assert/strict'
import { run, ready, stats, settle } from './launch.mjs'
import { add, click, drag, tool, shot, field, loaded } from './actions.mjs'
const tab = (page, n) => page.getByRole('tab', { name: '캔버스 ' + n, exact: true })
const totals = ({ views }) =>
  views.reduce(
    (r, v) => ({
      targets: r.targets + (v.memory?.renderTargets ?? 0),
      bytes: r.bytes + (v.memory?.total ?? 0),
      live: r.live + Number(!!v.memory?.renderTargets),
      devices: r.devices + Number(!!v.device),
    }),
    { targets: 0, bytes: 0, live: 0, devices: 0 },
  )
const visible = async (page, id, after = 0) => {
  await page.waitForFunction(
    ([id, n]) => window.editorMetrics().views.some((v) => v.id === id && v.visible && v.draws > n),
    [id, after],
  )
  await settle(page)
}
await run(async ({ open, dir, save }) => {
  const count = process.env.EXTENDED === '1' ? 18 : 5
  const page = await open(1400, 900, '&lifetime')
  await ready(page)
  const view = tool(page, 'view')
  const original = await view.locator('canvas.scene').elementHandle()
  await view.getByLabel('장면 선택').selectOption('east-guard')
  await view.getByLabel('재생 위치').fill('120')
  await drag(page, view.locator('canvas.scene'), 56, -17)
  const base = await stats(page)
  const gl = base.views[0].device.api === 'WebGL 2'
  const canSuspend =
    gl &&
    (await original.evaluate((el) => !!el.getContext('webgl2')?.getExtension('WEBGL_lose_context')))
  const lost = () => original.evaluate((el) => el.getContext('webgl2').isContextLost())
  const log = [totals(base)]
  const edit = field(page, 'pinned')
  await edit.fill('518')
  for (let i = 1; i < count; i++) {
    await click(page, '새 캔버스')
    await add(page, '월드 뷰포트')
    await visible(page, 'viewport-' + i)
    log.push(totals(await stats(page)))
  }
  const hidden = await stats(page)
  await save('pressure', { log, base, hidden })
  console.log('Views, stages and renderer counters', log)
  assert.equal(hidden.views.filter((t) => t.visible).length, 1)
  assert.equal(hidden.views.length, count)
  assert.ok(totals(hidden).live <= 3, 'at most one visible and two warm views')
  assert.equal(hidden.views[0].parked, true)
  assert.equal(hidden.views[1].parked, true)
  assert.equal(hidden.compiles, base.compiles)
  assert.equal(hidden.installations, base.installations)
  if (!gl || canSuspend) {
    assert.equal(totals(hidden).devices, 3)
    assert.ok(
      log.every((t) => t.devices <= 3),
      'each completed tab switch releases older idle devices',
    )
  }
  if (canSuspend)
    assert.equal(await lost(), true, 'A parked WebGL view must return its context to the browser')
  const start = performance.now()
  await tab(page, 1).click()
  await visible(page, 'view', hidden.views[0].draws)
  const ms = performance.now() - start
  const resumed = await stats(page)
  const state = await original.evaluate((el) => ({
    connected: el.isConnected,
    listeners: window.listenerProbe(el),
  }))
  assert.equal(state.connected, true)
  if (gl) assert.equal(await lost(), false)
  assert.equal(state.listeners, 8)
  assert.equal(resumed.views[0].listeners, base.views[0].listeners)
  assert.equal(resumed.views[0].instance, base.views[0].instance)
  assert.deepEqual(resumed.views[0].pose, base.views[0].pose)
  assert.equal(resumed.time, 5)
  assert.equal(resumed.targets.following, 'east-guard')
  assert.equal(resumed.pendingFrames, 0)
  assert.equal(resumed.loops, 1)
  assert.equal(base.sceneSubscriptions, 1)
  assert.equal(resumed.sceneSubscriptions, base.sceneSubscriptions)
  assert.equal(resumed.subscriptions, base.subscriptions)
  assert.equal(resumed.installations, base.installations)
  assert.equal(resumed.compiles, base.compiles)
  assert.equal(totals(resumed).live, 3)
  await shot(page, dir, 'restored')
  const cold = resumed.views.find((t) => t.parked)
  assert.equal(
    await edit.inputValue(),
    '518',
    'the draft belongs to the tool even after device eviction',
  )
  await edit.press('Enter')
  await loaded(page, 1)
  const changed = await stats(page)
  assert.equal(changed.views.find((v) => v.id === cold.id).draws, cold.draws)
  await tab(page, Number(cold.id.split('-')[1]) + 1).click()
  await visible(page, cold.id, cold.draws)
  const current = await stats(page)
  assert.equal(current.installations, changed.installations)
  assert.equal(current.compiles, changed.compiles)
  for (const n of [4, 2, count, 3, 1, 4, 1]) await tab(page, n).click()
  for (let n = count; n > 1; n--) await click(page, '캔버스 ' + n + ' 닫기')
  await page.waitForFunction(
    (count) => window.editorMetrics().released === count - 1 && window.editorMetrics().views[0].visible,
    count,
  )
  await settle(page)
  const final = await stats(page)
  assert.equal(final.created, count)
  assert.equal(final.views[0].listeners, base.views[0].listeners)
  assert.deepEqual(final.views[0].pose, base.views[0].pose)
  assert.equal(final.loops, 1)
  assert.equal(final.sceneSubscriptions, base.sceneSubscriptions)
  assert.equal(final.subscriptions, base.subscriptions)
  assert.equal(final.pendingFrames, 0)
  assert.equal(final.installations, changed.installations)
  assert.equal(final.compiles, changed.compiles)
  assert.equal(final.views[0].memory.renderTargets, base.views[0].memory.renderTargets)
  assert.equal(await edit.inputValue(), '518')
  await save('report', { base, log, hidden, resumed, ms, changed, current, final, canSuspend })
  console.log(
    'PASS ' +
      count +
      ' tabs, evict hidden stages, restore same canvas, apply shared edit, close ' +
      (count - 1),
    ms.toFixed(1) + 'ms',
    dir,
  )
})
