import { z } from 'zod'
import { gameSchema, rangeSchema, ref, signalSchema, type SourcePath } from './core.js'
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
import { mapSources } from './locations.js'
import { inputFile, reject, unwrap } from './protocol.js'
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
  summary: 'Declare an addressed signal or inlet from a range document',
  args: timing.partial({ frequency: true }).extend({
    ...source,
    direction: portUseSchema.shape.direction,
    space: portSchema.shape.space.optional(),
  }),
  result: terminal,
  async run({ env, command }, args) {
    const [owner, key, ...rest] = command.resource.id!.split('.')
    const address = portUseSchema.shape.ref.safeParse(ref(owner, key))
    if (!address.success || rest.length)
      reject('port.address', ['resource', 'id'], 'entity.component 형식으로 주소를 지정하세요.')
    const { frequency, direction, space = 'scalar' } = args
    if (frequency === undefined && args.window !== undefined)
      reject('input.conflict', ['arguments', 'window'], '측정 구간에는 --frequency가 필요합니다.')
    if (frequency === undefined && direction === 'input')
      reject('input.required', ['arguments', 'frequency'], '입력 포트에는 틱 주기가 필요합니다.')
    const clock = frequency === undefined ? args.cadence : samplingClock({ ...args, frequency })
    const range = (await readSource(env, args)).interpret(rangeSchema.parse)
    if (typeof clock !== 'string' && direction === 'input')
      return inlet(address.data, range, clock, space)
    return signal(address.data, range, clock, space)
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
