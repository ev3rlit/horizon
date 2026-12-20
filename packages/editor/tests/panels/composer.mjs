import assert from 'node:assert/strict'
import { run, stats, settle } from '../launch.mjs'
import { button, click, tool, shot, download, reveal } from '../actions.mjs'
import { fill, select, field } from './steps.mjs'
import {
  emptyBrowser,
  makeGame,
  startGame,
  buildLab,
  attachTwice,
  checkInitial,
  revise,
  openComposer,
  picker,
  lab,
  labTool,
  reading,
} from './composer-steps.mjs'
await run(async ({ open, dir, save }) => {
  const page = await emptyBrowser(open)
  const { views, revision } = await makeGame(page, dir)
  await startGame(page, views, undefined, dir)
  await buildLab(page, dir)
  const evidence = await attachTwice(page, dir)
  await checkInitial(page, revision)
  const second = await revise(page, dir)
  await select(second, '대상 엔티티', 'Enemy')
  assert.equal(await field(second, '이름').textContent(), 'Enemy')
  assert.equal(await field(second, '현재 수치').textContent(), '100')
  assert.equal(await reading(labTool(page)), 100)
  const composer = await openComposer(page)
  await fill(composer, '패널 ID', 'combined')
  await fill(composer, '패널 이름', '장비 점검')
  await click(composer, '패널 포함 배치')
  await select(composer, '포함할 패널', lab.id + '@2')
  const selected = button(composer, lab.title + ' 선택')
  await selected.press('Alt+g')
  await fill(composer, '표시 이름', '요약')
  await select(composer, '요소 종류', 'tabs')
  await click(composer, '요소 복제')
  await click(composer, '요소 제거')
  await click(composer, '값 표시 배치')
  await fill(composer, '표시 이름', '표본')
  await select(composer, '연결 종류', 'property')
  await click(composer, '앞으로 이동')
  await button(composer, '표본 선택').press('Alt+ArrowLeft')
  assert.equal(await field(composer, '너비 칸').inputValue(), '11')
  await button(composer, '표본 선택').press('Alt+ArrowDown')
  await button(composer, '표본 선택').press('Delete')
  await shot(page, dir, 'nested')
  await click(composer, '패널 저장')
  await click(picker(page), '장비 점검 v1 추가')
  const nested = tool(page, 'combined-1')
  await select(nested, '대상 엔티티', 'Enemy')
  await click(nested, '피해')
  await settle(page)
  assert.equal(await field(nested, '현재 수치').textContent(), '80')
  assert.equal(await reading(labTool(page, 2)), 80)
  await shot(page, dir, 'nested-play')
  await reveal(page, 'vitals-1')
  assert.equal(await reading(labTool(page)), 100)
  const m = await stats(page)
  assert.equal(m.playback.inputs, 1)
  await shot(page, dir, 'source-play')
  const sky = await openComposer(page, '환경 속성')
  await fill(sky, '패널 이름', '변경중')
  await page.keyboard.press('Escape')
  await click(sky, '계속 제작')
  assert.equal(await field(sky, '패널 이름').inputValue(), '변경중')
  await click(sky, '닫기')
  await click(sky, '제작 취소')
  await click(picker(page), '닫기')
  assert.equal((await stats(page)).pending, 0)
  const game = await download(page, dir, button(page, '월드 저장'), 'original.world.json')
  assert.deepEqual(
    game.simulation.game.entities.map((e) => e.components[0].initial),
    [100, 100],
  )
  const editor = await download(page, dir, button(page, '배치 저장'), 'composed.editor.json')
  assert.equal(editor.notes.definitions.length, 3)
  await save('composed', {
    ...evidence,
    nested: m.playback,
    definitions: m.notes.definitions,
    revision: m.revision,
  })
  console.log(
    'PASS graphical creation, invalid binding recovery, one event for one target, versioning, embedded panel',
    dir,
  )
})
