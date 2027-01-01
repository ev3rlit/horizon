// Run a copy outside the repository with the package archive installed locally.
import * as field from 'everlight-engine/field'
import * as operation from 'everlight-engine/operation'
import * as observation from 'everlight-engine/observation'
import * as composition from 'everlight-engine/composition'
import assert from 'node:assert/strict'
const take = (x) => {
  if (!x.ok) throw Error(JSON.stringify(x.error))
  return x.value
}
const domain = { space: 'Room', axes: 'xyz', unit: 'm', clock: 'game', boundary: 'reject' }
const value = {
  shape: 'scalar',
  quantity: 'extinction',
  unit: '1/m',
  support: 'point',
  band: 'visible',
  basis: 'linear',
}
const mist = field.define('mist', { owner: 'weather', domain, value })
const dust = field.define('dust', { owner: 'matter', domain, value })
const total = field.derive('total', 'add@1', [mist, dust], {})
const local = field.at(total, { x: 0.5, y: 0.5, z: 0.5 })
const compiled = take(
  field.compile(
    {
      fields: [mist, dust, total],
      outputs: { twice: operation.math.multiply(local, 2) },
      exchanges: [],
    },
    {},
  ),
)
const pin = take(
  observation.pin(
    {
      source: 'live',
      scope: 'a',
      generation: 1,
      revision: 1,
      at: 1,
      committedThrough: 1,
      frameOfReference: 'Room',
      values: { mist: 0.2, dust: 0.1 },
    },
    observation.authorize({
      id: 'valid',
      scope: 'a',
      generation: 1,
      fields: ['mist', 'dust'],
      span: [1, 2],
    }),
  ),
)
const program = take(field.compile(JSON.parse(JSON.stringify(compiled.document))))
const reader = take(
  program.open({
    observation: pin,
    providers: { mist: { owner: 'weather' }, dust: { owner: 'matter' } },
  }),
)
const got = take(reader.read({}))
if (Math.abs(got.values.twice - 0.6) > 1e-14) throw Error('mismatch')
if (got.evidence.twice.sources.join(',') !== 'dust,mist') throw Error('unexpected sources')
console.log(import.meta.resolve('everlight-engine/field'), got.values.twice, got.evidence.twice.sources)
reader.release()
pin.release()

// Exercise the published subpaths in one installed package. Owner and observer
// must see the same capability registry even if bundled through different exports.
const scope = { id: 'room', generation: 1 }
const root = { scope: scope.id, generation: scope.generation, revision: 0, at: 0 }
const spec = {
  revision: 0,
  at: 0,
  scope,
  originRevision: 0,
  side: 2,
  counts: [1, 1, 1],
  origin: [0, 0, 0],
  cellM: 1,
  unit: 'kg/m^3',
  missing: 'unknown',
}
const start = [0, 0, 0]
const table = composition.track([{ id: 'cloud', density: 1 }])
const rows = take(observation.rows(table, scope.id, 1))
const source = take(observation.revise({ ...root, write: { lamp: { flux: 3 } } }))
const grid = take(field.tiles(spec, { start, size: [2, 2, 2], values: new Float64Array(8).fill(0.5) }))
const grant = observation.authorize({
  id: 'viewer',
  scope: 'room',
  generation: 1,
  span: [0, 2],
  fields: ['objects', 'air', 'dust'],
})
const read = (objects, dust) =>
  take(
    observation.pin(
      {
        ...root,
        source: 'live',
        at: objects.at,
        revision: objects.revision,
        committedThrough: objects.at,
        values: { objects, air: take(rows.current()), dust },
      },
      grant,
    ),
  )
const before = read(source, grid)
assert.equal(take(observation.page(before, 'dust', '0,0,0')), grid.pages[0])
assert.equal(take(observation.page(before, 'air', JSON.stringify('cloud'))).row, table.get('cloud'))
table.commit([{ id: 'cloud', patch: { density: 2 } }])
const after = read(
  take(
    observation.revise({ ...root, previous: source, revision: 1, at: 1, write: { lamp: { flux: 4 } } }),
  ),
  take(
    grid.edit({
      scope,
      baseRevision: 0,
      at: 1,
      unit: spec.unit,
      pages: { start, size: [1, 1, 1], values: new Float32Array([1]) },
    }),
  ),
)
assert.equal(take(observation.page(before, 'objects', 'lamp')).flux, 3)
assert.equal(take(observation.page(after, 'objects', 'lamp')).flux, 4)
for (const [channel, key] of [
  ['objects', 'lamp'],
  ['air', JSON.stringify('cloud')],
  ['dust', '0,0,0'],
]) {
  assert.deepEqual(take(observation.changes(before, after, channel)), { full: false, keys: [key] })
}
grant.revoke()
assert.equal(observation.page(after, 'dust', '0,0,0').ok, false)
before.release()
after.release()
rows.release()
table.dispose()
console.log('Installed Entity, Collection and Field immutable page reads passed.')
const masses = Float64Array.of(4, 0, 0, 4, 2, 1, 8, 1)
const density = take(
  field.tiles({ ...spec, counts: [2, 1, 1] }, { start, size: [2, 2, 2], values: masses }),
)
const direct = take(
  density.edit({
    scope,
    baseRevision: 0,
    at: 1,
    unit: spec.unit,
    pages: { start, size: [2, 2, 2], periodicX: -0.25 },
  }),
)
assert.deepEqual(direct.pages[0].values, Array.from(take(field.periodicX(masses, 2, -0.25))))
assert.equal(take(direct.summary(0, start)).sum, 20)
assert.notEqual(direct.reference.digest, density.reference.digest)
assert.equal(direct.reference, direct.reference)
console.log('Installed direct periodic write, aggregate and content reference passed.')
