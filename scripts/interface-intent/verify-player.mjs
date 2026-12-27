// Compare a blinded player's record with the P2 contract. --replay checks the
// same public conversation against a fresh owner, not a second discovery run.
// Run with no arguments to verify the archive, --check <file.jsonl> to compare
// the examiner's private capture, or --write <file.jsonl> to normalize it.
// --crosscheck [file.jsonl] compares the independent 05 exercise with 03
// and replays 05 on a fresh owner. A replay is not another discovery run.
// --write-integrated <file.jsonl> records the new integrated 03 exercise
// after verification and replay. --integrated [file.jsonl] checks it again.
// --write-final and --final do the same for the separate blinded 05 exercise.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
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

async function crosscheck(original, file) {
  const bytes = readFileSync(new URL('docs/measurements/interface-intent/p2-05/player.json', root))
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '4f47b70eac21f1a209d66f7e9088987d1be12be9bbff23669b6d8bbf326028ba',
  )
  const second = JSON.parse(bytes)
  if (file) assert.deepEqual(archive(readFileSync(file, 'utf8')), second)
  assert.deepEqual(second.owners, original.owners)

  // The second player opened MCP help first, chose different input IDs and
  // skipped the optional final event query. Compare every other public key.
  const calls = original.calls.slice(0, -1)
  assert.equal(original.calls.at(-1).line, 'mcp everlight.interface_read {"id":"shop-4","events":true}')
  calls.splice(0, 2, calls[1], calls[0])
  assert.equal(second.calls.length, calls.length)
  const ids = new Map([
    ['in-heal1', 'in-heal-1'],
    ['in-buyer1', 'in-market-1'],
  ])
  const rename = (ref) => ids.get(ref) ?? ref
  let requests = 0
  for (const [index, { stage, line, reply }] of second.calls.entries()) {
    const prior = calls[index]
    assert.equal(stage, prior.stage)
    const expectedReply = structuredClone(prior.reply)
    delete expectedReply.protocolVersion
    delete expectedReply.requestId
    if (line.startsWith('cli ')) {
      expectedReply.protocolVersion = '1'
      expectedReply.requestId = 'requestId-' + ++requests
    }
    const { value } = expectedReply
    if (value?.ref) value.ref = rename(value.ref)
    if (Array.isArray(value)) {
      for (const entry of value) entry.refs = entry.refs.map(rename)
    }
    assert.deepEqual(reply, expectedReply, '05 call ' + (index + 1))
  }
  await replay(second)
  return second
}

function verifyIntegrated(original, { calls, owners }, final) {
  // Pin the blinded player's commands independently of their responses.
  const inputs = calls.map(({ stage, line }) => [stage, line])
  assert.equal(
    createHash('sha256').update(JSON.stringify(inputs)).digest('hex'),
    final
      ? 'ef9a47a80bfa7ca07b5ff17f8aa01abfae610e7a57bafced4870dc47c2216444'
      : '0d8c9049a6981e559c7e2167589e471abebde0490d0387526f5e71c5915fef05',
  )
  assert.deepEqual(owners, original.owners)
  // One row per exercise. Each number names a verified P2-03 call (1-based).
  // Repeated numbers require the same public answer across both transports.
  const sources = final
    ? [
        [1, 2, 3, 3, 4, 4, 5, 5, 7, 8, 8, 6, 6],
        [9, 9, 10, 10],
        [1, 14, 13, 13, 15, 15, 16, 16, 17, 17],
        [19, 19, 20, 20, 21, 24, 24, 22, 22],
        [25, 25, 26, 26, 28, 28, 27, 27],
      ]
    : [
        [1, 2, 3, 3, 4, 4, 5, 5, 7, 8, 8, 6, 6],
        [9, 9, 10, 10, 12, 11],
        [14, 1, 13, 13, 15, 15, 16, 16, 17, 18],
        [19, 19, 20, 20, 21, 23, 22, 24, 24],
        [25, 25, 26, 26, 27, 28],
      ]
  const refs = new Map([
    ['in-heal1', 'in-ada-potion-1'],
    ['in-buyer1', 'in-ada-market-1'],
  ])
  const rename = (ref) => refs.get(ref) ?? ref
  let index = 0,
    requests = 0
  for (const [stage, numbers] of sources.entries()) {
    for (const number of numbers) {
      const { line } = calls[index]
      const reply = structuredClone(original.calls[number - 1].reply)
      delete reply.protocolVersion
      delete reply.requestId
      if (line.startsWith('cli ')) {
        reply.protocolVersion = '1'
        reply.requestId = 'requestId-' + ++requests
      }
      if (reply.value?.ref) reply.value.ref = rename(reply.value.ref)
      if (Array.isArray(reply.value)) {
        for (const entry of reply.value) entry.refs = entry.refs.map(rename)
      }
      assert.deepEqual(calls[index], { stage, line, reply }, 'Integrated call ' + (index + 1))
      index++
    }
  }
  assert.equal(index, calls.length)
}

async function integrated(original, file, write, final) {
  const folder = final ? 'integrated-05' : 'integrated-03'
  const target = new URL('docs/measurements/interface-intent/' + folder + '/player.json', root)
  const raw = file && archive(readFileSync(file, 'utf8'))
  const record = write ? raw : JSON.parse(readFileSync(target, 'utf8'))
  assert(record, 'Expected a .jsonl capture')
  verifyIntegrated(original, record, final)
  if (raw && !write) assert.deepEqual(raw, record)
  await replay(record)
  if (write) {
    const { format } = await import('prettier')
    mkdirSync(new URL('.', target), { recursive: true })
    writeFileSync(target, await format(JSON.stringify(record), { parser: 'json', printWidth: 100 }))
  }
  return record
}

const [mode, file] = process.argv.slice(2)
const final = mode === '--final' || mode === '--write-final'
const combined = final || mode === '--integrated' || mode === '--write-integrated'
assert(combined || [undefined, '--write', '--check', '--replay', '--crosscheck'].includes(mode))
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
const checked = combined
  ? await integrated(evidence, file, mode.startsWith('--write-'), final)
  : mode === '--crosscheck'
    ? await crosscheck(evidence, file)
    : evidence
console.log(
  'P2-D',
  mode ?? 'archive',
  checked.calls.length,
  'calls,',
  checked.owners.length,
  'owner snapshots verified',
)
