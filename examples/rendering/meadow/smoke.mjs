import { chromium } from 'playwright'
const [api = 'webgpu', height = '1080', list = '1', width = '1536', frame = '6'] = process.argv.slice(2)
const browser = await chromium.launch({
  channel: 'chrome',
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({
    viewport: { width: +width, height: Math.round((+width * 9) / 16) },
  })
  page.on('pageerror', (e) => console.log('error', e.message.slice(0, 600)))
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) console.log(m.text().slice(0, 670))
  })
  await page.goto(
    'http://127.0.0.1:5198/rendering/meadow/?api=' +
      api +
      '&h=' +
      height +
      '&view=' +
      list.split(',')[0],
  )
  await page.addStyleTag({ content: '.hud, #stick{display:none!important}' })
  for (const view of list.split(',')) {
    const start = Date.now()
    if (view !== list.split(',')[0]) await page.keyboard.press(view)
    await page.waitForFunction(
      (v) => document.body.dataset.error || document.body.dataset.view === v,
      view,
      { timeout: 22000 },
    )
    const f = await page.evaluate(() => Number(document.body.dataset.frames))
    await page.waitForFunction(
      (n) => document.body.dataset.error || Number(document.body.dataset.frames) >= n,
      f + Number(frame),
      { timeout: 15000 },
    )
    const info = await page.evaluate(() => ({
      ...document.body.dataset,
      fps: document.querySelector('#fps').textContent,
    }))
    console.log(view, Date.now() - start, info)
    if (info.error) {
      process.exitCode = 1
      break
    }
    await page.screenshot({ path: '/tmp/vast-' + api + '-' + height + '-' + view + '.jpg', quality: 96 })
  }
} finally {
  await browser.close()
}
