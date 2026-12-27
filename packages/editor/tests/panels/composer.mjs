import assert from 'node:assert/strict'
import { definePanel } from '@everlight/editor/project'
import { run, stats, settle } from '../launch.mjs'
import { button, click, tool, shot, download, reveal, add, inputFile, closeTool } from '../actions.mjs'
import { select, field } from './steps.mjs'
import {
  emptyBrowser,
  makeGame,
  startGame,
  buildLab,
  attachTwice,
  checkInitial,
  revise,
  importPanels,
  revisedVitals,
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
  const equipment = definePanel({
    id: 'combined',
    title: '장비 점검',
    dependencies: [revisedVitals],
    rows: [
      { id: 'summary', kind: 'tabs', label: '요약' },
      {
        id: 'vitals',
        parent: 'summary',
        kind: 'panel',
        label: revisedVitals.title,
        panel: { id: revisedVitals.id, version: 2 },
      },
      {
        id: 'weather',
        parent: 'summary',
        kind: 'value',
        label: '구름량',
        binding: { source: 'parameter', field: 'environment.clouds' },
      },
    ],
  })
  await importPanels(page, [revisedVitals, equipment])
  await add(page, '장비 점검 v1')
  const nested = tool(page, 'combined-1')
  await select(nested, '대상 엔티티', 'Enemy')
  const tabs = nested.getByRole('navigation', { name: '요약' })
  const content = nested.locator('[data-control="vitals"]')
  const bar = await tabs.boundingBox()
  const body = await content.boundingBox()
  assert.ok(bar.y + bar.height <= body.y && Math.abs(bar.width - body.width) < 1)
  await click(tabs, '구름량')
  assert.equal(await content.count(), 0)
  await click(tabs, revisedVitals.title)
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
  assert.equal((await stats(page)).pending, 0)
  const game = await download(page, dir, button(page, '월드 저장'), 'original.world.json')
  assert.deepEqual(
    game.simulation.game.entities.map((e) => e.components[0].initial),
    [100, 100],
  )
  const editor = await download(page, dir, button(page, '배치 저장'), 'composed.editor.json')
  assert.equal(editor.notes.definitions.length, 3)
  await reveal(page, 'combined-1')
  await closeTool(page, 'combined-1')
  assert.ok(!(await stats(page)).workspace.objects.some((o) => o.id === 'combined-1'))
  await inputFile(page, editor)
  await page.waitForFunction(() =>
    window.editorMetrics().workspace.objects.some((o) => o.id === 'combined-1'),
  )
  await reveal(page, 'combined-1')
  assert.equal(await field(nested, '대상 엔티티').inputValue(), 'Enemy')
  assert.equal(await field(nested, '현재 수치').textContent(), '80')
  assert.equal((await stats(page)).playback.inputs, 1)
  await save('composed', {
    ...evidence,
    nested: m.playback,
    definitions: m.notes.definitions,
    revision: m.revision,
  })
  console.log(
    'PASS declared panels, one event for one target, versioning, nesting and layout restore',
    dir,
  )
})
