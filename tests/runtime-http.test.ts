import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { loadDeclaration } from '../packages/engine/src/authoring'
import { game, entity, component, compileGame, ref } from '../packages/engine/src/composition'

import { timeout, task, retry } from '../packages/engine/src/tasks'
import { seconds } from '../packages/engine/src/chrono'
import type { Result } from '../packages/engine/src/result'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}
function code(result: Result<unknown>) {
  if (result.ok) assert.fail('expected a failure')
  return result.error.code
}
test(
  'HTTP declaration loading retries 503 only. A real stalled response aborts and releases its socket',
  { timeout: 6000 },
  async (t) => {
    const counts = new Map<string, number>()
    const closed = deferred<void>(),
      started = deferred<void>()
    const server = createServer((req, res) => {
      const key = req.url!
      const count = (counts.get(key) ?? 0) + 1
      counts.set(key, count)
      if (key === '/slow') {
        res.writeHead(200)
        res.write('{')
        res.on('close', () => closed.resolve())
        started.resolve()
      } else if (key === '/large') {
        res.writeHead(200)
        res.write('[')
        res.end(' '.repeat(4 * 1024 * 1024) + ']')
      } else if (key === '/bad') res.end('{')
      else if (key === '/missing') {
        res.writeHead(404)
        res.end('no')
      } else if (count === 1) {
        res.writeHead(503)
        res.end('busy')
      } else res.end(JSON.stringify(game(entity('Box', component('n', 42)))))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      server.closeAllConnections()
      server.close()
    })
    const address = server.address()
    if (!address || typeof address === 'string') assert.fail()
    const base = 'http://127.0.0.1:' + address.port
    const policy = task('load', timeout(seconds(3)), retry(3, 'http.unavailable'))
    const get = (name: string, signal?: AbortSignal) =>
      loadDeclaration(base + name, 'json', compileGame, policy, { signal })
    const actual = await get('/game')
    if (!actual.ok) assert.fail(actual.error.message)
    assert.equal(actual.value.create().read(ref('Box', 'n')), 42)
    assert.equal(code(await get('/bad')), 'declaration.invalid')
    assert.equal(code(await get('/missing')), 'http.status')
    assert.equal(code(await get('/large')), 'http.tooLarge')
    const controller = new AbortController()
    const loading = get('/slow', controller.signal)
    await started.promise
    controller.abort()
    assert.equal(code(await loading), 'task.cancelled')
    await closed.promise
    assert.deepEqual(Object.fromEntries(counts), {
      '/game': 2,
      '/bad': 1,
      '/missing': 1,
      '/large': 1,
      '/slow': 1,
    })
  },
)
