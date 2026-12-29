// Run with node --import tsx --test tests/live-runtime/progressive-transports.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { openSession } from 'everlight-engine/live'
import { ui } from 'everlight-engine/ui'
import { createLiveUI } from '../../packages/editor/src/live/documents.ts'
import { bindLive, connectLive } from '../../scripts/live/index.mjs'
import { transports } from '../../scripts/live/descriptor.mjs'

const token = 'author'
function open() {
  const session = openSession({ session: 'progressive' })
  session.grant(token, { writer: token, permissions: ['read', 'edit'] })
  const target = session.register(createLiveUI())
  return { session, target }
}
function rpc(id, method, params) {
  return { jsonrpc: '2.0', id, method, params }
}
if (process.argv[2] === 'serve') {
  const { session } = open()
  const host = await bindLive({
    session: 'progressive',
    token,
    listen: transports,
    authorize: session.authorize,
    async dispatch(text, ...rest) {
      const result = await session.dispatch(text, ...rest)
      // Drop a real reply after publication, before any bytes reach the author.
      if (result?.id?.startsWith?.('lost-')) {
        process.send({ id: result.id, status: result.result?.status })
        return
      }
      return result
    },
  })
  process.send({ file: host.file })
  process.on('disconnect', async () => {
    await host.close()
    session.close()
  })
} else
  test(
    'PC10 | one run, four transports × four retriers and a direct dispatch reference',
    { timeout: 30000 },
    async (t) => {
      const child = spawn(process.execPath, ['--import', 'tsx', import.meta.filename, 'serve'], {
        stdio: ['pipe', 'pipe', 'inherit', 'ipc'],
      })
      const exited = once(child, 'exit')
      const clients = new Map()
      const { session, target } = open()
      t.after(async () => {
        for (const client of clients.values()) client.close()
        session.close()
        if (child.connected) child.disconnect()
        await exited
      })
      const [{ file }] = await Promise.race([once(child, 'message'), exited])
      const connect = (kind) => connectLive(file, kind, { input: child.stdout, output: child.stdin })
      for (const kind of transports) clients.set(kind, await connect(kind))
      const direct = async (method, params) =>
        (await session.dispatch(JSON.stringify(rpc(1, method, params)), token)).result
      let sequence = 0,
        revision = 0
      const command = (step) => ({
        target,
        baseRevision: revision,
        progress: { run: 1, expectedVersion: sequence, ...step },
        changeId: { writer: token, sequence: ++sequence },
      })
      const start = command({
        kind: 'start',
        binding: 'uiProposals',
        partition: 'chunk',
        size: 1,
        sections: [],
        input: 'open',
      })
      assert.deepEqual(
        await clients.get('http').call('live.apply', start),
        await direct('live.apply', start),
      )
      for (const from of transports)
        for (const to of transports) {
          const [before, after] = revision % 2 ? ['selected', 'current'] : ['current', 'selected']
          const proposal = {
            scope: 'definition',
            path: ['body', 'children', 'comparison', 'inputs', 'b'],
            before: ui.input(before),
            after: ui.input(after),
          }
          const params = command({
            kind: 'append',
            section: 'binding',
            items: [{ id: 'switch', proposal }],
          })
          const id = 'lost-' + sequence
          const received = once(child, 'message')
          void clients
            .get(from)
            .request(rpc(id, 'live.apply', params))
            .catch(() => {})
          assert.deepEqual((await received)[0], { id, status: 'applied' })
          const client = clients.get(to)
          const receipt = await client.call('live.query', { target, receipt: params.changeId })
          assert.deepEqual(receipt, await direct('live.apply', params))
          assert.equal(receipt.progress.historyAdded, 1)
          assert.equal(receipt.revision, ++revision)
          assert.deepEqual(await client.call('live.apply', params), receipt)
          assert.deepEqual(
            await client.call('live.observe', { target }),
            await direct('live.observe', { target }),
          )
          assert.deepEqual(
            await client.call('live.query', { target, source: true }),
            await direct('live.query', { target, source: true }),
          )
        }
      assert.equal(revision, 16)
      // A vanished client cannot implicitly end an open input.
      clients.get('ws').close()
      clients.set('ws', await connect('ws'))
      const end = command({ kind: 'end' })
      const done = await clients.get('ws').call('live.apply', end)
      assert.deepEqual(done, await direct('live.apply', end))
      assert.equal(done.progress.state, 'done')
    },
  )
