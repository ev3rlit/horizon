import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import type { ViewReport } from '@everlight/rendering/host'
import * as lighting from '@everlight/rendering/lighting'
import * as radiance from '@everlight/rendering/radiance'
import { freezeFrame } from '@everlight/rendering/offline'
import * as room from '../gpu/lighting.world'

const lamp = radiance.panel({
  id: 'window',
  position: [0, 3, 1],
  direction: [0, -1, 0],
  right: [1, 0, 0],
  width: 2,
  height: 4,
  luminance: [10, 10, 10],
  range: 30,
}).light

// Simulate one recorded front-facing hit on the ground. The host, slot page,
// six capture passes, completion fences and publication are the normal engine path.
function hit() {
  const data = new Uint32Array(16384)
  const xyz = new Float32Array(data.buffer)
  data[0] = 1
  xyz.set([0.25, -3.2, -9.25], 8)
  data[11] = 1
  data[12] = 32767 << 16
  data[15] = 256
  return { width: 64, height: 64, channels: 4, data }
}

function observation() {
  const world = room.sphereWorld()
  return freezeFrame(
    {
      document: room.lit('windows'),
      world: { ...world, instances: world.instances.slice(0, 1) },
      camera: room.sphereCamera,
      size: [1920, 1080],
    },
    { time: 0 },
  )
}

for (const compute of [false, true]) {
  const language = compute ? 'WGSL' : 'GLSL'
  test(
    'P1 T03 split and missing shadow tiles never authorize indirect capture on ' + language,
    async () => {
      const device = createRecordingDevice({ compute })
      const session = radiance.session(device)
      const policy = radiance.policy({ gi: true, shadows: 1 })
      const f = observation()
      try {
        for (const count of [1, 4, 64]) {
          const lamps = Array.from({ length: count }, (_, i) => ({
            ...lamp,
            id: 'source.' + i,
            width: lamp.width / count,
            position: [lamp.position[0] - 1 + (2 * i + 1) / count, 3, 1] as const,
            candela: lamp.candela / count,
          }))
          for (const rows of [lamps, lamps.slice().reverse()]) {
            const result = await session.draw(f, policy, radiance.bindings([room.sun, ...rows]))
            await result.done
            const metrics = result.report.metrics
            assert.equal(metrics['render.shadow.lights.unavailable'], count - 1)
            assert.equal(metrics['lighting.capture.shadowMissing'], Number(count > 1))
            if (count > 1) assert.equal(metrics['lighting.admitted'], 0)
          }
        }
      } finally {
        session.dispose()
      }
    },
  )
  test('P1 G02/G03 publish, black out, unlink GI and restore on ' + language, async () => {
    const device = createRecordingDevice({
      compute,
      read: (_, r) => (r.width === 64 && r.height === 64 ? hit() : undefined),
    })
    const session = radiance.session(device)
    const policy = radiance.policy({ gi: true })
    const f = observation()
    const { controller } = session.projection
    const direct = radiance.policy()
    let seq = 0
    async function step(doc = policy, light = lamp) {
      const state = await session.draw(f, doc, radiance.bindings([room.sun, light]))
      await state.done
      await controller.residency(device).flush()
      await new Promise((resolve) => setTimeout(resolve, 0))
      controller.observe({
        timing: {
          submission: ++seq,
          frame: seq,
          gpu: 3,
          passes: [{ label: 'geometry.draw', begin: 0, end: 3, milliseconds: 3 }],
        },
      } as unknown as ViewReport)
      assert.deepEqual(state.report.renderSize, f.size)
      return state
    }
    try {
      const first = await step(direct)
      assert.equal(first.cache, undefined)
      const id = session.view!.plan.hash
      let lit = await step()
      assert.equal(lit.cache?.cells.length, 0)
      for (let i = 0; i < 26 && !lit.cache?.cells.length; ++i) lit = await step()
      assert(lit.selected)
      assert(lit.cache?.published)
      assert(lit.cache.cells.length > 0)
      const dark = await step(policy, { ...lamp, candela: 0 })
      assert.equal(dark.cache?.cells.length, 0)
      const unlinked = await step(direct)
      assert.equal(unlinked.cache, undefined)
      assert.equal(session.view!.plan.hash, id)
      assert(!session.view!.plan.passes.some((p) => p.pass.id === 'probes.face0'))
      const restored = await step(policy)
      assert(restored.cache)
      assert.equal(restored.cache.cells.length, 0)
      const diffuse = render.define(
        'diffuse',
        radiance.policy({ gi: true, history: false, reflection: false }),
      )
      assert(
        !diffuse.features.some((f) => f.id === lighting.history.id || f.id === lighting.reflection.id),
      )
      await step(diffuse)
      assert(!session.view!.plan.passes.some((p) => p.pass.id === 'lighting.filter0'))
    } finally {
      session.dispose()
    }
    await assert.rejects(session.draw(f, direct), /closed/)
  })
}

test('G02 replacing generation or origin revokes old slot correspondence before the next display', async () => {
  const device = createRecordingDevice()
  const session = radiance.session(device)
  const policy = radiance.policy({ gi: true })
  const f = observation()
  async function step(generation: number, originRevision: number) {
    const state = await session.draw(f, policy, { identity: { generation, originRevision } })
    await state.done
    await session.projection.controller.residency(device).flush()
    await new Promise((resolve)=>setTimeout(resolve,0))
    return state
  }
  try {
    for (const [generation, origin] of [
      [3, 2],
      [3, 4],
      [6, 4],
    ]) {
      const first = await step(generation, origin)
      assert.equal(first.selected, false)
      assert.equal(first.cache?.cells.length, 0)
      let current = first
      for (let tries = 0; tries < 5 && !current.selected; tries++)
        current = await step(generation, origin)
      assert(current.selected,JSON.stringify(current.cache?.virtual))
      assert.equal(current.stats.revision, first.stats.revision)
    }
    await assert.rejects(step(-1, 4), /nonnegative/)
  } finally {
    session.dispose()
  }
})

test('G02 the background allowance admits two half-millisecond jobs below the 14 ms boundary', () => {
  const budget = { timer: true, pending: 0, jobMs: 0.5 }
  assert.equal(lighting.allowance({ ...budget, mainMs: 14 }), 0)
  assert.equal(lighting.allowance({ ...budget, mainMs: 13 }), 2)
})
