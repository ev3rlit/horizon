// One authorized density page. Display and GI have distinct leases and selection lifetimes.
// Recording-device contract only. The synthetic submission tokens do not certify a displayed frame.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'
import * as lighting from '@everlight/rendering/lighting'
import * as device from '@everlight/rendering/device'

const program = representation.compile(
  {
    version: 1,
    subject: 'shared-density',
    offers: [
      { id: 'display', use: 'voxel.display@1', from: 'fog', options: { radiance: [1, 1, 1] } },
      { id: 'extinction', use: 'voxel.integrate@1', from: ['fog', 'ray'], options: { maxM: 2 } },
    ],
    demands: [
      { id: 'visible', requires: ['display', 'transfer'], maxLagTicks: 0 },
      { id: 'segment', requires: ['transmission'], maxLagTicks: 0 },
      { id: 'anchor', requires: ['surfaceHit', 'face'], maxLagTicks: 0 },
    ],
  },
  { fog: { provides: ['density'] }, ray: { provides: ['ray'] } },
  representation.standard,
)

function pin(grant: observation.Grant) {
  const result = observation.pin(
    {
      source: 'live',
      scope: 'shared',
      generation: 1,
      revision: 4,
      at: 2,
      committedThrough: 2,
      producerClock: 'simulation',
      originRevision: 1,
      frameOfReference: 'metres',
      values: {
        fog: { origin: [0, 0, 0], size: [1, 1, 2], cellM: 1, density: [Math.LN2, Math.LN2] },
        ray: { origin: [0.5, 0.5, 2], direction: [0, 0, -1] },
      },
    },
    grant,
  )
  assert(result.ok)
  return result.value
}
const fails = (code: string) => (error: unknown) =>
  (error as { data?: { code?: string } })?.data?.code === 'render.' + code

for (const compute of [true, false])
  test(
    'P0/P4/P5: two leases, one upload and one allocation, ' + (compute ? 'WGSL' : 'GLSL'),
    async () => {
      const target = device.createRecordingDevice({ compute })
      const grant = observation.authorize({
        id: 'shared-read',
        scope: 'shared',
        generation: 1,
        fields: ['fog', 'ray'],
        span: [0, 9],
      })
      const read = pin(grant)
      const bytes = compute ? 8 : 16
      const owner = representation.createBufferResidency(target, {
        device: 'device-1',
        bytes,
        uploadBytes: bytes,
      })
      const page = {
        id: 'fog-v1',
        output: 'fog',
        quality: 'density-f32',
        read,
        scope: read.scope,
        generation: read.generation,
        at: read.at,
        data: new Uint8Array(new Float32Array([Math.LN2, Math.LN2]).buffer),
      }
      const version = representation.version(read)
      const cost = { id: page.id, output: page.output, bytes, ready: true }
      const route = (offer: string) => ({ offer, version, pages: [cost] })
      const main = [{ id: 'camera', demand: 'visible', routes: [route('display')] }]
      const gi = ['left', 'right'].map((id) => ({
        id,
        demand: 'segment',
        routes: [route('extinction')],
      }))
      const budget = { deviceBytes: bytes, uploadBytes: 0, automatic: false }
      const memory = lighting.memoryBudget(128 * 2 ** 20)
      // Logical claims only. Use the same allocation identity across the two owners.
      const allocation = {}
      const freeOther = memory.claim({}, 128 * 2 ** 20 - bytes)
      assert(freeOther)
      const freeDisplay = memory.claim(allocation, owner.reservationSize(page.data.length))
      const freeGI = memory.claim(allocation, owner.reservationSize(page.data.length))
      assert(freeDisplay && freeGI)
      try {
        assert.equal(owner.reservationSize(8), bytes)
        assert.equal(memory.claim({}, 1), undefined)
        const first = await owner.reserve(page, grant)
        const second = await owner.reserve(page, grant)
        assert.notEqual(first, second)
        assert.equal(owner.stats().used, bytes)
        const proof = (lease: representation.ResidencyLease) =>
          representation.published(owner, read, new Map([[page.id, lease]]))
        const display = representation.open(program, proof(first))
        display.publish(read)
        const published = proof(second)
        const query = () => representation.query(program, read, gi, budget, published)
        assert.throws(query, fails('staleInput'))
        owner.begin(1)
        assert.equal(owner.advance(first), bytes)
        assert.equal(owner.advance(second), 0)
        assert.equal(owner.remaining(), 0)
        assert.throws(() => owner.charge(1), fails('executionBudget'))
        await owner.flush()
        assert.equal(owner.publish([first, second]), false)
        owner.begin(2)
        assert(owner.publish([first, second]))
        assert.equal(owner.stats().transferred, bytes)
        assert.equal(owner.buffers(first)[0], owner.buffers(second)[0])
        const cut = display.prepare(main, budget, { seq: 2, deviceGeneration: 1 }).selection
        assert(cut)
        const view = cut.value('camera')
        assert(view)
        assert.equal(display.previous('camera'), undefined)
        const sample = query()
        assert.equal(sample.decision.current?.cost.deviceBytes, bytes)
        for (const eye of gi) {
          const hit = sample.value(eye.id) as { transmission: number }
          assert(Math.abs(hit.transmission - 0.25) < 1e-6)
        }
        assert.equal(
          representation.plan(program, read, [{ ...gi[0], demand: 'anchor' }], budget).status,
          'unsatisfied',
        )
        const another = pin(grant)
        assert.throws(
          () => representation.query(program, another, gi, budget, published),
          fails('staleInput'),
        )
        another.release()
        const screenFence = owner.submit([first])
        const lightFence = owner.submit([second])
        owner.release(second)
        assert(!sample.valid())
        assert.throws(() => sample.value('left'), fails('staleInput'))
        // Host-free inspection returns a safe copy. Physical sharing was checked via buffers above.
        const stillVisible = cut.value('camera')
        assert.notEqual(stillVisible, view)
        assert.deepEqual(stillVisible, view)
        owner.complete(lightFence)
        freeGI()
        assert.equal(memory.stats().bytes, 128 * 2 ** 20)
        display.close()
        owner.release(first)
        assert.equal(owner.stats().retiring, 1)
        assert.equal(owner.stats().used, bytes)
        owner.complete(screenFence)
        freeDisplay()
        assert.equal(owner.stats().used, 0)
        assert.equal(memory.stats().bytes, 128 * 2 ** 20 - bytes)
        freeOther()
        assert.equal(memory.stats().bytes, 0)
      } finally {
        owner.lose()
        grant.revoke()
        read.release()
        target.dispose()
      }
    },
  )
