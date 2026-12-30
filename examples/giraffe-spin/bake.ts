import { bindThroat } from '../procedural-modeling/castella/throat.ts'
import { MeshoptSimplifier as simplify } from 'meshoptimizer'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { modelWorld, type RenderWorld, type Vec3 } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { transform } from 'everlight-engine/spatial'
import { shoulders } from '../procedural-modeling/castella/mantle.ts'
import { castellaProject, pollZ } from '../procedural-modeling/castella/design.ts'
import { groom } from '../procedural-modeling/castella/groom.ts'
import { growPose, growth } from '../procedural-modeling/castella/growth.ts'
import { gait } from '@everlight/locomotion'
import { bakeAbilities, servingsPerAdult } from './abilities.ts'
import { bindGrowth } from '../procedural-modeling/castella/presentation.ts'
import { period, strideAt, legJoints } from '../procedural-modeling/castella/stride.ts'
import { animateCastella } from '../procedural-modeling/castella/walk.ts'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
// HL → HR → FR → FL. Keep the validated contacts and rest joints.
const gallop = gait.define(1, [
  gait.limb('HL', 0, 0.31),
  gait.limb('HR', 0.83, 0.31),
  gait.limb('FR', 0.655, 0.33),
  gait.limb('FL', 0.39, 0.325),
])
const athletics = {
  legs: legJoints.map(({ key, rest }) => ({
    ...gallop.limbs.find((l) => l.key === key)!,
    joints: rest.map(([, y, z]) => [-z, y]),
  })),
}

const source = read(readModelProjectSync(castellaProject()))
const model = read(read(compileModelProject(source)).evaluate(source.root.values, true))
const proportions = bindGrowth(model)
const shape = (age: number) => ({ ...growth(age), ...proportions(age) })
const rest = groom(modelWorld(model.artifact))
const animate = animateCastella(rest, model)!

const present = bindThroat(rest, model)
function sample(age: number, travel?: number, time = 0) {
  return present(
    growPose(animate(time, travel), shape(age), model.dimensions.neckLength, 0, undefined, rest),
  )
}

// Preserve the welded silhouette and the neck seam. Discard subpixel down.
// All poses use the same topology so an interrupted spin can reverse in place.
export async function bake() {
  await simplify.ready
  const parts: { id: string; vertices: number[] }[] = []
  const indices: number[] = [],
    pigment: number[] = [],
    masks: number[] = [],
    headWeights: number[] = [],
    groups: number[] = []
  const neck = (model.dimensions.neckLength - 565) / 1000
  let lipIndex = -1,
    nearest = Infinity
  const paint: Record<string, number> = {
    coat: 0xffcd62,
    honey: 0xffcd62,
    velvet: 0xffce87,
    umber: 0x833920,
    mane: 0x72331f,
    tuft: 0x4c271e,
    hoof: 0x452d29,
    eye: 0x210f0a,
    pupil: 0x150908,
    glint: 0xfffefe,
    line: 0x311919,
    nose: 0x582e23,
    freckle: 0xbe702d,
    iris: 0x913f12,
    brow: 0xffdfac,
  }
  const face = (id: string) => Number(/^(head|ears|ossicones|eyes|nose|forelock)_/.test(id))
  let bodyCount = 0
  for (const mesh of [...sample(0).meshes].sort((a, b) => face(a.id) - face(b.id))) {
    const { id, positions } = mesh
    if (/_down_|_fringe/.test(id)) continue
    const role = id.split('_')[1]
    const rgb = paint[role]
    assert.ok(rgb, id)
    const keep = /^(throat|barrel|head)_/.test(id)
    const src = Uint32Array.from(mesh.indices)
    const triangles = keep
      ? src
      : simplify.simplify(
          src,
          Float32Array.from(positions),
          3,
          3 * Math.ceil((src.length * 0.42) / 3),
          0.055,
          ['LockBorder'],
        )[0]
    const vertices: number[] = [],
      lookup = new Map<number, number>()
    for (const index of triangles) {
      if (!lookup.has(index)) {
        lookup.set(index, masks.length)
        vertices.push(index)
        if (id === 'nose_nose') {
          // Bind to the centre of the smile on the retained mesh, including its adult shape key.
          const d = Math.hypot(
            positions[index * 3],
            positions[index * 3 + 1] - 1.543 - neck,
            positions[index * 3 + 2] + 0.927,
          )
          if (d < nearest) {
            nearest = d
            lipIndex = masks.length
          }
        }
        let weight = face(id)
        if (id === 'throat_coat') {
          assert.ok('sources' in present && typeof present.sources === 'function')
          for (const source of present.sources(id, index))
            if (source.mesh === 'head_honey') weight += source.weight
        }
        headWeights.push(Math.round(weight * 255))
        groups.push(id.startsWith('tail_') ? 2 : /^(barrel_coat|forelegs_|hindlegs_)/.test(id) ? 1 : 0)
        pigment.push(rgb >> 16, (rgb >> 8) & 255, rgb & 255)
        masks.push(
          id === 'head_honey'
            ? 2
            : id === 'ears_velvet'
              ? 3
              : role === 'coat' || role === 'honey'
                ? 1
                : role === 'glint'
                  ? 4
                  : 0,
        )
      }
      indices.push(lookup.get(index)!)
    }
    parts.push({ id, vertices })
    if (!face(id)) bodyCount = masks.length
  }
  assert.ok(masks.length < 65536)
  const chunks: Buffer[] = []
  const add = (values: number[]) => chunks.push(Buffer.from(values))
  // High and low bytes in separate planes. Deflate sees runs of small
  // differences on adjacent vertices, even on the original leg meshes.
  function plane(values: number[]) {
    // Zigzag the signed 16-bit difference. The decoder accumulates modulo
    // 65536, including large index jumps across material boundaries.
    const delta = values.map((v, i) => {
      const d = ((v - (values[i - 1] ?? 0)) << 16) >> 16
      return (d << 1) ^ (d >> 15)
    })
    add(delta)
    add(delta.map((v) => v >> 8))
  }
  plane(indices)
  add(pigment)
  add(masks)
  assert.ok(lipIndex >= bodyCount && nearest < 0.015, 'Cannot bind the mouth')
  add(headWeights)
  add(groups)
  function frame(w: RenderWorld, id: string) {
    const { position, rotation = [0, 0, 0, 1], scale = 1 } = w.instances.find((row) => row.mesh === id)!
    const size: Vec3 = typeof scale === 'number' ? [scale, scale, scale] : scale
    return transform.trs(position, rotation, size)
  }
  function coordinates(w: RenderWorld) {
    const out: number[][] = [[], [], []]
    for (const { id, vertices } of parts) {
      const matrix = frame(w, id)
      const p = w.meshes.find((m) => m.id === id)!.positions
      for (const i of vertices) {
        const xyz = transform.applyPoint(matrix, [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]])
        xyz.forEach((v, k) => out[k].push(v))
      }
    }
    return out
  }
  const steps = 10
  const heights = [],
    rig = []
  // Bake landmarks at each default meal, without duplicating the full skin.
  for (let key = 0; key <= servingsPerAdult; key++) {
    const age = key / servingsPerAdult
    const neutral = sample(age)
    const base = coordinates(neutral)
    const p = shape(age)
    rig.push({
      shoulder: [-shoulders[2] * p.stature, (shoulders[1] + p.legExtension) * p.stature],
      poll: [
        (-pollZ + p.reach) * p.stature,
        (1.675 + neck + p.legExtension + p.neckExtension) * p.stature,
      ],
      lip: [base[0][lipIndex], base[1][lipIndex], -base[2][lipIndex]],
      size: p.stature,
      leg: p.legExtension * p.stature,
    })
    if (age !== 0 && age !== 1) continue
    const headInverse = transform.inverse(frame(neutral, 'head_honey'))
    heights.push(Math.max(...base[1]))
    for (const row of base) plane(row.map((x) => Math.round(x * 4096)))
    const delta = (w: RenderWorld) => {
      coordinates(w).forEach((row, k) => plane(row.map((x, i) => Math.round((x - base[k][i]) * 1024))))
    }
    // The head and its details share a rigid frame through the whole
    // stride. Store a single matrix per step and verify the fit at bake time.
    for (let step = 0; step < steps; step++) {
      const w = sample(age, (step * period) / steps)
      const relative = transform.compose(frame(w, 'head_honey'), headInverse)
      const q = coordinates(w)
      for (let i = bodyCount; i < masks.length; i++) {
        const h = transform.applyPoint(relative, [base[0][i], base[1][i], base[2][i]])
        assert.ok(
          h.every((x, j) => Math.abs(x - q[j][i]) < 0.0001),
          'Stride changed face geometry',
        )
      }
      plane(relative.map((a) => Math.round(a * 16384)))
      q.forEach((row, k) =>
        plane(row.slice(0, bodyCount).map((x, i) => Math.round((x - base[k][i]) * 512))),
      )
    }
    for (const t of [4.64, 1.005, 2.57]) delta(sample(age, undefined, t))
  }
  const bytes = gzipSync(Buffer.concat(chunks), { level: 9 })
  console.log({ vertices: masks.length, triangles: indices.length / 3, heights, bytes: bytes.length })
  return {
    bodyCount,
    abilities: bakeAbilities(),
    athletics,
    rig,
    lipIndex,
    vertices: masks.length,
    indices: indices.length,
    steps,
    heights,
    stride: strideAt(period).distance,
    scale: growth(1).stature,
    data: bytes.toString('base64'),
  }
}
