import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { mountInterfaceHud } from '../../examples/interface-intent/hud.js'
import { openExample } from '../../examples/interface-intent/live.js'
import { openTools } from '../../examples/interface-intent/transport.js'

const subjects = ['Ada', 'Bo'] as const
const route = ['hud', 'cli', 'mcp', 'hud'] as const
type Subject = (typeof subjects)[number]
type Medium = (typeof route)[number]
type Game = ReturnType<typeof openExample>
type Row = { subject: Subject; revision: number; medium: Medium; builds: number }
type Sample = {
  trace: Row[]
  stats: ReturnType<Game['stats']>
  outputs: { hudModels: number; cliJson: number; mcpJsonRpc: number; mcpContent: number }
}

// Independent oracle for the fixed shop. Do not copy private observations or opaque
// references into the trace or into assertion diagnostics when the check fails.
function expected(subject: Subject, revision: number, ref: string) {
  const stock = { value: 6, meaning: 'available', unit: 'item' }
  const view = {
    id: 'counter',
    source: {
      run: 'Shop',
      generation: 4,
      target: 'Counter',
      clock: 'shop',
      commit: 1,
      timeUs: 0,
      subject,
      revision,
    },
  }
  if (subject === 'Bo') {
    return {
      view: { ...view, fields: { stock }, actions: {}, condition: null },
      canSubmit: false,
      requests: [],
    }
  }
  return {
    view: {
      ...view,
      fields: {
        stock,
        cash: { value: 12, meaning: 'balance', unit: 'coin' },
        items: { value: 2, meaning: 'owned', unit: 'item' },
      },
      actions: {
        buy: {
          value: { type: 'integer', min: 1, max: 3, unit: 'item' },
          effects: ['debit', 'transfer'],
          availability: 'unknown',
        },
      },
      goal: { id: 'stockUp', version: 1, test: { field: 'items', atLeast: 2, unit: 'item' } },
      condition: true,
    },
    canSubmit: false,
    requests: [ref],
  }
}

/** Reconcile the fixed schedule with host counters and actual received encodings. */
export function checkP2Sample({ trace, stats, outputs }: Sample) {
  assert.equal(trace.length, 16)
  const counts = new Map<string, number>()
  let builds = 0
  for (const [index, row] of trace.entries()) {
    const { subject, revision, medium } = row
    assert.equal(subject, subjects[index % 2])
    assert.equal(revision, Math.floor(index / 8))
    assert.equal(medium, route[Math.floor(index / 2) % 4])
    const key = subject + '/' + revision
    assert.ok(Number.isSafeInteger(row.builds) && row.builds >= 0)
    if (!counts.has(key)) assert.ok(row.builds > 0, 'missing initial projection')
    counts.set(key, (counts.get(key) ?? 0) + row.builds)
    builds += row.builds
  }
  assert.deepEqual(stats, {
    checks: 16,
    reads: 16,
    builds,
    delivered: { hud: 8, cli: 4, mcp: 4 },
    submissions: 0,
    confirmations: 0,
  })
  assert.deepEqual(outputs, { hudModels: 8, cliJson: 4, mcpJsonRpc: 4, mcpContent: 4 })
  return { buildsByScope: Object.fromEntries(counts), excess: builds - counts.size }
}

function player(game: Game, subject: Subject, outputs: Sample['outputs']) {
  const client = game.connect(subject, false)
  const hud = mountInterfaceHud(client)
  const attach = () => openTools(client.dispatch, true, client.onReset)
  let tools = attach()
  return {
    subject,
    async refresh() {
      client.authenticate(subject)
      await tools.close()
      tools = attach()
    },
    async read(medium: Medium): Promise<unknown> {
      if (medium === 'hud') {
        const model = hud.read('counter')
        assert.ok(hud.screen.item('stock'))
        assert.equal(!!hud.screen.item('cash'), subject === 'Ada')
        outputs.hudModels++
        return model
      }
      if (medium === 'cli') {
        const { code, json } = await tools.cli(['get', 'interface', 'counter'])
        assert.equal(code, 0)
        assert.equal(json.ok, true)
        outputs.cliJson++
        return json.value
      }
      const { result } = await tools.call('everlight.get_interface', { id: 'counter' })
      assert.ok(result?.structuredContent?.ok && !result.isError)
      outputs.mcpJsonRpc++
      assert.ok(result.content?.length === 1 && result.content[0].type === 'text')
      assert.ok(isDeepStrictEqual(JSON.parse(result.content[0].text), result.structuredContent))
      outputs.mcpContent++
      return result.structuredContent.value
    },
    async close() {
      hud.close()
      client.close()
      await tools.close()
    },
  }
}

/** Run one P2 sample. The optional clock observer excludes setup and teardown. */
export async function runP2Sample(boundary?: (event: 'start' | 'end') => void) {
  const game = openExample()
  const outputs = { hudModels: 0, cliJson: 0, mcpJsonRpc: 0, mcpContent: 0 }
  const trace: Row[] = []
  const players = subjects.map((subject) => player(game, subject, outputs))
  try {
    const ref = game.delegate()
    const ledger = game.shop.propose().approval.read
    const before = ledger()
    assert.deepEqual(
      [before.status, before.requests, before.reserved.coin, before.spent.coin],
      ['applied', 1, 0, 8],
    )
    for (const revision of [0, 1]) {
      if (revision) await Promise.all(players.map((client) => client.refresh()))
      for (const medium of route) {
        for (const client of players) {
          const { subject } = client
          const prior = game.stats()
          if (trace.length === 0) boundary?.('start')
          const response = await client.read(medium)
          if (trace.length === 15) boundary?.('end')
          const current = game.stats()
          assert.ok(
            isDeepStrictEqual(response, expected(subject, revision, ref)),
            'unexpected public target at read ' + (trace.length + 1),
          )
          assert.equal(current.checks - prior.checks, 1)
          assert.equal(current.reads - prior.reads, 1)
          assert.equal(current.delivered[medium] - prior.delivered[medium], 1)
          trace.push({ subject, revision, medium, builds: current.builds - prior.builds })
        }
      }
    }
    assert.deepEqual(ledger(), before)
    assert.deepEqual(game.shop.counter.outputs, [2])
    assert.deepEqual(game.shop.counter.state(), { stock: 6, cash: 12, items: 2 })
    const sample = { trace, stats: game.stats(), outputs }
    return { ...sample, ...checkP2Sample(sample) }
  } finally {
    await Promise.all(players.map((client) => client.close()))
    game.close()
  }
}

if (process.argv[1] === import.meta.filename) console.log(JSON.stringify(await runP2Sample()))
