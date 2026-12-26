import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../src/device/recording'
import { createRenderer, sceneData, sceneHost, type HostContext } from '../src/host'
import { buffer, compilePlan, f32, feature, input, pass, render, write } from '../src/index'
import { createScenePack } from '../src/scene/pack'
import { splitPosition } from '../src/scene/math'
import { cameraPlanes } from '../src/scene/camera'
import {
  countCulling,
  createLodState,
  cullInstances,
  fadeOf,
  levelCode,
  listImpostors,
  selectLevels,
  solidLevels,
  type LodOptions,
  type LodState,
} from '../src/scene/cull'
import { boxMesh, cylinderMesh, planeMesh, sphereMesh } from '../src/scene/meshes'
import { rockMesh } from './rock-mesh'
import type { Camera, Instance, Mesh, RenderWorld } from '../src/scene/types'
import { simplifyIndices, surfaceDistance, withLevels } from '../src/features/geometry/simplify'
import { drawn, eye, onHost, randomNumbers, rockField } from './gpu/geometry.world'

const everything = { planes: [], margin: 0, pad: 0, minimum_radius: 0, flags: 0, without: 0 }
const limits: LodOptions = {
  pixel_error: 1,
  hysteresis: 0.2,
  minimum_pixels: 0,
  maximum_distance: 1e9,
  impostor_pixels: 0,
  impostor_count: 0,
  fade_rate: 4,
}
const height = 1000
const eyeOf = (camera: Camera, more: { delta?: number; historyValid?: boolean } = {}) => {
  const { cell, local } = splitPosition(camera.position)
  return {
    ...{ cell, origin: local, delta: 0.05, historyValid: true },
    pixelAngle: (2 * Math.tan(camera.fov / 2)) / height,
    ...more,
  }
}
const packed = (world: RenderWorld) => {
  const pack = createScenePack()
  pack.sync(world, {}, 0)
  return pack
}
const ball = withLevels(sphereMesh('ball', { radius: 1, segments: 48 }))
const one = (distance: number, mesh: Mesh = ball): RenderWorld => ({
  ...rockField(0),
  meshes: [mesh],
  instances: [{ id: 'a', mesh: mesh.id, surface: 'stone0', position: [0, 0, -distance] }],
})
const front = eye([0, 0, 0], [0, 0, -1], { fov: 1 })

test('a frustum keeps every instance that has a vertex inside', () => {
  const world = rockField(3000)
  const pack = packed(world)
  let kept = 0
  for (const camera of [
    eye([3, 2, 10], [0, 1, -20]),
    eye([-20, 9, 4], [5, 0, 9], { fov: 0.3 }),
    eye([0, 1, 0], [1, 1, 0.2], { fov: 1.8 }),
  ]) {
    const planes = cameraPlanes(camera, 1.5)
    const list = cullInstances(pack, eyeOf(camera), { ...everything, planes: planes.flat() }, null)
    kept += list.instances
    const drawnSlots = new Set(Array.from(list.visible.subarray(0, list.length), (v) => v & 0xffffff))
    world.instances.forEach((item, i) => {
      const { positions } = world.meshes.find((mesh) => mesh.id === item.mesh)!
      const read = (field: string) => pack.table('instances').read(i, field)
      const [x, y, z, at] = [read('rowX'), read('rowY'), read('rowZ'), read('position')]
      const cell = read('cell')
      const own = eyeOf(camera)
      for (let v = 0; v < positions.length; v += 3) {
        const p = [x, y, z].map(
          (row, k) =>
            row[0] * positions[v] +
            row[1] * positions[v + 1] +
            row[2] * positions[v + 2] +
            (cell[k] - own.cell[k]) * 1024 +
            at[k] -
            own.origin[k],
        )
        // Planes 0 to 3 are the sides and one of the others is the near plane.
        if (planes.every((n) => n[0] * p[0] + n[1] * p[1] + n[2] * p[2] + n[3] >= 1e-5)) {
          assert.ok(drawnSlots.has(pack.slotOf(item.id)!), item.id)
          return
        }
      }
    })
  }
  assert.ok(kept < world.instances.length * 2, `${kept} kept`)
})

test('a list holds each instance once, in the range of its batch', () => {
  const world = rockField(500)
  const pack = packed(world)
  const list = cullInstances(pack, eyeOf(front), everything, null)
  assert.equal(list.length, world.instances.length)
  const found = new Set<number>()
  for (let b = 0; b < pack.count('batches'); b++) {
    const [start, end] = [list.ranges[b * 2], list.ranges[b * 2 + 1]]
    assert.equal(list.draws[b * 5 + 1], end - start)
    assert.equal(list.draws[b * 5], pack.table('draws').read(b, 'indexCount')[0])
    for (const entry of list.visible.subarray(start, end)) {
      assert.equal(entry >>> 24, 0)
      assert.equal(pack.table('batches').read(b, 'level')[0], 0)
      assert.equal(
        pack.table('instances').read(entry, 'mesh')[0],
        pack.table('batches').read(b, 'mesh')[0],
      )
      found.add(entry)
    }
  }
  assert.equal(found.size, world.instances.length)
})

test('the chosen level is the coarsest whose error stays below the limit on screen', () => {
  const angle = eyeOf(front).pixelAngle
  const seen = new Set<number>()
  for (let distance = 2; distance < 4000; distance *= 1.13) {
    const state = createLodState()
    selectLevels(packed(one(distance)), eyeOf(front, { historyValid: false }), limits, state)
    const level = state.selection[0] & 15
    seen.add(level)
    const errors = [0, ...ball.levels!.map((item) => item.error)]
    const pixels = (error: number) => error / (distance - 1) / angle
    if (level > 0) assert.ok(pixels(errors[level]) <= 1.001, `${distance} m: ${level}`)
    if (level < errors.length - 1)
      assert.ok(pixels(errors[level + 1]) >= 0.98, `${distance} m: ${level}`)
  }
  assert.equal(seen.size, ball.levels!.length + 1)
})

test('small and far instances vanish, and small ones become impostors', () => {
  const level = (distance: number, change: Partial<LodOptions>, mesh?: Mesh) => {
    const state = createLodState()
    const eyeNow = eyeOf(front, { historyValid: false })
    selectLevels(packed(one(distance, mesh)), eyeNow, { ...limits, ...change }, state)
    return state.selection[0] & 15
  }
  const pixels = (distance: number) => 2 / distance / eyeOf(front).pixelAngle
  assert.equal(level(100, { minimum_pixels: pixels(100) * 1.01 }), levelCode.none)
  assert.notEqual(level(100, { minimum_pixels: pixels(100) * 0.99 }), levelCode.none)
  assert.equal(level(100, { maximum_distance: 98.9 }), levelCode.none)
  assert.notEqual(level(100, { maximum_distance: 99.1 }), levelCode.none)
  const pictured = { ...ball, impostor: true }
  const far = { impostor_pixels: pixels(100) * 1.01, impostor_count: 1 }
  assert.equal(level(100, far, pictured), levelCode.impostor)
  assert.notEqual(level(100, { ...far, impostor_count: 0 }, pictured), levelCode.impostor)
  assert.notEqual(level(100, far), levelCode.impostor)
})

/** Distance at which a level with this number begins. */
const border = (() => {
  const angle = eyeOf(front).pixelAngle
  return 1 + ball.levels![1].error / angle
})()

test('a level fades in and out, and small movements around a border change nothing', () => {
  const state = createLodState()
  const pack = packed(one(border * 1.02))
  const step = (z: number, more = {}) => {
    selectLevels(pack, eyeOf({ ...front, position: [0, 0, z] }, more), limits, state)
    const bits = state.selection[0]
    return { level: bits & 15, from: (bits >> 4) & 15, fade: (bits >> 8) & 127 }
  }
  assert.deepEqual(step(0, { historyValid: false }), { level: 2, from: 2, fade: 0 })
  // The error is too large from here on, so the finer level comes at once.
  const steps = Array.from({ length: 5 }, () => step(-border * 0.1))
  assert.ok(steps.slice(0, 4).every(({ level, from }) => level === 1 && from === 2))
  assert.deepEqual(
    steps.map(({ fade }) => fade),
    [25, 51, 76, 102, 0],
  )
  // Back across the border, but by less than the hysteresis.
  assert.deepEqual(step(0), { level: 1, from: 1, fade: 0 })
  assert.deepEqual(step(border * 0.3), { level: 2, from: 1, fade: 25 })
  // A cut never fades.
  assert.deepEqual(step(0, { historyValid: false }), { level: 2, from: 2, fade: 0 })
})

test('the two levels of a transition share the pixels without a gap or an overlap', () => {
  const selection = (2 | (5 << 4) | (40 << 8)) >>> 0
  assert.equal(fadeOf(selection, 2), 40)
  assert.equal(fadeOf(selection, 5), 40 + 128)
  assert.equal(fadeOf(selection, 3), -1)
  assert.equal(fadeOf(3 | (3 << 4), 3), 0)
})

test('an instance that takes over a slot does not fade from the level of the old one', () => {
  const pack = createScenePack()
  const world = one(border * 1.02)
  pack.sync(world, {}, 0)
  const state = createLodState()
  selectLevels(pack, eyeOf(front), limits, state)
  const next = { ...world.instances[0], id: 'b', position: [0, 0, -2] as const }
  pack.sync({ ...world, revision: 2, instances: [next] }, {}, 1)
  selectLevels(pack, eyeOf(front), limits, state)
  assert.deepEqual([state.selection[0] & 15, state.selection[0] >>> 8], [0, 0])
})

test('impostors are pairs of a mesh and a surface, and glowing surfaces have none', () => {
  const rock = { ...rockMesh('rock', { detail: 3 }), impostor: true }
  const at = (id: string, mesh: string, surface: string): Instance => ({
    ...{ id, mesh, surface },
    position: [0, 0, -5],
  })
  const base = rockField(0)
  const world: RenderWorld = {
    ...base,
    meshes: [rock, boxMesh('box', 1)],
    instances: [
      at('a', 'rock', 'stone0'),
      at('b', 'rock', 'stone1'),
      at('c', 'rock', 'stone0'),
      at('d', 'rock', 'lamp'),
      at('e', 'box', 'stone0'),
    ],
  }
  const pack = createScenePack()
  pack.sync(world, {}, 0)
  const of = (id: string) => pack.table('instances').read(pack.slotOf(id)!, 'impostor')[0]
  assert.equal(pack.count('impostors'), 2)
  assert.equal(of('a'), of('c'))
  assert.deepEqual([of('a'), of('b')].sort(), [1, 2])
  assert.deepEqual([of('d'), of('e')], [0, 0])
  const [batch] = pack.table('impostors').read(of('b') - 1, 'batch')
  assert.equal(batch, pack.table('instances').read(pack.slotOf('b')!, 'batch')[0])

  const revision = pack.impostorRevision()
  const moved = world.instances.map((item) => ({ ...item, position: [1, 0, -9] as const }))
  pack.sync({ ...world, revision: 2, instances: moved }, {}, 1)
  assert.equal(pack.impostorRevision(), revision)
  const surfaces = world.surfaces.map((item) =>
    item.id === 'stone1' ? { ...item, roughness: 0.1 } : item,
  )
  pack.sync({ ...world, revision: 3, surfaces, instances: moved }, {}, 2)
  assert.notEqual(pack.impostorRevision(), revision)

  // Views without impostors show the coarsest mesh in their place.
  const lod: LodState = createLodState()
  const small = { ...limits, impostor_pixels: 1e6, impostor_count: 2 }
  selectLevels(pack, eyeOf(front, { historyValid: false }), small, lod)
  const inside = cullInstances(pack, eyeOf(front), everything, lod).inside
  assert.equal(listImpostors(pack, inside, lod).length, 3)
  assert.equal(countCulling(pack, inside, lod)[7], 3)
  const solid = solidLevels(pack, lod)
  assert.ok(solid.selection.subarray(0, 5).every((bits) => (bits & 15) === 0))
  assert.equal(cullInstances(pack, eyeOf(front), everything, solid).length, 5)
})

test('every member of a batch knows its batch', () => {
  const pack = packed(rockField(200))
  for (let b = 0; b < pack.count('batches'); b++) {
    const [[first], [count]] = [
      pack.table('batches').read(b, 'first'),
      pack.table('batches').read(b, 'count'),
    ]
    for (let m = first; m < first + count; m++)
      assert.equal(pack.table('members').read(m, 'batch')[0], b)
  }
})

/** Edges that do not have exactly two triangles, by position. */
const openEdges = (mesh: Pick<Mesh, 'positions'>, indices: Uint32Array) => {
  const name = (v: number) =>
    Array.from(mesh.positions.subarray(v * 3, v * 3 + 3), (x) => Math.round(x * 1e5) + 0).join()
  const edges = new Map<string, number>()
  for (let t = 0; t < indices.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const key = [name(indices[t + k]), name(indices[t + ((k + 1) % 3)])].sort().join('|')
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  return [...edges.values()].filter((count) => count !== 2).length
}

test('simplified meshes stay closed, and their errors are true distances', () => {
  for (const mesh of [
    rockMesh('rock', { seed: 4, detail: 4 }),
    sphereMesh('ball', { radius: 2, segments: 24 }),
    cylinderMesh('pipe'),
  ]) {
    const { levels } = withLevels(mesh)
    assert.ok(levels!.length >= 1, mesh.id)
    let before = mesh.indices.length
    let error = 0
    for (const level of levels!) {
      assert.ok(level.indices.length < before && level.error >= error, mesh.id)
      before = level.indices.length
      error = level.error
      assert.equal(openEdges(mesh, level.indices), 0, mesh.id)
      assert.ok(Math.abs(surfaceDistance(mesh, level.indices)) <= level.error + 1e-9)
    }
  }
  // Two levels of a sphere: a chord between vertices sinks below the sphere by the known amount.
  const sphere = sphereMesh('ball', { radius: 1, segments: 32 })
  assert.ok(surfaceDistance(sphere, sphere.indices) < 1e-7)
})

test('a flat sheet loses all inner vertices and keeps its outline', () => {
  const sheet = planeMesh('sheet', { width: 4, depth: 2, segments: 8 })
  const flat = simplifyIndices(sheet, sheet.indices, 2, 0)
  assert.ok(flat.length / 3 <= 8, `${flat.length / 3} triangles`)
  let area = 0
  for (let t = 0; t < flat.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) =>
      sheet.positions.subarray(flat[t + k] * 3, flat[t + k] * 3 + 3),
    )
    area += Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])) / 2
  }
  assert.ok(Math.abs(area - 8) < 1e-5, `${area} m^2`)
  assert.ok(surfaceDistance(sheet, flat) < 1e-6)
})

test('the distance to a surface equals a search over all triangles', () => {
  for (let seed = 1; seed <= 24; seed++) {
    const next = randomNumbers(seed)
    // Distances and cells of the search are of any proportion.
    const size = [0.02, 1, 40][seed % 3]
    const positions = Float32Array.from({ length: 90 }, () => (next() * 2 - 1) * size)
    const indices = Uint32Array.from({ length: 36 }, () => Math.floor(next() * 12))
    let worst = 0
    for (let v = 0; v < 30; v++) {
      let nearest = Infinity
      for (let t = 0; t < indices.length; t += 3)
        // A dense sampling of the triangle bounds its distance from above.
        for (let i = 0; i <= 60; i++)
          for (let j = 0; i + j <= 60; j++) {
            const w = [i / 60, j / 60, 1 - (i + j) / 60]
            let sum = 0
            for (let k = 0; k < 3; k++) {
              const q = w.reduce((s, x, c) => s + x * positions[indices[t + c] * 3 + k], 0)
              sum += (q - positions[v * 3 + k]) ** 2
            }
            nearest = Math.min(nearest, sum)
          }
      worst = Math.max(worst, Math.sqrt(nearest))
    }
    const found = surfaceDistance({ positions }, indices)
    assert.ok(found <= worst + 1e-5 * size && worst - found < 0.03 * size, `${found} and ${worst}`)
  }
})

test('every combination of options makes a plan with and without compute', async () => {
  const device = createRecordingDevice()
  const { capabilities } = device
  const weak = {
    ...capabilities,
    supports: capabilities.supports.filter((item) => item !== 'compute'),
  }
  for (const occlusion of [true, false])
    for (const prepass of [true, false])
      for (const impostorPixels of [0, 40])
        for (const transition of [0, 0.3]) {
          const document = drawn({ occlusion, prepass, impostorPixels, transition })
          const strong = compilePlan(document, capabilities)
          assert.equal(
            strong.selected.find((item) => item.feature === 'geometry')!.implementation,
            'compute',
          )
          const host = compilePlan(document, weak)
          assert.equal(host.selected.find((item) => item.feature === 'geometry')!.implementation, 'host')
          assert.ok(host.passes.every((item) => item.pass.type !== 'compute'))
          compilePlan(onHost(document), capabilities)
        }
})

test('an operation finds its pass, its uniforms and whether there is a history', async () => {
  const found: Pick<HostContext, 'running' | 'historyValid'>[] = []
  const document = render.define(
    'operation',
    sceneData(),
    feature(
      'probe',
      { category: 'test', description: 'Runs an operation with uniforms.' },
      buffer('probe.out', { struct: 'Probe', fields: { value: 'f32' }, count: 1 }),
      pass.host('probe.run', {
        operation: 'probe.run',
        writes: [write('probe.out', { as: 'out' })],
        uniforms: { fixed: f32(3), given: f32(input('probe.input')) },
        effect: true,
      }),
    ),
  )
  const renderer = createRenderer({
    device: createRecordingDevice(),
    modules: [
      sceneHost(),
      {
        id: 'probe',
        inputs: { 'probe.input': ({ running }) => (running ? -1 : 7) },
        operations: {
          'probe.run': ({ running, historyValid }) => void found.push({ running, historyValid }),
        },
      },
    ],
  })
  const view = await renderer.view({
    id: 'v',
    document,
    world: rockField(0),
    camera: front,
    size: [64, 64],
  })
  for (const cut of [false, false, true]) view.render({ time: 0, delta: 0.1, cut })
  assert.deepEqual(
    found.map((item) => item.historyValid),
    [false, true, false],
  )
  assert.equal(found[0].running!.pass.id, 'probe.run')
  assert.deepEqual(found[0].running!.uniforms, { fixed: 3, given: 7 })
  renderer.dispose()
})

test('every debug view can be shown, with and without compute', async () => {
  const renderer = createRenderer({ device: createRecordingDevice(), modules: [sceneHost()] })
  const world = rockField(20)
  const document = drawn({ impostorPixels: 40 })
  for (const [id, given, views] of [
    ['compute', document, ['lod', 'instances', 'culling', 'occluders']],
    ['host', onHost(document), ['lod', 'instances', 'culling']],
  ] as const) {
    const view = await renderer.view({ id, document: given, world, camera: front, size: [64, 64] })
    for (const name of views) {
      await view.show(name)
      view.render({ time: 0, delta: 0.1 })
      const ran = view.inspect().passes.filter((item) => item.state === 'ran')
      assert.ok(
        ran.some((item) => item.pass === 'debug.show'),
        `${id} ${name}`,
      )
    }
  }
  renderer.dispose()
})
