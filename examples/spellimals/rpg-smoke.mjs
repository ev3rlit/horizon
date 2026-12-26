// Play the same offline file a player opens. Only the frame clock is accelerated.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { blockedControls, sizes } from './rpg-layout.mjs'
import { offline } from '../../scripts/offline-play.mjs'

const arg = process.argv[2]
const audit = arg === 'screens'
const openField = arg === 'open'
const roam = arg === 'free'
assert.ok(
  (roam || openField || audit || /^P[1-6]$/.test(arg)) && process.argv.length === 3,
  'Choose P1 through P6, screens, open or free',
)
const phase = audit ? 5 : Number(arg[1])
process.env.GAME_HTML ??= fileURLToPath(
  new URL('../../artifacts/spellimals/SpellimalsRPG.html', import.meta.url),
)
const s = await offline('SpellimalsRPG', { reducedMotion: 'reduce' })
const root = '#rpg'
let route = 'A'
const page = () => s.page
const ctl = (id) => '[data-go="' + id + '"]'
const inView = () => page().locator(root).getAttribute('data-screen')
const words = () => page().locator(root).innerText()
const expected = [
  'Title',
  'Slots',
  'Field',
  'Talk',
  'Reward',
  'Journal',
  'Map',
  'Quest',
  'Member',
  'Edit',
  'Party',
  'Practice',
  'Shop',
  'Archive',
  'Gate',
  'Battle',
  'Result',
  'Record',
  'Settings',
  'Ending',
]
const measured = new Set()
const blocked = []
async function measure() {
  const name = await inView()
  if (!name || measured.has(name)) return
  measured.add(name)
  for (const [width, height] of sizes) {
    await page().setViewportSize({ width, height })
    await s.advance(0)
    const buttons = await blockedControls(page())
    const row = { screen: name, width, height, buttons }
    s.log(row)
    if (buttons.length) blocked.push(row)
    if (expected.includes(name)) await s.capture(name + '-' + width)
  }
  await page().setViewportSize({ width: sizes[0][0], height: sizes[0][1] })
  await s.advance(0)
  console.log(name, JSON.stringify(blocked.filter((v) => v.screen === name)))
}
async function ready() {
  await page().waitForFunction(
    () =>
      document.getElementById('rpg')?.getAttribute('aria-busy') !== 'true' &&
      document.querySelector('#rpg button'),
    null,
    { polling: 20 },
  )
  assert.deepEqual(s.errors, [])
  if (audit) await measure()
}
async function click(...ids) {
  for (const id of ids) {
    await ready()
    const selector = ctl(id)
    assert.equal(await page().locator(selector).count(), 1, 'Missing ' + id + ' in ' + (await words()))
    await page()
      .locator(selector)
      .evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await s.click(selector)
    await ready()
  }
}
async function capture(id) {
  await s.advance(70)
  await s.capture(route + '-' + id)
}
async function view(screen) {
  await ready()
  assert.equal(await inView(), screen, await words())
}
async function resume() {
  await s.open()
  await ready()
  await click('continue')
  await s.advance(50)
}
async function walk(id) {
  await view('Field')
  if (id) await click('trail', 'walk-' + id)
  else await click('goal')
  await arrive(id)
}
async function arrive(id) {
  for (let i = 0; i < 55; i++) {
    await s.advance(120, 4)
    await ready()
    const button = page().locator(ctl('use'))
    if ((await button.isVisible()) && !(await button.innerText()).includes('멈추기')) return
  }
  throw Error('Walk failed ' + id)
}
async function use(id) {
  await walk(id)
  await click('use')
}
async function tour(region) {
  await use('exit')
  await click('region-' + region)
  await view('Field')
}
async function home() {
  await click('trail', 'home')
  await view('Field')
}
async function story(id, n = 0) {
  await use(id)
  await click('story-' + n)
  await view('Field')
}
async function accept(id) {
  await use('sodam')
  await click('accept-' + id)
  await view('Field')
}
async function report(n, remote) {
  await use(remote || 'sodam')
  await click('report')
  if (n === 11) return
  await view('Reward')
  assert.match(await words(), new RegExp('Lv[.]' + (n + 1) + '\\b'))
  await capture('report' + n)
  await click('later')
  console.log(route, '보고', n, (await words()).replaceAll('\n', ' '))
}
async function shop(item) {
  await use('shop')
  await click('item-' + item, 'yes', 'back')
}
async function member(n, ...actions) {
  await click('book', 'team', 'animal-' + n, ...actions)
  while ((await inView()) !== 'Field') await click('back')
}
async function waitBattle() {
  for (let i = 0; i < 36; i++) {
    await s.advance(120, 6)
    await ready()
    if ((await inView()) !== 'Battle') return
  }
  throw Error('Battle did not end')
}
async function fight(id, side = false) {
  await use(id)
  await click('ready')
  if (side) await click('choose-0', 'cell-BL')
  await capture(id + '-party')
  await click('deploy')
  await view('Battle')
  if (id === 'mill' && route === 'A') {
    await s.advance(100, 17)
    await s.press('Space')
    await ready()
    await s.advance(50)
    const pause = await page().locator('#r-time').innerText()
    await s.advance(100, 4)
    assert.equal(await page().locator('#r-time').innerText(), pause)
    await resume()
    await view('Battle')
    assert.match(await words(), /재개/)
    await click('pause')
  }
  await click('speed', 'speed')
  await s.advance(100, 11)
  await capture(id + '-battle')
  await waitBattle()
  await view('Result')
  assert.match(await words(), /진정 성공/)
  if (id === 'R1') {
    assert.match(await words(), side ? /곶감/ : /충전 중단/)
    await capture(id + '-result')
  }
  await click('field')
}
async function adventure(full) {
  route = full ? 'B' : 'A'
  await s.open()
  await ready()
  await capture('title')
  await click('new', 'slot-' + route, 'begin')
  await capture('farm')
  if (audit) {
    await click('pause', 'large', 'audio', 'back')
    await use('shop')
    await click('back')
  }
  if (!full) {
    await use('pen')
    await click('back')
    await use('sodam')
    await click('later')
  }
  await accept('Q01')
  await use(full ? 'driver' : 'mud')
  await fight('mill')
  if (!full) {
    await resume()
    assert.match(await words(), /물레/)
  }
  await use('wheel')
  if (!full) {
    await resume()
    assert.match(await words(), /목장 종/)
  }
  await report(1)
  await resume()
  await click('book')
  assert.match(await words(), /20 은화/)
  await click('back')
  if (full) {
    await shop('scarf')
    await story('gap')
    await story('dirt1')
    await story('dirt2')
    await story('dirt3')
    await story('bead', 2)
  }
  if (!full) {
    await click('book', 'team', 'animal-2', 'passive-counter', 'test', 'charge', 'speed', 'speed')
    await waitBattle()
    await click('back', 'back', 'yes', 'back', 'back')
  } else await member(2, 'passive-counter', 'apply')
  if (phase === 1) return
  await accept('Q02')
  await tour('grassland')
  await use('fence')
  await use('tracks')
  await fight('R1', !full)
  await use('chime')
  await home()
  await report(2)
  if (full) await shop('bell')
  await member(0, 'edit', 'add-split', 'apply')
  await member(1, 'edit', 'add-split', 'apply')
  if (!full) await member(2, 'passive-counter', 'apply')
  await resume()
  await view('Field')
  if (phase === 2) return
  if (full) {
    await tour('grassland')
    await story('fence')
    await story('fence')
    await home()
  }
  await click('book', 'records', 'record-0', 'replay', 'speed', 'speed')
  await waitBattle()
  await view('Record')
  await click('back', 'back', 'back')
  if (phase === 3) return
  await accept('Q03')
  await tour('riverside')
  if (full) {
    for (const spot of ['line', 'near', 'far', 'middle']) await story(spot)
  }
  await use('knots')
  await click('outer', 'use', 'inner')
  await use('left')
  await use('right')
  await use('left')
  await report(3, 'sign')
  await use('sign')
  await click('accept-Q04')
  await fight('R2')
  await use('rack')
  await home()
  await report(4)
  if (full) {
    await shop('knot')
    await tour('riverside')
    await story('arrow1')
    await story('arrow2')
    await home()
  }
  await accept('Q05')
  await tour('woodland')
  await use('post')
  await use('red')
  await report(5, 'sign')
  await use('sign')
  await click('accept-Q06')
  await fight('R3')
  await use('tree')
  await home()
  await report(6)
  if (full) {
    await shop('brooch')
    await tour('woodland')
    await story('post')
    await story('house')
    await home()
  }
  await accept('Q07')
  await tour('desert')
  await use('well')
  await use('panel1')
  await use('panel2')
  await click('use')
  await use('panel3')
  await click('use', 'use')
  await report(7, 'sign')
  await use('sign')
  await click('accept-Q08')
  await fight('R4')
  await use('mirror')
  await home()
  await report(8)
  if (full) {
    await shop('saddle')
    await tour('desert')
    await story('cart')
    await story('well')
    await home()
  }
  if (phase === 4) return
  await accept('Q09')
  await tour('snowfield')
  await use('shelter')
  assert.match(await words(), /토끼 둘 · 양 하나/)
  for (const i of [1, 2, 3]) {
    await use('print' + i)
    await click(i === 3 ? 'sheep' : 'rabbit')
  }
  await report(9, 'shelter')
  await use('shelter')
  await click('accept-Q10')
  await fight('R5')
  await use('rescue')
  await use('wind')
  await resume()
  await use('marker')
  await use('shelter')
  await home()
  await report(10)
  await accept('Q11')
  await tour('snowfield')
  if (full) {
    await use('shelter')
    await click('summit')
  }
  await use('summit')
  await click('Q02-danger')
  await capture('symbols')
  await click('Q02-home', 'Q04-home', 'Q10-home', 'Q06-danger', 'Q08-danger', 'Q09-danger')
  await home()
  await report(11)
  await view('Ending')
  await capture('ending')
  if (full) await click('end')
  else {
    await s.advance(120, 125)
    await ready()
  }
  await resume()
  await view('Field')
  await capture('home')
  await click('book')
  assert.match(await words(), /Lv\.12/)
  assert.match(await words(), /경험치 1100/)
  assert.match(await words(), full ? /60 은화/ : /250 은화/)
  await click('team')
  assert.equal(await page().locator('[data-go^="animal-"]').count(), 7)
  await click('back', 'quests')
  assert.equal((await words()).match(/✓/g)?.length, full ? 18 : 11)
  console.log(route, '엔딩, 11회 보고, 동료 일곱, 일화', full ? 7 : 0)
}
async function overland() {
  route = 'open'
  await s.open({ reducedMotion: 'no-preference', hasTouch: true })
  await ready()
  await click('new', 'slot-A', 'begin')
  await capture('ranch')
  const location = () => page().locator('.mini-map span').innerText()
  const using = () => page().locator(ctl('use')).innerText()
  const position = async () => {
    const transform = await page().locator('.mini-map .r-you').getAttribute('transform')
    return transform
      .match(/translate\(([^)]*)\)/)[1]
      .split(' ')
      .map(Number)
  }
  const advance = async (n) => {
    for (let i = 0; i < n; i += 4) {
      await s.advance(120, Math.min(4, n - i))
      await view('Field')
    }
  }
  // Walk through a gateway without opening a dialog or releasing the key.
  await walk('exit')
  assert.equal(await location(), '목장')
  await page().keyboard.down('s')
  await advance(19)
  await page().keyboard.up('s')
  assert.equal(await location(), '강변')
  const [x, z] = await position()
  assert.ok(Math.abs(x + 28) < 0.2 && z > 2, JSON.stringify({ x, z }))
  await capture('ford')
  // Aim through the same boundary with the actual ground picker.
  await page().mouse.click(640, 120, { button: 'right' })
  await advance(18)
  assert.equal(await location(), '목장')
  assert.ok((await position())[1] < -1)
  await s.press('m')
  await view('Map')
  await page()
    .locator('.r-sheet')
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  await capture('map')
  const map = await page().locator('.r-atlas').boundingBox()
  await page().mouse.click(map.x + map.width * 0.54, map.y + map.height * 0.43)
  await advance(8)
  assert.match(await using(), /멈추기/)
  await click('goal', 'region-snowfield')
  await advance(4)
  assert.equal(await location(), '목장')
  await advance(42)
  assert.equal(await location(), '초원')
  await capture('meadow')
  await arrive('snowfield')
  assert.equal(await location(), '설원')
  assert.match(await using(), /대피소/)
  await click('goal')
  await page()
    .locator('.r-sheet')
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  const den = await page().locator('[data-den="wild-snowfield"]').boundingBox()
  await page().mouse.click(den.x + den.width / 2, den.y + den.height / 2)
  await view('Field')
  await page().keyboard.down('Shift')
  await advance(8)
  await page().keyboard.up('Shift')
  assert.ok((await position())[0] > 24.5)
  await arrive('wild-snowfield')
  await capture('llama')
  const before = await position()
  await s.press('e')
  await view('Gate')
  assert.match(await words(), /첫 승/)
  await capture('challenge')
  await click('duel')
  await view('Battle')
  await s.advance(100, 4)
  await s.press('1')
  await capture('duel')
  await click('speed', 'speed')
  await waitBattle()
  await view('Field')
  assert.match(await page().locator('#r-note').textContent(), /습득/)
  assert.deepEqual(await position(), before)
  await resume()
  assert.equal(await location(), '설원')
  assert.deepEqual(await position(), before)
  await click('use')
  assert.match(await words(), /배움/)
  await click('back', 'book', 'team', 'animal-0', 'passive-mercy', 'apply')
  await view('Team')
  await click('back', 'back')
  await view('Field')
  for (const [id, label] of [
    ['desert', '사막'],
    ['woodland', '가을 숲'],
    ['riverside', '강변'],
    ['farm', '목장'],
  ]) {
    await click('goal', 'region-' + id)
    await arrive(id)
    assert.equal(await location(), label)
    await capture(id)
  }
  await click('use', 'accept-Q02', 'goal')
  await arrive('fence')
  assert.equal(await location(), '초원')
  assert.match(await using(), /울타리/)
  await capture('guided')
  await click('use')
  assert.match(await words(), /새끼 발자국/)
  console.log('Overland travel, free map pick, questless duel, passive and saved location verified')
}
async function freeTravel() {
  route = 'roam'
  await s.open()
  await ready()
  await click('new', 'slot-A', 'begin')
  await capture('start')
  assert.doesNotMatch(await words(), /첫 의뢰/)
  await click('point-bloom-farm')
  await s.advance(120, 15)
  await click('use')
  await view('Reward')
  assert.match(await words(), /되받아치기/)
  await capture('flower')
  await click('teach-0', 'book', 'team', 'animal-0')
  assert.match(await page().locator(ctl('passive-reflect')).getAttribute('class'), /selected/)
  await click('test', 'line')
  await view('Battle')
  await s.press('2')
  await s.advance(100, 3)
  assert.equal(await page().locator(ctl('strike')).isDisabled(), true)
  await click('stop', 'back', 'back', 'back', 'back')
  await view('Field')
  await click('goal')
  await capture('map')
  await click('region-riverside')
  await arrive('river waypoint')
  assert.match(await page().locator(ctl('use')).innerText(), /이정표/)
  await view('Field')
  await use('knots')
  await click('accept-Q03', 'use', 'outer')
  await capture('river')
  assert.match(await words(), /안쪽 매듭/)
  await tour('grassland')
  await use('fence')
  await click('accept-Q02')
  await use('tracks')
  await click('book', 'quests')
  await capture('parallel')
  await click('untrack')
  await resume()
  await click('book', 'quests', 'focus-Q02')
  await use('R1')
  await click('ready', 'deploy')
  await s.advance(100, 6)
  await click('guard')
  await s.advance(100, 2)
  await capture('guard')
  await click('pause')
  await resume()
  await click('pause')
  await s.advance(100, 1)
  assert.equal(await page().locator(ctl('strike')).isDisabled(), true)
  for (let i = 0; i < 12 && (await page().locator(ctl('strike')).isDisabled()); i++)
    await s.advance(100, 5)
  assert.ok(await page().locator(ctl('strike')).isEnabled())
  await s.press('1')
  assert.ok(await page().locator(ctl('guard')).isDisabled())
  await s.advance(100, 2)
  await capture('strike')
  await click('speed', 'speed')
  await waitBattle()
  await view('Result')
  assert.match(await words(), /진정 성공/)
  await click('field')
  await use('chime')
  await home()
  await report(1)
  await click('book', 'team')
  assert.equal(await page().locator('[data-go^="animal-"]').count(), 4)
  await click('animal-0', 'edit', 'add-split', 'apply', 'back', 'back', 'records', 'record-0', 'replay')
  assert.equal(await page().locator(ctl('guard')).count(), 0)
  await click('speed', 'speed')
  await waitBattle()
  assert.match(await page().locator('#r-note').textContent(), /기록 일치/)
  await click('back', 'back', 'quests', 'focus-Q03')
  await tour('riverside')
  assert.match(await words(), /안쪽 매듭/)
  await use('knots')
  await click('inner')
  await capture('resumed')
  assert.match(await words(), /왼쪽/)
}
try {
  if (openField) await overland()
  else if (roam) await freeTravel()
  else await adventure(false)
  if (audit) {
    assert.deepEqual(
      expected.filter((k) => !measured.has(k)),
      [],
    )
    assert.deepEqual(blocked, [])
  } else if (!roam && !openField) await adventure(true)
  console.log(arg, 'offline checks passed', s.output)
} catch (e) {
  console.error(
    await words().catch(() => ''),
    await page()
      ?.locator('#r-note')
      .textContent({ timeout: 200 })
      .catch(() => ''),
  )
  await s.capture('failed').catch(() => {})
  throw e
} finally {
  await s.close()
}
