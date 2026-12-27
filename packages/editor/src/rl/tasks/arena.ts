import trace from './arena71.json'
import type { ArenaRow } from '../records/types'

// Only the three frames from the public inspect.test.mjs trial are bundled.
// Keep its original joint input. A regression test regenerates all three frames.
export function arenaRows(): ArenaRow[] {
  return trace.map((frame, i) => {
    const previous = trace[Math.max(0, i - 1)]
    const { token } = frame
    if (
      token.world !== previous.token.world ||
      token.episode !== previous.token.episode ||
      token.generation !== previous.token.generation ||
      token.decision !== i ||
      previous.tick + frame.ticks !== frame.tick
    )
      throw Error('아레나 기록 구간이 끊겼습니다.')
    return {
      start: i === 0 ? 0 : previous.tick + 1,
      end: frame.tick,
      seats: (['blue', 'red'] as const).map((name) => {
        const mask = previous.views[name].mask
        const action = frame.input?.actions[name].skill
        if (mask.length !== 27 || (i > 0 && (action == null || !mask[action])))
          throw Error('아레나 행동 오류')
        return { name, mask: [...mask], action }
      }),
      observation: [...previous.views.blue.observation, ...previous.views.red.observation],
      reward: frame.rewards.blue,
      reason: frame.reason,
    }
  })
}
