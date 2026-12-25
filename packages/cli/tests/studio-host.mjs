import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import config from '../../../examples/studio/vite.config.ts'

// This optional host is used only in integration tests. All requests must stay local.
export async function studioHost(root, dir, live, verify, entries) {
  const cacheDir = join(dir, 'vite')
  const server = await createServer({
    ...config,
    ...(entries && { optimizeDeps: { ...config.optimizeDeps, entries } }),
    root,
    configFile: false,
    cacheDir,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, open: false, ...(live ? {} : { hmr: false, watch: null }) },
  })
  let browser
  try {
    await server.listen()
    const origin = server.resolvedUrls.local[0]
    browser = await chromium.launch({
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : { channel: 'chrome' }),
      headless: true,
      chromiumSandbox: true,
      args: ['--use-angle=swiftshader', '--disable-background-networking'],
    })
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      return ['blob:', 'data:'].includes(url.protocol) || url.origin === new URL(origin).origin
        ? route.continue()
        : route.abort()
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const height = page.getByRole('spinbutton', { name: '높이', exact: true })
    const select = page.getByLabel('생성기 선택')

    try {
      await verify({ page, origin, browser, button, select, height })
      if (errors.length) throw new Error(errors.join('\n'))
    } catch (error) {
      console.error(dir, errors, (await page.locator('body').innerText()).slice(0, 1200))
      throw error
    }
  } finally {
    await browser?.close()
    await server.close()
    await rm(cacheDir, { recursive: true, force: true })
  }
}
