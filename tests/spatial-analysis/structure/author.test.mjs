import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { author, openAuthoring } from '../../../scripts/composable-learning/author.mjs'
import { assemble } from '../../../scripts/composable-learning/material.mjs'
import { details, residuals } from '../../../scripts/composable-learning/detail.mjs'
import { observe as historical, distance } from '../dev04/observe.mjs'
import { bake } from '../dev04/surface.mjs'

const shape = {
  compose: [{ use: 'stripes@1', options: { as: 'bands', sizeM: 0.125, angle: 0, share: 0.125 } }],
  relief: { ref: 'bands', port: 'mask' },
}
const proposal = {
  idea: {
    hypothesis: 'one parallel family',
    alternative: 'crossed grid',
    falsifier: 'a second large edge',
  },
  seed: 17,
  shape,
}
const coat = { compose: [], color: [0.1, 0.2, 0.3], roughness: 0.6, depthM: 0.02 }
const policy = {
  schema: 'spatial-evaluation',
  version: 1,
  checks: [{ id: 'range', from: 'step', unit: 'm', max: 0.001, required: true }],
}
const observe = async () => {
  const { surface } = bake({
    bundle: assemble(shape, null, 17),
    render: { width: 128, height: 128, extentM: [1, 1] },
  })
  return author('observe', surface)
}
test('An agent cannot switch the host window, seed or policy, and a new idea unlocks no old relief', async () => {
  const { surface } = bake({
    bundle: assemble(shape, null, 17),
    render: { width: 128, height: 128, extentM: [1, 1] },
  })
  const rule = {
    ...policy,
    checks: [{ id: 'range', from: 'error.step', unit: 'm', max: 1e-7, required: true }],
  }
  const session = await openAuthoring(surface, { seed: 17, policy: rule })
  assert.equal(session.state, 'ok')
  assert.ok(!JSON.stringify(session.reference).includes(surface.commit))
  session.reference.axes[0].pitch.cells = 11
  surface.samples.heightM.fill(0)
  rule.checks[0].max = 1
  const { send } = session
  const inspect = { op: 'inspect', use: 'stripes@1' }
  const finish = { op: 'finish', coat, prediction: 'preserve the pitch' }
  const idea = { op: 'hypothesis', ...proposal.idea }
  await assert.rejects(send(inspect), /Explain/)
  await assert.rejects(send({ ...idea, alternative: idea.hypothesis }), /alternative/)
  assert.equal(Object.keys((await send(idea)).functions).length, 22)
  assert.equal((await send(inspect)).outputs.mask, 'field/ratio')
  await assert.rejects(send(finish), /Confirm/)
  const sketch = { op: 'sketch', prediction: 'repeat every 16 cells', shape }
  const pending = send(sketch)
  await assert.rejects(send(idea), /Wait/)
  const plain = await pending
  assert.equal(plain.structure.status, 'pass')
  assert.equal(plain.policy.checks[0].max, 1e-7)
  plain.policy.checks[0].max = 1
  plain.declaration.render.extentM[0] = 14
  await assert.rejects(send({ ...finish, policy: rule }))
  const changed = await send(finish)
  assert.equal(changed.review.structure.status, 'pass')
  assert.equal(changed.review.status, 'fail')
  const matched = await send({ ...finish, coat: { ...coat, depthM: 0.01 } })
  assert.equal(matched.review.status, 'pass')
  assert.equal(matched.observed.axes[0].pitch.cells, 16)
  assert.equal(matched.declaration.render.extentM[0], 1)
  await send({ ...idea, hypothesis: 'second explanation' })
  await assert.rejects(send(finish), /Confirm/)
  assert.equal((await openAuthoring(surface, { seed: 17 })).state, 'need')
})
test('The protection policy retains the five published errors including the full lag curve', async () => {
  const sample = (phi) => ({
    commit: 'synthetic-' + phi,
    boundary: 'valid',
    datum: 'neutral',
    colorEncoding: 'linear',
    samples: {
      width: 128,
      height: 128,
      extentM: [1.1, 0.9],
      color: new Float32Array(3 * 128 * 128).fill(0.2),
      roughness: new Float32Array(128 * 128).fill(0.65),
      heightM: Float32Array.from({ length: 128 * 128 }, (_, k) => {
        const x = k % 128,
          y = Math.floor(k / 128)
        return 0.005 * (Math.sin(x * (0.2 + phi)) + Math.cos(y * 0.1 + phi * x) - phi)
      }),
    },
  })
  const keys = ['step', 'size', 'axis', 'pitch', 'area']
  const checks = keys.map((id) => ({
    id,
    from: 'error.' + id,
    max: 1,
    required: true,
    unit: ['step', 'size'].includes(id) ? 'm' : 'normalized',
  }))
  const policy = { schema: 'spatial-evaluation', version: 1, checks }
  const ref = sample(0),
    current = sample(0.079)
  const [r, c, m] = await Promise.all([
    historical(ref, keys),
    historical(current, keys),
    details(ref, current, policy),
  ])
  const stored = residuals(r.signals, c.signals)
  for (const { id, from, unit } of checks) {
    const expected = distance(id, r.signals[id], c.signals[id]).error
    assert.ok(expected > 0, id)
    for (const x of [stored[from], m.inputs[from]]) {
      assert.equal(x.unit, unit)
      assert.ok(Math.abs(x.value - expected) < 1e-10, id + ' ' + JSON.stringify(x))
    }
  }
  assert.equal(residuals({ axis: [] }, {})['error.axis'].state, 'need')
  assert.equal(
    (await details(ref, { ...current, datum: 'other' }, policy)).inputs['error.area'].state,
    'need',
  )
  assert.equal((await details(ref, sample(0))).inputs['error.pitch'], undefined)
  assert.equal((await details(ref, { ...current, boundary: 'wrap' }, policy)).state, 'need')
})
test('Reusable commands observe, compose, lock relief and separate preservation from a passed structure', async () => {
  const reference = await observe()
  assert.equal(reference.state, 'ok')
  const sketch = await author('sketch', { reference, proposal })
  assert.equal(sketch.structure.status, 'pass')
  const lock = sketch.declaration.bundle.digest
  const final = await author('finish', { reference, proposal, coat, lock })
  assert.equal(final.structure.status, 'pass')
  assert.equal(final.review.status, 'need')
  assert.equal(final.review.protection.reason, 'requiredChecks')
  const body = final.declaration.bundle.graph.source.program.compose[1].options.body
  assert.deepEqual(body.compose[0].use, 'stripes@1')
  assert.equal(body.compose.at(-1).options.depthM, 0.02)
  await assert.rejects(
    author('finish', { reference, proposal: { ...proposal, seed: 99 }, coat, lock }),
    /Recheck/,
  )
  const rotated = structuredClone(proposal)
  rotated.shape.compose[0].options.angle = Math.PI / 2
  const blocked = await author('finish', {
    reference,
    proposal: rotated,
    coat,
    lock: assemble(rotated.shape, null, rotated.seed).digest,
  })
  assert.equal(blocked.structure.status, 'fail')
  assert.equal(blocked.declaration, undefined)
  const review = (step, p = policy) =>
    author('review', { reference, candidate: final.observed, policy: p, observations: { step } })
  assert.equal((await review({ unit: 'm', value: 0.0004 })).status, 'pass')
  assert.equal((await review({ unit: 'm', value: 0.0012 })).status, 'fail')
  assert.equal((await review({ unit: 'm', interval: [0.0004, 0.002] })).status, 'need')
  assert.equal((await review({ unit: 'm', state: 'partial', value: 0 })).status, 'need')
  assert.equal(
    (
      await review(
        { unit: 'm', value: 0 },
        { ...policy, checks: [{ ...policy.checks[0], required: false }] },
      )
    ).status,
    'need',
  )
  await assert.rejects(review({ unit: 'mm', value: 0.1 }))
  const inv = await author('review', {
    reference,
    candidate: { state: 'need', reason: 'missingChannel' },
    policy,
    observations: { step: { unit: 'm', value: 0 } },
  })
  assert.equal(inv.status, 'need')
})
test('The installed host queries typed operators and reads an unlabelled grid from stdin', () => {
  const call = (args, input) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'scripts/composable-learning/author.mjs', ...args],
        { input: input && JSON.stringify(input), encoding: 'utf8' },
      ),
    )
  assert.equal(Object.keys(call(['list'])).length, 22)
  assert.equal(call(['inspect', 'cells@1']).outputs.edge, 'field/ratio')
  const r = call(['observe'], {
    samples: {
      width: 128,
      height: 128,
      heightM: Array.from({ length: 128 ** 2 }, (_, i) => Number(i % 16 > 2)),
      extentM: [1, 1],
    },
    commit: 'fixture',
    boundary: 'valid',
    datum: 'neutral',
  })
  assert.equal(r.axes[0].pitch.cells, 16)
  assert.equal(r.axes[1].pitch, null)
  assert.equal('commit' in r, false)
  assert.equal('samples' in r, false)
})

test('A candidate cannot self-report its appearance or attach measurements from another window', async () => {
  const { surface: source } = bake({
    bundle: assemble(shape, null, 17),
    render: { width: 128, height: 128, extentM: [1, 1] },
  })
  const reference = await author('observe', source)
  const sketch = await author('sketch', { source, reference, proposal })
  const x = sketch.measured.inputs
  assert.ok(x['reference.diameter50'].value > 0)
  assert.equal(x['reference.range'].value, x['candidate.range'].value)
  assert.equal(x['reference.luminance'].state, 'ok')
  assert.equal(x['reference.heightRoughness'].state, 'need')
  const checks = ['range', 'luminance', 'diameter50'].map((f) => ({
    id: f,
    from: 'candidate.' + f,
    reference: 'reference.' + f,
    distance: 'absolute@1',
    unit: x['reference.' + f].unit,
    max: 0.00001,
    required: true,
  }))
  const input = {
    source,
    reference,
    proposal,
    coat,
    policy: { ...policy, checks },
    lock: sketch.declaration.bundle.digest,
  }
  const final = await author('finish', { ...input, observations: x })
  assert.equal(final.structure.status, 'pass')
  assert.equal(final.review.status, 'fail')
  assert.deepEqual(
    final.review.protection.checks.map((c) => c.status),
    ['fail', 'fail', 'pass'],
  )
  const missing = await author('finish', { ...input, source: undefined, observations: x })
  assert.equal(missing.review.status, 'need')
  const alternate = structuredClone(reference)
  alternate.axes[0].stepM *= 2
  await assert.rejects(author('sketch', { reference: alternate, proposal, source }), /does not match/)
  const wrong = structuredClone(proposal)
  wrong.shape.compose[0].options.angle = Math.PI / 2
  const blocked = await author('sketch', { reference, source, proposal: wrong })
  assert.equal(blocked.structure.status, 'fail')
  assert.ok(!('measured' in blocked))
})
