import assert from 'node:assert/strict'
import test from 'node:test'
import type { Device, DeviceBuffer } from '@everlight/rendering/device'
import { createRecordingDevice } from '@everlight/rendering/device'
import { deformationUsage } from '@everlight/rendering/host'
import { within } from '../../../../packages/rendering/tools/gpu-guard'
import { gridScene, type GridFrame } from './grid-scene'
import { grid, rider, corners, camera } from './grid-input'
import { audit, auditFrame, decide, jobs, stages, apis, type Result } from './grid-audit'
import { coverage } from './grid-verify'
import { monitor } from './grid-upload'

for (const compute of [true, false])
  test('04 | an idle probe cannot retire a different group fence ' + compute, async () => {
    const d = createRecordingDevice({ compute })
    const scene = gridScene(d, { path: 'indexed', views: 1, joints: 64 }, 54)
    let release!: () => void
    const groupFence = new Promise<void>((resolve) => {
      release = resolve
    })
    try {
      await scene.open()
      await scene.step(0)
      const idle = d.idle
      let calls = 0
      const hook = () => (++calls === 1 ? groupFence : idle.call(d))
      d.idle = hook
      let finished = false
      const result = scene.step(1).then((r) => {
        finished = true
        return r
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
      assert.equal(calls, 2)
      assert.equal(deformationUsage(d).groups, 1)
      assert.equal(deformationUsage(d).samples, 2)
      assert.equal(finished, false, 'later idle resolved before the group fence')
      release()
      const frame = await result
      assert.equal(frame.retained.groups, 0)
      assert.equal(frame.retained.samples, 1)
      assert.equal(frame.retained.historyBytes, 571536)
      assert.equal(frame.accepted.length, 1)
      assert.equal(d.idle, hook)
      assert.equal(calls, 2)
    } finally {
      release()
      scene.close()
    }
    assert.deepEqual(d.live, [])
  })

for (const reason of ['rejected', 'thrown', 'pending'])
  test('04 | do not reuse or retry a ' + reason + ' group fence', async () => {
    const d = createRecordingDevice()
    const scene = gridScene(d, { path: 'indexed', views: 2, joints: 64 }, 54)
    try {
      await scene.open()
      const idle = d.idle
      let calls = 0
      const hook = () => {
        if (++calls > 1) return idle.call(d)
        if (reason === 'thrown') throw Error('cannot create fence')
        if (reason === 'rejected') return Promise.reject(Error('rejected fence'))
        return new Promise<void>(() => {})
      }
      d.idle = hook
      if (reason === 'pending')
        await assert.rejects(
          within('frame', 5, () => scene.step(0)),
          /frame exceeded/,
        )
      else
        await assert.rejects(
          scene.step(0),
          reason === 'rejected' ? /rejected fence/ : /missing retention fence/,
        )
      assert.equal(d.idle, hook)
      assert.equal(calls, 2)
      assert.equal(deformationUsage(d).groups, 1)
      assert.equal(deformationUsage(d).views, 2)
    } finally {
      scene.close()
      d.dispose()
      await d.lost
    }
    assert.equal(deformationUsage(d).groups, 0)
    assert.deepEqual(d.live, [])
  })

test('04 | full resolution sheet, exact ties, weights, palette motion, rider and cameras', () => {
  assert.equal(corners.length, 23814)
  assert.equal(new Set(corners).size, 4096)
  assert.deepEqual(corners.slice(0, 6), [0, 1, 65, 0, 65, 64])
  const handsAndFeet = rider()
  assert(handsAndFeet() < 1e-9)
  assert.deepEqual(camera(1), { ...camera(0), position: [0.6, 0.5, 3] })
  for (const joints of [2, 64] as const) {
    const at = grid({ joints, views: 2, path: 'vertex' })
    for (const tick of [0, 1, 15, 45, 240]) {
      const row = at(tick).deformations!.instances[0]
      const { table, palette } = row.vertex!
      assert.equal(table.joints.length, joints === 2 ? 8064 : 4096)
      for (let i = 0; i < 4096; i++) {
        const u = ((i % 64) * (joints - 1)) / 63,
          w = u % 1
        const positions = row.sample.positions
        const p = positions[i]
        const expected = [
          (i % 64) / 63,
          (i >>> 6) / 63,
          palette[Math.floor(u)][14] * (1 - w) + palette[Math.ceil(u)][14] * w,
        ]
        assert(p.every((value, j) => Math.abs(value - expected[j]) < 1e-12))
      }
    }
  }
})
test('04 | precomputed grid preserves each original triangle, point and operand at both joint counts', () => {
  for (const joints of [2, 64] as const) {
    const indexed = grid({ joints, views: 2, path: 'indexed' })
    const expanded = grid({ joints, views: 2, path: 'vertex' })
    for (const tick of [0, 17, 240]) {
      const a = indexed(tick),
        b = expanded(tick)
      const { layout, ...row } = a.deformations!.instances[0]
      assert.equal(layout, 'indexed')
      assert.equal(a.deformations!.path, 'vertex')
      assert.deepEqual(row, b.deformations!.instances[0])
      const mesh = a.meshes[0],
        original = b.meshes[0]
      assert.equal(mesh.positions.length, 4096 * 3)
      assert.equal(mesh.indices.length, corners.length)
      for (let i = 0; i < corners.length; i++) {
        for (let channel = 0; channel < 3; channel++) {
          const target = mesh.indices[i] * 3 + channel
          assert.equal(mesh.positions[target], original.positions[3 * i + channel])
          assert.equal(mesh.normals![target], original.normals![3 * i + channel])
        }
      }
    }
  }
})
test('04 | the contour detects one missing or stale shadow pixel away from the edge', () => {
  const data = new Float32Array(16 * 16)
  const sheet = [
    { x: 4, lo: 4, hi: 12 },
    { x: 12, lo: 4, hi: 12 },
  ]
  const mask = () => coverage({ data, width: 16, height: 16, channels: 1 }, sheet, 'test')
  for (let y = 4; y < 12; y++) data.fill(0.4, 16 * y + 4, 16 * y + 12)
  assert.equal(mask().covered, 64)
  data[136] = 0
  assert.throws(mask, /miss/)
  data[136] = 1
  data[1] = 1
  assert.throws(mask, /stale/)
})
test('04 | count physical API calls, GL mirrored storage, alignment, unrelated uniforms and restore hooks', () => {
  const vertices = { description: { label: 'scene.vertices' } } as DeviceBuffer
  const gl = {
    RGBA_INTEGER: 1,
    UNSIGNED_INT: 2,
    bufferData(..._args: unknown[]) {},
    bufferSubData(..._args: unknown[]) {},
    texSubImage2D(..._args: unknown[]) {},
  }
  const webgl = {
    language: 'glsl',
    gpu: gl,
    writeBuffer(_b: DeviceBuffer, _o: number, data: ArrayBufferView) {
      gl.bufferData(1, new Uint8Array(128), 0, 0, 64)
      gl.bufferSubData(1, 0, data)
      gl.texSubImage2D(0, 0, 0, 0, 2, 1, 1, 2, new Uint32Array(8))
      gl.texSubImage2D(0, 0, 0, 0, 1, 1, 1, 2, 0)
    },
  } as unknown as Device
  const old = gl.bufferSubData
  const counter = monitor(webgl, true)
  webgl.writeBuffer(vertices, 0, new Uint8Array(20))
  const upload = counter.take()
  assert.deepEqual(upload.source, { 'scene.vertices': 20 })
  assert.equal(upload.bytes, 52)
  assert.equal(upload.native.other, 64)
  counter.close()
  assert.equal(gl.bufferSubData, old)
  const queue = { writeBuffer(..._args: unknown[]) {} }
  const gpu = {
    language: 'wgsl',
    gpu: { queue },
    writeBuffer(b: DeviceBuffer) {
      queue.writeBuffer({ label: 'uniform' }, 0, new Uint32Array(4))
      queue.writeBuffer(b.description, 0, new Uint8Array(128).buffer, 16, 32)
    },
  } as unknown as Device
  const meter = monitor(gpu, true)
  gpu.writeBuffer(vertices, 0, new Uint8Array(32))
  assert.deepEqual(meter.take().native, { 'scene.vertices': 32, other: 16 })
  meter.close()
})
test('04 | a missing input, frame, view, wrong key, history or contact fails closed', async () => {
  const job = jobs('webgpu', 'cpu')[0]
  const d = createRecordingDevice(),
    g = gridScene(d, job.config, 1)
  try {
    await g.open()
    const sample = await g.step(0)
    const mask = { covered: 1, interior: 1, miss: 0, stale: 0 }
    const row: GridFrame = {
      ...sample,
      views: sample.views.map((v) => ({
        ...v,
        quality: {
          id: v.id,
          uv: 0,
          error: 0,
          history: 0,
          badSigns: 0,
          reactive: 0,
          body: mask,
          shadow: mask,
        },
      })),
    }
    auditFrame(job, row, 0)
    assert.throws(
      () => auditFrame(job, { ...row, retained: { ...row.retained, groups: 1 } }, 0),
      /pending retention/,
    )
    assert.throws(() => audit(job, [row]), /incomplete/)
    assert.throws(() => auditFrame(job, row, 1), /missing/)
    assert.throws(() => auditFrame(job, { ...row, views: [] }, 0), /missing/)
    assert.throws(() => auditFrame(job, { ...row, contact: 0.0011 }, 0), /missing/)
    assert.throws(
      () => auditFrame(job, { ...row, views: [{ ...row.views[0], history: 1 }] }, 0),
      /identity/,
    )
    assert.throws(
      () => auditFrame(job, { ...row, accepted: [{ ...row.accepted[0], submission: -1 }] }, 0),
      /identity/,
    )
    assert.throws(() => auditFrame(job, { ...row, upload: { ...row.upload, bytes: 0 } }, 0), /missing/)
    assert.throws(
      () => auditFrame(job, { ...row, upload: { ...row.upload, bytes: row.upload.bytes + 1 } }, 0),
      /missing/,
    )
    await assert.rejects(g.step(2), /tick order/)
  } finally {
    g.close()
  }
  assert.deepEqual(d.live, [])
})
test('04 | non-overlapping 72 slots, separate API selection and all cells required', () => {
  const cases = apis.flatMap((api) => stages.flatMap((stage) => jobs(api, stage)))
  assert.equal(cases.length, 72)
  assert.equal(new Set(cases.map((c) => c.name)).size, 72)
  const records = cases.map((job) => ({
    ...job,
    ms: 1,
    bytes: job.stage === 'cpu' || job.api === 'webgl2' ? 200 : 100,
  })) as Result[]
  assert.equal(decide('webgpu', 'vertex', records).pass, true)
  assert.equal(decide('webgl2', 'vertex', records).pass, false)
  assert.throws(() => decide('webgpu', 'vertex', records.slice(1)), /incomplete/)
})
