import { test } from 'node:test'
import assert from 'node:assert/strict'
import { render, type Feature } from '../src/index'
import { createRecordingDevice } from '../src/backend'
import * as f from '../src/features'
import {
  createRenderer,
  sceneHost,
  sceneData,
  lookAt,
  deformationUsage,
  type DeformationRetention,
} from '../src/host'
import {
  characterGeometry,
  deformWorld,
  createDisplayGroup,
  type DeformationRow,
} from '../src/integration'
import { fault } from '../src/ir/fault'
import { compose } from '../src/scene/math'
import type { Pixels } from '../src/device/types'

function world(
  revision: number,
  path: 'cpu' | 'vertex' | 'auto',
  change: Partial<DeformationRow> = {},
  maxBytes?: number,
) {
  const x = revision / 4
  const positions = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ]
  const row: DeformationRow = {
    instance: 'actor',
    generation: 0,
    mappingRevision: 1,
    bindingRevision: 1,
    sample: {
      key: 'actor',
      revision: 1,
      topology: 1,
      positions: positions.map(([a, b, c]) => [a + x, b, c]),
      corners: [0, 1, 2],
      normals: [
        [0, 0, 1],
        [0, 0, 1],
        [0, 0, 1],
      ],
    },
    vertex: {
      positions,
      table: { offsets: [0, 1, 2, 3], values: [1, 1, 1], joints: [0, 0, 0] },
      palette: [compose([x, 0, 0])],
    },
    ...change,
  }
  return deformWorld(
    {
      id: 'world',
      revision,
      meshes: [],
      textures: [],
      lights: [
        { kind: 'point', id: 'lamp', position: [0, 0, 3], color: [1, 1, 1], candela: 250, range: 20 },
      ],
      environment: {},
      surfaces: [{ id: 'skin', program: 'standard' }],
      instances: [{ id: 'actor', surface: 'skin', mesh: 'body', position: [0, 0, 0] }],
    },
    { scope: 'sim', tick: revision, generation: 0, at: revision, path, instances: [row], maxBytes },
  )
}

function scene(part: Feature, updates: number, lights: number) {
  return render.define(
    'active',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.standardMaterial(),
    part,
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.localShadows({ resolution: 1024, smallest: 256, largest: 256, lights, updates }),
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )
}
async function setup(
  compute: boolean,
  path: 'cpu' | 'vertex',
  limits: DeformationRetention = {},
  updates = 2,
  lights = 1,
) {
  const document = scene(characterGeometry({ prepass: true, occlusion: false }, path), updates, lights)
  const device = createRecordingDevice({ compute })
  const renderer = createRenderer({
    device,
    deformationRetention: limits,
    modules: [sceneHost(), f.shadowHost()],
  })
  const start = world(1, path)
  const view = (id: string) =>
    renderer.view({
      id,
      document,
      world: start,
      camera: { position: [0, 0, 5], rotation: lookAt([0, 0, 5], [0, 0, 0]), fov: 1, near: 0.04 },
      size: [160, 90],
    })
  return { device, renderer, view }
}
const frame = (i: number) => ({ time: i / 60, delta: 1 / 60 })
const tick = 'render.shadow.deformation.tick'
const remaining = 'render.shadow.deformation.remaining'
const bytes = 'render.shadow.deformation.bytes'
for (const compute of [true, false])
  for (const path of ['cpu', 'vertex'] as const) {
    test('split point shadow reads one sample across six faces ' + compute + ' ' + path, async () => {
      const { device, renderer, view } = await setup(compute, path)
      const v = await view('camera')
      const reads: Promise<Pixels>[] = []
      const begin = device.begin.bind(device)
      device.begin = (n) => {
        const encoder = begin(n)
        return {
          ...encoder,
          raster(pass) {
            if (pass.label === 'shadow.update0.solid') {
              const batch = pass.batches[0]
              reads.push(encoder.read(batch.vertices[0]))
              if (path === 'vertex') {
                const operand = batch.bindings.find(
                  (b) =>
                    b?.kind === 'buffer' && b.buffer.description.label.endsWith('scene.vertexOperands'),
                )
                assert.ok(operand?.kind === 'buffer')
                reads.push(encoder.read(operand.buffer))
              }
            }
            encoder.raster(pass)
          },
        }
      }
      const frozenVertices: string[] = []
      const rectangles: number[][] = []
      for (let i = 1; i <= 6; i++) {
        if (i > 1) await v.update({ world: world(i, path) })
        device.clear()
        v.render(frame(i))
        const metrics = v.inspect().metrics
        const batch = 1 + Math.floor((i - 1) / 3) * 3
        assert.equal(metrics[tick], batch)
        const surface = (await reads.shift()!).data
        assert.equal(new Float32Array(surface.buffer, surface.byteOffset)[0], batch / 4)
        if (path === 'vertex') {
          const palette = (await reads.shift()!).data
          assert.equal(new Float32Array(palette.buffer, palette.byteOffset)[3], batch / 4)
        }
        assert.equal(metrics[remaining], 4 - (i - batch) * 2)
        assert.ok(metrics[bytes] > 0)
        const faces = (await v.capture('shadow.lights')).data[1]
        assert.equal(faces, i < 3 ? 0 : 6)
        if (faces) {
          const map = await v.capture('shadow.tiles')
          const tiles = new Float32Array(map.data.buffer, map.data.byteOffset)
          assert.deepEqual([tiles[15], tiles[19]], i === 6 ? [512, 256] : [0, 0])
        }
        const current = (await v.capture('scene.vertices')).data
        assert.equal(new Float32Array(current.buffer, current.byteOffset)[0], i / 4)
        assert.equal(deformationUsage(device).samples, i % 3 === 2 ? 2 : 1)
        const copies = device.commands.filter(
          (c) => c.kind === 'copyBuffer' && c.to.startsWith('shadow.frozen.'),
        )
        assert.equal(!!copies.length, i === batch)
        if (i === batch) {
          // Every GPU byte charged to this sample can be found in its copies.
          // GL tables here are short enough to need at most one row.
          const allocated = device.commands.reduce((sum, c) => {
            if (c.kind !== 'createBuffer' || !c.buffer.startsWith('shadow.frozen.')) return sum
            const { bytes, usage } = c.description
            return sum + (!compute && usage.includes('storage') ? Math.ceil(bytes / 16) * 16 : bytes)
          }, 0)
          assert.equal(metrics[bytes], allocated)
        }
        for (const pass of device.commands) {
          if (pass.kind !== 'raster') continue
          if (pass.label === 'geometry.draw')
            assert.match(pass.batches[0].vertices[0], /^scene\.vertices#/)
          if (!/^shadow\.update\d+\.solid$/.test(pass.label)) continue
          const { vertices, indices, bindings } = pass.batches[0]
          assert.match(vertices[0], /^shadow\.frozen\.scene\.vertices#/)
          assert.match(indices!, /^shadow\.frozen\.scene\.indices#/)
          for (const name of [
            'instances',
            'deformations',
            ...(path === 'vertex' ? ['vertexOperands'] : []),
          ])
            assert.ok(
              bindings.some(
                (b) => b.kind === 'buffer' && b.buffer.startsWith('shadow.frozen.scene.' + name + '#'),
              ),
              name,
            )
          frozenVertices.push(vertices[0])
          rectangles.push([pass.viewport.x, pass.viewport.y])
        }
      }
      assert.equal(frozenVertices.length, 12)
      for (const at of [0, 6]) {
        assert.equal(new Set(frozenVertices.slice(at, at + 6)).size, 1)
        assert.deepEqual(
          rectangles.slice(at, at + 6),
          at === 0
            ? [
                [0, 0],
                [256, 0],
                [512, 0],
                [768, 0],
                [0, 256],
                [256, 256],
              ]
            : [
                [512, 256],
                [768, 256],
                [0, 512],
                [256, 512],
                [512, 512],
                [768, 512],
              ],
        )
      }
      assert.notEqual(frozenVertices[0], frozenVertices[6])
      renderer.dispose()
      assert.deepEqual(device.live, [])
    })
  }

test('refused faces do not consume the queue and retry after a partial group keeps its first owner', async () => {
  const { device, renderer, view } = await setup(true, 'cpu')
  const a = await view('left')
  const b = await view('right')
  const group = createDisplayGroup()
  const run = (seq: number) => group.render({ seq, views: [a, b], ...frame(seq) })
  run(1)
  await Promise.resolve()
  const atlas = device.live.filter((id) => id.startsWith('shadow.atlas#'))
  assert.equal(atlas.length, 2)
  await a.update({ world: world(2, 'cpu') })
  const begin = device.begin.bind(device)
  let submits = 0
  device.begin = (n) => {
    const encoder = begin(n)
    return {
      ...encoder,
      submit() {
        if (++submits === 2) throw fault('frameDropped', [], 'second dropped')
        encoder.submit()
      },
    }
  }
  assert.throws(() => run(2), /second dropped/)
  assert.equal(a.inspect().metrics[remaining], 2)
  assert.equal(b.inspect().metrics[remaining], 4)
  assert.deepEqual(
    device.live.filter((id) => id.startsWith('shadow.atlas#')),
    atlas,
  )
  device.begin = begin
  await Promise.resolve()
  device.clear()
  assert.deepEqual(run(2).views, ['left', 'right'])
  assert.equal(b.inspect().metrics[remaining], 2)
  assert.equal(b.inspect().metrics[tick], 1)
  assert.equal(a.inspect().execution.adopted, 2)
  assert.equal(b.inspect().execution.adopted, 2)
  const pass = device.commands.find((c) => c.kind === 'raster' && c.label === 'shadow.update0.solid')
  assert.ok(pass?.kind === 'raster')
  assert.deepEqual([pass.viewport.x, pass.viewport.y], [512, 0])
  await a.update({ world: world(3, 'cpu') })
  run(3)
  await Promise.resolve()
  assert.equal((await b.capture('shadow.lights')).data[1], 6)
  assert.equal(deformationUsage(device).samples, 1)
  group.dispose()
  renderer.dispose()
  assert.deepEqual(device.live, [])
})

test('a known rejection before the first submission frees all speculative copies', async () => {
  const { device, renderer, view } = await setup(false, 'vertex')
  const a = await view('camera')
  const begin = device.begin.bind(device)
  device.begin = (n) => ({
    ...begin(n),
    submit() {
      throw fault('frameDropped', [], 'dropped')
    },
  })
  assert.throws(() => a.render(frame(1)), /dropped/)
  assert.equal(deformationUsage(device).groups, 0)
  assert.deepEqual(
    device.live.filter((id) => id.startsWith('shadow.frozen.')),
    [],
  )
  device.begin = begin
  await a.update({ world: world(2, 'vertex') })
  a.render(frame(2))
  assert.equal(a.inspect().metrics[remaining], 4)
  assert.equal(a.inspect().metrics[tick], 2)
  await Promise.resolve()
  renderer.dispose()
  assert.deepEqual(device.live, [])
})

test('count immutable captures until their last submitting group completes, including dispose and cut', async () => {
  const { device, renderer, view } = await setup(true, 'cpu', { groups: 2 })
  const fences: (() => void)[] = []
  device.idle = () => new Promise<void>((resolve) => fences.push(resolve))
  const finish = async () => {
    fences.shift()!()
    await Promise.resolve()
  }
  const a = await view('camera')
  const pinned = () => device.live.filter((id) => id.startsWith('shadow.frozen.'))
  a.render(frame(1))
  const first = pinned()
  assert.ok(first.length)
  await a.update({ world: world(2, 'cpu') })
  a.render(frame(2))
  assert.equal(deformationUsage(device).groups, 2)
  await a.update({ world: world(3, 'cpu') })
  const before = device.commands.length
  assert.throws(() => a.render(frame(3)), /capacity/)
  assert.equal(device.commands.length, before)
  await finish()
  a.render(frame(3))
  assert.equal(a.inspect().metrics[remaining], 0)
  assert.deepEqual(pinned(), first)
  await finish()
  assert.deepEqual(pinned(), first)
  await finish()
  assert.deepEqual(pinned(), [])
  assert.equal(deformationUsage(device).samples, 1)
  await a.update({ world: world(4, 'cpu') })
  a.render(frame(4))
  await a.update({ world: world(5, 'cpu') })
  a.render({ ...frame(5), cut: true })
  assert.equal(a.inspect().metrics[tick], 5)
  assert.equal(a.inspect().metrics[remaining], 4)
  assert.equal(pinned().length, 2 * first.length)
  await finish()
  assert.equal(pinned().length, first.length)
  a.dispose()
  assert.equal(pinned().length, first.length)
  await finish()
  assert.equal(pinned().length, 0)
  assert.equal(deformationUsage(device).bytes, 0)
  renderer.dispose()
})

test('split shadow storage is reserved before any group write and has an inclusive byte limit', async () => {
  const env = await setup(true, 'cpu')
  const a = await env.view('camera')
  a.render(frame(1))
  const saved = a.inspect().metrics[bytes]
  const used = deformationUsage(env.device).bytes
  assert.equal(used, saved + 3 * 36 + 4 * 16)
  await Promise.resolve()
  env.renderer.dispose()
  for (const allowed of [used - 1, used]) {
    const { device, renderer, view } = await setup(true, 'cpu', { bytes: allowed })
    const b = await view('camera')
    const before = device.commands.length
    if (allowed === used) {
      b.render(frame(1))
      assert.equal(deformationUsage(device).bytes, used)
      await Promise.resolve()
    } else {
      assert.throws(() => b.render(frame(1)), /capacity/)
      assert.equal(device.commands.length, before)
      assert.equal(b.inspect().execution.adopted, 0)
      assert.equal(deformationUsage(device).bytes, 0)
    }
    renderer.dispose()
    assert.deepEqual(device.live, [])
  }
})

test('a whole cube in one submission makes no duplicate streams', async () => {
  const { device, renderer, view } = await setup(false, 'cpu', {}, 6)
  const a = await view('camera')
  a.render(frame(1))
  assert.equal(a.inspect().metrics[remaining], 0)
  assert.equal(a.inspect().metrics[bytes], 0)
  assert.equal((await a.capture('shadow.lights')).data[1], 6)
  assert.ok(!device.commands.some((c) => c.kind === 'copyBuffer' && c.to.startsWith('shadow.frozen.')))
  renderer.dispose()
})

test('under atlas pressure, a lamp never samples half an updated cube', async () => {
  const { device, renderer, view } = await setup(false, 'cpu', {}, 2, 2)
  const a = await view('camera')
  for (let i = 1; i <= 12; i++) {
    const base = world(i, 'cpu')
    const lamp = base.lights[0]
    await a.update({ world: { ...base, lights: [lamp, { ...lamp, id: 'second' }] } })
    a.render(frame(i))
    const rows = (await a.capture('shadow.lights')).data
    assert.deepEqual([rows[1], rows[3]], [(i - 1) % 6 < 2 ? 0 : 6, i % 6 === 0 ? 6 : 0])
    assert.equal(a.inspect().metrics[tick], i <= 6 ? 1 : 7)
    assert.equal(a.inspect().metrics[remaining], 10 - 2 * ((i - 1) % 6))
  }
  renderer.dispose()
  assert.deepEqual(device.live, [])
})

test('invalidating the mapping discards a partial history and re-samples the light and bounds', async () => {
  const { device, renderer, view } = await setup(false, 'cpu')
  const a = await view('camera')
  for (let i = 1; i <= 4; i++) {
    const base = world(i, 'cpu', { mappingRevision: i === 1 ? 1 : 2 })
    const lamp = base.lights[0]
    assert.ok(lamp.kind === 'point')
    await a.update({ world: { ...base, lights: [{ ...lamp, position: [i, 0, 3] }] } })
    a.render(frame(i))
    assert.equal(a.inspect().metrics[tick], i === 1 ? 1 : 2)
  }
  assert.equal((await a.capture('shadow.lights')).data[1], 6)
  const tiles = (await a.capture('shadow.tiles')).data
  const floats = new Float32Array(tiles.buffer, tiles.byteOffset)
  for (let i = 0; i < 6; i++) assert.equal(floats[i * 28 + 4], 2)
  renderer.dispose()
  assert.deepEqual(device.live, [])
})

test('uncertain submissions keep their copied streams fenced and restart without publishing their faces', async () => {
  const { device, renderer, view } = await setup(false, 'cpu')
  const a = await view('camera')
  const begin = device.begin.bind(device)
  const fence = Promise.withResolvers<void>()
  device.idle = () => fence.promise
  device.begin = (n) => ({
    ...begin(n),
    submit() {
      throw Error('uncertain')
    },
  })
  assert.throws(() => a.render(frame(1)), /uncertain/)
  assert.ok(device.live.some((id) => id.startsWith('shadow.frozen.')))
  assert.equal(deformationUsage(device).views, 0)
  assert.equal(deformationUsage(device).groups, 1)
  device.begin = begin
  assert.throws(() => a.render(frame(1)), /capacity/)
  fence.resolve()
  await Promise.resolve()
  assert.ok(!device.live.some((id) => id.startsWith('shadow.frozen.')))
  await a.update({ world: world(2, 'cpu') })
  a.render(frame(2))
  assert.equal(a.inspect().metrics[remaining], 4)
  assert.equal(a.inspect().metrics[tick], 2)
  await Promise.resolve()
  renderer.dispose()
  assert.deepEqual(device.live, [])
})

test('GL host culling and GPU compute use the old bounds when the live placement leaves the light', async () => {
  for (const compute of [false, true]) {
    const { device, renderer, view } = await setup(compute, 'vertex')
    const a = await view('camera')
    await a.update({ retain: true })
    a.render(frame(1))
    for (const i of [2, 3, 4, 5, 6]) {
      const base = world(i, 'vertex')
      await a.update({
        world: { ...base, instances: [{ ...base.instances[0], position: [100, 0, 0] }] },
      })
      device.clear()
      a.render(frame(i))
      if (i % 3) continue
      if (compute) {
        const culls = device.commands.filter(
          (c) => c.kind === 'compute' && c.label.startsWith('shadow.update1.'),
        )
        assert.ok(
          culls.some(
            (pass) =>
              pass.kind === 'compute' &&
              pass.bindings.some(
                (b) => b.kind === 'buffer' && b.buffer.startsWith('shadow.frozen.scene.instances#'),
              ),
          ),
        )
        assert.ok(
          !culls.some(
            (pass) =>
              pass.kind === 'compute' &&
              pass.bindings.some((b) => b.kind === 'buffer' && b.buffer.startsWith('scene.instances#')),
          ),
        )
      } else {
        const draws = (await a.capture('shadow.update1.draws')).data
        assert.equal(draws[1], i === 3 ? 1 : 0)
      }
    }
    await Promise.resolve()
    renderer.dispose()
    assert.deepEqual(device.live, [])
  }
})

test('A hundred single-face cycles retain only the in-progress snapshot and the live view', async () => {
  const { device, renderer, view } = await setup(false, 'vertex', {}, 1)
  const camera = await view('camera')
  const steady: number[][] = []
  try {
    for (let n = 1; n <= 600; n++) {
      // The five distinct poses advance out of phase with the six-face cube.
      const sample = world(1 + ((n - 1) % 5), 'vertex').deformations!.instances[0]
      if (n > 1) await camera.update({ world: world(n, 'vertex', sample) })
      device.clear()
      camera.render(frame(n))
      await device.idle()
      const phase = (n - 1) % 6
      const metrics = camera.inspect().metrics
      assert.equal(metrics[tick], n - phase)
      assert.equal(metrics[remaining], 5 - phase)
      assert.equal(metrics['render.shadow.tiles.drawn'], 1)
      const usage = deformationUsage(device)
      assert.equal(usage.groups, 0)
      assert.equal(usage.samples, phase === 0 || phase === 5 ? 1 : 2)
      const held = device.live.filter((id) => id.startsWith('shadow.frozen.')).length
      assert.equal(held > 0, phase !== 5)
      const signature = [usage.bytes, usage.historyBytes, held, device.live.length]
      if (n <= 6) steady.push(signature)
      else assert.deepEqual(signature, steady[phase])
    }
  } finally {
    renderer.dispose()
  }
  assert.deepEqual(device.live, [])
  assert.equal(deformationUsage(device).bytes, 0)
})

test('WebGL transfer buffers remain charged only until the copy submission completes', async () => {
  const { device, renderer, view } = await setup(false, 'vertex')
  const a = await view('camera')
  const fence = Promise.withResolvers<void>()
  device.idle = () => fence.promise
  a.render(frame(1))
  const transfer = a.inspect().metrics['render.shadow.deformation.transferBytes']
  assert.ok(transfer > 0)
  const total = deformationUsage(device).bytes
  fence.resolve()
  await Promise.resolve()
  assert.equal(deformationUsage(device).bytes, total - transfer)
  await a.update({ world: world(2, 'vertex') })
  a.render(frame(2))
  assert.equal(a.inspect().metrics['render.shadow.deformation.transferBytes'], 0)
  await Promise.resolve()
  renderer.dispose()
  assert.deepEqual(device.live, [])
})
