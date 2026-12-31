import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import * as lighting from '../../src/lighting/cache'
import * as edits from '../../src/lighting/cache-edits'

const { cells } = JSON.parse(
  readFileSync(
    new URL(
      '../../../../docs/features/rendering/precomputed-lighting/fixtures/02/cases.json',
      import.meta.url,
    ),
    'utf8',
  ),
)
const vectors: Record<string, edits.LightEdit> = {
  iso: { kind: 'view' },
  'cut-overlap': { kind: 'view' },
  'time-only': { kind: 'view' },
  'receive-roughness': { kind: 'view' },
  'capture-roughness': { kind: 'material', cells: ['B'] },
  gain: { kind: 'coverage', cells: ['B'] },
  sunSide: { kind: 'light' },
  seam: { kind: 'emission', reusable: true },
  'seam-no-unit': { kind: 'emission', reusable: false, cells: ['B'] },
  panel: { kind: 'geometry', cells: ['A', 'B'] },
  'cut-mesh': { kind: 'geometry', mesh: 'cut', cells: ['A', 'B'] },
  unknown: { kind: 'unknown' },
}

test('twelve edits independently match the affected distance, indirect, unit, reflection, mesh and pipeline counts', () => {
  assert.equal(cells.events.length, Object.keys(vectors).length)
  for (const [name, , , , , , expected] of cells.events) {
    const changed = edits.impact(cells.world, [vectors[name]], cells.readers)
    assert.deepEqual(
      [
        changed.distance.length,
        changed.light.length,
        changed.response.length,
        changed.reflection.length,
        changed.geometry.length,
        changed.pipelines.length,
      ],
      expected,
      name,
    )
    const pool = lighting.cache<string>({ capacity: 4 })
    pool.demand('a', cells.world, 0)
    pool.demand('b', cells.world, 0)
    for (const key of cells.world) {
      const work = pool.request(key)!
      for (let i = 0; i < 6; i++) assert.ok(pool.face(work, i))
      assert.ok(pool.complete(work, key))
    }
    pool.commit(1)
    pool.invalidate(changed.reflection, 2)
    assert.equal(pool.stats().queued, expected[3], name)
    for (const key of cells.world) {
      assert.equal(pool.lookup(key), changed.reflection.includes(key) ? undefined : key)
    }
  }
})

test('union of a mesh change and lighting handles repeated references and reverse dependency cycles once', () => {
  const panel = vectors['cut-mesh']
  const changed = edits.impact(cells.world, [panel, panel, vectors.sunSide], {
    ...cells.readers,
    C: ['B'],
  })
  assert.deepEqual(changed.distance, ['A', 'B'])
  assert.deepEqual(changed.light, cells.world)
  assert.deepEqual(changed.response, ['A', 'B', 'C'])
  assert.deepEqual(changed.geometry, ['cut'])
  assert.deepEqual(changed.pipelines, [])
})

test('moving a blocker marks old, new, swept and shadow intervals, with coarse cell and padding support', () => {
  const keys = ['0:-1:0:0', '0:0:0:0', '0:1:0:0', '0:2:0:0', '0:3:0:0', '0:4:0:0', '1:0:0:0']
  const box = (x: number): edits.WorldBox => ({ minimum: [x, 0, 0], maximum: [x + 0.2, 1, 1] })
  const sweep = { before: box(1), after: box(5), shadow: box(9) }
  assert.deepEqual(edits.intersecting(keys, 2, sweep), [keys[1], keys[2], keys[3], keys[5], keys[6]])
  assert.deepEqual(edits.intersecting(keys, 2, { ...sweep, paddingM: 1 }), keys)
  assert.deepEqual(edits.intersecting(keys, 2, {}), keys)
  assert.throws(() => edits.intersecting(keys, 2, { before: box(NaN) }))
})

test('undo can reconnect only completed matching content and never accept superseded work', () => {
  const pool = lighting.cache<number>({ capacity: 1, revision: 'A' })
  pool.demand('camera', ['X'], 0)
  const first = pool.request('X')!
  for (let i = 0; i < 6; i++) pool.face(first, i)
  pool.complete(first, 1)
  pool.commit(1)
  const oldReader = pool.pin(first)!
  pool.invalidate(['X'], 2, 'B')
  const pending = pool.request('X')!
  for (let i = 0; i < 3; i++) pool.face(pending, i)
  pool.invalidate(['X'], 3, 'A')
  assert.equal(pool.lookup('X'), 1)
  assert.equal(pool.face(pending, 3), false)
  assert.equal(pool.complete(pending, 2), false)
  pool.invalidate(['X'], 4, 'B')
  const second = pool.request('X')!
  assert.notEqual(second.request, pending.request)
  for (let i = 0; i < 6; i++) pool.face(second, i)
  pool.complete(second, 2)
  pool.commit(5)
  assert.equal(pool.lookup('X'), 2)
  pool.invalidate(['X'], 6, 'C')
  assert.equal(pool.request('X'), undefined)
  oldReader()
  assert.ok(pool.request('X'))
})
