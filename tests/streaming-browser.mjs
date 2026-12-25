import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { stringify } from 'yaml'
import { sphere } from '../packages/engine/src/domains/index.ts'
import { browserTest } from './browser.mjs'
import {
  game,
  entity,
  component,
  at,
  seconds,
  emit,
  when,
  event,
  increment,
  after,
} from '../packages/engine/src/composition/index.ts'
import { asset, chunk, grid, meters, streaming } from '../packages/engine/src/streaming/index.ts'

const dir = process.env.OUT ?? 'artifacts/engine/streaming-browser'
await mkdir(dir, { recursive: true })
const port = game(
  entity(
    'Pier',
    component('boats', 0),
    when(at(seconds(0)), emit('open')),
    when(event('call'), after(seconds(2), increment('boats', 1), emit('arrive'))),
  ),
)
const market = game(entity('Shop', component('goods', 3)))
const manifest = streaming(
  'Coast',
  grid(meters(16)),
  chunk('dock', -1, 0, asset('harbor'), sphere('Pier', [15.75, 0, 3], 0.75)),
  chunk('square', 0, 0, asset('market')),
  chunk('dunes', 1, 0, asset('absent')),
)
const hits = { harbor: 0, market: 0, absent: 0 }
const errors = []
const { promise: started, resolve: start } = Promise.withResolvers()
const { promise: stopped, resolve: stop } = Promise.withResolvers()
const plugin = {
  name: 'streaming-browser-test',
  configureServer(server) {
    server.middlewares.use('/coast-fixture', (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      switch (req.url) {
        case '/harbor':
          if (++hits.harbor === 1) {
            res.statusCode = 503
            res.end('retry')
            return
          }
          res.end(stringify(port))
          return
        case '/market':
          if (++hits.market === 1) {
            res.once('close', stop)
            start()
            return
          }
          res.end(JSON.stringify(market))
          return
        case '/absent':
          hits.absent++
          res.statusCode = 404
          res.end()
          return
        default:
          res.setHeader('Content-Type', 'text/html')
          res.end('<title>Everlight streaming test</title>')
      }
    })
  },
}
async function within(promise) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Timeout waiting for stream')), 5000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
await browserTest(
  async (browser, url) => {
    const context = await browser.newContext()
    try {
      async function open() {
        const page = await context.newPage()
        page.on('pageerror', (error) => errors.push(error.message))
        await page.goto(url + '/coast-fixture/')
        await page.evaluate(async (manifest) => {
          const { compileStreaming } = await import('/packages/engine/src/streaming/index.ts')
          const { indexedDBStore } = await import('/packages/engine/src/persistence/indexeddb.ts')
          const { loadDeclaration } = await import('/packages/engine/src/authoring.ts')
          const { task, timeout, retry } = await import('/packages/engine/src/tasks.ts')
          const { seconds, ref } = await import('/packages/engine/src/composition/index.ts')
          function value(result) {
            if (!result.ok) throw Error(JSON.stringify(result.error))
            return result.value
          }
          const store = value(await indexedDBStore('CoastTest'))
          const routes = new Map([
            ['harbor', ['harbor', 'yaml']],
            ['market', ['market', 'json']],
            ['absent', ['absent', 'json']],
          ])
          const policy = task('asset.load', timeout(seconds(5)), retry(2, 'http.unavailable'))
          const world = compileStreaming(manifest).open(store, {
            load(id, signal) {
              const [path, format] = routes.get(id)
              return loadDeclaration('/coast-fixture/' + path, format, (doc) => doc, policy, { signal })
            },
          })
          const { sweep } = await import('/packages/engine/src/domains/schema.ts')
          const call = sweep('ferry', 'call', { from: [1.75, 0, 3], to: [-1.25, 0, 3], radius: 0.25 })
          window.trip = { store, world, value, boats: ref('Pier', 'boats'), call }
        }, manifest)
        return page
      }
      const first = await open()
      const initial = await first.evaluate(async () => {
        const { world, value } = window.trip
        value(await world.focus(-1, 0))
        const dock = value(world.get('dock'))
        const contact = value(world.act(window.trip.call))
        value(dock.advanceTo(0.75))
        const controller = new AbortController()
        window.trip.controller = controller
        window.trip.moving = world.focus(0, 0, controller.signal)
        return { contact, events: world.drain().map((e) => e.output.name) }
      })
      assert.deepEqual(initial, {
        contact: {
          chunk: 'dock',
          entity: 'Pier',
          fraction: 1 / 3,
          point: [0.5, 0, 3],
          normal: [1, 0, 0],
        },
        events: ['open'],
      })
      await within(started)
      const interrupted = await first.evaluate(async () => {
        const { controller, moving, world, value, boats } = window.trip
        controller.abort()
        const cancelled = await moving
        const absent = await world.focus(16, 0)
        return {
          cancelled: cancelled.error.kind,
          missing: absent.error.code,
          active: world.active,
          boats: value(value(world.get('dock')).read(boats)),
          pending: world.drain(),
        }
      })
      await within(stopped)
      assert.deepEqual(interrupted, {
        cancelled: 'cancelled',
        missing: 'http.status',
        active: ['dock'],
        boats: 0,
        pending: [],
      })
      const dormant = await first.evaluate(async () => {
        const { world, store, value } = window.trip
        value(await world.focus(0, 0))
        const dormant = world.act(window.trip.call)
        value(value(world.get('square')).advanceTo(30))
        value(await world.suspend())
        store.close()
        return dormant.error?.code
      })
      assert.equal(dormant, 'stream.unloaded')
      await first.close()
      const second = await open()
      const resumed = await second.evaluate(async () => {
        const { world, store, value, boats } = window.trip
        const back = value(await world.focus(-2, 0))
        const dock = value(world.get('dock'))
        const tick = value(dock.snapshot()).tick
        value(dock.advanceTo(1.999999))
        const before = value(dock.read(boats))
        value(dock.advanceTo(2))
        const after = value(dock.read(boats))
        const heard = world.drain().map((e) => [e.chunk, e.output.name, e.output.time])
        value(await world.suspend())
        const row = value(await store.read('stream.Coast/dock'))
        store.close()
        return { resumed: back.resumed, tick, before, after, heard, revision: row.revision }
      })
      assert.deepEqual(resumed, {
        resumed: ['dock'],
        tick: 750000,
        before: 0,
        after: 1,
        heard: [['dock', 'arrive', 2]],
        revision: 2,
      })
      assert.deepEqual(hits, { harbor: 3, market: 2, absent: 1 })
      assert.deepEqual(errors, [])
      await writeFile(
        dir + '/results.json',
        JSON.stringify({ initial, interrupted, dormant, resumed, hits, errors }, null, 2),
      )
      console.log(
        'PASS cancelled fetch, 503 retry, 404 rejection, tab close and timed arrival after IndexedDB restore',
      )
    } finally {
      await context.close()
    }
  },
  [plugin],
)
