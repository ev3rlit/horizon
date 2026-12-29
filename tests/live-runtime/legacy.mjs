import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import test from 'node:test'
import { promisify } from 'node:util'
import { world, event, sequence } from 'everlight-engine'
import { createLiveWorlds } from 'everlight-engine/live'
import { startLiveHost } from '../../scripts/live-host.mjs'
import { bindLegacyWorlds } from '../../scripts/live/legacy.mjs'
import { connectLive } from '../../scripts/live/client.mjs'

const invoke = promisify(execFile)
test(
  'LR04 · legacy CLI and live RPC control the same manager, but never accept each other’s tokens',
  { timeout: 30000 },
  async (t) => {
    const worlds = createLiveWorlds()
    const host = await startLiveHost({ owners: [worlds], listen: ['http'] })
    const target = { kind: 'worlds', id: worlds.id, generation: 1 }
    let legacy, client
    t.after(async () => {
      client?.close()
      await legacy?.close()
      await host.close()
    })
    legacy = await bindLegacyWorlds(worlds, () => host.session.changed(target))
    assert.equal((await stat(legacy.file)).mode & 0o777, 0o600)
    const descriptor = JSON.parse(await readFile(legacy.file, 'utf8'))
    assert.equal(descriptor.kind, 'everlight.live-worlds')
    assert.notEqual(descriptor.token, host.config.token)
    for (const [port, path, token] of [
      [descriptor.port, '/api/worlds', host.config.token],
      [host.config.endpoints.http, '/api/live', descriptor.token],
    ]) {
      const bad = await fetch('http://127.0.0.1:' + port + path, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: '{}',
      })
      assert.equal(bad.status, 403)
    }
    async function cli(...args) {
      const { stdout } = await invoke(process.execPath, [
        'artifacts/cli/dist/everlight.mjs',
        ...args,
        '--live',
        legacy.file,
        '--json',
      ])
      return JSON.parse(stdout).value
    }
    client = await connectLive(host.file, 'http')
    const notice = Promise.withResolvers()
    const watch = await client.subscribe({ target }, (p) => notice.resolve(p.snapshot))
    const pin = world.ref('game', 1)
    await cli('pause', 'live-world', 'game@1')
    assert.equal((await notice.promise).worlds[0].status, 'paused')
    await watch.unsubscribe()
    const posted = await client.call('live.execute', {
      target,
      changeId: { writer: 'rule', sequence: 1 },
      operation: sequence(event.post(pin, 'damage', 10), world.step(pin, 10)),
    })
    assert.equal(posted.status, 'applied')
    const observation = await cli('observe', 'live-world', '--read-only')
    const [row] = observation.worlds
    assert.deepEqual([row.steps, row.status, row.values['Hero.hp']], [10, 'paused', 90])
    assert.deepEqual((await client.call('live.observe', { target })).worlds, observation.worlds)
    await legacy.close()
    await assert.rejects(stat(legacy.file), { code: 'ENOENT' })
    assert.equal((await client.call('live.observe', { target })).worlds[0].steps, 10)
  },
)
