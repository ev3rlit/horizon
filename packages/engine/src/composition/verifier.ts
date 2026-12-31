import { attempt, EngineFault, issue, type SourcePath } from '../result.js'
import { compileGame } from './game-compiler.js'
import type { CompileOptions } from './algebra.js'
import type { Recording, ReplayFrame } from './recording.js'
export {
  recordingSchema,
  type Recording,
  type ReplayFrame,
  type ReplayPlan,
  type PlaybackInputs,
  type InputPlan,
  type Sampling,
} from './recording.js'

/** Replay a recording and yield one frame at a time. Each call compiles an independent game.
 * GamePlan.replay can share a verified recording between iterations when independence of the
 * compiler itself is not what is being tested. */
export function* replayFrames(
  source: unknown,
  spec: Recording,
  options: CompileOptions = {},
): Generator<ReplayFrame> {
  const linked = compileGame(source, options).replay(spec)
  if (!linked.ok) throw new EngineFault(linked.error)
  yield* linked.value
}

function describe(value: unknown) {
  if (value === undefined) return '<missing>'
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'string') return value.slice(0, 512)
  return Array.isArray(value) ? 'array' : 'object'
}
function difference(left: unknown, right: unknown, path: SourcePath, tick: number) {
  if (left === right) return
  if (
    left &&
    right &&
    typeof left === 'object' &&
    typeof right === 'object' &&
    Array.isArray(left) === Array.isArray(right)
  ) {
    const array = Array.isArray(left)
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      path.push(array ? Number(key) : key)
      difference(
        Object.hasOwn(left, key) ? Reflect.get(left, key) : undefined,
        Object.hasOwn(right, key) ? Reflect.get(right, key) : undefined,
        path,
        tick,
      )
      path.pop()
    }
    return
  }
  throw new EngineFault(
    issue('replay.diverged', {
      path,
      context: { tick, expected: describe(left), actual: describe(right) },
    }),
  )
}
/** Compare two replays frame by frame. The first difference is returned as replay.diverged. */
export function compareReplays(left: Iterable<ReplayFrame>, right: Iterable<ReplayFrame>) {
  return attempt(
    () => {
      const a = left[Symbol.iterator](),
        b = right[Symbol.iterator]()
      let frames = 0,
        outputs = 0,
        errors = 0,
        interruptions = 0,
        decisions = 0
      try {
        for (;;) {
          const x = a.next(),
            y = b.next()
          if (x.done && y.done) return { frames, outputs, errors, interruptions, decisions }
          const one = x.done ? undefined : x.value,
            two = y.done ? undefined : y.value
          difference(one, two, ['frames', frames], one?.tick ?? two!.tick)
          frames++
          outputs += one!.outputs.length
          errors += one!.diagnostics.length
          if (one!.error) interruptions++
          decisions += one!.decisions.length
        }
      } finally {
        a.return?.()
        b.return?.()
      }
    },
    'runtime',
    'replay.invalid',
  )
}
/** Compile and replay a recording twice to check that the game is deterministic. */
export const verifyReplay = (source: unknown, recording: Recording, options?: CompileOptions) =>
  compareReplays(replayFrames(source, recording, options), replayFrames(source, recording, options))
