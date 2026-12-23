import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { preview } from 'vite'
import { onSite } from './multi-world-browser-kit.mjs'

await onSite('editor', async ({ context, page, capture, cli, click, mark, save }) => {
  const tab = context.waitForEvent('page')
  await click('#editor-link')
  const studio = await tab
  const shown = (selector) => studio.locator(selector).first().waitFor()
  const use = (selector) => click(selector, studio)
  const press = async (name, root = '.mw-editor') => {
    mark('button', { name, root })
    await studio.locator(root).getByRole('button', { name, exact: true }).click()
  }
  const select = async (label, value) => {
    mark('select', { label, value })
    await studio.getByLabel(label, { exact: true }).selectOption(value)
  }
  const fill = async (label, value) => {
    mark('fill', { label, value })
    await studio.getByLabel(label, { exact: true }).fill(String(value))
  }
  const control = (op) => use('[data-control="' + op + '"]')
  const member = (id) => use('[data-member="' + id + '"]')
  const list = () => cli(['list'])
  const inspect = (id = 'game@1') => cli(['inspect', id])
  const snapshot = (id = 'game@1') => cli(['snapshot', id])
  const panels = async () =>
    studio.locator('[data-panel]').evaluateAll((nodes) => nodes.map((n) => ({ ...n.dataset })))
  const panel = (id, status) => '[data-world="' + id + '"][data-status="' + status + '"]'
  const active = (id) => shown('[data-selected="' + id + '"]')
  const match = async (value) => {
    const id = value.handle.id + '@' + value.handle.generation
    await shown(
      panel(id, value.status) + '[data-time="' + value.time + '"][data-steps="' + value.steps + '"]',
    )
  }
  const result = async (title) => {
    await studio.locator('.mw-journal .mw-tabs code').filter({ hasText: title }).waitFor()
    return JSON.parse(await studio.locator('[data-log="결과"] pre').textContent())
  }
  await shown('[data-session="live"]')
  await shown(panel('game@1', 'running'))
  await shown(panel('preview@2', 'running'))
  for (const [key, name] of [
    ['ownsPlume', '붉은 깃 보유'],
    ['ownsWings', '황금 날개 보유'],
    ['ownsHorns', '산양 뿔 보유'],
  ]) {
    const value = studio.locator('[data-component="Knight.' + key + '"]')
    assert.equal(await value.getAttribute('title'), 'Knight.' + key)
    assert.equal(await value.textContent(), '1')
    assert.equal(
      await studio.locator('.mw-cell').filter({ has: value }).locator('> span').textContent(),
      name,
    )
  }
  await capture('01-worlds', studio)
  await select('목표 상태', 'paused')
  await fill('초당 틱 수', 30)
  // A change from a second author must leave the draft visible but prevent
  // overwriting the newer revision until the user refreshes the form.
  await cli(['apply', '--file', '-'], 0, {
    baseRevision: 0,
    patch: [{ op: 'replace', path: '/instances/game/clock/hz', value: 40 }],
  })
  await shown('.mw-desired[data-revision="1"]')
  await shown('.mw-desired [role="status"]')
  assert.equal(await studio.getByRole('button', { name: '선언 적용' }).isDisabled(), true)
  assert.equal(await studio.getByLabel('초당 틱 수').inputValue(), '30')
  assert.equal((await inspect()).clock.hz, 40)
  await capture('01b-declaration-conflict', studio)
  await press('최신 값')
  assert.equal(await studio.getByLabel('초당 틱 수').inputValue(), '40')
  assert.equal(await studio.getByLabel('목표 상태').inputValue(), 'running')
  await select('목표 상태', 'paused')
  await fill('초당 틱 수', 30)
  await press('선언 적용')
  await shown('.mw-desired[data-revision="2"]')
  await shown(panel('game@1', 'paused'))
  assert.equal((await inspect()).clock.hz, 30)
  assert.equal((await cli(['observe'])).revision, 2)
  await capture('01c-declaration-applied', studio)
  await select('목표 상태', 'running')
  await fill('초당 틱 수', 60)
  await press('선언 적용')
  await shown('.mw-desired[data-revision="3"]')
  await shown(panel('game@1', 'running'))
  assert.equal((await inspect()).clock.hz, 60)

  await control('pause')
  await shown(panel('game@1', 'paused'))
  const paused = await inspect()
  await match(paused)
  const frozen = await panels()
  const initial = await snapshot()
  const error = await cli(['pause', 'game@1'], 1)
  assert.equal(error.code, 'world.transition')
  const failure =
    '[data-source="cli"][data-target="game@1"][data-op="pause"][data-error="world.transition"]'
  await shown(failure)
  assert.deepEqual((await list()).history.at(-1).error, error)
  await capture('02-failure', studio)
  await fill('진행할 틱 수', 17)
  await control('step')
  await shown(panel('game@1', 'paused') + '[data-steps="' + (paused.steps + 17) + '"]')
  const stepped = await inspect()
  await match(stepped)
  const receipt = (await list()).history.at(-1)
  assert.equal(receipt.source, 'editor')
  assert.deepEqual(receipt.target, paused.handle)
  assert.equal(receipt.result.time, stepped.time)
  assert.equal(receipt.result.steps, stepped.steps)
  const second = await panels()
  assert.ok(Number(second[1].time) > Number(frozen[1].time))
  await press('상태 JSON')
  assert.deepEqual(await result('inspect'), stepped)
  await press('실행 그래프')
  assert.deepEqual(await result('graph'), await cli(['graph', 'game@1']))
  await press('사건')
  await press('전체 트레이스')
  assert.deepEqual(await result('trace'), await cli(['trace', 'game@1']))
  const held = await snapshot()
  await press('언어')
  await select('런타임 언어', 'en')
  await studio.locator('.mw-inspect').getByText('runtime', { exact: true }).first().waitFor()
  const scope = (await list()).worlds.map((w) => w.contexts[0])
  assert.deepEqual(
    scope.map((s) => s.value),
    ['en', 'ja', 'en'],
  )
  assert.deepEqual(
    scope.map((s) => s.provider),
    ['runtime', { id: 'preview', generation: 2 }, 'runtime'],
  )
  await capture('03-context', studio)
  await member('preview@2')
  await active('preview@2')
  assert.equal(await studio.getByLabel('월드 언어').inputValue(), 'ja')
  await cli(['context', '--key', 'language', '--value', 'ko'])
  await member('game@1')
  await active('game@1')
  await select('월드 언어', 'ja')
  await studio.locator('.mw-scope').last().locator('code:text-is("ja")').waitFor()
  assert.deepEqual((await snapshot()).simulation, held.simulation)
  await select('월드 언어', 'inherit')
  await studio.locator('.mw-scope').last().locator('code:text-is("ko")').waitFor()
  assert.deepEqual(await snapshot(), held)
  await press('성능')
  const profile = await cli(['profile', 'game@1'])
  await studio.getByText(profile.ownedStateBytes + ' B', { exact: true }).waitFor()
  await capture('04-profile', studio)
  await press('연결', '.mw-journal')
  await press('연결 끊기', '.mw-route:has(code:text-is("equip"))')
  await studio.locator('.mw-route:has(code:text-is("equip"))').waitFor({ state: 'detached' })
  assert.equal((await list()).connections.length, 5)
  await member('preview@2')
  await active('preview@2')
  assert.equal(await studio.getByRole('button', { name: '장착 요청' }).isDisabled(), true)
  await member('game@1')
  await active('game@1')
  await select('허용 경로', 'equip')
  await select('보내는 월드', 'preview@2')
  await select('받는 월드', 'game@1')
  await press('연결하기')
  await shown('.mw-route code:text-is("equip")')
  assert.equal((await list()).connections.length, 6)
  await press('명령')
  await capture('05-steps', studio)
  await press('저장과 분기')
  await fill('저장 슬롯', 'battleStart')
  await press('저장')
  await shown('.mw-saved code:text-is("battleStart")')
  await fill('분기 이름', 'charge')
  await press('분기 생성')
  const attack = 'charge@4'
  await active(attack)
  await shown(panel(attack, 'paused'))
  assert.equal(await studio.getByLabel('저장 슬롯').inputValue(), 'battleStart')
  await press('공격', '.mw-inputs')
  await fill('진행할 틱 수', 60)
  await control('step')
  await shown(panel(attack, 'paused') + '[data-steps="' + (stepped.steps + 60) + '"]')
  const attackState = await inspect(attack)
  await match(attackState)
  assert.ok(attackState.values['Knight.hp'] < stepped.values['Knight.hp'])
  await press('차이 보기')
  const diff = await result('diff')
  assert.ok(diff.changes.length > 0)
  assert.deepEqual(diff, await cli(['diff', '--from', 'battleStart', '--to', attack]))
  await press('분기 요청 기록')
  assert.deepEqual(await result('requests'), await cli(['requests', attack]))
  await press('저장 시점부터 60틱 재생')
  const replay = await result('replay')
  assert.deepEqual(replay.snapshot, await snapshot(attack))
  const defense = await cli(['fork', 'block', '--from', 'battleStart'])
  const defend = 'block@' + defense.handle.generation
  await cli(['post', defend, '--event', 'defend'])
  await cli(['step', defend, '--ticks', '60'])
  await select('B 뷰포트 월드', defend)
  const defended = await inspect(defend)
  await match(defended)
  assert.ok(defended.values['Knight.hp'] > attackState.values['Knight.hp'])
  await press('명령')
  await capture('06-forks', studio)
  const cliReplay = await cli(['replay', '--from', 'battleStart', '--file', '-'], 0, {
    steps: 60,
    inputs: [{ step: 0, event: 'defend' }],
  })
  assert.deepEqual(cliReplay.snapshot, await snapshot(defend))
  await select('재생할 입력', 'defend')
  await press('저장 시점부터 60틱 재생')
  assert.deepEqual(await result('replay'), cliReplay)
  await control('dispose')
  await studio.locator('[data-member="' + defend + '"]').waitFor({ state: 'detached' })
  assert.equal((await cli(['inspect', defend], 1)).code, 'world.stale')
  assert.deepEqual(await inspect(attack), attackState)
  await cli(['dispose', attack])
  await studio.locator('[data-member="' + attack + '"]').waitFor({ state: 'detached' })
  assert.deepEqual(await snapshot(), held)
  await select('B 뷰포트 월드', 'preview@2')
  await select('A 뷰포트 월드', 'game@1')
  await active('game@1')
  await fill('저장 슬롯', 'battleStart')
  await control('step')
  await shown(panel('game@1', 'paused') + '[data-steps="' + (stepped.steps + 60) + '"]')
  await press('복원')
  await shown('.mw-editor:not([data-selected="game@1"])')
  const game = (await list()).worlds.find((w) => w.handle.id === 'game')
  const current = 'game@' + game.handle.generation
  await active(current)
  await match(game)
  assert.deepEqual(await snapshot(current), held)
  assert.equal((await cli(['step', 'game@1'], 1)).code, 'world.stale')
  const updated = await cli(['restore', current, '--from', 'battleStart'])
  const restored = 'game@' + updated.handle.generation
  await shown('[data-member="' + restored + '"]')
  await active(current) // an external replacement must not steal the pin
  assert.equal(await studio.locator('[data-control="step"]').isDisabled(), true)
  await member(restored)
  await match(updated)
  await press('명령')
  await press('상태')
  await capture('07-restored', studio)
  await press('월드 추가')
  await fill('월드 ID', 'trial')
  await press('생성')
  await shown('[data-member^="trial@"]')
  const trial = (await list()).worlds.find((w) => w.handle.id === 'trial')
  const id = 'trial@' + trial.handle.generation
  await active(id)
  await control('start')
  await shown(panel(id, 'running'))
  await match(await cli(['pause', id]))
  await fill('진행할 틱 수', 9)
  await control('step')
  await shown('[data-source="editor"][data-op="step"][data-target="' + id + '"]')
  const trialState = await inspect(id)
  await match(trialState)
  await control('resume')
  await shown(panel(id, 'running'))
  await control('stop')
  await shown(panel(id, 'stopped'))
  assert.equal((await inspect(id)).status, 'stopped')
  await control('reset')
  await shown('[data-panel="A"][data-status="ready"]')
  const fresh = (await list()).worlds.find((w) => w.handle.id === 'trial')
  await match(fresh)
  await cli(['dispose', 'trial@' + fresh.handle.generation])
  await studio.locator('[data-member^="trial@"]').waitFor({ state: 'detached' })
  assert.deepEqual(await snapshot(restored), held)
  await member(restored)
  await press('저장과 분기')
  await press('battleStart 삭제')
  await studio.locator('.mw-saved code').waitFor({ state: 'detached' })
  await select('B 뷰포트 월드', restored)
  await press('B 카메라 전환')
  await match(updated)
  await capture('08-two-angles', studio)
  await select('B 뷰포트 월드', 'preview@2')
  await press('B 카메라 전환')
  await member(restored)
  await press('언어')
  for (const [width, height] of [
    [1180, 720],
    [390, 844],
  ]) {
    await studio.setViewportSize({ width, height })
    await shown(panel(restored, 'paused'))
    await capture('09-layout-' + width, studio)
    assert.ok(await studio.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  const latest = await list()
  assert.equal(latest.worlds.length, 3)
  assert.equal(latest.connections.length, 6)
  await save('evidence-positions', {
    initial,
    stepped,
    receipt,
    scope,
    profile,
    attackState,
    defended,
    diff,
    trialState,
    latest,
  })
  await page.bringToFront()
  await click('#finish')
  await studio.getByText('게임 연결이 종료됐습니다.', { exact: true }).waitFor()
  assert.equal((await cli(['list'], 1)).code, 'world.offline')
  // Production editor served by Vite, with no live bridge injected.
  const server = await preview({
    configFile: resolve('packages/editor/vite.config.ts'),
    preview: { host: '127.0.0.1', port: 0, open: false, strictPort: false },
    logLevel: 'error',
  })
  try {
    const local = await context.newPage()
    await local.goto(server.resolvedUrls.local[0] + '?project=open')
    await local.getByRole('link', { name: '멀티 월드' }).click()
    await local.locator('[data-session="local"]').waitFor()
    await click('[data-control="pause"]', local)
    const frozen = local.locator(panel('game@1', 'paused'))
    await frozen.waitFor()
    const steps = Number(await frozen.getAttribute('data-steps'))
    await click('[data-control="step"]', local)
    await local.locator(panel('game@1', 'paused') + '[data-steps="' + (steps + 1) + '"]').waitFor()
    await capture('10-standalone', local)
    await click('[data-member="ui@3"]', local)
    await local.locator('.mw-inputs').getByRole('button', { name: '황금 날개' }).click()
    await click('[data-member="preview@2"]', local)
    await local.getByText('걸음 수', { exact: true }).waitFor()
    await local.locator('[data-component="Knight.helm"]:text-is("2")').waitFor()
    await local.getByRole('button', { name: '장착 요청' }).click()
    await local.locator('[data-component="Knight.waiting"]:text-is("1")').waitFor()
    assert.ok(await local.getByRole('button', { name: '장착 요청' }).isDisabled())
    await click('[data-member="game@1"]', local)
    await local.locator(panel('game@1', 'paused') + '[data-steps="' + (steps + 1) + '"]').waitFor()
    await click('[data-control="step"]', local)
    await local.locator('[data-component="Knight.equipped"]:text-is("1")').waitFor()
    assert.equal(await local.locator('[data-component="Knight.helm"]').textContent(), '2')
    await capture('11-standalone-equipped', local)
    await local.close()
  } finally {
    await server.close()
  }
  return {
    paused: paused.steps,
    stepped: stepped.steps,
    preview: [frozen[1].time, second[1].time],
    error: error.code,
    restored,
    trial: id,
    attack: attackState.values['Knight.hp'],
    defense: defended.values['Knight.hp'],
    standalone: true,
  }
})
