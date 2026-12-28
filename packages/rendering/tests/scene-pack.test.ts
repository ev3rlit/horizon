import assert from 'node:assert/strict'
import test from 'node:test'
import { instanceFlag, sceneBuffers } from '../src/scene/layout'
import { boxMesh, sphereMesh } from '../src/scene/meshes'
import { createScenePack, type SceneSink } from '../src/scene/pack'
import { createRanges } from '../src/scene/table'
import type { Instance, RenderWorld, Surface, TextureData } from '../src/scene/types'
import { validateWorld, validateWorldResult } from '../src/scene/validate'
import { elementLayout } from '../src/shader/layout'

const box = boxMesh('box', 2)
const ball = sphereMesh('ball', { radius: 1, segments: 16 })
const stone: Surface = { id: 'stone', program: 'standard', roughness: 0.5 }
const moss: Surface = { id: 'moss', program: 'plants' }
const place = (id: string, x: number, more: Partial<Instance> = {}): Instance => ({
  id,
  mesh: 'box',
  surface: 'stone',
  position: [x, 0, 0],
  ...more,
})
const empty: RenderWorld = {
  id: 'w',
  revision: 1,
  meshes: [box, ball],
  textures: [],
  surfaces: [stone, moss],
  instances: [],
  lights: [],
  environment: {},
}

type Write = { id: string; offset: number; bytes: number; later?: () => void }
function sink(generations: Record<string, number | null> = {}) {
  const writes: Write[] = []
  const out: SceneSink = {
    generation: (id) => (id in generations ? generations[id] : 1),
    writeBuffer: (id, offset, data, later) =>
      void writes.push({ id, offset, bytes: data.byteLength, later }),
    writeTexture: (id, _region, data, later) =>
      void writes.push({ id, offset: 0, bytes: data.byteLength, later }),
  }
  return { out, take: () => writes.splice(0) }
}
const strideOf = (name: keyof typeof sceneBuffers) => elementLayout(sceneBuffers[name].fields).size

test('ranges are reused and neighbours merge', () => {
  const ranges = createRanges()
  const [a, b, c] = [10, 20, 30].map((n) => ranges.allocate(n))
  assert.deepEqual([a, b, c], [0, 10, 30])
  ranges.release(a, 10)
  ranges.release(b, 20)
  assert.equal(ranges.allocate(25), 0)
  assert.equal(ranges.allocate(40), 60)
  assert.equal(ranges.used(), 95)
  assert.equal(ranges.capacity(), 128)
})

test('only elements that changed are uploaded', () => {
  const pack = createScenePack()
  const view = {}
  const { out, take } = sink()
  const list = Array.from({ length: 100 }, (_, i) => place(`i${i}`, i * 3))
  pack.sync({ ...empty, instances: list }, view, 0)
  pack.flush(out)
  assert.ok(take().every((write) => write.later === undefined))
  pack.sync({ ...empty, instances: list }, view, 1)
  pack.flush(out)
  assert.deepEqual(take(), [])

  const moved = [...list]
  moved[70] = place('i70', 1000)
  pack.sync({ ...empty, revision: 2, instances: moved }, view, 2)
  pack.flush(out)
  const stride = strideOf('instances')
  assert.deepEqual(
    take().map(({ id, offset, bytes }) => ({ id, offset, bytes })),
    [{ id: 'scene.instances', offset: 70 * stride, bytes: stride }],
  )
})

test('a moved instance keeps its previous transform for exactly one frame', () => {
  const pack = createScenePack()
  const view = {}
  const instances = pack.table('instances')
  const at = (field: string) => instances.read(0, field)
  pack.sync({ ...empty, instances: [place('a', 5)] }, view, 0)
  assert.deepEqual(at('previousPosition'), [5, 0, 0])
  pack.sync({ ...empty, revision: 2, instances: [place('a', 1030)] }, view, 1)
  assert.deepEqual(
    [at('cell'), at('position')],
    [
      [1, 0, 0],
      [6, 0, 0],
    ],
  )
  assert.deepEqual(
    [at('previousCell'), at('previousPosition')],
    [
      [0, 0, 0],
      [5, 0, 0],
    ],
  )
  assert.ok(at('flags')[0] & instanceFlag.moving)
  pack.sync({ ...empty, revision: 2, instances: [place('a', 1030)] }, view, 2)
  assert.deepEqual(
    [at('previousCell'), at('previousPosition')],
    [
      [1, 0, 0],
      [6, 0, 0],
    ],
  )
  assert.ok(!(at('flags')[0] & instanceFlag.moving))
})

test('two views of one world both see the same movement', () => {
  const pack = createScenePack()
  const [a, b] = [{}, {}]
  const previous = () => pack.table('instances').read(0, 'previousPosition')[0]
  const first = { ...empty, instances: [place('a', 1)] }
  const second = { ...empty, revision: 2, instances: [place('a', 2)] }
  pack.sync(first, a, 0)
  pack.sync(first, b, 0)
  pack.sync(second, a, 1)
  assert.equal(previous(), 1)
  pack.sync(second, b, 1)
  assert.equal(previous(), 1)
  pack.sync(second, a, 2)
  assert.equal(previous(), 2)
})

test('an instance keeps its slot while others come and go', () => {
  const pack = createScenePack()
  const view = {}
  pack.sync({ ...empty, instances: [place('a', 0), place('b', 1), place('c', 2)] }, view, 0)
  pack.sync({ ...empty, revision: 2, instances: [place('c', 2), place('d', 3)] }, view, 1)
  assert.equal(pack.slotOf('c'), 2)
  assert.equal(pack.slotOf('d'), 0)
  assert.equal(pack.slotOf('b'), undefined)
  assert.equal(pack.table('instances').read(1, 'flags')[0], 0)
  assert.equal(pack.count('instances'), 3)
})

test('batches group instances by program, mesh and level, with shadow casters first', () => {
  const pack = createScenePack()
  const instances = [
    place('a', 0, { castShadow: false }),
    place('b', 1),
    place('c', 2, { mesh: 'ball', surface: 'moss' }),
    place('d', 3),
  ]
  pack.sync({ ...empty, instances }, {}, 0)
  const row = (name: 'batches' | 'draws' | 'casterDraws', i: number, field: string) =>
    pack.table(name).read(i, field)[0]
  // The ball has two levels; its program sorts first.
  assert.deepEqual(pack.records('plants'), { first: 0, count: 2 })
  assert.deepEqual(pack.records('standard'), { first: 2, count: 1 })
  assert.deepEqual(pack.records('absent'), { first: 0, count: 0 })
  assert.deepEqual(
    [0, 1, 2].map((i) => row('draws', i, 'instanceCount')),
    [1, 0, 3],
  )
  assert.deepEqual(
    [0, 1, 2].map((i) => row('casterDraws', i, 'instanceCount')),
    [1, 0, 2],
  )
  assert.equal(row('draws', 2, 'indexCount'), 36)
  const first = row('batches', 2, 'first')
  assert.deepEqual(
    [0, 1, 2].map((i) => pack.table('members').read(first + i, 'instance')[0]),
    [1, 3, 0],
  )
  // Every level finds its own part of scene.meshes and scene.indices.
  assert.equal(row('batches', 1, 'mesh'), row('batches', 0, 'mesh') + 1)
  assert.equal(row('draws', 1, 'firstIndex'), row('draws', 0, 'firstIndex') + ball.indices.length)
  assert.equal(pack.table('instances').read(2, 'batch')[0], 0)
})

test('a mirrored instance draws reversed triangles', () => {
  const pack = createScenePack()
  const captured: Record<string, Uint32Array> = {}
  pack.sync(
    { ...empty, meshes: [box], instances: [place('a', 0), place('m', 3, { scale: [-1, 1, 1] })] },
    {},
    0,
  )
  pack.flush({
    generation: () => 1,
    writeBuffer: (id, offset, data) =>
      void (captured[`${id}@${offset}`] = new Uint32Array(data as Uint32Array)),
    writeTexture: () => {},
  })
  const plain = captured['scene.indices@0']
  const mirrored = captured['scene.indices@144']
  assert.deepEqual([...plain.slice(0, 3)], [mirrored[0], mirrored[2], mirrored[1]])
  assert.equal(pack.count('batches'), 2)
  assert.ok(pack.table('instances').read(1, 'flags')[0] & instanceFlag.mirrored)
})

test('packs share bounds by mesh identity while keeping instance transforms local', () => {
  let reads = 0
  const positions = new Proxy(box.positions, {
    get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++
      return Reflect.get(target, key, target)
    },
  })
  const mesh = { ...box, positions }
  const first = createScenePack()
  const second = createScenePack()
  const view = {}
  const instances = [place('a', 10, { scale: [2, 1, 1] })]
  // Only sync computes bounds. Uploading vertices would also read the coordinates.
  first.sync({ ...empty, meshes: [mesh], instances: [place('a', 5)] }, {}, 0)
  const initialReads = reads
  assert.ok(initialReads > 0)
  second.sync({ ...empty, meshes: [mesh], instances }, view, 0)
  assert.equal(reads, initialReads)
  const a = first.table('instances')
  const b = second.table('instances')
  assert.deepEqual(b.read(0, 'center'), [10, 0, 0])
  assert.deepEqual(b.read(0, 'extent'), [2, 1, 1])

  // Replace the geometry under the same id without changing the instance or its transform.
  const replacement = { ...box, positions: box.positions.map((v, i) => (i % 3 === 0 ? 2 * v + 3 : v)) }
  second.sync({ ...empty, revision: 2, meshes: [replacement], instances }, view, 1)
  assert.deepEqual(b.read(0, 'center'), [16, 0, 0])
  assert.deepEqual(b.read(0, 'extent'), [4, 1, 1])
  assert.equal(second.table('meshes').read(b.read(0, 'mesh')[0], 'radius')[0], Math.fround(Math.sqrt(6)))
  assert.deepEqual(a.read(0, 'center'), [5, 0, 0])
  assert.deepEqual(a.read(0, 'extent'), [1, 1, 1])
})

test('bounds follow rotation and uneven scale', () => {
  const pack = createScenePack()
  const quarter = Math.SQRT1_2
  pack.sync(
    { ...empty, instances: [place('a', 10, { scale: [1, 2, 3], rotation: [0, quarter, 0, quarter] })] },
    {},
    0,
  )
  const extent = pack
    .table('instances')
    .read(0, 'extent')
    .map((v) => Math.round(v * 1e4) / 1e4)
  // Half a turn quarter swaps x and z.
  assert.deepEqual(extent, [3, 2, 1])
  const [radius] = pack.table('instances').read(0, 'radius')
  assert.ok(radius >= Math.sqrt(3) * 3 && radius < Math.sqrt(3) * 3 + 0.01)
})

test('a mesh added while running is drawn only after its data arrived', () => {
  const pack = createScenePack()
  const view = {}
  const { out, take } = sink()
  pack.sync({ ...empty, meshes: [box], instances: [place('a', 0)] }, view, 0)
  pack.flush(out)
  take()
  const next = { ...empty, revision: 2, instances: [place('a', 0), place('b', 1, { mesh: 'ball' })] }
  pack.sync(next, view, 1)
  assert.equal(pack.count('batches'), 1)
  pack.flush(out)
  const waiting = take().filter((write) => write.later)
  assert.deepEqual(
    waiting.map((write) => write.id),
    ['scene.vertices', 'scene.indices'],
  )
  waiting[0].later!()
  pack.sync(next, view, 2)
  assert.equal(pack.count('batches'), 1)
  waiting[1].later!()
  pack.sync(next, view, 3)
  assert.equal(pack.count('batches'), 3)
})

test('splitting a resident prototype keeps the edited instance in the same frame', () => {
  const pack = createScenePack()
  const view = {}
  const { out, take } = sink()
  pack.sync({ ...empty, meshes: [box], instances: [place('a', 0), place('b', 3)] }, view, 0)
  pack.flush(out)
  take()
  const edited = { ...empty, revision: 2, instances: [place('a', 0), place('b', 3, { mesh: 'ball' })] }
  pack.sync(edited, view, 1)
  assert.equal(pack.count('batches'), 3)
  assert.ok(pack.table('instances').read(1, 'flags')[0] & instanceFlag.resident)
  pack.flush(out)
  const geometry = take().filter((w) => ['scene.vertices', 'scene.indices'].includes(w.id))
  assert.equal(geometry.length, 2)
  assert.ok(geometry.every((write) => !write.later))
})

test('a new instance joins the next frame when storage replacement completed its upload', () => {
  const pack = createScenePack()
  const view = {}
  const generations: Record<string, number> = {}
  const { out } = sink(generations)
  pack.sync({ ...empty, meshes: [box], instances: [place('a', 0)] }, view, 0)
  pack.flush(out)
  const added = { ...empty, revision: 2, instances: [place('a', 0), place('b', 3, { mesh: 'ball' })] }
  pack.sync(added, view, 1)
  assert.equal(pack.count('batches'), 1)
  generations['scene.vertices'] = 2
  generations['scene.indices'] = 2
  pack.flush(out)
  pack.sync(added, view, 2)
  assert.equal(pack.count('batches'), 3)
})

test('a replaced mesh stays visible', () => {
  const pack = createScenePack()
  const view = {}
  const { out, take } = sink()
  pack.sync({ ...empty, instances: [place('a', 0)] }, view, 0)
  pack.flush(out)
  take()
  pack.sync(
    { ...empty, revision: 2, meshes: [boxMesh('box', 3), ball], instances: [place('a', 0)] },
    view,
    1,
  )
  pack.flush(out)
  assert.ok(take().some((write) => write.id === 'scene.vertices' && !write.later))
  pack.sync(
    { ...empty, revision: 2, meshes: [boxMesh('box', 3), ball], instances: [place('a', 0)] },
    view,
    2,
  )
  assert.equal(pack.count('batches'), 1)
})

test('storage made anew is filled again completely', () => {
  const pack = createScenePack()
  const view = {}
  const generations: Record<string, number> = {}
  const { out, take } = sink(generations)
  const instances = [place('a', 0), place('b', 1)]
  pack.sync({ ...empty, instances }, view, 0)
  pack.flush(out)
  const before = take()
  for (const { id } of Object.values(sceneBuffers)) generations[id] = 2
  pack.sync({ ...empty, instances }, view, 1)
  pack.flush(out)
  assert.deepEqual(take(), before)
})

test('textures share arrays by encoding and mips reach every level', () => {
  const pack = createScenePack()
  const view = {}
  const texture = (id: string, encoding: 'color' | 'data', size: number): TextureData => ({
    id,
    encoding,
    width: size,
    height: size,
    pixels: new Uint8Array(size * size * 4),
  })
  const textures = [texture('c', 'color', 8), texture('n', 'data', 4), texture('c2', 'color', 3)]
  const surface = { ...stone, textures: { baseColor: 'c2', normal: 'n' } }
  pack.sync({ ...empty, textures, surfaces: [surface, moss] }, view, 0)
  const limit = { size: 2048, layers: 256 }
  assert.deepEqual(pack.textureSize('scene.colorTextures', limit), { width: 8, height: 8, depth: 2 })
  assert.deepEqual(pack.textureSize('scene.dataTextures', limit), { width: 4, height: 4, depth: 1 })
  assert.deepEqual(pack.table('surfaces').read(0, 'textures'), [1, 0, -1, -1])
  const { out, take } = sink()
  pack.flush(out)
  const sizes = (id: string) => take_.filter((write) => write.id === id).map((write) => write.bytes)
  const take_ = take()
  assert.deepEqual(sizes('scene.colorTextures'), [256, 64, 16, 4, 256, 64, 16, 4])
  assert.deepEqual(sizes('scene.dataTextures'), [64, 16, 4])
})

test('lights are listed without the sun', () => {
  const pack = createScenePack()
  const lights: RenderWorld['lights'] = [
    { kind: 'point', id: 'p', position: [1030, 0, 0], color: [1, 0.5, 0], candela: 10, range: 5 },
    { kind: 'directional', id: 'sun', direction: [0, -2, 0], color: [1, 1, 1], illuminance: 1e5 },
    { kind: 'directional', id: 'moon', direction: [0, -2, 0], color: [1, 1, 1], illuminance: 0.25 },
  ]
  pack.sync({ ...empty, lights }, {}, 0)
  const table = pack.table('lights')
  assert.equal(pack.count('lights'), 2)
  assert.deepEqual(table.read(0, 'color'), [10, 5, 0])
  assert.deepEqual(
    [table.read(0, 'cell'), table.read(0, 'position')],
    [
      [1, 0, 0],
      [6, 0, 0],
    ],
  )
  assert.deepEqual(table.read(1, 'direction'), [0, -1, 0])
  assert.equal(table.read(1, 'category')[0], 0)
})

test('lights with a size keep their shape', () => {
  const pack = createScenePack()
  const lights: RenderWorld['lights'] = [
    {
      kind: 'point',
      id: 'bulb',
      position: [0, 0, 0],
      color: [1, 1, 1],
      candela: 1,
      range: 5,
      radius: 0.25,
    },
    {
      kind: 'rectangle',
      id: 'window',
      position: [0, 0, 0],
      direction: [0, 0, -2],
      right: [3, 0, 1],
      width: 4,
      height: 1,
      color: [1, 1, 1],
      candela: 1,
      range: 5,
    },
  ]
  validateWorld({ ...empty, lights })
  pack.sync({ ...empty, lights }, {}, 0)
  const table = pack.table('lights')
  const size = (i: number) => ['radius', 'halfHeight'].map((name) => table.read(i, name)[0])
  assert.deepEqual(
    [size(0), size(1)],
    [
      [0.25, 0],
      [2, 0.5],
    ],
  )
  assert.deepEqual(table.read(1, 'right'), [1, 0, 0], 'perpendicular to the direction')
  assert.equal(table.read(1, 'category')[0], 3)
})

test('problems in a world name the entry at fault', () => {
  const check = (world: Partial<RenderWorld>) => {
    const result = validateWorldResult({ ...empty, ...world })
    assert.ok(!result.ok)
    return [result.error.code, result.error.path.join('.')]
  }
  assert.deepEqual(check({ instances: [place('a', 0), place('a', 1)] }), [
    'render.duplicateId',
    'instances.1.id',
  ])
  assert.deepEqual(check({ instances: [place('a', 0, { mesh: 'none' })] }), [
    'render.unknownMesh',
    'instances.0.mesh',
  ])
  assert.deepEqual(check({ instances: [place('a', NaN)] }), [
    'render.notFinite',
    'instances.0.position.0',
  ])
  assert.deepEqual(check({ instances: [place('a', 0, { rotation: [1, 1, 0, 0] })] }), [
    'render.rotationLength',
    'instances.0.rotation',
  ])
  assert.deepEqual(check({ meshes: [{ ...box, indices: Uint32Array.of(0, 1, 99) }] }), [
    'render.indexRange',
    'meshes.0.indices.2',
  ])
  const window: RenderWorld['lights'][number] = {
    kind: 'rectangle',
    id: 'window',
    position: [0, 0, 0],
    direction: [0, 0, -1],
    right: [0, 0, 1],
    width: 1,
    height: 1,
    color: [1, 1, 1],
    candela: 1,
    range: 5,
  }
  assert.deepEqual(check({ lights: [window] }), ['render.zeroDirection', 'lights.0.right'])
  const probe = { id: 'p', position: [0, 5, 0], minimum: [-1, -1, -1], maximum: [1, 1, 1] } as const
  assert.deepEqual(check({ probes: [probe] }), ['render.probeBox', 'probes.0'])
  assert.deepEqual(check({ surfaces: [{ ...stone, textures: { normal: 'x' } }] }), [
    'render.unknownTexture',
    'surfaces.0.textures.normal',
  ])
})

test('views learn which casters changed, and where they were before', () => {
  const pack = createScenePack()
  const [a, b] = [{}, {}]
  const list = [place('a', 5), place('b', 2000), place('c', 9, { castShadow: false })]
  pack.sync({ ...empty, instances: list }, a, 0)
  assert.deepEqual(pack.casterChanges(a), [0, 0, 0, Infinity, 1])
  pack.sync({ ...empty, instances: list }, a, 1)
  pack.sync({ ...empty, instances: list }, b, 0)
  assert.deepEqual(pack.casterChanges(a), [])

  const spheres = (view: object) => {
    const flat = pack.casterChanges(view)
    return Array.from({ length: flat.length / 5 }, (_, i) => [flat[i * 5], flat[i * 5 + 4]])
  }
  const moved = [list[0], place('b', 2001), place('c', 10, { castShadow: false })]
  pack.sync({ ...empty, revision: 2, instances: moved }, a, 2)
  // It leaves the static casters where it was and joins the dynamic ones where it is.
  assert.deepEqual(spheres(a), [
    [2000, 1],
    [2001, 0],
  ])
  assert.equal(pack.dynamicCasters(), 1)
  pack.sync({ ...empty, revision: 2, instances: moved }, a, 3)
  assert.deepEqual(spheres(a), [])
  pack.sync({ ...empty, revision: 3, instances: moved.slice(1) }, a, 4)
  assert.deepEqual(spheres(a), [[5, 1]])
  // The other view missed several frames and gets everything at once.
  pack.sync({ ...empty, revision: 3, instances: moved.slice(1) }, b, 1)
  assert.deepEqual(spheres(b), [
    [2000, 1],
    [2001, 0],
    [5, 1],
  ])
})

test('a caster that stopped moving becomes static again', () => {
  const pack = createScenePack()
  const view = {}
  const flags = () => pack.table('instances').read(0, 'flags')[0]
  pack.sync({ ...empty, instances: [place('a', 0)] }, view, 0)
  assert.equal(flags() & instanceFlag.dynamic, 0)
  const rest = [place('a', 1)]
  for (let i = 1; i <= 61; i++) {
    pack.sync({ ...empty, revision: 1 + i, instances: rest }, view, i)
    assert.ok(flags() & instanceFlag.dynamic, `${i}`)
  }
  pack.sync({ ...empty, revision: 63, instances: rest }, view, 62)
  assert.equal(flags() & instanceFlag.dynamic, 0)
  assert.deepEqual(pack.casterChanges(view).slice(4), [1])
  assert.equal(pack.dynamicCasters(), 0)
})

test('a new cutout counts as a change of its casters', () => {
  const pack = createScenePack()
  const view = {}
  const leaf: Surface = { id: 'stone', program: 'standard', alphaCutoff: 0.5 }
  const at = (revision: number, surface: Surface) => {
    pack.sync(
      { ...empty, revision, surfaces: [surface, moss], instances: [place('a', 0)] },
      view,
      revision,
    )
    return pack.casterChanges(view).length / 5
  }
  at(1, stone)
  assert.equal(at(2, { ...stone, roughness: 0.1 }), 0)
  assert.equal(at(3, leaf), 1)
  assert.equal(at(4, { ...leaf, alphaCutoff: 0.7 }), 1)
})

import { instancePublisher, instanceChanges, prepareDelta } from '../src/host'
import { validateWorld as validateSnapshot } from '../src/scene/validate'

test('a changed transform touches one row, settles once and never visits the frozen segment again', () => {
  const publish = instancePublisher()
  let reads = 0
  const fixed = Object.freeze(
    Array.from({ length: 9999 }, (_, i) => {
      const instance = place(String(i), i)
      return {
        ...instance,
        get position() {
          reads++
          return instance.position
        },
      }
    }),
  )
  const pack = createScenePack(),
    view = {},
    writes = sink()
  function step(x: number, frame: number) {
    const instances = publish(fixed, [place('last', x)])
    const world = validateSnapshot({ ...empty, revision: frame + 1, instances })
    pack.sync(world, view, frame)
    pack.flush(writes.out)
    return {
      instances,
      writes: writes
        .take()
        .filter((w) => w.id === 'scene.instances')
        .map((w) => [w.offset, w.bytes]),
    }
  }
  step(0, 0)
  reads = 0
  const moved = step(4, 1)
  assert.deepEqual(instanceChanges(moved.instances), { total: 10000, touched: 1, incremental: true })
  assert.deepEqual(moved.writes, [[9999 * 192, 192]])
  assert.deepEqual(step(4, 2).writes, [[9999 * 192, 192]])
  assert.deepEqual(step(4, 3).writes, [])
  assert.equal(reads, 0)
  assert.throws(() =>
    validateSnapshot({
      ...empty,
      instances: publish(fixed, [place('last', 0, { surface: 'missing' })]),
    }),
  )
})

test('a scene delta is bound to its immutable parent and preserves order on replacement', () => {
  const base = { ...empty, instances: [place('i', 0), place('j', 1)] }
  const version = (n: number) => ({
    world: base.id,
    base: n,
    lineage: 'a',
    snapshot: 's' + n,
    publication: null,
  })
  const a = prepareDelta(empty, { kind: 'snapshot', world: base, version: version(1) })
  const b = prepareDelta(a, {
    kind: 'delta',
    parent: version(1),
    version: version(2),
    rows: [{ table: 'instances', op: 'put', row: place('i', 2) }],
  })
  assert.equal(b.instances[0].position[0], 2)
  assert.equal(a.instances[0].position[0], 0)
  const c = prepareDelta(b, {
    kind: 'delta',
    parent: version(2),
    version: version(3),
    rows: [
      { table: 'instances', op: 'remove', id: 'i' },
      { table: 'instances', op: 'put', row: place('i', 3) },
    ],
  })
  assert.deepEqual(
    c.instances.map((i) => i.id),
    ['j', 'i'],
  )
  const orphan = { kind: 'delta', parent: version(2), version: version(4), rows: [] } as const
  assert.throws(() => prepareDelta(c, orphan))
  const restored = prepareDelta(c, {
    ...orphan,
    fallback: { world: { ...base, revision: 4 }, version: version(4) },
  })
  assert.equal(restored.instances[0].position[0], 0)
})

test('resizing a reused source container does not leave removed instances behind', async () => {
  const { instancePublisher } = await import('../src/scene/changes')
  const publish = instancePublisher()
  const rows = [{ id: 'old', surface: 's', mesh: 'm', position: [0, 0, 0] as const }]
  assert.equal(publish(rows).length, 1)
  rows.pop()
  assert.equal(publish(rows).length, 0)
})

test('publication identity survives key reordering and later mutation of caller-owned stamps', () => {
  const original = {
    scope: { id: 'scene', generation: 2 },
    clock: 'scene',
    source: ['s'],
    revision: 1,
    at: 10,
  }
  const stamp = {
    world: empty.id,
    base: empty.revision,
    lineage: 'restore',
    snapshot: 'a',
    publication: original,
  }
  const a = prepareDelta(empty, { kind: 'snapshot', world: empty, version: stamp })
  original.at = 123
  const copy = {
    ...stamp,
    publication: {
      at: 10,
      revision: 1,
      clock: 'scene',
      source: ['s'],
      scope: { generation: 2, id: 'scene' },
    },
  }
  const delta = { kind: 'delta', version: { ...copy, snapshot: 'b' }, parent: copy, rows: [] } as const
  assert.throws(() => prepareDelta(a, { ...delta, parent: stamp }), /parent/)
  assert.throws(
    () =>
      prepareDelta(a, {
        ...delta,
        version: { ...delta.version, publication: { ...original, revision: NaN } },
      }),
    /publication/,
  )
  assert.equal(prepareDelta(a, delta).revision, empty.revision)
})
