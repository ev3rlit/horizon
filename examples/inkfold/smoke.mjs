import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { offline } from '../../scripts/offline-play.mjs'
import { repeatRestarts, restarts } from '../../scripts/play-restarts.mjs'
import { measure, recordJourney } from '../../scripts/play-metrics.mjs'
const session = await offline('Inkfold')
const { click, press, advance, log, capture } = session
const metrics = process.argv.includes('--measure')
const layout = async (name) => session.layout(name, 'button,.chapter,#title,.row,#hint,#event')
const inspect = () =>
  session.page.evaluate(() => {
    const element = (key) => document.getElementById(key)
    const get = (key) => element(key).textContent.trim()
    if (!element('home').hidden) return { page: 'home' }
    if (!element('ending').hidden)
      return { page: 'ending', result: get('result'), record: get('record'), epilogue: get('poem') }
    const common = { hp: Number(get('hp')), ink: Number(get('ink')), charms: Number(get('count')) }
    if (!element('fork').hidden)
      return {
        ...common,
        page: 'fork',
        path: get('next'),
        choices: get('paths'),
        selected: get('choose'),
      }
    return {
      ...common,
      page: 'play',
      location: get('location'),
      turn: get('turn'),
      title: get('title'),
      order: get('queue'),
      hint: get('hint'),
      moves: [...document.querySelectorAll('#cells button:not([hidden])')].map((b) => b.title),
      confirming: !element('response').hidden,
      busy: !element('resolving').hidden,
    }
  })
const audio = () => session.page.evaluate(() => window.playback.audio)
async function settle() {
  await advance(160, 17)
  assert.ok(!(await inspect()).busy)
}
async function restore(match, name) {
  await session.open()
  await click('#resume')
  await advance(80)
  assert.deepEqual(await inspect(), match)
  assert.equal((await audio()).started, 0)
  await layout(name + '-restored')
  log({ restore: name, match })
}
async function save(name) {
  const match = await inspect()
  await click('#save')
  assert.match(await session.page.locator('#note').innerText(), /저장 완료/)
  await capture(name + '-saved')
  log({ save: name, match })
  await restore(match, name)
  return match
}
const route = [
  'across',
  'brook',
  'down',
  16,
  21,
  11,
  'brook',
  'across',
  'brook',
  'down',
  13,
  13,
  'brook',
  7,
  6,
  11,
  13,
  13,
]
const select = (move, touch = false) =>
  click(typeof move === 'string' ? '#' + move : '#tile-' + move, touch)
async function moveAt(i, touch = false) {
  const move = route[i]
  await select(move, touch)
  await advance(60)
  if (move === 'brook') {
    await click('#choose', touch)
    await advance(20)
  } else {
    await click('#confirm', touch)
    await settle()
  }
}
async function began() {
  const state = await inspect()
  assert.equal(state.location, '그믐 나루')
  assert.equal(state.hp, 9)
  assert.equal(state.ink, 2)
  assert.equal(state.charms, 0)
  assert.equal(state.turn, '1 수')
  assert.equal(state.busy, false)
  assert.equal(state.confirming, false)
  return state
}
async function reset(alternate = false) {
  await click(alternate ? '#another' : '#retry')
  await advance(20)
  await began()
  const data = await session.resources()
  assert.equal(data.audio.live, 0)
  return data
}
async function defeat(name) {
  for (let n = 0; n < 18 && (await inspect()).page === 'play'; n++) {
    await press('r')
    await press('Enter')
    await settle()
  }
  const loss = await inspect()
  assert.equal(loss.result, '접힌 날개')
  log({ defeat: loss })
  if (name) await layout(name)
  return loss.result
}
async function journey() {
  await session.open()
  log({ seed: 317 })
  await layout('home')
  assert.equal(await session.page.locator('#resume').isVisible(), false)
  await click('#help')
  await capture('manual')
  await press('Escape')
  await click('#new')
  await advance(70)
  await layout('first')
  const start = await began()
  await advance(200, 150)
  assert.deepEqual(await inspect(), start)
  const focus = () => session.page.evaluate(() => document.activeElement?.id)
  for (let i = 0; i < 18 && (await focus()) !== 'across'; i++) await press('Tab')
  assert.equal(await focus(), 'across')
  await press('Enter')
  assert.equal(await focus(), 'confirm')
  await press('Escape')
  assert.equal(await focus(), 'across')
  assert.deepEqual(await inspect(), start)
  log({ keyboardCancel: await focus() })
  for (const key of ['e', 'ArrowUp', 'ArrowLeft', 'r']) {
    await press(key)
    await advance(20)
    assert.equal((await inspect()).confirming, true)
    await press('Escape')
    assert.deepEqual(await inspect(), start)
  }
  assert.equal((await audio()).started, 0)
  for (const [i, move] of route.entries()) {
    await select(move)
    await advance(30)
    const turn = await inspect()
    log({ i, move, turn })
    if (move === 'brook') {
      assert.equal(turn.page, 'fork')
      if (i === 1) {
        assert.match(turn.choices, /숨 9 → 9/)
        assert.match(turn.choices, /먹 1 → 3/)
        await layout('first-gift')
      }
      if (i === 6) {
        assert.match(turn.choices, /붉은 인주/)
        await save('reward')
      }
      if (i === 12) await layout('last-pass')
      await click('#choose')
      await advance(60)
      const next = await inspect()
      assert.equal(next.charms, turn.charms + 1)
      assert.ok(turn.selected.endsWith('숨 ' + next.hp + '　먹 ' + next.ink))
      console.log(next.location, next.hp, next.ink, next.charms)
      if (i === 8) await layout('crowd')
      if (i === 12) await layout('hart')
      continue
    }
    assert.ok(turn.confirming)
    if (!i) await layout('first-fold')
    if (i === 7 || i === 9 || i === 16) {
      const name = i === 7 ? 'mirror' : i === 9 ? 'sweep' : 'last-cut'
      if (i === 7) {
        assert.match(turn.order, /산울림/)
        assert.match(turn.order, /공격 취소/)
        assert.match(turn.hint, /길 열림/)
      }
      await layout(name + '-before')
      const before = await save(name)
      if (metrics) {
        await normal(name)
        await restore(before, 'measured-' + name)
      }
      if (i === 7 && !metrics) {
        await click('#cancel')
        await click('#down')
        await advance(80)
        await layout('other-way')
        await click('#confirm')
        await settle()
        assert.equal((await inspect()).page, 'play')
        await defeat('loss')
        await reset()
        await restore(before, 'second-chance')
      }
    }
    await click('#confirm')
    if (i === 7 && !metrics) {
      await press('Enter')
      await press('q')
      for (let j = 1; j <= 9; j++) {
        await advance(144)
        await capture('mirror-' + j)
      }
    }
    await settle()
    if (!i) assert.ok((await audio()).started > 0)
    if (i === 7) {
      const result = await inspect()
      assert.equal(result.page, 'fork')
      assert.deepEqual([result.hp, result.ink, result.charms], [8, 1, 2])
    }
    if (i === 16) await capture('wounded')
  }
  const win = await inspect()
  assert.equal(win.result, '달을 놓아주다')
  assert.match(win.record, /317.*14수.*11처치.*숨 7/)
  log({ win })
  await layout('win')
  await reset()
  await layout('retry')
  for (let j = 0; j < 3; j++) {
    await defeat(j === 0 ? 'idle-loss' : undefined)
    await reset(j === 2)
  }
  await click('#pouch')
  assert.match(await session.page.locator('#collection').textContent(), /318/)
  await press('Escape')
  await moveAt(0)
  const newOffer = await inspect()
  assert.equal(newOffer.charms, 0)
  assert.match(newOffer.choices, /붉은 인주/)
  await capture('new-journey')
  console.log('Both endings, fresh journey, suspended move, chosen reward and retries passed')
}
// The first updated resource / reaction and the final playable screen are
// different moments. Observe both boundaries from outside the game bundle.
function watchOrder() {
  const times = (window.orderTiming = {})
  const clock = () => Math.round((performance.now() - times.begin) * 1000) / 1000
  const seen = (id) => document.getElementById(id).getClientRects().length > 0
  const observer = new MutationObserver(() => {
    if (!times.begin) return
    if (times.feedback === undefined && seen('resolving')) {
      times.feedback = clock()
      requestAnimationFrame(() => {
        times.feedbackFrame = clock()
      })
    }
    if (
      times.feedback !== undefined &&
      !seen('resolving') &&
      (seen('moves') || seen('fork') || seen('ending'))
    ) {
      times.settled = clock()
      requestAnimationFrame(() => {
        times.settledFrame = clock()
      })
      observer.disconnect()
    }
  })
  observer.observe(document.body, { subtree: true, attributes: true, childList: true })
  document.getElementById('confirm').addEventListener(
    'click',
    (ev) => {
      if (ev.isTrusted) times.begin = performance.now()
    },
    { capture: true, once: true },
  )
}
async function normal(name) {
  const trials = []
  for (const trial of ['a', 'b', 'live']) {
    await measure(
      session,
      name + '-' + trial,
      async (page, holdFrame) => {
        await click('#resume')
        await page.waitForTimeout(440)
        await click('#cancel')
        await page.waitForTimeout(580)
        await select({ mirror: 'across', sweep: 'down', 'last-cut': 13 }[name])
        await page.waitForTimeout(850)
        await page.evaluate(watchOrder)
        await click('#confirm')
        await page.waitForFunction(() => window.orderTiming.settledFrame !== undefined)
        if (name === 'mirror') await holdFrame?.()
        await page.waitForTimeout(940)
        const now = await inspect()
        const result = await page.evaluate(() => window.orderTiming)
        assert.ok(result.feedback <= result.settled)
        if (name === 'mirror') assert.equal(now.page, 'fork')
        if (name === 'sweep') assert.equal(now.turn, '2 수')
        if (name === 'last-cut') assert.equal(now.turn, '5 수')
        trials.push({ trial, result, now })
        log({ name, trial, result, now })
      },
      {
        record: trial === 'live',
        ready: async (page) => {
          await page.locator('#resume').waitFor()
          await page.waitForTimeout(300)
        },
      },
    )
  }
  await writeFile(join(session.output, name + '-latency.json'), JSON.stringify(trials, null, 2))
}
async function touch() {
  for (const [size, width, height] of [
    ['phone', 390, 844],
    ['compact', 360, 640],
    ['landscape', 844, 390],
    ['tablet', 768, 840],
  ]) {
    await session.open({ viewport: { width, height }, hasTouch: true, reducedMotion: 'reduce' })
    await layout(size + '-home')
    await click('#sound', true)
    await click('#new', true)
    await advance(30)
    await layout(size + '-first')
    for (let i = 0; i < route.length; i++) {
      const m = route[i]
      await select(m, true)
      await advance(50)
      if ([1, 7, 9, 12, 13, 16].includes(i)) await layout(size + '-decision-' + i)
      await click(m === 'brook' ? '#choose' : '#confirm', true)
      await advance(140, 8)
      if ([6, 8, 12].includes(i)) await layout(size + '-chapter-' + i)
    }
    assert.equal((await inspect()).result, '달을 놓아주다')
    assert.equal((await audio()).started, 0)
    await layout(size + '-win')
    await click('#sound', true)
    assert.ok((await audio()).started > 0)
    await click('#retry', true)
    await began()
    await defeat(size + '-loss')
  }
}
async function film() {
  await recordJourney(
    session,
    317,
    (page) => page.locator('#new').waitFor(),
    async ({ page, wait, report }) => {
      await click('#new')
      for (const [i, move] of route.entries()) {
        await wait(i === 0 ? 1570 : move === 'brook' ? 1120 : 650)
        await select(move)
        if (move === 'brook') {
          await wait(1230)
          const state = await inspect()
          assert.equal(state.page, 'fork')
          await report('fork', state.selected)
          await click('#choose')
        } else {
          await wait(i === 7 ? 2100 : 920)
          const state = await inspect()
          assert.ok(state.confirming)
          await report('turn', [state.location, state.turn, move, state.hint])
          await click('#confirm')
          await page.locator('#resolving').waitFor({ state: 'hidden', timeout: 8000 })
          await wait(145)
        }
      }
      await page.locator('#ending').waitFor()
      const end = await inspect()
      await report('ending', end)
      assert.equal(end.result, '달을 놓아주다')
      assert.match(end.record, /317.*14수.*11처치.*숨 7/)
    },
  )
}
try {
  if (restarts)
    await repeatRestarts(session, {
      start: async () => {
        await click('#new')
        await advance(0)
      },
      play: () => defeat(),
      reset,
    })
  else if (process.argv.includes('--journey')) await film()
  else {
    await journey()
    if (!metrics) await touch()
  }
} finally {
  await session.close()
}
