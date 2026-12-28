import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { accessRoad, mainRoad, type Alignment } from '../src/terrain/roads.js'

const data = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL('../../../docs/features/procedural-world/verification/' + name + '.json', import.meta.url),
      'utf8',
    ),
  )
const route = data('contract-expected').route
const read = (): Alignment => data('red-mesa.world').nodes[2].args
test('Red Mesa stations preserve prefix, arc length, connected verge and changed spans', () => {
  const a = read(),
    m = mainRoad(a)
  assert.ok(Math.abs(m.length - route.base.lengthM) < 1e-6)
  for (const [i, p] of m.sections.entries()) {
    assert.ok(Math.abs(Math.hypot(p.fx, p.fz) - 1) < 1e-8)
    if (i) assert.ok(p.s > m.sections[i - 1].s && p.s - m.sections[i - 1].s < 1.00001)
  }
  assert.equal(m.point(250, 1.8).x, 1.8)
  const { side, junctionS } = accessRoad(m, a, () => 60)
  assert.deepEqual(side.point(0, 0), m.point(junctionS, m.laneM))
  assert.deepEqual(side.point(side.length, 0), { x: 230, y: 46, z: 260 })
  a.anchors[5].offsetM = 12
  const n = mainRoad(a, m)
  assert.deepEqual(
    n.spans.flatMap((p, i) => (m.spans[i] === p ? [] : [a.anchors[i].id])),
    route.affected,
  )
  assert.ok(Math.abs(n.length - m.length - route.deltaM) < 1e-6)
  const c = read()
  c.anchors[11].xyz[0] = -60
  assert.ok(Math.abs(mainRoad(c).length - route.other.lengthM) < 1e-6)
})
test('reject a coincident station, steep grade and reversing turn between anchors', () => {
  for (const xyz of [
    [0, 60, 1200],
    [0, 150, 900],
    [0, 60, 1300],
  ]) {
    const a = read()
    a.anchors[1].xyz = xyz
    assert.throws(() => mainRoad(a), /pw.alignment/)
  }
})

test('v1 rejects an undeclared crossing even if its two pass heights differ', () => {
  const a = read()
  a.anchors = Array.from({ length: 33 }, (_, i) => {
    const angle = ((i - 8) * Math.PI) / 16
    return { id: 'k' + i, xyz: [850 * Math.sin(2 * angle), i * 0.45, 1600 * Math.sin(angle)] }
  })
  assert.throws(
    () => mainRoad(a),
    (e: unknown) =>
      (e as { data?: { context?: { reason: string } } }).data?.context?.reason ===
      'overlapping unconnected surfaces',
  )
})
