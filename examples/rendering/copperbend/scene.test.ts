import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as device from '@everlight/rendering/device'
import * as representation from '@everlight/rendering/representation'
import { survey } from './basin'
import { copperbend } from './scene'
import { flight, guided, vista } from './route'
import { layers, selection } from './selection'
import { planting, forms } from './forest'

import { strata } from './understory'

const land = survey()

test('Copperbend | opening the 4K trail with seed 1 fits before any other view has warmed the device', async () => {
  const land = survey(1)
  const scene = copperbend(land, 2160)
  const gpu = device.createRecordingDevice({ compute: true })
  const { renderer, owner } = scene.mount(gpu)
  try {
    const camera = scene.cameraAt(vista(land, 5), 0, 1)
    const view = await renderer.view({ ...scene.view, camera, size: [3840, 2160], jitter: false })
    owner.begin(0)
    view.render({ time: 0, delta: 0, cut: true })
    const report = view.inspect()
    for (const key of ['blades', 'flowers', 'buds', 'twigs'] as const) {
      assert.ok(scene.visible.count(key) > 0)
      assert.ok(
        report.passes.some((pass) => pass.pass === key && pass.state === 'ran'),
        key,
      )
    }
    assert.equal(report.metrics['render.streaming.upload.bytes'], owner.stats().sent)
    assert.ok(owner.stats().sent <= 16 * 2 ** 20)
  } finally {
    renderer.dispose()
    owner.lose()
    gpu.dispose()
  }
})

for (const compute of [true, false]) {
  test(`Copperbend | ${compute ? 'WGSL' : 'GLSL'} uploads the full survey once and respects the 16 MiB boundary`, async () => {
    const gpu = device.createRecordingDevice({ compute })
    const h = compute ? 2160 : 1080
    const scene = copperbend(land, h)
    const { renderer, owner } = scene.mount(gpu)
    const size = [(h * 16) / 9, h] as const
    try {
      const installed = new Set<string>()
      const start = flight(0)
      const view = await renderer.view({
        ...scene.view,
        camera: scene.cameraAt(start, 0, 1),
        size,
        jitter: false,
      })
      for (const [seq, [pose, density, cover]] of (
        [
          [start, 1],
          [start, 1],
          [flight(4.8), 1],
          [vista(land, 2), 0.25],
          [start, 0],
          [start, 1],
          [vista(land, 4), 1],
          [vista(land, 6), 1],
          [vista(land, 5), 1],
          [vista(land, 5), 1, { ...planting, grass: false, detail: false }],
          [vista(land, 8), 1],
          [vista(land, 8), 1, { ...planting, farGrass: false }],
          [guided(land, 8, 11), 1],
          [guided(land, 8, 15), 1],
        ] as const
      ).entries()) {
        const camera = scene.cameraAt(pose, seq, density, cover)
        await view.update({ camera, jitter: false })
        gpu.clear()
        owner.begin(seq)
        view.render({ time: seq, delta: 0.025, cut: seq === 0 })
        const report = view.inspect()
        assert.deepEqual(report.renderSize, size)
        const ran = report.passes
          .filter((p) => p.state === 'ran' || p.state === 'part')
          .map((p) => p.pass)
        for (const id of ['valley', 'sundial', 'atmosphere', 'develop', 'display'])
          assert.ok(ran.includes(id), id)
        for (const key of [...forms, 'banks', 'willows', ...strata, 'plumes', 'buds', 'twigs'] as const)
          assert.equal(ran.includes(key), scene.visible.count(key) > 0, key)
        assert.equal(ran.includes('plantValley'), seq === 0)
        assert.equal(gpu.commands.filter((c) => c.kind === 'submit').length, 1)
        const bytes = report.metrics['render.streaming.upload.bytes']
        assert.equal(bytes, owner.stats().sent)
        assert.ok(bytes <= 16 * 2 ** 20)
        if (seq === 1) assert.equal(bytes, 0)
        const uploads = gpu.commands.filter((c) => c.kind === 'writeBuffer')
        for (const key of layers) {
          const first = !installed.has(key) && (key === 'casters' || scene.visible.count(key) > 0)
          const writes = uploads.filter((c) => c.buffer.startsWith(key + 'Mesh#'))
          assert.deepEqual(
            writes.map((c) => c.bytes),
            first ? [scene.visible.mesh[key].byteLength] : [],
            key,
          )
          if (first) installed.add(key)
        }
        if (!density) assert.equal(scene.visible.count('casters'), 0)
      }
    } finally {
      renderer.dispose()
      owner.lose()
      gpu.dispose()
    }
  })
}

test('Copperbend | entering, leaving, cutting and regrowing crowns match the original record set bit for bit', () => {
  const dense = selection(land, 1080, 'full')
  const sparse = selection(land, 1080, 'pages')
  const keys = [...forms, 'casters'] as const
  const jobs = keys.map((id) => {
    const memory = new Uint32Array(2 * land.population)
    const writer = representation.instanceBuffer({ buffer: id, words: 2, capacity: land.population })
    const port = {
      generation: () => 1,
      writeBuffer(name: string, offset: number, data: ArrayBufferView) {
        assert.equal(id, name)
        memory.set(new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4), offset / 4)
      },
      afterSubmit: (done: () => void) => done(),
    }
    return { id, writer, port, memory }
  })
  const records = (data: Uint32Array) =>
    new BigUint64Array(data.buffer, data.byteOffset, data.length / 2).slice().sort()
  for (const [time, density] of [
    [0, 1],
    [0.25, 1],
    [4, 1],
    [4, 0.25],
    [7, 0.25],
    [15, 0.25],
    [15, 0],
    [0, 1],
  ]) {
    dense.update(flight(time), density)
    sparse.update(flight(time), density)
    for (const { id, writer, port, memory } of jobs) {
      const result = writer.write(port, sparse.data[id] as readonly representation.InstancePage[])
      assert.equal(result, dense.count(id))
      assert.equal(result, sparse.count(id))
      const a = records(dense.data[id] as Uint32Array)
      const b = records(memory.subarray(0, 2 * result))
      assert.equal(Buffer.compare(Buffer.from(a.buffer), Buffer.from(b.buffer)), 0, id)
      for (let j = 1; j < b.length; j++) assert.ok(b[j - 1] !== b[j])
    }
  }
})
