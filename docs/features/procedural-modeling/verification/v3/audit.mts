// 01 analysis only. Exercise the existing gallery, modeling and renderer in memory.
// Run from the repository root with node --import tsx. Does not open a GPU device.
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { car } from '../../../../../examples/procedural-modeling/gallery/car.ts'
import {
  compileSkeleton,
  skeleton,
  joint,
  offset,
  slide,
  drive,
  turn,
} from '../../../../../packages/engine/src/animation/index.ts'
import { space } from '../../../../../packages/engine/src/field/index.ts'
import { quantity } from '../../../../../packages/engine/src/units/index.ts'
import {
  openProject,
  project,
  unwrap,
  type Project,
} from '../../../../../examples/procedural-modeling/gallery/project.ts'
import { snapshot } from '../../../../../examples/procedural-modeling/gallery/export.ts'
import { verifyGlb } from '../../../../../examples/procedural-modeling/p3-glb.ts'
import {
  evaluateModelCandidate,
  openModelMaterializer,
  validateSolid,
  type ArtifactMesh,
} from '../../../../../packages/engine/src/modeling/index.ts'
import { EngineFault } from '../../../../../packages/engine/src/result.ts'
import {
  exportModelGlb,
  modelWorld,
  sheetMesh,
  validateWorldResult,
  type ModelGlbOptions,
} from '../../../../../packages/rendering/src/scene/index.ts'

function inspect(mesh: ArtifactMesh) {
  const { indices, positions, normals, uvs } = mesh
  assert.ok(uvs)
  let constantNormal = 0,
    collapsedUV = 0
  for (let k = 0; k < indices.length; k += 3) {
    const [a, b, c] = indices.subarray(k, k + 3)
    const shared = [0, 1, 2].every(
      (i) => normals[3 * a + i] === normals[3 * b + i] && normals[3 * a + i] === normals[3 * c + i],
    )
    if (shared) constantNormal++
    const du = (v: number) => uvs[2 * v] - uvs[2 * a]
    const dv = (v: number) => uvs[2 * v + 1] - uvs[2 * a + 1]
    if (du(b) * dv(c) === du(c) * dv(b)) collapsedUV++
  }
  return { vertices: positions.length / 3, triangles: indices.length / 3, constantNormal, collapsedUV }
}
function totals(meshes: readonly ArtifactMesh[]) {
  const counts = meshes.map(inspect)
  const sum = (key: keyof ReturnType<typeof inspect>) => counts.reduce((total, c) => total + c[key], 0)
  return {
    meshes: meshes.length,
    vertices: sum('vertices'),
    triangles: sum('triangles'),
    constantNormal: sum('constantNormal'),
    collapsedUV: sum('collapsedUV'),
  }
}

const pieces = car()
const load = (value: number): Project => JSON.parse(JSON.stringify(project('car', car(value))))
const initial = load(0),
  steering = load(0.48)
const { model, artifact } = openProject(initial)
const { model: turned, artifact: edited } = openProject(steering, 1)
const out = snapshot(model, artifact)
const roundTrip = await verifyGlb(out, out.file.bytes, out.file.report)
const bytes = Buffer.from(out.file.bytes)
assert.equal(bytes.toString('ascii', 0, 4), 'glTF')
const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
const pbr = gltf.materials.map(
  (m: {
    pbrMetallicRoughness: { metallicFactor: number; roughnessFactor: number }
    alphaMode?: string
  }) => {
    const { metallicFactor, roughnessFactor } = m.pbrMetallicRoughness
    return [metallicFactor, roughnessFactor, m.alphaMode ?? 'OPAQUE'].join('/')
  },
)
const collapsed = artifact.instances.flatMap(({ part, mesh }) => {
  const n = inspect(mesh).collapsedUV
  return n ? [{ part, triangles: n }] : []
})
const placements = totals(artifact.instances.map((i) => i.mesh))
assert.equal(placements.triangles, roundTrip.triangles)
assert.equal(placements.triangles, placements.constantNormal)
assert.equal(placements.collapsedUV, 160)
assert.ok(collapsed.every((x) => /(Arch|Lip)$/.test(x.part) && x.triangles === 20))
const before = new Map(artifact.instances.map((i) => [i.part, i.matrix]))
const moved = edited.instances.filter(
  (i) => !before.get(i.part)?.every((n, j) => n === i.matrix[j]),
).length
assert.equal(moved, 26)

// Compare independent source reloads with a matrix-only control. A control is valid
// here only because this particular edit leaves all local assets and part IDs intact.
assert.deepEqual(initial.assets, steering.assets)
const first = unwrap(evaluateModelCandidate(model.plan, initial.assets))
const next = unwrap(first.next(turned.plan, steering.assets))
const materialize = openModelMaterializer()
unwrap(materialize(first.model.parts, 0).result)
const regenerated = materialize(next.model.parts, 1)
const reference = unwrap(regenerated.result)
assert.deepEqual(reference, edited)
const poseOnly = openModelMaterializer()
unwrap(poseOnly(first.model.parts, 0).result)
const matrices = new Map(next.model.parts.map((p) => [p.id, p.matrix]))
const pose = poseOnly(
  first.model.parts.map((p) => ({ ...p, matrix: matrices.get(p.id)! })),
  1,
)
assert.deepEqual(unwrap(pose.result), edited)
assert.equal(pose.created.length, 0)
const comparison = {
  calls: next.trace.length,
  reEvaluated: next.trace.filter((t) => t.action === 'evaluate').length,
  rebuilt: regenerated.created.length,
  poseOnlyRebuilt: pose.created.length,
}

// A separate one-wheel rig. The caliper follows steering and travel but not roll.
const rig = skeleton(
  space('Car', 'm'),
  joint('Strut', null, offset('m', 0.74, 0.326, 1.03), slide('y', drive('travel', 'm'))),
  joint('Knuckle', 'Strut', turn('y', drive('steer', 'rad'))),
  joint('Hub', 'Knuckle', turn('x', drive('roll', 'rad'))),
  joint('Marker', 'Hub', offset('m', 0, 0.326, 0)),
  joint('Caliper', 'Knuckle', offset('m', 0, 0.12, 0)),
)
const plan = compileSkeleton(JSON.parse(JSON.stringify(rig)) as typeof rig)
const at = (angle: number) =>
  unwrap(
    plan.read({
      travel: quantity('m', 0.02),
      steer: quantity('rad', 0.55),
      roll: quantity('rad', angle),
    }),
  ).joints
const a = at(0),
  b = at(Math.PI / 2)
assert.deepEqual(a.Hub.position, b.Hub.position)
assert.deepEqual(a.Caliper, b.Caliper)
const delta = new Vector3(...a.Marker.position).distanceTo(new Vector3(...b.Marker.position))
assert.ok(Math.abs(delta - Math.SQRT2 * 0.326) < 1e-10)
const wheel = { hubMetres: b.Hub.position, caliperFixed: true, markerDistanceMetres: delta }

function rejection(call: () => unknown) {
  try {
    call()
  } catch (error) {
    if (error instanceof EngineFault) return error.data.code
    throw error
  }
  throw Error('Expected rejection')
}

const nonPlanar = rejection(() =>
  validateSolid(
    {
      vertices: [
        [0, 0, 0],
        [1, 0, 0],
        [1, 1, 0.1],
        [0, 1, 0],
      ],
      faces: [
        {
          key: ['panel'],
          vertices: [0, 1, 2, 3],
          uv: [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ],
        },
      ],
    },
    'surface',
  ),
)
assert.equal(nonPlanar, 'model.nonPlanarFace')

// Identical analytic parabolas, identical common edge. Independently clamping the
// extra column of samples on either side turns centred differences into one-sided ones.
function boundary(clamp: boolean) {
  const n = (start: number) => {
    const mesh = sheetMesh('test', {
      columns: 8,
      rows: 1,
      at: (u, v) => {
        const x = start + (clamp ? Math.max(0, Math.min(1, u)) : u)
        return [x, -v, 0.5 * x * x]
      },
    })
    const offset = start === -1 ? 24 : 0
    return {
      p: new Vector3().fromArray(mesh.positions, offset),
      n: new Vector3().fromArray(mesh.normals, offset),
    }
  }
  const a = n(-1),
    b = n(0)
  return { gapMetres: a.p.distanceTo(b.p), normalDegrees: (180 * a.n.angleTo(b.n)) / Math.PI }
}
const continuous = boundary(false),
  clamped = boundary(true)
assert.equal(clamped.gapMetres, 0)
assert.ok(continuous.normalDegrees < 1e-6 && clamped.normalDegrees > 7)

// The same curved boundary sampled at different frequencies does not have identical chords.
function edge(rows: number) {
  return sheetMesh('edge', { columns: 1, rows, at: (u, v) => [u, v, 0.05 * v * v] }).positions
}
const four = edge(4),
  eight = edge(8)
const midpointGapMm = 1000 * Math.abs((four[2] + four[8]) / 2 - eight[8])
assert.ok(Math.abs(midpointGapMm - 0.78125) < 1e-5)

const standard = { program: 'standard', metallic: 0.12, roughness: 0.48 }
const base = {
  document: 'car',
  outputRevision: 0,
  time: 0,
  quality: 'full',
  allowLoss: ['calls', 'history', 'selection', 'polygons', 'corners'],
} as const
function delivery(paint: NonNullable<ModelGlbOptions['paint']>, allowProgram = false) {
  const result = exportModelGlb(artifact, {
    ...base,
    paint,
    allowLoss: allowProgram ? [...base.allowLoss, 'program'] : base.allowLoss,
  })
  return result.ok
    ? result.value.report.losses.filter((l) => l.item === 'program').map((l) => l.path)
    : result.error.code
}
const windscreen = delivery(
  (i) => (i.part === 'windscreen' ? { ...standard, baseColor: [0.1, 0.3, 0.4, 0.2] } : standard),
  true,
)
const lamps: NonNullable<ModelGlbOptions['paint']> = (i) =>
  /^lamp(Left|Right)$/.test(i.part) ? { ...standard, emissive: [30, 25, 16] } : standard
const strict = delivery(lamps),
  approved = delivery(lamps, true)
const missingTexture = rejection(() =>
  modelWorld(artifact, {
    paint: (i) =>
      i.part === 'bonnet' ? { ...standard, textures: { normal: 'bonnetNormal' } } : standard,
  }),
)
const world = modelWorld(artifact, { paint: () => standard })
const withMap = validateWorldResult({
  ...world,
  revision: 1,
  textures: [
    {
      id: 'bonnetNormal',
      width: 1,
      height: 1,
      encoding: 'data',
      pixels: new Uint8Array([128, 128, 255, 255]),
    },
  ],
  surfaces: world.surfaces.map((s, i) =>
    artifact.instances[i].part === 'bonnet' ? { ...s, textures: { normal: 'bonnetNormal' } } : s,
  ),
})
assert.ok(withMap.ok)
assert.equal(windscreen, 'render.glbMaterial')
assert.equal(strict, 'render.glbRequired')
assert.ok(Array.isArray(approved) && approved.length === 2)
assert.equal(missingTexture, 'render.unknownTexture')

console.log(
  JSON.stringify(
    {
      steering: { from: 0, to: 0.48, moved },
      comparison,
      wheel,
      shapes: Object.fromEntries(
        ['box', 'lathe', 'pipe'].map((kind) => [
          kind,
          pieces.filter((p) => p.shape.kind === kind).length,
        ]),
      ),
      unique: totals(artifact.meshes),
      placements,
      collapsed,
      glb: {
        ...roundTrip,
        materials: gltf.materials.length,
        parameters: [...new Set(pbr)],
        textures: gltf.textures?.length ?? 0,
        animations: gltf.animations?.length ?? 0,
      },
      boundaries: { nonPlanar, continuous, clamped, midpointGapMm },
      materials: { windscreen, strict, approved, missingTexture, withTextureBundle: withMap.ok },
    },
    null,
    2,
  ),
)
