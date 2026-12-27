import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../src/index'
import { createRecordingDevice } from '../src/backend'
import * as f from '../src/features'
import {
  createRenderer,
  deformationUsage,
  sceneHost,
  sceneData,
  lookAt,
  type RenderView,
} from '../src/host'
import {
  characterGeometry,
  compileIndexedDeformation,
  deformWorld,
  type DeformationRow,
  type IndexedDeformation,
} from '../src/integration'
import { fault } from '../src/ir/fault'
import { compose } from '../src/scene/math'

function binding() {
  const positions = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
  ]
  const corners = [0, 1, 2, 0, 2, 3]
  const normals = corners.map(() => [0, 0, 1])
  const tangents = corners.map(() => [1, 0, 0, 1])
  return {
    instance: 'flag',
    generation: 1,
    mappingRevision: 1,
    bindingRevision: 1,
    sample: {
      key: 'cloth',
      revision: 1,
      topology: 1,
      corners,
      normals,
      tangents,
      uv: corners.map((i) => positions[i].slice(0, 2)),
      winding: [1, 1],
    },
    vertex: {
      positions,
      normals: structuredClone(normals),
      tangents: structuredClone(tangents),
      table: { offsets: [0, 1, 2, 3, 4], joints: [0, 0, 0, 0], values: [1, 1, 1, 1] },
    },
  } satisfies IndexedDeformation
}
function frame(dx = 0) {
  return {
    positions: binding().vertex.positions.map(([x, y, z]) => [x + dx, y, z]),
    palette: [compose([dx, 0, 0])],
  }
}
function sample(
  row: DeformationRow,
  tick = 1,
  path: 'cpu' | 'vertex' | 'auto' = 'vertex',
  maxBytes?: number,
) {
  return deformWorld(
    {
      id: 'wind',
      revision: tick,
      meshes: [],
      textures: [],
      lights: [],
      environment: {},
      surfaces: [{ id: 'cloth', program: 'standard' }],
      instances: [{ id: 'flag', mesh: 'quad', surface: 'cloth', position: [0, 0, 0] }],
    },
    { scope: 'motion', generation: 1, tick, at: tick, path, maxBytes, instances: [row] },
  )
}

test('fixed corners | immutable plan, mutable input, mutable mesh, JSON and explicit expanded path', () => {
  const input = binding()
  input.sample.winding[1] = -1
  const make = compileIndexedDeformation(input)
  const first = frame()
  const row = make(first)
  input.sample.corners[3] = 1
  input.vertex.positions[0][2] = 77
  first.positions[0][0] = 100
  assert(Object.isFrozen(row.sample.corners) && Object.isFrozen(row.sample.positions[0]))
  const initial = sample(row)
  const mesh = initial.meshes[0]
  assert.equal(mesh.positions.length, 12)
  assert.equal(mesh.positions[0], 0)
  assert.deepEqual([...mesh.indices], [0, 1, 2, 0, 3, 2])
  assert.deepEqual(sample(JSON.parse(JSON.stringify(row))).meshes, initial.meshes)
  const expanded = sample({ ...row, layout: undefined }).meshes[0]
  assert.equal(expanded.positions.length, 18)
  assert.deepEqual([...expanded.indices], [0, 1, 2, 3, 5, 4])
  for (const [stream, width] of [
    ['positions', 3],
    ['normals', 3],
    ['tangents', 4],
    ['uvs', 2],
  ] as const) {
    const values = (m: typeof mesh) =>
      [...m.indices].flatMap((i) => [...m[stream]!.slice(i * width, (i + 1) * width)])
    assert.deepEqual(values(mesh), values(expanded))
  }
  mesh.normals!.fill(9)
  mesh.indices.fill(3)
  const next = sample(make(frame(0.25)), 2).meshes[0]
  assert.equal(next.positions[0], 0.25)
  assert.deepEqual([...next.normals!.slice(0, 3)], [0, 0, 1])
  assert.deepEqual([...next.indices], [0, 1, 2, 0, 3, 2])
})

test('fixed corners | split each seam independently and keep coincident source points distinct', () => {
  for (const channel of ['normal', 'tangent', 'uv', 'bind normal', 'bind tangent', 'distinct']) {
    const b = binding()
    const next = frame()
    if (channel === 'normal') b.sample.normals[3] = [0, 1, 0]
    if (channel === 'tangent') b.sample.tangents[3][3] = -1
    if (channel === 'uv') b.sample.uv[3][0] = 1e-12
    if (channel === 'bind normal') b.vertex.normals[3] = [0, 1, 0]
    if (channel === 'bind tangent') b.vertex.tangents[3][3] = -1
    if (channel === 'distinct') {
      b.sample.corners[3] = 4
      b.vertex.positions.push([0, 0, 0])
      next.positions.push([0, 0, 0])
      b.vertex.table.offsets.push(5)
      b.vertex.table.joints.push(0)
      b.vertex.table.values.push(1)
    }
    const row = compileIndexedDeformation(b)(next)
    assert.deepEqual([...sample(row).meshes[0].indices], [0, 1, 2, 3, 2, 4], channel)
  }
})

test('fixed corners | reject invalid topology, direction, bind, palette and checked CPU disagreement', () => {
  for (const change of [
    (b: ReturnType<typeof binding>) => (b.sample.corners[2] = 5),
    (b: ReturnType<typeof binding>) => (b.sample.winding[1] = 0),
    (b: ReturnType<typeof binding>) => b.sample.normals.pop(),
    (b: ReturnType<typeof binding>) => (b.sample.tangents[0][3] = 0.5),
    (b: ReturnType<typeof binding>) => (b.sample.uv[4][0] = NaN),
    (b: ReturnType<typeof binding>) => (b.vertex.normals[3][2] = Infinity),
    (b: ReturnType<typeof binding>) => (b.vertex.tangents[3] = [0, 0, 0, 1]),
  ]) {
    const b = binding()
    change(b)
    assert.throws(() => compileIndexedDeformation(b))
  }
  const make = compileIndexedDeformation(binding())
  assert.throws(
    () => sample({ ...make(frame()), layout: 'other' as 'indexed' }),
    /Unknown deformation layout/,
  )
  const b = binding()
  b.vertex.table.values[0] = 0.8
  assert.throws(() => sample(compileIndexedDeformation(b)(frame())), /differ/)
  assert.throws(() => sample(make({ ...frame(), palette: [] })), /influence/)
  assert.throws(() => sample(make({ ...frame(), positions: [] })), /count/)
  assert.throws(() => sample(make({ ...frame(), positions: frame(1).positions })), /differ/)
  const bad = frame()
  bad.positions[2][1] = Infinity
  assert.throws(() => sample(make(bad)), /position/)
})

const document = (path: 'cpu' | 'vertex' | 'auto', shadow = false) =>
  render.define(
    'flag',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.standardMaterial(),
    characterGeometry({ prepass: true, occlusion: false }, path),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    ...(shadow
      ? [f.localShadows({ resolution: 1024, smallest: 256, largest: 256, lights: 1, updates: 2 })]
      : []),
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )
const camera = {
  position: [0, 0, 5] as const,
  rotation: lookAt([0, 0, 5], [0, 0, 0]),
  fov: 1,
  near: 0.04,
}
const time = (t: number) => ({ time: t / 60, delta: 1 / 60 })
async function floats(view: RenderView, key: string) {
  const { data } = await view.capture(key)
  return new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4)
}

for (const compute of [true, false]) {
  test(
    'indexed shadow | restart on resize and hold the original index buffer across changing seams, compute=' +
      compute,
    async () => {
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({
        device,
        modules: [sceneHost(), f.shadowHost()],
        deformationRetention: {},
      })
      const at = (tick: number) => {
        const b = binding()
        if (tick > 1) b.sample.uv[tick % 2 ? 4 : 3][0] = 0.5
        const row = compileIndexedDeformation(b)(frame(tick / 4))
        return {
          ...sample(row, tick),
          lights: [
            {
              kind: 'point' as const,
              id: 'lamp',
              position: [0, 0, 3] as const,
              color: [1, 1, 1] as const,
              candela: 250,
              range: 20,
            },
          ],
        }
      }
      const begin = device.begin.bind(device)
      const faces: Promise<Uint32Array>[] = []
      device.begin = (id) => {
        const enc = begin(id)
        return {
          ...enc,
          raster(pass) {
            if (/^shadow\.update\d+\.solid$/.test(pass.label)) {
              const index = pass.batches[0].indices!
              assert.equal(index.description.label, 'shadow.frozen.scene.indices')
              faces.push(
                enc
                  .read(index)
                  .then(({ data }) => new Uint32Array(data.buffer, data.byteOffset, 6).slice()),
              )
            }
            enc.raster(pass)
          },
        }
      }
      try {
        const v = await renderer.view({
          id: 'iris',
          world: at(1),
          document: document('vertex', true),
          camera,
          size: [160, 90],
        })
        for (let i = 1; i <= 7; i++) {
          if (i > 1) await v.update({ world: at(i) })
          v.render(time(i))
          await device.idle()
          const tick = i === 1 ? 1 : i < 5 ? 2 : 5
          const expected = at(tick).meshes[0].indices
          assert.equal(v.inspect().metrics['render.shadow.deformation.tick'], tick)
          assert.equal(faces.length, 2)
          for (const saved of await Promise.all(faces.splice(0))) assert.deepEqual(saved, expected)
          const published = (await v.capture('shadow.lights')).data[1]
          assert.equal(published, i < 4 ? 0 : 6)
        }
      } finally {
        renderer.dispose()
        await device.idle()
        assert.deepEqual(device.live, [])
        assert.equal(deformationUsage(device).bytes, 0)
      }
    },
  )
  test(
    'fixed corners | shared binding keeps expanded neighbours and their palettes in separate ranges, compute=' +
      compute,
    async () => {
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({ device, modules: [sceneHost()] })
      const make = compileIndexedDeformation(binding())
      const indexed = make(frame(0.25))
      const other = { ...make(frame(0.75)), instance: 'second', layout: undefined }
      const { deformations, ...base } = sample(indexed)
      const world = deformWorld(
        { ...base, meshes: [], instances: [base.instances[0], { ...base.instances[0], id: 'second' }] },
        { ...deformations!, instances: [indexed, other] },
      )
      try {
        const v = await renderer.view({
          id: 'mixed',
          world,
          document: document('vertex'),
          camera,
          size: [160, 90],
        })
        v.render(time(1))
        const headers = await floats(v, 'scene.deformations')
        const operands = await floats(v, 'scene.vertexOperands')
        for (let i = 0; i < 10; i++) {
          const start = Math.abs(headers[4 * i + 3]) - 2
          const palette = operands[4 * (start + 1)]
          assert.equal(operands[4 * palette + 3], i < 4 ? 0.25 : 0.75)
          assert.equal(operands[4 * (start + 2)], 1)
        }
        assert.equal(v.inspect().metrics['render.deformation.indexed'], 1)
      } finally {
        renderer.dispose()
        assert.deepEqual(device.live, [])
      }
    },
  )
  test(
    'fixed corners | prior sample follows the original corner across a seam split and rejected submit, compute=' +
      compute,
    async () => {
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({ device, deformationRetention: {}, modules: [sceneHost()] })
      const make = compileIndexedDeformation(binding())
      const cut = binding()
      cut.vertex.tangents[3][3] = -1
      const split = compileIndexedDeformation(cut)
      try {
        const world = sample(make(frame(0.25)))
        const v = await renderer.view({
          id: 'main',
          world,
          document: document('vertex'),
          camera,
          size: [160, 90],
        })
        v.render(time(1))
        await device.idle()
        const data = await floats(v, 'scene.deformations')
        assert.equal(data[0], 0.25)
        assert(data[3] < 0)
        assert.equal(v.inspect().metrics['render.deformation.bytes'], (4 + 3 + 4 * 5) * 16)
        assert.equal(v.inspect().metrics['render.deformation.indexed'], 1)
        const usage = deformationUsage(device)
        assert.equal(usage.historyBytes, 6 * 24)
        assert.equal(
          usage.bytes,
          4 * 32 + 6 * 4 + (4 + 3 + 4 * 5) * 16 + (device.language === 'glsl' ? 4 * 32 + 32 : 0),
        )
        await v.update({ world: sample(make(frame(0.5)), 2) })
        const begin = device.begin.bind(device)
        device.begin = (id) => ({
          ...begin(id),
          submit() {
            throw fault('frameDropped', [], 'dropped sample')
          },
        })
        assert.throws(() => v.render(time(2)), /dropped sample/)
        device.begin = begin
        await device.idle()
        await v.update({ world: sample(split(frame(0.75)), 3) })
        v.render(time(3))
        await device.idle()
        const header = await floats(v, 'scene.deformations')
        assert.deepEqual(
          [0, 1, 2, 3, 4].map((i) => header[i * 4]),
          [0.25, 1.25, 1.25, 0.25, 0.25],
        )
        assert(header[3] > 0 && header[15] > 0)
        const operands = await floats(v, 'scene.vertexOperands')
        assert.equal(operands[(header[15] - 2 + 4) * 4 + 3], -1)
        assert.equal(operands[(header[3] - 2 + 4) * 4 + 3], 1)
        await v.update({ world: sample(make(frame(1)), 4) })
        v.render({ ...time(4), cut: true })
        const reset = await floats(v, 'scene.deformations')
        assert.equal(reset[0], 1)
        assert(reset[3] < 0)
      } finally {
        renderer.dispose()
        await device.idle()
        assert.deepEqual(device.live, [])
        assert(Object.values(deformationUsage(device)).every((v) => !v))
      }
    },
  )
  test(
    'fixed corners | exact capacity, explicit CPU, forced vertex and automatic fallback, compute=' +
      compute,
    async () => {
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({ device, modules: [sceneHost()] })
      const make = compileIndexedDeformation(binding())
      const row = make(frame())
      try {
        for (const path of ['auto', 'cpu', 'vertex'] as const) {
          const cap = path === 'vertex' ? 432 : 64
          const world = sample(row, 1, path, cap)
          const v = await renderer.view({
            id: path,
            world,
            document: document(path),
            camera,
            size: [160, 90],
          })
          v.render(time(1))
          assert.equal(
            v.inspect().metrics['render.deformation.' + (path === 'vertex' ? 'vertex' : 'cpu')],
            1,
          )
          assert.equal(v.inspect().metrics['render.deformation.bytes'], cap)
          await assert.rejects(v.update({ world: sample(row, 2, path, cap - 1) }))
          v.dispose()
        }
      } finally {
        renderer.dispose()
        assert.deepEqual(device.live, [])
      }
    },
  )
}
