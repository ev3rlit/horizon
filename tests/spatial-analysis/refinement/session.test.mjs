import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { evaluate } from 'everlight-engine/observation/analysis'
import { author, openAuthoring } from '../../../scripts/composable-learning/author.mjs'
import { calibration, feedback, geometryRows } from '../../../scripts/composable-learning/residual.mjs'
import { example, report } from './example.mjs'
import { sample, sketch, hypothesis, policy, finer, jointPolicy, conditioned } from './fixture.mjs'

const row = (s, id) => s.measured.rows.find((r) => r.id === id)
const limit = (from, max) => ({
  ...policy,
  checks: [{ id: from, from, unit: 'normalized', required: true, max }],
})
const read = (path) =>
  JSON.parse(
    readFileSync(new URL('../../../docs/features/spatial-analysis/' + path, import.meta.url), 'utf8'),
  )

test('the same relief can reject a coarse edit, admit a finer one and retain structure through calibration', async () => {
  const run = await example()
  const { base, coarse, fine, painted, masked, warnings } = run
  assert.equal(base.structure.status, 'pass')
  assert.equal(coarse.structure.status, 'pass')
  assert.equal(coarse.review.status, 'fail')
  assert.deepEqual(report(run).stages.coarse.unmet, ['drift.scale.height.macro'])
  assert.deepEqual(warnings, [])
  for (const output of [fine, painted, masked]) {
    assert.equal(output.review.status, 'pass')
    assert.equal(output.anchor, base.declaration.bundle.digest)
    assert.equal(row(output, 'geometry.pitch0').drift, 0)
    assert.equal(row(output, 'geometry.pitch0').candidate, 0.125)
    const step = row(output, 'step')
    assert.equal(step.kind, 'distance')
    assert.equal(
      step.change,
      output.measured.inputs['error.step'].value - base.measured.inputs['error.step'].value,
    )
    assert.ok(output.measured.inputs['change.step'].value < 0)
    assert.equal(output.measured.inputs['drift.step'].state, 'need')
    const micro = row(output, 'scale.height.micro')
    assert.ok(micro.delta < 0 && micro.distance < 0.00001)
    assert.equal(micro.change, micro.distance - row(base, micro.id).distance)
    assert.equal(row(output, 'heightRoughness').change, null)
    assert.equal(row(output, 'pbr.normalTV').drift, null)
    assert.equal(output.measured.inputs['drift.pbr.normalTV'].state, 'need')
  }
  for (const role of ['height', 'roughness', 'luminance'])
    for (const band of ['micro', 'meso', 'macro']) {
      const key = 'scale.' + role + '.' + band
      assert.equal(row(painted, key).state, 'ok')
      if (role === 'height') assert.deepEqual(row(painted, key), row(fine, key))
    }
  for (const key of [
    'heightRoughness',
    'roughnessSD',
    'pbr.roughnessContrast',
    'pbr.luminanceRoughness',
    'pbr.red',
    'pbr.green',
    'pbr.blue',
    'scale.luminance.micro',
    'scale.roughness.micro',
  ])
    assert.ok(row(painted, key).distance < row(fine, key).distance, key)
  // A marginal fit can worsen larger structures. A stricter relation requirement must still fail.
  assert.ok(row(painted, 'scale.roughness.macro').distance > row(fine, 'scale.roughness.macro').distance)
  assert.equal(evaluate(limit('error.pbr.tiltRoughness', 0.1), painted.measured.inputs).status, 'fail')
  assert.equal(evaluate(limit('error.heightRoughness', 0.1), base.measured.inputs).status, 'need')
  assert.equal(evaluate(jointPolicy, masked.measured.inputs).status, 'pass')
  assert.ok(row(masked, 'pbr.tiltRoughness').distance < 0.01)
  assert.ok(row(masked, 'pbr.normalTilt').distance > 0.1)
  const material = read('evidence-refinement/material.json')
  const published = read('evidence-refinement/synthetic.json')
  assert.equal(material.bundle.digest, published.stages.masked.digest)
  for (const metric of published.metrics) {
    const observed = row(masked, metric.id).candidate
    if (metric.masked == null) assert.equal(observed, null)
    else assert.ok(Number.isFinite(observed) && Math.abs(observed - metric.masked) < 1e-7, metric.id)
  }
  const output = JSON.stringify(material)
  assert.doesNotMatch(output, /independent-analytic-window|heightM|imageMask|measured|samples"/)
  // This independent consumer has only the serialized engine declaration. No fixture or analysis host.
  const result = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `
    import {readFileSync} from 'node:fs'
    import {restoreMaterialGraph,materialPrimitives,bakeMaterial,materialSpatialTile} from '@everlight/rendering/material'
    const {bundle,render}=JSON.parse(readFileSync(0,'utf8'))
    const {plan}=restoreMaterialGraph(bundle,{functions:materialPrimitives,environment:{'room@1':'1','finish@1':'1'}},bundle.digest).read()
    if (plan.steps.some(n=>n.reads.length)) throw Error('external input')
    const {roughness,color,normal}=materialSpatialTile(bakeMaterial(plan.surface,render),render.extentM,bundle.digest,'valid').samples
    const mean=(v)=>v.reduce((a,b)=>a+b,0)/v.length
    const tilt=Float64Array.from(roughness,(_,i)=>Math.atan2(Math.hypot(normal[3*i],normal[3*i+1]),normal[3*i+2]))
    console.log(JSON.stringify([mean(roughness),mean(color.filter((_,i)=>i%3===0)),mean(tilt)]))
  `,
    ],
    { input: output, encoding: 'utf8' },
  )
  for (const [i, key] of ['roughness', 'pbr.red', 'pbr.normalTilt'].entries())
    assert.ok(Math.abs(JSON.parse(result)[i] - row(masked, key).candidate) < 1e-7)
  // Reuse the editable field declarations and fixed calibration on a second seed.
  const { send } = await openAuthoring(sample(), { seed: 53, policy: jointPolicy })
  await send(hypothesis)
  const other = await send(sketch)
  const next = await send(conditioned(other.declaration.bundle.digest, run.fit))
  assert.equal(next.review.status, 'pass')
  assert.notEqual(next.declaration.bundle.digest, masked.declaration.bundle.digest)
  assert.ok(row(next, 'pbr.tiltRoughness').distance < 0.05)
})

test('only the confirmed skeleton and latest structurally valid surface can be used in a session', async () => {
  const { send } = await openAuthoring(sample(), { seed: 17, policy })
  const functions = await send(hypothesis)
  assert.deepEqual(Object.keys(functions.layers), ['displace@1', 'calibrate@1'])
  assert.equal((await send({ op: 'inspect', use: 'displace@1' })).inputs.amount, 'field/ratio')
  const base = await send(sketch)
  const lock = base.declaration.bundle.digest
  const edit = finer(lock)
  await assert.rejects(send({ ...edit, lock: 'wrong' }), /Recheck/)
  await assert.rejects(send({ ...edit, observations: {} }))
  await assert.rejects(send({ op: 'fit', digest: lock }), /last structurally/)
  const finish = {
    op: 'finish',
    coat: { compose: [], color: [0.2, 0.3, 0.1], roughness: 0.6, depthM: 0.01 },
    prediction: '상수 표면',
  }
  const before = await send(finish)
  const fit = { op: 'fit', digest: before.declaration.bundle.digest }
  assert.ok((await send(fit)).warnings.includes('roughness.constant'))
  const broken = finer(lock)
  broken.layers[0].displace.amplitudeM = 0.05
  const rejected = await send(broken)
  assert.equal(rejected.structure.status, 'fail')
  assert.equal(rejected.measured, undefined)
  await assert.rejects(send(fit), /last structurally/)
  const fixed = await send(edit)
  assert.equal(fixed.review.status, 'pass')
  const { op, ...idea } = hypothesis
  assert.equal(op, 'hypothesis')
  const offline = await author('refine', {
    source: sample(),
    reference: await author('observe', sample()),
    proposal: { idea, seed: 17, shape: sketch.shape },
    coat: edit.coat,
    layers: edit.layers,
    lock,
    policy,
  })
  assert.deepEqual(offline.declaration, fixed.declaration)
  assert.deepEqual(offline.measured, fixed.measured)
  assert.deepEqual(offline.review, fixed.review)
  await assert.rejects(send(fit), /last structurally/)
  await send(hypothesis)
  await assert.rejects(send(edit), /Confirm/)
  await assert.rejects(send({ ...fit, digest: fixed.declaration.bundle.digest }), /last structurally/)
})

test('estimated and partial evidence cannot pass preservation or generate calibration curves', async () => {
  const input = sample()
  const conditions = [
    [{ evidence: { height: 'estimated' } }, 'estimated'],
    [{ coverage: new Array(128 * 128).fill(0.5) }, 'coverage'],
    [{ validity: { height: [1, 0] } }, 'incomplete'],
  ]
  for (const [patch, reason] of conditions)
    assert.deepEqual(await author('observe', { ...input, ...patch }), { state: 'need', reason })
  const target = await author('observe', input)
  for (const [patch, reason] of [
    [{ origin: [1, 0] }, 'alignment'],
    [{ datum: 'other' }, 'heightDatum'],
  ])
    assert.deepEqual(await feedback({ ...input, ...patch }, input, policy, target, target), {
      state: 'need',
      reason,
    })
  const partial = { ...input, evidence: { roughness: 'estimated' }, validity: { luminance: [0] } }
  assert.equal(calibration(partial, input).state, 'need')
  assert.equal(
    calibration({ ...input, evidence: { roughness: 'estimated' } }, input).reason,
    'estimated',
  )
  const m = await feedback(partial, input, policy, target, target)
  for (const k of [
    'roughnessSD',
    'luminance',
    'heightRoughness',
    'pbr.roughnessContrast',
    'pbr.luminanceRoughness',
    'pbr.red',
    'scale.roughness.micro',
    'scale.luminance.meso',
  ]) {
    assert.equal(m.inputs['error.' + k].state, 'need', k)
    assert.equal(evaluate(limit('error.' + k, 1), m.inputs).status, 'need', k)
  }
  assert.equal(m.inputs['error.scale.height.micro'].state, 'ok')
})

test('matching the stored two-axis period does not prove the correct shift gain', () => {
  const base = 'evidence-structure/results/s04/'
  const ref = read(base + 'target.json').target.structure
  const got = read(base + '3.json').evaluation.observation.structure
  const rows = geometryRows(ref, got)
  for (const id of ['geometry.pitch0', 'geometry.pitch1'])
    assert.equal(rows.find((x) => x.id === id).distance, 0)
  const gain = rows.find((x) => x.id === 'geometry.rows')
  assert.ok(gain.delta > 0.3148 && gain.delta < 0.3149)
  const from = 'error.geometry.rows'
  assert.equal(
    evaluate(limit(from, 0.1), {
      [from]: { state: 'ok', unit: gain.unit, role: gain.id, value: gain.distance },
    }).status,
    'fail',
  )
})
