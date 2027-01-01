import test from 'node:test'
import assert from 'node:assert/strict'
import * as composition from 'everlight-engine/composition'
import * as observation from 'everlight-engine/observation'
import { take, fails } from './transfer-fixture.js'

const stamp = { scope: 'harbor', generation: 4, at: 0, revision: 0 }
const grant = (scope = 'harbor', generation = 4) =>
  observation.authorize({
    scope,
    generation,
    id: 'reader',
    fields: ['state'],
    span: [0, 20],
  })
const query = (p: observation.Projection): observation.ObservationQuery => ({
  source: 'live',
  scope: p.scope,
  generation: p.generation,
  at: p.at,
  revision: p.revision,
  committedThrough: p.at,
  originRevision: p.originRevision,
  values: { state: p },
})
const pin = (p: observation.Projection, permit = grant(p.scope, p.generation)) =>
  take(observation.pin(query(p), permit))
const diff = (a: observation.Observation | undefined, b: observation.Observation) =>
  take(observation.changes(a, b, 'state'))

test('04C Entity pages keep identity across edits, replace recycled handles and detach only at the owner', () => {
  const key = (h: composition.EntityHandle) => JSON.stringify([h.id, h.generation])
  const old = key({ id: 'boat', generation: 1 }),
    next = key({ id: 'boat', generation: 2 })
  const payload = { position: [1, 2, 3], health: 9 }
  const root = take(observation.revise({ ...stamp, write: { [old]: payload, wind: { x: 1 }, tide: 2 } }))
  payload.position.fill(-1)
  const a = pin(root),
    second = pin(root)
  const state = take(observation.page(a, 'state', old)) as typeof payload
  assert.deepEqual(state.position, [1, 2, 3])
  assert.ok(Object.isFrozen(state.position))
  assert.equal(state, take(observation.page(second, 'state', old)))
  assert.equal(Object.hasOwn(a.values.state as object, 'position'), false)
  assert.deepEqual(diff(a, second), { full: false, keys: [] })
  const updated = take(
    observation.revise({
      ...stamp,
      previous: root,
      revision: 1,
      at: 2,
      write: {
        [next]: { health: 10 },
        wind: { x: 1 },
        tide: 3,
      },
      remove: [old],
    }),
  )
  const b = pin(updated)
  assert.deepEqual(diff(a, b), { full: false, keys: [old, next, 'tide'].sort() })
  assert.equal(take(observation.page(a, 'state', 'wind')), take(observation.page(b, 'state', 'wind')))
  assert.equal(take(observation.page(a, 'state', old)), state)
  fails(observation.page(b, 'state', old), 'cine.missing')
  assert.deepEqual(take(observation.page(b, 'state', next)), { health: 10 })
  assert.deepEqual(diff(undefined, b), { full: true, keys: [next, 'tide', 'wind'].sort() })
  a.release()
  fails(observation.page(a, 'state', old), 'cine.authority')
  fails(observation.changes(a, b, 'state'), 'cine.authority')
  assert.equal(take(observation.page(second, 'state', old)), state)
  second.release()
  b.release()
})

test('04C Collection uses the committed ChangeSource batch, including row order and type-stable IDs', () => {
  const table = composition.track([
    { id: 1, n: 1 },
    { id: '1', n: 2 },
    { id: 'keep', n: 3 },
  ])
  const rows = take(observation.rows(table, 'harbor', 4))
  const root = take(rows.current()),
    before = pin(root)
  const key = (id: string | number) => JSON.stringify(id)
  const row = (read: observation.Observation, id: string | number) =>
    take(observation.page(read, 'state', key(id))) as { row: unknown; order: number }
  assert.equal(row(before, 1).row, table.get(1))
  assert.notEqual(row(before, 1).row, row(before, '1').row)
  assert.throws(() => table.commit([{ id: 1, patch: { n: 8 } }, { remove: 'absent' }]))
  assert.equal(take(rows.current()), root)
  let seen = -1
  const off = table.subscribe(() => {
    seen = take(rows.current()).revision
  })
  table.commit([
    { remove: 1 },
    { insert: { id: 1, n: 1 } },
    { remove: '1' },
    { insert: { id: 'new', n: 8 } },
  ])
  assert.equal(seen, 1)
  const p = take(rows.current()),
    after = pin(p)
  assert.deepEqual(diff(before, after), { full: false, keys: [key(1), key('1'), key('new')].sort() })
  assert.equal(row(before, 'keep'), row(after, 'keep'))
  assert.ok(row(after, 1).order > row(before, 1).order)
  assert.equal(row(after, 'new').row, table.get('new'))
  table.commit([{ id: 'keep', patch: { n: 3 } }])
  assert.equal(take(rows.current()), p)
  off()
  rows.release()
  fails(rows.current(), 'cine.authority')
  const again = take(observation.rows(table, 'harbor', 4))
  table.dispose()
  fails(again.current(), 'cine.authority')
  assert.deepEqual(row(before, '1').row, { id: '1', n: 2 })
  before.release()
  after.release()
  again.release()
})

test('04C a gap, another scope, origin shift, branch or fresh restoration requests a full authorized view', () => {
  const p = take(observation.revise({ ...stamp, write: { rock: 1, sand: 2 } }))
  const a = pin(p)
  const step = (previous: observation.Projection, n: number, originRevision = 0) =>
    take(
      observation.revise({
        ...stamp,
        at: previous.at + 1,
        revision: previous.revision + 1,
        originRevision,
        previous,
        write: { sand: n },
      }),
    )
  const child = step(p, 3)
  const b = pin(child)
  const c = pin(step(child, 4))
  const branch = pin(step(p, 9))
  const moved = pin(step(child, 5, 1))
  const restored = pin(take(observation.revise({ ...stamp, write: { rock: 1, sand: 2 } })))
  const other = pin(take(observation.revise({ ...stamp, scope: 'sea', write: { rock: 1, sand: 2 } })))
  const alternate = take(observation.pin({ ...query(child), producerClock: 'solver' }, grant()))
  for (const [old, read] of [
    [a, c],
    [b, branch],
    [b, moved],
    [restored, b],
    [other, b],
    [a, alternate],
  ])
    assert.deepEqual(diff(old, read), { full: true, keys: ['rock', 'sand'] })
  assert.equal(take(observation.page(branch, 'state', 'sand')), 9)
  assert.equal(take(observation.page(b, 'state', 'sand')), 3)
  for (const read of [a, b, c, branch, moved, restored, other, alternate]) read.release()
})

test('04C access, stale stamps and forged descriptors cannot acquire immutable pages', () => {
  const p = take(observation.revise({ ...stamp, write: { rock: 1 } }))
  const next = { ...stamp, previous: p, revision: 1, at: 1 }
  for (const edit of [
    { remove: ['none'] },
    { remove: ['rock', 'rock'] },
    { remove: ['rock'], write: { rock: 7 } },
    { at: -1 },
    { generation: 7 },
    { scope: 'sea' },
    { previous: { ...p } },
    { revision: 4 },
    { write: { rock: Infinity } },
  ])
    assert.equal(observation.revise({ ...next, ...edit }).ok, false)
  let calls = 0
  const accessor = Object.defineProperty({}, 'bad', {
    enumerable: true,
    get() {
      calls++
      return 1
    },
  })
  fails(observation.revise({ ...next, write: accessor }), 'cine.schema')
  fails(
    observation.revise(
      Object.defineProperty({ ...next }, 'write', {
        get() {
          calls++
          return {}
        },
      }),
    ),
    'cine.schema',
  )
  assert.equal(calls, 0)
  const g = grant()
  for (const value of [
    { at: 1, committedThrough: 1 },
    { revision: 1 },
    { originRevision: 1 },
    { generation: 5 },
    { scope: 'wrong' },
    { fields: ['private'] },
  ])
    assert.equal(observation.pin({ ...query(p), ...value }, g).ok, false)
  const real = pin(p, g)
  const forged = pin(Object.freeze({ ...p }), g)
  const descriptor = take(observation.pin({ ...query(p), values: real.values }, g))
  for (const fake of [forged, descriptor, { ...real }])
    fails(observation.page(fake, 'state', 'rock'), 'cine.authority')
  fails(observation.page(real, 'wrong', 'rock'), 'cine.authority')
  g.revoke()
  fails(observation.page(real, 'state', 'rock'), 'cine.authority')
  fails(observation.changes(undefined, real, 'state'), 'cine.authority')
  real.release()
  descriptor.release()
  forged.release()
})

test('04C high-cardinality keys survive bucket collisions and removals across retained versions', () => {
  const all = Object.fromEntries(Array.from({ length: 4096 }, (_, i) => ['key' + i, { value: i }]))
  const p = take(observation.revise({ ...stamp, write: all }))
  const keys = Object.keys(all).filter((_, i) => i % 3 === 0)
  const a = pin(p),
    b = pin(take(observation.revise({ ...stamp, at: 1, revision: 1, previous: p, remove: keys })))
  assert.deepEqual(diff(a, b).keys, keys.sort())
  assert.equal(diff(undefined, b).keys.length, 4096 - keys.length)
  for (let i = 0; i < 4096; i++) {
    assert.deepEqual(take(observation.page(a, 'state', 'key' + i)), { value: i })
    assert.equal(observation.page(b, 'state', 'key' + i).ok, i % 3 !== 0)
  }
  a.release()
  b.release()
})
