import type { SourcePath } from '../result.js'
import { exactTicks } from '../chrono/ticks.js'
import { CompositionError } from './calculation.js'
import type { FrequencyTrigger } from './schema.js'
import { frequencyGrid, type Frequency } from '../chrono/frequency.js'
export { advanceFrequency, occurrences, phaseAt, type Frequency } from '../chrono/frequency.js'

export function frequencyOf(trigger: FrequencyTrigger, path: SourcePath): Frequency {
  const count = trigger.count
  const window = exactTicks(trigger.window)
  if (window === undefined)
    throw new CompositionError(
      [...path, 'window'],
      '반복 구간은 정수 마이크로초로 표현할 수 있어야 합니다.',
      'schedule.window',
    )
  if (count * 1000 > window)
    throw new CompositionError(
      [...path, 'count'],
      '두 실행 사이에는 최소 1밀리초가 필요합니다.',
      'schedule.frequency',
    )
  return frequencyGrid(count, window)
}
