// Finite counterexamples for the design. No GPU commands or production scheduler.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const {
  hosts,
  apis,
  common,
  cells,
  ticket,
  memory: m,
  budget: b,
} = JSON.parse(readFileSync(new URL('cases.json', import.meta.url)))
for (const host of hosts)
  for (const api of apis) {
    const select = (support) =>
      api.requires.every((k) => support.includes(k)) ? api.producer : 'base+unsupported'
    assert.equal(select(api.requires), api.producer)
    for (const k of api.requires)
      assert.equal(select(api.requires.filter((x) => x !== k)), 'base+unsupported')
    // One view opens, detaches, attaches again and reopens in a new session.
    let session = 0,
      readers = 0
    const trace = common.map((op) => {
      if (op === 'open' || op === 'reopen') session++
      if (['open', 'hybrid', 'reopen'].includes(op)) readers++
      if (['close', 'raster'].includes(op)) readers--
      return [session, readers]
    })
    assert.deepEqual(
      trace,
      [
        [1, 1],
        [1, 1],
        [1, 1],
        [1, 1],
        [1, 0],
        [1, 1],
        [1, 0],
        [2, 1],
      ],
      host + '/' + api.name,
    )
  }
for (const [pos, address] of cells.positions) {
  assert.equal(Math.floor(pos / cells.spacing), address)
  assert.equal(Math.floor((pos - 32 + 32) / cells.spacing), address)
}
const wants = cells.views.flat()
assert.deepEqual(
  [
    wants.length,
    new Set(wants).size,
    new Set([1, 2].flatMap((w) => wants.map((x) => [w, x].join('/')))).size,
  ],
  [4, 3, 6],
)
function closure(seed) {
  const set = new Set(seed)
  for (const key of set) for (const next of cells.readers[key]) set.add(next)
  return [...set]
}
for (const [op, dist, lights, units, mesh, pipeline, expected] of cells.events) {
  const lit = closure(lights),
    unit = closure(units)
  assert.deepEqual(
    [dist.length, lit.length, unit.length, new Set([...lit, ...unit]).size, mesh, pipeline],
    expected,
    op,
  )
}
const complete = [0, 1, 2, 3, 4, 5].map((face) => ({ face, ...ticket }))
// Validate a completed packet at the next boundary. No "last face wins".
function verdict({
  current = ticket,
  faces = complete,
  done = true,
  boundary = true,
  attached = true,
  cancelled = false,
  published = false,
} = {}) {
  if (cancelled || !attached) return 'cancel'
  if (published) return 'duplicate'
  const indices = faces.map((x) => x.face).sort((a, b) => a - b)
  if (indices.length !== 6 || indices.some((face, i) => face !== i)) return 'coverage'
  if (faces.some((x) => x.readBank === x.writeBank)) return 'alias'
  for (const k of Object.keys(ticket)) if (faces.some((f) => f[k] !== current[k])) return 'stale.' + k
  return done && boundary ? 'publish' : 'wait'
}
assert.equal(verdict({ faces: [...complete].reverse() }), 'publish')
for (const key of Object.keys(ticket)) {
  const current = { ...ticket, [key]: key === 'cell' ? 'X' : ticket[key] + 1 }
  assert.equal(verdict({ current }), 'stale.' + key)
}
const sun = { ...ticket, dependency: 9 }
assert.equal(
  verdict({ current: sun, faces: complete.map((f) => (f.face < 3 ? f : { ...f, ...sun })) }),
  'stale.dependency',
)
for (const [event, reason] of [
  [{ cancelled: true }, 'cancel'],
  [{ attached: false }, 'cancel'],
  [{ published: true }, 'duplicate'],
  [{ done: false }, 'wait'],
  [{ boundary: false }, 'wait'],
  [{ faces: complete.slice(1) }, 'coverage'],
  [{ faces: [...complete.slice(0, 5), complete[3]] }, 'coverage'],
  [{ faces: complete.map((x) => ({ ...x, writeBank: x.readBank })) }, 'alias'],
  // A -> B -> A. The committed A can be pinned again, the old ticket cannot.
  [{ current: { ...ticket, request: 12 } }, 'stale.request'],
])
  assert.equal(verdict(event), reason)
const pins = new Set(['view1', 'view2', 'gpuRead', 'gpuWrite'])
for (const id of ['view1', 'view2', 'gpuWrite', 'gpuRead']) {
  assert.ok(pins.delete(id))
  assert.equal(pins.size === 0, id === 'gpuRead')
}
const cellsBytes =
  m.side ** 3 * m.levels * ((m.lobes * m.sh + m.axes * m.momentSide ** 2) * m.texel + m.meta)
const boxes = m.boxes * m.axes * m.lobes * m.texel * m.mips.reduce((sum, s) => sum + s * s, 0)
const total = m.banks * (cellsBytes + boxes) + m.staging + m.maps + m.host
assert.deepEqual([total, 2 * total], m.bytes)
assert.ok(2 * total <= m.limit && 3 * total > m.limit)
function allowance(main, queue, timer) {
  const left = Math.max(0, Math.min(b.refresh, b.main + b.refresh - main))
  if (queue >= b.backlog) return 0
  return Math.min(timer ? Infinity : 1, Math.floor(left / b.perJob))
}
for (const [main, queue, timer, n] of b.admission) assert.equal(allowance(main, queue, timer), n)
const pending = [
  { id: 'old', at: 0 },
  { id: 'second', at: 60 },
]
const overdue = (t) => pending.filter((x) => t - x.at >= b.age).map((x) => x.id)
assert.deepEqual(overdue(499), [])
assert.deepEqual(overdue(500), ['old'])
assert.equal(pending.splice(0, allowance(15, 0, true)).length, 0)
assert.deepEqual(
  pending.splice(0, allowance(10, 0, false)).map((x) => x.id),
  ['old'],
)
assert.deepEqual(
  pending.splice(0, allowance(10, 0, true)).map((x) => x.id),
  ['second'],
)
assert.deepEqual(overdue(650), [])
console.log(
  'H2/H5/H6/H7 design vectors: 4 host/API profiles,',
  cells.events.length,
  'edits, stale packets, last reader, overload and memory checked.',
  m.bytes,
  'bytes',
)
