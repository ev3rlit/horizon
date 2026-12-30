// Analysis fixture. Only the offset expression is shared. Each input still needs a binding.
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
import { geometry } from 'everlight-engine/geometry'
import * as authoring from 'everlight-engine/authoring'
import * as modeling from 'everlight-engine/modeling'
import { transform } from 'everlight-engine/spatial'
import { modelWorld } from '@everlight/rendering/host'
import { castellaProject, pollZ } from '../../../examples/procedural-modeling/castella/design.ts'
import { groom } from '../../../examples/procedural-modeling/castella/groom.ts'
import { growth, growPose, moment } from '../../../examples/procedural-modeling/castella/growth.ts'
import { shoulders } from '../../../examples/procedural-modeling/castella/mantle.ts'
import { throatCuts } from '../../../examples/procedural-modeling/castella/throat.ts'
import { animateCastella } from '../../../examples/procedural-modeling/castella/walk.ts'

function get(r) {
  assert.ok(r.ok, JSON.stringify(r.error))
  return r.value
}
const xyz = z.tuple([z.number(), z.number(), z.number()])
const unit = z.number().min(0).max(1)
const inputs = {
  points: z.array(z.strictObject({ carry: unit, wall: unit, radial: xyz })),
  width: z.number().positive(),
  travel: xyz,
}
const { points, width, travel } = operation.inputs(inputs)
const lift = (p) => operation.vector.scale(travel, operation.lookup(p, 'carry'))
const taper = (p) =>
  operation.vector.scale(
    operation.lookup(p, 'radial'),
    operation.math.multiply(operation.lookup(p, 'wall'), operation.math.subtract(width, 1)),
  )
const add = (a, b) => (p) => operation.vector.add(a(p), b(p))
const field = operation.collection.map(points, add(lift, taper))
const compile = (expr, optimize) => get(operation.compile(expr, { inputs, optimize }))
const saved = JSON.stringify(compile(field).document)
const shared = compile(JSON.parse(saved))
const reference = compile(field, { fuse: false, share: false, fold: false })
function evaluate(data) {
  const a = get(operation.execute(shared, { inputs: data }))
  assert.deepEqual(a, get(operation.execute(reference, { inputs: data })))
  return a
}
const distance = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
const plus = (p, d) => p.map((x, i) => x + d[i])
const smooth = (t) => {
  const u = Math.min(1, Math.max(0, t))
  return u * u * (3 - 2 * u)
}

// Nine preselected stations. The first and last two represent rigid sleeves.
// Separation > 2 radii makes the closest station unambiguous for this fixture only.
function hose(axis, segments) {
  const path = Array.from({ length: 9 }, (_, i) => {
    const p = [i / 4, 0.35 * Math.sin((Math.PI * i) / 8), 0]
    return axis === 0 ? p : [0, p[1], p[0]]
  })
  const travel = [0, 0, 0]
  travel[axis] = 0.4
  const shape = operation.geometry.tube(path, 0.05, segments)
  const tube = get(operation.execute(get(operation.compile(shape)), {}))
  const stations = tube.positions.map((p) => {
    const close = path.flatMap((q, i) => (distance(p, q) < 0.06 ? [i] : []))
    assert.equal(close.length, 1)
    return close[0]
  })
  const points = stations.map((k, i) => ({
    carry: smooth((k - 1) / 6),
    wall: smooth(1 - Math.abs(k - 4) / 3),
    radial: tube.positions[i].map((x, j) => x - path[k][j]),
  }))
  const data = { points, travel, width: 0.9 }
  const offsets = evaluate(data)
  const edit = compile(operation.modifier.deform(tube, field))
  const out = get(operation.execute(edit, { inputs: data }))
  const procedural = compile(operation.modifier.deform(shape, field))
  assert.deepEqual(get(operation.execute(procedural, { inputs: data })), out)
  assert.deepEqual(
    out.positions,
    tube.positions.map((p, i) => plus(p, offsets[i])),
  )
  let error = 0
  for (const k of [0, 1, 4, 7, 8]) {
    const ids = stations.flatMap((s, i) => (s === k ? [i] : []))
    assert.equal(ids.length, segments)
    const center = path[k].slice()
    center[axis] += k === 4 ? 0.2 : k < 4 ? 0 : 0.4
    for (const i of ids) {
      const expected = tube.positions[i].map(
        (x, j) => center[j] + (x - path[k][j]) * (k === 4 ? 0.9 : 1),
      )
      error = Math.max(error, distance(expected, out.positions[i]))
    }
  }
  assert.ok(error < 1e-6)
  // Same length, wrong correspondence. A valid array of vectors is not a keyed join.
  const swapped = get(operation.execute(edit, { inputs: { ...data, points: points.toReversed() } }))
  const wrong = Math.max(...swapped.positions.map((p, i) => distance(p, out.positions[i])))
  assert.ok(wrong > 0.39)
  // Retain each key on the reordered surface, then transfer the same field by key.
  const reversed = geometry.create({
    key: tube.key,
    topology: 'reversed',
    positions: tube.positions.toReversed(),
    pointKeys: tube.pointKeys.toReversed(),
    corners: tube.corners.map((i) => points.length - 1 - i),
  })
  const map = geometry.correspond(reversed, tube, {})
  assert.deepEqual(map.lost, [])
  const reversedOffsets = evaluate({ ...data, points: points.toReversed() })
  const keyed = Object.fromEntries(reversed.pointKeys.map((key, i) => [key, reversedOffsets[i]]))
  const restored = geometry.transfer(keyed, map)
  const matched = tube.positions.map((p, i) => plus(p, restored[tube.pointKeys[i]]))
  assert.deepEqual(matched, out.positions)
  delete keyed[reversed.pointKeys[0]]
  assert.throws(() => geometry.transfer(keyed, map), { code: 'geometry.missing' })
  console.log({
    axis,
    segments,
    points: points.length,
    error,
    wrong,
    documentBytes: Buffer.byteLength(JSON.stringify(edit.document)),
    proceduralBytes: Buffer.byteLength(JSON.stringify(procedural.document)),
    inputBytes: Buffer.byteLength(JSON.stringify(data)),
  })
  return data
}

// Sample the actual moving neck edge before the final bridge, isolating neck changes.
// Compare against growPose with whole-body scale and leg extension disabled.
function giraffe() {
  const source = get(authoring.readModelProjectSync(castellaProject()))
  const model = get(get(modeling.compileModelProject(source)).evaluate(source.root.values, false))
  const rest = groom(modelWorld(model.artifact))
  const rim = throatCuts(rest, 565).base
  const animate = animateCastella(rest, model)
  const matrix = (world, id) => {
    const row = world.instances.find((r) => r.mesh === id)
    return transform.trs(row.position, row.rotation ?? [0, 0, 0, 1], [1, 1, 1])
  }
  const ring = (world) => {
    const mesh = world.meshes.find((m) => m.id === 'barrel_coat')
    const frame = matrix(world, mesh.id)
    return rim.map((i) =>
      transform.applyPoint(frame, Array.from(mesh.positions.subarray(3 * i, 3 * i + 3))),
    )
  }
  for (const t of [5.6, 11.9]) {
    const pose = animate(t, moment(t).travel)
    const base = transform.applyPoint(matrix(pose, 'barrel_coat'), shoulders)
    const tip = transform.applyPoint(matrix(pose, 'head_honey'), [0, 1.675, pollZ])
    const height = tip[1] - base[1]
    const original = ring(pose)
    const points = original.map(([x, y, z]) => {
      const s = (y - base[1]) / height
      return {
        carry: smooth((y - 1.11) / (1.545 - 1.11)),
        wall: smooth((y - base[1] - 0.11) / (0.48 * height)),
        radial: [
          x - base[0] - (tip[0] - base[0]) * s,
          0,
          z - base[2] - (tip[2] - base[2]) * (s + 0.35 * s * (1 - s)),
        ],
      }
    })
    let error = 0
    for (const [length, ratio] of [
      [0.418, 1],
      [0, 0.76],
      [0.418, 0.76],
    ]) {
      const shape = {
        ...growth(1),
        stature: 1,
        legExtension: 0,
        reach: 0,
        neckWidth: ratio,
        neckExtension: length,
      }
      const expected = ring(growPose(pose, shape))
      const offsets = evaluate({ points, travel: [0, length, 0], width: ratio })
      error = Math.max(error, ...expected.map((p, i) => distance(p, plus(original[i], offsets[i]))))
    }
    assert.ok(rim.length > 0 && error < 1e-6)
    console.log({ t, ring: rim.length, error })
  }
}

console.log({ fieldBytes: Buffer.byteLength(saved), inputs: shared.explain().inputs })
const a = hose(0, 8),
  b = hose(2, 16)
hose(0, 16)
hose(2, 8)
giraffe()

let current = a.width
const left = get(shared.open({ inputs: { ...a, width: () => current } }))
const right = get(shared.open({ inputs: b }))
try {
  const start = left.read(),
    other = right.read()
  const before = left.statistics()
  assert.deepEqual(get(left.refresh()), start)
  const after = left.statistics(),
    successful = left.read()
  assert.notEqual(successful, start)
  current = 0
  const rejected = left.refresh()
  assert.ok(!rejected.ok && left.read() === successful)
  current = 1
  assert.notDeepEqual(get(left.refresh()), start)
  current = a.width
  assert.deepEqual(get(left.refresh()), start)
  assert.equal(right.read(), other)
  console.log({ mode: left.mode, before, after, refusal: rejected.error.code })
} finally {
  left.dispose()
  right.dispose()
}
