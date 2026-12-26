// Run against a distribution in a disposable Chromium profile. All game actions
// use its rendered controls. The two fault cases affect only that test profile.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { offline } from '../../scripts/offline-play.mjs'

process.env.GAME_HTML ??= fileURLToPath(
  new URL('../../artifacts/spellimals/SpellimalsRPG.html', import.meta.url),
)
const game = process.env.GAME_HTML
const digest = async () =>
  createHash('sha256')
    .update(await readFile(game))
    .digest('hex')
const sha256 = await digest()
const session = await offline('SpellimalsRPG', { controlled: false })
const checks = []
const record = (name, data) => {
  checks.push({ name, ...data })
  session.log(checks.at(-1))
}
const control = (page, id) => page.locator('#rpg [data-go="' + id + '"]')
async function screen(page, name) {
  const visible = page.locator('#rpg[data-screen="' + name + '"]:not([aria-busy=true])')
  await visible.waitFor({ timeout: 15000 })
  await visible.evaluate(async (el) => {
    const panel = el.querySelector('.r-sheet')
    if (panel) await Promise.all(panel.getAnimations().map((animation) => animation.finished))
  })
}
async function click(page, id, expected) {
  await control(page, id).click({ timeout: 8000 })
  session.log({ tab: page === session.page ? 1 : 2, go: id })
  if (expected) await screen(page, expected)
}
async function input(page, name) {
  await page.locator('#keeper').fill(name)
  session.log({ input: name })
}
async function title(page) {
  await click(page, 'pause', 'Settings')
  await click(page, 'title', 'Title')
}
async function create(page, key, name) {
  await click(page, 'new', 'Slots')
  await click(page, 'slot-' + key, 'Name')
  await input(page, name)
  await click(page, 'begin', 'Field')
}
async function readRows(page) {
  // Observe the actual adapter's committed bytes. No game module or in-memory
  // state is accessed, and this transaction can't change a save.
  return page.evaluate(async () => {
    const request = indexedDB.open('SpellimalsRPG')
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
      request.onupgradeneeded = () => request.transaction.abort()
    })
    try {
      const read = db.transaction('everlight_saves', 'readonly').objectStore('everlight_saves').getAll()
      const rows = await new Promise((resolve, reject) => {
        read.onsuccess = () => resolve(read.result)
        read.onerror = () => reject(read.error)
      })
      return Object.fromEntries(
        rows.map(({ text, revision }) => {
          const { slot, snapshot, id, gameVersion } = JSON.parse(text)
          const { trip, keeper, lastRequest, xp } = snapshot.processors.find(
            (p) => p.id === 'Travel',
          ).state
          return [slot, { id, gameVersion, trip, keeper, revision, lastRequest, xp }]
        }),
      )
    } finally {
      db.close()
    }
  })
}

async function run() {
  await session.open()
  const page = session.page
  await screen(page, 'Title')
  assert.equal(new URL(page.url()).protocol, 'file:')
  // Chrome's file: navigator.onLine reports the OS interface availability.
  // offline() sets the browser's network emulation and records each request.
  await session.context.setOffline(true)
  session.log({ offline: true, navigatorOnline: await page.evaluate(() => navigator.onLine) })
  await click(page, 'new', 'Slots')
  await click(page, 'slot-A', 'Name')
  await input(page, '   ')
  await click(page, 'begin', 'Name')
  await page.locator('#r-note').filter({ hasText: '이름' }).waitFor()
  assert.deepEqual(await readRows(page), {})
  await input(page, '  달<빛>  ')
  await click(page, 'begin', 'Field')
  await title(page)
  await create(page, 'B', '이슬')
  await title(page)
  await create(page, 'C', '여울')
  await title(page)
  const before = await readRows(page)
  assert.deepEqual(
    Object.values(before).map((r) => r.keeper),
    ['달<빛>', '이슬', '여울'],
  )
  assert.equal(new Set(Object.values(before).map((r) => r.trip)).size, 3)
  assert.ok(
    Object.values(before).every(
      (r) => r.id === 'SpellimalsRPG' && r.gameVersion === 2 && r.revision === 1 && r.xp === 0,
    ),
  )
  record('three independent slots and trimmed names', { before })
  await click(page, 'new', 'Slots')
  assert.match(await control(page, 'slot-A').innerText(), /달<빛>/)
  await session.capture('01-slots')
  await click(page, 'slot-B', 'Name')
  await input(page, '바람')
  await click(page, 'begin', 'Confirm')
  const notice = await page.locator('[role=dialog]').innerText()
  assert.match(notice, /B.*이슬/)
  await session.capture('02-overwrite')
  await click(page, 'cancel', 'Name')
  assert.deepEqual(await readRows(page), before)
  record('overwrite cancellation', { notice })
  await input(page, '바람')
  await click(page, 'begin', 'Confirm')
  await click(page, 'yes', 'Field')
  const changed = await readRows(page)
  assert.deepEqual(changed.A, before.A)
  assert.deepEqual(changed.C, before.C)
  assert.equal(changed.B.keeper, '바람')
  assert.notEqual(changed.B.trip, before.B.trip)
  assert.equal(changed.B.revision, 2)
  record('overwrite affects only B', { changed })
  await title(page)

  // Reopen the same local file after the entire browser context has closed.
  await session.open()
  await session.context.setOffline(true)
  const first = session.page
  await screen(first, 'Title')
  assert.deepEqual(await readRows(first), changed)
  await click(first, 'slots', 'Slots')
  assert.match(await control(first, 'slot-B').innerText(), /바람/)
  await click(first, 'slot-A', 'Field')
  record('restart from file', { slot: 'A' })
  const second = await session.context.newPage()
  second.on('pageerror', (e) => session.errors.push(String(e)))
  second.on('console', (m) => {
    if (m.type() === 'error') session.errors.push(m.text())
  })
  second.on('request', (r) => {
    if (r.url() !== first.url() && !/^(data|blob):/.test(r.url()))
      session.errors.push('external request ' + r.url())
  })
  await second.goto(first.url(), { waitUntil: 'load' })
  await screen(second, 'Title')
  await click(second, 'slots', 'Slots')
  await click(second, 'slot-A', 'Field')
  await click(first, 'pause', 'Settings')
  await click(second, 'pause', 'Settings')
  const shared = await readRows(first)
  await click(first, 'save', 'Settings')
  const written = await readRows(first)
  assert.equal(written.A.revision, shared.A.revision + 1)
  await click(second, 'save', 'Error')
  const conflict = await second.locator('[role=dialog]').innerText()
  assert.match(conflict, /다른 창|최신 기록/)
  assert.equal(await control(second, 'retry').isDisabled(), true)
  assert.deepEqual(await readRows(second), written)
  await second.screenshot({ path: join(session.output, '03-conflict.png') })
  record('two tabs, one commit', { before: shared.A, after: written.A, conflict })
  await click(second, 'reload', 'Field')
  await second.close()
  await screen(first, 'Settings')

  // Abort one native readwrite transaction without injecting a game result.
  // The usual IndexedDB cursor, readback and user retry paths still run.
  await first.evaluate(() => {
    const original = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = original.apply(this, args)
      if (this.name === 'SpellimalsRPG' && args[1] === 'readwrite') {
        IDBDatabase.prototype.transaction = original
        queueMicrotask(() => tx.abort())
      }
      return tx
    }
  })
  const prior = await readRows(first)
  await click(first, 'save', 'Error')
  const failure = await first.locator('[role=dialog]').innerText()
  assert.match(failure, /저장하지 못/)
  assert.equal(await control(first, 'retry').isEnabled(), true)
  assert.deepEqual(await readRows(first), prior)
  await session.capture('04-transaction-abort')
  await click(first, 'retry', 'Settings')
  const retry = await readRows(first)
  assert.equal(retry.A.revision, prior.A.revision + 1)
  assert.deepEqual(retry.B, changed.B)
  assert.deepEqual(retry.C, changed.C)
  record('aborted write and manual retry', { failure, prior: prior.A, retried: retry.A })

  // A newer native database in the isolated profile makes open(name, 1)
  // fail with VersionError. Rows remain readable at their original revision.
  await first.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('SpellimalsRPG', 2)
        request.onerror = () => reject(request.error)
        request.onblocked = () => reject(Error('database did not release its version 1 handle'))
        request.onsuccess = () => {
          request.result.close()
          resolve()
        }
      }),
  )
  await first.reload({ waitUntil: 'load' })
  await screen(first, 'Title')
  const fallback = await first.locator('#rpg').innerText()
  assert.match(fallback, /임시 여행/)
  assert.equal(await control(first, 'continue').count(), 0)
  await session.capture('05-unavailable')
  await create(first, 'A', '잠시')
  await click(first, 'pause', 'Settings')
  assert.equal(await control(first, 'save').isDisabled(), true)
  assert.deepEqual(await readRows(first), retry)
  record('explicit temporary play leaves persistent rows untouched', { fallback })
  assert.deepEqual(session.errors, [])
  assert.equal(await digest(), sha256, 'distribution changed during test')
}
let failure
try {
  await run()
} catch (error) {
  failure = String(error.stack ?? error)
  if (session.page && !session.page.isClosed()) {
    try {
      session.log({ failure, screen: await session.page.locator('#rpg').innerText({ timeout: 1000 }) })
      await session.capture('failure')
    } catch {}
  }
  throw error
} finally {
  await writeFile(
    join(session.output, 'storage.json'),
    JSON.stringify(
      { game: pathToFileURL(game).href, sha256, checks, errors: session.errors, failure },
      null,
      2,
    ),
  )
  await session.close()
}
console.log(
  JSON.stringify({ sha256, checks: checks.map((c) => c.name), output: session.output }, null, 2),
)
