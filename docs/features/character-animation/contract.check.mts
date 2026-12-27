// 02 design checks. No product animation compiler, renderer or mutable session is implemented here.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Box3, Matrix3, Matrix4, Quaternion, Vector3 } from 'three'
import { z } from 'zod'
import * as a from '../../../packages/engine/src/animation/index.ts'
import { declarationSource, declarationWriter } from '../../../packages/engine/src/authoring.ts'
import {
  defineFeature,
  executionOrder,
  library,
  partial,
  pipe,
  seconds,
} from '../../../packages/engine/src/composition/index.ts'
import { compile, execute, inputs, math } from '../../../packages/engine/src/operation/index.ts'
import { quantity } from '../../../packages/engine/src/units/index.ts'
import { id } from '../../../packages/engine/src/identifier.ts'
import { value } from '../../../tests/support/operation.ts'
import { fixture, reference } from './triangle.mts'
import c from './contract.cases.json' with { type: 'json' }

const text = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const near = (a: number, b: number, e = 1e-10) =>
  assert.ok(Math.abs(a - b) <= e, JSON.stringify({ a, b, e }))
function xyz(a: Vector3, b: number[], e = 1e-10) {
  assert.equal(b.length, 3)
  near(a.distanceTo(new Vector3().fromArray(b)), 0, e)
}
const output = z.strictObject({ from: id, output: id })
const input = z.strictObject({ input: id })
const source = z.strictObject({
  kind: z.literal('animation.source'),
  version: z.literal(1),
  id,
  library: z.literal('garden@1'),
  inputs: z.strictObject({
    plant: z.strictObject({ asset: id, revision: z.int().nonnegative(), output: id }),
    angle: z.strictObject({ source: id, unit: z.literal('deg'), clock: id }),
  }),
  program: z.strictObject({
    version: z.literal(1),
    compose: z
      .array(z.strictObject({ use: z.string(), options: z.record(z.string(), z.unknown()) }))
      .min(1)
      .max(1024),
  }),
  outputs: z.strictObject({ stem: output, sockets: output }),
})
// Only the five option schemas and public result names in the reed example are needed for this check.
const defs = library({
  'plant.chain@1': defineFeature(z.strictObject({ id, segments: z.literal(2) }), (o) => ({
    ...o,
    port: 'skeleton',
  })),
  'pose.drive@1': defineFeature(
    z.strictObject({ id, skeleton: output, channels: z.strictObject({ bend: input }) }),
    (o) => ({ ...o, port: 'local' }),
  ),
  'pose.forward@1': defineFeature(z.strictObject({ id, pose: output }), (o) => ({
    ...o,
    port: 'resolved',
  })),
  'skin.bind@1': defineFeature(
    z.strictObject({ id, geometry: input, skeleton: output, weights: id, bindPose: z.literal('rest') }),
    (o) => ({ ...o, port: 'binding' }),
  ),
  'deform.skin@1': defineFeature(
    z.strictObject({ id, geometry: input, binding: output, pose: output }),
    (o) => ({ ...o, port: 'geometry' }),
  ),
})

test('A | actual source, codecs, public output and the 01 wrong-port counterexample', () => {
  const doc = source.parse(JSON.parse(text(c.A.source)))
  const quoted = text('proposal-v2.ko.md').split('```json\n')[1].split('\n```')[0]
  assert.deepEqual(doc, JSON.parse(quoted))
  const { plant } = doc.inputs
  assert.deepEqual([plant.asset, plant.revision, plant.output], c.A.geometry)
  assert.equal(doc.library, c.A.library)
  for (const format of ['json', 'yaml'] as const) {
    const encoded = value(declarationWriter(format)(doc))
    const decoded = source.parse(value(declarationSource(encoded, format).read()))
    assert.deepEqual(decoded, doc)
    for (const reverse of [false, true]) {
      const program = structuredClone(decoded.program)
      if (reverse) program.compose.reverse()
      const expanded = defs.expand(program)
      const ports = new Map(expanded.map((p) => [p.id, p.port]))
      assert.equal(ports.size, expanded.length)
      const axis = expanded.find((p) => p.port === 'skeleton')!
      assert.deepEqual([doc.id, [axis.id, axis.port], 1, 1], c.A.skeleton)
      const edges: string[][] = []
      const graph = new Map<string, string[]>()
      for (const entry of expanded) {
        const deps: string[] = []
        for (const prop of Object.values(entry)) {
          const r = output.safeParse(prop)
          if (!r.success) continue
          assert.equal(ports.get(r.data.from), r.data.output)
          deps.push(r.data.from)
          edges.push([r.data.from, entry.id])
        }
        graph.set(entry.id, deps)
      }
      assert.deepEqual(edges.sort(), structuredClone(c.A.edges).sort())
      const order = executionOrder(graph)
      assert.ok(edges.every(([a, b]) => order.indexOf(a) < order.indexOf(b)))
      assert.deepEqual(
        Object.values(doc.outputs).map((r) => ports.get(r.from)),
        ['geometry', 'resolved'],
      )
      const i = program.compose.findIndex((p) => p.options.id === 'flex')
      program.compose[i].options.pose = { from: 'bent', output: 'local' }
      const changed = defs.expand(program)[i]
      assert.ok('pose' in changed)
      assert.equal(ports.get(changed.pose.from), changed.pose.output)
      assert.notEqual(changed.pose.output, 'resolved')
      assert.deepEqual(
        ['program', 'compose', i, 'options', 'pose', 'output'],
        reverse ? ['program', 'compose', 0, 'options', 'pose', 'output'] : c.A.wrongPort,
      )
    }
  }
})

const axis = new Vector3(0, 0, 1)
const rotation = (degrees: number) => new Quaternion().setFromAxisAngle(axis, (degrees * Math.PI) / 180)
test('B | mask, clip independence, noncommuting local delta and positive scale ratio', () => {
  const { B } = c
  const schema = { s: z.number().min(0).max(1) }
  const blend = value(compile(math.multiply(inputs(schema).s, B.mask), { inputs: schema }))
  const key = (t: number, n: number) => a.keyframe(seconds(t), quantity('deg', n))
  const lower = a.compileTrack(a.track('deg', key(0, 0), key(1, 20)))
  for (const [i, t] of B.time.entries()) {
    const w = value(execute(blend, { inputs: { s: B.strength[i] } }))
    near((rotation(0).slerp(rotation(90), w).angleTo(new Quaternion()) * 180) / Math.PI, B.upperDeg[i])
    near(value(lower.read(t)).value, B.lowerDeg[i])
  }
  const base = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2)
  const target = new Quaternion(0.5, -0.5, 0.5, 0.5)
  const delta = base.clone().invert().multiply(target)
  xyz(new Vector3(1, 0, 0).applyQuaternion(base.clone().multiply(delta)), B.rotatedX)
  xyz(new Vector3(1, 0, 0).applyQuaternion(delta.clone().multiply(base)), [0, 1, 0])
  const q = rotation(90)
  xyz(
    new Vector3(1, 0, 0).applyQuaternion(q.clone().slerp(new Quaternion(-q.x, -q.y, -q.z, -q.w), 0.5)),
    [0, 1, 0],
  )
  const scale = new Vector3(1, 2, 4)
  const ratio = new Vector3(2, 1, 8).divide(scale)
  xyz(scale.multiply(new Vector3(1, 1, 1).lerp(ratio, 0.5)), B.halfScale)
})

test('C | independent GLB, carrier transform, rotation order and normal', async () => {
  const { C } = c
  for (const [index, order] of C.orders.entries()) {
    const reversed = index === 1
    const data = fixture({ reversed, pivotX: 1, meshX: 7 })
    const n = new DataView(data).getUint32(12, true)
    const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, n)))
    assert.deepEqual(doc.skins[0].joints, order)
    const p = await reference(data)
    xyz(p(0.5)[0], C.mid, 1e-6)
    xyz(p(1)[0], C.end, 1e-6)
    xyz((await reference(fixture({ reversed, parentX: 10 })))(1)[0], C.parent, 1e-6)
    xyz((await reference(fixture({ reversed, turn: true })))(1)[0], C.turn, 1e-6)
  }
  const n = new Matrix3().getNormalMatrix(new Matrix4().makeScale(2, 1, 1))
  xyz(new Vector3(1, 1, 0).applyNormalMatrix(n), C.normal)
})
test('D | sculpt once, both UV islands, three source corners, bounds and picking', () => {
  const { D } = c
  const frame = a.space('Plant', 'm')
  const root = a.skeleton(frame, a.joint('Root', null))
  const plant = a.skeleton(root, a.joint('Stem', 'Root', a.turn('z', a.drive('bend', 'deg'))))
  const model = a.compileSkeleton(plant)
  const bend = value(model.read({ bend: quantity('deg', D.bendDeg) }))
  const q = new Quaternion(...bend.joints.Stem.rotation)
  const pos = (key: string) => new Vector3().fromArray(D.positions[key as keyof typeof D.positions])
  const center = pos(D.edit.vertex)
  const edit = new Vector3().fromArray(D.edit.offset)
  const result = new Map<string, Vector3>()
  const changed: string[] = []
  for (const [k, u] of Object.entries(D.u)) {
    const v = pos(k)
    const falloff = Math.max(0, 1 - v.distanceTo(center) / D.edit.radius)
    if (falloff > 0) {
      changed.push(k)
      v.addScaledVector(edit, falloff)
    }
    result.set(k, v.clone().lerp(v.clone().applyQuaternion(q), u))
  }
  assert.deepEqual(changed, [D.edit.vertex])
  const box = new Box3().setFromPoints([...result.values()])
  xyz(box.min, D.bounds[0])
  xyz(box.max, D.bounds[1])
  const keys = D.faces.flat()
  assert.deepEqual(
    keys.flatMap((k, i) => (k === D.edit.vertex ? [i] : [])),
    D.seamCorners,
  )
  for (const i of D.seamCorners) xyz(result.get(keys[i])!, D.bentB)
  const uv = D.seamCorners.map((i) => [D.positions.B[0] - (i < 6 ? 0 : 1), D.positions.B[1] * 2])
  assert.deepEqual(uv, D.seamUV)
  const point = D.faces[2].reduce((sum, k) => sum.add(result.get(k)!), new Vector3()).divideScalar(3)
  xyz(point, D.face2Center)
  const u = 0.75 * D.u.A + 0.25 * D.u.B
  assert.deepEqual([1 - u, u], D.splitAB)
})

// Use the existing public rigid rig as a cross-check. Each target here is a constant guide.
function solve(height: number, length: number, goal: Vector3) {
  const arm = a.skeleton(
    a.space('Body', 'm'),
    a.joint('Pivot', null, a.offset('m', 0, height, 0)),
    a.joint('Hinge', 'Pivot', a.offset('m', length, 0, 0)),
    a.joint('End', 'Hinge', a.offset('m', length, 0, 0)),
    a.joint('Guide', null, a.offset('m', 0, goal.y, goal.z), a.slide('x', a.drive('x', 'm'))),
  )
  const key = (t: number) => a.keyframe(seconds(t), quantity('m', goal.x))
  const animation = a.clip(a.channel('x', a.track('m', key(0), key(1))))
  const base = partial(a.rig<typeof arm, typeof animation>, arm)
  const rig = pipe(animation, base)
  const plan = a.compileRig(
    a.constrain(rig, a.reach(a.twoBone('Pivot', 'Hinge', 'End', 'z'), 'Guide', 'reject')),
  )
  return new Vector3(...value(plan.read(0)).joints.End.position)
}
test('E | two body sizes, grip, surface normals, clearance, root and event timeline', () => {
  const { E } = c
  const hand = new Vector3().fromArray(E.grip).add(new Vector3(E.bikeX - E.bodyX, 0, 0))
  for (const body of E.bodies) {
    const wrist = solve(body.shoulder, body.arm, hand)
    near(wrist.distanceTo(hand), 0)
    for (const [i, slope] of E.slopes.entries()) {
      const n = new Vector3(-slope, 1, 0).normalize()
      const ground = new Vector3(E.footX, E.footX * slope, 0)
      const foot = ground.clone().addScaledVector(n, E.clearance)
      xyz(foot, E.footGoals[i])
      near(solve(body.hip, body.leg, foot).addScaledVector(n, -E.clearance).distanceTo(ground), 0)
    }
  }
  near(Math.min(E.root.wallX - E.root.radius, E.root.intent), E.root.accepted)
  const ticks = [0.25, 0.75, 1.25, 1.75].map((t) => t * 60)
  assert.deepEqual(ticks, E.stepTicks)
  const restored = ticks.filter((t) => t > E.saveTick)
  assert.deepEqual(restored, [75, 105])
  assert.deepEqual(
    [2.25, 2.75].map((t) => 60 * t),
    E.handoffTicks,
  )
})

test('F | valid joints can have a singular blend, valid sums do not establish identity', () => {
  const a = new Matrix4(),
    b = new Matrix4().makeRotationZ(Math.PI)
  near(a.determinant(), 1)
  near(b.determinant(), 1)
  const blend = new Matrix4().fromArray(a.elements.map((v, i) => (v + b.elements[i]) * 0.5))
  assert.ok(Math.abs(blend.determinant()) < c.F.detRelativeMin)
  assert.ok(Math.abs(1 - 0.2 - 0.2) > c.F.sumTolerance)
  assert.equal(0.3 + 0.7, 1)
})

test('G | accepted versions, motion sign and exact byte counts (arithmetic only)', () => {
  const { G } = c
  const views = ['A', 'B', 'C']
  const last = new Map<string, { id: number; x: number }>()
  const uv = (x: number, camera = 0) => 0.5 + (x - camera) / G.worldWidth
  for (const frame of G.samples) {
    if (frame.id === 13) last.clear()
    const history = views.map((name, i) => {
      if (!frame.take.includes(name)) return null
      const prior = last.get(name)
      if (frame.id === 12) {
        assert.ok(prior)
        near(uv(frame.x) - uv(prior.x), G.motion12[i])
      }
      last.set(name, frame)
      return prior?.id ?? null
    })
    assert.deepEqual(history, frame.previous)
  }
  near(uv(0.1) - uv(0), G.morphOnly)
  near(uv(0, 0.1) - uv(0), G.cameraOnly)
  assert.equal(12 * 4 * G.upload.vertices, G.upload.surfaceBytes)
  assert.equal(12 * 4 * G.upload.joints, G.upload.paletteBytes)
  for (const p of Object.values(G.device)) {
    assert.ok(p.samples >= views.length + 1 + p.pendingGroups)
    assert.ok(G.upload.surfaceBytes * p.samples < p.bytes)
  }
})
