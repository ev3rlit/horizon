import { chromium } from 'playwright'
import { createServer, preview } from 'vite'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
export const root = fileURLToPath(new URL('../../../', import.meta.url))
export async function run(test) {
  const base = resolve(
    root,
    'artifacts/editor',
    process.env.PANELS_EVIDENCE === '1'
      ? 'game-authoring-panels'
      : process.env.PROJECT_EVIDENCE === '1'
        ? 'project-explorer'
        : '',
  )
  await mkdir(base, { recursive: true })
  const dir = await mkdtemp(join(base, 'browser-'))
  console.log('Artifacts', dir)
  const errors = [],
    log = [],
    sessions = new Set()
  const production = process.env.PRODUCTION === '1'
  const local = { host: '127.0.0.1', port: 0, strictPort: false, open: false }
  const config = {
    configFile: join(root, 'packages/editor/vite.config.ts'),
    cacheDir: join(dir, 'cache'),
    logLevel: 'warn',
  }
  const environment = {
    node: process.version,
    platform: process.platform,
    architecture: process.arch,
    mode: production ? 'production' : 'development',
    headless: process.env.NATIVE_GPU !== '1',
    softwareRequested: process.env.SOFTWARE_GPU === '1',
    pages: [],
  }
  const server = production
    ? await preview({ ...config, preview: local })
    : await createServer({
        ...config,
        server: { ...local, hmr: false, watch: null },
      })
  let step = 0
  const open = async (width = 1440, height = 900, query = '', peer) => {
    const profile = join(dir, 'profile-' + (peer ? step : ++step))
    const executablePath =
      process.env.CHROMIUM_PATH ??
      (existsSync(chromium.executablePath())
        ? chromium.executablePath()
        : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    const context =
      peer?.context() ??
      (await chromium.launchPersistentContext(profile, {
        executablePath,
        chromiumSandbox: true,
        headless: process.env.NATIVE_GPU !== '1',
        args:
          process.env.SOFTWARE_GPU === '1'
            ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
            : [],
        ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
        viewport: { width, height },
        deviceScaleFactor: 1,
        acceptDownloads: true,
        locale: 'ko-KR',
      }))
    sessions.add(context)
    const page = peer ? await context.newPage() : (context.pages()[0] ?? (await context.newPage()))
    environment.pages.push({
      profile: step,
      version: context.browser()?.version(),
      width,
      height,
      dpr: 1,
      forcedGL: !!process.env.GL,
      query,
    })
    page.setDefaultTimeout(30000)
    if (query.includes('lifetime'))
      await page.addInitScript(() => {
        // Observe actual EventTarget subscriptions on the original, detached
        // canvas. Keep only weak keys. Do not add any application listeners.
        const active = new WeakMap()
        const add = EventTarget.prototype.addEventListener,
          remove = EventTarget.prototype.removeEventListener
        EventTarget.prototype.addEventListener = function (type, fn, options) {
          if (this instanceof HTMLCanvasElement && this.classList.contains('scene') && options?.signal) {
            const items = active.get(this) ?? []
            items.push({ type, fn, signal: options.signal })
            active.set(this, items)
          }
          return add.apply(this, arguments)
        }
        EventTarget.prototype.removeEventListener = function (type, fn) {
          if (active.has(this))
            active.set(
              this,
              active.get(this).filter((t) => t.fn !== fn || t.type !== type),
            )
          return remove.apply(this, arguments)
        }
        window.listenerProbe = (el) => (active.get(el) ?? []).filter((t) => !t.signal.aborted).length
      })
    page.on('pageerror', (error) => {
      console.error(error)
      errors.push(error.message)
    })
    page.on('console', (entry) => {
      const message = entry.text().slice(0, 600)
      if (entry.type() === 'error' || /GPUValidationError|GL_INVALID/.test(message)) {
        console.error(message)
        errors.push(message)
      }
      log.push([step, entry.type(), message])
    })
    page.on('worker', (w) => log.push([step, 'worker', w.url()]))
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port
    await page.goto(origin + '/?measure' + (process.env.GL ? '&gl' : '') + query, { timeout: 90000 })
    return page
  }
  try {
    if (!production) await server.listen()
    await test({
      open,
      dir,
      errors,
      log,
      save: (name, data) => writeFile(join(dir, name + '.json'), JSON.stringify(data, null, 2) + '\n'),
    })
    if (errors.length) throw Error(JSON.stringify(errors))
  } catch (e) {
    for (const session of sessions)
      for (const page of session.pages()) {
        console.error(
          (
            await page
              .locator('body')
              .innerText({ timeout: 2000 })
              .catch(() => '')
          ).slice(0, 1500),
        )
        await page.screenshot({ path: join(dir, 'failure.png'), timeout: 10000 }).catch(() => {})
      }
    throw e
  } finally {
    for (const session of sessions) await session.close()
    await server.close()
    await writeFile(join(dir, 'environment.json'), JSON.stringify(environment, null, 2))
    await writeFile(join(dir, 'console.json'), JSON.stringify({ errors, log }, null, 2))
    for (let i = 1; i <= step; i++)
      await rm(join(dir, 'profile-' + i), { force: true, recursive: true, maxRetries: 4 })
    await rm(join(dir, 'cache'), { force: true, recursive: true, maxRetries: 4 })
  }
}
export const settle = (page) =>
  page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      ),
  )
export const stats = (page) => page.evaluate(() => window.editorMetrics())
export async function ready(page) {
  await page.waitForFunction(
    () => window.editorMetrics?.().ready || !!document.querySelector('[role=alert]'),
    null,
    { timeout: 90000 },
  )
  if (!(await stats(page)).ready) throw Error(await page.locator('body').innerText())
  await settle(page)
}
