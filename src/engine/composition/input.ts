import { asIssue, EngineFault, issue, type SourcePath } from '../result.js'
import { replaySchema, type GameInput } from './schema.js'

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
export function prepareInputs(
  source: readonly GameInput[] | undefined,
  accepts: (event: string, entity?: string) => boolean,
) {
  if (source === undefined) return []
  const parsed = replaySchema.safeParse(source)
  if (!parsed.success) {
    const error = asIssue(parsed.error)
    throw new EngineFault({
      ...error,
      path: ['inputs', ...error.path],
      context: { ...error.context, committed: false },
    })
  }
  for (const [i, input] of parsed.data.entries())
    if (!accepts(input.event, input.entity)) unknownEvent(input.event, input.entity, i)
  return parsed.data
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
