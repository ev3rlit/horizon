import assert from 'node:assert/strict'
import { chmod, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { scenario, shortcut, save } from './electron.mjs'
import { fixture, forest, control, manifestName } from './fixture.mjs'
import { choose, opened, idle, saved, setCopy, pair, quit } from './steps.mjs'
import { field, click, shot, loaded } from '../actions.mjs'
import { stats } from '../launch.mjs'

await scenario('save', async ({ start, tmp, dir }) => {
  const f = await fixture(tmp)
  const annotated = 'worlds/annotated.world.yaml'
  const annotatedText = '# Do not erase\n' + f.bytes[forest].toString()
  await f.write(annotated, annotatedText)
  await start(async (ctx) => {
    const { page, app } = ctx
    const height = field(page, 'pinned')
    const press = () => page.keyboard.press(shortcut + 's')
    const fail = (code) => page.getByRole('alert').filter({ hasText: code }).waitFor()
    const tree = (path) => page.getByRole('treeitem', { name: path, exact: true })
    const read = async (file) => parse((await f.read(file)).toString())
    const expected = structuredClone(f.world)
    const east = expected.architecture.features.find((f) => f.id === 'east-guard')
    await choose(ctx, f.root)
    await opened(page, forest)
    await idle(page)
    await height.fill('-10')
    await press()
    await fail('field.range')
    assert.equal(await height.inputValue(), '-10')
    assert.deepEqual(await f.read(forest), f.bytes[forest])
    await shot(page, dir, 'invalid')
    await height.fill('510')
    await press()
    await saved(page, 1)
    east.height = 510
    assert.deepEqual(await read(forest), expected)
    await pair(page, 510)
    await shot(page, dir, 'shortcut')
    await height.fill('520')
    await height.press('Enter')
    await loaded(page, 2)
    const exported = join(dir, 'shared.workspace.json')
    // Electron's DownloadItem owns this transfer. Select its destination in
    // the test main process and wait for the actual filesystem completion.
    await app.evaluate(({ session }, target) => {
      globalThis.layoutExport = new Promise((resolve) => {
        const timer = setTimeout(() => resolve('no download'), 12000)
        session.defaultSession.once('will-download', (_event, item) => {
          item.setSavePath(target)
          item.once('done', (_event, state) => {
            clearTimeout(timer)
            resolve(state)
          })
        })
      })
    }, exported)
    await page.keyboard.press(shortcut + 'Shift+s')
    assert.equal(await app.evaluate(() => globalThis.layoutExport), 'completed')
    const text = await readFile(exported, 'utf8')
    assert.ok(!text.includes(f.root) && !text.includes('session'))
    assert.equal(JSON.parse(text).documents.world, forest)
    assert.deepEqual(await read(forest), expected)
    assert.ok((await stats(page)).dirty)
    await click(page, '프로젝트 메뉴')
    await click(page, '원본 저장')
    await saved(page, 2)
    east.height = 520
    assert.deepEqual(await read(forest), expected)
    await chmod(f.path(forest), 0o444)
    await height.fill('530')
    await click(page, '월드 저장')
    await fail('project.readonly')
    assert.equal((await stats(page)).drafts.pinned.text, '530')
    assert.deepEqual(await read(forest), expected)
    await shot(page, dir, 'readonly')
    await chmod(f.path(forest), 0o644)
    await click(page, '저장 재시도')
    await saved(page, 3)
    east.height = 530
    assert.deepEqual(await read(forest), expected)
    await tree(annotated).click()
    await opened(page, annotated)
    await height.fill('550')
    await height.press('Enter')
    await loaded(page, 1)
    await press()
    await fail('project.lossy')
    await shot(page, dir, 'comments')
    assert.equal((await f.read(annotated)).toString(), annotatedText)
    await setCopy(ctx, null)
    await click(page, '사본 저장')
    await page.waitForFunction(() => window.editorMetrics().dirty)
    await page.waitForLoadState()
    await setCopy(ctx, f.path(annotated))
    await click(page, '사본 저장')
    await fail('project.exists')
    assert.equal((await f.read(annotated)).toString(), annotatedText)
    await setCopy(ctx, f.path('saved-copy.yaml'))
    await click(page, '사본 저장')
    await page.getByRole('status').filter({ hasText: 'saved-copy.yaml' }).waitFor()
    assert.ok((await stats(page)).dirty)
    east.height = 550
    assert.deepEqual(await read('saved-copy.yaml'), expected)
    assert.deepEqual(await f.read(control), f.bytes[control])
    assert.deepEqual(await f.read(manifestName), f.bytes[manifestName])
    await shot(page, dir, 'copy')
    await save(dir, 'report', {
      disk: await read(forest),
      copy: await read('saved-copy.yaml'),
      options: await app.evaluate(() => globalThis.copyOptions),
      metrics: await stats(page),
    })
    await tree(forest).click()
    await click(page, '변경 버리기')
    await opened(page, forest)
    await idle(page)
    await pair(page, 530)
    await quit(ctx)
    console.log(
      'PASS shortcut, menu, toolbar, read-only retry, invalid field, comment protection and exclusive copy, regular process exit',
    )
  })
})
