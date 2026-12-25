import assert from 'node:assert/strict'
import { join } from 'node:path'
import { ready, run, stats, settle, root } from '../launch.mjs'
import { add, button, click, download, loaded, reveal, shot, tool } from '../actions.mjs'
import { field, fill, select } from './steps.mjs'
import { openSheet, showSheet } from './canvas-steps.mjs'
import { sharing } from './exchange-steps.mjs'
import { reading } from './composer-steps.mjs'
import scene from '../../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import game from '../../../../docs/features/entity-modeling-language/examples/character/encounter.game.json' with { type: 'json' }

await run(async ({ open, dir, save }) => {
  const page = await open(1570, 956, '&project=open')
  page.setDefaultTimeout(15000)
  const source = { ...scene, name: 'Encounter', simulation: { game, bindings: [] } }
  await page.getByLabel('프로젝트 월드 파일').setInputFiles({
    name: 'encounter.world.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(source)),
  })
  await ready(page)
  const ids = await openSheet(page, 'Gameplay')
  const panel = async (id) => {
    await reveal(page, id)
    return tool(page, id)
  }
  const tree = await panel(ids.tree)
  await click(tree, 'Rowan 선택')
  const inspector = await panel(ids.props)
  assert.equal(await field(inspector, 'Health.current 값').textContent(), '120')
  assert.ok(await button(inspector, 'Health.ratio 편집').isDisabled())
  await click(inspector, 'Health.current 편집')
  await select(inspector, '편집 범위', 'Elite')
  assert.equal(await field(inspector, '초기값').inputValue(), '150')
  await inspector.getByText('적용 대상 · Mira', { exact: true }).waitFor()
  await fill(inspector, '초기값', 151)
  assert.ok(await button(inspector, '초기값 적용').isDisabled())
  await fill(inspector, '초기값', 130)
  await shot(page, dir, 'shared')
  await click(inspector, '초기값 적용')
  await loaded(page, 1)
  assert.equal(await field(inspector, 'Health.current 값').textContent(), '120')
  const dialog = await sharing(page)
  await field(dialog, '패널 공유 파일').setInputFiles(
    join(root, 'packages/editor/examples/vitals.library.yaml'),
  )
  await select(dialog, 'field-kit@1 · 엔티티 vitals-1-target', 'Rowan')
  await select(dialog, 'field-kit@1 · 엔티티 vitals-2-target', 'Mira')
  await click(dialog, '공유 선언 등록')
  await dialog.getByText('패널과 캔버스를 등록했습니다.').waitFor()
  const tools = await showSheet(page, dialog)
  const a = await panel(tools['vitals-1'])
  await click(a, '플레이 시작')
  assert.equal(await reading(a), 120)
  await click(a, '피해')
  assert.equal(await reading(a), 100)
  assert.equal(Number(await field(a, '남은 체력').getAttribute('value')), 100 / 150)
  const b = await panel(tools['vitals-2'])
  assert.equal(await reading(b), 130)
  assert.equal(await field(b, '초기 체력').inputValue(), '130')
  await panel(tools['vitals-1'])
  await fill(a, '초기 체력', 110)
  await click(a, '변경 적용')
  await loaded(page, 2)
  assert.equal(await reading(a), 100)
  await shot(page, dir, 'edited')
  await click(a, '재시작')
  assert.equal(await reading(a), 120)
  await add(page, '실행 인스펙터')
  await click(page, '최신 편집본 적용')
  await panel(tools['vitals-1'])
  assert.equal(await reading(a), 110)
  await click(a, '피해')
  assert.equal(await reading(a), 90)
  await click(page, '배치 실행 취소')
  await settle(page)
  assert.equal((await stats(page)).revision, 2)
  await click(page, '배치 다시 실행')
  await panel(tools['vitals-1'])
  assert.equal(await reading(a), 90)
  assert.equal(await field(a, '초기 체력').inputValue(), '110')
  const exported = await download(page, dir, button(page, '월드 저장'), 'saved.world.json')
  const expected = structuredClone(game)
  expected.entities[0].values.Health.current = 110
  expected.templates.Elite.values.Health.current = 130
  assert.deepEqual(exported.simulation.game, expected)
  assert.equal(game.entities[0].values.Health.current, 120)
  const playback = (await stats(page)).playback
  assert.equal(playback.inputs, 1)
  await save('verified', {
    revision: 2,
    playback,
    shared: 130,
    initial: 110,
    observed: await reading(a),
  })
  await shot(page, dir, 'observed')
  console.log('PASS inspector override, shared Elite, vitals, restart, latest and layout isolation', dir)
})
