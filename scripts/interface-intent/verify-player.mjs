// Compare a blinded player's record with the P2 contract. --replay checks the
// same public conversation against a fresh owner, not a second discovery run.
// Run with no arguments to verify the archive, --check <file.jsonl> to compare
// the examiner's private capture, or --write <file.jsonl> to normalize it.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { finished } from 'node:stream/promises'
import expected from '../../docs/features/interface-intent/p2-expected.json' with { type: 'json' }

const root = new URL('../../', import.meta.url)
const path = new URL('docs/measurements/interface-intent/p2-03/player.json', root)
const uuid = /(?:scout-|shop-)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g

// Admit handles only after they appear in a public reply. Use one mapping
// across media and stages so a restarted execution or changed basis is visible.
function aliases() {
  const names = new Map(),
    originals = new Map(),
    counts = new Map()
  function reply(data) {
    return JSON.parse(
      JSON.stringify(data, (key, value) => {
        if (!['requestId', 'id', 'basis'].includes(key) || typeof value !== 'string') return value
        assert.equal(value.match(uuid)?.[0], value)
        if (!names.has(value)) {
          const prefix = key === 'id' ? value.split('-')[0] : key
          const n = 1 + (counts.get(prefix) ?? 0)
          counts.set(prefix, n)
          const name = prefix + '-' + n
          names.set(value, name)
          originals.set(name, value)
        }
        return names.get(value)
      }),
    )
  }
  return {
    reply,
    normalize: (line) =>
      line.replace(uuid, (key) => {
        assert(names.has(key), 'A call used an execution ID or basis before discovery')
        return names.get(key)
      }),
    expand: (line) =>
      line.replace(/\b(?:scout|shop|basis)-\d+\b/g, (name) => {
        assert(originals.has(name), 'Missing public handle during replay')
        return originals.get(name)
      }),
  }
}

function archive(text) {
  const ids = aliases(),
    calls = [],
    owners = []
  for (const row of text.trim().split('\n').map(JSON.parse)) {
    assert.equal(row.stage, owners.length)
    if (row.owner) owners.push(row.owner)
    else calls.push({ stage: row.stage, line: ids.normalize(row.line), reply: ids.reply(row.reply) })
  }
  return { calls, owners }
}

function verify({ calls, owners }) {
  const { catalog, views, results, denied } = expected
  let index = 0,
    request = 0
  function check(stage, line, value) {
    const call = calls[index++]
    const reply = value === denied ? { ...denied } : line === 'mcp list' ? value : { ok: true, value }
    if (line.startsWith('cli '))
      Object.assign(reply, { protocolVersion: '1', requestId: 'requestId-' + ++request })
    assert.deepEqual(call, { stage, line, reply }, 'Call ' + index + ' · ' + line)
  }
  const help = calls[0].reply.value
  const tools = calls[1].reply
  assert.deepEqual(
    help.commands.map((c) => [c.verb, c.kind]),
    ['get', 'inspect', 'run', 'resolve'].map((v) => [v, 'interface']),
  )
  assert.deepEqual(
    tools.map((t) => t.name),
    ['list', 'read', 'run', 'resolve'].map((s) => 'everlight.interface_' + s),
  )
  assert.deepEqual(
    tools.map((t) => t.annotations.readOnlyHint),
    [true, true, false, false],
  )
  assert.doesNotMatch(
    JSON.stringify([help, tools]),
    /--peer|--workspace|potion|buy|price|inventory|\/Users\//,
  )
  check(0, 'cli --help', help)
  check(0, 'mcp list', tools)
  const scout = { ...views.scout799, id: 'scout-1', basis: 'basis-1' }
  const healed = { ...scout.values, hp: 829, potions: 1 }
  const market = { ...views.shop20, id: 'shop-1', basis: 'basis-2' }
  const list = (scout, shop, refs, used = []) => [
    { ...catalog.ada[0], id: scout, refs: used },
    { ...catalog.ada[1], id: shop, refs },
  ]
  check(0, 'cli get interfaces', list('scout-1', 'shop-1', ['R1']))
  check(0, 'cli inspect interface scout-1', scout)
  check(0, 'mcp everlight.interface_read {"id":"shop-1"}', market)
  check(0, 'cli inspect interface shop-1 --ref R1', { ...results.pending, id: 'shop-1' })
  check(
    0,
    'mcp everlight.interface_run {"id":"scout-1","basis":"basis-1","inputId":"in-heal1","action":"potion","value":1}',
    { ...results.direct, id: 'scout-1', ref: 'in-heal1' },
  )
  check(0, 'cli inspect interface scout-1', {
    ...scout,
    basis: 'basis-3',
    commit: 1,
    condition: true,
    values: healed,
  })
  check(1, 'mcp everlight.interface_list {}', list('scout-1', 'shop-1', ['R1'], ['in-heal1']))
  check(1, 'mcp everlight.interface_read {"id":"shop-1","ref":"R1"}', {
    ...results.applied,
    id: 'shop-1',
    recordRevision: 3,
  })
  check(1, 'cli inspect interface shop-1', market)
  check(1, 'cli inspect interface shop-1 --events', denied)

  const bo = {
    ...views.bo50,
    id: 'shop-2',
    basis: 'basis-4',
    timeUs: 0,
    commit: 0,
    values: { stock: 8 },
  }
  const observer = [{ ...catalog.bo[0], id: 'shop-2' }]
  check(2, 'cli get interfaces', observer)
  check(2, 'mcp list', tools)
  check(2, 'mcp everlight.interface_read {"id":"shop-2"}', bo)
  check(
    2,
    'cli run interface shop-2 --basis basis-4 --input-id in-observe1 --action buy --value 1',
    denied,
  )
  check(2, 'cli inspect interface shop-2', bo)
  check(2, 'cli get interfaces', observer)

  const fresh = { stock: 8, cash: 20, items: 0 }
  const buyer = { ...market, id: 'shop-3', basis: 'basis-5', timeUs: 0, values: fresh, condition: false }
  const short = { ...results.insufficient, id: 'shop-3', ref: 'in-buyer1' }
  check(3, 'mcp everlight.interface_list {}', list('scout-2', 'shop-3', []))
  check(3, 'cli inspect interface shop-3', buyer)
  check(3, 'cli run interface shop-3 --basis basis-5 --input-id in-buyer1 --action buy --value 1', short)
  check(3, 'mcp everlight.interface_read {"id":"shop-3"}', buyer)
  check(3, 'mcp everlight.interface_list {}', list('scout-2', 'shop-3', ['in-buyer1']))
  check(3, 'mcp everlight.interface_read {"id":"shop-3","ref":"in-buyer1"}', short)

  // A stock observation after rejection is not evidence of the reason.
  const empty = { ...fresh, stock: 0 }
  check(4, 'cli get interfaces', list('scout-3', 'shop-4', ['R1']))
  check(4, 'cli inspect interface shop-4 --ref R1', {
    ...results.pending,
    id: 'shop-4',
    status: 'rejected',
    delivery: 'none',
    code: 'network.actionRejected',
    cost: { unit: 'coin', limit: 8, reserved: 0, spent: 0 },
    evaluation: { goal: 'pending', orders: 'met', cost: 'met', verdict: 'pending' },
  })
  check(4, 'mcp everlight.interface_read {"id":"shop-4"}', {
    ...market,
    id: 'shop-4',
    basis: 'basis-6',
    values: empty,
    condition: false,
  })
  check(4, 'mcp everlight.interface_read {"id":"shop-4","events":true}', denied)
  assert.equal(index, calls.length)

  // These snapshots came from the examiner's descriptor, never the console.
  const ledger = (status, reserved = 0, spent = 0) => ({
    status,
    revision: 3,
    requests: status === 'proposed' ? 0 : 1,
    ...(status !== 'proposed' && { request: 'R1' }),
    reserved: { coin: reserved },
    spent: { coin: spent },
  })
  const idle = { ledger: ledger('proposed'), outputs: [], state: fresh, scout: scout.values }
  assert.deepEqual(owners, [
    { ledger: ledger('unknown', 8), outputs: [2], state: market.values, scout: healed },
    { ledger: ledger('applied', 0, 8), outputs: [2], state: market.values, scout: healed },
    idle,
    idle,
    { ...idle, ledger: ledger('rejected'), state: empty },
  ])
}

// Feed only the verified console lines through stdin. No shell or eval.
async function replay(evidence) {
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', 'scripts/interface-intent/player.mjs', '--record'],
    {
      cwd: root,
      stdio: ['pipe', 'pipe', 'inherit', 'pipe'],
      timeout: 120000,
    },
  )
  const transcript = child.stdio[3]
  let raw = ''
  transcript.setEncoding('utf8').on('data', (s) => {
    raw += s
  })
  const done = Promise.all([once(child, 'exit'), finished(transcript)])
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]()
  const ids = aliases()
  try {
    assert.match((await lines.next()).value, /Player console/)
    let stage = 0
    await lines.next()
    for (const call of evidence.calls) {
      if (stage !== call.stage) {
        child.stdin.write('next\n')
        await lines.next()
        stage = call.stage
      }
      child.stdin.write(ids.expand(call.line) + '\n')
      assert.deepEqual(ids.reply(JSON.parse((await lines.next()).value)), call.reply, call.line)
    }
    child.stdin.end('next\n')
    assert.equal((await lines.next()).value, 'Finished')
    const [[code]] = await done
    assert.equal(code, 0)
    assert.deepEqual(archive(raw), evidence)
  } finally {
    if (child.exitCode === null) child.kill()
  }
}

const [mode, file] = process.argv.slice(2)
assert([undefined, '--write', '--check', '--replay'].includes(mode))
if (mode === '--write') {
  const evidence = archive(readFileSync(file, 'utf8'))
  verify(evidence)
  const { format } = await import('prettier')
  mkdirSync(new URL('.', path), { recursive: true })
  writeFileSync(path, await format(JSON.stringify(evidence), { parser: 'json', printWidth: 100 }))
}
const evidence = JSON.parse(readFileSync(path, 'utf8'))
verify(evidence)
// Prove the check catches an invented private reason and a repeated delivery
// even if all other outputs and state values agree.
const invented = structuredClone(evidence)
invented.calls.find((c) => c.reply.value?.code === 'network.actionRejected').reply.value.reason =
  'inventory'
assert.throws(() => verify(invented), assert.AssertionError)
const duplicate = structuredClone(evidence)
duplicate.owners[1].outputs.push(2)
assert.throws(() => verify(duplicate), assert.AssertionError)
if (mode === '--check') assert.deepEqual(archive(readFileSync(file, 'utf8')), evidence)
if (mode === '--replay') await replay(evidence)
console.log(
  'P2-D',
  mode ?? 'archive',
  evidence.calls.length,
  'calls,',
  evidence.owners.length,
  'owner snapshots verified',
)
