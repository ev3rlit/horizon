import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkMetalReceipt, decodeMetal, prepareMetalGeometry, queryMetal } from './host.mjs'

// ABI tests only. None of these tests launches the compiler or submits GPU work.
const triangle = Float64Array.of(0, 0, 1.1, 1, 0, 1.1, 0, 1, 1.1)
const ray = Float32Array.of(0, 0, 3, 0.001, 0, 0, -1, 20)
test('geometry preserves original planes and primitive order after vertex rounding', () => {
  const data = new Float64Array([...triangle, ...[0, 0, 2, 0, 1, 2, 1, 0, 2]])
  const { vertices, planes } = prepareMetalGeometry(data)
  assert.deepEqual(vertices, Float32Array.from(data))
  assert.equal(planes.length, 16)
  assert.equal(planes[2], 1)
  assert.equal(planes[10], -1)
  assert.equal(planes[11], 2)
  assert.notEqual(planes[7], 0)
  assert(Math.abs(planes[3] + planes[7] + 1.1) < 1e-14)
  data.fill(0)
  assert.equal(vertices[2], Math.fround(1.1))
  assert.deepEqual(prepareMetalGeometry(vertices).vertices, vertices)
})
test('bad geometry and invalid ray intervals fail before device admission', async () => {
  const input = { code: 'metal.input' }
  for (const v of [
    new Float32Array(0),
    new Float32Array(7),
    new Float32Array(9),
    triangle.map(() => 1e100),
    triangle.map(() => NaN),
  ])
    assert.throws(() => prepareMetalGeometry(v), input)
  for (const rays of [
    ray.slice(0, 7),
    new Float64Array(ray),
    new Float32Array(8),
    ray.with(3, -1),
    ray.with(7, 0),
    ray.with(6, 0),
    ray.with(2, Infinity),
  ])
    await assert.rejects(queryMetal({ triangles: triangle, rays }), input)
  const geometry = prepareMetalGeometry(triangle)
  await assert.rejects(queryMetal({ geometry, triangles: triangle, rays: ray }), input)
  await assert.rejects(
    queryMetal({ geometry: { ...geometry, planes: new Float32Array(16) }, rays: ray }),
    input,
  )
})
test('absent capabilities, failed commands and unreleased resources cannot be reported as support', () => {
  for (const native of [
    { failure: 'No Metal device' },
    { failure: 'supportsRaytracing=false on adapter' },
    {},
  ])
    assert.throws(() => checkMetalReceipt(native, 1, 1), { code: 'metal.capability' })
  assert.throws(() => checkMetalReceipt({ failure: 'device lost' }, 1, 1), { code: 'metal.device' })
  const command = ['build', 'closest+visibility.build', 'refit', 'closest+visibility.refit']
  const native = {
    supportsRaytracing: true,
    queries: 1,
    triangles: 1,
    commands: command.map((command) => ({ command, status: 'completed', gpuMs: 0.3, hostMs: 1 })),
  }
  assert.throws(() => checkMetalReceipt(native, 1, 1), /retained/)
  native.commands[2].status = 'failed'
  assert.throws(() => checkMetalReceipt({ ...native, released: true }, 1, 1), /Incomplete/)
})
test('Metal ABI distinguishes primitive zero from a miss and validates every returned row', () => {
  const data = Buffer.alloc(40)
  for (const i of [0, 20]) data.writeUInt32LE(0x65766c74, i + 12)
  data.writeUInt32LE(0xffffffff, 20)
  data.writeFloatLE(1, 4)
  data.writeFloatLE(1.125, 16)
  data.writeUInt32LE(1, 8)
  const hit = decodeMetal(data, 2, 1)
  assert.deepEqual(hit.primitive, Uint32Array.of(0, 0xffffffff))
  assert.deepEqual(hit.blocked, Uint8Array.of(1, 0))
  assert.deepEqual(hit.distance, Float32Array.of(1, 0))
  assert.deepEqual(hit.nativeDistance, Float32Array.of(1.125, 0))
  assert.throws(() => decodeMetal(data.slice(0, 39), 2, 1), { code: 'metal.result' })
  for (const offset of [0, 4, 8, 12, 16, 24, 28, 32, 36]) {
    const bad = Buffer.from(data)
    bad.writeFloatLE(NaN, offset)
    assert.throws(() => decodeMetal(bad, 2, 1), { code: 'metal.result' })
  }
})

test('native query selection fails closed and preserves the frozen world and face indices', async () => {
  const { nativeGeometry } = await import('./scene.mjs')
  for (const request of [{ api: 'dxr' }, { api: 'vulkan' }, { api: 'metal', coverage: 'alpha' }])
    assert.throws(
      () => nativeGeometry(undefined, request),
      (e) => e.code === 'trace.capability',
    )
  const { freezeFrame } = await import('../../../src/offline/frame.ts')
  const { roomFrame } = await import('../../../../../examples/rendering/demos/reference/offline.ts')
  const frame = freezeFrame(roomFrame('red'), { time: 0, diffuse: true })
  const plan = nativeGeometry(frame, { api: 'metal' })
  assert.equal(plan.viewKey, frame.viewKey)
  assert.equal(plan.sourceKey, frame.sourceKey)
  const packed = plan.prepare()
  assert(packed.ids.length > 0)
  assert.equal(packed.ids.length, packed.faces.length)
  assert.equal(packed.vertices.length, packed.ids.length * 9)
  assert.equal(packed.planes.length, packed.ids.length * 8)
  let index = 0
  for (const face of plan.geometry.faces(() => true)) {
    assert.equal(packed.ids[index], face.instance)
    assert.equal(packed.faces[index++], face.triangle)
  }
  assert.equal(index, packed.ids.length)
})
