// Local authoring tools. Only 2D aggregate observations, typed declarations and checks cross the boundary.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import {
  bakeMaterial,
  materialSpatialTile,
  materialPrimitives,
  restoreMaterialGraph,
} from '@everlight/rendering/material'
import { assemble, discover, skeleton, finish } from './material.mjs'
import { observeStructure, checkStructure } from './structure.mjs'
import { review } from './review.mjs'
import { feedback, calibration } from './residual.mjs'
import { unavailable } from './pbr.mjs'
import { assembleLayers, inspectLayer, inspectCondition, layers } from './layers.mjs'
import { observationSchema, observeConditions } from './conditions.mjs'
import { isDeepStrictEqual } from 'node:util'
import { evaluate } from 'everlight-engine/observation/analysis'

const evidence = z.string().trim().min(1)
const idea = z.strictObject({ hypothesis: evidence, alternative: evidence, falsifier: evidence })
const seedValue = z.int().min(0).max(999900)
const proposal = z.strictObject({ idea, shape: skeleton, seed: seedValue })
const ratio = z.number().min(0).max(1)
const axis = z.strictObject({
  axis: evidence,
  stepM: z.number().positive(),
  lines: ratio,
  share: ratio,
  peak: z.number().nonnegative(),
  r: z.array(z.number().min(-1).max(1)).length(6),
  pitch: z
    .strictObject({
      cells: z.int().positive(),
      m: z.number().positive(),
      r: z.number(),
      prominence: z.number(),
    })
    .nullable(),
  peaks: z.array(z.json()).max(4),
})
const summary = z.strictObject({
  state: z.literal('ok'),
  shape: z.tuple([z.int().min(88).max(512), z.int().min(88).max(512)]),
  axes: z.tuple([axis, axis]),
  skewness: z.number(),
  kurtosis: z.number(),
  anisotropy: ratio,
  normalDeg: z.number().nullable(),
  offsets: z.tuple([1, 2, 4, 8, 16, 32].map((x) => z.literal(x))),
  shift: z.strictObject({ rows: z.number(), columns: z.number() }).nullable(),
})
const target = summary.refine(
  (t) =>
    t.axes.every((x, d) => x.axis === ['x', 'y'][d]) &&
    (!t.anisotropy || t.normalDeg !== null || t.anisotropy <= 1e-12) &&
    !!t.shift === t.axes.every((x) => x.pitch !== null),
  'Incomplete coordinate or direction evidence',
)

export async function author(op, input = {}) {
  if (op === 'list') return discover()
  if (op === 'layers') return inspectLayer()
  if (op === 'conditions')
    return { functions: inspectCondition(), observation: z.toJSONSchema(observationSchema) }
  if (op === 'inspect') {
    const use = evidence.parse(input.use)
    if (Object.hasOwn(inspectCondition(), use)) return inspectCondition(use)
    return Object.hasOwn(discover(), use) ? discover(use) : inspectLayer(use)
  }
  if (op === 'observe') {
    const { width, height } = input.samples
    if (![width, height].every((n) => Number.isInteger(n) && n >= 88 && n <= 512))
      return { state: 'need', reason: 'window' }
    const reason = unavailable(input, 'height')
    return reason ? { state: 'need', reason } : observeStructure(input)
  }
  if (op === 'review') {
    if (input.reference?.state !== 'ok' || input.candidate?.state !== 'ok')
      return { status: 'need', reason: 'structure' }
    return review(
      target.parse(input.reference),
      target.parse(input.candidate),
      input.policy,
      input.observations,
    )
  }
  if (!['sketch', 'finish', 'refine'].includes(op))
    throw Error('Expected list, layers, conditions, inspect, observe, sketch, refine, finish or review')
  const ref = target.parse(input.reference)
  if (input.source && !isDeepStrictEqual(await author('observe', input.source), ref))
    throw Error('Reference evidence does not match the supplied window')
  const { shape, idea, seed } = proposal.parse(input.proposal)
  if (idea.hypothesis === idea.alternative) throw Error('Supply an alternative explanation')
  const run = renderer(ref, input.source, input.policy, await prepare(input.source, input.observation))
  const plain = assemble(shape, null, seed)
  if (op === 'sketch') return (await run(plain)).result
  if (input.lock !== plain.digest) throw Error('Recheck the edited relief before finishing')
  const { result: base } = await run(plain)
  if (base.structure.status !== 'pass') return { structure: base.structure, reason: 'unconfirmedRelief' }
  const bundle = build(shape, op, input.coat, input.layers, seed)
  const { result } = await run(bundle, base)
  return { ...result, review: review(ref, result.observed, input.policy, result.measured?.inputs) }
}

function build(shape, op, coat, edits, seed) {
  if (op === 'refine') return assembleLayers(shape, finish.parse(coat), layers.parse(edits), seed)
  if (edits !== undefined) throw Error('Use refine for additional surface layers')
  return assemble(shape, finish.parse(coat), seed)
}

async function prepare(source, observation) {
  if (observation === undefined) return
  if (!source) throw Error('Conditional observation requires the reference window')
  const options = observationSchema.parse(observation)
  return { options, reference: await observeConditions(source, options) }
}
function renderer(ref, source, policy, probes) {
  const [width, height] = ref.shape
  const extentM = source?.samples.extentM ?? ref.axes.map((x, i) => x.stepM * ref.shape[i])
  const render = { width, height, extentM }
  return async function run(bundle, anchor) {
    const host = { functions: materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
    const { plan } = restoreMaterialGraph(bundle, host, bundle.digest).read()
    const surface = materialSpatialTile(
      bakeMaterial(plan.surface, render),
      extentM,
      bundle.digest,
      'valid',
    )
    const observed = await observeStructure(surface)
    const structure = checkStructure(ref, observed)
    const measured =
      source && structure.status === 'pass'
        ? await feedback(source, surface, policy, ref, observed, anchor?.measured, probes)
        : undefined
    const result = {
      observed,
      structure,
      ...(measured && { measured }),
      declaration: { bundle, render },
      ...(anchor && { anchor: anchor.declaration.bundle.digest }),
    }
    return { result, surface }
  }
}

// Bind the source, seed and preservation policy on the host. A producer only receives
// the returned aggregates and sends typed actions. The host still owns its trial budget.
const action = z.discriminatedUnion('op', [
  idea.extend({ op: z.literal('hypothesis') }),
  z.strictObject({ op: z.literal('inspect'), use: evidence }),
  z.strictObject({ op: z.literal('sketch'), shape: skeleton, prediction: evidence }),
  z.strictObject({ op: z.literal('finish'), coat: finish, prediction: evidence }),
  z.strictObject({
    op: z.literal('refine'),
    lock: evidence,
    coat: finish,
    layers,
    prediction: evidence,
  }),
  z.strictObject({ op: z.literal('fit'), digest: evidence }),
])
export async function openAuthoring(source, settings) {
  const { seed, policy, observation } = structuredClone(settings)
  seedValue.parse(seed)
  if (policy != null) evaluate(policy, {})
  const window = structuredClone(source)
  const observed = await author('observe', window)
  if (observed.state !== 'ok') return observed
  const ref = target.parse(observed)
  const probes = await prepare(window, observation)
  const run = renderer(ref, window, policy, probes)
  let busy = false,
    idea,
    locked,
    latest
  async function send(message) {
    if (busy) throw Error('Wait for the previous observation')
    const step = action.parse(message)
    if (step.op === 'hypothesis') {
      if (step.hypothesis === step.alternative) throw Error('Supply an alternative explanation')
      idea = step
      locked = latest = undefined
      return { functions: discover(), layers: inspectLayer(), conditions: inspectCondition() }
    }
    if (!idea) throw Error('Explain the observation before selecting functions')
    if (step.op === 'inspect') return author('inspect', step)
    if (step.op === 'fit') {
      if (!latest || step.digest !== latest.result.declaration.bundle.digest)
        throw Error('Expected the last structurally confirmed surface')
      return calibration(window, latest.surface)
    }
    busy = true
    try {
      if (step.op === 'sketch') {
        locked = latest = undefined
        const { result: candidate } = await run(assemble(step.shape, null, seed))
        if (candidate.structure.status === 'pass') locked = { shape: step.shape, result: candidate }
        return structuredClone({
          ...candidate,
          idea,
          prediction: step.prediction,
          ...(locked && { policy }),
        })
      }
      if (!locked) throw Error('Confirm the relief before finishing')
      if (step.op === 'refine' && step.lock !== locked.result.declaration.bundle.digest)
        throw Error('Recheck the edited relief before refining')
      const bundle = build(locked.shape, step.op, step.coat, step.layers, seed)
      latest = undefined
      const candidate = await run(bundle, locked.result)
      const { result } = candidate
      if (result.measured?.state === 'ok' && result.structure.status === 'pass') latest = candidate
      return structuredClone({
        ...result,
        idea,
        prediction: step.prediction,
        review: review(ref, result.observed, policy, result.measured?.inputs),
      })
    } finally {
      busy = false
    }
  }
  return {
    state: 'ok',
    reference: structuredClone(ref),
    ...(probes && { observation: structuredClone(probes) }),
    send,
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const op = process.argv[2]
  const input =
    op === 'list' || op === 'layers' || op === 'conditions'
      ? {}
      : op === 'inspect'
        ? { use: process.argv[3] }
        : JSON.parse(readFileSync(0, 'utf8'))
  console.log(JSON.stringify(await author(op, input)))
}
