import assert from 'node:assert/strict'
import { button, click, tool, field } from '../actions.mjs'
import { ready, stats, settle } from '../launch.mjs'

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
