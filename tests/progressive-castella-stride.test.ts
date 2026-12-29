import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, type Mesh, type Vec3 } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { quat, transform } from 'everlight-engine/spatial'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { bindStride, period, strideAt } from '../examples/procedural-modeling/castella/stride.ts'
import { walkingClock } from '../examples/procedural-modeling/castella/walk.ts'

test('Castella | a stop at any point of the stride plants all four hooves and resumes continuously', () => {
  for (let i = 0; i < 100; i++) {
    const clock = walkingClock()
    const t = (period * i) / 100
    clock.toggle(t)
    assert.equal(clock.read(t), t)
    const frozen = clock.read(t + 1)
    assert.ok(frozen >= t && frozen <= t + period / 2 + 1e-6)
    assert.ok(clock.standing(t + 1))
    assert.ok(strideAt(frozen).feet.every((foot) => foot.planted))
    assert.equal(clock.read(t + 5), frozen)
    clock.toggle(t + 5)
    assert.equal(clock.standing(t + 5), false)
    assert.ok(Math.abs(clock.read(t + 5) - frozen) < 1e-9)
    assert.ok(Math.abs(clock.read(t + 6) - frozen - 1) < 1e-9)
  }
})

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

const source = read(readModelProjectSync(castellaProject('legs')))
const plan = read(compileModelProject(source))
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

test('Castella | lateral walk keeps two supports, link lengths and continuous joint paths', () => {
  const start = strideAt(0)
  const contacts: [string, number][] = []
  let previous = strideAt(-period / 400)
  for (let i = 0; i < 400; i++) {
    const pose = strideAt((period * i) / 400)
    assert.ok(pose.feet.filter((f) => f.planted).length >= 2)
    for (const [k, foot] of pose.feet.entries()) {
      const { hip, knee, ankle } = foot,
        rest = start.feet[k]
      if (foot.planted && !previous.feet[k].planted) contacts.push([foot.key, i])
      assert.equal(foot.residual, 0)
      assert.ok(Math.abs(distance(hip, knee) - distance(rest.hip, rest.knee)) < 1e-9)
      assert.ok(Math.abs(distance(knee, ankle) - distance(rest.knee, rest.ankle)) < 1e-9)
      assert.ok(distance(previous.feet[k].knee, knee) < 0.014)
      assert.ok(distance(previous.feet[k].ankle, ankle) < 0.01)
    }
    previous = pose
  }
  assert.deepEqual(
    contacts.map((c) => c[0]),
    ['HL', 'FL', 'HR', 'FR'],
  )
  for (const [i, phase] of [0, 0.14, 0.5, 0.64].entries())
    assert.ok(Math.abs(contacts[i][1] / 400 - phase) < 0.003)
  const end = strideAt(period)
  assert.equal(end.distance, 0.56)
  for (const [i, foot] of end.feet.entries()) assert.ok(distance(foot.knee, start.feet[i].knee) < 1e-9)
})

test('Castella | forefeet support longer, fold early, and extend before landing', () => {
  const samples = Array.from({ length: 400 }, (_, i) => strideAt((period * (i + 0.5)) / 400))
  for (const [index, { front }] of samples[0].feet.entries()) {
    const foot = samples.map((pose) => pose.feet[index])
    const stance = foot.filter((f) => f.planted)
    const duty = stance.length / samples.length
    assert.equal(duty, front ? 0.72 : 0.68)
    const peak = foot.reduce((a, b) => (a.ankle[1] > b.ankle[1] ? a : b))
    const crest = (peak.phase - duty) / (1 - duty)
    assert.ok(front ? crest < 0.44 : crest > 0.5)
    if (front) {
      const angle = ({ hip, knee, ankle }: typeof peak) => {
        const a = distance(hip, knee),
          b = distance(knee, ankle)
        return (Math.acos((a * a + b * b - distance(hip, ankle) ** 2) / (2 * a * b)) * 180) / Math.PI
      }
      assert.ok(angle(peak) < 120)
      assert.ok(stance.every((f) => angle(f) > 160))
      assert.ok(foot.filter((f) => f.phase > 0.97).every((f) => angle(f) > 155))
    }
  }
})

test('Castella | the pelvis leads the shoulders and the head follows a smaller, delayed nod', () => {
  const samples = Array.from({ length: 200 }, (_, i) => {
    const { body } = strideAt((period * i) / 200)
    const neck = quat.multiply(body.rotation, body.neck)
    const gaze = quat.multiply(neck, body.head)
    return {
      hip: transform.applyPoint(body.matrix, [0, 0.87, 0.261])[0],
      shoulder: transform.applyPoint(body.matrix, [0, 0.87, -0.263])[0],
      neck: quat.rotateVector(neck, [0, 0, -1])[1],
      head: quat.rotateVector(gaze, [0, 0, -1])[1],
    }
  })
  const peak = (values: number[]) => values.indexOf(Math.max(...values))
  const pelvis = peak(samples.map((s) => -s.hip))
  const shoulder = peak(samples.map((s) => -s.shoulder))
  assert.ok(shoulder - pelvis > 20 && shoulder - pelvis < 42)
  for (const from of [0, 100]) {
    const half = samples.slice(from, from + 100)
    const neck = half.map((s) => s.neck),
      head = half.map((s) => s.head)
    assert.ok(peak(neck) > 28 && peak(neck) < 48)
    assert.ok(peak(head) > peak(neck) && peak(head) - peak(neck) < 15)
    assert.ok(Math.max(...head) > 0.02 && Math.max(...head) < 0.6 * Math.max(...neck))
  }
})

// Inspect the actual hoof geometry after skinning, not just the requested IK target.
function sole(mesh: Mesh, side: number, distance: number): Vec3 {
  const p = mesh.positions
  let y = Infinity,
    x = 0,
    z = 0,
    count = 0
  for (let i = 0; i < p.length; i += 3)
    if (p[i] * side > 0) {
      y = Math.min(y, p[i + 1])
      x += p[i]
      z += p[i + 2]
      count++
    }
  return [x / count, y, z / count - distance]
}

for (const preview of [true, false])
  test(
    'Castella | planted hooves remain fixed and swing clears the floor · ' +
      (preview ? 'preview' : 'full'),
    () => {
      const { meshes } = modelWorld(read(plan.evaluate(source.root.values, preview)).artifact)
      const copy = structuredClone(meshes)
      const animate = bindStride(meshes)
      const anchors = new Map<string, Vec3>()
      const lifted = new Set<string>()
      for (let i = 0; i <= 100; i++) {
        const pose = strideAt((period * i) / 100)
        const moved = animate(pose)
        for (const foot of pose.feet) {
          const name = foot.front ? 'forelegs_hoof' : 'hindlegs_hoof'
          const contact = sole(
            moved.find((m) => m.id === name)!,
            foot.side,
            pose.distance,
          )
          assert.ok(contact[1] >= -1e-6)
          if (foot.planted) {
            assert.ok(Math.abs(contact[1]) < 1e-6)
            if (!anchors.has(foot.key)) anchors.set(foot.key, contact)
            assert.ok(distance(anchors.get(foot.key)!, contact) < 1e-6)
          } else {
            anchors.delete(foot.key)
            if (contact[1] > 0.06) lifted.add(foot.key)
          }
        }
      }
      assert.equal(lifted.size, 4)
      const pose = strideAt(0.85 * period)
      for (const [i, mesh] of animate(pose).entries()) {
        const base = meshes[i]
        assert.equal(mesh.indices, base.indices)
        if (!mesh.id.includes('legs_')) assert.equal(mesh, base)
        else {
          assert.ok(mesh.normals.every(Number.isFinite))
          assert.ok(mesh.tangents?.every(Number.isFinite))
          // Shoulder caps remain embedded in the trunk even when x crosses zero.
          for (let j = 0; j < base.positions.length; j += 3)
            if (base.positions[j + 1] > 0.87) {
              const p = base.positions
              const anchor = transform.applyPoint(pose.body.matrix, [p[j], p[j + 1], p[j + 2]])
              for (let a = 0; a < 3; a++) assert.ok(Math.abs(mesh.positions[j + a] - anchor[a]) < 1e-6)
            }
        }
      }
      assert.deepEqual(meshes, copy)
    },
  )
