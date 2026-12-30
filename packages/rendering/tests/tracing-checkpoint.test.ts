import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { accumulate, type Work } from '../src/tracing/film'
import { path, readPolicy } from '../src/tracing/policy'
import type { Dispatch } from '../src/tracing/types'

const key = '2'.repeat(64)
const transfer: Dispatch = async ({ tile, first, count, guides }) => {
  const data = new Float32Array(16 * tile.width * tile.height)
  for (let i = 0; i < data.length; i += 16) {
    if (guides) {
      data[i + 3] = 2
      continue
    }
    for (let k = first; k < first + count; k++) {
      data[i] += 1
      data[i + 4] += k + tile.x
      data[i + 7] += k * k
    }
  }
  return data
}
type Route = {
  request(): { url(): string; method(): string; postDataBuffer(): Buffer }
  fulfill(options: { status: number; body: Buffer | string }): Promise<void>
}
// Exercise the actual page port and disk lease without a browser or a GPU.
async function loopback(t: TestContext) {
  const host = await import(new URL('../tools/offline/trace-store.mjs', import.meta.url).href)
  const browser = await import(new URL('../tools/offline/trace-store-browser.mjs', import.meta.url).href)
  const dir = mkdtempSync(join(tmpdir(), 'trace-resume-'))
  let route: (r: Route) => Promise<void>
  const page = {
    url: () => 'http://127.0.0.1:5194/',
    route: (_: string, fn: typeof route) => {
      route = fn
    },
    once() {},
  }
  const adapter = await host.mountTraceStore(page, dir)
  const events: string[] = []
  const prior = globalThis.fetch
  t.after(() => {
    globalThis.fetch = prior
    adapter.dispose()
    rmSync(dir, { recursive: true, force: true })
  })
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input), page.url())
    events.push(url.pathname.split('/')[2])
    let response: Response | undefined
    const body = options?.body
    assert(body === undefined || typeof body === 'string' || body instanceof Uint8Array)
    const bytes = typeof body === 'string' ? Buffer.from(body) : Buffer.from(body ?? new Uint8Array())
    await route({
      request: () => ({
        url: () => url.href,
        method: () => options!.method!,
        postDataBuffer: () => bytes,
      }),
      async fulfill({ status, body }) {
        response = new Response(typeof body === 'string' ? body : new Uint8Array(body), { status })
      },
    })
    assert(response)
    return response
  }
  function run(spp: number, deadline = Infinity, dispatch: Dispatch = transfer) {
    const policy = readPolicy(path(spp))
    return browser.runCheckpointed(
      { key, frame: { size: [130, 2] }, policy },
      (work: Work) => accumulate(130, 2, key, policy, dispatch, work),
      deadline,
    )
  }
  return { run, adapter, events, root: join(dir, 'trace-work', key) }
}

test('pause at one durable tile, finish untraced work first and reopen with exact sums', async (t) => {
  const { run, events, root, adapter } = await loopback(t)
  const a = await run(16, 0)
  assert.equal(a.result, undefined)
  assert.equal(a.checkpoint.paused, true)
  assert.equal(a.checkpoint.committedTiles, 1)
  assert.equal(a.checkpoint.committedPaths, 128 * 2 * 16)
  events.length = 0
  const b = await run(16)
  assert.deepEqual(events, ['open', 'commit', 'read', 'close'])
  assert.equal(b.result.film.paths, 2 * 2 * 16)
  assert.equal(b.checkpoint.reusedPaths, 128 * 2 * 16)
  const c = await run(256)
  assert.equal(c.result.film.paths, 130 * 2 * 240)
  assert.equal(c.checkpoint.committedPaths, 130 * 2 * 256)
  const fresh = await accumulate(130, 2, key, readPolicy(path(256)), transfer, {})
  assert.deepEqual({ ...c.result.film, paths: 0 }, { ...fresh.film, paths: 0 })
  const d = await run(256)
  assert.equal(d.result.film.paths, 0)
  adapter.complete(key, 256)
  assert(!existsSync(join(root, '256', 'checkpoint.json')))
  assert(existsSync(join(root, '16', 'checkpoint.json')))
  const e = await run(16)
  assert.equal(e.result.film.paths, 0)
})

test('corrupt same-size bytes fail before any remote dispatch or replacement', async (t) => {
  const { run, root } = await loopback(t)
  await run(16)
  const checkpoint = join(root, '16', 'checkpoint.json')
  const manifest = readFileSync(checkpoint, 'utf8')
  const bytesPath = join(root, '16', JSON.parse(manifest).rows[1].hash + '.tile')
  const bytes = readFileSync(bytesPath)
  bytes[bytes.length - 1] ^= 1
  writeFileSync(bytesPath, bytes)
  let dispatches = 0
  const device: Dispatch = async (batch) => {
    dispatches++
    return transfer(batch)
  }
  await assert.rejects(run(16, Infinity, device), /Invalid GPU prefix/)
  await assert.rejects(run(256, Infinity, device), /Invalid GPU prefix/)
  assert.equal(dispatches, 0)
  assert.equal(readFileSync(checkpoint, 'utf8'), manifest)
})

test('late failure only exposes closed tiles and releases the file lease', async (t) => {
  const { run } = await loopback(t)
  await assert.rejects(
    run(256, Infinity, async (batch) => {
      if (batch.tile.x > 0) throw Error('lost')
      return transfer(batch)
    }),
    /lost/,
  )
  const resumed = await run(256)
  assert.equal(resumed.checkpoint.reusedPaths, 128 * 2 * 256)
  assert.equal(resumed.result.film.paths, 2 * 2 * 256)
})
