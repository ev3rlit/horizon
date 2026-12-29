// Uninstrumented client process. Only this pipe pair carries live.stdio.
// IPC supplies the descriptor path and returns the local, token-free results.
import assert from 'node:assert/strict'
import { connectLive } from '../../../scripts/live/client.mjs'
import { health, now, receipt, target, until } from './common.mjs'
async function run({ file, transport }) {
  const open = now()
  const updates = [],
    errors = []
  const client = await connectLive(file, transport, {
    ...(transport === 'stdio' ? { input: process.stdin, output: process.stdout } : {}),
    onError: (e) => errors.push(e.message),
  })
  let stopped = false
  try {
    const ready = now()
    const current = await client.call('live.observe', { target: target('training') })
    assert.equal(current.hp, 100)
    const authenticated = now()
    const sub = await client.subscribe({ target: target('training') }, ({ cursor, snapshot }) =>
      updates.push([cursor, snapshot.hp]),
    )
    const first = now()
    assert.equal(sub.snapshot.hp, 100)
    const calls = []
    for (let i = 1; i <= 30; i++) {
      const params = health(i)
      const start = now()
      const value = await client.call('live.execute', params)
      const elapsed = now() - start
      calls.push({ ...receipt(value, i), start, elapsed })
    }
    await until(() => updates.length >= 30)
    const closing = now()
    await sub.unsubscribe()
    const detached = now()
    const state = await client.call('live.observe', { target: target('training') })
    assert.deepEqual([state.hp, state.cursor, state.nextSequence, state.hits], [70, 30, 31, 0])
    const stop = now()
    client.close()
    stopped = true
    const end = now()
    assert.deepEqual(errors, [])
    assert.deepEqual(
      updates,
      Array.from({ length: 30 }, (_, k) => [k + 1, 99 - k]),
    )
    return {
      calls,
      updates,
      connect: ready - open,
      authenticated: authenticated - open,
      subscribe: first - authenticated,
      unsubscribe: detached - closing,
      close: end - stop,
      final: [state.hp, state.cursor, state.nextSequence],
    }
  } finally {
    if (!stopped) client.close()
  }
}
process.once('message', async (message) => {
  try {
    const result = await run(message)
    process.send({ result }, () => process.disconnect())
  } catch (error) {
    process.send({ failure: String(error.stack).slice(0, 1000) }, () => process.exit(1))
  }
})
