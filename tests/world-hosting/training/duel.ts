import { ref } from '../../../packages/engine/src/composition'
import { hosting } from '../../../packages/engine/src/public'
import {
  trainingSessions,
  type TrainingPoint,
  type TrainingSpace,
  type TrainingLease,
} from '../../../packages/engine/src/hosting/training'
import { arena, submit } from '../duel'
import { take } from '../h2-fixed'
import match from '../h2-manual.json' with { type: 'json' }
import { chooseShot } from './controller'

// One training environment owns the joint action of both seats. Values use
// the same public projection as the H2 controller and the live HTTP observer.
export const space: TrainingSpace = {
  protocol: 1,
  task: 'DuelV1',
  fields: match.fields,
  seats: [
    { name: 'left', actions: ['left', 'stay', 'right', 'left-fire', 'stay-fire', 'right-fire'] },
    { name: 'right', actions: ['stay', 'fire'] },
  ],
}
const fields = match.fields.map((name) => {
  const [entity, key] = name.split('.')
  return ref(entity, key)
})
const plan = arena('manual', false, [match.initial[1], match.initial[4]])

function open(seed: number) {
  const roomId = 'Game-' + globalThis.crypto.randomUUID()
  const group = take(plan.openGroup([{ type: 'match', roomId, seed }]))
  try {
    const { commands, control, watch } = take(group.room(roomId))
    const ada = take(commands.join('left', 'Ada')),
      bo = take(commands.join('right', 'Bo'))
    const camera = take(watch('camera', 'Viewer')),
      view = hosting.spectatorView(camera)
    let left = 0,
      right = 0,
      decision = 0,
      steps = 0
    function inspect(previous?: TrainingPoint) {
      const frame = take(camera.poll(view.after))
      take(view.accept(frame))
      const { positionUs: atUs, steps: after } = frame.point
      const observation = fields.map((f) => view.read(f)!)
      const [, hp, energy, due, target, otherEnergy, otherDue] = observation
      const active = hp > 0 && target > 0
      const shoot = active && chooseShot(energy, due, atUs)
      const mask = [
        active,
        active,
        active,
        shoot,
        shoot,
        shoot,
        active,
        active && chooseShot(otherEnergy, otherDue, atUs),
      ]
      const reason: TrainingPoint['reason'] = !previous
        ? 'initial'
        : active
          ? 'decision'
          : hp
            ? 'victory'
            : target
              ? 'defeat'
              : 'draw'
      const outcome = Number(reason === 'victory') - Number(reason === 'defeat')
      const reward = previous
        ? outcome +
          0.01 * (previous.observation[4] - target + hp - previous.observation[1]) -
          (atUs - previous.atUs) / 100_000_000
        : 0
      return { observation, mask, reason, atUs, reward, ticks: after - steps }
    }
    let current = inspect()
    return {
      initial: current,
      step([direction, fire]: readonly number[]) {
        const actions = [submit(ada, ++left, 'move', (direction % 3) - 1)]
        if (direction >= 3) actions.push(submit(ada, ++left, 'fireAda'))
        const rows = [
          { participantId: ada.scope.participantId, actions },
          {
            participantId: bo.scope.participantId,
            actions: fire ? [submit(bo, ++right, 'fireBo')] : [],
          },
        ]
        // Stop at the first terminal observation. Never complete the 12-tick
        // budget or solicit another action after an early knockout.
        let result = take(control.decide({ number: ++decision, after: steps, rows }, 1))
        let next = inspect(current)
        while (result.status === 'budget' && next.reason === 'decision') {
          result = take(control.resume(decision, 1))
          next = inspect(current)
        }
        steps = result.steps
        current = next
        return current
      },
      close() {
        take(group.close())
      },
    }
  } catch (error) {
    group.close()
    throw error
  }
}

export function duelPool(
  beforeStep?: () => Promise<void> | undefined,
  afterStep?: (ms: number) => void,
) {
  const stats = { leases: 0, worlds: 0, resets: 0, decisions: 0, ticks: 0, reward: 0 }
  const sessions = take(
    trainingSessions(space, { capacity: 8, maxRows: 4, history: 4 }, (): TrainingLease => {
      stats.leases++
      let match: ReturnType<typeof open> | undefined
      function release() {
        if (!match) return
        match.close()
        match = undefined
        stats.worlds--
      }
      return {
        reset(seed) {
          release()
          match = open(seed)
          stats.worlds++
          stats.resets++
          return match.initial
        },
        async step(actions) {
          await beforeStep?.()
          const start = afterStep ? performance.now() : 0
          const point = match!.step(actions)
          if (afterStep) afterStep(performance.now() - start)
          stats.decisions++
          stats.ticks += point.ticks
          stats.reward += point.reward
          return point
        },
        close() {
          release()
          stats.leases--
        },
      }
    }),
  )
  return { sessions, stats }
}
