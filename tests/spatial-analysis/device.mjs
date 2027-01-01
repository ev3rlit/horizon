import { build } from 'esbuild'
import { chromium } from 'playwright'
import { environment, save } from './meter.mjs'
const backend = process.argv[2]
if (!['webgpu', 'webgl2'].includes(backend)) throw Error('Expected webgpu or webgl2')
const env = environment('node --import tsx tests/spatial-analysis/device.mjs ' + backend)
const entry = await build({
  tsconfig: 'tsconfig.json',
  logOverride: { 'duplicate-object-key': 'silent' },
  entryPoints: ['tests/spatial-analysis/device-case.mjs'],
  format: 'iife',
  globalName: 'SpatialCase',
  bundle: true,
  write: false,
  platform: 'browser',
  target: 'esnext',
})
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage()
  await page.route('**/*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Spatial analysis test</title>',
    }),
  )
  await page.goto('https://localhost/')
  await page.addScriptTag({ content: entry.outputFiles[0].text })
  const result = await page.evaluate((method) => SpatialCase.run(method), backend)
  save({
    id: 'A20',
    environment: { ...env, browser: browser.version(), driver: 'not exposed by browser' },
    backend,
    clock: 'performance.now milliseconds, null gpuMs if no device timestamp',
    ...result,
  })
} finally {
  await browser.close()
}
