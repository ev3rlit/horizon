import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { browserTest } from './browser.mjs'

const dir = process.env.OUT ?? 'artifacts/engine/storage-browser'
await mkdir(dir, { recursive: true })
const errors = []
const plugin = {
  name: 'everlight-storage-fixture',
  configureServer(server) {
    server.middlewares.use('/save-test', (_req, res) => {
      res.setHeader('Content-Type', 'text/html')
      res.end('<title>Everlight persistence test</title>')
    })
  },
}

await browserTest(
  async (browser, url) => {
    const context = await browser.newContext()
    async function open() {
      const page = await context.newPage()
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(url + '/save-test')
      await page.evaluate(async () => {
        const { indexedDBStore } = await import('/packages/engine/src/persistence/indexeddb.ts')
        const { compilePersistence, persistence, saveOnChange } =
          await import('/packages/engine/src/persistence/index.ts')
        const {
          game,
          entity,
          component,
          event,
          when,
          increment,
          ref,
          compileGame,
          after,
          emit,
          seconds,
          sequence,
          payload,
        } = await import('/packages/engine/src/composition/index.ts')
        const ok = (result) => {
          if (!result.ok) throw Error(JSON.stringify(result.error))
          return result.value
        }
        const fuel = ref('Camp', 'fuel')
        const plan = compileGame(
          game(
            entity(
              'Camp',
              component('fuel', 10),
              when(
                event('trade'),
                sequence(increment('fuel', payload()), after(seconds(2), emit('arrived'))),
              ),
            ),
          ),
        )
        const store = ok(await indexedDBStore('EverlightTest'))
        const saves = compilePersistence(persistence('winter', 1, saveOnChange(fuel)), store)
        window.fixture = { saves, store, plan, fuel, ok, indexedDBStore }
      })
      return page
    }
    try {
      const a = await open()
      const b = await open()
      await context.setOffline(true)
      const initial = await a.evaluate(async () => {
        const { saves, plan, ok } = window.fixture
        const run = plan.create()
        const watcher = ok(saves.watch('north', run))
        run.send('trade', -3)
        run.advanceTo(1)
        const saved = ok(await watcher.close())
        run.dispose()
        return saved
      })
      assert.equal(initial, 1)
      const competing = await Promise.all(
        [a, b].map((page, i) =>
          page.evaluate(async (i) => {
            const { saves, plan } = window.fixture
            const run = plan.create()
            run.send('trade', -(i + 1))
            const stored = await saves.save('race', run)
            run.dispose()
            return stored.ok ? stored.value : stored.error.code
          }, i),
        ),
      )
      assert.deepEqual([...competing].sort(), [1, 'save.conflict'])
      const readBack = await b.evaluate(async () => {
        const { saves, plan, fuel, ok } = window.fixture
        const { run } = ok(await saves.resume('race', plan))
        return run.read(fuel)
      })
      assert.equal(readBack, 9 - competing.indexOf(1))

      const aborted = await a.evaluate(async () => {
        const { saves, plan, ok } = window.fixture
        const run = plan.create()
        run.advanceTo(3)
        const before = new AbortController()
        before.abort()
        const pre = await saves.save('north', run, 1, before.signal)
        const controller = new AbortController()
        const inflight = saves.save('north', run, 1, controller.signal)
        controller.abort()
        const during = await inflight
        let requestSucceeded = false
        const original = IDBObjectStore.prototype.put
        IDBObjectStore.prototype.put = function (...args) {
          const request = original.apply(this, args)
          request.addEventListener('success', () => {
            requestSucceeded = true
            this.transaction.abort()
          })
          return request
        }
        let rollback
        try {
          rollback = await saves.save('north', run, 1)
        } finally {
          IDBObjectStore.prototype.put = original
        }
        run.dispose()
        const record = ok(await saves.load('north'))
        return {
          pre: pre.error?.kind,
          during: during.error?.kind,
          requestSucceeded,
          rollback: rollback.error?.code,
          revision: record.revision,
          tick: record.snapshot.tick,
        }
      })
      assert.deepEqual(aborted, {
        pre: 'cancelled',
        during: 'cancelled',
        requestSucceeded: true,
        rollback: 'save.write',
        revision: 1,
        tick: 1_000_000,
      })
      await a.close()
      await b.close()
      await context.setOffline(false)
      const c = await open()
      await context.setOffline(true)
      const resumed = await c.evaluate(async () => {
        const { saves, plan, fuel, ok, store } = window.fixture
        const heard = []
        const { run, revision } = ok(
          await saves.resume('north', plan, { onEmit: (event) => heard.push([event.name, event.time]) }),
        )
        const onLoad = heard.length
        const before = run.read(fuel)
        run.advanceTo(3)
        run.advanceTo(6)
        const stored = ok(await saves.save('north', run, revision))
        const baseline = plan.create()
        baseline.send('trade', -3)
        baseline.advanceTo(6)
        const identical = JSON.stringify(baseline.snapshot()) === JSON.stringify(run.snapshot())
        run.dispose()
        baseline.dispose()
        store.close()
        store.close()
        const closed = await saves.load('north')
        return { onLoad, before, heard, stored, identical, closed: closed.error?.code }
      })
      assert.deepEqual(resumed, {
        onLoad: 0,
        before: 7,
        heard: [['arrived', 2]],
        stored: 2,
        identical: true,
        closed: 'save.closed',
      })
      const versionChange = await c.evaluate(async () => {
        const { indexedDBStore, ok } = window.fixture
        const transient = ok(await indexedDBStore('Transfer'))
        await new Promise((resolve, reject) => {
          const request = indexedDB.deleteDatabase('Transfer')
          request.onblocked = () => reject(Error('open store failed to release database'))
          request.onsuccess = () => resolve()
          request.onerror = () => reject(request.error)
        })
        const after = await transient.read('missing')
        return after.error?.code
      })
      assert.equal(versionChange, 'save.closed')
      const invalid = await c.evaluate(async () => {
        const { indexedDBStore } = window.fixture
        const open = (name) =>
          new Promise((resolve, reject) => {
            const request = indexedDB.open(name, 1)
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
          })
        const foreign = await open('Foreign')
        foreign.close()
        const layout = await indexedDBStore('Foreign')
        const handle = await open('EverlightTest')
        await new Promise((resolve, reject) => {
          const tx = handle.transaction('everlight_saves', 'readwrite')
          tx.objectStore('everlight_saves').put(undefined, 'winter/corrupt')
          tx.oncomplete = resolve
          tx.onabort = () => reject(tx.error)
        })
        handle.close()
        const { value: other } = await indexedDBStore('EverlightTest')
        const corrupt = await other.read('winter/corrupt')
        const overwrite = await other.write('winter/corrupt', 0, 'should not replace')
        other.close()
        const controller = new AbortController()
        const pending = indexedDBStore('Temporary', { signal: controller.signal })
        controller.abort()
        const cancelled = await pending
        await new Promise((resolve, reject) => {
          const request = indexedDB.deleteDatabase('Temporary')
          request.onsuccess = resolve
          request.onerror = () => reject(request.error)
          request.onblocked = () => reject(Error('cancelled open retained the connection'))
        })
        return {
          layout: layout.error?.code,
          corrupt: corrupt.error?.code,
          overwrite: overwrite.error?.code,
          cancelled: cancelled.error?.kind,
        }
      })
      assert.deepEqual(invalid, {
        layout: 'save.layout',
        corrupt: 'schema.invalid',
        overwrite: 'schema.invalid',
        cancelled: 'cancelled',
      })
      assert.deepEqual(errors, [])
      const observations = {
        browser: browser.version(),
        initial,
        competing,
        readBack,
        aborted,
        resumed,
        versionChange,
        invalid,
      }
      await writeFile(dir + '/results.json', JSON.stringify(observations, null, 2))
      console.log(
        'PASS IndexedDB over three tabs, offline writes and transaction rollback',
        observations,
      )
    } finally {
      await context.close()
    }
  },
  [plugin],
)
