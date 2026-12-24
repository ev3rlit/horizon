import assert from 'node:assert/strict'
import { offline } from '../../scripts/offline-play.mjs'
import { repeatRestarts, restarts } from '../../scripts/play-restarts.mjs'
import { measure, recordJourney } from '../../scripts/play-metrics.mjs'
const session = await offline('Saltwake')
const { click, advance, press, capture, log } = session
const measuring = process.argv.includes('--measure')
const inspect = () =>
  session.page.evaluate(() => {
    const value = (k) => document.querySelector(k)?.textContent.trim()
    return {
      watch: value('#watch'),
      fleet: value('#fleet'),
      light: value('#lamp'),
      silver: value('#silver'),
      echo: value('#echo'),
      boss: value('#boss span'),
      north: value('#north-count'),
      south: value('#south-count'),
      towers: [...document.querySelectorAll('.filled')].map((e) => e.title),
      ending: document.querySelector('#ending').open ? value('#ending h2') : null,
    }
  })
async function checkpoint(name) {
  await click('#save')
  await advance(0)
  assert.match(await session.page.locator('#toast').innerText(), /저장 완료/)
  const match = await inspect()
  await capture(name + '-saved')
  log({ save: name, match })
  await restore(match, name)
  return match
}
async function restore(match, name) {
  await session.open()
  await click('#resume')
  await advance(0)
  assert.deepEqual(await inspect(), match)
  assert.equal(await session.page.evaluate(() => window.playback.audio.started), 0)
  await capture(name + '-restored')
  log({ restore: match })
}
async function steps(n) {
  if (n >= 5) await advance(250, Math.floor(n / 5))
  if (n % 5) await advance((n % 5) * 50)
}
async function buy(spot, kind) {
  await click('#reef-' + spot)
  if (kind) await click('[data-pick=' + kind + ']')
  else await click('[data-pick=upgrade]')
  await advance(0)
  if (!spot && kind === 'fire') await capture('mortar')
  await click('#confirm')
  await advance(0)
}
async function signal(lane) {
  await click('#' + lane)
  await advance(0)
  const before = await inspect()
  await click('#confirm')
  await advance(0)
  assert.equal(Number((await inspect()).echo.split('/')[0]), Number(before.echo.split('/')[0]) - 3)
}
async function normal(name, action) {
  for (const trial of ['a', 'b', 'live'])
    await measure(
      session,
      name + '-' + trial,
      async (page) => {
        await click('#resume')
        await page.waitForTimeout(300)
        await action(page)
        log({ realTime: name, trial, match: await inspect() })
      },
      {
        record: trial === 'live',
        ready: async (page) => {
          await page.locator('#resume').waitFor()
          await page.waitForTimeout(260)
        },
      },
    )
}
async function retry() {
  await click('#again')
  await advance(0)
  const fresh = await inspect()
  assert.equal(fresh.light, '8/8')
  assert.equal(fresh.silver, '98')
  assert.equal(fresh.echo, '3/6')
  assert.deepEqual(fresh.towers, [])
  assert.equal(fresh.ending, null)
  return session.resources()
}
async function touch() {
  for (const [name, width, height] of [
    ['portrait', 390, 844],
    ['small', 360, 640],
    ['landscape', 844, 390],
    ['tablet', 768, 840],
  ]) {
    await session.open({ viewport: { width, height }, hasTouch: true, reducedMotion: 'reduce' })
    const check = async (state) => {
      await advance(100)
      await session.layout(name + '-' + state, 'button,.detail')
    }
    await check('home')
    await click('#sound', true)
    await click('#new', true)
    await check('plan')
    await click('#reef-2', true)
    await click('[data-pick=fire]', true)
    await check('pick')
    await click('#confirm', true)
    await click('#reef-5', true)
    await click('#confirm', true)
    // A faster second tap in the same place counts as a double tap.
    await session.page.waitForTimeout(600)
    await click('#start', true)
    await advance(200, 18)
    await check('fleet')
    await click('#north', true)
    await check('preview')
    await click('#confirm', true)
    await advance(100, 4)
    await check('reverse')
    assert.match((await inspect()).north, /역류/)
    assert.equal(await session.page.evaluate(() => window.playback.audio.started), 0)
    await click('#sound', true)
    assert.ok(await session.page.evaluate(() => window.playback.audio.started > 0))
  }
}
async function keyboardOrder(first) {
  const focused = () => session.page.evaluate(() => document.activeElement?.id)
  await press('Digit3')
  await advance(0)
  assert.ok(await session.page.locator('#orders').isVisible())
  // A focused control owns Enter. Asking for help should never buy a tower.
  for (let n = 0; n < 20 && (await focused()) !== 'book'; n++) await press('Tab')
  assert.equal(await focused(), 'book')
  await press('Enter')
  await advance(0)
  const after = await inspect()
  log({ keyboardHelp: after })
  await capture('order-help')
  assert.deepEqual(after, first)
  assert.ok(await session.page.locator('#guide').isVisible())
  await press('Escape')
  await session.page.locator('#guide').waitFor({ state: 'hidden' })
  assert.ok(await session.page.locator('#orders').isVisible())
  await press('Digit2')
  assert.equal(await focused(), 'confirm')
  await press('Escape')
  assert.equal(await focused(), 'reef-2')
  await advance(0)
  assert.deepEqual(await inspect(), first)
}
// M1 of the declared screen flow. Every step reads the visible interface.
async function orders() {
  const at = () => session.page.evaluate(() => document.activeElement?.id)
  const shown = (selector) => session.page.locator(selector + ':visible').count()
  const settle = () => advance(0)
  await session.open()
  await click('#new')
  await settle()
  const first = await inspect()
  assert.deepEqual([first.silver, first.towers, await shown('#orders')], ['98', [], 0])
  await click('#reef-2')
  assert.match(await session.page.locator('#confirm').textContent(), /42/)
  assert.match(await session.page.locator('#orders .detail').textContent(), /사거리 158/)
  // Asking again for the same reef keeps the one window and the picked tower.
  await click('[data-pick=fire]')
  await click('#reef-2')
  assert.equal(await shown('#orders'), 1)
  assert.equal(await session.page.locator('[data-pick=fire]').getAttribute('aria-pressed'), 'true')
  await click('[data-pick=bolt]')
  await click('#book')
  assert.equal(await shown('#guide'), 1)
  assert.ok(await session.page.evaluate(() => document.activeElement.closest('#guide') !== null))
  // The browser makes the page behind inert. The flow must refuse as well.
  await session.page.evaluate(() => document.querySelector('#confirm').click())
  await settle()
  assert.deepEqual(await inspect(), first)
  await capture('m1-help-over-order')
  await press('Escape')
  assert.deepEqual([await shown('#guide'), await shown('#orders'), await at()], [0, 1, 'book'])
  await press('Escape')
  await settle()
  assert.deepEqual([await shown('#orders'), await at()], [0, 'reef-2'])
  assert.deepEqual(await inspect(), first)
  const built = async (label) => {
    await settle()
    const now = await inspect()
    log({ confirmed: label, now })
    assert.deepEqual([now.silver, now.towers], ['56', ['3번 작살탑 1단계']], label)
    assert.match(await session.page.locator('#start').textContent(), /밀물 맞이/, label)
    return now
  }
  await click('#reef-2')
  const box = await session.page.locator('#confirm').boundingBox()
  await session.page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  await built('double click')
  assert.equal(await shown('#orders'), 0)
  await session.open({ hasTouch: true })
  await click('#new', true)
  await click('#reef-2', true)
  const spot = await session.page.locator('#confirm').boundingBox()
  for (let n = 0; n < 2; n++)
    await session.page.touchscreen.tap(spot.x + spot.width / 2, spot.y + spot.height / 2)
  await built('double tap')
  await session.open()
  await click('#new')
  await press('Digit3')
  assert.equal(await at(), 'confirm')
  for (let n = 0; n < 3; n++) await press('Enter')
  await built('repeated Enter')
  await press('Escape')
  // A paused voyage stays paused after both windows have closed.
  await click('#start')
  await steps(20)
  await click('#pause')
  await click('#reef-5')
  await click('#book')
  await press('Escape')
  await press('Escape')
  const paused = await inspect()
  await steps(20)
  assert.deepEqual(await inspect(), paused)
  assert.match(await session.page.locator('#start').textContent(), /계속하기/)
  // Break the next window while it is being drawn. Only the drawing repeats.
  await session.page.evaluate(() => {
    document.createElementNS = () => {
      throw Error('forced display failure')
    }
  })
  await click('#reef-5')
  await capture('m1-redraw')
  assert.equal(await shown('#redraw'), 1)
  await session.page.evaluate(() => delete document.createElementNS)
  await click('#redraw')
  assert.match(await session.page.locator('#confirm').textContent(), /42/)
  assert.deepEqual(await inspect(), paused)
  await click('#cancel')
  await settle()
  assert.deepEqual(await inspect(), paused)
  console.log('declared order and help flow passed')
}
async function breach() {
  await click('#start')
  await steps(700)
  const { ending } = await inspect()
  assert.equal(ending, '밀물에 잠긴 등대')
  return ending
}
const choices = [
  { invest: [], bells: [[295, 'south']], duration: 396 },
  { invest: [[2]], bells: [[153, 'south']], duration: 522 },
  {
    invest: [[5]],
    bells: [
      [213, 'north'],
      [364, 'south'],
      [505, 'south'],
    ],
    duration: 558,
  },
  {
    invest: [
      [4, 'bolt'],
      [7, 'bolt'],
    ],
    bells: [[288, 'north']],
    duration: 653,
  },
  {
    invest: [[3, 'bolt'], [6, 'bolt'], [4]],
    bells: [
      [216, 'north'],
      [296, 'north'],
    ],
    duration: 806,
  },
]
const lastBell = 487
async function main() {
  await session.open()
  log({ seed: 73 })
  await session.layout('home')
  await click('#book')
  await capture('guide')
  await click('#guide button')
  await click('#new')
  await advance(0)
  await session.layout('first')
  const first = await inspect()
  await keyboardOrder(first)
  await click('#reef-2')
  await click('[data-pick=fire]')
  await advance(0)
  await session.layout('build')
  await press('Escape')
  await advance(0)
  assert.deepEqual(await inspect(), first)
  assert.equal(await session.page.evaluate(() => window.playback.audio.started), 0)
  await press('Digit3')
  await press('Digit2')
  await press('Enter')
  await advance(0)
  assert.deepEqual((await inspect()).towers, ['3번 불항아리 1단계'])
  await buy(5, 'bolt')
  await capture('batteries')
  await click('#reef-1')
  assert.match(await session.page.locator('#confirm').textContent(), /부족/)
  await click('#cancel')
  for (const [i, w] of choices.entries()) {
    for (const lot of w.invest) await buy(...lot)
    const f = await inspect()
    log({ wave: i + 1, f })
    console.log('sail', i + 1, f.silver, f.light, f.echo)
    assert.ok(f.watch.startsWith(String(i + 1) + ' / 5'))
    await click('#start')
    let at = 0
    async function until(target) {
      assert.ok(target >= at)
      await steps(target - at)
      at = target
    }
    if (!i) {
      await until(100)
      await capture('first-shot')
      await press('KeyQ')
      await advance(0)
      const f = await inspect()
      await advance(250, 10)
      assert.deepEqual(f, await inspect())
      await press('Escape')
      assert.deepEqual(f, await inspect())
    }
    if (i === 2) {
      await until(159)
      await session.layout('crowd')
      const match = await checkpoint('crowd')
      if (measuring) {
        await normal('crossing', async (page) => {
          await click('#pause')
          await page.waitForTimeout(2410)
          await click('#north')
          await page.waitForTimeout(540)
          await click('#confirm')
          await page.waitForTimeout(3250)
        })
        await restore(match, 'after-metrics')
      }
      await click('#pause')
    }
    for (const [t, lane] of w.bells) {
      await until(t)
      if (i === 4 && t === 216) await capture('whale')
      await signal(lane)
    }
    if (i === 4) {
      await until(lastBell)
      await capture('critical')
      const match = await checkpoint('bell')
      if (measuring) {
        await normal('last-bell', async (page) => {
          await click('#north')
          await page.waitForTimeout(720)
          await click('#confirm')
          await click('#pause')
          await page.waitForTimeout(5070)
        })
        return
      }
      await click('#pause')
      await steps(640)
      const lost = await inspect()
      log({ lost })
      assert.equal(lost.ending, '밀물에 잠긴 등대')
      assert.match(await session.page.locator('#epilogue').textContent(), /왕관고래/)
      await capture('loss')
      await retry()
      await restore(match, 'second-chance')
      await click('#north')
      await advance(0)
      await session.layout('ring-0')
      await click('#confirm')
      await click('#pause')
      for (let n = 1; n <= 6; n++) {
        await until(lastBell + n * 3)
        await capture('ring-' + n)
      }
    }
    await until(w.duration)
  }
  const victory = await inspect()
  log({ victory })
  assert.equal(victory.ending, '해협에 아침이 왔다')
  assert.equal(victory.light, '8/8')
  assert.match(await session.page.locator('#tally').textContent(), /109척/)
  await session.layout('win')
  await retry()
  await capture('retry')
  for (let j = 0; j < 3; j++) {
    await breach()
    await retry()
  }
  await touch()
  console.log('offline victory, breach and retries passed')
}
// Swapping the opening reefs produces the largest crossing in the 48
// strategy trials. Play to it independently of the last-bell branch.
async function crowdedWatch() {
  await session.open()
  await click('#new')
  await advance(0)
  await buy(5, 'fire')
  await buy(2, 'bolt')
  for (const [bell, duration, upgrade] of [
    [350, 407, 5],
    [191, 557, 2],
  ]) {
    await click('#start')
    await steps(bell)
    await signal('south')
    await steps(duration - bell)
    await buy(upgrade)
  }
  await click('#start')
  await steps(172)
  const peak = await inspect()
  assert.deepEqual([peak.fleet, peak.north, peak.south], ['남은 배 27척', '북 · 14척', '남 · 13척'])
  assert.deepEqual([peak.light, peak.silver, peak.echo], ['8/8', '31', '4/6'])
  await session.layout('peak')
  const match = await checkpoint('peak')
  if (measuring) {
    await normal('peak', async (page) => {
      await click('#pause')
      await page.waitForTimeout(800)
      await click('#north')
      await page.waitForTimeout(640)
      await click('#confirm')
      await page.waitForTimeout(750)
      assert.match((await inspect()).north, /역류/)
      await page.waitForTimeout(2500)
    })
    await restore(match, 'peak-after-metrics')
  }
  await click('#pause')
  await steps(16)
  await signal('north')
  await steps(80)
  await signal('south')
  await steps(188)
  await signal('north')
  await steps(190)
  const next = await inspect()
  assert.match(next.watch, /^4 \/ 5/)
  assert.deepEqual([next.light, next.silver, next.echo], ['8/8', '117', '2/6'])
  log({ peak, afterPeak: next })
  await capture('peak-cleared')
}
async function film() {
  await recordJourney(
    session,
    73,
    (page) => page.locator('#new').waitFor(),
    async ({ page, wait, report }) => {
      await click('#new')
      for (const [i, w] of choices.entries()) {
        await wait(1180)
        const before = await inspect()
        assert.ok(before.watch.startsWith(String(i + 1) + ' / 5'))
        await report('watch', before)
        for (const [spot, kind] of i
          ? w.invest
          : [
              [2, 'fire'],
              [5, 'bolt'],
            ]) {
          await click('#reef-' + spot)
          await wait(340)
          if (kind === 'fire') await click('[data-pick=fire]')
          await wait(720)
          await click('#confirm')
          await wait(460)
        }
        await wait(640)
        assert.equal(await page.locator('#speed').textContent(), '×1')
        await click('#start')
        // Use the normal speed UI. Aim for the same bell windows as the
        // accelerated run and recheck the actual cooldown on screen.
        let start = performance.now()
        const bells = i === 4 ? [...w.bells, [lastBell, 'north']] : w.bells
        for (const [tick, lane] of bells) {
          await wait(start + tick * 50 + 12 - performance.now())
          const button = '#' + lane
          await page.locator(button + ':not(.dim)').waitFor({ timeout: 3000 })
          const pause = performance.now()
          await click(button)
          await wait(180)
          const detail = await page.locator('#orders .detail').textContent()
          await report('reversal', [i + 1, tick, lane, detail, (await inspect()).echo])
          await wait(i === 4 ? 940 : 650)
          await click('#confirm')
          start += performance.now() - pause
        }
        await page.waitForFunction(
          (expected) =>
            document.querySelector('#ending').open ||
            document.querySelector('#watch').textContent.startsWith(expected),
          String(i + 2) + ' / 5',
          { timeout: 48000 },
        )
        if ((await inspect()).ending) break
      }
      const end = await inspect()
      await report('ending', end)
      assert.equal(end.ending, '해협에 아침이 왔다')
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
      play: breach,
      reset: retry,
    })
  else if (process.argv.includes('--journey')) await film()
  else if (process.argv.includes('--orders')) await orders()
  else {
    await orders()
    await main()
    await crowdedWatch()
  }
} finally {
  await session.close()
}
