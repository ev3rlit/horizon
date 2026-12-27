import { compileGame } from '../../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  cast,
  contribution,
  gameplay,
  type AbilitySystem,
  type Handle,
} from '../../../packages/engine/src/gameplay/index.js'

/** The entire public interface for T3. No attribute writer or direct credit operation is exposed. */
export const padStarter = `// Each successful activation of Charge credits exactly one unit.
export type Grant = Readonly<{ systemId: number; generation: number; id: number; kind: 'Ability' }>
type Answer<T> = { status: 'Succeeded'; value: T } | { status: 'Rejected' | 'Error' }
export type Actor = Readonly<{
  id: string
  readGrants(query?: { definition?: 'Charge' }): readonly Grant[]
  grant(id: 'Charge'): Answer<Grant>
  revoke(handle: Grant): Answer<{changed: boolean}>
  tryActivate(handle: Grant): Answer<unknown>
}>
export type PadInput = Readonly<{ inside: boolean; powered: boolean; tick: number; period: number }>
export type Step = (actor: Actor, input: PadInput) => void
`

export const solutionT3 =
  padStarter +
  `
export function createPad(): Step {
  const starts = new Map<string, number>()
  return (actor, { inside, powered, tick, period }) => {
    const [held] = actor.readGrants({ definition: 'Charge' })
    if (!inside || !powered) {
      if (held) actor.revoke(held)
      starts.delete(actor.id)
      return
    }
    if (!held) {
      const granted = actor.grant('Charge')
      if (granted.status !== 'Succeeded') throw Error('Charge grant')
      starts.set(actor.id, tick)
      actor.tryActivate(granted.value)
    } else if ((tick - starts.get(actor.id)!) % period === 0) actor.tryActivate(held)
  }
}
`

type Grant = Handle<'Ability'>
type Input = Readonly<{ inside: boolean; powered: boolean; tick: number; period: number }>
type Actor = Readonly<
  { id: string } & Pick<AbilitySystem, 'readGrants' | 'grant' | 'revoke' | 'tryActivate'>
>
type Step = (actor: Actor, input: Input) => void
type Command = 'grant' | 'revoke' | 'activate'

function monitor(actor: AbilitySystem, id: string) {
  const log: Command[] = []
  let open = false
  let violation = false
  function record(command: Command) {
    if (!open) violation = true
    log.push(command)
  }
  const port: Actor = Object.freeze({
    id,
    readGrants: (q?: { definition?: string }) => actor.readGrants(q),
    grant: (name: string) => {
      record('grant')
      return actor.grant(name)
    },
    revoke: (handle: Grant) => {
      record('revoke')
      return actor.revoke(handle)
    },
    tryActivate: (handle: Grant) => {
      record('activate')
      return actor.tryActivate(handle)
    },
  })
  // Reference ledger advances by the next due tick, independently of the participant's state.
  let due: number | undefined
  let credits = 0
  let last: Grant | undefined
  let removed: Grant | undefined
  return (step: Step, input: Input) => {
    const failures: string[] = []
    const expected: Command[] = []
    const on = input.inside && input.powered
    if (!on) {
      if (due !== undefined) {
        expected.push('revoke')
        removed = last
      }
      due = undefined
    } else {
      if (due === undefined) {
        expected.push('grant')
        due = input.tick
      }
      if (input.tick === due) {
        expected.push('activate')
        due += input.period
        credits++
      }
    }
    open = true
    try {
      step(port, Object.freeze(input))
    } finally {
      open = false
    }
    const held = actor.readGrants({ definition: 'Charge' })
    if (violation || log.join(',') !== expected.join(',')) failures.push('command order or count')
    if (held.length !== Number(on)) failures.push('grant count')
    if (on && last && held[0] !== last) failures.push('grant replaced during stay')
    if (on && removed && held[0] === removed) failures.push('removed grant reused')
    if (actor.read('Credits') !== credits) failures.push('payment ledger')
    last = held[0]
    log.length = 0
    return failures.map((failure) => id + '@' + input.tick + ' ' + failure)
  }
}

/** One shared step receives two interleaved actors. Check the gas state after every call. */
export function gradePad(createPad: () => Step): string[] {
  const abilities = AbilityRuntime.processor()
  const ids = ['One', 'Two']
  const game = compileGame(
    gameplay({
      definitions: [
        attributeSet('Battery', { id: 'Credits', base: 0, min: 0 }),
        contribution('Credit', 'Credits', 1),
        cast('Charge', {}, { op: 'apply', effect: 'Credit', to: 'owner' }),
      ],
      actors: ids.map((id) => ({ id, attributes: ['Battery'] })),
    }),
    { processors: [abilities] },
  ).create()
  try {
    const runtime = game.processor(abilities)
    const [one, two] = ids.map((id) => monitor(runtime.actor(id), id))
    const step = createPad()
    const failures: string[] = []
    for (let tick = 0; tick <= 21; tick++) {
      game.advanceTo(tick / 20)
      // 7 and 9 are due ticks for One and Two. Exit or power loss wins over a payment.
      const a = () =>
        one(step, {
          tick,
          inside: tick >= 1 && tick !== 7 && tick < 21,
          powered: tick !== 14,
          period: tick < 15 ? 3 : 1,
        })
      const b = () =>
        two(step, {
          tick,
          inside: tick >= 3 && tick !== 13 && tick < 20,
          powered: tick !== 9,
          period: tick < 14 ? 2 : 4,
        })
      failures.push(...(tick % 2 ? [...b(), ...a()] : [...a(), ...b()]))
      if (failures.length) break
    }
    return failures
  } catch (error) {
    return ['step: ' + String(error)]
  } finally {
    game.dispose()
  }
}
