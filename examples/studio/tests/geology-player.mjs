import { launch } from '../../../tests/launch.mjs'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
const pass = process.argv.includes('--matterhorn')
const auto = pass && !process.argv.includes('--multiscale') && !process.argv.includes('--original-material')
const out = process.env.OUT ?? (pass ? 'artifacts/matterhorn/pass/player' : 'artifacts/next/geology')
await mkdir(out, { recursive: true })
const app = await launch([
  process.env.ASAR ?? '.',
  '--player',
  pass ? '--world=09-matterhorn.json' : '--world=08-romsdalen.json',
  '--virtual=direct',
  '--geology',
  pass ? '--bookmark=grain' : '--bookmark=outcrop',
  '--paused',
  '--gate',
  ...process.argv.slice(2).filter((arg) => arg !== '--matterhorn'),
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
    await page.waitForFunction(
      (name) => document.title.includes(name),
      pass ? 'Matterhorn' : 'Romsdalen',
    )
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
    if (process.argv.includes('--terrain-pages')) assert.match(stats, /산악 지형 [1-9].+1,456,408면/)
    if (process.argv.includes('--micro')) assert.match(stats, /미세 변위 [1-5]개 .+512,000면/)
    if (process.argv.includes('--river-flow')) assert.match(stats, /물길 [1-9].+셀 · 장애물 [1-9].+셀/)
    await page.screenshot({ path: join(out, 'player.png') })
    if (pass) {
      assert.match(stats, /암반 · 가상화/)
      if (auto) assert.match(stats, /암반 재질 고해상도 \/ 고해상도/)
      if (process.argv.includes('--multiscale')) assert.match(stats, /다중 스케일/)
      const wait = async (mode, fixed, key) => {
        await page.keyboard.press(key)
        await page.waitForFunction(
          ({ mode, fixed }) => {
            const text = document.querySelector('#hud').textContent
            return (
              text.includes('암반 · ' + mode) &&
              /대기 0 · 오류 0/.test(text) &&
              /실사 스캔 [1-9]/.test(text) &&
              text.includes('실사 스캔 2,829,072 /') === fixed
            )
          },
          { mode, fixed },
          { timeout: 60000 },
        )
        const hud = await page.locator('#hud').innerText()
        if (process.argv.includes('--multiscale')) assert.match(hud, /다중 스케일/)
        if (auto)
          assert.match(
            hud,
            process.argv.includes('--reactive-material') ? /· 자동 재질/ : /예측 자동 재질/,
          )
        assert.match(hud, /#198\b/)
        console.log(
          mode,
          hud
            .split('\n')
            .filter((line) => /스캔|형상 버퍼/.test(line))
            .join('  '),
        )
      }
      await wait('최상세 고정', true, 'k')
      await wait('일반 메시', true, 'k')
      await wait('클러스터', false, 'k')
      await page.screenshot({ path: join(out, 'clusters.png') })
      await wait('가상화', false, 'k')
      await wait('클러스터', false, 'Shift+k')
      await wait('가상화', false, 'k')
      await page.keyboard.press('b')
      await page.locator('#notice').filter({ hasText: '길가 바위' }).waitFor()
      const visible = async (previous = '') => {
        await page.waitForFunction((last) => {
          const text = document.querySelector('#hud').textContent
          const faces = text.match(/실사 스캔 ([1-9][\d,]*) /)?.[1]
          return faces && faces !== last && /대기 0 · 오류 0/.test(text)
        }, previous)
        return (await page.locator('#hud').innerText()).match(/실사 스캔 ([1-9][\d,]*) /)[1]
      }
      const start = await visible()
      await page.keyboard.press('w', { delay: 360 })
      const moved = await visible(start)
      console.log('길가 바위 접근', start, moved)
      await page.keyboard.press('f')
      await page.keyboard.press('Space')
      await page.waitForFunction(() => !document.querySelector('#hud').textContent.includes('#198'))
      await page.keyboard.press('Space')
      await visible(moved)
      assert.equal(await page.locator('#error').isVisible(), false)
    }
    assert.deepEqual(errors, [])
  } finally {
    console.log(await page.locator('body').innerText(), errors)
  }
} finally {
  await app.close()
}
