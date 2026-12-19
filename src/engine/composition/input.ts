import { walkData } from '../declarations.js'
import { asIssue, schemaIssue, EngineFault, issue, type SourcePath } from '../result.js'
import { replaySchema, type GameInput } from './schema.js'
import { checkValue, type EventRoutes } from './fields.js'

export type ErrorHandling = 'handled' | 'unhandled'
export type TriggerSource = 'input' | 'timer' | 'continuation' | 'clock'

export function unknownEvent(event: string, entity?: string, index?: number): never {
  // A replay binds the event and target together. Point at the entire
  // command because either field may be responsible for a missing route.
  const path: SourcePath = index === undefined ? ['event'] : ['inputs', index]
  throw new EngineFault(
    issue('input.event', {
      kind: 'rejection',
      phase: index === undefined ? 'runtime' : 'compile',
      path,
      context: { event, ...(entity !== undefined && { entity }), committed: false },
      message: '연결되지 않은 입력 이벤트 ' + event + (entity === undefined ? '' : ' · ' + entity),
    }),
  )
}
export function prepareInputs(source: readonly GameInput[] | undefined, routes: EventRoutes) {
  if (source === undefined) return []
  try {
    walkData(source, { prefix: ['inputs'], numbers: 'schema' })
  } catch (failure) {
    const error = asIssue(failure, 'validation', 'input.invalid')
    throw new EngineFault({ ...error, context: { ...error.context, committed: false } })
  }
  const parsed = replaySchema.safeParse(source)
  if (!parsed.success) {
    const error = schemaIssue(parsed.error, ['inputs'])
    throw new EngineFault({
      ...error,
      context: { ...error.context, committed: false },
    })
  }
  checkInputs(parsed.data, routes)
  return parsed.data
}
export function checkInputs(inputs: readonly GameInput[], routes: EventRoutes) {
  for (const [i, { event, entity, value }] of inputs.entries()) {
    if (!routes.accepts(event, entity)) unknownEvent(event, entity, i)
    checkValue(routes.fieldsFor(event), value, event, entity, ['inputs', i])
  }
}
export function invalidSeed(): never {
  throw new EngineFault(
    issue('runtime.seed', {
      kind: 'rejection',
      phase: 'validation',
      path: ['seed'],
      message: '시드는 부호 없는 32비트 정수여야 합니다.',
      context: { committed: false },
    }),
  )
}
export function busy(): never {
  throw new EngineFault(
    issue('runtime.busy', {
      kind: 'rejection',
      context: { committed: false },
      message: '반응 처리 중 재진입할 수 없습니다.',
    }),
  )
}
