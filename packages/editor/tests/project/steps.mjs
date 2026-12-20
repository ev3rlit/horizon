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
export async function quit({ app, child, page, report }) {
  // Playwright's ElectronApplication.close calls app.quit and detaches the
  // Node inspector. Sending another quit during shutdown can strand the inspector.
  const start = Date.now()
  const closed = page.isClosed() ? Promise.resolve() : page.waitForEvent('close', { timeout: 45000 })
  const exit =
    child.exitCode === null && child.signalCode === null ? once(child, 'exit') : Promise.resolve()
  const timer = setTimeout(() => {
    report.timedOutMs = Date.now() - start
    child.kill('SIGKILL')
  }, 120000)
  try {
    const shutdown = child.exitCode === null && !child.signalCode ? app.close() : Promise.resolve()
    await Promise.all([
      closed.then(() => {
        report.windowClosedMs = Date.now() - start
      }),
      shutdown,
      exit,
    ])
    assert.equal(child.exitCode, 0)
    assert.equal(child.signalCode, null)
    report.normalExit = {
      pid: child.pid,
      code: child.exitCode,
      signal: child.signalCode,
      elapsedMs: Date.now() - start,
    }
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
export async function splitWorkspace(page) {
  const tab = (name) => page.getByRole('tab', { name, exact: true })
  await click(page, '새 캔버스')
  await page.waitForFunction(() => window.editorMetrics().views[1]?.draws > 0)
  await tab('캔버스 2').dblclick()
  const title = page.getByRole('textbox', { name: '캔버스 이름' })
  await title.fill('북쪽 능선')
  await title.press('Enter')
  await tab('북쪽 능선').waitFor()
  await tab('캔버스 1').click()
  await tab('북쪽 능선').click()
  await click(page, '오른쪽으로 분할')
  await page.waitForFunction(() => document.querySelectorAll('canvas.scene').length === 2)
  await settle(page)
  assert.equal(await page.locator('canvas.scene:visible').count(), 2)
  assert.equal((await stats(page)).workspace.layout.kind, 'split')
}
export function resumeState(data) {
  const { path, documentId, project, explorer, activeTab, workspace, notes, targets, selections } = data
  return { path, documentId, project, explorer, activeTab, workspace, notes, targets, selections }
}

export async function choose({ app, page, report }, folder, trigger = '프로젝트 폴더 열기') {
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
  await click(page, trigger)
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
