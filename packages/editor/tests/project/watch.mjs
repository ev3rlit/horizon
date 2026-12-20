import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parse, stringify } from 'yaml'
import { scenario, save, shortcut } from './electron.mjs'
import { fixture, forest, control, manifestName } from './fixture.mjs'
import { choose, opened, idle, quit, saved, setCopy, pair } from './steps.mjs'
import { field, click, shot, loaded, tool } from '../actions.mjs'
import { stats, settle } from '../launch.mjs'
await scenario('watch', async ({ start, tmp, dir }) => {
  const f = await fixture(tmp)
  const actions = [],
    steps = []
  const run = (operation, path, input = '', target) => {
    const script = fileURLToPath(new URL('./outside.mjs', import.meta.url))
    const pid = Number(
      execFileSync(
        process.execPath,
        [script, operation, f.path(path), ...(target ? [f.path(target)] : [])],
        { input },
      ),
    )
    assert.notEqual(pid, process.pid)
    actions.push({ operation, path, target, pid })
  }
  const world = (height) => {
    const value = structuredClone(f.world)
    value.architecture.features.find((f) => f.id === 'east-guard').height = height
    return value
  }
  const change = (height, path = forest) => run('write', path, stringify(world(height)))
  const value = async (path) => parse((await f.read(path)).toString())
  await start(async (ctx) => {
    const { page } = ctx
    const row = (name) => page.getByRole('treeitem', { name, exact: true })
    const press = () => page.keyboard.press(shortcut + 's')
    const input = field(page, 'pinned')
    const measure = async (label) => {
      const m = await stats(page)
      const { revision, compiles, installations, external, dirty, diskHash, path, documentId } = m
      steps.push({
        label,
        revision,
        compiles,
        installations,
        external,
        dirty,
        diskHash,
        path,
        documentId,
      })
      await save(dir, 'watch', { actions, steps })
      return m
    }
    const status = async (kind) => {
      await page.waitForFunction(
        (kind) => (window.editorMetrics().external ?? null) === kind,
        kind ?? null,
      )
      await settle(page)
    }
    const confirm = async (n) => {
      await input.fill(String(n))
      await input.press('Enter')
    }
    await choose(ctx, f.root)
    await opened(page, forest)
    await idle(page)
    const canvas = await tool(page, 'view').locator('canvas.scene').elementHandle()
    const first = await measure('initial')
    run('mkdir', 'art')
    await row('art').waitFor()
    run('write', 'worlds/extra.json', f.bytes[control])
    await row('worlds/extra.json').waitFor()
    run('move', 'worlds/extra.json', '', 'worlds/renamed.json')
    await row('worlds/renamed.json').waitFor()
    assert.equal(await row('worlds/extra.json').count(), 0)
    run('remove', 'worlds/renamed.json')
    await row('worlds/renamed.json').waitFor({ state: 'detached' })
    await shot(page, dir, 'tree')
    change(485)
    await loaded(page, 1)
    await pair(page, 485)
    const clean = await measure('clean')
    assert.equal(clean.installations, first.installations + 1)
    assert.equal(clean.dirty, false)
    run('write', forest, 'broken: [')
    await status('invalid')
    await pair(page, 485)
    await shot(page, dir, 'invalid')
    change(490)
    await loaded(page, 2)
    await status(undefined)
    await pair(page, 490)
    await confirm(510)
    await loaded(page, 3)
    await press()
    await saved(page, 3)
    const own = await measure('saved')
    assert.deepEqual(await value(forest), world(510))
    change(520)
    await loaded(page, 4)
    await pair(page, 520)
    const after = await measure('after save')
    assert.equal(after.installations, own.installations + 1)
    assert.equal(after.compiles, own.compiles + 1)
    await confirm(535)
    await loaded(page, 5)
    change(545)
    await press()
    await status('conflict')
    await shot(page, dir, 'conflict')
    await pair(page, 535)
    assert.deepEqual(await value(forest), world(545))
    await click(page, '비교')
    const dialog = page.getByRole('dialog', { name: '외부 변경 비교' })
    await dialog.waitFor()
    assert.match(await dialog.innerText(), /east-guard\.height/)
    assert.equal(await dialog.locator('del').innerText(), '545')
    assert.equal(await dialog.locator('ins').innerText(), '535')
    await shot(page, dir, 'compare')
    await click(dialog, '취소')
    await pair(page, 535)
    assert.deepEqual(await value(forest), world(545))
    await setCopy(ctx, f.path('worlds/kept.yaml'))
    await click(page, '사본 저장')
    await row('worlds/kept.yaml').waitFor()
    assert.deepEqual(await value('worlds/kept.yaml'), world(535))
    assert.deepEqual(await value(forest), world(545))
    assert.ok((await measure('kept')).dirty)
    await click(page, '다시 읽기')
    await dialog.waitFor()
    change(555)
    await dialog.getByRole('alert').waitFor()
    await shot(page, dir, 'updated-again')
    await click(dialog, '다시 비교')
    assert.equal(await dialog.locator('del').innerText(), '555')
    await click(dialog, '디스크 내용으로 교체')
    await status(undefined)
    await pair(page, 555)
    assert.equal((await measure('accepted')).dirty, false)
    const moved = 'worlds/moved.world.yaml'
    await input.fill('570')
    run('move', forest, '', moved)
    await opened(page, moved)
    const renamed = await measure('renamed')
    assert.equal(renamed.documentId, first.documentId)
    assert.equal(renamed.drafts.pinned.text, '570')
    await shot(page, dir, 'moved')
    await press()
    await saved(page, 7)
    assert.deepEqual(await value(moved), world(570))
    run('remove', moved)
    await status('missing')
    change(570, 'worlds/copy.world.yaml')
    await row('worlds/copy.world.yaml').waitFor()
    await pair(page, 570)
    const missing = await measure('deleted')
    assert.equal(missing.path, moved)
    assert.equal(missing.external, 'missing')
    await shot(page, dir, 'deleted')
    assert.ok(await canvas.evaluate((node) => node.isConnected))
    run('move', 'worlds/copy.world.yaml', '', moved)
    await status(undefined)
    run('move', moved, '', forest)
    await opened(page, forest)
    assert.equal((await measure('restored')).installations, missing.installations)
    assert.deepEqual(await f.read(control), f.bytes[control])
    assert.deepEqual(await f.read(manifestName), f.bytes[manifestName])
    await quit(ctx)
    console.log(
      'PASS external process, tree convergence, clean reload, own event, conflict, refreshed review, copy, rename and delete',
    )
  })
})
