// Run against the dev server or a static production build via DEMO_BASE.
import { chromium } from 'playwright'
import { deepStrictEqual, ok } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const api = (process.argv[2] ?? 'webgpu').replace(/^api=/, '')
ok(['webgl2', 'webgpu'].includes(api), 'webgl2 또는 webgpu를 선택하세요.')
const base = process.env.DEMO_BASE ?? 'http://127.0.0.1:5198/rendering/demos/'
const out = join(process.env.DEMO_OUT ?? 'artifacts/demo-qa/trips', api)
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  ...(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }),
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})

async function trip(id) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const file = (suffix) => join(out, id + suffix)
  const errors = [],
    checkpoints = []
  const url = new URL(base)
  url.search = new URLSearchParams({ api, d: id, h: '360' }).toString()
  const report = { id, api, url: url.href, browser: browser.version(), checkpoints, errors }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (line) => {
    if (line.type() === 'error' || /GPUValidationError|INVALID_OPERATION/.test(line.text()))
      errors.push(line.text().slice(0, 300))
  })
  // Follow actual in-game milestones. Slow frames must not skip a check based on wall time.
  async function checkpoint(name, note, conditions, capture = true) {
    const record = await page.waitForFunction(
      ({ note, conditions, id }) => {
        const { error, frames, demo } = document.body.dataset
        if (error) throw new Error(error)
        if (demo !== id || Number(frames) < 8) return false
        const text = document.querySelector('#note').textContent
        if (!text.includes(note)) return false
        const metrics = Object.fromEntries(
          Array.from(document.querySelectorAll('#metrics div'), (el) => [
            el.firstChild.textContent,
            el.lastChild.textContent,
          ]),
        )
        if (!Object.entries(conditions).every(([key, prefix]) => metrics[key]?.startsWith(prefix)))
          return false
        return { frame: Number(frames), note: text, metrics }
      },
      { note, conditions, id },
      { timeout: 90000 },
    )
    checkpoints.push({ name, ...(await record.jsonValue()) })
    await record.dispose()
    if (capture)
      await page.locator('#stage').screenshot({ path: file('-' + name + '.jpg'), quality: 91 })
  }
  try {
    await page.goto(url.href)
    const drive = id === 'D19'
    await checkpoint(
      'start',
      '',
      drive ? { 목표: 'A 이끼', 입수: '0회' } : { 날씨: '맑음', 소지품: '젖은 장갑판' },
    )
    const offer = page.locator('#interact')
    ok(await offer.isHidden())
    await page.keyboard.press('1')
    async function checkOffer() {
      await offer.waitFor({ state: 'visible', timeout: 90000 })
      report.offer = await offer.getAttribute('aria-label')
      deepStrictEqual(report.offer, drive ? '표본 기록' : '장갑판 교환')
    }
    if (drive) {
      await checkOffer()
      await checkpoint('ford', '바퀴가 물에 잠겨', { 입수: '1회', 목표: 'B 현무암' })
      await checkpoint('end', '귀환 능선 도착', { 입수: '2회', 속도: '0 km/h', 목표: '귀환' })
    } else {
      await checkpoint('rain', '수문이 닫혔습니다', { 날씨: '비', 소지품: '젖은 장갑판' }, false)
      await checkpoint('seal', '장갑판 앞에서 멈춘 뒤', { 목표: '27번 창고', 날씨: '비' })
      await checkOffer()
      await checkpoint('end', '산길에 복귀', { 날씨: '맑음', 소지품: '새 장갑판', 목표: '산길 · 0 m' })
    }
    ok(await offer.isHidden())
    await page.mouse.move(80, 80)
    await page.locator('#tools').click()
    const pending = page.waitForEvent('download')
    await page.locator('#save').click()
    const input = file('-inputs.json')
    await (await pending).saveAs(input)
    const replay = fileURLToPath(new URL('./replay.mjs', import.meta.url))
    const json = execFileSync(process.execPath, ['--import', 'tsx', replay, input], {
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: fileURLToPath(new URL('../../tsconfig.json', import.meta.url)),
      },
      encoding: 'utf8',
    })
    ;[report.replay] = JSON.parse(json)
    deepStrictEqual(
      [report.replay.id, report.replay.api, report.replay.resolution],
      [id, api, [640, 360]],
    )
  } catch (e) {
    errors.push(e.message.slice(0, 750))
    await page.screenshot({ path: file('-error.jpg') }).catch(() => {})
  } finally {
    await page.close()
    writeFileSync(file('.json'), JSON.stringify(report, null, 2) + '\n')
  }
  console.log(api, id, errors.length ? errors.join('\n') : '완주 및 입력 대조 통과')
  if (errors.length) process.exitCode = 1
}
try {
  for (const id of ['D19', 'D20']) await trip(id)
} finally {
  await browser.close()
}
