import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { cpus, release } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { serveWorlds } from '../examples/multi-world-runtime/serve.mjs'

// Exercise only the published browser UI and the compiled command line. No
// test globals, injected clocks, initial state setters or synthetic frames.
export async function onSite(
  name,
  test,
  { entry = '/', ready = '#field[data-state="running"]', seed = 71 } = {},
) {
  const root = 'artifacts/multi-world-runtime'
  await mkdir(root, { recursive: true })
  const directory = resolve(process.env.WORLD_EVIDENCE ?? (await mkdtemp(root + '/' + name + '-')))
  await mkdir(directory, { recursive: true })
  const save = (file, value) =>
    writeFile(join(directory, file + '.json'), JSON.stringify(value, null, 2) + '\n')
  const requests = [],
    errors = [],
    events = [],
    workers = []
  const graphics = process.env.WORLD_GRAPHICS ?? 'default'
  assert.ok(['default', 'swiftshader', 'canvas'].includes(graphics))
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  const executablePath = process.env.CHROMIUM_PATH ?? (existsSync(chrome) ? chrome : undefined)
  const args =
    graphics === 'swiftshader'
      ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
      : graphics === 'canvas'
        ? ['--disable-webgl']
        : []
  const host = await serveWorlds()
  let browser, page
  const start = performance.now()
  const mark = (action, data = {}) =>
    events.push({ ms: Math.round(performance.now() - start), action, ...data })
  async function cli(args, expected = 0, input) {
    const child = spawn(
      process.execPath,
      [
        process.env.WORLD_CLI ?? 'artifacts/cli/dist/everlight.mjs',
        args[0],
        args[0] === 'list' ? 'live-worlds' : 'live-world',
        ...args.slice(1),
        '--live',
        host.session,
        '--json',
      ],
      { timeout: 30000 },
    )
    const stdout = [],
      stderr = []
    child.stdout.on('data', (b) => stdout.push(b))
    child.stderr.on('data', (b) => stderr.push(b))
    child.stdin.end(input === undefined ? undefined : JSON.stringify(input))
    const [status] = await once(child, 'close')
    const out = Buffer.concat(stdout).toString()
    const err = Buffer.concat(stderr).toString()
    mark('cli', { args, status })
    assert.equal(status, expected, (out + '\n' + err).slice(0, 1600))
    const response = JSON.parse(out || err)
    requests.push({ args, input, status, response })
    return status === 0 ? response.value : response.error
  }
  async function click(selector, tab = page) {
    mark('click', { selector, path: new URL(tab.url()).pathname })
    await tab.locator(selector).click()
  }
  async function capture(file, tab = page) {
    const result = await tab.screenshot({ path: join(directory, file + '.png') })
    mark('capture', { file, viewport: tab.viewportSize() })
    return result
  }
  async function report(file) {
    await click('#diagnose')
    const data = JSON.parse(await page.locator('#report').textContent())
    await click('#metrics button')
    await save(file, data)
    return data
  }
  try {
    browser = await chromium.launch({ executablePath, chromiumSandbox: true, args })
    await save('environment', {
      command: process.argv.slice(1),
      graphics,
      args,
      date: new Date(),
      seed,
      node: process.version,
      os: process.platform,
      arch: process.arch,
      release: release(),
      cpu: cpus()[0].model,
      browser: browser.version(),
    })
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      locale: 'ko-KR',
      serviceWorkers: 'block',
    })
    // Software shader compilation and readback can take several seconds per
    // frame on a busy host. Wait for the same DOM milestones on every backend.
    context.setDefaultTimeout(graphics === 'swiftshader' ? 90000 : 20000)
    context.on('page', (tab) => {
      tab.on('pageerror', (error) => errors.push(error.stack ?? error.message))
      tab.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text().slice(0, 500))
      })
      tab.on('response', (resp) => {
        if (resp.status() >= 400) errors.push(resp.status() + ' ' + resp.url())
      })
      tab.on('worker', (worker) => {
        const item = { url: worker.url(), closed: false }
        workers.push(item)
        worker.on('close', () => {
          item.closed = true
        })
      })
    })
    page = await context.newPage()
    await page.goto(new URL(entry, host.url).href)
    await page.locator('#loading').waitFor({ state: 'hidden' })
    await page.locator(ready).waitFor()
    mark('ready', { graphics })
    const result = await test({
      host,
      page,
      context,
      cli,
      report,
      click,
      capture,
      save,
      mark,
      workers,
      graphics,
    })
    assert.deepEqual(errors, [])
    await save('result', result)
    console.log(JSON.stringify({ directory, ...result }))
  } catch (error) {
    if (page && !page.isClosed()) {
      for (const [i, tab] of page.context().pages().entries()) {
        if (tab !== page)
          await tab
            .screenshot({ path: join(directory, 'failure-tab-' + i + '.png'), timeout: 5000 })
            .catch(() => {})
      }
      await page.screenshot({ path: join(directory, 'failure.png'), timeout: 5000 }).catch(() => {})
      await writeFile(
        join(directory, 'failure.txt'),
        String(error.stack) +
          '\n' +
          (await page
            .locator('body')
            .innerText({ timeout: 2000 })
            .catch(() => '')),
      )
    }
    throw error
  } finally {
    await save('evidence', { errors, events, workers })
    await save('cli', requests)
    await browser?.close()
    await host.close()
  }
}
