import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { PNG } from 'pngjs'
import { parse } from 'yaml'
import { compileWorlds, evaluateWorlds } from 'everlight-engine/worlds'
import { onSite } from './multi-world-browser-kit.mjs'

function changes(a, b, rect) {
  assert.equal(a.width, b.width)
  assert.equal(a.height, b.height)
  let changed = 0
  for (let y = rect.y; y < rect.y + rect.height; y++)
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const i = 4 * (y * a.width + x)
      if (
        Math.abs(a.data[i] - b.data[i]) +
          Math.abs(a.data[i + 1] - b.data[i + 1]) +
          Math.abs(a.data[i + 2] - b.data[i + 2]) >
        6
      )
        changed++
    }
  return changed
}

const plan = compileWorlds(parse(await readFile('examples/multi-world-runtime/project.yaml', 'utf8')))
function compareHeadless(saved, trace, inputs = []) {
  // Same seed, action boundaries and tick count. Wall-time fractions are
  // scheduler inputs, so compare all simulation data and observable outputs.
  const live = plan.create()
  try {
    const h = live.instantiate('battle', 'game', 71)
    live.start(h)
    live.pause(h)
    let steps = 0,
      cursor = 0
    for (const { tick, kind, name } of trace) {
      if (kind !== 'input') continue
      const target = Math.round((tick * 60) / 1e6)
      if (target > steps) live.step(h, target - steps)
      steps = target
      const row = inputs[cursor++]
      assert.equal(row.event, name)
      live.post(h, name, row.value, row.target && live.entity(h, row.target.id))
    }
    assert.equal(cursor, inputs.length)
    if (saved.clock.steps > steps) live.step(h, saved.clock.steps - steps)
    const events = (rows) => rows.filter((row) => row.kind === 'output')
    assert.deepEqual(JSON.parse(JSON.stringify(live.snapshot(h).simulation)), saved.simulation)
    assert.deepEqual(events(live.trace(h)), events(trace))
    assert.equal(live.profile(h).frames.count, 0)
    return { steps: saved.clock.steps, inputs, events: events(trace), headless: live.profile(h) }
  } finally {
    live.close()
  }
}

await onSite('game', async ({ page, cli, click, capture, save, report, workers, graphics }) => {
  const visible = (selector) => page.locator(selector).waitFor()
  const time = (id) =>
    page
      .locator('#' + id + '-time')
      .getAttribute('data-time')
      .then(Number)
  const times = async () => ({ battle: await time('battle'), preview: await time('preview') })
  const snapshot = () => cli(['snapshot', 'game@1'])
  const trace = () => cli(['trace', 'game@1'])
  const choose = async (id) => {
    await click('[data-helmet="' + id + '"]')
    await visible('#portrait[data-helm="' + id + '"]')
    await visible('[data-helmet="' + id + '"][aria-pressed="true"]')
  }
  const state = async (status) => {
    await click('#pause-game')
    await visible('#field[data-state="' + status + '"]')
  }
  const advancePreview = async (seconds = 0.4) => {
    await page.waitForFunction(
      (t) => Number(document.querySelector('#preview-time').dataset.time) >= t,
      (await time('preview')) + seconds,
    )
  }
  const stop = async () => {
    await click('#finish')
    await visible('#loading button')
    const final = JSON.parse(await page.locator('body').getAttribute('data-final'))
    await save('released', final)
    assert.ok(
      Object.values(final.stats).every((n) => n === 0),
      JSON.stringify(final),
    )
    assert.deepEqual(final.created, final.released)
    if (final.render) {
      assert.equal(final.render.geometries, 0)
      assert.equal(final.render.textures, 0)
    }
    for (let i = 0; i < 100 && workers.some((w) => !w.closed); i++) await delay(30)
    assert.ok(workers.every((w) => w.closed))
    return final.stats
  }
  await page.waitForFunction(() => Number(document.querySelector('#battle-time').dataset.time) >= 2)
  await capture('01-duel')
  const start = await report('initial')
  assert.equal(start.stats.worlds, 3)
  assert.equal(start.stats.connections, 6)
  if (graphics === 'canvas') {
    assert.equal(start.device, 'Canvas 2D')
    assert.equal(start.created.devices, 0)
    await state('paused')
    await choose(2)
    await visible('#portrait-flat svg')
    await capture('02-flat')
    await click('#confirm')
    await visible('#sell')
    await state('running')
    await visible('#field[data-equipped="1"]')
    return { device: start.device, final: await stop() }
  }
  assert.equal(start.created.devices, 1)
  assert.equal(start.stats.references, 4)
  assert.equal(start.created.knight, 1)
  assert.equal(start.created.cloth, 1)
  assert.equal(start.created.stages, 2)
  assert.equal(start.created.targets, 1)
  assert.ok(start.render.triangles > 0)
  if (graphics === 'swiftshader') assert.match(start.device, /SwiftShader/i)
  // Exercise the extra camera and detach the preview while the battle is running.
  await click('#toggle-camera')
  await visible('#inset')
  const extra = await report('extra-camera')
  assert.equal(extra.stats.references, 6)
  assert.equal(extra.stats.views, 4)
  assert.equal(extra.created.stages, 2)
  assert.equal(extra.created.targets, 2)
  assert.equal(extra.created.knight, 1)
  await capture('02-camera')
  await click('#toggle-camera')
  await click('#hide-preview')
  const single = await report('battle-only')
  assert.equal(single.stats.references, 2)
  assert.equal(single.released.targets, 2)
  assert.equal(single.released.knight, 0)
  await advancePreview()
  await click('#reopen')
  await state('paused')
  const paused = await snapshot()
  assert.ok(paused.simulation.streams.length)
  const headless = compareHeadless(paused, await trace())
  await click('#toggle-map')
  await visible('#tactics')
  await choose(3)
  await capture('03-map')
  await click('#cancel')
  await visible('#portrait[data-helm="1"]')
  assert.equal(await page.locator('#confirm').isDisabled(), true)
  await click('#toggle-map')
  await choose(2)
  await advancePreview(0.3)
  const first = await times()
  const a = PNG.sync.read(await capture('04-frozen-a'))
  await advancePreview(0.37)
  const b = PNG.sync.read(await capture('05-frozen-b'))
  const second = await times()
  assert.equal(first.battle, second.battle)
  assert.ok(second.preview > first.preview)
  const pixels = {
    battle: changes(a, b, { x: 48, y: 176, width: 920, height: 470 }),
    walk: changes(a, b, { x: 1070, y: 386, width: 320, height: 208 }),
  }
  await save('paused-frames', { first, second, pixels })
  assert.equal(pixels.battle, 0)
  assert.ok(pixels.walk > 1600, JSON.stringify(pixels))
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [320, 568],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await advancePreview(0.15)
    const bounds = await page.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect()
      return {
        title: rect('#equipment h2').right,
        clock: rect('.ticking').left,
        bottom: rect('#message').bottom,
        right: rect('#confirm').right,
        controls: rect('#finish').bottom,
        field: rect('#field').bottom,
      }
    })
    if (height <= 500 || width <= 770) assert.ok(bounds.title < bounds.clock, JSON.stringify(bounds))
    assert.ok(
      bounds.bottom <= height && bounds.right <= width && bounds.controls <= bounds.field,
      JSON.stringify(bounds),
    )
    if (width < 1000) await capture('06-' + width + 'x' + height)
  }
  assert.deepEqual(await snapshot(), paused)
  const link = ['equip', '--from', 'preview@2', '--to', 'game@1']
  await cli(['disconnect', ...link])
  await advancePreview()
  assert.equal(await page.locator('#confirm').isDisabled(), true, 'revoked route')
  assert.match(await page.locator('#message').textContent(), /연결/)
  assert.deepEqual(await snapshot(), paused)
  await cli(['connect', ...link])
  await visible('#confirm:enabled')
  await click('#confirm')
  await visible('#sell')
  assert.equal(await page.locator('#confirm').isDisabled(), true)
  const queued = await snapshot()
  assert.deepEqual(queued.simulation, paused.simulation)
  assert.deepEqual(
    queued.inbox.map((item) => [item.event, item.value]),
    [['equip', { helm: 2 }]],
  )
  await capture('07-pending')
  await state('running')
  await visible('#field[data-equipped="1"][data-helm="2"]')
  await page.getByText('황금 날개 장착 완료', { exact: true }).last().waitFor()
  await capture('08-equipped')
  await state('paused')
  const worn = await snapshot()
  const success = await trace()
  const outputs = (rows, name) => rows.filter((e) => e.kind === 'output' && e.name === name)
  assert.equal(outputs(success, 'equipped').length, 1)
  const applied = compareHeadless(worn, success, queued.inbox)
  await click('#save-game')
  await visible('#forecast:enabled')
  await cli(['forget', 'turn'])
  await advancePreview()
  assert.equal(await page.locator('#forecast').isDisabled(), true, 'forgotten slot')
  assert.equal(await page.locator('#restore-game').isDisabled(), true)
  await cli(['snapshot', 'preview@2', '--slot', 'turn'])
  await advancePreview()
  assert.equal(await page.locator('#restore-game').isDisabled(), true, 'wrong role')
  assert.deepEqual(await cli(['snapshot', 'game@1', '--slot', 'turn']), worn)
  await visible('#forecast:enabled')
  await click('#forecast')
  await visible('#outcomes>div:nth-child(2)')
  assert.match(await page.locator('#prediction-state').textContent(), /유지/)
  await capture('09-forecast')
  const rows = await page.locator('#outcomes span').allTextContents()
  const serial = await evaluateWorlds(
    plan,
    worn,
    ['attack', 'defend'].map((id) => ({ id, replay: { steps: 60, inputs: [{ step: 0, event: id }] } })),
  )
  assert.deepEqual(
    rows,
    serial.results.map(
      ({ inspection: { values: v } }) => '내 체력 ' + v['Knight.hp'] + '  ·  상대 ' + v['Knight.foe'],
    ),
  )
  assert.notEqual(rows[0], rows[1])
  await click('#dismiss')
  await advancePreview()
  assert.deepEqual(await snapshot(), worn)
  const predicted = await report('forecast')
  assert.equal(predicted.evaluation.originalUnchanged, true)
  assert.equal(workers.length, 2)
  assert.equal(new Set(predicted.evaluation.runs.map((r) => r.thread)).size, 2)
  assert.deepEqual(
    predicted.evaluation.requests,
    serial.results.map((r) => r.requests),
  )
  await choose(3)
  await click('#confirm')
  await visible('#sell')
  await click('#sell')
  const pending = await snapshot()
  assert.deepEqual(
    pending.inbox.map((i) => i.event),
    ['equip', 'sell'],
  )
  await click('#hide-preview')
  await state('running')
  await visible('#field[data-rejected="1"][data-equipped="1"][data-helm="2"]')
  await click('#reopen')
  await page.locator('#message').filter({ hasText: '장착 거절' }).waitFor()
  await capture('10-denied')
  await click('#attack')
  await click('#defend')
  await advancePreview()
  await state('paused')
  const rejected = await trace()
  for (const name of ['equipped', 'denied', 'sold', 'attack', 'defended'])
    assert.equal(outputs(rejected, name).length, 1, name)
  const after = await snapshot()
  const denied = compareHeadless(after, rejected, [
    ...queued.inbox,
    ...pending.inbox,
    { event: 'attack' },
    { event: 'defend' },
  ])
  assert.ok(after.simulation.tick > worn.simulation.tick)
  await click('#restore-game')
  await page.waitForFunction(
    (t) => Number(document.querySelector('#battle-time').dataset.time) === t,
    worn.simulation.tick / 1e6,
  )
  const list = await cli(['list'])
  const h = list.worlds.find((w) => w.handle.id === 'game').handle
  assert.ok(h.generation > 1)
  assert.equal(list.connections.length, 6)
  assert.deepEqual(await cli(['snapshot', 'game@' + h.generation]), worn)
  assert.equal((await cli(['pause', 'game@1'], 1)).code, 'world.stale')
  await visible('#field[data-rejected="0"][data-equipped="1"][data-helm="2"]')
  await capture('11-restored')
  // Miss a reply on purpose. Regranting it must reconcile the preview
  // without an extra equip or a second manual tick on the paused battle.
  const restoredId = 'game@' + h.generation
  const reply = ['worn', '--from', restoredId, '--to', 'preview@2']
  await choose(1)
  await click('#confirm')
  await visible('#sell')
  await cli(['disconnect', ...reply])
  await cli(['step', restoredId, '--ticks', '1'])
  await advancePreview()
  const completed = await cli(['snapshot', restoredId])
  assert.equal((await cli(['inspect', 'preview@2'])).values['Knight.waiting'], 1)
  await cli(['connect', ...reply])
  await visible('[data-helmet="2"]:enabled')
  const recovered = await cli(['inspect', 'preview@2'])
  assert.equal(recovered.values['Knight.waiting'], 0)
  assert.equal(recovered.values['Knight.confirmed'], 1)
  const equippedAfterReconnect = (await cli(['inspect', restoredId])).values['Knight.equipped']
  assert.equal(equippedAfterReconnect, 2)
  assert.deepEqual(await cli(['snapshot', restoredId]), completed)
  await save('reconnected', { completed, recovered })
  await save('comparison', { headless, applied, denied, success, rejected, rows })
  const final = await stop()
  return {
    device: start.device,
    first,
    second,
    pixels,
    headlessSteps: [headless.steps, applied.steps, denied.steps],
    equip: 1,
    rejected: 1,
    workers: workers.length,
    rows,
    restored: h,
    equippedAfterReconnect,
    final,
  }
})
