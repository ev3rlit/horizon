// Read-only 01 analysis. Runs the existing CPU selectors and records submissions without a GPU.
// From repository root: node --import tsx docs/features/graphics/v3/verification/inspect.mts
import assert from 'node:assert/strict'
import {
  render,
  parseDocument,
  serializeDocument,
  hashDocument,
} from '../../../../../packages/rendering/src/index.ts'
import { createRecordingDevice } from '../../../../../packages/rendering/src/backend.ts'
import {
  createRenderer,
  sphereMesh,
  type RenderWorld,
} from '../../../../../packages/rendering/src/host/index.ts'
import { temporalResolve } from '../../../../../packages/rendering/src/features/index.ts'
import { createScenePack } from '../../../../../packages/rendering/src/scene/pack.ts'
import { splitPosition } from '../../../../../packages/rendering/src/scene/math.ts'
import { cameraPlanes, pixelHeight } from '../../../../../packages/rendering/src/scene/camera.ts'
import {
  countCulling,
  createLodState,
  cullInstances,
  selectLevels,
  levelCode,
} from '../../../../../packages/rendering/src/scene/cull.ts'
import { packGeometryHierarchy } from '../../../../../packages/rendering/src/virtual/hierarchy.ts'
import type { VirtualMesh } from '../../../../../packages/rendering/src/virtual/types.ts'
import { historyStep } from '../../../../../packages/rendering/src/features/temporal/policy.ts'
import { eye } from '../../../../../packages/rendering/tests/gpu/geometry.world.ts'
import scene from '../../../../../packages/rendering/tests/gpu/geometry-lit.scene.ts'

const sizes = [
  [1920, 1080],
  [3840, 2160],
] as const
const cam = eye([0, 0, 0], [0, 0, -1], { fov: Math.PI / 3 })
const { world, camera, document: original, modules } = scene

function packOf(data: RenderWorld) {
  const p = createScenePack()
  p.sync(data, {}, 0)
  return p
}
function select(
  p: ReturnType<typeof packOf>,
  height: number,
  camera: typeof cam,
  minimum: number,
  pictures: number,
) {
  const { cell, local } = splitPosition(camera.position)
  const view = {
    cell,
    origin: local,
    pixelAngle: pixelHeight(camera, height),
    delta: 1 / 60,
    historyValid: false,
  }
  const lod = createLodState()
  selectLevels(
    p,
    view,
    {
      pixel_error: 1,
      hysteresis: 0.15,
      minimum_pixels: minimum,
      maximum_distance: 1e6,
      impostor_pixels: pictures,
      impostor_count: pictures ? 16 : 0,
      fade_rate: 4,
    },
    lod,
  )
  const list = cullInstances(
    p,
    view,
    {
      planes: cameraPlanes(camera, 16 / 9).flat(),
      margin: 0,
      pad: 0,
      minimum_radius: 0,
      flags: 0,
      without: 0,
    },
    lod,
  )
  const [alive, vanished, seen, , , , , cards, triangles] = countCulling(p, list.inside, lod)
  return {
    height,
    minimum,
    pictures,
    alive,
    vanished,
    frustum: list.instances,
    seen,
    cards,
    triangles,
    first: lod.selection[0] & 15,
  }
}

const ball = { ...sphereMesh('probe', { radius: 5, segments: 24 }), impostor: true }
const distant: RenderWorld = {
  ...world,
  meshes: [ball],
  instances: [{ id: 'far', mesh: ball.id, surface: 'stone0', position: [0, 0, -10000] }],
}
const one = packOf(distant)
const far = sizes.flatMap(([, h]) =>
  [
    [1, 0],
    [1, 24],
    [0, 24],
  ].map(([m, i]) => select(one, h, cam, m, i)),
)
assert.deepEqual(
  far.map((r) => r.first),
  [levelCode.none, levelCode.none, levelCode.impostor, 1, levelCode.impostor, levelCode.impostor],
)

const pack = packOf(world)
function flush() {
  const writes: Record<string, number> = {}
  pack.flush({
    generation: () => 1,
    writeBuffer(id, offset, data) {
      writes[id] = (writes[id] ?? 0) + data.byteLength
    },
    writeTexture() {
      throw Error('Unexpected texture in rock field')
    },
  })
  return writes
}
const initial = flush()
const repeat = flush()
const field = {
  instances: world.instances.length,
  slotCapacity: pack.capacity('instances'),
  strideBytes: pack.table('instances').words().stride * 4,
  eligiblePairs: pack.count('impostors'),
  initial,
  repeat,
  selection: sizes.flatMap(([, h]) => [0, 24].map((i) => select(pack, h, camera, 1, i))),
}
assert.equal(field.instances, 100144)
assert.deepEqual(repeat, {})

// Keep only the root resident. Vary the number of placements and the number of page descriptors.
const hierarchies = []
for (const pages of [1, 7, 31]) {
  const mesh: VirtualMesh = {
    id: 'p0',
    root: 'p0',
    pages: Array.from({ length: pages }, (_, i) => ({
      id: 'p' + i,
      center: [0, 0, 0],
      radius: 1,
      error: 2 * i + 1 < pages ? 1 : 0,
      bytes: 16,
      hash: i,
      triangles: 1,
      children: 2 * i + 1 < pages ? ['p' + (2 * i + 1), 'p' + (2 * i + 2)] : [],
    })),
  }
  for (const placements of [1, 128, 4096]) {
    const input = Array.from({ length: placements }, (_, i) => ({
      ...distant.instances[0],
      id: String(i),
      mesh: 'p0',
    }))
    let visits = 0
    const out = packGeometryHierarchy([mesh], input, (p, page) => {
      visits++
      return page.id === mesh.root ? Number(p.id) : undefined
    })
    const descriptorBytes = out.nodes.byteLength + out.ranges.byteLength
    assert.equal(descriptorBytes, placements * (48 * pages + 8))
    assert.equal(visits, placements * pages)
    hierarchies.push({ pages, placements, visits, descriptorBytes, feedbackWords: out.feedbackWords })
  }
}
const previous = {
  time: 1,
  sameScope: true,
  sameProjectionModel: true,
  scale: [1, 1],
  continuity: 'continuous',
} as const
const continuity = ['continuous', 'cameraCut', 'seek', 'handoff', 'worldReplaced'] as const
const transitions = continuity.map((continuity) => ({
  continuity,
  ...historyStep(previous, { ...previous, time: 2, continuity }),
}))
const composed = render.define(
  'farStudy',
  original,
  render.remove('resolve.bilinear', 'feature'),
  temporalResolve(),
)
const parsed = parseDocument(serializeDocument(composed))
assert.equal(hashDocument(parsed), hashDocument(composed))
const recorded = []

for (const compute of [true, false]) {
  const device = createRecordingDevice({ compute })
  const conflict = render.compileResult(
    render.define('bad', original, temporalResolve()),
    device.capabilities,
  )
  assert.equal(conflict.ok, false)
  if (conflict.ok) throw Error('Expected two competing writers')
  assert.equal(conflict.error.code, 'render.ambiguousOrder')
  const renderer = createRenderer({
    device,
    modules,
    execution: { resolution: 'native', trace: 'counters', mode: 'auto' },
  })
  for (const size of sizes) {
    const view = await renderer.view({
      id: 'probe',
      document: parsed,
      world,
      camera,
      size,
      jitter: true,
    })
    view.render({ time: 0, delta: 0 })
    const a = view.inspect()
    view.render({ time: 1 / 60, delta: 1 / 60 })
    const b = view.inspect()
    assert.equal(b.execution.submitted, 2)
    assert.deepEqual(b.renderSize, size)
    assert.deepEqual(b.outputSize, size)
    await assert.rejects(view.update({ scale: [2, 3] }), /1:1/)
    assert.equal(view.inspect().work!.submission, b.work!.submission)
    const passes = [a, b].map((s) =>
      Object.fromEntries(
        s.passes.filter((p) => /temporal\.|impostor/i.test(p.pass)).map((p) => [p.pass, p.state]),
      ),
    )
    const resources = b.resources
      .filter((r) =>
        [
          'scene.depth',
          'scene.color',
          'scene.resolved',
          'temporal.color',
          'temporal.surface',
          'geometry.impostorDepth',
        ].includes(r.id),
      )
      .map(({ id, size, estimatedBytes }) => ({ id, size, estimatedBytes }))
    assert.equal(passes[0]['geometry.impostorBake'], 'ran')
    assert.equal(passes[1]['geometry.impostorBake'], 'fresh')
    for (const frame of passes)
      for (const stage of ['prepare', 'accumulate', 'sharpen'])
        assert.equal(frame['temporal.' + stage], 'ran')
    for (const r of resources)
      if (r.id !== 'geometry.impostorDepth') assert.deepEqual(r.size, [...size, 1])
    recorded.push({
      compute,
      conflict: conflict.error.code,
      render: b.renderSize,
      output: b.outputSize,
      passes,
      resources,
    })
    view.dispose()
  }
  renderer.dispose()
  assert.deepEqual(device.live, [])
  device.dispose()
}
console.log(JSON.stringify({ far, field, hierarchies, transitions, recorded }, null, 2))
