import assert from 'node:assert/strict'
import { test } from 'node:test'
import { observation } from '../../src/engine'
import { decodeReceivers } from '../../src/lighting/receiver-read'
import {
  bindReceiverSource,
  receive,
  type ReceiverHit,
  type ReceiverOptions,
} from '../../src/lighting/receivers'
import { observeReceivers, receiverProgram } from '../../src/lighting/receivers-source'
import type { RenderWorld } from '../../src/scene/types'

const world: RenderWorld = {
  id: 'room',
  revision: 7,
  environment: {},
  textures: [],
  lights: [],
  meshes: [
    {
      id: 'wall',
      positions: new Float32Array([0, 0, 0, 5, 0, 0, 0, 5, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint32Array([0, 1, 2]),
    },
  ],
  instances: [{ id: 'front', position: [0, 0, 0], mesh: 'wall', surface: 'lime' }],
  surfaces: [{ id: 'lime', program: 'stone' }],
}
const sample: ReceiverHit = {
  instance: 0,
  position: [1, 0.5, 0],
  normal: [0, 0, 1],
  face: 0,
  area: 42,
  tile: 9,
  group: 0,
}
const options: ReceiverOptions = {
  spacing: 2,
  levels: 3,
  placement: 'surface',
  priority: 'uncovered',
  maxErrorM: 0.005,
  tick: 4,
}
test('P0: native identity, exact face zero, finite coverage and the original surface all matter', () => {
  const project = (patch: Partial<ReceiverHit>) =>
    observeReceivers(world, [{ ...sample, ...patch }], options)
  assert.equal(project({})[0].face, 0)
  assert.equal(project({ position: [1, 0.5, 0.005] })[0].point[2], 0)
  assert.equal(project({ edgePx: 0.5, errorM: 0.005 })[0].face, 0)
  const invalid: Partial<ReceiverHit>[] = [
    { face: -1 },
    { face: 1 },
    { instance: -1 },
    { instance: 1 },
    { normal: [0, 0, 0] },
    { normal: [0, NaN, 1] },
    { normal: [0, 1, 0] },
    { depth: Infinity },
    { depth: 0 },
    { area: 0 },
    { area: 257 },
    { group: 4 },
    { position: [Infinity, 0, 0] },
    { position: [1, 0.5, 0.00501] },
    { position: [4, 4, 0] }, // inside AABB only
    { covered: false },
    { cut: false },
    { lag: 1 },
    { errorM: 0.0051 },
    { edgePx: 0.501 },
    { material: 'other' },
  ]
  for (const change of invalid) assert.deepEqual(project(change), [], JSON.stringify(change))
  const masked = { ...world, surfaces: [{ ...world.surfaces[0], alphaCutoff: 0.5 }] }
  assert.deepEqual(receive(masked, [sample], options), [])
  assert.deepEqual(receive(world, Array(1025).fill(sample), options), [])
})
test('P0: a GI query consumes just its authorized fields and stays on the submitted version', () => {
  assert.deepEqual(receiverProgram().affected(['geometry']), ['aligned'])
  assert.deepEqual(receiverProgram().affected(['samples']), ['aligned'])
  assert.deepEqual(receiverProgram().affected(['light']), [])
  const version = {
    scope: world.id,
    generation: 1,
    revision: 7,
    at: 4,
    origin: 0,
    frame: 'metres',
    clock: 'simulation',
    source: 'live',
  } as const
  const permit = (fields: string[]) =>
    observation.authorize({ id: 'camera', scope: world.id, generation: 1, fields, span: [2, 5] })
  const grant = permit(['geometry', 'samples'])
  const current = { ...options, grant, version }
  assert.ok(receive(world, [sample], current).length)
  for (const change of [
    { generation: 2 },
    { scope: 'elsewhere' },
    { at: 3 },
    { origin: 1 },
    { frame: 'km' },
    { clock: 'device' },
    { revision: 6 },
  ]) {
    assert.deepEqual(receive(world, [sample], { ...current, version: { ...version, ...change } }), [])
  }
  assert.deepEqual(receive(world, [sample], { ...current, grant: permit(['geometry']) }), [])
  grant.revoke()
  assert.deepEqual(receive(world, [sample], current), [])
})
test('P0: borrow one display pin, never authorize reinterpreting its packed slots', () => {
  const grant = observation.authorize({
    id: 'camera',
    scope: world.id,
    generation: 1,
    fields: ['slots', 'geometry', 'samples'],
    span: [4, 5],
  })
  const pin = observation.pin(
    {
      source: 'live',
      scope: world.id,
      generation: 1,
      revision: 3,
      at: 4,
      committedThrough: 4,
      values: { slots: [7], geometry: { world: world.id }, samples: { native: true } },
    },
    grant,
  )
  assert(pin.ok)
  const read = pin.value
  const use = { ...options, read }
  assert.deepEqual(receive(world, [sample], use), [])
  assert.equal(bindReceiverSource(read, world), true)
  assert.ok(receive(world, [sample], use).length)
  assert.ok(observation.valid(read))
  assert.equal(bindReceiverSource(read, { ...world, instances: [] }), false)
  for (const change of [{ tick: 3 }, { origin: 8 }, { scope: 'other' }, { generation: 9 }]) {
    assert.deepEqual(receive(world, [sample], { ...use, ...change }), [])
  }
  for (const key of ['surfaces', 'instances', 'meshes'] as const) {
    assert.deepEqual(receive({ ...world, [key]: [...world[key]] }, [sample], use), [])
  }
  read.release()
  assert.deepEqual(receive(world, [sample], use), [])
})
test('P0: 64 KiB readback uses the issuing slot table, first set bit and disjoint masks', () => {
  const data = new Uint32Array(16384)
  const floats = new Float32Array(data.buffer)
  const pixels = { width: 64, height: 64, channels: 4, data }
  const eye = [0, 0, 10] as const
  const indices = new Map([
    [0, 1],
    [7, 0],
  ])
  const decode = (size: readonly number[] = [1920, 1080]) => decodeReceivers(pixels, eye, size, indices)
  function record(group: number, slot: number, tile: number, mask: number[]) {
    const k = group * 16
    data.fill(0, k, k + 16)
    for (const bit of mask) data[k + (bit >> 5)] |= 1 << (bit & 31)
    floats.set([1, 0.5, -10], k + 8)
    data[k + 11] = slot + 1
    floats[k + 13] = 1
    data[k + 14] = tile
    data[k + 15] = mask.length * 256 + mask[0]
  }
  assert.equal(data.byteLength, 65536)
  assert.deepEqual(decode(), [])
  record(0, 7, 2, [0, 31, 32, 255])
  record(1, 0, 2, [32, 33]) // overlaps slot 7
  record(2, 0, 2, [40, 73])
  record(3, 44, 2, [95])
  const [first, second, ...rest] = decode()
  assert.equal(first.instance, 0)
  assert.deepEqual(first.position, [1, 0.5, 0])
  assert.equal(first.area, 4)
  assert.equal(second.instance, 1)
  assert.equal(second.group, 2)
  assert.deepEqual(rest, [])
  assert.ok(receive(world, [first], options).length)
  data[15]++ // representative is not covered
  data[2 * 16 + 15] += 256 // area too large
  data[16 + 11] = 0 // background
  assert.deepEqual(decode(), [])
  record(0, 7, 2, [0])
  floats[13] = -1
  assert.deepEqual(decode(), [])
  assert.deepEqual(decodeReceivers({ ...pixels, width: 128 }, eye, [1920, 1080], indices), [])
  // Native FHD has eight valid rows in the last tile; portrait has eight columns.
  const last = 120 * 68 - 1
  record(0, 7, last, [127])
  assert.equal(decode().length, 1)
  record(0, 7, last, [127, 128])
  assert.deepEqual(decode(), [])
  record(0, 7, last, [247])
  assert.equal(decode([1080, 1920]).length, 1)
  record(0, 7, last, [247, 248])
  assert.deepEqual(decode([1080, 1920]), [])
  data.fill(0)
  record(3, 7, 2, [4, 10])
  data[3 * 16 + 14] |= 2 << 24
  data[3 * 16 + 15] |= 12 << 17
  const overflow: number[][] = []
  const resumed = decodeReceivers(pixels, eye, [1920, 1080], indices, (...args) => overflow.push(args))
  assert.equal(resumed[0].area, 2)
  assert.deepEqual(overflow, [[2, 12, 2]])
})
