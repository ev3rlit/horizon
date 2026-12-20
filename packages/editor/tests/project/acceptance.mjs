import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { fixture, forest, control, manifestName } from './fixture.mjs'
import { button, field, loaded, shot } from '../actions.mjs'
import { stats } from '../launch.mjs'

// An acceptance run must never silently fall back to Vite or the development binary.
process.env.EDITOR_MODE ??= 'standalone'
const { scenario, save, shortcut, mode } = await import('./electron.mjs')
const { choose, idle, opened, pair, pinPair, quit, resumeState, saved, splitWorkspace } =
  await import('./steps.mjs')
assert.equal(mode, 'standalone')
const verifier = fileURLToPath(new URL('./verify.mjs', import.meta.url))
const row = (page, name) => page.getByRole('treeitem', { name, exact: true })
async function nativeFolder(ctx, f) {
  // Require an unpredictable marker before typing anything into a real project.
  const marker = 'fixture-' + randomUUID() + '.txt'
  await f.write(marker, 'Everlight native picker test')
  const { page, report, child } = ctx
  const open = button(page, '프로젝트 폴더 열기')
  for (const cancel of [true, false]) {
    console.log('Native folder picker', child.pid, cancel ? 'CANCEL' : 'SELECT ' + f.root)
    await open.click()
    await page.waitForFunction(
      () => document.querySelector('[aria-label="프로젝트 폴더 열기"]')?.disabled,
    )
    await page.waitForFunction(
      () => !document.querySelector('[aria-label="프로젝트 폴더 열기"]')?.disabled,
      undefined,
      { timeout: 240000 },
    )
    if (cancel) assert.equal((await stats(page)).project, undefined)
    else await row(page, marker).waitFor()
    ;(report.dialogs ??= []).push({
      substituted: false,
      canceled: cancel,
      marker: cancel ? undefined : marker,
    })
  }
}
async function status(page, path, dirty) {
  const current = await stats(page)
  assert.equal(current.dirty, dirty)
  assert.equal(current.pending, 0)
  assert.equal(current.saving, false)
  assert.equal(current.external, undefined)
  assert.equal(current.recovery, undefined)
  assert.equal(current.path, path)
  assert.equal(current.project, 'forest-lab')
  const expected = dirty ? '수정됨' : '저장됨'
  assert.equal(await row(page, path).getAttribute('aria-selected'), 'true')
  assert.ok((await row(page, path).getAttribute('aria-description')).includes(expected))
  assert.equal(await page.locator('.explorer-document strong').innerText(), expected)
  assert.equal(await button(page, '월드 저장').getAttribute('data-dirty'), dirty ? 'true' : null)
  return current
}

await scenario('acceptance', async ({ start, tmp, dir, profile }) => {
  for (const [format, path] of [
    ['yaml', forest],
    ['json', control],
  ]) {
    const f = await fixture(tmp, 'Forest Lab ' + format.toUpperCase())
    const folder = join(dir, format)
    const original = join(folder, 'original')
    await mkdir(join(original, 'worlds'), { recursive: true })
    for (const name of [manifestName, forest, control])
      await writeFile(join(original, name), f.bytes[name])
    const userData = profile + '-' + format
    let first, layout, hash
    const inspect = async (name, ctx) => {
      const { stdout } = await promisify(execFile)(process.execPath, [
        '--import',
        'tsx',
        verifier,
        original,
        f.root,
        path,
      ])
      const disk = JSON.parse(stdout)
      assert.notEqual(disk.pid, ctx.child.pid)
      assert.notEqual(disk.pid, process.pid)
      assert.equal(disk.files[path].after, hash)
      await save(folder, name, disk)
      console.log('PASS external reader', disk.pid, disk.format, disk.heights, disk.onlyChange)
    }
    await start(async (ctx) => {
      const { page, child, report } = ctx
      first = child.pid
      report.format = format
      assert.match(page.url(), /^file:/)
      assert.equal((await stats(page)).project, undefined)
      await shot(page, folder, '01-launch')
      if (process.env.NATIVE_PICKER === '1' && format === 'yaml') await nativeFolder(ctx, f)
      else await choose(ctx, f.root)
      await opened(page, forest)
      await idle(page)
      // Explicit tree navigation exercises the non-entrypoint too.
      for (const file of path === forest ? [control, forest] : [control]) {
        await row(page, file).click()
        await opened(page, file)
        await idle(page)
      }
      await pinPair(page)
      const initial = await status(page, path, false)
      await shot(page, folder, '02-opened')
      const east = field(page, 'pinned')
      await east.fill('510')
      await east.press('Enter')
      await loaded(page, 1)
      await splitWorkspace(page)
      await pair(page, 510, 470)
      const edited = await status(page, path, true)
      assert.equal(edited.documentId, initial.documentId)
      assert.equal(edited.layoutChanged, true)
      assert.deepEqual(await f.read(path), f.bytes[path])
      layout = resumeState(edited)
      await save(folder, 'edited', layout)
      await shot(page, folder, '03-edited')
      await page.keyboard.press(shortcut + 's')
      report.saveShortcut = shortcut + 's'
      await saved(page, 1)
      const result = await status(page, path, false)
      assert.equal(result.layoutChanged, true)
      assert.deepEqual(resumeState(result), layout)
      assert.notEqual(result.diskHash, initial.diskHash)
      hash = result.diskHash
      await pair(page, 510, 470)
      await shot(page, folder, '04-saved')
      await inspect('disk-saved', ctx)
      await mkdir(join(folder, 'saved', 'worlds'), { recursive: true })
      for (const name of [manifestName, forest, control])
        await writeFile(join(folder, 'saved', name), await f.read(name))
      assert.ok(report.workers.some((url) => url.includes('generator.worker')))
      await quit(ctx)
    }, userData)
    await start(async (ctx) => {
      const { page, child, report } = ctx
      report.format = format
      assert.notEqual(child.pid, first)
      await opened(page, path)
      await idle(page)
      await page.waitForFunction(
        () => window.editorMetrics().views.filter((v) => v.draws > 0).length === 2,
      )
      await pair(page, 510, 470)
      const live = await status(page, path, false)
      assert.equal(live.diskHash, hash)
      assert.equal(live.layoutChanged, false)
      assert.equal(await page.locator('canvas.scene:visible').count(), 2)
      assert.equal(await page.getByRole('tab', { name: '북쪽 능선', exact: true }).count(), 1)
      await save(folder, 'resumed', resumeState(live))
      assert.deepEqual(resumeState(live), layout)
      await shot(page, folder, '05-resumed')
      await quit(ctx)
      await inspect('disk-reopened', ctx)
      console.log(
        'PASS',
        path,
        first,
        '→',
        child.pid,
        '510/470, clean, same document, split, active tab and pins',
      )
    }, userData)
  }
})
