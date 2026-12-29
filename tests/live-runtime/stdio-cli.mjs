import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { lstat } from 'node:fs/promises'
import { test } from 'node:test'
import assert from 'node:assert/strict'

// The launcher owns the long-lived child. A CLI's fd 0 and 1 carry only operands and CLI results.
test(
  'LR01/06/12 · independent built CLI commands relay through fd 3/4 to one stdio-only game',
  { timeout: 30_000 },
  async (t) => {
    const host = spawn(
      process.execPath,
      ['--import', 'tsx', 'scripts/live-host.mjs', '--listen', 'stdio'],
      {
        stdio: ['pipe', 'pipe', 'inherit', 'ipc'],
      },
    )
    const exited = once(host, 'exit')
    t.after(async () => {
      if (host.connected) host.disconnect()
      await exited
    })
    const [{ file }] = await Promise.race([once(host, 'message'), exited])
    assert(file)
    const target = { kind: 'game', id: 'training', generation: 1 }
    async function invoke(verb, params, relay = true) {
      const args = [
        'artifacts/cli/dist/everlight.mjs',
        verb,
        'live',
        '--live',
        file,
        '--transport',
        'stdio',
        '--file',
        '-',
        '--json',
      ]
      const cli = spawn(process.execPath, args, {
        stdio: relay ? ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'] : 'pipe',
      })
      let out = '',
        err = ''
      cli.stdout.on('data', (chunk) => {
        out += chunk
      })
      cli.stderr.on('data', (chunk) => {
        err += chunk
      })
      if (relay) {
        cli.stdio[4].pipe(host.stdin, { end: false })
        host.stdout.pipe(cli.stdio[3], { end: false })
      }
      cli.stdin.end(JSON.stringify(params))
      const [code] = await once(cli, 'close')
      if (relay) host.stdout.unpipe(cli.stdio[3])
      assert.equal(code === 0, relay, err + out)
      const result = JSON.parse(out)
      if (!relay) assert.equal(result.error.code, 'live.transportUnavailable')
      return result.value
    }
    await invoke('observe', { target }, false)
    assert.equal((await invoke('observe', { target })).hp, 100)
    const execute = (sequence, operation) =>
      invoke('execute', { target, changeId: { writer: 'rule', sequence }, operation })
    const set = await execute(1, { kind: 'state', id: 'trainingHealth', expected: 100, value: 75 })
    assert.equal(set.observed.Hero.hp, 75)
    const attack = { kind: 'event', id: 'damage', value: 10 }
    const hit = await execute(2, attack)
    assert.equal(hit.observed.Hero.hp, 65)
    assert.deepEqual(await execute(2, attack), hit)
    assert.equal((await invoke('observe', { target })).hits, 1)
    host.disconnect()
    assert.equal((await exited)[0], 0)
    await assert.rejects(lstat(file), { code: 'ENOENT' })
  },
)
