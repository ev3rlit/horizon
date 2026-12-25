import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launch } from '../../../tests/launch.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'

const out = process.env.OUT ?? 'artifacts/coast/player'
const scene = JSON.parse(await readFile('examples/studio/worlds/10-brimvik.json', 'utf8'))
await mkdir(out, { recursive: true })
const app = await launch([
  process.env.ASAR ?? '.',
  '--player',
  '--world=10-brimvik.json',
  '--bookmark=strand',
  '--paused',
  '--gate',
])
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|Invalid ShaderModule|TSL:/.test(m.text()))
      errors.push(m.text().slice(0, 440))
  })
  const hud = page.locator('#hud')
  const grab = (name) => page.screenshot({ path: join(out, name + '.png') })
  const read = async (mode, frame) => {
    await page.waitForFunction(
      ({ mode, frame }) => {
        const t = document.querySelector('#hud').textContent
        return (
          t.includes('암반 · ' + mode) &&
          t.includes('#' + frame + '\n') &&
          /실사 스캔 [1-9]/.test(t) &&
          /대기 0 · 오류 0/.test(t)
        )
      },
      { mode, frame },
      { timeout: 20000 },
    )
    const lines = await hud.innerText()
    const budget = lines.match(/스캔 텍스처 예약 ([\d.]+) \/ ([\d.]+) MiB · 최대 ([\d.]+)/)
    assert.ok(budget)
    assert.equal(Number(budget[2]), scene.render.virtualGeometry.textureBudgetMiB)
    assert.ok(Number(budget[1]) <= Number(budget[3]) && Number(budget[3]) <= Number(budget[2]))
    const counts = lines
      .match(/실사 스캔 ([\d,]+) \/ ([\d,]+)면/)
      .slice(1)
      .map((s) => Number(s.replaceAll(',', '')))
    if (['일반 메시', '최상세 고정'].includes(mode)) assert.equal(counts[0], counts[1])
    else assert.ok(counts[0] > 0 && counts[0] < counts[1])
    console.log(mode, frame, counts)
    return lines
  }
  try {
    await page.waitForFunction((name) => document.title.includes(name), scene.name, { timeout: 60000 })
    await page.keyboard.press('i')
    await hud.waitFor()
    console.log('first view', page.url(), (await hud.innerText()).split('\n').slice(0, 3))
    const base = await read('가상화', 0)
    assert.match(base, /WebGPU/)
    assert.match(base, /스캔 페이지 [1-9]/)
    assert.match(base, /GPU 집계 [1-9]/)
    assert.match(base, /자갈 [1-9]/)
    await writeFile(join(out, 'hud.txt'), base + '\n')
    await grab('player')
    for (const [key, mode] of [
      ['k', '최상세 고정'],
      ['k', '일반 메시'],
      ['k', '클러스터'],
      ['k', '가상화'],
      ['Shift+k', '클러스터'],
      ['k', '가상화'],
    ]) {
      await page.keyboard.press(key)
      await read(mode, 0)
      if (mode === '클러스터') await grab('clusters')
    }
    for (const mark of [...scene.bookmarks.slice(1), scene.bookmarks[0]]) {
      await page.keyboard.press('b')
      await page.locator('#notice').filter({ hasText: mark.label }).waitFor()
      await page.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
      await read('가상화', mark.frame)
    }
    await page.keyboard.press('t')
    await page.waitForFunction(() => document.querySelector('#hud').textContent.includes('지표 추적'))
    const before = await grab('standing')
    const visible = async () => (await hud.innerText()).match(/해안 암반 (\d+)/)[1]
    const n = await visible()
    await page.keyboard.press('w', { delay: 860 })
    await page.waitForFunction(
      (n) => document.querySelector('#hud').textContent.match(/해안 암반 (\d+)/)?.[1] !== n,
      n,
    )
    const after = await grab('walk')
    const diff = measureRGB(before, after)
    assert.ok(diff.mean > 6)
    assert.match(await hud.innerText(), /지표 추적 1\.70 m/)
    console.log('walk', n, await visible(), 'RGB difference', diff.mean.toFixed(2))
    await page.keyboard.press('f')
    await page.keyboard.press('Space')
    await page.waitForFunction(
      () => Number(document.querySelector('#hud').textContent.match(/#(\d+)/)?.[1]) > 12,
    )
    await page.keyboard.press('Space')
    assert.ok(!(await page.locator('#error').isVisible()))
    assert.deepEqual(errors, [])
  } catch (e) {
    console.log(await page.locator('body').innerText(), errors)
    await grab('failure')
    throw e
  }
} finally {
  await app.close()
}
