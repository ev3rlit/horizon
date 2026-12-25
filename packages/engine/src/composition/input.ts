import { lastSimulationTick, ticks } from '../chrono/ticks.js'
import { walkData } from '../declarations.js'
import { asIssue, schemaIssue, EngineFault, issue, type SourcePath } from '../result.js'
import { replaySchema, type GameInput } from './schema.js'
import { checkValue, missingTarget, type EventRoutes } from './fields.js'

export type ErrorHandling = 'handled' | 'unhandled'
export type TriggerSource = 'input' | 'timer' | 'continuation' | 'clock'

/** Validate before replaying any intervening inputs or rewinding a world.
 * Leave enough space for a full duration after the requested instant. */
export function requestedTick(seconds: number, currentTick: number, rewind = false) {
  // Several adjacent microseconds can share one double. Reading back
  // run.time and advancing to it must leave the current instant intact.
  if (seconds === currentTick / 1e6) return currentTick
  const target = Number.isFinite(seconds) && seconds >= 0 ? ticks(seconds) : NaN
  return checkedTick(target, currentTick, rewind, seconds)
}
export function checkedTick(target: number, currentTick: number, rewind = false, seconds?: number) {
  if (
    Number.isSafeInteger(target) &&
    target >= 0 &&
    (rewind || target >= currentTick) &&
    target <= lastSimulationTick
  )
    return target === 0 ? 0 : target
  const raw = seconds === undefined
  const value = raw ? target : seconds
  const message = rewind
    ? '재생 시각은 0 이상의 유한한 초 값이어야 합니다.'
    : '실행 시각은 현재 시각 이상의 유한한 초 값이어야 합니다.'
  throw new EngineFault(
    issue('runtime.time', {
      kind: 'rejection',
      ...(raw && { path: ['tick'] }),
      message: raw ? '실행 틱은 현재 틱 이상의 안전한 정수 마이크로초여야 합니다.' : message,
      context: {
        currentTick,
        committed: false,
        ...(Number.isFinite(value) && { [raw ? 'requestedTick' : 'requested']: value }),
      },
    }),
  )
}

export function unknownEvent(
  routes: Pick<EventRoutes, 'requiresTarget' | 'missingComponents'>,
  event: string,
  entity?: string,
  source?: SourcePath,
): never {
  const error = missingTarget(routes, event, entity, source)
  if (error) throw new EngineFault(error)
  const missing = entity && routes.missingComponents?.(event, entity)
  if (missing?.length)
    throw new EngineFault(
      issue('input.component', {
        kind: 'rejection',
        phase: source ? 'compile' : 'runtime',
        path: source ?? ['entity'],
        context: { event, entity: entity!, missing, committed: false },
      }),
    )
  // A replay binds the event and target together. Point at the entire
  // command because either field may be responsible for a missing route.
  const path: SourcePath = source ?? ['event']
  throw new EngineFault(
    issue('input.event', {
      kind: 'rejection',
      phase: source === undefined ? 'runtime' : 'compile',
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
    if (!routes.accepts(event, entity)) unknownEvent(routes, event, entity, ['inputs', i])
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
