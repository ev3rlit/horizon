import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { createServer } from 'vite'
import { root, ready, stats } from '../launch.mjs'
import { launch } from '../../../../tests/launch.mjs'
import { entry } from '../../../../desktop/entry.cjs'

const build = resolve(process.env.EDITOR_BUILD_ROOT || root)
export const shortcut = process.platform === 'darwin' ? 'Meta+' : 'Control+'
export const mode = process.env.EDITOR_MODE || 'dev'
const gl = process.env.GL === '1'
const digest = async (file) => {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(file)) h.update(chunk)
  return h.digest('hex')
}
export const save = (dir, name, data) =>
  writeFile(join(dir, name + '.json'), JSON.stringify(data, null, 2) + '\n')
export async function scenario(label, test, { userLaunch = false } = {}) {
  if (userLaunch) assert.equal(mode, 'standalone')
  assert.ok(['dev', 'asar', 'standalone'].includes(mode))
  const base = join(
    root,
    'artifacts/editor',
    process.env.PANELS_EVIDENCE === '1' ? 'game-authoring-panels' : 'project-explorer',
  )
  await mkdir(base, { recursive: true })
  const dir = await mkdtemp(join(base, label + '-' + mode + '-'))
  const tmp = await mkdtemp(join(tmpdir(), 'everlight-editor-'))
  console.log('Evidence', dir)
  const profile = join(tmp, 'profile')
  const reports = []
  let server
  const command = userLaunch && process.platform === 'darwin'
  const args = []
  if (!command) args.push('--editor')
  if (!userLaunch) args.push('--measure')
  if (gl) args.push('--webgl')
  let executable, archive, launcher
  try {
    if (mode === 'dev') {
      const { configFile } = entry(args, false)
      server = await createServer({
        configFile,
        cacheDir: join(tmp, 'vite'),
        logLevel: 'warn',
        server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null },
      })
      await server.listen()
      args.unshift(root, '--everlight-dev', '--editor-port=' + server.httpServer.address().port)
    } else {
      const { name, version } = JSON.parse(await readFile(join(build, 'package.json')))
      archive = join(build, 'artifacts', name + '-' + version + '.asar')
      if (mode === 'standalone') {
        const meta = JSON.parse(await readFile(join(build, 'artifacts/desktop.json')))
        executable = resolve(build, meta.binary)
        if (command)
          launcher = join(
            build,
            'artifacts',
            [name, version, meta.platform, meta.arch].join('-'),
            'Editor.command',
          )
      } else args.unshift(archive)
    }
    const start = async (run, userData = profile) => {
      await mkdir(userData, { recursive: true })
      const flags = [...args, '--user-data-dir=' + userData]
      const app = await launch(flags, launcher ?? executable)
      const child = app.process()
      const lifecycle = join(tmp, 'events-' + child.pid)
      const startTime = Date.now()
      let exitMs
      child.once('exit', () => {
        exitMs = Date.now() - startTime
      })
      const errors = [],
        log = [],
        workers = []
      const report = {
        mode,
        launcher: launcher ?? executable,
        flags,
        requested: {
          gl,
          software: process.env.SOFTWARE_GPU === '1',
          native: process.env.NATIVE_GPU === '1',
        },
        errors,
        log,
        workers,
      }
      reports.push(report)
      let page
      try {
        page = await app.firstWindow()
        // Observe native shutdown separately from the child process. The Node
        // inspector is already detached when Electron emits its final events.
        await app.evaluate(
          ({ app, BrowserWindow }, { lifecycle, startTime }) => {
            const { appendFileSync } = process.getBuiltinModule('node:fs')
            const record = (event) =>
              appendFileSync(lifecycle, JSON.stringify({ event, ms: Date.now() - startTime }) + '\n')
            for (const event of ['before-quit', 'will-quit', 'quit']) app.on(event, () => record(event))
            BrowserWindow.getAllWindows()[0].once('closed', () => record('closed'))
          },
          { lifecycle, startTime },
        )
        page.setDefaultTimeout(15000)
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('console', (m) => {
          const message = m.text().slice(0, 700)
          log.push([m.type(), message])
          if (
            m.type() === 'error' ||
            /GPUValidationError|GL_INVALID|shader error|Uncaptured Error/i.test(message)
          )
            errors.push(message)
        })
        page.on('requestfailed', (req) => {
          const record = [req.url(), req.failure()?.errorText]
          log.push(['requestfailed', ...record])
          if (/worker/i.test(req.url()) || !record[1]?.includes('ABORTED')) errors.push(record)
        })
        page.on('worker', (w) => workers.push(w.url()))
        report.runtime = await app.evaluate(({ app, BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0]
          const { contextIsolation, nodeIntegration, sandbox } = win.webContents.getLastWebPreferences()
          return {
            pid: process.pid,
            appPath: app.getAppPath(),
            executable: process.execPath,
            packaged: app.isPackaged,
            switches: Object.fromEntries(
              ['editor', 'measure', 'software', 'webgl'].map((key) => [
                key,
                app.commandLine.hasSwitch(key),
              ]),
            ),
            angle: app.commandLine.getSwitchValue('use-angle'),
            versions: {
              electron: process.versions.electron,
              chrome: process.versions.chrome,
              node: process.versions.node,
            },
            userData: app.getPath('userData'),
            security: { contextIsolation, nodeIntegration, sandbox },
          }
        })
        const runtime = report.runtime
        assert.deepEqual(runtime.switches, {
          editor: true,
          measure: !userLaunch,
          software: report.requested.software,
          webgl: gl,
        })
        assert.equal(await realpath(runtime.userData), await realpath(userData))
        assert.deepEqual(runtime.security, {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        })
        if (executable) {
          assert.equal(runtime.packaged, true)
          assert.equal(runtime.executable, executable)
          assert.match(runtime.appPath, /[/\\]app\.asar$/)
        }
        if (archive) {
          if (!executable) assert.equal(runtime.appPath, archive)
          report.built = await digest(archive)
          report.loaded = await digest(runtime.appPath)
          assert.equal(report.loaded, report.built)
        }
        await page.waitForURL(
          mode === 'dev'
            ? /http:\/\/127\.0\.0\.1:\d+\/index\.html/
            : /\/packages\/editor\/dist\/index\.html/,
        )
        report.url = page.url()
        assert.equal(
          await page.evaluate(() => typeof window.require + ' ' + typeof window.everlight),
          'undefined undefined',
        )
        if (userLaunch) {
          const backend = page.locator('.backend').filter({ hasText: /^(WebGPU|WebGL 2)$/ })
          await backend.waitFor({ timeout: 90000 })
          report.device = { api: (await backend.innerText()).trim(), source: 'footer' }
          console.log(mode, runtime.pid, report.device.api, 'from status bar')
        } else {
          await ready(page)
          report.device = (await stats(page)).views[0].device
          console.log(
            mode,
            runtime.pid,
            report.device.api,
            report.device.name,
            'software',
            report.device.software,
          )
        }
        if (gl) assert.equal(report.device.api, 'WebGL 2')
        if (report.requested.native || (gl && report.requested.software))
          assert.equal(
            report.device.software,
            report.requested.software,
            userLaunch
              ? 'Use test:project-acceptance to verify the adapter with measurement enabled.'
              : undefined,
          )
        await run({ app, page, report, dir, child })
        assert.deepEqual(errors, [])
      } catch (e) {
        report.failure = String(e.stack ?? e)
        if (page && !page.isClosed()) {
          report.graphics = await app
            .evaluate(({ app }) => app.getGPUFeatureStatus())
            .catch(() => undefined)
          console.error(
            (
              await page
                .locator('body')
                .innerText({ timeout: 2000 })
                .catch(() => '')
            ).slice(0, 1000),
            errors,
          )
          await page.screenshot({ path: join(dir, 'failed.png'), timeout: 5000 }).catch(() => {})
        }
        throw e
      } finally {
        if (child.exitCode === null && child.signalCode === null) {
          // Test cleanup only. Restart cases must prove a regular exit before returning.
          const exited = once(child, 'exit')
          const timer = setTimeout(() => child.kill('SIGKILL'), 120000)
          try {
            await app
              .evaluate(({ BrowserWindow }) => {
                for (const win of BrowserWindow.getAllWindows()) win.destroy()
              })
              .catch(() => {})
            await Promise.all([app.close(), exited])
          } finally {
            clearTimeout(timer)
          }
        }
        report.exit = { code: child.exitCode, signal: child.signalCode }
        report.lifecycle = (await readFile(lifecycle, 'utf8').catch(() => ''))
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
        report.lifecycle.push({ event: 'exit', ms: exitMs })
        report.checksFinishedMs = Date.now() - startTime
        await save(dir, 'electron', reports)
        if (!report.failure) {
          assert.deepEqual(report.exit, { code: 0, signal: null })
          assert.ok(Number.isFinite(exitMs) && exitMs <= report.checksFinishedMs)
          if (report.normalExit) assert.ok(report.lifecycle.some((e) => e.event === 'quit'))
        }
      }
    }
    await test({ start, dir, tmp, profile })
  } finally {
    await server?.close()
    await rm(tmp, { recursive: true, force: true, maxRetries: 5 })
  }
}
