import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import * as lighting from '@everlight/rendering/lighting'
import { createRenderer, sceneHost } from '@everlight/rendering/host'
import { createDisplayGroup } from '@everlight/rendering/integration'
import { shadowHost } from '../../src/features/shadow'
import { receiverDevice } from '../../src/lighting/receiver-page'
import type { HostContext, ViewReport } from '../../src/host/types'
import * as room from '../gpu/lighting.world'

// A real renderer, display group, packed world, grant, device pages and cache.
// Only the readback and timing inputs are synthetic. No GPU speed assertion.
function ground() {
  const source = room.sphereWorld()
  return {
    ...source,
    environment: { 'lighting.horizon': [3, 4, 5], 'lighting.zenith': [5, 6, 7] },
    instances: source.instances.slice(0, 1),
  }
}
function sample() {
  const data = new Uint32Array(16384)
  const xyz = new Float32Array(data.buffer)
  data[0] = 1
  xyz.set([0.25, -3.2, -9.25], 8)
  data[11] = 1
  data[12] = 32767 << 16
  data[15] = 256
  return { width: 64, height: 64, channels: 4, data }
}
for (const compute of [false, true])
  test('P4 two eyes consume one captured bank, compute=' + compute, async () => {
    const device = createRecordingDevice({
      compute,
      read: (_, r) => (r.width === 64 && r.height === 64 ? sample() : undefined),
    })
    const host = lighting.host()
    const owner = host.residency(device)
    const renderer = createRenderer({
      device,
      modules: [sceneHost(), shadowHost(), host.module],
      residency: owner,
    })
    const world = ground()
    const document = lighting.compose(room.lit('hall'), lighting.virtualized())
    const group = createDisplayGroup()
    try {
      const options = { document, world, camera: room.sphereCamera, size: [1920, 1080] as const }
      const a = await renderer.view({ ...options, id: 'a' })
      const b = await renderer.view({ ...options, id: 'b' })
      let seq = 0
      async function submit() {
        host.begin(device, ++seq)
        const views = [a, b]
        const selection = host.select(device, world, seq, views)
        const input = { delta: 1 / 60, time: seq / 60 }
        if (selection) group.render({ views, seq, selection, ...input })
        else for (const view of views) view.render(input)
        await host.done()
        await owner.flush()
        await new Promise((resolve) => setTimeout(resolve, 0))
        host.observe({
          timing: {
            submission: seq,
            frame: seq,
            gpu: 3,
            passes: [{ label: 'geometry.draw', begin: 0, end: 3, milliseconds: 3 }],
          },
        } as unknown as ViewReport)
        return host.inspect()!
      }
      let live = await submit()
      for (let i = 0; i < 22 && (!live.cells.length || !live.virtual?.completed); i++)
        live = await submit()
      assert.equal(live.views, 2)
      assert(live.virtual?.selection)
      assert.equal(live.virtual.observed, 1)
      assert(live.virtual.candidates > 0)
      assert(live.published >= 1, JSON.stringify(live))
      assert(live.cells.length > 0)
      assert.equal(
        live.cells[0].value.row,
        2 * live.cells[0].ticket.slot + live.cells[0].ticket.writeBank,
      )
      assert.deepEqual(live.cells[0].value.sample?.normal, [0, 1, 0])
      const bytes = owner.reservationSize(4)
      const uploads = device.commands.filter(
        (c) => c.kind === 'writeBuffer' && c.buffer.includes('representation.'),
      )
      assert.equal(uploads.length, 1)
      assert.equal(uploads[0].kind === 'writeBuffer' && uploads[0].bytes, bytes)
      assert(owner.stats().transferred >= bytes)
      assert.equal(owner.stats().used, bytes)
      assert.equal(live.virtual.sharedBytes, bytes)
      assert(live.virtual.peakBytes < 128 * 2 ** 20)
      a.dispose()
      assert.equal(owner.stats().used, bytes)
      const next = render.define(
        'wide',
        lighting.virtualized(),
        render.override(lighting.volume({ placement: 'surface', spacingM: 4 })),
      )
      await b.update({ document: lighting.compose(room.lit('hall'), next) })
      host.begin(device, ++seq)
      b.render({ delta: 1 / 60, time: seq / 60 })
      await host.done()
      assert.equal(host.inspect()?.virtual?.requests, 0)
      await b.update({ world: { ...world, id: 'new-hall' } })
      host.begin(device, ++seq)
      b.render({ delta: 1 / 60, time: seq / 60 })
      await host.done()
      await owner.flush()
      b.dispose()
      assert.equal(owner.stats().used, 0)
    } finally {
      group.dispose()
      host.dispose()
      renderer.dispose()
      device.dispose()
    }
  })

test('P4 orphaned grants, late device fences, reused slots and pressure cannot revive an old mapping', async () => {
  const device = createRecordingDevice()
  const world = ground()
  const context = (slot: number) => ({ world, optionalInput: () => [slot] }) as unknown as HostContext
  const state = receiverDevice(device)
  const tiny = receiverDevice(device, 3)
  try {
    assert.equal(tiny.page(context(0)), undefined)
    assert(tiny.budget.stats().rejections > 0)
    assert.equal(tiny.budget.stats().bytes, 0)
    state.owner.begin(1)
    const old = state.page(context(0))!
    await old.prepared
    old.submit()
    await state.owner.flush()
    assert.equal(old.select(1, [{ id: 'a', deviceGeneration: 1 } as never]), undefined)
    state.owner.begin(2)
    const cut = old.select(2, [{ id: 'a', deviceGeneration: 1 } as never])!
    assert.deepEqual(cut.value('a'), [0])
    const finish = old.submit()!
    const fresh = state.page(context(3))!
    assert.notEqual(old, fresh)
    assert.throws(() => cut.value('a'))
    assert(state.owner.stats().used > 0)
    finish()
    await fresh.prepared
    fresh.submit()
    await state.owner.flush()
    device.lose('simulated reset')
    await device.lost
    assert.equal(state.owner.stats().used, 0)
    assert.equal(state.select(world, 3, []), undefined)
  } finally {
    state.dispose()
    tiny.dispose()
    device.dispose()
  }
})

test('P5 a failed reservation retries on unchanged inputs and a longer slot table invalidates the page', async () => {
  const device = createRecordingDevice()
  const state = receiverDevice(device)
  const world = ground()
  const context = (...slots: number[]) =>
    ({ world, optionalInput: () => slots }) as unknown as HostContext
  try {
    state.owner.begin(1)
    const failed = state.page(context(0))!
    // Invalidate the grant while reserve is digesting the page.
    state.owner.lose()
    await failed.prepared
    assert(failed.failed())
    assert.equal(state.budget.stats().bytes, 0)
    state.owner.begin(2)
    const retry = state.page(context(0))!
    assert.notEqual(retry, failed)
    await retry.prepared
    assert(!retry.failed())
    assert.equal(state.page(context(0)), retry)
    const longer = state.page(context(0, 1))!
    await longer.prepared
    assert.notEqual(longer, retry)
    assert.deepEqual(longer.slots, [0, 1])
  } finally {
    state.dispose()
    device.dispose()
  }
})
