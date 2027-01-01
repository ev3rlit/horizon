// Only aggregate structural evidence may leave the evaluator before a skeleton passes.
import { z } from 'zod'
import { assemble, discover, finish, skeleton } from '../../../scripts/composable-learning/material.mjs'
import { checkStructure } from '../../../scripts/composable-learning/structure.mjs'
export const wire = (reply) =>
  JSON.stringify(reply, (_, v) => (typeof v === 'number' ? Number(v.toPrecision(6)) : v))
const note = z.string().trim().min(6).max(600)
const actionSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('open') }),
  z.strictObject({ op: z.literal('hypothesis'), hypothesis: note, alternative: note, falsifier: note }),
  z.strictObject({
    op: z.literal('inspect'),
    uses: z
      .array(z.enum(Object.keys(discover())))
      .min(1)
      .max(10),
  }),
  z.strictObject({ op: z.literal('sketch'), reason: note, prediction: note, shape: skeleton }),
  z.strictObject({ op: z.literal('finish'), reason: note, prediction: note, coat: finish }),
  z.strictObject({ op: z.literal('close'), decision: z.enum(['keep', 'reject']), note }),
])
export const guide = {
  goal: 'Reconstruct structure from measurements. No material labels, images or recipes. Propose an explanation, an alternative and a discriminating observation, then choose functions and their wiring yourself.',
  convention:
    '128 x 128 valid window. Samples x right, y down. Authoring coordinates use metres, origin at centre, +X right, +Y up. normalDeg is the direction of the strongest gradient in SAMPLE axes modulo 180, perpendicular to any lines. anisotropy 0..1. skewness <0 suggests low outliers. All spatial distances are metres unless cells.',
  axes: 'For each gradient axis, share = fraction of squared forward slope. lines = its fraction of total energy coherent across the entire perpendicular span. peak = largest absolute mean forward slope in units of global RMS slope. r = Pearson at offsets in cells. pitch needs a local peak and evidence near twice that lag. null is inconclusive. shift.rows is the gain in correlation at one Y pitch when also moving by half an X pitch, columns vice versa.',
  procedure:
    '1. Submit {op:"hypothesis",hypothesis,alternative,falsifier} before discovery. 2. Inspect and compose a relief graph. 3. Only if it passes, add appearance and freeze. After a failed first graph, one more sketch is allowed. After two failed sketches reject the last one. Finish with {op:"close",decision:"keep" or "reject",note}. Notes must be 6..600 characters.',
}
export const guideIR = {
  functions: discover(),
  inspect:
    '{op:"inspect",uses:["name@1",...]} up to 10 per request. exampleOptions illustrate values, supply all required keys. Optional at reads a point. Ratios are unitless fields. Angles in radians. Coordinate transforms scale, then rotate, then offset. A periodic field may round its repeat count to whole cycles in the window.',
  sketch:
    '{op:"sketch",reason,prediction,shape:{compose:[{use:"name@1",options:{as:"uniqueName",...}}],relief:{ref:"name",port:"value"}}}. Use 1..16 connected native calls in dependency order. Link outputs as {ref:"name",port:"portName"}. Do not set seed. The name base is reserved. Relief must be a ratio field, nominal 0..1. Neutral surface is attached automatically. Edits replace the whole sketch.',
  finish:
    '{op:"finish",reason,prediction,coat:{compose:[],color:[r,g,b],roughness:0.5,depthM:0.01}}. Up to 8 additional native calls may reference the locked sketch. color can reference a linear color port, roughness a ratio port. RGB and roughness in [0,1]. depthM (0..1] multiplies relief. The existing relief cannot change.',
  controls:
    'Inspect supports typed ports. For noise, basis simplex/gradient/value, octaves 1..16, gain 0..1. blend mode alpha mixes clamped fields by opacity. transform.scale multiplies coordinates. stripes.angle specifies the normal in XY, share is the width fraction. brickPattern.shift is a fraction of width per row.',
}
const requireState = (condition) => {
  if (!condition) throw Error('Action not allowed at this stage')
}
export function transition(history, raw) {
  const action = actionSchema.parse(raw)
  const events = history.filter((e) => !['inspect', 'invalid'].includes(e.event))
  const last = events.at(-1)
  const count = events.filter((e) => e.event === 'reserve').length
  const slots = events.filter((e) => e.event === 'deliver')
  requireState(events[0]?.event === 'start' && count === slots.length && count <= 4)
  const passed = last.status === 'pass'
  switch (action.op) {
    case 'open':
      requireState(last.event === 'start')
      break
    case 'hypothesis':
      requireState(
        last.event === 'deliver' && last.stage === 'open' && action.hypothesis !== action.alternative,
      )
      return { action, reply: guideIR }
    case 'inspect':
      requireState(events.some((e) => e.event === 'hypothesis') && last.event !== 'close')
      return { action, reply: action.uses.map(discover) }
    case 'sketch':
      requireState(last.event === 'hypothesis' || (last.stage === 'sketch' && count === 2 && !passed))
      break
    case 'finish':
      requireState(last.stage === 'sketch' && passed)
      break
    case 'close':
      requireState(
        last.event === 'deliver' &&
          (last.stage === 'finish' || (last.stage === 'sketch' && !passed && count === 3)),
      )
      requireState(action.decision === 'reject' || (passed && last.stage === 'finish'))
      return { action, reply: { status: 'closed', decision: action.decision } }
  }
  requireState(count < 4)
  const shape =
    action.op === 'finish'
      ? events.find((e) => e.event === 'reserve' && e.seq === last.seq).action.shape
      : action.shape
  if (shape) assemble(shape, action.coat, 401) // Type and closure check only. No bake occurs before reservation.
  return { action, seq: count + 1, shape, coat: action.coat }
}
export function feedback(stage, seq, ref, proposal) {
  const gate = checkStructure(ref.structure, proposal.structure)
  const show = stage === 'finish' || (stage === 'sketch' && gate.status === 'pass')
  return {
    seq,
    stage,
    gate,
    ...(stage === 'open' && { guide, reference: ref.structure }),
    candidate: proposal.structure,
    ...(show && { appearance: { target: ref.appearance, current: proposal.appearance } }),
    next:
      stage === 'open'
        ? 'hypothesis'
        : stage === 'finish'
          ? 'close'
          : show
            ? 'finish'
            : seq === 2
              ? 'sketch'
              : 'reject',
  }
}
