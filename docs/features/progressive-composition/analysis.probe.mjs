// 01 Ultra evidence only. Run from the root with node --import tsx --test <this file>.
import assert from 'node:assert/strict'
import { runtime, world, entity, component, sequence } from 'everlight-engine'
import test from 'node:test'
import { z } from 'zod'
import { compose, rows } from 'everlight-engine/composition'
import {
  collection as c,
  compare,
  compile,
  curry,
  execute,
  fields,
  inputs,
  invoke,
  lambda,
  list,
  lookup,
  math,
  partial,
  pipe,
} from 'everlight-engine/operation'
import { compileExecution } from 'everlight-engine/execution'
import { ok, issue } from 'everlight-engine/result'
import { packModelProject, projectDigest, readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject, openModelProject } from 'everlight-engine/modeling'
import { createLiveGame, encodeLiveSource, openSession } from 'everlight-engine/live'
import { ui } from 'everlight-engine/ui'
import { createLiveUI } from '../../../packages/editor/src/live/documents.ts'
import {
  motorcycleProject,
  extendMotorcycle,
} from '../../../examples/procedural-modeling/motorcycle/design.ts'

function read(result) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const json = (value) => JSON.parse(JSON.stringify(value))

test('01 | boundaries lost by compose, recovered only from supplied sections', () => {
  const shapes = [
    [['a'], ['b', 'c']],
    [['a', 'b'], ['c']],
  ]
  assert.deepEqual(compose(...shapes[0]), compose(...shapes[1]))
  const schema = { sections: z.array(z.array(z.string())) }
  const { sections } = inputs(schema)
  const ids = c.flatMap(sections, (xs) => xs)
  const split = (n, xs) => c.chunk(xs, n)
  const pairs = lambda(['xs'], ({ xs }) => c.chunk(xs, 2))
  const expressions = [
    c.chunk(ids, 2),
    pipe(ids, partial(split, 2)),
    curry(split)(2)(ids),
    invoke(json(pairs), ids),
  ]
  const plans = expressions.map((x) => read(compile(x, { inputs: schema })))
  for (const p of plans) assert.deepEqual(json(p.document), json(plans[0].document))
  const shared = read(compile(json(plans[0].document), { inputs: schema }))
  const within = read(compile(c.flatMap(sections, json(pairs)), { inputs: schema }))
  const run = (plan, sections) => read(execute(plan, { inputs: { sections } }))
  for (const s of shapes) assert.deepEqual(run(shared, s), [['a', 'b'], ['c']])
  assert.notDeepEqual(run(within, shapes[0]), run(within, shapes[1]))
  assert.deepEqual(run(shared, [['a', 'a']]), [['a', 'a']])
  assert.deepEqual(run(shared, []), [])
  assert.deepEqual(run(read(compile(list(ids), { inputs: schema })), []), [[]])
  assert.throws(
    () => lambda(['n', 'xs'], ({ n, xs }) => c.chunk(xs, n)),
    (e) => e.data?.code === 'operation.chunk',
  )
})

test('02 | all intermediate values are expressible, count the work separately', () => {
  const schema = {
    start: z.number(),
    changes: z.array(z.object({ factor: z.number(), delta: z.number() })),
  }
  const { start, changes } = inputs(schema)
  const apply = lambda(['x', 'op'], ({ x, op }) =>
    math.add(math.multiply(x, lookup(op, 'factor')), lookup(op, 'delta')),
  )
  const ends = c.range(1, math.add(c.count(changes), 1))
  const states = c.map(ends, (n) => c.reduce(c.limit(changes, n), start, apply))
  const prefixes = read(compile(states, { inputs: schema }))
  const fold = read(compile(c.reduce(changes, start, apply), { inputs: schema }))
  for (const n of [0, 3, 16, 32, 64, 128]) {
    const ops =
      n === 3
        ? [
            { factor: 3, delta: 0 },
            { factor: 1, delta: 4 },
            { factor: 2, delta: 0 },
          ]
        : Array(n).fill({ factor: 1, delta: 1 })
    const run = read(prefixes.open({ inputs: { start: 2, changes: ops } }))
    const carried = []
    let value = 2,
      scanned = 0
    for (const op of ops) {
      const step = read(fold.open({ inputs: { start: value, changes: [op] } }))
      value = step.read()
      carried.push(value)
      scanned += step.statistics().scanned
      step.dispose()
    }
    assert.deepEqual(run.read(), carried)
    if (n === 3) assert.deepEqual(carried, [6, 10, 20])
    console.log('n, prefix scans, carried scans', n, run.statistics().scanned, scanned)
    run.dispose()
  }
})

test('03 | open table, short tails, subscriber failure and isolated sessions', (t) => {
  const schema = { queue: z.array(z.object({ id: z.string() })) }
  const keys = c.map(inputs(schema).queue, (r) => lookup(r, 'id'))
  const groups = c.chunk(keys, 2)
  const complete = c.filter(groups, (pair) => compare.atLeast(c.count(pair), 2))
  const plan = read(compile(fields({ groups, complete }), { inputs: schema }))
  const open = (queue) => read(plan.open({ inputs: { queue } }))
  const q = rows.track([]),
    other = rows.track([])
  const a = open(q),
    b = open(other)
  t.after(() => {
    a.dispose()
    b.dispose()
    q.dispose()
    other.dispose()
  })
  const add = (id) => ({ insert: { id } })
  const expected = [[], [['A', 'B']], [['A', 'B']]]
  for (const [i, k] of ['A', 'B', 'C'].entries()) {
    q.commit([add(k)])
    assert.deepEqual(a.read().complete, expected[i])
  }
  assert.deepEqual(a.read().groups, [['A', 'B'], ['C']])
  other.commit(['A', 'B', 'C'].map(add))
  assert.deepEqual(a.read(), b.read())
  console.log('mode, scans (3 commits vs 1)', a.mode, a.statistics().scanned, b.statistics().scanned)
  assert.throws(() => q.commit([add(9)]))
  assert.equal(q.revision, 3)
  const off = a.subscribe(() => {
    throw Error('observer failed')
  })
  assert.throws(() => q.commit([add('D')]), /observer failed/)
  assert.equal(q.revision, 4)
  assert.deepEqual(a.read().complete, [
    ['A', 'B'],
    ['C', 'D'],
  ])
  off()
  q.commit([{ remove: 'A' }])
  assert.deepEqual(a.read().complete, [['B', 'C']])
  a.dispose()
  other.commit([add('E')])
  assert.deepEqual(b.read().complete, [
    ['A', 'B'],
    ['C', 'E'],
  ])
  const two = { a: schema.queue, b: schema.queue }
  const bad = read(compile(c.zip(inputs(two).a, inputs(two).b), { inputs: two })).open({
    inputs: { a: q, b: other },
  })
  assert.equal(bad.error.code, 'operation.source')
})

test('04 | one turn includes two inputs, paused and failed work are distinct', (t) => {
  const scope = { id: 'r', generation: 1 },
    clock = 'ed'
  const unit = {
    kind: 'unit',
    id: 'edit',
    clock,
    work: 'edit',
    when: { kind: 'event', from: { port: 'x' } },
    reads: {},
  }
  const root = {
    kind: 'group',
    id: 'root',
    pause: 'inherit',
    inputs: { x: { port: 'x' } },
    outputs: {},
    children: [unit],
  }
  const edit = { executor: 'cpu', inputs: {}, outputs: {}, writes: ['doc'], effects: [] }
  const plan = read(
    compileExecution(
      { version: 1, root, maps: {}, sources: { x: { clock, contract: 'in' } } },
      { contracts: { in: 'event' }, work: { edit } },
    ),
  )
  const host = {
    scope,
    sources: { x: { scope, source: ['x'] } },
    initial: {},
    authorize: () => ok({ doc: 'doc' }),
    prepare: () => ({ status: 'ready', outputs: [] }),
    commit: () => ({ status: 'committed', warnings: [] }),
    discard() {},
  }
  const req = {
    scope,
    clock,
    through: 2,
    seq: 1,
    cuts: {},
    maxTurns: 1,
    inputs: [1, 1, 2].map((at, i) => ({ at, revision: i + 1, clock, scope, source: ['x'] })),
  }
  function open(overrides = {}) {
    const run = read(plan.open({ ...host, ...overrides }))
    t.after(() => run.dispose())
    return run
  }
  const a = open()
  const b = open({ prepare: () => ({ status: 'pending' }) })
  const ticket = read(b.advance(req)).pending[0]
  const next = { ...req, seq: 2, through: 3, inputs: [] }
  const turn = () => read(a.advance(req)).notices.map((n) => n.turn.map((j) => j.cause.revision))
  assert.deepEqual(turn(), [[1, 2]])
  assert.equal(a.advance(next).error.code, 'execution.pending')
  assert.deepEqual(turn(), [[3]])
  assert.deepEqual(turn(), [])
  for (const r of [b.advance(next), b.setPaused(['root'], true), b.snapshot()])
    assert.equal(r.error.code, 'execution.pending')
  b.dispose()
  const later = open({ scope: { ...scope, generation: 2 } })
  const msg = { ticket, result: { status: 'ready', outputs: [] } }
  assert.equal(b.complete(msg).error.code, 'execution.closed')
  assert.equal(later.complete(msg).error.code, 'execution.staleCompletion')
  const d = open({ commit: () => ({ status: 'failed', retry: false, error: issue('probe') }) })
  assert.equal(read(d.advance(req)).notices[0].receipt.status, 'failed')
  assert.equal(d.advance(req).error.code, 'execution.failed')
})

test('05 | splitting a validated world operation changes failure semantics', () => {
  const p = runtime.define(
    world.define('room', entity.define('hero', component.health(100))),
    world.instance('A', 'room'),
  )
  const a = world.ref('A')
  const ops = [world.pause(a), world.step(world.ref('none'), 10)]
  for (const [batch, status] of [
    [[sequence(...ops)], 'running'],
    [ops, 'paused'],
  ]) {
    const s = runtime.run(p)
    try {
      assert.throws(() => {
        for (const op of batch) runtime.execute(s, op)
      }, /runtime.instance/)
      assert.equal(runtime.query(s, world.inspect(a)).status, status)
    } finally {
      runtime.close(s)
    }
  }
})

test('06 | equal EMBER packages can have different undo and rebuild histories', async (t) => {
  const scope = { id: 'ember', generation: 1 }
  const open = () => {
    const source = read(readModelProjectSync(motorcycleProject('body')))
    const doc = read(openModelProject(read(compileModelProject(source)), { scope }))
    t.after(doc.dispose)
    return doc
  }
  const a = open(),
    b = open()
  const finish = (doc) => extendMotorcycle(doc.read().source, 'finish').changes
  const stage = (doc, changes) => doc.stageSource({ scope, revision: doc.read().revision, changes })
  const lock = (doc) => {
    const { root, files, modules } = doc.read().source
    assert.equal(
      root.lock.modules['parts.json'],
      projectDigest(files.find((f) => f.path === 'parts.json').text),
    )
    assert.deepEqual(
      Object.keys(modules['parts.json'].functions),
      root.groups.map((g) => g.id),
    )
  }
  lock(a)
  for (const change of finish(a)) {
    assert.equal((await stage(a, [change])).error.code, 'model.project.lock')
    assert.equal(a.read().revision, 0)
    assert.equal(a.read().canUndo, false)
  }
  read(a.edit({ saddleHeight: 840 }))
  assert.deepEqual(a.read().model.rebuilt, ['saddle'])
  const old = a.read()
  const job = read(await stage(a, finish(a)))
  assert.equal(a.read().model, old.model)
  read(job.complete())
  assert.deepEqual(a.read().model.rebuilt, ['lamp', 'handlebar', 'mudguards'])
  const both = finish(b)
  const entry = both.find((f) => f.path === b.read().source.entry)
  entry.text = entry.text.replace('"saddleHeight": 790', '"saddleHeight": 840')
  read(read(await stage(b, both)).complete())
  assert.equal(b.read().model.rebuilt.length, 18)
  for (const doc of [a, b]) {
    lock(doc)
    assert.equal(doc.read().model.artifact.instances.length, 112)
    assert.equal(doc.read().values.saddleHeight, 840)
  }
  assert.ok(read(packModelProject(a.read().source)) === read(packModelProject(b.read().source)))
  assert.deepEqual(
    [a, b].map((doc) => doc.read().revision),
    [2, 1],
  )
  for (const doc of [a, b]) read(doc.undo(doc.read().revision))
  assert.deepEqual(
    [a, b].map((doc) => doc.read().values.saddleHeight),
    [840, 790],
  )
})

function live(t) {
  const s = openSession({ session: 'probe', history: 2 })
  t.after(() => s.close())
  s.grant('author', { writer: 'one', permissions: ['read', 'input', 'edit', 'play', 'state'] })
  let id = 0
  const send = (req) => s.dispatch(JSON.stringify(req), 'author')
  const register = (x) => s.register(x)
  const req = (verb, target, data = {}) => ({
    jsonrpc: '2.0',
    method: 'live.' + verb,
    id: ++id,
    params: { target, ...data },
  })
  const observe = async (target) => (await send(req('observe', target))).result
  return { send, register, req, observe }
}
const changeId = (sequence) => ({ writer: 'one', sequence })

test('07 | effect retries need the session ledger, a JSON-RPC batch permits independent reads', async (t) => {
  const { send, register, req, observe } = live(t)
  const game = register(createLiveGame('training'))
  const hit = (n, value = 10) =>
    req('execute', game, { changeId: changeId(n), operation: { kind: 'event', id: 'damage', value } })
  const first = hit(1)
  const peek = req('observe', game)
  const edit = req('execute', game, {
    changeId: changeId(2),
    operation: { kind: 'state', id: 'trainingHealth', expected: 100, value: 50 },
  })
  const replies = await send([first, peek, edit])
  const reply = (id) => replies.find((r) => r.id === id).result
  assert.equal(reply(first.id).status, 'applied')
  console.log('batch read, later read', reply(peek.id).hp, (await observe(game)).hp)
  assert.equal(reply(edit.id).error.code, 'live.stale')
  assert.equal((await observe(game)).hp, 90)
  assert.deepEqual((await send(hit(1))).result, reply(first.id))
  assert.equal((await send(hit(1, 4))).error.data.code, 'live.conflict')
  assert.equal((await observe(game)).nextSequence, 3)
  await send(hit(3))
  const receipt = await send(req('query', game, { receipt: changeId(1) }))
  assert.equal(receipt.result.status, 'expired')
  assert.equal((await send(hit(1))).result.status, 'expired')
  assert.equal((await observe(game)).hp, 80)
  const raw = createLiveGame('training')
  t.after(() => raw.close())
  for (let i = 0; i < 2; i++) await raw.execute(first.params)
  assert.equal(raw.observe().hp, 80)
})

test('08 | widget input, source revisions and exported state', async (t) => {
  const { send, register, req, observe } = live(t)
  const owner = createLiveUI()
  const w = register(owner)
  const proposal = {
    scope: 'definition',
    path: ['body', 'children', 'comparison', 'inputs', 'b'],
    before: ui.input('current'),
    after: ui.input('selected'),
  }
  const change = (n, b, data) => req('apply', w, { changeId: changeId(n), baseRevision: b, ...data })
  const record = (o) => [o.revision, o.inputVersion, o.meters.at(-1)]
  const state = async () => record(await observe(w))
  const bad = await send(change(1, 0, { proposal: [proposal, proposal] }))
  assert.equal(bad.result.error.code, 'live.invalid')
  assert.deepEqual(await state(), [0, 0, 10])
  await send(change(2, 0, { proposal }))
  assert.deepEqual(await state(), [1, 1, 40])
  const pack = () => encodeLiveSource(owner, { format: 'ui.package' }).text
  const saved = pack()
  await send(
    req('execute', w, {
      changeId: changeId(3),
      operation: { kind: 'input', id: 'selected', value: 60 },
    }),
  )
  assert.deepEqual(await state(), [1, 2, 60])
  assert.ok(saved === pack())
  await send(change(4, 1, { history: 'undo' }))
  assert.deepEqual(await state(), [2, 3, 10])
  await send(change(5, 2, { history: 'redo' }))
  assert.deepEqual(await state(), [3, 4, 60])
  const reopened = createLiveUI('paired', JSON.parse(pack()))
  t.after(() => reopened.close())
  assert.deepEqual(record(reopened.observe()), [0, 0, 40])
})

test('09 | cold prefixes with all 18 functions already present', () => {
  // Reference counts from the EMBER command log. No updates are submitted to a running document.
  const expected = [4, 8, 16, 23, 30, 37, 45, 52, 58, 65, 72, 75, 81, 86, 90, 99, 108, 112]
  const full = motorcycleProject('finish')
  const root = JSON.parse(full.files[0].text)
  assert.equal(root.groups.flatMap((g) => g.sites).length, 19)
  for (const [i, count] of expected.entries()) {
    const copy = structuredClone(full)
    copy.files[0].text = JSON.stringify({ ...root, groups: root.groups.slice(0, i + 1) }, null, 2)
    const source = read(readModelProjectSync(copy))
    assert.equal(Object.keys(source.modules['parts.json'].functions).length, 18)
    const doc = read(
      openModelProject(read(compileModelProject(source)), { scope: { id: 'cold', generation: i + 1 } }),
    )
    try {
      assert.equal(doc.read().model.artifact.instances.length, count)
    } finally {
      doc.dispose()
    }
  }
})
