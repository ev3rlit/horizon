import assert from 'node:assert/strict'
import test from 'node:test'
import { PNG } from 'pngjs'
import { FloatType } from 'three'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import {
  materializeModel,
  openModelSource,
  workshopV4,
  repickModelFace,
} from '../../engine/src/modeling/index'
import joint from '../../../docs/features/procedural-modeling/verification/v3/design/joint.source.json'
import { boxSolid } from '../../engine/src/modeling/topology'
import { type ArtifactMesh, type Result } from '../src/engine'
import { createScenePack, type SceneSink } from '../src/scene/pack'
import { exportModelGlb, loadModelGltf, modelWorld, type Mesh, type GlbLossKind } from '../src/scene'
import {
  editMaterialSource,
  materialSourceInfo,
  materialBindings,
  exportMaterialGlb,
  staticMaterialMaps,
  exportMaterialMap,
  readMaterialX,
  writeMaterialX,
  type MaterialXGraph,
} from '../src/features/material/exchange'
import wall from '../../../docs/features/procedural-material/verification/wall.source.json'

function read<T>(value: Result<T>) {
  assert.ok(value.ok, value.ok ? '' : JSON.stringify(value.error))
  return value.value
}

test('Stable call names resolve to numeric locations on each edit, detached from previous revisions', () => {
  const { digest, selected } = materialSourceInfo(wall, 'concrete', ['paint'])
  assert.deepEqual(selected?.inputs, ['base'])
  assert.deepEqual(selected?.affects, ['skin', 'rain'])
  const request = {
    action: 'edit',
    source: wall,
    finish: 'concrete',
    call: ['paint'],
    field: 'gain',
    value: 0.7,
    expectedDigest: digest,
  } as const
  const change = editMaterialSource(request)
  assert.equal(change.path.join('.'), 'program.compose.1.options.body.compose.2.options.gain')
  assert.notEqual(change.digest, digest)
  assert.equal(change.before, 0.9)
  assert.equal(materialSourceInfo(wall, 'concrete', ['paint']).selected?.options.gain, 0.9)
  assert.throws(() => editMaterialSource({ ...request, source: change.source }), /different revision/)
  assert.throws(() => editMaterialSource({ ...request, field: 'as' }), /existing argument/)
  assert.throws(() => materialSourceInfo(wall, 'concrete', ['paint', 'base']), /versioned composition/)
})

test('Independent readers decode PNG sRGB, signed HDR OpenEXR and a KTX 2.0 mip', async () => {
  const data = { width: 1, height: 1, rgba: [0.25, 0.5, 0.75, 1], encoding: 'srgb' } as const
  const png = PNG.sync.read(Buffer.from(exportMaterialMap({ ...data, format: 'png' })))
  assert.deepEqual([...png.data], [137, 188, 225, 255])
  const big = PNG.sync.read(
    Buffer.from(
      exportMaterialMap({
        ...data,
        format: 'png',
        height: 200,
        width: 200,
        rgba: new Float32Array(160000).fill(1),
      }),
    ),
  )
  assert.equal(big.data[159999], 255)
  const exr = exportMaterialMap({ ...data, rgba: [-0.125, 2, 4, 1], format: 'exr', encoding: 'linear' })
  const decoded = new EXRLoader().setDataType(FloatType).parse(Uint8Array.from(exr).buffer)
  assert.ok(decoded.data)
  assert.deepEqual([...decoded.data], [-0.125, 2, 4, 1])
  const reader = 'three/addons/libs/ktx-parse.module.js'
  const ktx = (await import(reader)).read(exportMaterialMap({ ...data, format: 'ktx2' }))
  assert.equal(ktx.vkFormat, 43)
  assert.equal(ktx.dataFormatDescriptor[0].transferFunction, 2)
  assert.equal(ktx.levels.length, 1)
  const pair = (await import(reader)).read(
    exportMaterialMap({ ...data, width: 2, rgba: [0, 0, 0, 1, 1, 1, 1, 1], format: 'ktx2' }),
  )
  assert.equal(pair.levels.length, 2)
  assert.deepEqual([...pair.levels[1].levelData], [188, 188, 188, 255])
  assert.deepEqual([...ktx.levels[0].levelData], [...png.data])
  assert.throws(() => exportMaterialMap({ ...data, format: 'png', rgba: [-0.4, 0, 0, 1] }), /RGBA8/)
  assert.throws(() => exportMaterialMap({ ...data, format: 'exr' }), /Unsupported/)
})

test('The MaterialX profile round-trips typed multiply and mix, rejects unsupported data without loss', () => {
  const graph: MaterialXGraph = {
    nodes: [
      { op: 'constant', name: 'paint', value: [1, 0.8, 0.1] },
      { op: 'constant', name: 'tint', value: [0.25, 0.5, 0.7] },
      { op: 'constant', name: 'gain', value: 0.6 },
      { op: 'multiply', name: 'dark', in1: 'paint', in2: 'tint' },
      { op: 'mix', name: 'mixed', fg: 'paint', bg: 'dark', mix: 'gain' },
    ],
    surface: { base_color: 'mixed', specular_roughness: 'gain', metalness: 'gain' },
  }
  const xml = writeMaterialX(graph)
  assert.deepEqual(readMaterialX(xml), graph)
  assert.throws(() => readMaterialX(xml.replace('multiply', 'noise3d')))
  assert.throws(() => writeMaterialX({ ...graph, surface: { ...graph.surface, base_color: 'gain' } }))
  assert.throws(() => readMaterialX('<!DOCTYPE materialx>' + xml))
})

const box = boxSolid('slab', [1, 1, 1])
const solid = { ...box, faces: box.faces.map((f) => ({ ...f, material: 'stone' })) }
const artifact = read(
  materializeModel(
    ['left', 'right'].map((id, i) => ({
      id,
      solid,
      color: '#ffffff',
      matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 2 * i, 0, 0],
    })),
    4,
  ),
)
const meta = {
  document: 'wall',
  definition: 'solid@1',
  sourceDigest: 'source',
  assemblyDigest: 'assembly',
}
const rows = artifact.instances.map(({ id, part }) => ({
  instance: id,
  part,
  path: ['wall', part],
  role: 'stone',
  finish: part,
  owner: { kind: 'assembly' },
  coordinates: { kind: 'part', seed: 7 },
  optics: { kind: 'opaque' },
}))
const input = { ...meta, version: 1, rows }
const approved = {
  ...meta,
  revision: 4,
  placement: (item: { part: string }) => ['wall', item.part],
  finishes: {
    left: { paint: { program: 'standard', roughness: 0.2 }, finish: {} },
    right: { paint: { program: 'standard', roughness: 0.6 }, finish: {} },
  },
}
test('Placement overrides share geometry and reject stale, duplicate and coarse selections', () => {
  const binding = materialBindings(artifact, input, approved)
  const [a, b] = artifact.instances
  assert.equal(a.mesh, b.mesh)
  assert.equal(binding.paint(a).roughness, 0.2)
  assert.equal(binding.paint(b).roughness, 0.6)
  const hit = { revision: 4, instance: a.id, triangle: 0 }
  assert.equal(read(binding.select(hit)).address, null)
  assert.equal(binding.select({ ...hit, revision: 5 }).ok, false)
  assert.equal(binding.select({ ...hit, level: 1 }).ok, false)
  assert.throws(() => binding.paint({ ...a }))
  assert.throws(() => materialBindings(artifact, { ...input, rows: [rows[0], rows[0]] }, approved))
  assert.throws(() => materialBindings(artifact, input, { ...approved, sourceDigest: 'different' }))
  assert.throws(() =>
    materialBindings(
      artifact,
      { ...input, rows: [{ ...rows[0], coordinates: { kind: 'chart', seed: 1 } }, rows[1]] },
      approved,
    ),
  )
})
test('GLB shares the packed ORM map, preserves height separately, and rejects unapproved losses on sibling paths', async () => {
  const maps = staticMaterialMaps(
    'slab',
    {
      width: 1,
      height: 1,
      extentM: [1, 1],
      color: [0.25, 0.5, 0.75],
      normal: [0, 0, 1],
      roughness: [0.5],
      metallic: [0.75],
      heightM: [-0.125],
    },
    [0.25],
  )
  assert.equal(maps.heightM?.[0], -0.125)
  assert.deepEqual([...maps.textures[1].pixels], [64, 128, 191, 255])
  const allowLoss: GlbLossKind[] = ['calls', 'history', 'selection', 'polygons', 'corners', 'pattern']
  const base = {
    document: 'wall',
    outputRevision: 6,
    time: 0,
    quality: 'full',
    allowLoss,
    sourceFeatures: [{ item: 'pattern' as const, path: ['left'] }],
  }
  const plan = read(exportModelGlb(artifact, base))
  const approvals = plan.report.losses.map(({ item, path, replacement }) => ({
    sourceDigest: 'src',
    outputRevision: 6,
    path,
    kind: item,
    replacement,
  }))
  const request = {
    ...base,
    sourceDigest: 'src',
    approvals,
    paint: () => ({ program: 'standard', textures: maps.slots }),
    finish: () => ({}),
    textures: maps.textures,
  }
  const { bytes } = read(exportMaterialGlb(artifact, request))
  const gltf = read(
    await loadModelGltf(bytes, {
      revision: 1,
      decode: async (raw) => {
        const { width, height, data } = PNG.sync.read(Buffer.from(raw))
        return { width, height, pixels: Uint8Array.from(data) }
      },
    }),
  )
  assert.equal(gltf.world.instances.length, 2)
  assert.equal(gltf.world.textures.length, 3)
  for (const invalid of [
    { ...request, sourceDigest: 'other' },
    { ...request, outputRevision: 9 },
    { ...request, sourceFeatures: [{ item: 'pattern' as const, path: ['right'] }] },
  ]) {
    const result = exportMaterialGlb(artifact, invalid)
    assert.ok(!result.ok && result.error.code === 'render.glbRequired')
  }
})

test('An approved chart hit follows the full-detail triangle into the modeling source', () => {
  const model = read(openModelSource(joint, workshopV4))
  const display = read(materializeModel(model.parts, 7))
  const row = {
    ...rows[0],
    part: 'panel',
    role: 'finish',
    path: ['wall', 'panel'],
    owner: { kind: 'source', part: 'panel', document: joint.id, source: 'flared' },
    coordinates: { kind: 'chart', chartId: 'left', basisDigest: 'uv', seed: 7 },
  }
  const definition = model.plan.contentId
  const table = { ...input, definition, rows: [row] }
  const binding = materialBindings(display, table, { ...approved, definition, revision: 7 })
  const ray = {
    revision: 7,
    instance: 'draw0',
    origin: [-0.43, 0.54, 3],
    direction: [0, 0, -1],
  } as const
  const detail = read(repickModelFace(display, ray))
  assert.notEqual(detail.triangle, undefined)
  const hit = { revision: 7, instance: 'draw0', triangle: detail.triangle! }
  const selection = read(binding.select(hit, { model, ray }))
  assert.equal(selection.address?.source, 'flared')
  assert.equal(selection.address?.patch, 'left')
  assert.equal(read(binding.select({ ...hit, triangle: 0 }, { model, ray })).address, null)
  assert.equal(binding.select(hit, { model, ray: { ...ray, instance: 'foreign' } }).ok, false)
})

test('One reassigned finish changes a single surface upload and sends zero geometry bytes', () => {
  const first = materialBindings(artifact, input, approved)
  const hit = read(first.select({ revision: 4, instance: 'draw0', triangle: 0 }))
  const changed = first.reassign(hit, 'right')
  const second = materialBindings(artifact, changed, approved)
  assert.throws(() => second.reassign(hit, 'left'), /latest display/)
  const reuse = new WeakMap<ArtifactMesh, Mesh>()
  const before = modelWorld(artifact, { paint: first.paint, reuse })
  const after = modelWorld({ ...artifact, revision: 5 }, { paint: second.paint, reuse })
  assert.deepEqual(
    before.surfaces.map((s) => s.roughness),
    [0.2, 0.6],
  )
  assert.deepEqual(
    after.surfaces.map((s) => s.roughness),
    [0.6, 0.6],
  )
  assert.equal(before.meshes[0], after.meshes[0])
  const uploads: string[] = []
  const sink: SceneSink = {
    generation: () => 1,
    writeBuffer: (id) => void uploads.push(id),
    writeTexture: (id) => void uploads.push(id),
  }
  const pack = createScenePack(),
    view = {}
  pack.sync(before, view, 0)
  pack.flush(sink)
  assert.ok(uploads.length > 1)
  uploads.length = 0
  pack.sync(after, view, 1)
  pack.flush(sink)
  assert.deepEqual(uploads, ['scene.surfaces'])
})
