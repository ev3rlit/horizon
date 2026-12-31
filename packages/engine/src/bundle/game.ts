/** Link a game using the primitives provided by its deployment. @module */
import { attempt, EngineFault, issue } from '../result.js'
import { algebra, type CompileOptions, type Primitive } from '../composition/algebra-core.js'
import {
  compileUsing,
  type GamePlan,
  type Observers,
  type Simulation,
} from '../composition/simulation.js'
import type { Ports } from '../composition/record-plan.js'
import { keyOf } from '../composition/plan.js'
import type { Ref } from '../composition/schema.js'

/** Use the normal linker and retain its selected registry on restore, edit and initial changes. */
export function linkGame(
  source: unknown,
  options: CompileOptions,
  defaults: { primitives: readonly Primitive[]; ports: Ports },
) {
  return attempt(
    () => compileUsing(algebra(...defaults.primitives), source, options),
    'compile',
    'composition.invalid',
  )
}

/** Restrict a fixed deployment to its declared inputs and observations, including restored sessions. */
export function seal(
  plan: GamePlan,
  events: readonly string[],
  observations: readonly { kind: string; subject: string }[],
) {
  const allows = (kind: string, subject: string) =>
    observations.some((o) => o.kind === kind && (o.subject === subject || o.subject === '*'))
  function requireAccess(kind: string, subject: string) {
    if (!allows(kind, subject))
      throw new EngineFault(issue('bundle.unsupported', { kind: 'rejection', path: [kind, subject] }))
  }
  // A snapshot retains pending emissions, never the host that received earlier ones.
  // Only pass the explicitly allowed observer through to either entry point.
  function observe(onEmit: Observers['onEmit']): Observers['onEmit'] {
    if (!onEmit) return
    return (output) => {
      if (allows('effect', output.name)) onEmit(output)
    }
  }
  function session(run: Simulation) {
    return Object.freeze({
      send(name: string, ...args: Tail<Parameters<Simulation['send']>>) {
        if (!events.includes(name))
          throw new EngineFault(
            issue('bundle.unsupported', { kind: 'rejection', path: ['events', name] }),
          )
        return Object.freeze(run.send(name, ...args).filter((o) => allows('effect', o.name)))
      },
      advanceToTick: (tick: number) => run.advanceToTick(tick),
      read(ref: Ref) {
        requireAccess('read', keyOf(ref))
        return run.read(ref)
      },
      subscribe(ref: Ref, listener: Parameters<Simulation['subscribe']>[1]) {
        requireAccess('subscribe', keyOf(ref))
        return run.subscribe(ref, listener)
      },
      snapshot() {
        requireAccess('snapshot', '*')
        return run.snapshot()
      },
      dispose: () => run.dispose(),
    })
  }
  return Object.freeze({
    create: (options?: Pick<NonNullable<Parameters<GamePlan['create']>[0]>, 'seed' | 'onEmit'>) =>
      session(plan.create({ seed: options?.seed, onEmit: observe(options?.onEmit) })),
    restore(data: unknown, options?: Pick<Observers, 'onEmit'>) {
      requireAccess('restore', '*')
      return session(plan.restore(data, { onEmit: observe(options?.onEmit) }))
    },
  })
}
type Tail<A> = A extends [unknown, ...infer R] ? R : never

export { deployment } from './runtime.js'
