import { standardMaterial } from '../src/features/material/define'
import assert from 'node:assert/strict'
import test from 'node:test'
import { probeValues } from '../src/host/context'
import { createSceneProbe, sceneHost } from '../src/host/scene'
import type { HostContext } from '../src/host/types'
import { hierarchyHost, type HierarchyState } from '../src/host/virtual'
import type { Plan } from '../src/ir/types'
import { boxMesh } from '../src/scene/meshes'
import type { ScenePack } from '../src/scene/pack'
import type { Instance, RenderWorld, ViewCamera } from '../src/scene/types'
import type { VirtualFrame } from '../src/virtual/gpu'
import type { GeometryPage } from '../src/virtual/types'

const root: GeometryPage = {
  id: 'rock',
  center: [0, 0, 0],
  radius: 1,
  triangles: 12,
  error: 0,
  children: [],
  bytes: 512,
  hash: 1,
}
const placement: Instance = { id: 'stone', mesh: root.id, surface: 'basalt', position: [0, 0, -8] }
const source: VirtualFrame = {
  meshes: [{ id: root.id, root: root.id, pages: [root] }],
  placements: [placement],
  rasterCandidates: new Set(),
  raster: false,
  epoch: 1,
  pixels: 2,
}
const world: RenderWorld = {
  id: 'valley',
  revision: 1,
  meshes: [boxMesh(root.id)],
  textures: [],
  lights: [],
  environment: {},
  surfaces: [{ id: 'basalt', program: 'standard' }],
  instances: [placement],
  virtualGeometry: source,
}

test('virtual probes reuse only successful dimensions, with fresh policy and no live slot lookups', () => {
  const probe = createSceneProbe()
  const plan = {} as Plan
  const inputs = sceneHost().inputs!
  let packs = 0
  const check = (frame: VirtualFrame) => {
    const answers: unknown[] = []
    probe({ ...world, virtualGeometry: frame }, plan, (values) => {
      const states = new Map<string, unknown>()
      const context = {
        world: { ...world, virtualGeometry: frame },
        frame: 0,
        [probeValues]: values,
        state(scope: string, create: () => unknown) {
          if (!states.has(scope)) {
            if (scope === 'world') packs++
            states.set(scope, create())
          }
          return states.get(scope)
        },
      } as unknown as HostContext
      for (const name of [
        'nodeCount',
        'instanceCount',
        'workgroups',
        'feedbackWords',
        'epoch',
        'pixels',
      ])
        answers.push(inputs['geometry.virtual.' + name](context))
    })
    return answers
  }
  assert.deepEqual(check(source), [1, 1, 1, 5, 1, 2])
  assert.deepEqual(
    check({ ...source, placements: [{ ...placement }], epoch: 2, pixels: 0 }),
    [1, 1, 1, 5, 2, 0],
  )
  assert.equal(packs, 1)
  const changed = {
    ...source,
    meshes: [{ ...source.meshes[0], pages: [{ ...root, children: ['fine'] }] }],
  }
  assert.throws(() => check(changed), /missing/)
  assert.deepEqual(check(source), [1, 1, 1, 5, 1, 2])
  assert.equal(packs, 2)
  const tree = changed.meshes[0]
  assert.deepEqual(
    check({ ...source, meshes: [{ ...tree, pages: [...tree.pages, { ...root, id: 'fine' }] }] }),
    [2, 1, 1, 6, 1, 2],
  )
  assert.equal(packs, 3)
})

test('live hierarchy keeps layout across lighting, threshold and transform revisions and reuploads on slot recycling', () => {
  let slot = 0
  const pack = { slotOf: () => slot } as unknown as ScenePack
  const state: HierarchyState = {}
  const host = hierarchyHost(
    () => pack,
    () => state,
  )
  let generation = 1
  let revision = 0
  const perspective: ViewCamera = { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 }
  const probe = (frame: VirtualFrame, aspect = 2, submit = true, camera: ViewCamera = perspective) => {
    const writes: string[] = []
    const accepted: (() => void)[] = []
    const ctx = {
      world: {
        ...world,
        instances: frame.placements,
        virtualGeometry: frame,
        revision: ++revision,
      },
      camera,
      renderSize: [400, 200],
      outputSize: [200 * aspect, 200],
      historyValid: true,
      generation: () => generation,
      afterSubmit: (fn: () => void) => accepted.push(fn),
      writeBuffer: (key: string) => writes.push(key),
    } as unknown as HostContext
    // Request shadow changes first, before the graph asks for buffer sizes.
    const changed = host.changedCut(ctx)
    host.operations!['scene.uploadHierarchy'](ctx)
    if (submit) for (const fn of accepted) fn()
    return [changed, writes.length]
  }
  assert.deepEqual(probe(source), [true, 2])
  const ortho: ViewCamera = {
    position: perspective.position,
    rotation: perspective.rotation,
    near: perspective.near,
    projection: 'orthographic',
    height: 1,
    far: 100,
  }
  assert.deepEqual(probe(source, 2, true, ortho), [true, 0])
  assert.deepEqual(probe(source, 2, true, ortho), [false, 0])
  assert.deepEqual(probe(source, 2, false, { ...ortho, height: 2 }), [true, 0])
  assert.deepEqual(probe(source, 2, true, ortho), [false, 0])
  assert.deepEqual(probe(source, 2, true, { ...ortho, far: 200 }), [true, 0])
  assert.deepEqual(probe(source), [true, 0])
  assert.deepEqual(probe({ ...source, placements: [placement] }), [false, 0])
  assert.deepEqual(probe({ ...source, pixels: 1 }, 2, false), [true, 0])
  assert.deepEqual(probe(source), [false, 0])
  assert.deepEqual(probe(source, 1), [true, 0])
  const moved = { ...source, placements: [{ ...placement, position: [4, 0, -8] as const }] }
  assert.deepEqual(probe(moved, 1), [true, 0])
  slot = 7
  assert.deepEqual(probe(moved, 1, false), [true, 2])
  assert.deepEqual(probe(moved, 1), [true, 2])
  assert.equal(state.uploaded?.layout.nodes[6], 7)
  generation++
  assert.deepEqual(probe(moved, 1), [false, 2])
  assert.deepEqual(probe(moved, 1), [false, 0])
  const pinned = { ...moved, pixels: Infinity }
  assert.deepEqual(probe(pinned, 1), [true, 0])
  assert.deepEqual(probe(pinned, 2), [false, 0])
})

test('only the built-in one-sided opaque standard contract can use the visibility resolve', () => {
  const enabled = sceneHost().inputs!['virtual.rasterEnabled']
  function path(material: ReturnType<typeof standardMaterial>, displaced = false) {
    const context = {
      world: { ...world, virtualGeometry: { ...source, raster: true } },
      plan: {
        document: { materials: [material] },
        modules: displaced ? [{ fills: 'material.offset' }] : [],
      },
    } as unknown as HostContext
    return enabled(context)
  }
  const original = standardMaterial()
  assert.equal(path(original), 1)
  assert.equal(path(standardMaterial('standard', { description: 'Basalt' })), 1)
  for (const option of [
    { doubleSided: true },
    { emissive: true },
    { transparent: true },
    { masked: true },
  ]) {
    assert.equal(path(standardMaterial('standard', option)), 0)
  }
  assert.equal(path(original, true), 0)
  assert.equal(
    path({ ...original, modules: original.modules.map((m) => ({ ...m, code: 'custom' })) }),
    0,
  )
})
