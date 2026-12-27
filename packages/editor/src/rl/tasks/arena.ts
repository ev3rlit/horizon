import trace from './arena71.json'
import type { ArenaRow } from '../records/types'

// Only the three frames from the public inspect.test.mjs trial are bundled.
// Keep its original joint input. A regression test regenerates all three frames.
export function arenaRows(frames = trace): ArenaRow[] {
  if (frames.length !== 3) throw Error('아레나 기록 구간이 끊겼습니다.')
  return frames.map((frame, i) => {
    const previous = frames[Math.max(0, i - 1)]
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
        const seat = frame.views[name]
        if (
          seat.mask.length !== 27 ||
          !seat.mask.every((value) => typeof value === 'boolean') ||
          seat.observation.length !== 19 ||
          !seat.observation.every(Number.isFinite)
        )
          throw Error('아레나 좌석의 관측 또는 마스크 폭이 다릅니다.')
        const mask = previous.views[name].mask
        const action = frame.input?.actions[name].skill
        if (i > 0 && (action == null || !Number.isInteger(action) || !mask[action]))
          throw Error('아레나 행동 오류')
        return { name, mask: [...mask], action }
      }),
      observation: [...previous.views.blue.observation, ...previous.views.red.observation],
      reward: frame.rewards.blue,
      reason: frame.reason,
    }
  })
}

// The first frame initializes the world. Only subsequent frames applied an action.
export function arenaHistory(rows: ArenaRow[]): import('../platform/types').TrainingHistory {
  return {
    steps: rows.slice(1).map((row, i) => ({
      key: 'arena/' + (i + 1),
      sessionRef: 'arena',
      slot: 'arena',
      generation: 1,
      episode: 1,
      decision: i + 1,
      reward: row.reward,
      terminal: trace[i + 1].limitReached || trace[i + 1].reason !== 'decision',
      reason: row.reason,
      ticks: row.end - row.start + 1,
      agents: row.seats,
      observation: row.observation,
    })),
  }
}
