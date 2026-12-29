import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createLiveGame } from 'everlight-engine/live'
import { startLiveHost } from '../../scripts/live-host.mjs'
import { connectLive } from '../../scripts/live/client.mjs'
import { transports } from '../../scripts/live/descriptor.mjs'

const patches = [
  { op: 'replace', path: '/functions/critical/bound/rate', value: 3 },
  {
    op: 'replace',
    path: '/functions/scaled/body',
    value: {
      kind: 'multiply',
      left: { kind: 'local', id: 'amount' },
      right: { kind: 'add', left: { kind: 'local', id: 'rate' }, right: 1 },
    },
  },
]
const cases = []
for (const from of transports)
  for (const to of transports)
    for (const patch of patches) {
      cases.push({
        from,
        to,
        patch,
        target: { kind: 'game', id: 'arena' + cases.length, generation: 1 },
      })
    }

if (process.argv[2] === 'serve') {
  const host = await startLiveHost({
    listen: transports,
    owners: cases.map(({ target }) => createLiveGame(target.id)),
  })
  process.once('disconnect', () => void host.close())
  process.send({ file: host.file })
} else
  test(
    'LR07 · both function edits survive all sixteen transport pairs without repeating a hit',
    { timeout: 60_000 },
    async (t) => {
      const host = spawn(process.execPath, ['--import', 'tsx', import.meta.filename, 'serve'], {
        stdio: ['pipe', 'pipe', 'inherit', 'ipc'],
      })
      const exit = once(host, 'exit')
      const clients = new Map()
      t.after(async () => {
        for (const c of clients.values()) c.close()
        if (host.connected) host.disconnect()
        assert.equal((await exit)[0], 0)
      })
      const [{ file }] = await Promise.race([once(host, 'message'), exit])
      for (const via of transports) {
        clients.set(via, await connectLive(file, via, { input: host.stdout, output: host.stdin }))
      }
      const changeId = (sequence) => ({ writer: 'rule', sequence })
      for (const { from, to, target, patch } of cases) {
        const previous = clients.get(from),
          next = clients.get(to)
        const hit = { target, changeId: changeId(1), operation: { kind: 'event', id: 'hit', value: 10 } }
        const first = await previous.call('live.execute', hit)
        assert.deepEqual(first.observed.Hero, { hp: 80, power: 160 })
        const edit = { target, changeId: changeId(2), baseRevision: 0, patch: [patch] }
        const receipt = await previous.call('live.apply', edit)
        assert.deepEqual(receipt.observed.Hero, { hp: 80, power: 240 })
        assert.equal(receipt.callers.length, 2)
        assert.deepEqual(await next.call('live.query', { target, receipt: edit.changeId }), receipt)
        assert.deepEqual(await next.call('live.apply', edit), receipt)
        assert.deepEqual(await next.call('live.execute', hit), first)
        const after = await next.call('live.execute', { ...hit, changeId: changeId(3) })
        assert.deepEqual(after.observed.Hero, { hp: 50, power: 150 })
        assert.equal(after.hits, 2)
        assert.equal(after.revision, 1)
        assert.equal(after.effects.length, 1)
        const undo = await previous.call('live.apply', {
          target,
          changeId: changeId(4),
          baseRevision: 1,
          history: 'undo',
        })
        assert.deepEqual(undo.observed.Hero, { hp: 50, power: 100 })
        const redo = await next.call('live.apply', {
          target,
          changeId: changeId(5),
          baseRevision: 2,
          history: 'redo',
        })
        assert.deepEqual(redo.observed.Hero, { hp: 50, power: 150 })
      }
    },
  )
