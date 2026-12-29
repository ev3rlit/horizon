import assert from 'node:assert/strict'
import test from 'node:test'
import * as host from '@everlight/rendering/host'
import * as authoring from 'everlight-engine/authoring'
import * as modeling from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { castellaProject, type Stage } from '../examples/procedural-modeling/castella/design.ts'
import { castellaMotion, idleAt } from '../examples/procedural-modeling/castella/idle.ts'
import { bindTailCoat } from '../examples/procedural-modeling/castella/coat.ts'
import { animateCastella } from '../examples/procedural-modeling/castella/walk.ts'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

function rig(stage: Stage, edits: Record<string, number> = {}, preview = false) {
  const source = read(authoring.readModelProjectSync(castellaProject(stage)))
  const plan = read(modeling.compileModelProject(source))
  const model = read(plan.evaluate({ ...source.root.values, ...edits }, preview))
  const meshes = host.modelWorld(model.artifact).meshes.map(bindTailCoat)
  return { meshes, pose: castellaMotion(meshes, model) }
}

function positions(meshes: readonly host.Mesh[], id: string) {
  const mesh = meshes.find((m) => m.id === id)
  assert.ok(mesh, id)
  return mesh.positions
}

test('Castella | editing a walking calf preserves the footfall and independent blink', () => {
  const source = read(authoring.readModelProjectSync(castellaProject()))
  const plan = read(modeling.compileModelProject(source))
  const sample = (neckLength: number) => {
    const body = read(plan.evaluate({ ...source.root.values, neckLength }, false))
    const rest = host.modelWorld(body.artifact)
    const pose = animateCastella(rest, body)
    assert.ok(pose)
    const open = pose(0, 0.35)
    const blink = pose(1.24, 0.35)
    assert.equal(positions(open.meshes, 'forelegs_hoof'), positions(blink.meshes, 'forelegs_hoof'))
    assert.notDeepEqual(positions(open.meshes, 'eyes_line'), positions(blink.meshes, 'eyes_line'))
    assert.notDeepEqual(
      positions(open.meshes, 'forelegs_hoof'),
      positions(pose(1.24, 0.55).meshes, 'forelegs_hoof'),
    )
    return blink
  }
  const low = sample(345)
  const high = sample(765)
  for (const id of ['forelegs_hoof', 'hindlegs_hoof'])
    assert.deepEqual(positions(low.meshes, id), positions(high.meshes, id))
  const eyeHeight = (frame: host.RenderWorld) => {
    const eye = frame.instances.find((part) => part.mesh === 'eyes_line')!
    const p = positions(frame.meshes, eye.mesh)
    const point: host.Vec3 = [p[0], p[1], p[2]]
    return eye.position[1] + (eye.rotation ? host.rotate(eye.rotation, point) : point)[1]
  }
  assert.ok(eyeHeight(high) - eyeHeight(low) > 0.41)
})

function travel(a: Float32Array, b: Float32Array, select: (x: number, y: number) => boolean) {
  let max = -1
  for (let i = 0; i < a.length; i += 3) {
    if (!select(a[i], a[i + 1])) continue
    max = Math.max(max, Math.hypot(b[i] - a[i], b[i + 1] - a[i + 1], b[i + 2] - a[i + 2]))
  }
  assert.ok(max >= 0, 'no matching vertices or non-finite displacement')
  return max
}

test('Castella | two complete blinks open between closures and follow the edited eye frame', () => {
  for (const offset of [0, 11.72]) {
    assert.deepEqual(
      [4.45, 4.63, 4.9, 5.06, 5.33].map((t) => idleAt(t + offset).blink),
      [0, 1, 0, 1, 0],
    )
  }
  const span = (p: Float32Array) => {
    const y = p.filter((_, i) => i % 3 === 1)
    return Math.max(...y) - Math.min(...y)
  }
  for (const [neckLength, eyeSize] of [
    [345, 26],
    [765, 55],
  ]) {
    const { meshes, pose } = rig('face', { neckLength, eyeSize })
    assert.ok(pose)
    const open = positions(meshes, 'eyes_line')
    const radius = eyeSize / 1000
    assert.equal(positions(pose(4.9), 'eyes_line'), open)
    for (const t of [4.63, 5.06]) {
      const frame = pose(t)
      const closed = positions(frame, 'eyes_line')
      assert.ok(span(closed) < span(open) * 0.5)
      const distance = travel(open, closed, () => true)
      assert.ok(distance > radius && distance < 2 * radius)
      const glint = travel(positions(meshes, 'eyes_glint'), positions(frame, 'eyes_glint'), () => true)
      assert.ok(glint > 0.3 * radius && glint < 0.6 * radius)
    }
  }
})

test('Castella | ears listen independently on the partial head, with both roots fixed', () => {
  assert.equal(rig('neck').pose, undefined)
  const { meshes, pose } = rig('head', { neckLength: 765 }, true)
  assert.ok(pose)
  const rest = positions(meshes, 'ears_velvet')
  for (const [t, side] of [
    [0.57, -1],
    [4.15, 1],
  ]) {
    const bent = positions(pose(t), 'ears_velvet')
    assert.equal(
      travel(rest, bent, (x) => Math.abs(x) < 0.13),
      0,
    )
    assert.equal(
      travel(rest, bent, (x) => side * x < 0),
      0,
    )
    assert.ok(travel(rest, bent, (x) => side * x > 0.23) > 0.02)
  }
})

test('Castella | the swish reaches the tip after the shaft without detaching the brush', () => {
  assert.ok(idleAt(1.7).base > 0 && idleAt(1.7).middle === 0)
  assert.ok(idleAt(1.8).middle > 0 && idleAt(1.8).tip === 0)
  assert.ok(idleAt(1.95).tip > 0)
  const { meshes, pose } = rig('finish')
  assert.ok(pose)
  const shaft = positions(meshes, 'tail_honey'),
    brush = positions(meshes, 'tail_tuft')
  // Follow the same two overlapping cross-sections, even after they rotate.
  const joint = (rest: Float32Array, y: number) => {
    const indices: number[] = []
    for (let i = 0; i < rest.length; i += 3) if (Math.abs(rest[i + 1] - y) < 0.0001) indices.push(i)
    assert.ok(indices.length)
    return (p: Float32Array) =>
      [0, 1, 2].map((k) => indices.reduce((s, i) => s + p[i + k], 0) / indices.length)
  }
  const stemEnd = joint(shaft, 0.552),
    brushStart = joint(brush, 0.551)
  for (const t of [2.4, 3.01, 7.02]) {
    const moving = pose(t)
    const stem = positions(moving, 'tail_honey'),
      tuft = positions(moving, 'tail_tuft')
    assert.equal(
      travel(shaft, stem, (_, y) => y > 0.97),
      0,
    )
    assert.ok(travel(brush, tuft, (_, y) => y < 0.43) > 0.03)
    const end = stemEnd(stem)
    assert.ok(Math.hypot(...brushStart(tuft).map((x, i) => x - end[i])) < 0.004)
  }
})

test('Castella | idle poses leave the authored meshes intact and reuse them at rest', () => {
  const { meshes, pose } = rig('finish')
  assert.ok(pose)
  const original = structuredClone(meshes)
  assert.equal(pose(0), meshes)
  for (const t of [0.57, 1.24, 2.4]) {
    const moving = pose(t)
    assert.notEqual(moving, meshes)
    assert.equal(positions(moving, 'barrel_coat'), positions(meshes, 'barrel_coat'))
    for (const [i, mesh] of moving.entries()) {
      if (mesh === meshes[i]) continue
      assert.equal(mesh.indices, meshes[i].indices)
      assert.ok(mesh.positions.every(Number.isFinite) && mesh.normals.every(Number.isFinite))
      assert.ok(mesh.tangents?.every(Number.isFinite))
    }
  }
  assert.equal(pose(5.5), meshes)
  assert.deepEqual(meshes, original)
})

test('Castella | tail spots keep their rest coordinates through a swish', () => {
  for (const preview of [false, true]) {
    const { meshes, pose } = rig('finish', {}, preview)
    assert.ok(pose)
    const stem = (rows: readonly host.Mesh[]) => rows.find((m) => m.id === 'tail_honey')!
    const { positions, uvs, colors } = stem(meshes)
    assert.ok(uvs && colors)
    for (let i = 0; i < positions.length / 3; i++) {
      assert.equal(uvs[i * 2], positions[i * 3])
      assert.equal(uvs[i * 2 + 1], positions[i * 3 + 1])
      // Vertex colours are stored as UNORM8 in the scene buffer.
      const red: number = colors[i * 4]
      assert.ok(red >= 0 && red <= 1)
      const depth = 0.3 + (0.4 * Math.round(255 * red)) / 255
      assert.ok(Math.abs(positions[i * 3 + 2] - depth) < 0.0008)
    }
    for (const t of [2.52, 3.15, 7.06]) {
      const moved = stem(pose(t))
      assert.notEqual(moved.positions, positions)
      assert.equal(moved.uvs, uvs)
      assert.equal(moved.colors, colors)
    }
  }
})
