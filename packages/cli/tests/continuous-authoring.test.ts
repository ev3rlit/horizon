import test from 'node:test'
import assert from 'node:assert/strict'
import {
  authoringConnection,
  bindAuthoringBranch,
  openAuthoring,
  openSession,
} from 'everlight-engine/live'
import { attachTools } from '../../../examples/interface-intent/transport'

for (const subject of ['human', 'agent'])
  for (const medium of ['sdk', 'hud', 'cli', 'mcp'] as const) {
    test('T14 | ' + subject + ' ' + medium + ' bound action edits only B', async (t) => {
      const doc = openAuthoring({ values: { east: 2400, west: 2400 } }),
        b = doc.branch('B')
      const client = authoringConnection(b, subject, 'east', {
        unit: 'mm',
        min: 1000,
        max: 7000,
        atLeast: 3000,
      })
      const tools = attachTools(client)
      t.after(async () => {
        await tools.close()
        client.close()
        doc.close()
      })
      const get = client.call({ op: 'get', id: 'B' })
      assert.ok(get.ok)
      const basis = (get.value as { basis: string }).basis
      const params = { action: 'east', value: 4800, basis, inputId: 'in-1' }
      async function execute(id: string) {
        const body = { ...params, id }
        if (medium === 'cli') {
          const { code, json } = await tools.cli([
            'run',
            'interface',
            id,
            '--action',
            'east',
            '--basis',
            basis,
            '--input-id',
            params.inputId,
            '--value',
            '4800',
          ])
          return code === 0 ? json.value?.status : json.error.code
        }
        const reply =
          medium === 'mcp'
            ? (await tools.call('everlight.run_interface', body)).result?.structuredContent
            : medium === 'hud'
              ? client.dispatch({ op: 'run', ...body }, 'hud')
              : client.call({ op: 'run', ...body })
        return reply?.ok ? (reply.value as { status: string }).status : reply?.error.code
      }
      assert.equal(await execute('A'), 'interface.unavailable')
      assert.equal(await execute('B'), 'applied')
      assert.equal(await execute('B'), 'applied')
      assert.deepEqual(b.read(), { revision: 1, values: { east: 4800, west: 2400 } })
      assert.equal(doc.read().revision, 0)
      client.close()
      assert.equal(client.call({ op: 'get', id: 'B' }).ok, false)
      if (medium === 'cli' || medium === 'mcp')
        await assert.rejects(() => execute('B'), /interface.unavailable/)
    })
  }
test('T14 | Live session grant is isolated and revocable', async () => {
  const doc = openAuthoring({ values: { east: 2400 } }),
    b = doc.branch('B')
  const session = openSession({ session: 'editor' })
  const target = session.register(bindAuthoringBranch(b))
  session.grant('worker', { writer: 'w', permissions: ['read', 'edit'], targets: [target] })
  const apply = async (id: string) =>
    JSON.parse(
      JSON.stringify(
        await session.dispatch(
          JSON.stringify({
            id: 1,
            jsonrpc: '2.0',
            method: 'live.apply',
            params: {
              target: { ...target, id },
              baseRevision: 0,
              changeId: { writer: 'w', sequence: 1 },
              values: { east: 4800 },
            },
          }),
          'worker',
        ),
      ),
    )
  assert.equal((await apply('A')).error.data.code, 'live.denied')
  assert.equal((await apply('B')).result.status, 'applied')
  session.revoke('worker')
  assert.ok((await apply('B')).error)
  assert.equal(b.read().revision, 1)
  assert.equal(doc.read().revision, 0)
  session.close()
  doc.close()
})
