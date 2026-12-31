// Run from the lighting checkout with the representation checkout's tsconfig.
// TSX_TSCONFIG_PATH="$PWD/.worktrees/virtualized-representation-03/tsconfig.json" node --import tsx docs/features/virtualized-gi/v1/evidence/01/representation.mjs
import assert from 'node:assert/strict'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'

const refused = {}
const rejected = (label, reason) => (error) => {
  assert.equal(error.data?.code, 'render.' + reason)
  refused[label] = error.data.code
  return true
}
const sources = {
  stone: { provides: ['mesh'] },
  mist: { provides: ['density'] },
  ray: { provides: ['ray'] },
}
const program = representation.compile(
  {
    version: 1,
    subject: 'receiver',
    offers: [
      { id: 'brick', use: 'mesh.brick@1', from: 'stone', options: { size: 8 } },
      { id: 'wall', use: 'mesh.intersect@1', from: ['brick', 'ray'], options: {} },
      { id: 'fog', use: 'voxel.integrate@1', from: ['mist', 'ray'], options: { maxM: 2 } },
      { id: 'haze', use: 'voxel.display@1', from: 'mist', options: { radiance: [1, 1, 1] } },
    ],
    demands: [
      { id: 'anchor', requires: ['surfaceHit', 'face'], maxLagTicks: 0 },
      { id: 'through', requires: ['transmission'], maxLagTicks: 0 },
      { id: 'display', requires: ['display', 'transfer'], maxLagTicks: 0 },
    ],
  },
  sources,
  representation.standard,
)
assert.equal(
  representation.compile(JSON.stringify(program.source), sources, representation.standard).hash,
  program.hash,
)
const offers = program.offers.slice(1, 3)
const match = program.source.demands
  .slice(0, 2)
  .map((demand) =>
    offers.map((offer) => observation.match(representation.requirement(demand), offer.supply).ok),
  )
assert.deepEqual(match, [
  [true, false],
  [false, true],
])
const affected = program.affected(['stone'])
assert.deepEqual(affected, ['brick', 'wall'])
const parent = [{ id: 'coarse', parts: [0, 1], value: 1 }]
const refine = (ready, last) =>
  representation.replace([0, 1], parent, [
    {
      remove: ['coarse'],
      ready,
      boundaries: true,
      materials: true,
      add: [
        { id: 'first', parts: [0], value: 2 },
        { id: 'last', parts: [last], value: 3 },
      ],
    },
  ])
assert.deepEqual(refine(false, 1).parts, parent)
assert.equal(refine(true, 1).parts.length, 2)
assert.throws(() => refine(true, 0), rejected('overlappingFaces', 'representationOwnership'))
const face = offers[0].supply
assert.throws(
  () => representation.augment(face, face, ['face']),
  rejected('duplicateWriter', 'representationWriter'),
)

// One triangle at z=0, seen through a 2 m column with extinction ln(2) per metre.
const pages = {
  stone: await representation.archive.pack({
    kind: 'mesh',
    value: {
      id: 'surface',
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint32Array([0, 1, 2]),
    },
  }),
  mist: await representation.archive.pack({
    kind: 'voxel',
    value: representation.voxel.block({
      origin: [0, 0, 0],
      size: [1, 1, 2],
      cellM: 1,
      density: [Math.LN2, Math.LN2],
    }),
  }),
}
const grant = observation.authorize({
  id: 'reader',
  scope: 'scene',
  generation: 1,
  fields: Object.keys(sources),
  span: [0, 10],
})
function pin(at) {
  const p = observation.pin(
    {
      source: 'live',
      scope: 'scene',
      generation: 1,
      revision: at,
      at,
      committedThrough: at,
      values: {
        stone: pages.stone.entry,
        mist: pages.mist.entry,
        ray: { origin: [0.25, 0.25, 2], direction: [0, 0, -1] },
      },
    },
    grant,
  )
  assert(p.ok)
  return p.value
}
const read = pin(1)
const route = (id, demand) => ({ id, demand, routes: offers.map(({ id: offer }) => ({ offer })) })
const eyes = [route('left', 'anchor'), route('right', 'anchor')]
const gi = [route('optical', 'through')]
// Host-only probe. No draw submission, GPU allocation or measured byte budget.
const budget = { deviceBytes: 0 }
const fetches = []
function stream(wait = Promise.resolve(), started = () => {}) {
  return representation.stream(
    program,
    read,
    {
      stone: { deviceBytes: 0, decodedBytes: 4096 },
      mist: { deviceBytes: 0, decodedBytes: 4096 },
    },
    async (field) => {
      fetches.push(field)
      started()
      await wait
      return pages[field].data
    },
  )
}
const view = stream()
const first = view.query(0, eyes, budget)
assert.equal(first.decision.status, 'waiting')
assert.deepEqual(
  first.decision.needs.map((n) => n.users),
  [['left', 'right']],
)
await view.load(first.decision)
assert.equal(view.stats().staged, 1)
assert.throws(() => first.value('left'), rejected('earlyRead', 'notReady'))
const visible = view.query(1, eyes, budget)
assert.deepEqual(fetches, ['stone'])
const hit = visible.value('left')
assert.deepEqual(visible.value('right'), hit)
assert.equal(hit.face, 0)
assert.equal(hit.distance, 2)

// One atomic set waits for all three consumers. The prior result remains available.
const joint = view.query(2, [...eyes, ...gi], budget)
assert.equal(joint.decision.current, null)
assert.equal(joint.decision.status, 'waiting')
assert.deepEqual(
  joint.decision.needs.map((x) => x.page.id),
  ['mist'],
)
assert.equal(visible.valid(), true)

// Two decisions on one stream are not independent. keep() retains only the latest set.
const onlyGI = view.query(3, gi, budget)
assert.equal(onlyGI.decision.status, 'waiting')
const retainedAfterSplit = visible.valid()
assert.equal(retainedAfterSplit, false)
assert.throws(() => visible.value('left'), rejected('expiredAnchor', 'staleInput'))
await assert.rejects(view.load(joint.decision), rejected('supersededPlan', 'notReady'))
await view.load(onlyGI.decision)
const optical = view.query(4, gi, budget)
const transmission = optical.value('optical').transmission
assert(Math.abs(transmission - 0.25) < 1e-7)
const again = view.query(5, [...eyes, ...gi], budget)
assert.deepEqual(
  again.decision.needs.map((n) => n.page.id),
  ['stone'],
)
await view.load(again.decision)
const all = view.query(6, [...eyes, ...gi], budget)
assert.equal(all.decision.status, 'ready')
assert.deepEqual(all.value('left'), hit)
assert.equal(all.value('optical').transmission, transmission)
assert.deepEqual(fetches, ['stone', 'mist'])

// Separate stream lifetime, same authority. A superseded arrival cannot become ready.
const pending = Promise.withResolvers()
const started = Promise.withResolvers()
const late = stream(pending.promise, started.resolve)
const task = late.load(late.query(0, gi, budget).decision)
await started.promise
assert.equal(late.stats().pending, 1)
late.replace(pin(2))
pending.resolve()
await assert.rejects(task, rejected('lateArrival', 'farOwnership'))
const lateStaged = late.stats().staged
assert.equal(lateStaged, 0)
assert.equal(all.valid(), true)

// Repeat with a display selection before any draw submission. The other query drops its mist page.
const display = view.prepare([{ id: 'scene', demand: 'display', routes: [{ offer: 'haze' }] }], budget, {
  seq: 7,
  deviceGeneration: 1,
})
assert.equal(display.selection.value('scene').volume.block.density.length, 2)
const afterDisplay = view.query(8, eyes, budget)
assert.equal(afterDisplay.decision.status, 'waiting')
assert.throws(() => display.selection.value('scene'), rejected('expiredDisplay', 'staleInput'))
await view.load(afterDisplay.decision)
const refreshed = view.query(9, eyes, budget)
assert.deepEqual(refreshed.value('left'), hit)
grant.revoke()
const validAfterRevoke = refreshed.valid()
assert.equal(validAfterRevoke, false)
assert.throws(() => refreshed.value('left'), rejected('revoked', 'staleInput'))
view.close()
late.close()
console.log(
  JSON.stringify(
    {
      kind: 'host-queries',
      program: program.hash,
      revision: read.revision,
      match,
      affected,
      sharedPageUsers: first.decision.needs[0].users,
      hit,
      transmission,
      jointWhileMissing: joint.decision.status,
      retainedAfterSplit,
      neededAgain: again.decision.needs[0].page.id,
      recovered: all.decision.current.choices,
      lateStaged,
      refused,
      validAfterRevoke,
    },
    null,
    2,
  ),
)
