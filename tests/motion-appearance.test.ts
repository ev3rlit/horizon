import assert from 'node:assert/strict'
import test from 'node:test'
import { skeleton } from '@everlight/articulation'
import { pose } from '@everlight/pose'
import { facial } from '@everlight/face'
import { strand } from '@everlight/strands'
import { deform, morph } from '@everlight/deformation'
import { geometry } from 'everlight-engine/geometry'
import { quat } from 'everlight-engine/spatial'

const scalp = geometry.create({
  key: 'head',
  positions: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ],
  pointKeys: ['A', 'B', 'C'],
  corners: [0, 1, 2],
})
const mouth = morph.target('lip', scalp, {
  positions: [
    [0, 0, 1],
    [0, 0, 0],
    [0, 0, 0],
  ],
})
const base = pose.rest(skeleton.define('head', [skeleton.joint('jaw', null)]))

test('O | timed visemes, independent lip mask and a single local jaw rotation', () => {
  const map = facial.phonemeMap('ko', { a: 'open' })
  const cues = [{ start: 1, end: 2, phoneme: 'a', amount: 0.8, confidence: 1 }]
  const layer = facial.lipSync(cues, map, { language: 'ko', seconds: 1 })
  assert.deepEqual(facial.lipSync(cues, map, { language: 'ko', seconds: 2 }), {})
  assert.throws(() => facial.lipSync(cues, map, { language: 'en', seconds: 1 }))
  const frame = facial.blend([1, 1], [{ open: 0.5 }, { hinge: 1 }], [layer, { hinge: 0.5 }])
  assert.deepEqual(frame.values, { open: 0.4, hinge: 0.5 })
  const channels = ['open', 'hinge']
  const owners = [
    { channel: 'open', kind: 'morph', key: 'lip' },
    { channel: 'hinge', kind: 'joint', key: 'jaw' },
  ] as const
  const spec = facial.define('actor', channels, owners)
  const result = facial.apply(spec, frame, [mouth], {
    jaw: { base, joint: 'jaw', axis: [1, 0, 0], angle: Math.PI / 2 },
  })
  assert.deepEqual(result.geometry?.positions, [
    [0, 0, 0.4],
    [1, 0, 0],
    [0, 1, 0],
  ])
  assert.deepEqual(Object.keys(result.patches), ['jaw'])
  assert.deepEqual(result.patches.jaw.locals.jaw.rotation, quat.fromAxisAngle([1, 0, 0], Math.PI / 4))
  assert.throws(
    () => facial.define('actor', channels, [...owners, { channel: 'open', kind: 'joint', key: 'jaw' }]),
    /face.owner/,
  )
  assert.throws(() => facial.retarget({ left: 'smile', right: 'smile' }, frame), /geometry.keys/)
  assert.deepEqual(facial.retarget({ open: 'lips' }, frame).lost, ['hinge'])
})
test('O | changing display density leaves required roots on the same deformed face', () => {
  const roots = Array.from({ length: 8 }, (_, i) =>
    strand.root(0, [1 - i / 8, i / 8, 0], scalp, 'r' + i),
  )
  const curves = roots.map((r) =>
    strand.guide(r, [
      [0, 0, 0],
      [0, 1, 0],
      [0, 2, 0],
    ]),
  )
  const groom = strand.define(roots, curves)
  const half = strand.lod(4, {}, groom, ['r7'])
  assert.equal(half.roots.length, 4)
  assert.equal(half.roots[0].id, 'r7')
  const moved = deform.morph([mouth], [0.4], scalp)
  const fullPositions = strand.place(groom, moved)
  for (const item of strand.place(half, moved)) {
    const former = fullPositions.find((p) => p.key === item.key)!
    assert.deepEqual(item.positions, former.positions)
  }
  assert.deepEqual(fullPositions[0].positions[0], [0, 0, 0.4])
  assert.throws(() => strand.define(roots, curves.slice(1)), /missingGuide/)
  assert.throws(
    () => strand.interpolate(curves, [{ root: roots[0], weights: { missing: 1 } }], 1),
    /missingGuide/,
  )
  const flat = geometry.create({
    ...scalp,
    positions: [
      [0, 0, 0],
      [1, 0, 0],
      [2, 0, 0],
    ],
  })
  assert.throws(() => strand.bind(roots, flat), /animation.direction/)
  const next = strand.simulate(
    { tick: 0, guides: [curves[0]], velocities: { r0: Array(3).fill([0, 0, 0]) } },
    [1, 0, 0],
    { tick: 1, dt: 0.1, damping: 0.1 },
  )
  assert.deepEqual(next.guides[0].knots[0], [0, 0, 0])
  assert.ok(next.guides[0].knots[1][0] > 0)
  assert.throws(
    () => strand.simulate(next, [1, 0, 0], { tick: 1, dt: 0.1, damping: 0.1 }),
    /strand.tick/,
  )
})
