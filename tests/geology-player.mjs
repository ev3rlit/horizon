import { launch } from './launch.mjs'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
const out = process.env.OUT ?? 'artifacts/next/geology'
await mkdir(out, { recursive: true })
const app = await launch([
  process.env.ASAR ?? '.',
  '--player',
  '--world=08-romsdalen.json',
  '--virtual=direct',
  '--geology',
  '--bookmark=outcrop',
  '--paused',
  '--gate',
  ...process.argv.slice(2),
])
try {
  const page = await app.firstWindow(),
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|Invalid ShaderModule|TSL:/.test(m.text()))
      errors.push(m.text().slice(0, 500))
  })
  try {
    await page.waitForFunction(() => document.title.includes('Romsdalen'))
    await page.keyboard.press('i')
    await page.waitForFunction(
      () => {
        const s = document.querySelector('#hud').textContent
        return /GPU 집계 [1-9]/.test(s) && /스캔 페이지 [1-9]/.test(s) && /대기 0 · 오류 0/.test(s)
      },
      null,
      { timeout: 60000 },
    )
    const stats = await page.locator('#hud').innerText()
    assert.match(stats, /실사 스캔 .+2,829,072면/)
    assert.match(stats, /WebGPU/)
    await page.screenshot({ path: join(out, 'player.png') })
    assert.deepEqual(errors, [])
  } finally {
    console.log(await page.locator('body').innerText(), errors)
  }
} finally {
  await app.close()
}
