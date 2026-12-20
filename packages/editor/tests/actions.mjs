import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { PerspectiveCamera, Vector3 } from 'three'
import { settle, stats } from './launch.mjs'

export const tool = (page, id) => page.locator('[data-tool="' + id + '"]')
export const button = (scope, name) => scope.getByRole('button', { name, exact: true })
export const field = (page, id, name = '높이') =>
  tool(page, id).getByRole('spinbutton', { name, exact: true })
export const click = (page, name) => button(page, name).click()
export const loaded = (page, revision) =>
  page.waitForFunction((n) => window.editorMetrics().revision === n, revision)
export const shot = async (page, dir, name) => {
  await settle(page)
  return page.screenshot({ path: join(dir, name + '.png') })
}
export async function download(page, dir, selector, name) {
  const [asset] = await Promise.all([page.waitForEvent('download'), selector.click()])
  const path = join(dir, name)
  await asset.saveAs(path)
  return JSON.parse(await readFile(path, 'utf8'))
}
export const inputFile = (page, data) =>
  page.locator('input[aria-label="작업 공간 파일"]').setInputFiles({
    name: 'comparison.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
export const drag = async (page, element, dx, dy) => {
  const b = await element.boundingBox()
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 6 })
  await page.mouse.up()
  await settle(page)
}

// Compute a point on a real section independently from the DOM picking code.
export async function pick(page, feature, id = 'view') {
  const canvas = tool(page, id).locator('canvas.scene')
  const b = await canvas.boundingBox()
  const { pose, size } = (await stats(page)).views.find((v) => v.id === id)
  const camera = new PerspectiveCamera(pose.fov, size[0] / size[1], 1, 100000)
  camera.position.set(...pose.eye)
  camera.lookAt(...pose.target)
  camera.updateMatrixWorld()
  const [x, y, z] = feature.base
  const p = new Vector3(x, y + 0.79 * feature.height, z).project(camera)
  const point = { x: b.x + ((p.x + 1) * b.width) / 2, y: b.y + ((1 - p.y) * b.height) / 2 }
  await page.mouse.click(point.x, point.y)
  await settle(page)
  return { ...point, target: (await stats(page)).targets.following }
}
export async function add(page, title) {
  await click(page, '도구 추가')
  await click(page.getByRole('dialog'), title + ' 추가')
  await settle(page)
}
export async function reveal(page, id) {
  await page.keyboard.press('Control+k')
  const finder = page.getByRole('searchbox', { name: '도구 찾기' })
  await finder.fill(id)
  await finder.press('Enter')
  await settle(page)
}
export async function closeTool(page, id) {
  await click(tool(page, id), '도구 메뉴')
  await click(page.getByRole('dialog'), '도구 닫기')
  await settle(page)
}

// Long strips deliberately use inexpensive pinned tools; GPU pressure is covered by residency.mjs.
export function inspectorTabs(source, count) {
  const workspace = structuredClone(source)
  const children = [workspace.layout]
  const pinned = workspace.objects.find((t) => t.id === 'pinned')
  for (let i = 2; i <= count; i++) {
    const id = 'tower-' + i
    workspace.objects.push({ ...pinned, id })
    children.push({
      kind: 'canvas',
      children: [{ position: [0, 0], size: [400, 500], content: { ref: id } }],
    })
  }
  workspace.layout = { kind: 'tabs', active: count - 1, children }
  return workspace
}
