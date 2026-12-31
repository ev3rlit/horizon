// Public representation, observation and lighting APIs from the same source root.
// Check selection lifetime and host sequencing without submitting any device work.
import assert from 'node:assert/strict'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'
import * as lighting from '@everlight/rendering/lighting'

const world = {
  surface: await representation.archive.pack({
    kind: 'mesh',
    value: {
      id: 'sample',
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint32Array([0, 1, 2]),
    },
  }),
  volume: await representation.archive.pack({
    kind: 'voxel',
    value: representation.voxel.block({
      origin: [0, 0, 0],
      size: [1, 1, 2],
      cellM: 1,
      density: [Math.LN2, Math.LN2],
    }),
  }),
}
const fields = {
  surface: { provides: ['mesh'] },
  volume: { provides: ['density'] },
  ray: { provides: ['ray'] },
}
const doc = {
  version: 1,
  subject: 'measurement',
  offers: [
    { id: 'visible', use: 'voxel.display@1', from: 'volume', options: { radiance: [1, 1, 1] } },
    { id: 'brick', use: 'mesh.brick@1', from: 'surface', options: { size: 8 } },
    { id: 'wall', use: 'mesh.intersect@1', from: ['brick', 'ray'], options: {} },
    { id: 'through', use: 'voxel.integrate@1', from: ['volume', 'ray'], options: { maxM: 2 } },
  ],
  demands: [
    { id: 'main', requires: ['display', 'transfer'], maxLagTicks: 0 },
    { id: 'anchor', requires: ['surfaceHit', 'face'], maxLagTicks: 0 },
    { id: 'transmission', requires: ['transmission'], maxLagTicks: 0 },
  ],
}
const program = representation.compile(doc, fields, representation.standard)
assert.deepEqual(program.affected(['surface']), ['brick', 'wall'])
const grant = observation.authorize({
  id: 'test',
  scope: 'world',
  generation: 1,
  fields: Object.keys(fields),
  span: [0, 9],
})
const pinned = observation.pin(
  {
    source: 'live',
    scope: 'world',
    generation: 1,
    revision: 4,
    at: 2,
    committedThrough: 2,
    producerClock: 'simulation',
    originRevision: 3,
    frameOfReference: 'metres',
    values: {
      surface: world.surface.entry,
      volume: world.volume.entry,
      ray: { origin: [0.25, 0.25, 2], direction: [0, 0, -1] },
    },
  },
  grant,
)
assert(pinned.ok)
const read = pinned.value
const version = representation.version(read)
const budget = { deviceBytes: 0, hostBytes: 65536, searchLimit: 256, automatic: false }
const main = [{ id: 'camera', demand: 'main', routes: [{ offer: 'visible' }] }]
const eyes = ['left', 'right'].map((id) => ({
  id,
  demand: 'anchor',
  routes: [{ offer: 'through' }, { offer: 'wall' }],
}))
const plan = representation.plan(program, read, eyes, budget)
assert.deepEqual(
  plan.current.choices,
  eyes.map(({ id: consumer }) => ({ consumer, offer: 'wall' })),
)
for (const bad of [{ revision: 3 }, { origin: 4 }, { generation: 2 }, { frame: 'other' }, { at: 1 }]) {
  const decision = representation.plan(
    program,
    read,
    [{ id: 'left', demand: 'anchor', routes: [{ offer: 'wall', version: { ...version, ...bad } }] }],
    budget,
  )
  assert.equal(decision.status, 'unsatisfied')
  assert.deepEqual(decision.rejected[0].reasons, ['revision'])
}
const condition = { frame: 'metres', cut: 'cut1' }
const proof = (value, kind = 'bound') => ({ proof: kind, value })
const face = representation.augment(
  { provides: ['face', 'surfaceHit'], conditions: condition },
  {
    provides: ['normal', 'material'],
    conditions: condition,
    bounds: { errorM: proof(0.005) },
  },
  ['normal', 'material'],
)
const precise = {
  requires: ['surfaceHit', 'face', 'normal', 'material'],
  conditions: condition,
  max: { errorM: 0.005 },
  maxLagTicks: 0,
}
assert(observation.match(precise, face).ok)
for (const [patch, lag, reason] of [
  [{ bounds: {} }, 0, 'unknown'],
  [{ bounds: { errorM: proof(0.006) } }, 0, 'limit'],
  [{ bounds: { errorM: proof(0, 'estimate') } }, 0, 'estimate'],
  [{ conditions: { ...condition, cut: 'cut2' } }, 0, 'condition'],
  [{}, 1, 'stale'],
  [{ provides: ['surfaceHit', 'normal', 'material'], lost: ['face'] }, 0, 'lost'],
])
  assert.deepEqual(
    observation.match(precise, { ...face, ...patch }, lag).reasons.map((x) => x.kind),
    [reason],
  )
const is = (code) => (e) => e.data?.code === 'render.' + code
assert.throws(() => representation.augment(face, face, ['normal']), is('representationWriter'))
assert.throws(
  () => representation.augment(face, { provides: ['extra'], conditions: { frame: 'cm' } }, ['extra']),
  is('representationConditions'),
)
const root = [{ id: 'coarse', parts: [0, 1], value: 0 }]
const rewrite = (change = {}) =>
  representation.replace([0, 1], root, [
    {
      remove: ['coarse'],
      ready: true,
      boundaries: true,
      materials: true,
      add: [
        { id: 'a', parts: [0], value: 1 },
        { id: 'b', parts: [1], value: 2 },
      ],
      ...change,
    },
  ])
assert.deepEqual(
  rewrite().parts.flatMap((p) => p.parts),
  [0, 1],
)
for (const key of ['ready', 'boundaries', 'materials']) {
  const r = rewrite({ [key]: false })
  assert.deepEqual(r.parts, root)
  assert.deepEqual(r.deferred, ['a', 'b'])
}
for (const parts of [[[0]], [[0], [0, 1]], [[0], [2]]]) {
  assert.throws(
    () => rewrite({ add: parts.map((p, i) => ({ id: 'p' + i, parts: p, value: i })) }),
    is('representationOwnership'),
  )
}

// 01 lost a prepared selection on a second decision on the same stream.
// Here both timelines pin the same observation. A delayed optional read cannot replace the display decision.
const sizes = Object.fromEntries(
  Object.keys(world).map((k) => [k, { deviceBytes: 0, decodedBytes: 4096 }]),
)
const release = Promise.withResolvers(),
  entered = Promise.withResolvers()
let loads = 0
const display = representation.stream(program, read, sizes, async (k) => world[k].data)
const gi = representation.stream(program, read, sizes, async (k) => {
  loads++
  entered.resolve()
  await release.promise
  return world[k].data
})
const visible = () => selection.value('camera').volume.block.density.length
await display.load(display.query(0, main, budget).decision)
const { selection } = display.prepare(main, budget, { seq: 1, deviceGeneration: 1 })
assert.equal(visible(), 2)
const first = gi.query(1, eyes, budget)
assert.equal(first.decision.current, null)
assert.equal(first.decision.status, 'waiting')
assert.deepEqual(
  first.decision.needs.map((n) => n.users),
  [['left', 'right']],
)
const pending = gi.load(first.decision)
await entered.promise
assert.equal(visible(), 2)
assert.throws(() => first.value('left'), is('notReady'))
release.resolve()
await pending
assert.equal(gi.stats().staged, 1)
assert.throws(() => first.value('right'), is('notReady'))
const current = gi.query(2, eyes, budget)
assert.equal(loads, 1)
assert.deepEqual(current.value('left'), current.value('right'))
assert.equal(current.value('left').face, 0)
assert.equal(current.value('left').distance, 2)
assert.equal(visible(), 2)
// This is host glue for the fixture. Neither public module cancels the other automatically.
const cache = lighting.cache({ capacity: 16 })
const readers = new Map([['wall', ['wall/0']]])
const cells = program.affected(['surface']).flatMap((offer) => readers.get(offer) ?? [])
const edit = lighting.impact(['wall/0', 'other'], [{ kind: 'geometry', cells }])
assert.deepEqual(edit.distance, ['wall/0'])
for (const { id } of eyes) cache.demand(id, cells, 2)
const ticket = cache.request('wall/0')
assert(ticket)
assert.equal(cache.stats().demanded, 1)
for (let i = 0; i < 6; i++) assert(cache.face(ticket, i))
assert(cache.complete(ticket, current.value('left')))
gi.close()
assert.throws(() => current.value('left'), is('staleInput'))
assert(cache.cancel(ticket))
assert.deepEqual(cache.commit(3), [])
assert.equal(visible(), 2)
grant.revoke()
assert.throws(visible, is('staleInput'))
assert.throws(() => representation.plan(program, read, eyes, budget), is('authority'))
display.close()
read.release()
console.log(
  'P0/P2/P5: version, bounds, disjoint ownership, independent display and pending GI, two readers and revocation checked.',
)
