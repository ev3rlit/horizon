// Independent world and durability checks. From the repository root:
// node --import tsx tests/virtualized-field/final-world.mjs
// --probe only observes the stale-inventory cases and does not certify a build.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import * as sqlite from 'everlight-engine/persistence/sqlite'
import * as field from 'everlight-engine/field'
import * as execution from 'everlight-engine/execution'
import * as worlds from 'everlight-engine/worlds'
import * as persistence from 'everlight-engine/persistence'
import * as observation from 'everlight-engine/observation'

const fixtures = 'docs/features/virtualized-field/acceptance.cases.json'
const { rates, sand, profile } = JSON.parse(readFileSync(fixtures, 'utf8'))
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const take = (r) => {
  assert.ok(r.ok, JSON.stringify(r.error))
  return r.value
}
const fail = (r, code) => {
  assert.equal(r.ok, false)
  if (code) assert.equal(r.error.code, code)
  return r.error.code
}
const east = { id: 'east', generation: 1 }
const newer = { ...east, generation: 2 }
const inventory = { id: 'inventory', format: 'field.inventory.v1' }
const participants = [
  { ...inventory, prepare: (value) => ({ value: field.transferStateSchema.parse(value) }) },
]
const destination = (store, key = 'delta') => ({ store, key, plan: 'field.cross@1' })
const options = (slot, cursor, expected = 0) => ({ ...slot, expected, seed: profile.seed, cursor })
const owner = 'matter'
const mass = 1000
const exchanges = ['lift', 'move', 'settle'].map((id, i) =>
  field.exchange(id, {
    owner,
    clock: 'sim',
    rule: 'grams@1',
    from: sand.order[i],
    to: sand.order[i + 1],
    input: 'event',
    quantity: 'mass',
    unit: 'g',
    preserve: ['mass', 'component', 'history'],
    boundary: 'closed',
    timing: 'window',
  }),
)
const rules = { 'grams@1': (e) => e.amount }
const atUs = Array.from({ length: 6 }, (_, i) => Math.round(((i + 1) * 1e6) / 60))
assert.deepEqual(atUs, rates.atUs)
function request(scope, sequence, fromUs, toUs, baseRevision, amount, exchange = 'lift') {
  return {
    scope,
    sequence,
    fromUs,
    toUs,
    baseRevision,
    amount,
    exchange,
    clock: 'sim',
    unit: 'g',
    component: 'sand',
    origin: 'original',
    history: ['test:1'],
  }
}
const issueRates =
  (amount = rates.perEventG) =>
  (s, j) => {
    const i = atUs.indexOf(j.ticket.at)
    if (i < 0) return []
    return [request(j.ticket.scope, i + 1, atUs[i - 1] ?? 0, atUs[i], s.revision, amount)]
  }
function setup(scope, hz = 10, produce = issueRates(), producerHz = 60) {
  const linked = take(
    field.linkTransfers(exchanges, {
      scope,
      owner,
      rules,
      resources: { produce, producerHz, consumerHz: hz },
    }),
  )
  const plan = take(
    execution.compileExecution(
      {
        version: 1,
        maps: {},
        sources: {},
        root: {
          kind: 'group',
          pause: 'inherit',
          id: 'test',
          inputs: {},
          outputs: {},
          children: linked.units,
        },
      },
      linked.registry,
    ),
  )
  const state = field.inventory(
    owner,
    sand.order.map((id, i) => ({ id, amount: i === 0 ? mass : 0, unit: 'g', component: 'sand' })),
  )
  const program = { scope, state, schema: linked.schema, work: linked.work }
  return { linked, execution: plan, program, open: () => take(worlds.openExecutionWorld(plan, program)) }
}
function advance(w, seq, through) {
  const report = take(w.advance({ seq, clock: 'sim', through }))
  assert.ok(report.notices.length)
  for (const n of report.notices) assert.equal(n.receipt.status, 'committed', JSON.stringify(n.receipt))
  return report
}
const grams = (s) => sand.order.map((id) => s.balances.find((b) => b.id === id).amount)

async function staleCases(store, probe = false) {
  const output = []
  for (const kind of ['time', 'world', 'generation', 'branch']) {
    const slot = destination(store, 'stale-' + kind)
    const base = setup(east),
      w = base.open()
    const scope = kind === 'world' ? { id: 'west', generation: 1 } : kind === 'generation' ? newer : east
    const other = setup(scope, 10, issueRates(2)),
      otherWorld = other.open()
    const old = base.linked.contributors(w)
    advance(w, 1, 50000)
    advance(otherWorld, 1, 50000)
    const contributors = kind === 'time' ? old : other.linked.contributors(otherWorld)
    let writes = 0
    const guarded = {
      read: slot.store.read,
      write(...args) {
        writes++
        return slot.store.write(...args)
      },
    }
    const r = await field.checkpoint(w, {
      ...options(slot, 3),
      store: guarded,
      contributors,
      pages: [{ id: 'tile', format: 'density@1', text: kind }],
    })
    const row = { kind, writes }
    if (r.ok) {
      const restored = take(await field.recover({ ...slot, ...setup(newer), participants }))
      const raw = (s) => [
        s.scopeId ?? null,
        s.pending.length,
        s.pending.reduce((sum, e) => sum + e.input.amount, 0),
      ]
      row.active = raw(restored.world.read().state)
      row.participant = raw(restored.participants.inventory)
      restored.world.dispose()
    } else row.rejected = r.error.code
    if (!probe) {
      fail(r, 'execution.bundle.revision')
      assert.deepEqual(r.error.path, ['inventory'])
      assert.equal(writes, 0)
      assert.equal(take(await store.read(slot.key)), null)
    }
    output.push(row)
    w.dispose()
    otherWorld.dispose()
  }
  return output
}
if (process.argv.includes('--probe')) {
  console.log(JSON.stringify(await staleCases(persistence.memoryStore(), true)))
  process.exit(0)
}

function timeline(hz, through) {
  const times = atUs.filter((at) => at <= through)
  const batches = []
  let used = 0
  for (let i = 1; Math.round((i * 1e6) / hz) <= through; i++) {
    const end = Math.round((i * 1e6) / hz)
    const emitted = times.filter((t) => t <= end).length
    if (emitted > used) batches.push(emitted - used)
    used = emitted
  }
  return { batches, pending: times.slice(used), amount: used * rates.perEventG }
}
function assertRates(state, hz, time) {
  const { amount, batches, pending } = timeline(hz, time)
  assert.deepEqual(grams(state), [mass - amount, amount, 0, 0])
  assert.deepEqual(
    state.pending.map((e) => e.at),
    pending,
  )
  assert.equal(state.revision, batches.length)
  assert.deepEqual(
    batches.map((_, i) => state.receipts.filter((e) => e.revision === i + 1).length),
    batches,
  )
  assert.deepEqual(
    state.receipts.map((e) => e.input.toUs),
    atUs.slice(0, amount / rates.perEventG),
  )
  return { amount, batches, pending }
}
// Save only the first half. Continue the live process while the page store
// still owns the outstanding read. Recovery must reopen the earlier boundary.
async function saveRates(store) {
  for (const hz of rates.consumerHz) {
    const src = setup(east, hz),
      w = src.open()
    const slot = destination(store, 'read-' + hz)
    advance(w, 1, 50000)
    const half = w.read()
    assertRates(half.state, hz, 50000)
    const original = JSON.stringify(half.state.pending)
    const tile = { id: 'tile', format: 'pending@1', text: original }
    let release, start
    const paused = new Promise((resolve) => {
      release = resolve
    })
    const entered = new Promise((resolve) => {
      start = resolve
    })
    let writes = 0
    const waitStore = {
      async read(key) {
        if (key !== slot.key) {
          start()
          await paused
        }
        return store.read(key)
      },
      write(...args) {
        writes++
        return store.write(...args)
      },
    }
    const save = field.checkpoint(w, {
      ...options(slot, 3),
      store: waitStore,
      pages: [tile],
      contributors: src.linked.contributors(w),
    })
    if ((await Promise.race([entered.then(() => true), save.then(() => false)])) !== true)
      assert.fail('checkpoint never reached the suspended page read ' + JSON.stringify(await save))
    try {
      tile.text = 'edited caller buffer'
      advance(w, 2, 100000)
      assertRates(w.read().state, hz, 100000)
    } finally {
      release()
    }
    assert.equal(take(await save), 1)
    assert.equal(writes, 2)
    w.dispose()
  }
}
async function replayRates(store) {
  const observed = []
  for (const [i, hz] of rates.consumerHz.entries()) {
    const slot = destination(store, 'read-' + hz)
    const target = setup(newer, hz)
    const result = take(await field.recover({ ...slot, ...target, participants }))
    const w = result.world,
      half = w.read()
    assert.equal(result.boundary.cursor, 3)
    assert.equal(result.boundary.seed, profile.seed)
    assert.equal(half.at, 50000)
    assert.deepEqual(half.scope, newer)
    assert.deepEqual(result.participants.inventory, half.state)
    assert.deepEqual(JSON.parse(result.pages[0].text), half.state.pending)
    const before = assertRates(half.state, hz, 50000)
    assert.equal(before.pending.length, rates.pendingAt50000[i])
    const next = advance(w, 2, 100000)
    const end = assertRates(w.read().state, hz, 100000)
    assert.equal(
      next.notices.flatMap((n) => n.outputs).filter((e) => e.source.at(-1) === 'applied').length,
      (end.amount - before.amount) / rates.perEventG,
    )
    assert.deepEqual(end.batches, rates.expectedBatchSizes[i])
    assert.equal(end.amount, rates.expectedTotalG)
    assert.deepEqual(result.participants.inventory, half.state)
    const whole = target.open()
    advance(whole, 1, 100000)
    assert.deepEqual(w.read().state, whole.read().state)
    assert.equal(take(await store.read(slot.key)).revision, 1)
    for (const scope of [east, { ...newer, id: 'west' }]) {
      fail(await field.recover({ ...slot, ...setup(scope, hz), participants }))
    }
    observed.push({ hz, pending: before.pending.length, batches: end.batches, grams: end.amount })
    w.dispose()
    whole.dispose()
  }
  return observed
}

function rollbackWindow() {
  // Five pending inputs are valid events. The sixth causes an overdraw at
  // the 100ms commit. Even the output from the sixth producer must vanish.
  const w = setup(east, 10, issueRates(mass / 5)).open()
  advance(w, 1, atUs[4])
  const before = structuredClone(w.read())
  assert.equal(before.state.pending.length, 5)
  const reports = take(w.advance({ seq: 2, clock: 'sim', through: atUs[5] })).notices
  assert.equal(reports.length, 1)
  assert.equal(reports[0].receipt.status, 'failed')
  assert.equal(reports[0].receipt.error.code, 'field.balance')
  assert.deepEqual(reports[0].outputs, [])
  assert.deepEqual(w.read(), before)
  w.dispose()
  return { before: 5, after: 5, output: 0, code: reports[0].receipt.error.code }
}
const lift = sand.liftG
const settled = lift * sand.settleFraction
const expected = [
  [mass, 0, 0, 0],
  [mass - lift, lift, 0, 0],
  [mass - lift, 0, lift, 0],
  [mass - lift, 0, lift - settled, settled],
  [mass - lift, 0, lift - settled, settled],
]
assert.deepEqual(expected, sand.statesG)
const sandSetup = (scope) =>
  setup(
    scope,
    20,
    (_, j) => {
      const t = sand.replayMs.indexOf(j.ticket.at / 1000)
      if (t <= 0) return []
      // The fourth request is the exact third payload replayed, not a new event.
      const n = sand.requests.indexOf(sand.requests[t - 1]) + 1
      return [
        request(
          j.ticket.scope,
          n,
          sand.replayMs[n - 1] * 1000,
          sand.replayMs[n] * 1000,
          n - 1,
          n === 3 ? settled : lift,
          exchanges[n - 1].id,
        ),
      ]
    },
    20,
  )
async function sandRecovery(store) {
  const slot = destination(store, 'deposition')
  const bound = sandSetup(east)
  const live = bound.open()
  for (const i of [1, 2]) {
    advance(live, i, sand.replayMs[i] * 1000)
    assert.deepEqual(grams(live.read().state), expected[i])
  }
  let roots = 0,
    pages = 0
  const interrupted = {
    read: store.read,
    async write(k, revision, text) {
      const result = await store.write(k, revision, text)
      if (k !== slot.key) {
        pages++
        return result
      }
      roots++
      if (result.ok) throw Error('reply lost')
      return result
    },
  }
  const save = {
    ...options(slot, 2),
    store: interrupted,
    contributors: bound.linked.contributors(live),
    pages: [{ id: 'dust', format: 'grams@1', text: JSON.stringify(grams(live.read().state)) }],
  }
  assert.equal(take(await field.checkpoint(live, save)), 1)
  assert.deepEqual([roots, pages], [1, 1])
  const initial = take(await store.read(slot.key))
  const fixed = take(live.snapshot())
  const out = take(await field.recover({ ...slot, ...sandSetup(newer), prediction: true, participants }))
  assert.deepEqual(grams(out.world.read().state), expected[2])
  assert.deepEqual(JSON.parse(out.pages[0].text), expected[2])
  for (const i of [3, 4]) {
    const step = advance(out.world, i, sand.replayMs[i] * 1000)
    assert.deepEqual(grams(out.world.read().state), expected[i])
    assert.equal(
      step.notices.flatMap((n) => n.outputs).filter((e) => e.source.at(-1) === 'applied').length,
      i === 3 ? 1 : 0,
    )
  }
  assert.equal(out.world.read().state.receipts.length, 3)
  assert.deepEqual(
    out.world.read().state.receipts.map((r) => r.input.history),
    Array.from({ length: 3 }, () => ['test:1']),
  )
  fail(await field.checkpoint(out.world, { ...save, expected: 1 }), 'field.checkpoint')
  assert.deepEqual([roots, pages], [1, 1])
  assert.deepEqual(take(await store.read(slot.key)), initial)
  assert.deepEqual(take(live.snapshot()), fixed)
  const predicted = out.world.read().state
  out.world.dispose()
  const restored = take(
    await field.recover({ ...slot, ...sandSetup({ ...east, generation: 3 }), participants }),
  )
  advance(restored.world, 3, sand.replayMs[4] * 1000)
  assert.deepEqual(grams(restored.world.read().state), expected[4])
  assert.equal(restored.world.read().state.revision, 3)
  assert.deepEqual(restored.world.read().state, predicted)
  live.dispose()
  restored.world.dispose()
  return { grams: expected[4], roots, pages, predictionWrites: 0 }
}

function tileSeparation() {
  const west = { id: 'west', generation: 1 },
    origin = [0, 0, 0],
    size = [14, 2, 2]
  const initial = Float64Array.from({ length: 56 }, (_, i) => i + 1)
  const spec = {
    scope: east,
    revision: 0,
    at: 0,
    originRevision: 0,
    origin,
    counts: [7, 1, 1],
    side: 2,
    cellM: 1,
    unit: 'kg',
    missing: 'unknown',
  }
  const make = (scope) => take(field.tiles({ ...spec, scope }, { start: origin, size, values: initial }))
  const inspect = (grid) => {
    const { at, revision, scope } = grid.spec
    const grant = observation.authorize({
      id: 'local',
      scope: scope.id,
      generation: scope.generation,
      fields: ['sand'],
      span: [0, 1000],
    })
    const read = take(
      observation.pin(
        {
          source: 'live',
          scope: scope.id,
          generation: scope.generation,
          at,
          revision,
          committedThrough: at,
          values: { sand: grid },
        },
        grant,
      ),
    )
    return { read, grant }
  }
  const edit = (g, c) =>
    take(
      g.edit({
        at: g.spec.at + 1,
        baseRevision: g.spec.revision,
        scope: g.spec.scope,
        unit: spec.unit,
        pages: { periodicX: c },
      }),
    )
  const scopeA = setup(east, 60, () => []).open(),
    scopeB = setup(west, 60, () => []).open()
  const savedB = take(scopeB.snapshot())
  const original = make(east),
    other = make(west),
    quiet = inspect(other),
    old = inspect(original)
  const idlePage = take(observation.page(quiet.read, 'sand', '0,0,0'))
  const sameKey = take(observation.page(old.read, 'sand', '0,0,0'))
  const sum = take(other.summary(3, origin))
  assert.deepEqual(sameKey, idlePage)
  const fork = edit(original, -1),
    branch = inspect(fork)
  let moved = edit(original, 1)
  const first = inspect(moved)
  assert.equal(take(observation.changes(branch.read, first.read, 'sand')).full, true)
  assert.equal(take(observation.changes(old.read, first.read, 'sand')).full, false)
  assert.equal(take(observation.changes(quiet.read, first.read, 'sand')).full, true)
  assert.equal(take(fork.sample([0, 0, 0])), 2)
  assert.equal(take(moved.sample([0, 0, 0])), 14)
  assert.equal(take(original.sample([0, 0, 0])), 1)
  for (let i = 1; i <= 10; i++) advance(scopeA, i, i * 1000000)
  assert.equal(scopeA.read().tick, 600)
  assert.deepEqual(take(scopeB.snapshot()), savedB)
  for (let i = 1; i < 600; i++) moved = edit(moved, 1)
  for (let x = 0; x < 14; x++)
    assert.equal(take(moved.sample([x, 0, 0])), ((x + 14 - (600 % 14)) % 14) + 1)
  assert.deepEqual(take(moved.summary(3, origin)), sum)
  assert.deepEqual(take(other.summary(3, origin)), sum)
  assert.equal(take(observation.page(quiet.read, 'sand', '0,0,0')), idlePage)
  assert.deepEqual(take(observation.changes(quiet.read, quiet.read, 'sand')), { full: false, keys: [] })
  const restored = make(newer),
    next = inspect(restored)
  assert.equal(take(observation.changes(old.read, next.read, 'sand')).full, true)
  fail(original.provider('matter', next.read, 'sand'), 'field.authority')
  old.grant.revoke()
  fail(observation.page(old.read, 'sand', '0,0,0'), 'cine.authority')
  assert.equal(take(observation.page(next.read, 'sand', '0,0,0')), restored.pages[0])
  for (const item of [next, branch, first, old, quiet]) item.read.release()
  scopeA.dispose()
  scopeB.dispose()
  return { eastTicks: 600, westTicks: savedB.tick, changesInWest: 0, columns: 14 }
}

const paths = [
  fixtures,
  'tests/virtualized-field/final-world.mjs',
  ...[
    'field/checkpoint',
    'field/transfer-link',
    'field/transfer',
    'field/tiles',
    'worlds/execution',
    'observation/revisions',
    'persistence/sqlite',
  ].map((s) => 'packages/engine/src/' + s + '.ts'),
]
const evidence = {
  inputs: Object.fromEntries(paths.map((p) => [p, sha(p)])),
  rollback: rollbackWindow(),
  isolation: tileSeparation(),
}
for (const backend of ['memory', 'sqlite']) {
  const dir = backend === 'sqlite' ? mkdtempSync(join(tmpdir(), 'field-world-cross-')) : undefined
  let db
  try {
    const file = dir && join(dir, 'reopen.db')
    let store = dir ? take(sqlite.sqliteStore((db = new DatabaseSync(file)))) : persistence.memoryStore()
    await saveRates(store)
    if (dir) {
      db.close()
      store = take(sqlite.sqliteStore((db = new DatabaseSync(file))))
    }
    const data = (evidence[backend] = {
      rates: await replayRates(store),
      sand: await sandRecovery(store),
    })
    data.rejections = await staleCases(store)
  } finally {
    if (db?.isOpen) db.close()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
}
assert.deepEqual(evidence.memory, evidence.sqlite)
console.log(JSON.stringify(evidence))
