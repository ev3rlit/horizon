import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import * as lighting from '@everlight/rendering/lighting'
import { validatePolicy, validateVirtual } from '../../src/lighting/metrics'
import {
  surveyLighting,
  surveySession,
} from '../../../../examples/rendering/spatial-scan/hybrid-renderer'
import { views, playback } from '../../../../examples/rendering/spatial-scan/hybrid-observations'
import { dataOf } from '../../src/offline/frame'

const cold = { policy: 'direct', pipeline: 'direct', epoch: 1, submitted: 8, preparing: true }
const proof = {
  provider: 'lighting.surfaceDiffuse',
  receiverPass: 'lighting.observeSurface',
  resolvePass: 'lighting.ambient',
  passSubmit: 9,
  program: 'test-program',
  version: { scope: 'survey.fixture' },
  page: 'cut',
  sequence: 1,
}
const adopted = {
  policy: 'virtual',
  pipeline: 'virtual',
  plan: 'plan.1',
  epoch: 1,
  submitted: 9,
  virtual: { selection: 'cut.1' },
  proof,
  steps: [proof.receiverPass, proof.resolvePass],
}

test('P5 accepts a selected V plan with zero published cells and excludes preparing A from its count', () => {
  assert.deepEqual(validatePolicy([{ stats: cold }, { stats: adopted }], 'virtual'), {
    firstReady: 1,
    readyFrames: 1,
  })
  assert.equal(validatePolicy([{ stats: { policy: 'direct' } }], 'direct').firstReady, 0)
  assert.equal(
    validatePolicy([{ stats: cold }, { stats: { policy: 'hybrid' } }], 'hybrid').firstReady,
    1,
  )
})

test('P5 refuses a relabelled path, skipped pass, stale receipt, late fallback and an unsupported V', () => {
  const run = (stats: Partial<typeof adopted>) =>
    validatePolicy([{ stats: cold }, { stats: { ...adopted, ...stats } }], 'virtual')
  assert.throws(() => run({ pipeline: 'hybrid' }), /policy.pipeline/)
  assert.throws(() => run({ plan: '' }), /policy.plan/)
  assert.throws(() => run({ virtual: { selection: '' } }), /policy.selection/)
  assert.throws(() => run({ virtual: { selection: 'wrong-page.1' } }), /policy.selection.foreign/)
  assert.throws(() => run({ steps: [proof.resolvePass] }), /policy.attestation/)
  assert.throws(() => run({ proof: { ...proof, provider: 'lighting.diffuse' } }), /policy.attestation/)
  assert.throws(() => run({ proof: { ...proof, passSubmit: 7 } }), /policy.attestation/)
  assert.throws(() => run({ epoch: 2 }), /policy.receipt/)
  assert.throws(() => run({ submitted: cold.submitted }), /policy.receipt/)
  assert.throws(() => validatePolicy([{ stats: cold }], 'virtual'), /policy.incomplete/)
  assert.throws(
    () =>
      validatePolicy([{ stats: cold }, { stats: { ...adopted, unsupported: 'no texture' } }], 'virtual'),
    /policy.unsupported/,
  )
  assert.throws(
    () =>
      validatePolicy(
        [{ stats: cold }, { stats: adopted }, { stats: { ...cold, submitted: 10 } }],
        'virtual',
      ),
    /policy.fallback/,
  )
  assert.throws(() => validatePolicy([{ stats: cold }, { stats: adopted }], 'hybrid'), /policy.mismatch/)
})

test('P5 survey attaches observation targets only to V on both planners and all five original cuts', () => {
  const policies = surveyLighting()
  for (const compute of [false, true]) {
    const device = createRecordingDevice({ compute })
    try {
      for (const v of views) {
        const frame = playback(v)('cold')
        for (const [name, policy] of Object.entries(policies)) {
          const doc = lighting.compose(dataOf(frame).scene.document, policy)
          const plan = render.compile(doc, device.capabilities)
          const uses = (id: string) => plan.passes.some((p) => p.pass.id === id)
          assert.equal(uses('lighting.ambient'), true)
          for (const id of [
            'lighting.observeSurface',
            'lighting.collectReceivers',
            'lighting.readReceivers',
          ])
            assert.equal(uses(id), name === 'virtual')
          assert.equal(
            plan.modules.some((m) => m.id === 'lighting.surfaceDiffuse'),
            name === 'virtual',
          )
          assert.equal(
            plan.resources.some((r) => r.resource.id === 'lighting.receiver'),
            name === 'virtual',
          )
          assert.deepEqual(frame.size, v.size)
        }
      }
    } finally {
      device.dispose()
    }
  }
})

// Exercise the actual product transition code. The recording backend cannot prove lighting or fps.
for (const [index, v] of views.entries())
  test('P5 ' + v.id + ' opens cold, edits ' + v.field + ', undoes and switches policies', async () => {
    const device = createRecordingDevice({ compute: index % 2 === 0 })
    const [width, height] = v.size
    const session = surveySession({ width, height }, device, new URLSearchParams('measure=1'))
    const play = playback(v)
    const still = play('cold')
    try {
      const draw = async (policy: 'direct' | 'hybrid' | 'virtual', frame = still) => {
        const sent = await session.draw(frame, policy)
        await sent.done
        assert(!sent.stats.unsupported, sent.stats.unsupported)
        assert.equal(sent.stats.pipeline, sent.stats.policy)
        assert.equal(sent.receipt?.submission, sent.stats.submitted)
        for (const grid of Object.values(sent.grids)) assert.deepEqual(grid, v.size)
        return sent.stats
      }
      const first = await draw('virtual')
      assert.equal(first.policy, 'direct')
      assert.equal(first.preparing, true)
      let next = first
      const deadline = performance.now() + 30000
      while (
        (next.preparing || !('virtual' in next && next.virtual?.selection)) &&
        performance.now() < deadline
      ) {
        // Let the ordinary asynchronous pipeline linker and page transfers run between frames.
        await new Promise((resolve) => setTimeout(resolve, 40))
        next = await draw('virtual')
      }
      assert.equal(next.policy, 'virtual')
      validateVirtual(next)
      const edit = await draw('virtual', play('edit'))
      const undo = await draw('virtual', play('undo'))
      validateVirtual(edit)
      validateVirtual(undo)
      assert(edit.revision > next.revision && undo.revision > edit.revision)
      assert.equal(undo.rebuilds, 1)
      assert.equal((await draw('hybrid')).pipeline, 'hybrid')
      assert.equal((await draw('direct')).pipeline, 'direct')
      await assert.rejects(session.draw({ ...still, size: [960, 540] }, 'virtual'), /native FHD/)
    } finally {
      session.dispose()
    }
    assert.deepEqual(device.live, [])
  })
