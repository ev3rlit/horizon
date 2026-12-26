import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { frequency, rows } from '../packages/engine/src/composition/index.ts'
import { compile, inputs, math, collection, field } from '../packages/engine/src/operation/index.ts'
import { compileExecution } from '../packages/engine/src/execution/index.ts'
import {
  openExecutionWorld,
  bindWorldOperation,
  type WorldCommit,
} from '../packages/engine/src/worlds/index.ts'
import { issue, type Result } from '../packages/engine/src/result.ts'

function get<T>(r: Result<T>) {
  if (!r.ok) throw Error(r.error.code)
  return r.value
}
const plan = () =>
  get(
    compileExecution(
      {
        version: 1,
        sources: {},
        maps: {},
        root: {
          kind: 'group',
          id: 'match',
          pause: 'inherit',
          inputs: {},
          outputs: {},
          children: [
            { kind: 'unit', id: 'move', work: 'move', when: frequency(120), clock: 'sim', reads: {} },
          ],
        },
      },
      {
        contracts: { value: 'value' },
        work: {
          move: { executor: 'cpu', writes: ['x'], effects: [], inputs: {}, outputs: { x: 'value' } },
        },
      },
    ),
  )
const base = {
  scope: { id: 'arena', generation: 1 },
  state: { x: 0 },
  schema: z.strictObject({ x: z.int() }),
  work: { move: ({ x }: { x: number }) => ({ state: { x: x + 1 }, outputs: ['x'] }) },
}
test('a world owns each instant once, even if a subscriber throws or a receipt repeats', () => {
  const w = get(openExecutionWorld(plan(), base))
  const seen: number[] = []
  w.subscribe(() => {
    throw Error('observer')
  })
  w.subscribe((c) => seen.push(c.state.x))
  const q = { clock: 'sim', seq: 1, through: 100000, maxTurns: 1 }
  const first = get(w.advance(q))
  assert.equal(first.notices[0].receipt.status, 'committed')
  assert.equal(first.waiting[0].reason, 'budget')
  assert.equal(w.read().state.x, 1)
  get(w.advance({ ...q, maxTurns: 20 }))
  assert.equal(get(w.advance(q)).notices.length, 0)
  assert.deepEqual(
    seen,
    Array.from({ length: 12 }, (_, i) => i + 1),
  )
  const snap = JSON.parse(JSON.stringify(get(w.snapshot())))
  assert.equal(openExecutionWorld(plan(), base, snap).ok, false)
  const other = get(openExecutionWorld(plan(), { ...base, scope: { id: 'arena', generation: 2 } }, snap))
  get(other.advance({ clock: 'sim', seq: 2, through: 125000 }))
  assert.equal(other.read().state.x, 15)
  assert.equal(w.read().state.x, 12)
  w.dispose()
  other.dispose()
})
test('discard incomplete turns, refuse unversioned external state', () => {
  const w = get(
    openExecutionWorld(plan(), {
      ...base,
      schema: undefined,
      work: {
        move: () => {
          throw issue('example.failed')
        },
      },
    }),
  )
  const r = get(w.advance({ clock: 'sim', seq: 1, through: 8333 }))
  assert.equal(r.notices[0].receipt.status, 'failed')
  assert.equal(w.read().state.x, 0)
  assert.equal(w.read().tick, 0)
  const saved = w.snapshot()
  assert.ok(!saved.ok && saved.error.code === 'world.unsupported')
  w.dispose()
})
test('parsed records detach author state, including transforms, shared children and retained roots', () => {
  const author = { x: 7 }
  const flat = get(
    openExecutionWorld(plan(), { ...base, state: author, work: { move: () => ({ state: author }) } }),
  )
  const initial = flat.read()
  author.x = 9
  assert.equal(initial.state.x, 7)
  assert.ok(Object.isFrozen(initial.state))
  get(flat.advance({ clock: 'sim', seq: 1, through: 8333 }))
  author.x = 11
  assert.equal(flat.read().state.x, 9)
  assert.ok(!Object.isFrozen(author))
  flat.dispose()
  const child = { x: 1 }
  const nested = get(
    openExecutionWorld(plan(), {
      ...base,
      schema: z.strictObject({ a: z.unknown(), b: z.unknown() }),
      state: { a: child, b: child },
      work: { move: (s) => ({ state: s }) },
    }),
  )
  const copy = nested.read().state
  assert.notEqual(copy.a, child)
  assert.equal(copy.a, copy.b)
  assert.ok(Object.isFrozen(copy.a))
  child.x = 2
  assert.deepEqual(copy.a, { x: 1 })
  nested.dispose()
  const retained = { x: 19 }
  const custom = get(
    openExecutionWorld(plan(), { ...base, schema: base.schema.overwrite(() => retained) }),
  )
  retained.x = 22
  assert.equal(custom.read().state.x, 19)
  assert.equal(Object.isFrozen(retained), false)
  custom.dispose()
})

test('saving and restoring cannot silently rewrite the committed state', () => {
  const schema = z.strictObject({ x: z.int().transform((x) => x + 1) })
  const w = get(openExecutionWorld(plan(), { ...base, schema }))
  assert.equal(w.read().state.x, 1)
  const rejected = w.snapshot()
  assert.equal(!rejected.ok && rejected.error.code, 'world.unsupported')
  const stable = get(openExecutionWorld(plan(), base))
  const saved = get(stable.snapshot())
  const changed = { ...base, schema, scope: { ...base.scope, generation: 2 } }
  const restored = openExecutionWorld(plan(), changed, saved)
  assert.equal(!restored.ok && restored.error.code, 'world.unsupported')
  w.dispose()
  stable.dispose()
})
test('a malformed work binding or invalid state cannot commit', () => {
  assert.equal(openExecutionWorld(plan(), { ...base, work: {} }).ok, false)
  const w = get(openExecutionWorld(plan(), { ...base, work: { move: () => ({ state: { x: 0.5 } }) } }))
  assert.equal(
    get(w.advance({ clock: 'sim', seq: 1, through: 8333 })).notices[0].receipt.status,
    'failed',
  )
  assert.equal(w.read().tick, 0)
  w.dispose()
})
function commit(tick: number, x: number): WorldCommit<{ x: number }> {
  return { scope: base.scope, tick, at: tick * 1000, state: { x }, stopped: false, outputs: [] }
}
test('world operations open once, retain a good commit after a failed refresh and reject stale owners', () => {
  const schema = { x: z.number() }
  const root = get(compile(math.squareRoot(inputs(schema).x), { inputs: schema }))
  const op = bindWorldOperation(base.scope, root, (current: () => WorldCommit<{ x: number }>) => ({
    inputs: { x: () => current().state.x },
  }))
  for (let i = 0; i < 2; i++) assert.equal(get(op.read(commit(1, 4))), 2)
  assert.equal(op.inspect()?.evaluations, 1)
  assert.equal(op.read(commit(2, -1)).ok, false)
  assert.equal(get(op.read(commit(1, 4))), 2)
  assert.equal(get(op.read(commit(3, 9))), 3)
  assert.equal(op.read(commit(3, 4)).ok, false)
  assert.equal(op.read(commit(1, 4)).ok, false)
  assert.equal(op.read({ ...commit(4, 9), scope: { ...base.scope, generation: 2 } }).ok, false)
  op.dispose()
  assert.equal(op.read(commit(4, 9)).ok, false)
})
test('a tracked projection requires the matching revision, including equal totals', () => {
  const schema = { ships: z.array(z.object({ id: z.string(), hp: z.number() })) }
  const plan = get(
    compile(collection.sum(inputs(schema).ships, field<number>('hp')), { inputs: schema }),
  )
  const table = rows.track([
    { id: 'a', hp: 4 },
    { id: 'b', hp: 9 },
  ])
  const op = bindWorldOperation(
    base.scope,
    plan,
    () => ({ inputs: { ships: table } }),
    (c) => c.tick,
  )
  assert.equal(get(op.read(commit(0, 0))), 13)
  assert.equal(op.read(commit(1, 1)).ok, false)
  table.commit([
    { id: 'a', patch: { hp: 5 } },
    { id: 'b', patch: { hp: 8 } },
  ])
  assert.equal(get(op.read(commit(1, 1))), 13)
  table.commit([{ id: 'b', patch: { hp: 11 } }])
  assert.equal(get(op.read(commit(1, 1))), 13)
  assert.equal(get(op.read(commit(2, 2))), 16)
  assert.equal(op.inspect()?.evaluations, 0)
  op.dispose()
})
