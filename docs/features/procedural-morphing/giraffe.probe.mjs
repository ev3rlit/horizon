// node --import tsx docs/features/procedural-morphing/giraffe.probe.mjs
// CPU geometry used by film.ts. No environment, camera, material evaluation or renderer cache.
import assert from 'node:assert/strict'
import * as authoring from 'everlight-engine/authoring'
import * as geometry from 'everlight-engine/geometry'
import * as modeling from 'everlight-engine/modeling'
import * as host from '@everlight/rendering/host'
import { transform } from 'everlight-engine/spatial'
import { castellaProject, pollZ } from '../../../examples/procedural-modeling/castella/design.ts'
import { bindPortrait } from '../../../examples/procedural-modeling/castella/coat.ts'
import { groom } from '../../../examples/procedural-modeling/castella/groom.ts'
import { growPose, moment } from '../../../examples/procedural-modeling/castella/growth.ts'
import { shoulders } from '../../../examples/procedural-modeling/castella/mantle.ts'
import { strideAt } from '../../../examples/procedural-modeling/castella/stride.ts'
import { bindThroat, throatCuts } from '../../../examples/procedural-modeling/castella/throat.ts'
import { animateCastella } from '../../../examples/procedural-modeling/castella/walk.ts'

function get(r) {
  assert.ok(r.ok, JSON.stringify(r.error))
  return r.value
}
const src = get(authoring.readModelProjectSync(castellaProject()))
const plan = get(modeling.compileModelProject(src))
const model = get(plan.evaluate(src.root.values, false))
const { neckLength } = model.dimensions
assert.equal(neckLength, 565)
const skin = groom(host.modelWorld(model.artifact), neckLength)
const rest = { ...skin, meshes: skin.meshes.map(bindPortrait) }
const walk = animateCastella(rest, model)
const present = bindThroat(rest, model)
const seed = present(rest)
const { base, rim } = throatCuts(rest, neckLength)
const mesh = (scene, id) => scene.meshes.find((m) => m.id === id)
const row = (scene, id) => scene.instances.find((r) => r.mesh === id)
const xyz = (a, i) => Array.from(a.subarray(i * 3, i * 3 + 3))
const distance = (a, b) => Math.hypot(...geometry.sub(a, b))
const point = (scene, id) => {
  const { position, rotation, scale = 1 } = row(scene, id)
  const s = typeof scale === 'number' ? [scale, scale, scale] : scale
  const matrix = transform.trs(position, rotation, s)
  return (p) => transform.applyPoint(matrix, p)
}
const body = 'barrel_coat',
  head = 'head_honey',
  throat = 'throat_coat',
  hair = 'throat_down_coat'
function edge(scene, id, ring, joint = scene) {
  const p = point(scene, id)
  const a = mesh(scene, id).positions,
    b = mesh(joint, throat).positions
  const offset = id === body ? 0 : b.length / 3 - ring.length
  return Math.max(...ring.map((i, j) => distance(p(xyz(a, i)), xyz(b, j + offset))))
}
function diameter(scene) {
  const p = point(scene, body)
  const xs = base.map((i) => p(xyz(mesh(scene, body).positions, i))[0])
  return Math.max(...xs) - Math.min(...xs)
}

// Rebuild the sampling address on the rest throat, then check the midpoint
// of the two root vertices against the deformed triangle, including the recessed root.
const sample = modeling.surfaceSampler(mesh(seed, throat))
function rootError(scene, scale) {
  const fur = mesh(scene, hair).positions,
    skin = mesh(scene, throat)
  const count = fur.length / 9
  assert.equal(count, 1250)
  let error = 0
  for (let i = 0; i < count; i++) {
    const noise = (b) => host.halton(i + 1, b)
    const { face } = sample((i + noise(2)) / count, noise(3), noise(5))
    const u = Math.sqrt(noise(3)),
      v = noise(5)
    const weights = [1 - u, u * (1 - v), u * v]
    const at = (a) =>
      [0, 1, 2].map((k) =>
        weights.reduce((sum, w, j) => sum + w * a[3 * skin.indices[3 * face + j] + k], 0),
      )
    const root = geometry.mul(geometry.add(xyz(fur, 3 * i), xyz(fur, 3 * i + 1)), 0.5)
    const inset = geometry.mul(geometry.unit(at(skin.normals)), 0.00035 * scale)
    error = Math.max(error, distance(root, geometry.sub(at(skin.positions), inset)))
  }
  return error
}

for (const t of [5.6, 11.9]) {
  const { body: shape, glance, travel } = moment(t)
  const pose = walk(t, travel)
  const axis = geometry.sub(point(pose, head)([0, 1.675, pollZ]), point(pose, body)(shoulders))
  const grow = (changes) => growPose(pose, { ...shape, ...changes }, neckLength, glance, travel, rest)
  const grown = grow({})
  const displayed = present(grown)
  const wide = present(grow({ neckWidth: 1 }))
  const short = present(grow({ neckExtension: shape.neckExtension - 0.1 }))
  const again = present(grow({}))
  const support = strideAt(travel)
    .feet.filter((f) => f.planted)
    .map((f) => f.key)
  assert.ok(support.length >= 2)
  const ratio = diameter(displayed) / diameter(wide)
  assert.ok(Math.abs(ratio - shape.neckWidth) < 0.03)
  assert.deepEqual(row(wide, head), row(displayed, head))
  assert.deepEqual(mesh(wide, head).positions, mesh(displayed, head).positions)
  const drop = row(displayed, head).position[1] - row(short, head).position[1]
  assert.ok(Math.abs(drop - 0.1 * shape.stature) < 1e-6)
  for (const id of ['forelegs_hoof', 'hindlegs_hoof']) {
    assert.deepEqual(row(displayed, id), row(short, id))
    assert.deepEqual(mesh(displayed, id).positions, mesh(short, id).positions)
  }
  for (const id of [body, head, throat, hair]) {
    const m = mesh(displayed, id)
    assert.deepEqual(m.positions, mesh(again, id).positions)
    for (const key of ['indices', 'uvs', 'colors']) assert.equal(m[key], mesh(wide, id)[key])
  }
  const errorsM = [
    edge(displayed, body, base),
    edge(displayed, head, rim),
    rootError(displayed, shape.stature),
  ]
  assert.ok(errorsM.every((e) => e < 1e-6))
  // Negative controls only: pair this frame with a bridge built before a width
  // edit at the same time, or with a bridge lagging the walk by one frame.
  const staleWidthM = edge(wide, body, base, displayed)
  assert.ok(staleWidthM > 1e-6)
  const last = t - 1 / 60
  const prev = moment(last)
  const prior = walk(last, prev.travel)
  const delayed = present(growPose(prior, prev.body, neckLength, prev.glance, prev.travel, rest))
  const lagM = edge(displayed, head, rim, delayed)
  if (t === 5.6) assert.ok(lagM > 1e-6)
  // Count output payload with new array identities, not allocations or GPU traffic.
  const bytes = (before, after) =>
    after.meshes.reduce(
      (sum, m) =>
        sum +
        ['positions', 'normals', 'tangents'].reduce(
          (n, k) => n + (m[k] && mesh(before, m.id)?.[k] !== m[k] ? m[k].byteLength : 0),
          0,
        ),
      0,
    )
  console.log({
    t,
    support,
    axis,
    widthInput: shape.neckWidth,
    visibleWidthRatio: ratio,
    headDropM: drop,
    errorsM,
    staleWidthM,
    lagM,
    grownBytes: bytes(pose, grown),
    bridgeBytes: bytes(grown, displayed),
    forcedRepeatBytes: bytes(displayed, again),
  })
}
