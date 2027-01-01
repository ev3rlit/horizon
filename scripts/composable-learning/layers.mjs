// A layer is a declaration of fields and optional surface operations. Every operation
// lowers to a versioned engine call. Structural acceptance still belongs to the reviewer.
import { z } from 'zod'
import {
  materialPalette,
  materialPrimitives,
  materialRef,
  packMaterialGraph,
  restoreMaterialGraph,
} from '@everlight/rendering/material'
import { assemble, discover, finish } from './material.mjs'

const settings = (use) => materialPrimitives[use].schema.omit({ as: true, from: true })
const displacement = settings('displace@1')
const displace = displacement.extend({
  amount: materialRef,
  amplitudeM: displacement.shape.amplitudeM.positive(),
  // A zero gain discards the whole previously confirmed relief.
  gain: displacement.shape.gain.unwrap().positive().optional(),
})
const calibrate = settings('calibrate@1')
const operations = { 'displace@1': displace, 'calibrate@1': calibrate }
const fieldUses = ['contourDistance@1', 'edgeBand@1']
const fineSlope = settings('fineSlope@1')
const scaleSlope = settings('scaleSlope@1')
const { as: _as, from: _from, ...channels } = materialPrimitives['respond@1'].schema.shape
const respond = z
  .strictObject(channels)
  .refine((o) => o.color !== undefined || o.roughness !== undefined, 'Expected color or roughness')
const surfaceUses = { 'scaleSlope@1': scaleSlope, 'fineSlope@1': fineSlope, 'respond@1': respond }
const conditions = [...fieldUses, ...Object.keys(surfaceUses)]
const fieldCall = finish.shape.compose.element.extend({
  use: z.enum([...Object.keys(discover()), ...fieldUses]),
})

export function inspectCondition(use) {
  if (!use) return Object.fromEntries(conditions.map((k) => [k, materialPalette[k].label]))
  if (!conditions.includes(use)) throw Error('Unsupported condition function')
  const { description, defaults, inputs } = materialPalette[use]
  const surface = Object.hasOwn(surfaceUses, use)
  const schema = surface ? surfaceUses[use] : materialPrimitives[use].schema
  const exampleOptions = structuredClone(defaults)
  const ports = { ...inputs }
  if (surface) {
    delete exampleOptions.from
    delete ports.from
  }
  const types = (values) =>
    Object.fromEntries(
      Object.entries(values).map(([k, p]) => [k, p.unit ? p.kind + '/' + p.unit : p.kind]),
    )
  return {
    use,
    description,
    property: surface ? use.split('@')[0] : 'compose',
    exampleOptions,
    inputs: types(ports),
    outputs: types(materialPrimitives[use].outputs),
    options: z.toJSONSchema(schema),
  }
}
const layer = z
  .strictObject({
    compose: z.array(fieldCall).max(8),
    displace: displace.optional(),
    scaleSlope: scaleSlope.optional(),
    fineSlope: fineSlope.optional(),
    calibrate: calibrate.optional(),
    respond: respond.optional(),
  })
  .refine(
    (l) => l.compose.length > 0 || l.displace || l.scaleSlope || l.fineSlope || l.calibrate || l.respond,
    'Empty layer',
  )
export const layers = z.array(layer).max(8)
const host = {
  functions: Object.fromEntries(
    [...Object.keys(discover()), 'surface@1', ...Object.keys(operations), ...conditions].map((use) => [
      use,
      materialPrimitives[use],
    ]),
  ),
  environment: { 'room@1': '1', 'finish@1': '1' },
}

/** Show the surface functions that can follow the implicit base. The host supplies the chain. */
export function inspectLayer(use) {
  if (use === undefined)
    return Object.fromEntries(Object.keys(operations).map((k) => [k, materialPalette[k].label]))
  if (!Object.hasOwn(operations, use)) throw Error('Unsupported layer function')
  const { description, defaults } = materialPalette[use]
  const options = structuredClone(defaults)
  delete options.from
  if (use === 'displace@1') options.amount = { ref: 'detail', port: 'value' }
  const shape = operations[use].shape
  return {
    use,
    description,
    property: use.split('@')[0],
    exampleOptions: options,
    inputs: use === 'displace@1' ? { amount: 'field/ratio' } : {},
    outputs: { value: 'surface' },
    required: Object.keys(shape).filter((k) => !shape[k].safeParse(undefined).success),
    options: z.toJSONSchema(operations[use]),
  }
}

// The existing compiler validates port kinds, physical units, and call order. Its inputs
// are the actual references read by the primitive, even for multi-output fields.
function checkClosure(state) {
  if (
    !state.valid ||
    !state.plan ||
    state.plan.steps.some((n) => n.reads.length || n.op === 'imageMask')
  )
    throw Error('Expected a closed material graph')
  const needed = new Set([state.out.ref])
  for (const { call, inputs } of [...state.plan.origins].reverse()) {
    if (!needed.delete(call[0])) throw Error('Unconnected node: ' + call[0])
    for (const input of inputs) needed.add(input)
  }
  if (needed.size) throw Error('Unbound node: ' + [...needed].join(','))
}

/** Preserve the original relief prefix and compose fields shared by displacement, pigment and roughness.
 * Within a layer, apply displacement, slope gain, detail, calibration and finally local response. */
export function assembleLayers(shape, coat, edits, seed) {
  const stack = layers.parse(edits)
  if (!stack.length) return assemble(shape, coat, seed)
  // Reuse the verified host's seed binding, reachability and graph envelope.
  const graph = structuredClone(assemble(shape, null, seed).graph)
  const program = graph.source.program.compose.find((c) => c.use === 'finish@1').options
  const calls = program.body.compose
  const base = calls.pop()
  const fields = new Set(calls.map((c) => c.options.as))
  function addFields(nodes) {
    for (const { use, options } of nodes) {
      if ('seed' in options) throw Error('seed is supplied by the evaluator')
      const schema = host.functions[use].schema
      const value = schema.parse(schema.shape.seed ? { ...options, seed } : options)
      fields.add(value.as)
      calls.push({ use, options: value })
    }
  }
  for (const { compose, displace, scaleSlope, fineSlope, respond } of stack) {
    addFields(compose)
    if (displace && !fields.has(displace.amount.ref))
      throw Error('Displacement requires a field from this layer or an earlier one')
    for (const value of [
      ...Object.values(scaleSlope ?? {}),
      ...Object.values(fineSlope ?? {}),
      ...Object.values(respond ?? {}),
    ])
      if (value?.ref && !fields.has(value.ref))
        throw Error('Condition requires a field from this layer or an earlier one')
  }
  if (coat != null) {
    const { compose, ...channels } = finish.parse(coat)
    addFields(compose)
    Object.assign(base.options, channels)
  }
  calls.push(base)
  function attach(use, name, options) {
    // A valid field name in the accepted prefix must never collide with an implicit surface.
    let as = name
    while (fields.has(as)) as += '_'
    calls.push({ use, options: { as, from: program.out, ...options } })
    program.out = { ref: as, port: 'value' }
  }
  for (const [i, layer] of stack.entries()) {
    if (layer.displace) attach('displace@1', 'displace.' + i, layer.displace)
    if (layer.scaleSlope) attach('scaleSlope@1', 'scaleSlope.' + i, layer.scaleSlope)
    if (layer.fineSlope) attach('fineSlope@1', 'fineSlope.' + i, layer.fineSlope)
    if (layer.calibrate) attach('calibrate@1', 'calibrate.' + i, layer.calibrate)
    if (layer.respond) attach('respond@1', 'respond.' + i, layer.respond)
  }
  const bundle = packMaterialGraph(graph, host)
  checkClosure(restoreMaterialGraph(bundle, host, bundle.digest).read())
  return bundle
}
