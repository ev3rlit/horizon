import { launch } from './launch.mjs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export const shortcut = process.platform === 'darwin' ? 'Meta+' : 'Control+'
const { name, version } = JSON.parse(await readFile('package.json', 'utf8'))
export const asar = resolve('artifacts', name + '-' + version + '.asar')

// Hash the file Electron actually loaded. Tests can launch either a local
// build or a separate copy unpacked from the distribution archive.
export async function packagedHash(app) {
  const identity = await app.evaluate(({ app }) => ({
    packaged: app.isPackaged,
    path: app.getAppPath(),
  }))
  assert.ok(identity.packaged)
  assert.match(identity.path, /[/\\]app\.asar$/)
  return createHash('sha256')
    .update(await readFile(identity.path))
    .digest('hex')
}

export async function desktop(args, run) {
  const binary = process.env.EVERLIGHT_EXECUTABLE
  const start = performance.now()
  const app = await launch([...(binary ? [] : [asar]), ...args], binary)
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(45000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|shader error|GL_INVALID/i.test(m.text()))
        errors.push(m.text().slice(0, 300))
    })
    const size = async (width, height) =>
      app.evaluate(
        ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h),
        [width, height],
      )
    const capture = async (file, reference = false) => {
      await app.evaluate(({ session }, file) => {
        globalThis.download = new Promise((resolve) => {
          session.defaultSession.once('will-download', (_event, item) => {
            item.setSavePath(file)
            item.once('done', (_e, state) => resolve(state))
          })
          setTimeout(() => resolve('timeout'), 60000).unref()
        })
      }, resolve(file))
      await page.locator('canvas').first().focus()
      await page.keyboard.press(reference ? 'Shift+p' : 'p')
      assert.equal(await app.evaluate(() => globalThis.download), 'completed')
      return readFile(file)
    }
    const result = await run({ app, page, size, capture, start }).catch(async (e) => {
      console.error(
        'Test state',
        await page
          .locator('body')
          .innerText()
          .catch(() => ''),
        errors,
      )
      throw e
    })
    assert.deepEqual(errors, [])
    return result
  } finally {
    await app.close()
  }
}
