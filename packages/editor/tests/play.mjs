import assert from 'node:assert/strict'
import { run, ready, stats, settle } from './launch.mjs'
import { add, button, click, closeTool, drag, field, loaded, reveal, shot, tool } from './actions.mjs'
const position = (scope, value) => scope.getByLabel('재생 위치').fill(String(value * 24))
const watch = async (page, fn) => page.waitForFunction(fn)
const gpu = async (page, id) =>
  page.waitForFunction((id) => window.editorMetrics().views.some((v) => v.id === id && v.draws > 0), id)

await run(async ({ open, dir, save }) => {
  const page = await open(1540, 936, '&lifetime')
  await ready(page)
  const view = tool(page, 'view')
  await position(view, 5)
  await settle(page)
  const initial = await stats(page)
  assert.equal(initial.time, 5)
  await add(page, '월드 뷰포트')
  await gpu(page, 'viewport-1')
  const second = tool(page, 'viewport-1')
  const camera = second.locator('canvas.scene')
  const handle = await camera.elementHandle()
  const before = await stats(page)
  assert.equal(before.compiles, initial.compiles)
  assert.equal(before.installations, initial.installations)
  assert.equal(before.loops, initial.loops)
  assert.deepEqual(before.views[1].pose, before.views[0].pose)
  await drag(page, camera, 65, -8)
  const after = await stats(page)
  assert.notDeepEqual(after.views[1].pose, before.views[1].pose)
  assert.deepEqual(after.views[0].pose, before.views[0].pose)
  await click(second, '도구 메뉴')
  await page.getByLabel('도킹 기준').selectOption('view')
  await click(page.getByRole('dialog'), '오른쪽에 도킹')
  await click(page, '전체 배치 맞춤')
  await settle(page)
  await shot(page, dir, 'two-views')
  const pin = field(page, 'pinned')
  await pin.fill('514')
  await pin.press('Enter')
  await loaded(page, 1)
  const changed = await stats(page)
  assert.ok(changed.views.every((v, i) => v.draws > after.views[i].draws))
  assert.equal(changed.installations, 2)
  await closeTool(page, 'viewport-1')
  await watch(page, () => window.editorMetrics().released === 1)
  const detached = await handle.evaluate((el) => {
    const event = new KeyboardEvent('keydown', { code: 'Space', cancelable: true })
    const wheel = new WheelEvent('wheel', { deltaY: 1, cancelable: true })
    return [el.isConnected, el.dispatchEvent(event), el.dispatchEvent(wheel), window.listenerProbe(el)]
  })
  assert.deepEqual(detached, [false, true, true, 0])
  assert.equal((await stats(page)).playing, false)
  await click(page, '도구 추가')
  assert.ok(
    await button(page.getByRole('dialog'), '독립 플레이 추가').isVisible(),
    'isolated play is registered',
  )
  await click(page.getByRole('dialog'), '독립 플레이 추가')
  await watch(page, () => window.editorMetrics().plays.live[0]?.ready)
  const live = tool(page, 'play-1')
  const canvas = await live.locator('canvas.scene').elementHandle()
  const state = async () => (await stats(page)).plays.live[0]
  assert.equal((await state()).time, 0)
  assert.equal((await state()).revision, 1)
  await click(live, '날씨 보기')
  await position(live, 5)
  await settle(page)
  const unmodified = await state()
  assert.equal(unmodified.clouds, changed.clouds)
  await position(live, 2)
  await click(live, '구름 걷기')
  await position(live, 5)
  await settle(page)
  const cleared = await state()
  assert.ok(cleared.clouds < unmodified.clouds)
  assert.equal(cleared.inputs, 1)
  assert.equal((await stats(page)).inputs, 0)
  assert.equal((await stats(page)).clouds, unmodified.clouds)
  assert.equal(
    await live.locator('[data-widget="cloud-percent"]').innerText(),
    Math.round(cleared.clouds * 100) + '%',
  )
  await shot(page, dir, 'play')
  await click(live, '전체 화면')
  await click(live, '전체 화면 닫기')
  assert.equal(await canvas.evaluate((el) => el.isConnected), true)
  await reveal(page, 'pinned')
  await pin.fill('538')
  await pin.press('Enter')
  await loaded(page, 2)
  assert.equal((await state()).revision, 1)
  assert.equal((await state()).inputs, 1)
  await reveal(page, 'play-1')
  assert.equal(await canvas.evaluate((el) => el.isConnected), true)
  await click(live, '최신 월드로 재시작')
  await watch(page, () => window.editorMetrics().plays.live[0]?.revision === 2)
  assert.equal((await state()).inputs, 0)
  assert.equal((await state()).time, 0)
  await click(live, '재생')
  await watch(page, () => window.editorMetrics().plays.live[0].time > 0.15)
  await reveal(page, 'view')
  await watch(
    page,
    () =>
      !window.editorMetrics().plays.live[0].views[0].visible &&
      !window.editorMetrics().plays.live[0].pendingFrames,
  )
  const sleeping = await state()
  await page.waitForTimeout(240)
  assert.equal((await state()).time, sleeping.time)
  await reveal(page, 'play-1')
  await click(live, '화면 밖에서도 실행')
  await reveal(page, 'view')
  await watch(page, () => !window.editorMetrics().plays.live[0].views[0].visible)
  const background = await state()
  await page.waitForFunction((t) => window.editorMetrics().plays.live[0].time > t + 0.2, background.time)
  assert.equal((await state()).views[0].draws, background.views[0].draws)
  assert.equal((await stats(page)).time, 5)
  await reveal(page, 'play-1')
  await closeTool(page, 'play-1')
  await watch(page, () => window.editorMetrics().plays.disposed === 1)
  assert.equal(await canvas.evaluate((el) => window.listenerProbe(el)), 0)
  const end = await stats(page)
  assert.equal(end.plays.live.length, 0)
  assert.equal(end.plays.released.subscriptions, 0)
  assert.equal(end.plays.released.pendingFrames, 0)
  assert.equal(end.plays.released.released, 1)
  await add(page, '게임 UI')
  const ui = tool(page, 'ui-1')
  await click(ui, '날씨 보기')
  assert.equal(
    await ui.locator('[data-widget="cloud-percent"]').innerText(),
    Math.round(unmodified.clouds * 100) + '%',
  )
  await shot(page, dir, 'ui')
  await closeTool(page, 'ui-1')
  await settle(page)
  const complete = await stats(page)
  assert.equal(complete.subscriptions, initial.subscriptions)
  await save('lifecycle', {
    initial,
    before,
    after,
    changed,
    detached,
    unmodified,
    cleared,
    sleeping,
    background,
    complete,
  })
  console.log('PASS shared cameras, independent game, TSX, release', dir)
})
