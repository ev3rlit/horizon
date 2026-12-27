// Node-only delivery and independent reconstruction. The runtime never loads a file or PNG codec.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import {
  DataTexture,
  DoubleSide,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  SRGBColorSpace,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { ArtifactInstance } from '../../../packages/engine/src/modeling'
import {
  deriveTangents,
  exportModelGlb,
  loadModelGltf,
  type ModelGlb,
  type ModelGlbOptions,
} from '../../../packages/rendering/src/host'
import { matrix, type Car, type State } from './parts'
import { finish, paint, textures, treatments } from './paint'
import { boundFinish } from './binding'

const profile = 'pbr-static@2'
const allowed: ModelGlbOptions['allowLoss'] = [
  'calls',
  'history',
  'selection',
  'polygons',
  'corners',
  'rig',
  'role',
  'attachment',
  'collision',
  'surface',
  'thickness',
  'environment',
  'pattern',
  'lod',
]

type Loss = ModelGlb['report']['losses'][number]
type Feature = NonNullable<ModelGlbOptions['sourceFeatures']>[number]
function delivery(car: Car, state: State) {
  const { placement, paint } = boundFinish(car)
  const declared: Feature[] = [
    { item: 'environment', path: ['lighting'] },
    { item: 'lod', path: ['visibility'] },
    { item: 'collision', path: ['assembly', 'clearances'] },
  ]
  const implicit: Feature[] = (['calls', 'history', 'selection', 'polygons', 'corners'] as const).map(
    (item) => ({ item, path: [] }),
  )
  for (const i of car.artifact(state).instances) {
    const path = placement(i),
      role = i.material!,
      address = [...path, role]
    declared.push({ item: 'role', path: address })
    if (path[0] !== 'body') declared.push({ item: 'rig', path }, { item: 'attachment', path })
    if (paint(i, state).textures) declared.push({ item: 'pattern', path })
    const effect = car.kit && treatments[role]
    if (effect) declared.push({ item: 'program', path: [...address, effect] })
    if (i.mesh.charts?.some(Boolean)) implicit.push({ item: 'surface', path: address })
    if (i.mesh.faceRoles?.some((r) => r !== null)) implicit.push({ item: 'role', path: address })
    if (finish(i).transmission !== undefined) implicit.push({ item: 'thickness', path: address })
  }
  return {
    declared,
    approved: [...implicit, ...declared].map((f) => ({ ...f, path: ['rally07', ...f.path] })),
  }
}
export function verifyLosses(
  car: Car,
  state: State,
  losses: readonly Loss[],
  approved = delivery(car, state).approved,
) {
  const key = ({ item, path }: Feature) => JSON.stringify([item, path])
  const paths = approved.map(key).sort()
  const received = losses.map(key).sort()
  if (paths.length !== received.length || paths.some((p, i) => received[i] !== p))
    throw Error('Unexpected static loss or placement')
  if (losses.some((l) => l.item === 'program' && l.replacement !== 'PBR factors'))
    throw Error('Missing static material fallback')
}

/** Freeze the requested full-detail pose, preserving the source's assembly path for each loss. */
export function exportCar(car: Car, state: State): ModelGlb {
  const artifact = car.artifact(state)
  const { placement, paint, finish } = boundFinish(car)
  const { declared: sourceFeatures, approved } = delivery(car, state)
  const kinds = new Set(approved.map((f) => f.item))
  const permit = [...allowed!, ...(car.kit ? ['program' as const] : [])].filter((k) => kinds.has(k))
  const result = exportModelGlb(artifact, {
    document: 'rally07',
    profile,
    quality: 'full',
    outputRevision: state.revision,
    time: 0,
    sourceFeatures,
    allowLoss: permit,
    placement,
    paint: (item) => paint(item, state),
    finish,
    textures: textures(),
    encodePng: ({ width, height, pixels }) =>
      PNG.sync.write(Object.assign(new PNG({ width, height }), { data: Buffer.from(pixels) })),
  })
  if (!result.ok) throw Error(JSON.stringify(result.error))
  verifyLosses(car, state, result.value.report.losses, approved)
  return result.value
}

function decode(data: Uint8Array) {
  const { data: pixels, width, height } = PNG.sync.read(Buffer.from(data))
  return { width, height, pixels: Uint8Array.from(pixels) }
}
// GLTFLoader remains in charge of material assignments, node transforms and geometry.
// Only its browser bitmap transport is replaced, using the embedded byte range it resolves.
async function independent(bytes: Uint8Array) {
  const gltf = await new GLTFLoader()
    .register((parser) => ({
      name: 'RallyInlinePng',
      async loadTexture(index: number) {
        const image = parser.json.images[parser.json.textures[index].source]
        assert.equal(image.mimeType, 'image/png')
        assert.equal(image.uri, undefined)
        const { pixels, width, height } = decode(
          new Uint8Array(await parser.getDependency('bufferView', image.bufferView)),
        )
        const t = new DataTexture(pixels, width, height)
        t.flipY = false
        return t
      },
    }))
    .parseAsync(Uint8Array.from(bytes).buffer, '')
  const named = new Map<string, Mesh>()
  gltf.scene.updateMatrixWorld()
  gltf.scene.traverse((node) => {
    if (!(node instanceof Mesh)) return
    const name = node.userData.name
    assert.ok(name && !named.has(name), 'Repeated or absent node name ' + name)
    named.set(name, node)
  })
  return named
}

function check(
  label: string,
  expected: ArrayLike<number>,
  actual: ArrayLike<number> | undefined,
  epsilon = 1e-6,
) {
  if (!actual || actual.length !== expected.length) throw Error('Wrong width ' + label)
  for (let i = 0; i < expected.length; i++)
    if (!(Math.abs(actual[i] - expected[i]) <= epsilon))
      throw Error(label + '[' + i + '] ' + actual[i] + ' vs ' + expected[i])
}

function checkMaterial(item: ArtifactInstance, state: State, material: MeshStandardMaterial) {
  const input = paint(item, state)
  const response = finish(item)
  const rgb = [...input.baseColor!]
  if (response.transmission !== undefined) {
    const e = input.extra!
    for (let i = 0; i < 3; i++) rgb[i] *= Math.exp(-e[1] * e[i + 4])
    assert.ok(material instanceof MeshPhysicalMaterial)
    assert.equal(material.transmission, response.transmission)
    assert.equal(material.side, DoubleSide)
  }
  if (response.clearcoat) {
    assert.ok(material instanceof MeshPhysicalMaterial)
    assert.equal(material.clearcoat, response.clearcoat.factor)
    assert.equal(material.clearcoatRoughness, response.clearcoat.roughness)
  }
  check(item.id + '/color', rgb, [...material.color.toArray(), material.opacity])
  check(
    item.id + '/emit',
    input.emissive ?? [0, 0, 0],
    material.emissive.toArray().map((x) => x * material.emissiveIntensity),
  )
  check(item.id + '/PBR', [input.metallic!, input.roughness!], [material.metalness, material.roughness])
  const key = input.textures?.baseColor
  if (key) {
    const tex = textures().find((t) => t.id === key)!
    assert.ok(material.map instanceof DataTexture)
    assert.equal(material.map.colorSpace, SRGBColorSpace)
    assert.equal(material.map.flipY, false)
    assert.equal(material.map.image.width, tex.width)
    assert.equal(material.map.image.height, tex.height)
    assert.deepEqual(material.map.image.data, tex.pixels)
  } else assert.equal(material.map, null)
  return rgb
}

/** Compare the byte stream to authored placements in both readers before consulting the loss report. */
export async function verifyCarGlb(
  car: Car,
  state: State,
  file = exportCar(car, state),
): Promise<ModelGlb> {
  const byName = await independent(file.bytes)
  const imported = await loadModelGltf(file.bytes, {
    profile,
    revision: state.revision,
    decode: async (data) => decode(data),
  })
  if (!imported.ok) throw Error(JSON.stringify(imported.error))
  const { artifact, world } = imported.value
  const surfaces = new Map(world.surfaces.map((m) => [m.id, m]))
  const source = car.artifact(state)
  assert.equal(source.instances.length, byName.size)
  assert.equal(artifact.instances.length, byName.size)
  const tangents = new Map(source.meshes.map((m) => [m, m.tangents ?? deriveTangents(m)]))
  for (const [i, item] of source.instances.entries()) {
    const mesh = byName.get(item.part)!
    assert.ok(mesh instanceof Mesh, item.part)
    assert.ok(mesh.material instanceof MeshStandardMaterial, item.part)
    const rgb = checkMaterial(item, state, mesh.material)
    const imported = artifact.instances[i]
    const surface = surfaces.get(imported.material!)!
    const before = paint(item, state)
    check(item.id + '/RGB', rgb, surface.baseColor)
    check(item.id + '/emission', before.emissive ?? [0, 0, 0], surface.emissive)
    check(
      item.id + '/physical',
      [before.metallic!, before.roughness!],
      [surface.metallic!, surface.roughness!],
    )
    if (before.program === 'coat' || before.program === 'glass') {
      assert.equal(surface.program, before.program)
      check(
        item.id + '/finish',
        before.program === 'coat' ? before.extra! : [before.extra![0], 0, 1.5, 0, 0, 0, 0, 0],
        surface.extra,
      )
    }
    if (before.textures?.baseColor) {
      const t = world.textures.find((t) => t.id === surface.textures?.baseColor)!
      assert.equal(t.encoding, 'color')
      assert.deepEqual(t.pixels, textures().find((x) => x.id === before.textures!.baseColor)!.pixels)
    }
    // All car frames are rigid, scaled or reflected. Matching this matrix and its local
    // indexed attributes checks the world-space surface including tangent handedness.
    check(item.id + '/world', matrix(item.matrix).elements, mesh.matrixWorld.elements, 1e-10)
    check(item.id + '/transform', item.matrix, imported.matrix, 1e-10)
    const geometry = mesh.geometry,
      local = imported.mesh
    check(item.id + '/indices', item.mesh.indices, geometry.index?.array, 0)
    check(item.id + '/corners', item.mesh.indices, local.indices, 0)
    for (const [key, expected, actual] of [
      ['position', item.mesh.positions, local.positions],
      ['normal', item.mesh.normals, local.normals],
      ['uv', item.mesh.uvs!, local.uvs],
      ['tangent', tangents.get(item.mesh)!, local.tangents],
    ] as const) {
      check(item.id + '/independent/' + key, expected, geometry.getAttribute(key)?.array, 1e-5)
      check(item.id + '/loaded/' + key, expected, actual, 1e-5)
    }
  }
  const { report } = file
  assert.equal(report.sourceRevision, state.revision)
  assert.equal(report.outputRevision, state.revision)
  assert.equal(report.method, profile)
  assert.equal(report.mapping.length, source.instances.length)
  for (const [i, row] of report.mapping.entries()) {
    const item = source.instances[i]
    assert.deepEqual(row.placement, [car.parts[i].parent, item.part])
    assert.equal(row.region, item.material)
    assert.equal(artifact.instances[i].part, 'gltf/node/' + row.node + '/' + row.primitive)
    assert.equal(artifact.instances[i].material, 'gltf/material/' + row.material)
  }
  const n = (role: string) => report.losses.filter((l) => l.item === role).length
  assert.equal(
    n('thickness'),
    source.instances.filter((i) => finish(i).transmission !== undefined).length,
  )
  assert.equal(n('surface'), source.instances.filter((i) => i.mesh.charts?.some(Boolean)).length)
  assert.equal(n('rig'), car.parts.filter((p) => p.parent !== 'body').length)
  verifyLosses(car, state, report.losses)
  return file
}

/** Verify before publishing. Never replace an existing delivery directory. */
export async function writeCarGlb(directory: string, car: Car, state: State) {
  const file = await verifyCarGlb(car, state)
  mkdirSync(directory)
  const glb = join(directory, 'car.glb')
  writeFileSync(glb, file.bytes, { flag: 'wx' })
  writeFileSync(glb + '.json', JSON.stringify({ ...file.report, state }, null, 2) + '\n', { flag: 'wx' })
  assert.ok(readFileSync(glb).equals(file.bytes))
  return file
}
