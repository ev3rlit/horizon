import { z } from 'zod'
import { gameSchema, rangeSchema, signalKeySchema, signalSchema, type SourcePath } from './core.js'
import {
  exposeResult,
  inlet,
  inletSchema,
  portSchema,
  portUseSchema,
  requiresPortsResult,
  signal,
} from './core-signals.js'
import { samplingClock, timing } from './cadence.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
} from './input.js'
import { fieldRef } from './field-address.js'
import { mapSources } from './locations.js'
import { inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'

const entity = gameSchema.shape.entities.element
const rule = entity.shape.rules.element
const terminal = z.discriminatedUnion('kind', [signalSchema, inletSchema])
const subject = z.discriminatedUnion('kind', [entity, rule])
type Base = z.output<typeof subject>
type Terminal = z.output<typeof terminal>
export const terminalSchemas = { terminal, terminals: z.union([terminal, z.array(terminal)]) }

export const createPort = operation({
  ...readFile,
  verb: 'create',
  id: 'required',
  identifier: signalKeySchema,
  summary: 'Declare an addressed signal or inlet from a range document',
  args: timing.partial({ frequency: true }).extend({
    ...source,
    direction: portUseSchema.shape.direction,
    space: portSchema.shape.space.optional(),
  }),
  conditions: [
    { when: 'frequency', otherwise: { exclude: ['window'] } },
    { when: 'direction', is: 'input', then: { require: ['frequency'] } },
  ],
  result: terminal,
  async run({ env, command }, args) {
    const address = fieldRef(command.resource.id!)
    const { frequency, direction, space = 'scalar' } = args
    const clock = frequency === undefined ? args.cadence : samplingClock({ ...args, frequency })
    const range = (await readSource(env, args)).interpret(rangeSchema.parse)
    if (typeof clock !== 'string' && direction === 'input') return inlet(address, range, clock, space)
    return signal(address, range, clock, space)
  },
})

// The SDK validates both the new endpoints and the resulting columns. A
// mismatched initial value still belongs to the entity. Output metadata is
// nested under "source", whereas an inlet stores the same fields directly.
function origins(base: SourceDocument, extra: SourceDocument, value: Base, parts: Terminal[]) {
  function endpoint(i: number, path: SourcePath) {
    const item = parts[i]
    if (!item) return
    const nested = item.kind === 'signal' && path.length && path[0] !== 'steps'
    return {
      diagnose: extra.diagnose,
      path: [...(Array.isArray(extra.value) ? [i] : []), ...(nested ? ['source'] : []), ...path],
    }
  }
  return mapSources(base.diagnose, ([key, index, ...path]) => {
    if (typeof index !== 'number') return
    if (key === 'ports') {
      // Transformed signals are rejected before rule requirements are merged.
      const offset = value.kind === 'when' && path[0] !== 'steps' ? (value.ports?.length ?? 0) : 0
      return endpoint(index - offset, path)
    }
    if (key !== 'components' || value.kind !== 'entity' || path[0] !== 'port') return
    const column = value.components[index]
    if (!column || column.port) return
    const i = parts.findIndex((item) => {
      const address = item.kind === 'signal' ? item.source.ref : item.ref
      return address.entity === value.id && address.component === column.id
    })
    return endpoint(i, path.slice(1))
  })
}

export const attachPort = operation({
  ...readFile,
  verb: 'attach',
  summary: 'Publish endpoints on an entity or require them on a rule',
  args: z.strictObject({
    ...source,
    with: inputFile('Signal, inlet or list of endpoints (- for stdin)'),
    passThrough,
  }),
  result: subject,
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const base = await readSource(files, args)
    const value = base.interpret(subject.parse)
    const extra = await readOperand(files, args.with, 'with')
    const parts = extra.interpret((raw) =>
      Array.isArray(raw) ? z.array(terminal).parse(raw) : [terminal.parse(raw)],
    )
    return located(origins(base, extra, value, parts), () =>
      value.kind === 'entity'
        ? unwrap(exposeResult(value, parts))
        : unwrap(requiresPortsResult(value, parts)),
    )
  },
})
