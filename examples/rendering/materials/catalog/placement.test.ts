import { strict as assert } from 'node:assert'
import { after, test } from 'node:test'
import { buildYard } from '../courtyard/yard'
import { coatTable, placedBases, yardRevision } from '../courtyard/coat-atlas'
import { coatSize } from '../courtyard/surfaces'
import { openCatalogEntry } from '../../../../libraries/materials/catalog/index'
import {
  createYardMaterials,
  compilePlacement,
  createPlacementHistory,
  placementKey,
  type PlacementEvent,
} from './placement'

const yard = buildYard()
const { targets } = yard
after(() => yard.parts.forEach(({ geometry }) => geometry.dispose()))
const handles = targets.filter((t) => t.part === 'handle')
const guards = targets.filter((t) => t.part === 'lampGuard')
const revision = yardRevision(yard)
const grid = { width: 18, height: 18, extentM: [0.12, 0.12] as const }
const host = { assemblyRevision: () => revision }

test('K10 bind one handle and lantern independently and undo the selected stamp', () => {
  let scene = revision
  const notified: number[] = []
  const session = createYardMaterials(targets, {
    assemblyRevision: () => scene,
    change: (index) => notified.push(index),
  })
  assert.equal(new Set(targets.map((t) => t.part)).size, 79)
  assert.equal(targets.length, 7643)
  assert.equal(
    targets.reduce((n, t) => n + t.layers.length, 0),
    8961,
  )
  const initial = coatTable(targets, new Map())
  assert.deepEqual(session.table(), initial)
  const handle = session.select(handles[0]),
    other = session.select(handles[1]),
    lamp = session.select(guards[0])
  const untouched = session.read(other),
    original = session.read(handle)
  const a = session.edit(handle, {
    source: openCatalogEntry('brass'),
    layers: original.layers.map((l) => (l.top === 'burnish' ? { ...l, amount: 0.15 } : l)),
  })
  assert.throws(() => session.edit(handle, { layers: [] }), /Stale/)
  const b = session.edit(lamp, {
    source: openCatalogEntry('rusty_metal_03'),
    layers: guards[0].layers.map((l) => ({ ...l, amount: 0.33 })),
  })
  assert.deepEqual(session.read(other), untouched)
  const selected = session.read(a)
  assert.deepEqual(
    selected.layers.map((l) => l.top),
    ['patina', 'burnish'],
  )
  assert.equal(selected.layers[1].amount, 0.15)
  assert.ok(compilePlacement(selected).optics)
  assert.notDeepEqual(compilePlacement(selected).bake(grid), compilePlacement(untouched).bake(grid))
  assert.notDeepEqual(
    compilePlacement(session.read(b)).bake(grid),
    compilePlacement(selected).bake(grid),
  )
  const measured = openCatalogEntry('byzantine_stone_wall')
  assert.throws(
    () => session.edit(a, { source: { ...measured, catalog: { ...measured.catalog!, extentM: null } } }),
    /dimensions/,
  )
  assert.throws(() => session.edit(a, { source: openCatalogEntry('pane') }), /boundary/)
  assert.throws(() => session.edit(a, { source: openCatalogEntry('hessian_230') }), /구멍/)
  assert.deepEqual(notified, [handles[0].index, guards[0].index])
  assert.deepEqual(session.read(session.undo(a)).source, original.source)
  assert.deepEqual(session.read(b).source, openCatalogEntry('rusty_metal_03'))
  session.undo(b)
  assert.deepEqual(session.table(), initial)
  assert.equal(yardRevision(yard), revision)
  scene = 'modified-mesh'
  assert.throws(() => session.read(other), /Stale/)
  assert.throws(() => session.select(handles[1]), /Stale/)
})

test('K10 isolated atlas upload uses the original picker address and preserves coat rows', () => {
  const bases = placedBases(targets, 2)
  const plane = coatSize * coatSize * 4
  const px = {
    width: coatSize,
    color: new Uint8Array(plane),
    wet: new Uint8Array(plane),
    physical: new Uint8Array(plane),
  }
  px.color[0] = 10
  px.wet[0] = 20
  px.physical[0] = 30
  const uv = [0.12, 0.4] as const
  const original = bases.table(new Map()).data
  assert.equal(bases.place(handles[0], px, uv), 0)
  const before = bases.pixels().slice()
  for (const [i, value] of [10, 20, 30].entries())
    assert.equal(before[(i + 1) * plane - coatSize * 4], value)
  assert.equal(bases.place(guards[1], px, uv), 1)
  assert.deepEqual(bases.pixels().subarray(0, before.length), before)
  assert.throws(() => bases.place(guards[2], px, uv), /No free/)
  assert.throws(() => bases.place({ ...handles[0] }, px, uv), /Stale/)
  assert.throws(() => bases.place(handles[0], px, [0, 1]), /Invalid/)
  const data = bases.table(new Map()).data
  const at = 4 * handles[0].index
  const record = data[at + 2] * 4
  assert.equal(data[4 * handles[1].index + 2], 0)
  assert.deepEqual(data.slice(record, record + 3), new Float32Array([0, ...uv]))
  assert.deepEqual(data.slice(at, at + 2), original.slice(at, at + 2))
  bases.place(handles[0])
  assert.equal(bases.place(guards[3], px, uv), 0)
  bases.place(guards[3])
  bases.place(guards[1])
  assert.deepEqual(bases.table(new Map()).data, original)
})

test('K11 one committed tick for repeated views, separate runoff and abrasion, checkpoint replay', () => {
  const local = createYardMaterials(targets, host)
  const item = local.read(local.edit(local.select(handles[0]), { source: openCatalogEntry('brass') }))
  const key = placementKey(item)
  const climate = { width: 12, height: 12, spacingM: 0.01 }
  const events: PlacementEvent[] = [
    { id: 'storm', event: { tick: 1, kind: 'weather', rain: 0.13 } },
    { id: 'grip', event: { tick: 1, kind: 'impact', at: [0.5, 0.86], amount: 0.6, radius: 0.18 } },
  ]
  const history = createPlacementHistory(key, climate)
  assert.equal(history.commit(1, [...events, events[1]]), true)
  const wet = history.read()
  assert.ok(wet.water.massKg > 0 && wet.damage.some((x) => x > 0))
  assert.equal(history.commit(1, events), false)
  assert.throws(() => history.commit(1, events.slice(1)), /Conflicting/)
  assert.throws(
    () => history.commit(2, [{ id: 'storm', event: { kind: 'weather', tick: 2, rain: 1 } }]),
    /Conflicting/,
  )
  assert.equal(history.read().water.massKg, wet.water.massKg)
  const frozen = JSON.parse(JSON.stringify(history.checkpoint()))
  history.pause(true)
  assert.equal(history.commit(2, []), false)
  assert.equal(history.read().tick, 1)
  const live = compilePlacement(item, history.checkpoint()).bake(grid)
  const still = compilePlacement(item, frozen).bake(grid)
  assert.deepEqual(still, live)
  assert.notDeepEqual(still, compilePlacement(item).bake(grid))
  history.pause(false)
  const dry: PlacementEvent[] = [
    { id: 'dry', event: { kind: 'weather', tick: 2, rain: 0, temperatureC: 100, humidity: 0 } },
  ]
  const restored = createPlacementHistory(key, climate, frozen)
  for (const h of [history, restored]) {
    h.commit(2, dry)
    assert.throws(() => h.commit(1, events), /Expected/)
    assert.ok(h.read().water.massKg < wet.water.massKg)
    assert.deepEqual(h.read().damage, wet.damage)
  }
  assert.deepEqual(history.checkpoint(), restored.checkpoint())
  assert.throws(() => createPlacementHistory('wrong-instance', climate, frozen), /does not belong/)
  frozen.water.massKg += 1
  assert.throws(() => createPlacementHistory(key, climate, frozen))
})
