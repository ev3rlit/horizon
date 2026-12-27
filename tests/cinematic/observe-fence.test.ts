import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../../packages/rendering/src/device/recording.js'
import type { DeviceBuffer } from '../../packages/rendering/src/device/types.js'
import { createStoragePool } from '../../packages/rendering/src/host/storage.js'
import { createUploads } from '../../packages/rendering/src/host/uploads.js'
import { authorize, pagePool, type Page } from '../../packages/engine/src/observation/index.js'
import { cases, denied, take } from './host-fixture.js'

test('P3-C · aligned uploads and pinned retirement on the host recording device with readback completion', async () => {
  const { limit, bytes, short, after } = cases['P3-C']
  const device = createRecordingDevice()
  const storage = createStoragePool(device),
    uploads = createUploads(device),
    encoder = device.begin(1)
  const owner = {}
  const clock = pagePool('device', limit, (slot) => storage.release(String(slot), owner))
  const g = authorize({
    id: 'public1',
    scope: 'testWorld',
    generation: 3,
    fields: ['x'],
    span: [0, 7801],
  })
  const page = (n: number): Page => ({
    page: String(n),
    artifactDigest: 'mesh' + n,
    output: 'positions',
    grantClass: g.id,
    quality: 'base',
    bytes: n,
  })
  const load = (n: number) => {
    const lease = take(clock.reserve(page(n), g))
    const key = String(lease.slot)
    storage.claim(key, owner)
    const slot = storage.ensure(
      key,
      { kind: 'buffer', copies: 1, description: { label: key, bytes: n, words: 4, usage: ['storage'] } },
      encoder,
      false,
    )
    const before = device.commands.length
    denied(clock.begin(lease, 1), 'cine.budget')
    assert.equal(uploads.pending(), 0)
    assert.equal(device.commands.length, before)
    const transfer = take(clock.begin(lease, n))
    denied(clock.ready({ ...transfer.ticket }, page(n).artifactDigest), 'cine.stale')
    uploads.later(slot, 0, { kind: 'buffer', offset: 0 }, new Uint8Array(n).fill(n), () => {
      take(clock.ready(transfer.ticket, page(n).artifactDigest))
    })
    assert.equal(uploads.advance(transfer.bytes), n)
    assert.equal(uploads.take(), n)
    take(clock.publish([lease]))
    return lease
  }
  const [a, b, c] = bytes
  denied(clock.reserve(page(a), { ...g }), 'cine.authority')
  const parent = load(a),
    old = load(b)
  assert.equal(device.live.length, 2)
  const fence = take(clock.submit([parent, old]))
  const handles = [parent, old].map(
    (lease) => storage.get(String(lease.slot))!.handles[0] as DeviceBuffer,
  )
  const done = Promise.all(handles.map((handle) => encoder.read(handle))).then((reads) => {
    assert.deepEqual(new Uint8Array(reads[1].data.buffer), new Uint8Array(b).fill(b))
    clock.complete(fence)
  })
  encoder.submit()
  clock.release(old)
  const blocked = clock.reserve(page(c), g)
  denied(blocked, 'cine.budget')
  assert.equal(blocked.ok ? null : blocked.error.context.short, short)
  assert.ok(storage.get(String(old.slot))?.alive)
  assert.equal(device.commands.filter((c) => c.kind === 'writeBuffer').length, 2)
  await done
  assert.equal(device.live.length, 1)
  assert.equal(storage.get(String(old.slot)), null)
  const next = take(clock.reserve(page(c), g))
  assert.equal(clock.stats().used, after)
  clock.release(next)
  clock.release(parent)
  assert.deepEqual(device.live, [])
  assert.equal(clock.stats().used, 0)
})
