// P2 03 functional sample. Run once after building core and CLI. No timings or warmup.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import expected from '../../docs/features/interface-intent/p2-expected.json' with { type: 'json' }
import { openHud } from '../../examples/interface-intent/hud.ts'
import { openLiveExample } from '../../examples/interface-intent/live.ts'
import { openMcp, runCli } from './channels.mjs'

const subjects = ['Ada', 'Bo']
const media = ['HUD', 'CLI', 'MCP', 'HUD']

async function connect(host, subject, responses) {
  const bindings = ['HUD', 'CLI', 'MCP'].map(() => host.attach(subject))
  const [local, cli, remote] = bindings
  const hud = openHud(local.connection)
  const mcp = await openMcp(remote)
  return {
    HUD(id) {
      const result = hud.read(id)
      assert.match(hud.frame().text, /재고 6개/)
      responses.hudFrames++
      return result
    },
    async CLI(id) {
      const { code, stderr, response } = await runCli(cli, ['inspect', 'interface', id])
      assert.equal(code, 0)
      assert.equal(stderr, '')
      responses.cliJson++
      return response
    },
    async MCP(id) {
      const { result } = await mcp.call('everlight.interface_read', { id })
      assert.equal(result.isError, false)
      assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
      responses.mcpJsonRpc++
      responses.mcpText++
      return result.structuredContent
    },
    async close() {
      await mcp.close()
      hud.close()
      for (const binding of bindings) binding.close()
    },
  }
}

async function sample(live) {
  const id = live.ids.shop
  const { host } = live
  const results = []
  const scopes = []
  const bases = new Map()
  const responses = { hudFrames: 0, cliJson: 0, mcpJsonRpc: 0, mcpText: 0 }
  function count(stats, subject, revision) {
    return (
      stats.builds.find(
        (b) => b.id === id && b.subject === subject && b.revision === revision && b.commit === 1,
      )?.count ?? 0
    )
  }

  // Alias only opaque handles after checking identity. Keep one complete
  // observation per scope and reference it in each checked response below.
  async function phase(revision) {
    const clients = new Map()
    try {
      for (const subject of subjects) clients.set(subject, await connect(host, subject, responses))
      for (const medium of media) {
        for (const subject of subjects) {
          const before = host.stats()
          const result = await clients.get(subject)[medium](id)
          const after = host.stats()
          assert.equal(after.checks, before.checks + 1)
          assert.equal(result.ok, true)
          const { value } = result
          assert.equal(value.id, id)
          assert.equal(typeof value.basis, 'string')
          assert.ok(value.basis.length)
          const scope = subject + '-' + revision
          if (!bases.has(value.basis)) bases.set(value.basis, scope)
          assert.equal(bases.get(value.basis), scope)
          const view = { ...value, id: expected.views.shop20.id, basis: scope }
          const template =
            subject === 'Ada' && revision === 0 ? expected.views.shop20 : expected.views.bo50
          assert.deepEqual(view, { ...template, basis: scope, subject, revision, timeUs: 20_000 })
          if (!scopes.some((entry) => entry.scope === scope)) scopes.push({ scope, view })
          results.push({
            request: results.length + 1,
            medium,
            scope,
            checks: after.checks - before.checks,
            builds: count(after, subject, revision) - count(before, subject, revision),
          })
        }
      }
      if (revision === 0) {
        for (const subject of subjects) live.limit(subject, 1)
      }
    } finally {
      await Promise.all([...clients.values()].map((client) => client.close()))
    }
  }

  assert.deepEqual(host.stats(), { checks: 0, retained: 0, builds: [] })
  live.approve()
  assert.equal(live.execute().status, 'applied')
  assert.deepEqual(live.shop.counter.poll(20_000), { timeUs: 20_000, sampleUs: 0, items: 0, cash: 12 })
  await phase(0)
  await phase(1)
  assert.deepEqual(live.shop.counter.outputs, [2])
  assert.deepEqual(live.shop.counter.state(), { stock: 6, cash: 12, items: 2 })
  const stats = host.stats()
  assert.equal(stats.checks, 16)
  assert.equal(results.length, 16)
  assert.equal(bases.size, 4)
  assert.equal(scopes.length, 4)
  assert.equal(stats.builds.length, 4)
  let builds = 0,
    excess = 0
  for (const entry of scopes) {
    const { subject, revision } = entry.view
    entry.builds = count(stats, subject, revision)
    assert.ok(entry.builds > 0, 'Missing public observation for ' + entry.scope)
    entry.excess = Math.max(0, entry.builds - 1)
    builds += entry.builds
    excess += entry.excess
  }
  return { checks: stats.checks, builds, excess, responses, scopes, results }
}

const live = openLiveExample({ boRevision: 0 })
try {
  const evidence = await sample(live)
  if (process.argv.includes('--verify')) {
    const saved = new URL('../../docs/measurements/interface-intent/p2-03/repeat.json', import.meta.url)
    assert.deepEqual(evidence, JSON.parse(readFileSync(saved, 'utf8')))
  }
  console.log(JSON.stringify(evidence))
} finally {
  live.close()
}
