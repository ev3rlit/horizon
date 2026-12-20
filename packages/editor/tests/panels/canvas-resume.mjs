import assert from 'node:assert/strict'
import { parse } from 'yaml'
import { join } from 'node:path'
import { scenario, save, shortcut } from '../project/electron.mjs'
import { forest } from '../project/fixture.mjs'
import { quit, opened, idle, resumeState, saved } from '../project/steps.mjs'
import { click, field, loaded, shot } from '../actions.mjs'
import { stats } from '../launch.mjs'
import { emptyProject, openProject, select } from './steps.mjs'
import { openSheet, copySheet, showSheet, library, towersInput } from './canvas-steps.mjs'
await scenario('canvas-resume', async ({ start, tmp, dir, profile }) => {
  const a = await emptyProject(tmp)
  const b = await emptyProject(tmp, 'Project B')
  let snapshot, pid, ids
  await start(async (ctx) => {
    const { page, child } = ctx
    pid = child.pid
    await openProject(ctx, a)
    const initial = await openSheet(page, '첨탑 비교', towersInput)
    const west = field(page, initial.west)
    await west.fill('523')
    await west.press('Enter')
    await loaded(page, 1)
    await page.keyboard.press(shortcut + 's')
    await saved(page, 1)
    const dialog = await copySheet(page, 'watch', '능선 관측')
    const recipe = (await stats(page)).notes.recipes.at(-1)
    await save(dir, 'watch.canvas', recipe)
    ids = await showSheet(page, dialog)
    snapshot = resumeState(await stats(page))
    await save(dir, 'before', snapshot)
    await shot(page, dir, 'before')
    await quit(ctx)
  })
  await start(async (ctx) => {
    const { page, child } = ctx
    await opened(page, forest)
    await idle(page)
    assert.notEqual(pid, child.pid)
    const m = await stats(page)
    assert.deepEqual(resumeState(m), snapshot)
    assert.equal(await field(page, ids.west).inputValue(), '523')
    assert.equal(await field(page, ids.east).inputValue(), '470')
    await save(dir, 'resumed', resumeState(m))
    await shot(page, dir, 'resumed')
    await quit(ctx)
  })
  assert.equal(
    parse((await a.read(forest)).toString()).architecture.features.find((t) => t.id === 'west-guard')
      .height,
    523,
  )
  await start(async (ctx) => {
    const { page } = ctx
    await openProject(ctx, b)
    assert.equal((await stats(page)).notes.recipes, undefined)
    const dialog = await library(page)
    await dialog.getByLabel('캔버스 선언 파일').setInputFiles(join(dir, 'watch.canvas.json'))
    await click(dialog, '캔버스 가져오기')
    await select(dialog, 'east · 구조물', 'west-guard')
    await select(dialog, 'west · 구조물', 'east-guard')
    const tools = await showSheet(page, dialog)
    const m = await stats(page)
    assert.equal(m.targets[tools.west], 'east-guard')
    assert.equal(m.targets[tools.east], 'west-guard')
    assert.equal(await field(page, tools.west).inputValue(), '470')
    await shot(page, dir, 'rebound')
    await save(dir, 'rebound', resumeState(m))
    await quit(ctx)
  }, profile + '-second')
  console.log('PASS C5 app restart and separate project rebind', dir)
})
