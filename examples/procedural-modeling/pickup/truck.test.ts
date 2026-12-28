import { createHash } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { modelWorld } from '../../../packages/rendering/src/host'
import {
  bounds,
  defaults,
  edit,
  keys,
  parameters,
  presets,
  front,
  type Values,
  type Key,
} from './parameters'
import { truck } from './truck'
import type { Pickup } from './assembly'

function shape({ artifact }: Pickup) {
  const hash = createHash('sha256')
  for (const m of artifact.meshes)
    hash.update(m.id).update(m.positions).update(m.normals).update(m.indices)
  for (const i of artifact.instances) hash.update(i.id).update(JSON.stringify(i.matrix))
  return hash.digest('hex')
}
function check(p: Pickup) {
  const d = p.dimensions
  let fore = Infinity,
    aft = -Infinity
  let lastCab = -Infinity,
    firstBed = Infinity,
    bulkheadEnd = -Infinity
  for (const i of p.artifact.instances) {
    const section = p.parts.get(i.id)!.id
    const cab = [
      'side',
      'frontDoor',
      'rearDoor',
      'cab',
      'canopy',
      'wiper',
      'cabin',
      'mirror',
      'cockpit',
    ].includes(section)
    const bed = ['bulkhead', 'quarter', 'inside', 'hoop', 'deck', 'liner', 'tub'].includes(section)
    const z = i.mesh.positions
    for (let k = 2; k < z.length; k += 3) {
      const station = (z[k] + i.matrix[11]) * 1000
      fore = Math.min(fore, station)
      aft = Math.max(aft, station)
      if (cab) lastCab = Math.max(lastCab, station)
      if (bed) firstBed = Math.min(firstBed, station)
      if (i.id === 'bulkhead_body') bulkheadEnd = Math.max(bulkheadEnd, station)
    }
  }
  assert.ok(
    Math.abs(aft - fore - d.length) < 0.001,
    'assembled length ' + (aft - fore) + ' vs ' + d.length,
  )
  assert.ok(
    Number.isFinite(firstBed - lastCab) && firstBed > lastCab,
    'cab to box clearance ' + (firstBed - lastCab),
  )
  assert.ok(
    Math.abs(bulkheadEnd - d.start) < 0.001,
    'the load box starts on the back face of the bulkhead',
  )
  const byName = new Map(p.artifact.instances.map((i) => [i.id, i]))
  assert.equal(byName.size, p.parts.size)
  for (const i of byName.values()) {
    assert.ok(p.parts.get(i.id)!.inputs.length)
    assert.equal(i.mesh.faces.length * 3, i.mesh.indices.length)
    assert.equal(i.mesh.vertices.length * 3, i.mesh.positions.length)
  }
  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? -1 : 1
    for (const item of ['axle', 'wheel', 'suspension']) {
      const mat = item === 'wheel' ? 'rubber' : 'dark'
      for (const [axle, station] of [
        ['Front', front],
        ['Rear', d.rear],
      ] as const) {
        const m = byName.get(item + '_' + mat + axle + side)!.matrix
        assert.deepEqual(m.slice(9), [(d.track * sign) / 1000, d.radius / 1000, station / 1000])
      }
    }
    assert.equal(byName.get('corner_red' + side)!.matrix[11], d.tail / 1000)
    assert.equal(byName.get('tub_liner' + side)!.matrix[11], d.rear / 1000)
  }
  for (const id of ['step_dark', 'gate_body']) assert.equal(byName.get(id)!.matrix[11], d.tail / 1000)
  assert.equal(d.start - d.cabEnd, 80)
  assert.equal(d.end - d.start, d.bedLength)
  assert.equal(d.rail - d.floor, d.bedDepth)
  assert.ok(d.radius - d.rimRadius >= 110)
  assert.ok(d.start < d.rear - d.radius - 64)
  const deck = byName.get('deck')!
  const y = deck.mesh.positions.filter((_, i) => i % 3 === 1)
  assert.ok(Math.abs(Math.max(...y) + deck.matrix[10] - d.floor / 1000) < 0.000001)
  assert.equal(modelWorld(p.artifact).instances.length, byName.size)
}

// A selectable section may include several finishes. Each wheel occurrence
// also has its own placement inputs, independently of the mesh it shares.
function bindings(p: Pickup) {
  const groups = new Map<string, { hash: ReturnType<typeof createHash>; inputs: Key[] }>()
  for (const i of p.artifact.instances) {
    const { id, inputs } = p.parts.get(i.id)!
    const key = id + (i.id.includes('Front') ? '/front' : i.id.includes('Rear') ? '/rear' : '')
    const g = groups.get(key) ?? { hash: createHash('sha256'), inputs }
    g.hash
      .update(i.id)
      .update(i.mesh.positions)
      .update(i.mesh.normals)
      .update(i.mesh.indices)
      .update(JSON.stringify(i.matrix))
    groups.set(key, g)
  }
  return Array.from(groups, ([id, g]) => ({ id, inputs: g.inputs, hash: g.hash.digest('hex') }))
}
test('each control deforms real geometry at both limits and resets exactly', (t) => {
  const session = truck()
  t.after(session.dispose)
  const first = session.evaluate(defaults)
  const original = shape(first)
  const parts = bindings(first)
  const wide = { ...defaults, tire: 880, archGap: 155 }
  const corners = (flare: number) =>
    bindings(session.evaluate({ ...wide, flare })).find((p) => p.id === 'corner')!.hash
  assert.notEqual(corners(30), corners(115))
  for (const k of keys) {
    const { min, max } = bounds(k, defaults)
    const changed = new Set([original])
    const affected = new Set<string>()
    if (k === 'flare') affected.add('corner') // Only reached with a large arch.
    for (const n of [min, max]) {
      const p = edit(defaults, k, n)
      const displayed = session.evaluate(p)
      check(displayed)
      for (const [i, result] of bindings(displayed).entries()) {
        assert.equal(result.id, parts[i].id)
        if (result.hash !== parts[i].hash) affected.add(result.id)
      }
      changed.add(shape(displayed))
      assert.equal(displayed.dimensions[k], n)
      assert.ok([...displayed.parts.values()].some((part) => part.inputs.includes(k)))
    }
    assert.equal(changed.size, 3, k)
    assert.deepEqual(
      affected,
      new Set(parts.filter((part) => part.inputs.includes(k)).map((part) => part.id)),
      k,
    )
    assert.equal(shape(session.evaluate(defaults)), original, k)
  }
})
test('three proportions and compound boundary edits reproduce a fresh document after live input', (t) => {
  const session = truck()
  t.after(session.dispose)
  const compounds = [
    ...presets.map((p) => p.values),
    ...[0, 1].map((b) => keys.reduce<Values>((p, k) => edit(p, k, b ? 1e5 : -1e5), defaults)),
    {
      ...defaults,
      bedLength: 1450,
      bedDepth: 595,
      shoulder: -30,
      tire: 880,
      tread: 315,
      archGap: 155,
      hoodHeight: 685,
      bodyHeight: 790,
      clearance: 195,
      rake: 50,
      cabLength: 2010,
      roofRise: 675,
      flare: 115,
    },
    {
      ...defaults,
      bedLength: 2130,
      bedDepth: 435,
      shoulder: 40,
      tire: 740,
      rim: 20,
      tread: 235,
      archGap: 55,
      flare: 30,
      bodyWidth: 1780,
      hoodLength: 1110,
      roofRise: 515,
    },
  ]
  const all = new Set<string>()
  for (const p of compounds) {
    parameters.parse(p)
    const low = session.evaluate(p, true)
    const full = session.evaluate(p)
    assert.deepEqual(low.dimensions, full.dimensions)
    assert.deepEqual([...low.parts.keys()], [...full.parts.keys()])
    assert.ok(
      low.artifact.meshes.reduce((n, m) => n + m.positions.length, 0) <
        full.artifact.meshes.reduce((n, m) => n + m.positions.length, 0),
    )
    check(low)
    check(full)
    const fresh = truck(p)
    try {
      const exact = shape(full)
      assert.equal(exact, shape(fresh.evaluate(p)))
      all.add(exact)
    } finally {
      fresh.dispose()
    }
  }
  assert.equal(all.size, compounds.length)
})
test('dragging the box retains the rigid rear hardware, cab, front and vertex keys', (t) => {
  const session = truck()
  t.after(session.dispose)
  const first = session.evaluate(defaults, true)
  session.evaluate(defaults)
  const lookup = (p: Pickup, id: string) => p.artifact.instances.find((i) => i.id === id)!
  let next = first
  for (const bedLength of [1550, 1740, 1760, 2050, 1710, 1490, 2130]) {
    next = session.evaluate({ ...defaults, bedLength }, true)
    assert.deepEqual(next.rebuilt, ['frame', 'inside', 'quarter', 'liner', 'hoop'])
    for (const id of [
      'nose_grille',
      'cab_bodyR',
      'gate_body',
      'corner_redL',
      'wheel_rubberRearR',
      'step_dark',
      'tub_linerL',
    ])
      assert.equal(lookup(next, id).mesh, lookup(first, id).mesh)
    assert.equal(
      lookup(next, 'quarter_bodyL').mesh.vertices,
      lookup(first, 'quarter_bodyR').mesh.vertices,
    )
  }
  const release = session.evaluate({ ...defaults, bedLength: 2130 })
  assert.equal(release.preview, false)
  assert.ok(release.rebuilt.includes('quarter'))
  assert.deepEqual(session.evaluate({ ...defaults, bedLength: 2130 }).rebuilt, [])
  assert.notEqual(lookup(release, 'quarter_bodyR').mesh, lookup(next, 'quarter_bodyR').mesh)
})
