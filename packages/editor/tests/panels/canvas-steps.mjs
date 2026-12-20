import assert from 'node:assert/strict'
import { click } from '../actions.mjs'
import { stats, settle } from '../launch.mjs'
import { select, fill } from './steps.mjs'
export const library = async (page) => {
  await click(page, '캔버스 라이브러리')
  const dialog = page.getByRole('dialog', { name: '캔버스 라이브러리' })
  await dialog.waitFor()
  return dialog
}
export const sheetIds = async (page) => {
  const { activeTab, notes } = await stats(page)
  const origin = notes.origins.find((o) => o.sheet === activeTab)
  return Object.fromEntries(origin.tools.map(({ local, id }) => [local, id]))
}
export async function openSheet(page, label, values = {}, version = 1) {
  const dialog = await library(page)
  await click(dialog, label + ' v' + version + ' 선택')
  for (const [name, value] of Object.entries(values)) await select(dialog, name, value)
  return showSheet(page, dialog)
}
export async function showSheet(page, dialog) {
  await click(dialog, '캔버스 새 탭에서 열기')
  await dialog.waitFor({ state: 'hidden' })
  await settle(page)
  return sheetIds(page)
}
export async function copySheet(page, id, title, independent = false) {
  const dialog = await library(page)
  await click(dialog, '내 캔버스로 저장')
  await fill(dialog, '캔버스 이름', title)
  await fill(dialog, '캔버스 ID', id)
  if (independent) await select(dialog, '저장 방식', 'copy')
  await click(dialog, '캔버스 저장')
  await dialog.getByRole('status').waitFor()
  assert.equal((await stats(page)).notes.recipes.at(-1).id, id)
  return dialog
}
export const towersInput = { 'east · 구조물': 'east-guard', 'west · 구조물': 'west-guard' }
export const switchTab = async (page, label) => {
  await page
    .getByRole('tablist', { name: '캔버스 탭' })
    .getByRole('tab', { name: label, exact: true })
    .click()
  await settle(page)
}
