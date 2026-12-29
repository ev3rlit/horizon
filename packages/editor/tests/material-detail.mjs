import { run, settle } from './launch.mjs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'

await run(async ({ open, dir, save }) => {
  const page = await open(1600, 960, '&sample=material-sphere&material=concrete_wall_009')
  const canvas = page.locator('canvas.sphere-viewport')
  const toggle = page.getByRole('checkbox', { name: '확대 영역 정밀 계산' })
  await page.waitForFunction(
    () =>
      document.querySelector('canvas[data-size="2048"][data-rendered]') &&
      !document.querySelector('.ms-spin'),
    null,
    { timeout: 90000 },
  )
  await settle(page)
  const api = await canvas.getAttribute('data-api')
  const image = async (name) =>
    PNG.sync.read(await canvas.screenshot({ path: join(dir, name + '.png') }))
  const change = (a, b, edge) => {
    let diff = 0,
      count = 0
    for (let y = 0; y < a.height; y++)
      for (let x = 0; x < a.width; x++) {
        const dist = Math.max(Math.abs(x - a.width / 2), Math.abs(y - a.height / 2))
        if (edge ? dist < Math.min(a.width, a.height) * 0.42 : dist > 100) continue
        const i = 4 * (y * a.width + x)
        for (let k = 0; k < 3; k++) diff += Math.abs(a.data[i + k] - b.data[i + k])
        count += 3
      }
    return diff / count
  }
  assert.equal(await canvas.getAttribute('data-detail'), null)
  await image('initial')
  await toggle.uncheck()
  await canvas.hover()
  await page.mouse.wheel(0, -1475)
  await settle(page)
  const coarse = await image('coarse')
  await toggle.check()
  const wait = async (previous = '') => {
    await page.waitForFunction(
      (p) => {
        const c = document.querySelector('canvas[data-detail="8192"]')
        return c && c.dataset.region !== p
      },
      previous,
      { timeout: 45000 },
    )
    await settle(page)
    return canvas.getAttribute('data-region')
  }
  const first = await wait()
  const detail = await image('refined')
  const mid = change(coarse, detail, false),
    edge = change(coarse, detail, true)
  assert.ok(mid > 0.08, 'The magnified centre did not receive new samples. ' + mid)
  assert.ok(edge < 0.2, 'Outside of the refined window changed. ' + edge)
  await canvas.press('ArrowRight')
  await canvas.press('ArrowRight')
  const rotated = await wait(first)
  await image('rotated')
  await page.getByRole('button', { name: '확대율 초기화' }).click()
  await page.waitForFunction(() => !document.querySelector('canvas[data-detail]'))
  const result = { api, first, rotated, mid, edge }
  console.log(JSON.stringify(result))
  await save('refinement', result)
})
