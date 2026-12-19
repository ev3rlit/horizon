// Optional integration check. Only this test loads Studio or a browser.
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import config from '../../../vite.config.ts'
import { cli, root } from './process.ts'

const base = join(root, 'artifacts/cli')
await mkdir(base, { recursive: true })
const dir = await mkdtemp(join(base, 'studio-'))
const file = join(dir, 'cli.json')
const source = join(root, 'worlds/01-boreal.json')
const original = await readFile(source, 'utf8')
await copyFile(source, file)
const edit = ['feature', 'east-guard', 'height', '510m', '--project', dir, '-f', 'cli.json']
const { baseRevision } = cli(['plan', ...edit]).value
const { applied } = cli(['set', ...edit, '--expected-revision', baseRevision]).value
assert.ok(applied)
const cacheDir = join(dir, 'vite')
const server = await createServer({
  ...config,
  root,
  configFile: false,
  cacheDir,
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, open: false, hmr: false, watch: null },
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
    await page.goto(origin + '?world=01-boreal.json&gl')
    await button('속성 (I)').click({ timeout: 90000 })
    await button('생성').click()
    await select.selectOption('east-guard')
    assert.equal(await height.inputValue(), '470')
    await height.fill('510')
    await height.press('Enter')
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 90000 }),
      page.locator('aside .file-actions button').first().click(),
    ])
    await download.saveAs(join(dir, 'studio.json'))
    const saved = await readFile(join(dir, 'studio.json'), 'utf8')
    assert.equal(saved, await readFile(file, 'utf8'))
    await select.selectOption('west-guard')
    assert.equal(await height.inputValue(), '470')
    await select.selectOption('east-guard')
    assert.equal(await height.inputValue(), '510')
    assert.equal(await readFile(source, 'utf8'), original)
    assert.deepEqual(errors, [])
    const report = {
      browser: browser.version(),
      backend: await page.locator('.backend').innerText(),
      east: 510,
      west: 470,
      bytes: Buffer.byteLength(saved),
      identical: true,
    }
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n')
    console.log(dir, report)
  } catch (error) {
    console.error(dir, errors, (await page.locator('body').innerText()).slice(0, 1200))
    throw error
  }
} finally {
  await browser?.close()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
