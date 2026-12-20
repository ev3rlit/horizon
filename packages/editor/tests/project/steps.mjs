import assert from 'node:assert/strict'
import { button, click, tool, field } from '../actions.mjs'
import { ready, stats, settle } from '../launch.mjs'
import { once } from 'node:events'

export async function setCopy({ app, report }, filePath) {
  await app.evaluate(({ dialog }, filePath) => {
    const original = dialog.showSaveDialog
    dialog.showSaveDialog = async (_win, options) => {
      dialog.showSaveDialog = original
      globalThis.copyOptions = options
      return { canceled: !filePath, filePath }
    }
  }, filePath ?? null)
  ;(report.copies ??= []).push({ substituted: true, canceled: !filePath })
}
export async function quit({ app, child, report }) {
  const exit =
    child.exitCode === null && child.signalCode === null ? once(child, 'exit') : Promise.resolve()
  const timer = setTimeout(() => child.kill('SIGKILL'), 20000)
  try {
    if (child.exitCode === null) await Promise.all([app.close(), exit])
    assert.equal(child.exitCode, 0)
    assert.equal(child.signalCode, null)
    report.normalExit = { pid: child.pid, code: child.exitCode, signal: child.signalCode }
  } finally {
    clearTimeout(timer)
  }
}
export async function saved(page, value) {
  await page.waitForFunction((value) => {
    const m = window.editorMetrics()
    return !m.saving && !m.pending && !m.dirty && m.savedRevision === value
  }, value)
  await settle(page)
}

export async function choose({ app, page, report }, folder) {
  // Replace just the OS response. The real button, preload, trusted frame,
  // main process and filesystem stay in the path.
  await app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog
    globalThis.selection = null
    dialog.showOpenDialog = async (win, options) => {
      dialog.showOpenDialog = original
      globalThis.selection = { title: options.title, properties: options.properties, window: win.id }
      return { canceled: !folder, filePaths: folder ? [folder] : [] }
    }
  }, folder ?? null)
  await click(page, '프로젝트 폴더 열기')
  const details = await app.evaluate(() => globalThis.selection)
  assert.deepEqual(details?.properties, ['openDirectory'])
  ;(report.dialogs ??= []).push({ ...details, substituted: true, canceled: !folder })
}
export async function opened(page, path) {
  await page.waitForFunction(
    (file) => window.editorMetrics().path === file && window.editorMetrics().ready,
    path,
  )
  await ready(page)
  await button(page, '프로젝트 폴더 열기').waitFor({ state: 'visible' })
}
export async function idle(page) {
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="프로젝트 폴더 열기"]')?.disabled,
  )
  await settle(page)
}
export async function pinPair(page, east = 470, west = 470) {
  const view = tool(page, 'view')
  const inspector = tool(page, 'pinned')
  if (await button(inspector, '고정 해제').isVisible()) await click(inspector, '고정 해제')
  await view.getByLabel('장면 선택').selectOption('east-guard')
  await click(inspector, '현재 대상 고정')
  await view.getByLabel('장면 선택').selectOption('west-guard')
  await settle(page)
  await pair(page, east, west)
}
export async function pair(page, east = 470, west = 470) {
  const data = await stats(page)
  assert.equal(data.targets.pinned, 'east-guard')
  assert.equal(data.targets.following, 'west-guard')
  assert.equal(await field(page, 'pinned').inputValue(), String(east))
  assert.equal(await field(page, 'following').inputValue(), String(west))
}
