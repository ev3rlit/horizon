// Measure display cadence independently of the input replay and pass timings.
import { chromium } from 'playwright'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

const api = process.argv[2] ?? 'webgpu'
assert.ok(['webgpu', 'webgl2'].includes(api))
const base = process.env.DEMO_BASE ?? 'http://127.0.0.1:5198/rendering/demos/'
const out = join(process.env.DEMO_OUT ?? 'artifacts/demo-qa/focus', api)
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  ...(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }),
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
const cases = [
  ['sunset', ''],
  ['D06', 'd=06'],
  ['D06-plain', 'd=06&detail=off'],
  ['D08', 'd=08'],
  ['D19', 'd=19'],
  ['D20', 'd=20'],
]
try {
  for (const [name, params] of cases) {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    try {
      await page.goto(base + '?api=' + api + '&h=720&' + params)
      await page.waitForFunction(
        () => document.body.dataset.error || Number(document.body.dataset.frames) >= 150,
        null,
        { timeout: 90000 },
      )
      assert.equal(await page.locator('body').getAttribute('data-error'), null)
      const detail = await page.locator('#metrics').innerText()
      if (name === 'sunset') assert.match(detail, /해질녘/)
      if (name.startsWith('D06')) assert.equal(await page.locator('#strip a[href*="D11"]').count(), 0)
      await page.mouse.move(80, 80)
      await page.locator('#pause').click()
      await page.locator('#tools').click()
      async function save(action, suffix) {
        const download = page.waitForEvent('download')
        await page.locator(action).click()
        const d = await download
        const file = join(out, name + suffix)
        await d.saveAs(file)
        return readFileSync(file)
      }
      const json = JSON.parse(await save('#save', '-inputs.json'))
      const screen = PNG.sync.read(await save('#snap', '.png'))
      assert.deepEqual([screen.width, screen.height], [1280, 720])
      let sum = 0,
        low = 0,
        high = 0
      for (let i = 0; i < screen.data.length; i += 4) {
        const y = screen.data[i] * 0.2126 + screen.data[i + 1] * 0.7152 + screen.data[i + 2] * 0.0722
        sum += y
        if (y < 4) low++
        if (y > 251) high++
      }
      const pixels = screen.width * screen.height
      assert.ok(low + high < pixels * 0.99)
      const intervalMs = json.intervals.slice(30, 150)
      const sorted = [...intervalMs].sort((a, b) => a - b)
      const result = {
        api,
        browser: browser.version(),
        name,
        params,
        size: json.size,
        metrics: detail,
        eye: json.events.at(-1).eye,
        meanCodeValue: sum / pixels,
        below4: low / pixels,
        above251: high / pixels,
        medianMs: (sorted[59] + sorted[60]) / 2,
        p95Ms: sorted[113],
        intervalMs,
        errors,
      }
      assert.deepEqual(errors, [])
      writeFileSync(join(out, name + '.json'), JSON.stringify(result, null, 2) + '\n')
      console.log(
        name,
        result.medianMs.toFixed(2),
        result.p95Ms.toFixed(2),
        result.meanCodeValue.toFixed(1),
      )
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
