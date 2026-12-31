import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rankReceivers } from '../../src/lighting/receivers-rank'
import { competes, receive, type ReceiverOptions, type ReceiverHit } from '../../src/lighting/receivers'
import type { RenderWorld } from '../../src/scene/types'

const options: ReceiverOptions = {
  placement: 'surface',
  priority: 'uncovered',
  maxErrorM: 0.005,
  spacing: 2,
  levels: 1,
}
function patches(): RenderWorld {
  // Independently indexed, small triangles in one instance. The second chart
  // also names points in the first chart's radius. The third is separate.
  const x = [0, 2.1, 6.25]
  return {
    id: 'blocks',
    revision: 2,
    meshes: [
      {
        id: 'sheet',
        positions: new Float32Array(x.flatMap((a) => [a, 0, 0, a + 1, 0, 0, a, 1, 0])),
        normals: new Float32Array(x.flatMap(() => [0, 0, 1, 0, 0, 1, 0, 0, 1])),
        indices: new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]),
      },
    ],
    instances: [{ id: 'sheet.obj', mesh: 'sheet', surface: 'ink', position: [0, 0, 0] }],
    surfaces: [{ id: 'ink', program: 'standard' }],
    textures: [],
    lights: [],
    environment: {},
  }
}
const hit = (x: number, tile: number, area: number): ReceiverHit => ({
  instance: 0,
  tile,
  group: 0,
  area,
  position: [x + 0.125, 0.125, 0],
  normal: [0, 0, 1],
})
const [a, b, c] = [hit(0, 0, 50), hit(2.1, 1, 35), hit(6.25, 2, 10)]
test('P1 conflicting charts leave space for a later, lower-scoring valid demand', () => {
  const w = patches()
  for (const priority of ['ordered', 'sum', 'uncovered'] as const) {
    const cells = receive(w, [a, b, c], { ...options, priority, limit: 2 })
    assert.deepEqual(
      cells.map((s) => s.anchor[0]),
      [0, 6.25],
    )
  }
  const [expensive] = receive(w, [a], options)
  const costly = receive(w, [a, b, c], {
    ...options,
    limit: 2,
    cost: (key) => (key === expensive.key ? 20 : 1),
  })
  assert.equal(costly.length, 2)
  assert.equal(Math.round(costly[0].anchor[0] * 10), 21)
})
test('P1 active reservations are scoped to the same world, placement, cut and authority', () => {
  const w = patches()
  const reserved = receive(w, [a], options)
  assert.equal(reserved.length, 1)
  const incoming = { ...options, reserved }
  assert.equal(receive(w, [b], incoming).length, 0)
  assert.equal(receive(w, [c], incoming).length, 1)
  assert.equal(receive(w, [a], incoming).length, 1)
  assert.equal(receive(w, [b], { ...incoming, generation: 2 }).length, 1)
  assert.equal(receive(w, [b], { ...incoming, origin: 7 }).length, 1)
  assert.equal(receive(w, [b], { ...incoming, placement: 'grid' }).length, 1)
  assert.equal(receive({ ...w, surfaces: [...w.surfaces] }, [b], incoming).length, 1)
  assert.equal(receive(patches(), [b], incoming).length, 1)
  assert.equal(receive(w, [b], { ...options, reserved: [{ ...reserved[0] }] }).length, 1)
  assert.equal(receive(w, [{ ...b, cut: false }], incoming).length, 0)
})
test('P1 parents on the same chart, the far side and another instance are independent', () => {
  const w = patches()
  const [first] = receive(w, [a], options),
    [second] = receive(w, [b], options)
  assert(competes(first, second, 0.005))
  assert(competes(second, first, 0.005))
  assert(!competes(first, { ...first, level: 1, step: 4 }, 0.005))
  assert(!competes(first, { ...second, normal: [0, 0, -1] }, 0.005))
  assert(!competes(first, { ...second, instance: 4 }, 0.005))
  assert(!competes(first, { ...second, anchor: [0.1, 0.1, 0.006] }, 0.005))
  assert(!competes(first, { ...second, anchor: [3.1, 0, 0] }, 0.005))
})
test('P1 a proven but now incompatible vote cannot remove area from a later eligible alternative', () => {
  const claims = [
    { key: 'B', share: 1, area: 10, cost: 1, order: 1 },
    { key: 'A', share: 2, area: 50, cost: 1, order: 0 },
    { key: 'C', share: 1, area: 10, cost: 1, order: 2 },
    { key: 'D', share: 2, area: 40, cost: 1, order: 3 },
  ]
  const result = rankReceivers(
    claims,
    'uncovered',
    2,
    [],
    () => true,
    (key, picked) => key !== 'B' || !picked.includes('A'),
  )
  assert.deepEqual(result, { picked: ['A', 'C'], area: 60 })
})
