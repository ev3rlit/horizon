import assert from 'node:assert/strict'
import { offline } from '../../scripts/offline-play.mjs'
import { repeatRestarts, restarts } from '../../scripts/play-restarts.mjs'

import { measure, recordJourney } from '../../scripts/play-metrics.mjs'
const measuring = process.argv.includes('--measure')
const run = await offline('Foxglove')
const { advance, click, press, capture, log } = run
const priority = [
  '여우불',
  '가시 돌진',
  '별빛 화살',
  '태양의 축복',
  '바람 깃털',
  '달빛 파동',
  '나무 방패',
  '숲의 열매',
  '유성우',
  '겨울 샘',
  '가지 번개',
]
const learned = new Map()
function preferred(choices) {
  return (
    priority.find(
      (k) =>
        choices.includes(k) &&
        !(k === '여우불' && learned.get(k) >= 2) &&
        !(k === '가시 돌진' && learned.has(k)),
    ) || choices[0]
  )
}
const peek = () =>
  run.page.evaluate(() => {
    const get = (id) => document.querySelector(id)?.textContent
    return {
      title: get('h1'),
      clock: get('#timer'),
      wave: get('#wave'),
      kills: get('#kills'),
      hp: get('#health'),
      level: get('#level'),
      skills: [...document.querySelectorAll('#rack div')].map((el) => [el.title, el.textContent]),
      choices: [...document.querySelectorAll('.choices b')].map((el) => el.textContent),
      boss: !document.querySelector('#boss').hidden,
      dash: get('#dash b'),
    }
  })
async function keyboardPanel() {
  const focus = () =>
    run.page.evaluate(() => {
      const active = document.activeElement
      if (!active?.closest('[role=dialog]')) return 'outside'
      return active.id || active.getAttribute('role') || active.tagName
    })
  await press('Escape')
  await advance(0)
  assert.equal((await peek()).title, '일시정지')
  log({ pauseFocus: await focus() })
  await capture('pause-keys')
  assert.notEqual(await focus(), 'outside')
  for (const key of ['Tab', 'Tab', 'Shift+Tab']) {
    await press(key)
    assert.equal(await focus(), 'again')
  }
  await press('Enter')
  await advance(0)
  assert.ok(await run.page.locator('#hint').isVisible())
}
async function saveAndReturn(name) {
  const before = await peek()
  await click('#save')
  assert.match(await run.page.locator('#save').textContent(), /저장 완료/)
  await capture(name + '-saved')
  await run.open()
  assert.ok(await run.page.locator('#resume').isVisible())
  await capture(name + '-resume')
  await click('#resume')
  await advance(0)
  const after = await peek()
  if (before.title === '일시정지') delete before.title
  if (after.title === undefined) delete after.title
  assert.deepEqual(after, before)
  assert.equal(await run.page.evaluate(() => window.playback.audio.started), 0)
  log({ restored: after })
  await capture(name + '-loaded')
  if (name === 'choice') {
    await press('Space')
    await advance(0)
    assert.deepEqual(await peek(), after)
    await press('Shift+Tab')
    assert.equal(await run.page.evaluate(() => document.activeElement?.id), 'save')
    await press('Tab')
    assert.equal(
      await run.page.evaluate(() => document.activeElement?.matches('.choices button:first-child')),
      true,
    )
    await capture('choice-keys')
  }
}
async function retry() {
  await click('#again')
  await advance(0)
  assert.ok(await run.page.locator('#hint').isVisible())
  assert.equal(await run.page.locator('.damage,#map i,.choices button').count(), 0)
  const f = await peek()
  assert.equal(f.clock, '00:00')
  assert.equal(f.kills, '0')
  assert.equal(f.hp, '100 / 100')
  return run.resources()
}
async function profile() {
  // Resume the same player checkpoint (49 monsters, next dash ready) each time.
  await press('Escape')
  await advance(0)
  await click('#save')
  assert.match(await run.page.locator('#save').textContent(), /저장 완료/)
  await capture('performance-save')
  for (const name of ['crowd-a', 'crowd-b', 'dash-live']) {
    const record = name === 'dash-live'
    await measure(
      run,
      name,
      async (page) => {
        await click('#resume')
        await page.mouse.move(640, 400)
        await page.mouse.down()
        await page.mouse.move(540, 400)
        await press('Space')
        const start = Date.now()
        let dash = 1,
          held = true
        while (Date.now() - start < 5400) {
          await page.waitForTimeout(80)
          if (await page.locator('.choices').isVisible()) {
            if (held) await page.mouse.up()
            held = false
            if (record) await page.waitForTimeout(340)
            await press('Digit1')
            continue
          }
          if (!held) {
            await page.mouse.move(640, 400)
            await page.mouse.down()
            held = true
          }
          const elapsed = Date.now() - start
          const a = Math.PI + elapsed / 1400
          await page.mouse.move(640 + 100 * Math.cos(a), 400 + 100 * Math.sin(a))
          if (elapsed > 1600 * dash) {
            await press('Space')
            dash++
          }
        }
        await page.mouse.up()
        await page.waitForTimeout(120)
        const state = await peek()
        assert.ok(Number(state.kills) > 97)
        log({ realtime: name, state })
      },
      {
        record,
        ready: async (page) => {
          await page.locator('#loading').waitFor({ state: 'hidden' })
          await page.locator('#resume').waitFor()
          await page.waitForTimeout(300)
        },
      },
    )
  }
}

async function fight() {
  let held = false,
    middle = false,
    boss = false,
    wounded = false,
    attacked = false
  const release = async () => {
    if (held) {
      await run.page.mouse.up()
      log({ pointer: 'up' })
    }
    held = false
  }
  for (let i = 0; i < 1200; i++) {
    const f = await peek()
    if (f.title) {
      await release()
      if (!f.choices.length) {
        log({ ending: f, wounded, attacked, boss, middle })
        console.log('moving', f.title, f.clock, f.kills, f.hp, [...learned])
        await capture('ending')
        assert.equal(f.title, '숲을 지켜냈어요')
        assert.ok(middle && boss && wounded && attacked)
        assert.ok(learned.has('여우불') && learned.has('가시 돌진'))
        return
      }
      if (!learned.size) await saveAndReturn('choice')
      const pick = preferred(f.choices)
      const index = f.choices.indexOf(pick)
      if (pick === '여우불' && !learned.has(pick)) await capture('pact')
      learned.set(pick, (learned.get(pick) || 0) + 1)
      log({ choice: pick, before: f })
      if (learned.size === 1) await click('.choices button:nth-child(' + (index + 1) + ')')
      else await press('Digit' + (index + 1))
      await advance(0)
      i--
      continue
    }
    if (!middle && i >= 345) {
      await release()
      await press('Escape')
      await advance(0)
      const stopped = await peek()
      await advance(150, 12)
      assert.deepEqual(await peek(), stopped)
      await saveAndReturn('third-wave')
      middle = true
    }
    if (measuring && i === 409) {
      await release()
      await profile()
      return
    }
    if (!held) {
      await run.page.mouse.move(640, 400)
      await run.page.mouse.down()
      log({ pointer: 'down', at: [640, 400] })
      held = true
    }
    // Turn west through the packed mushrooms as soon as the two blessings combine.
    if (i === 400) await capture('crowd')
    if (i === 666 || i === 687 || i === 708) await capture('warning-' + i)
    const angle = i === 409 ? Math.PI : (i * 9 + 4) / 111
    const point = [640 + 100 * Math.cos(angle), 400 + 100 * Math.sin(angle)]
    await run.page.mouse.move(...point)
    log({ drag: point })
    if (f.boss && !boss) {
      await capture('boss')
      boss = true
    }
    if (Number(f.hp.split('/')[0]) < Number(f.hp.split('/')[1])) wounded = true
    if ((i === 1 || i === 409 || (i > 0 && i % 15 === 0)) && !f.dash) {
      const combo = learned.has('여우불') && learned.has('가시 돌진')
      const record = combo && !attacked && i === 409
      if (record) await capture('dash-0')
      await press('Space')
      if (record) {
        for (let n = 1; n <= 3; n++) {
          await advance(50)
          await capture('dash-' + n)
        }
        const after = await peek()
        assert.ok(Number(after.dash) > 0 && Number(after.dash) < 1.5)
        assert.ok(Number(after.kills) > Number(f.kills))
        log({ dash: { before: f, after } })
        attacked = true
        continue
      }
    }
    await advance(150)
    if (i === 1) await capture('first-move')
    if (i % 100 === 0) {
      console.log('wave', i, f.clock, f.hp, f.kills)
      log({ at: i, hud: f })
    }
  }
  throw Error('unresolved boss')
}
async function touchRun() {
  await run.open({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  await capture('touch')
  assert.ok(
    await run.page.evaluate(() => {
      const resume = document.querySelector('#resume').getBoundingClientRect()
      return (
        resume.height > 0 && resume.bottom < document.querySelector('#hint').getBoundingClientRect().top
      )
    }),
  )
  await click('#sound', true)
  const touch = async (type, points) => {
    await run.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
    log({ type, points })
  }
  await touch('touchStart', [{ x: 100, y: 560, id: 1 }])
  await touch('touchMove', [{ x: 170, y: 560, id: 1 }])
  await advance(150, 3)
  await touch('touchEnd', [])
  await click('#dash', true)
  await advance(100)
  assert.ok(Number((await peek()).dash) > 1)
  await capture('touch-dash')
  assert.equal(await run.page.evaluate(() => window.playback.audio.started), 0)
  await click('#sound', true)
  await touch('touchStart', [{ x: 100, y: 560, id: 2 }])
  await touch('touchMove', [{ x: 158, y: 502, id: 2 }])
  for (let i = 0; i < 60 && !(await peek()).title; i++) await advance(150)
  await touch('touchEnd', [])
  assert.ok(await run.page.evaluate(() => window.playback.audio.started > 0))
  assert.equal((await peek()).choices.length, 3)
  await capture('touch-blessings')
  await click('.choices button:nth-child(2)', true)
  await advance(0)
  assert.equal((await peek()).level, 'Lv.2')
  await click('#pause', true)
  await advance(0)
  await click('#again', true)
  await advance(100)
  assert.ok(!(await peek()).title)
}

async function standStill(attempt) {
  await press('Enter')
  for (let i = 0; i < 125; i++) {
    await advance(150, 32)
    const f = await peek()
    if (f.choices.length) {
      await press('Digit1')
      await advance(0)
    } else if (f.title) {
      log({ attempt, idle: f })
      console.log('still', attempt, f.title, f.clock, f.kills)
      assert.ok(['여정이 끝났어요', '숲을 지켜냈어요'].includes(f.title))
      return f.title
    }
  }
  throw Error('no end screen')
}
async function journey() {
  await run.open()
  log({ seed: 41 })
  await capture('first')
  assert.equal(await run.page.locator('#resume').isVisible(), false)
  await click('#sound')
  assert.equal(await run.page.locator('#sound').getAttribute('aria-label'), '소리 켜기')
  await click('#sound')
  assert.equal(await run.page.locator('#sound').getAttribute('aria-label'), '소리 끄기')
  await keyboardPanel()
  await fight()
  if (!measuring) {
    await retry()
    await capture('retry')
    const repeats = Number(process.env.REPLAYS || 3)
    for (let i = 0; i < repeats; i++) {
      const ending = await standStill(i)
      // The first three retries start at seeds 42–44. Later seeds may win
      // even with the first blessing and no movement.
      if (i < 3) assert.equal(ending, '여정이 끝났어요')
      if (!i) await capture('loss')
      await retry()
    }
    await touchRun()
  }
  assert.deepEqual(run.errors, [])
  console.log('offline journey passed', run.output)
}
async function film() {
  await recordJourney(
    run,
    41,
    (page) => page.locator('#loading').waitFor({ state: 'hidden' }),
    async ({ page, wait, report }) => {
      let held = false,
        phase = 0,
        nextDash = 0.15,
        wave = ''
      const start = performance.now()
      let last = start
      while (performance.now() - start < 195000) {
        const state = await peek()
        if (state.title) {
          if (held) {
            await page.mouse.up()
            log({ pointer: 'up' })
            held = false
          }
          if (!state.choices.length) {
            await report('ending', state)
            assert.equal(state.title, '숲을 지켜냈어요')
            return
          }
          const pick = preferred(state.choices)
          await report('blessing', [state.clock, pick, state.kills, state.hp])
          learned.set(pick, (learned.get(pick) || 0) + 1)
          await wait(pick === '여우불' || pick === '가시 돌진' ? 1160 : 760)
          await press('Digit' + (1 + state.choices.indexOf(pick)))
          await wait(57)
          last = performance.now()
          continue
        }
        if (state.wave !== wave) {
          wave = state.wave
          await report('wave', state)
        }
        if (!held) {
          await page.mouse.move(640, 400)
          await page.mouse.down()
          log({ pointer: 'down', at: [640, 400] })
          held = true
        }
        const now = performance.now()
        phase += (now - last) / 1000
        last = now
        const angle = (phase * 60) / 111
        const point = [640 + 100 * Math.cos(angle), 400 + 100 * Math.sin(angle)]
        await page.mouse.move(...point)
        log({ drag: point })
        if (!state.dash && phase >= nextDash) {
          await press('Space')
          nextDash = phase + (learned.has('여우불') && learned.has('가시 돌진') ? 1.72 : 2.64)
        }
        await wait(68)
      }
      throw Error('unresolved boss')
    },
  )
}
try {
  if (restarts) await repeatRestarts(run, { play: standStill, reset: retry })
  else if (process.argv.includes('--journey')) await film()
  else await journey()
} finally {
  await run.close()
}
