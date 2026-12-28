import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  createRecordingDevice,
  type Device,
  type BufferDescription,
  type TextureDescription,
} from '@everlight/rendering/device'
import { modelWorld, type RenderWorld } from '@everlight/rendering/host'
import { EngineFault, type Result } from 'everlight-engine/result'
import { openRecipe } from '@everlight/procedural-world'
import { generateTerrain } from '@everlight/procedural-world/terrain'
import { worldAllocations } from '@everlight/procedural-world/host'

const value = <T>(result: Result<T>) => {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
const buffer = (label: string, bytes = 16): BufferDescription => ({
  label,
  bytes,
  words: 1,
  usage: ['storage'],
})
const texture = (label: string): TextureDescription => ({
  label,
  width: 4,
  height: 4,
  depth: 1,
  format: 'r32float',
  shape: '2d',
  mips: 3,
  render: false,
  store: false,
})
const budgetError = (e: unknown) => e instanceof EngineFault && e.data.code === 'pw.budget'

test('shared and dedicated mip chains, two views and an overlapping replacement use the original receiver', async () => {
  const backend = createRecordingDevice()
  let creates = 0,
    releases = 0
  const raw: Device = Object.assign(Object.create(backend), {
    createBuffer(this: Device, d: BufferDescription) {
      assert.equal(this, raw)
      creates++
      return backend.createBuffer(d)
    },
    createTexture(this: Device, d: TextureDescription) {
      assert.equal(this, raw)
      creates++
      return backend.createTexture(d)
    },
    release(this: Device, h: Parameters<Device['release']>[0]) {
      assert.equal(this, raw)
      releases++
      backend.release(h)
    },
    measureGroup<T>(this: Device, draw: () => T) {
      assert.equal(this, raw)
      return { value: draw(), query: 7 }
    },
    async idle(this: Device) {
      assert.equal(this, raw)
    },
  })
  const { device, report } = worldAllocations(raw, { deviceBytes: 116 })
  await device.idle()
  assert.deepEqual(
    device.measureGroup?.(() => 123),
    { value: 123, query: 7 },
  )
  const a = device.createBuffer(buffer('scene.vertices'))
  const b = device.createBuffer(buffer('scene.vertices'))
  const pixels = device.createTexture(texture('ground.offset'))
  const frame = device.createTexture(texture('frame.hdr'))
  const shadows = device.createBuffer(buffer('shadow.frozen.scene.instances'))
  assert.equal(report().deviceBytes, 116)
  assert.equal(report().sharedBytes, 100)
  assert.throws(() => device.createBuffer(buffer('terrain.grid')), budgetError)
  assert.throws(() => device.createTexture(texture('scene.colorTextures')), budgetError)
  assert.equal(creates, 5)
  assert.equal(report().handles, 5)
  device.release(a)
  device.release(a)
  assert.equal(releases, 1)
  const replacement = device.createBuffer(buffer('terrain.grid'))
  for (const h of [replacement, b, pixels, frame, shadows]) device.release(h)
  assert.equal(releases, 6)
  assert.deepEqual(report(), {
    cpuBytes: 0,
    deviceBytes: 0,
    sharedBytes: 0,
    peakCpuBytes: 0,
    peakDeviceBytes: 116,
    peakSharedBytes: 100,
    handles: 0,
    owners: 0,
  })
  assert.equal(backend.live.length, 0)
  device.dispose()
  device.dispose()
})

test('failure during creation or upload refunds only staged storage, device loss drops live handles', async () => {
  const raw = createRecordingDevice()
  const { device, report, retain } = worldAllocations(raw, { deviceBytes: 16, cpuBytes: 16 })
  assert.throws(() => device.createBuffer(buffer('scene.indices', 3)))
  assert.throws(() => device.createBuffer(buffer('frame.test', 3)))
  assert.equal(report().deviceBytes + report().sharedBytes, 0)
  const h = device.createBuffer(buffer('scene.indices'))
  const owned = new Uint8Array(16)
  const release = retain(owned)
  device.writeBuffer(h, 0, owned.subarray(0, 8))
  assert.throws(() => device.writeBuffer(h, 0, new Uint8Array(4)), budgetError)
  release()
  assert.throws(() => device.writeBuffer(h, 0, new Uint8Array(17).subarray(0, 4)), budgetError)
  assert.throws(() => device.writeBuffer(h, 4, owned))
  assert.equal(report().cpuBytes, 0)
  assert.equal(report().peakCpuBytes, 16)
  raw.lose('gone')
  await device.lost
  assert.equal(report().deviceBytes + report().handles, 0)
  device.release(h)
  assert.throws(() => device.createBuffer(buffer('scene.indices')), /pw.stale/)
  device.dispose()
})

test('partial acquisition rolls back, aliases charge the whole backing store once until the last owner leaves', () => {
  const { device, retain, report } = worldAllocations(createRecordingDevice(), { cpuBytes: 64 })
  const buffer = new Uint8Array(32)
  const owner = retain(buffer.subarray(16), buffer.subarray(0, 8))
  assert.throws(() => retain(buffer, new Uint8Array(28), new Uint8Array(5)), budgetError)
  assert.equal(report().cpuBytes, 32)
  assert.equal(report().owners, 1)
  const second = retain(new Float32Array(buffer.buffer), new Uint8Array(32))
  owner()
  owner()
  assert.equal(report().cpuBytes, 64)
  second()
  assert.equal(report().cpuBytes, 0)
  assert.equal(report().owners, 0)
  device.dispose()
})

test('Red Mesa and TALUS share source channels, mesh LODs and resident textures without re-scanning the same view', () => {
  const file = (path: string) =>
    readFileSync(new URL('../../../examples/' + path, import.meta.url), 'utf8')
  const doc = value(
    openRecipe(
      file('procedural-world/red-mesa/red-mesa.world.json'),
      file('procedural-modeling/pickup/talus.model.json'),
    ),
  )
  const land = generateTerrain(doc.recipe, undefined, true)
  const model = doc.source.models.truck
  const { artifact } = value(model.evaluate(model.source.root.values, false))
  const base = modelWorld(artifact)
  const { device, retain, report } = worldAllocations(createRecordingDevice())
  const buffers = new Set<ArrayBufferLike>()
  const total = () => Array.from(buffers).reduce((sum, b) => sum + b.byteLength, 0)
  const terrain = retain(land)
  for (const raster of [
    land.raster,
    land.land.raster,
    land.land.area,
    land.land.water,
    land.land.deposit,
  ])
    buffers.add(raster.data.buffer)
  for (const array of Object.values(land.land.flow)) buffers.add(array.buffer)
  assert.equal(report().cpuBytes, total())
  const pickup = retain(artifact)
  for (const mesh of artifact.meshes)
    for (const v of Object.values(mesh)) if (ArrayBuffer.isView(v)) buffers.add(v.buffer)
  assert.equal(report().cpuBytes, total())
  let scans = 0
  const coarse = new Uint32Array(3)
  const pixels = new Uint8Array(4)
  const world: RenderWorld = {
    ...base,
    get meshes() {
      scans++
      return [{ ...base.meshes[0], levels: [{ indices: coarse, error: 1 }] }, ...base.meshes.slice(1)]
    },
    textures: [{ id: 'road', width: 1, height: 1, encoding: 'color', pixels }],
  }
  const a = retain(world)
  const b = retain(world)
  for (const mesh of base.meshes)
    for (const v of Object.values(mesh)) if (ArrayBuffer.isView(v)) buffers.add(v.buffer)
  buffers.add(coarse.buffer)
  buffers.add(pixels.buffer)
  assert.equal(report().cpuBytes, total())
  assert.equal(scans, 1)
  a()
  assert.equal(report().cpuBytes, total())
  b()
  pickup()
  terrain()
  assert.equal(report().cpuBytes, 0)
  assert.equal(report().owners, 0)
  doc.dispose()
  device.dispose()
})
