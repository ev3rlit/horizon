import { z } from 'zod'
import { compileGame, type GamePlan, type Simulation, type Snapshot } from '../composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  cast,
  contribution,
  effect,
  gameplay,
  type Result,
} from '../gameplay/index.js'
import type { ArenaConfig, Seat } from './arena.js'

const processor = AbilityRuntime.processor()
const plans = new Map<string, GamePlan>()

// IR is shared, while each match owns a simulation (including RNG, receipts and timers).
function abilities(cooldown: number, cost: number) {
  const key = JSON.stringify([cooldown, cost])
  const previous = plans.get(key)
  if (previous) return previous
  const content = gameplay({
    definitions: [
      attributeSet(
        'Fighter',
        { id: 'Health', base: 100, min: 0, max: 100 },
        { id: 'Energy', base: 100, min: 0, max: 100 },
        { id: 'Committed', base: 0 },
      ),
      contribution('CastConfirmed', 'Committed', 1),
      contribution('Damage', 'Health', { kind: 'SetByCaller', tag: 'Data.Damage' }),
      ...(cooldown
        ? [effect('Lock', { duration: cooldown / 120, grantedTags: ['Cooldown.Attack'] })]
        : []),
      cast(
        'Strike',
        {
          triggers: [{ kind: 'InputTriggered', tag: 'Attack' }],
          ...(cooldown ? { cooldown: 'Lock' } : {}),
        },
        { op: 'commit', key: 'Strike' },
        { op: 'apply', to: 'owner', effect: 'CastConfirmed' },
      ),
      cast(
        'Dash',
        {
          triggers: [{ kind: 'InputTriggered', tag: 'Dash' }],
          costs: cost ? [{ attribute: 'Energy', amount: cost }] : [],
        },
        { op: 'commit', key: 'Dash' },
        { op: 'apply', to: 'owner', effect: 'CastConfirmed' },
      ),
    ],
    actors: ['blue', 'red'].map((id) => ({ id, attributes: ['Fighter'], grants: ['Strike', 'Dash'] })),
    random: 'simulation',
  })
  const plan = compileGame(content, { processors: [processor] })
  if (plans.size >= 16) plans.delete(plans.keys().next().value!)
  plans.set(key, plan)
  return plan
}

function requireGas<T>(value: Result<T>) {
  if (value.status !== 'Succeeded') throw new Error('arena.gas.' + value.failures[0]?.code)
  return value.value
}

function fighter(game: Simulation, seat: Seat) {
  const actor = game.processor(processor).actor(seat)
  const [strike] = actor.readGrants({ definition: 'Strike' })
  const [dash] = actor.readGrants({ definition: 'Dash' })
  if (!strike || !dash || actor.readGrants().length !== 2) throw new Error('arena.gas.grants')
  return { actor, strike, dash }
}

// The engine validates its generic GAS checkpoint. The arena additionally
// permits only self-owned strike locks, no pending casts or external waits.
const lockState = z.object({
  definition: z.literal('Lock'),
  sourceId: z.int(),
  originSourceId: z.int(),
  start: z.number().nonnegative(),
  duration: z.number().positive(),
  expiresAt: z.number(),
  period: z.null(),
  nextPeriod: z.literal(1),
  inhibited: z.literal(false),
  combat: z.object({ sourceId: z.int(), targetId: z.int(), abilityDefinition: z.literal('Strike') }),
})
const actorState = z.object({
  id: z.int(),
  timeScale: z.literal(1),
  paused: z.literal(false),
  executing: z.literal(true),
  held: z.tuple([]),
  activations: z.tuple([]),
  waits: z.tuple([]),
  effects: z.array(lockState).max(1),
})
const profile = z.object({
  version: z.literal(1),
  named: z.tuple([
    z.tuple([z.literal('blue'), z.literal(1)]),
    z.tuple([z.literal('red'), z.literal(2)]),
  ]),
  actors: z.tuple([actorState, actorState]),
})
function validateCombat(checkpoint: Snapshot, config: ArenaConfig) {
  const { actors } = profile.parse(checkpoint.processors?.[0]?.state)
  for (const [index, actor] of actors.entries()) {
    if (actor.id !== index + 1) throw new Error('arena.gas.owner')
    for (const lock of actor.effects) {
      if (
        lock.sourceId !== actor.id ||
        lock.originSourceId !== actor.id ||
        lock.combat.sourceId !== actor.id ||
        lock.combat.targetId !== actor.id
      )
        throw new Error('arena.gas.owner')
      if (
        lock.start > checkpoint.tick / 1e6 ||
        lock.duration !== (config.cooldownTicks ?? 60) / 120 ||
        lock.expiresAt !== lock.start + lock.duration ||
        lock.expiresAt <= checkpoint.tick / 1e6
      )
        throw new Error('arena.gas.deadline')
    }
  }
}

export class Combat {
  private readonly game: Simulation
  private readonly fighters: Record<Seat, ReturnType<typeof fighter>>
  constructor(config: ArenaConfig, checkpoint?: Snapshot) {
    const plan = abilities(config.cooldownTicks ?? 60, config.dashCost ?? 20)
    if (checkpoint) validateCombat(checkpoint, config)
    this.game = checkpoint ? plan.restore(checkpoint) : plan.create({ seed: config.seed ?? 71 })
    try {
      this.fighters = { blue: fighter(this.game, 'blue'), red: fighter(this.game, 'red') }
      if (!checkpoint)
        for (const seat of ['blue', 'red'] as const) {
          const hp = config.hp?.[seat]
          if (hp !== undefined) requireGas(this.fighters[seat].actor.setBase('Health', hp))
        }
    } catch (error) {
      this.game.dispose()
      throw error
    }
  }

  sample(tick: number) {
    this.game.advanceToTick(Math.round((tick * 1e6) / 120))
  }
  hp(seat: Seat) {
    return this.fighters[seat].actor.read('Health')
  }
  stats(seat: Seat) {
    const { actor, strike } = this.fighters[seat]
    return {
      hp: actor.read('Health'),
      energy: actor.read('Energy'),
      cooldown: actor.readTagCount('Cooldown.Attack')
        ? (actor.readCooldown(strike)[0]?.remaining ?? 0)
        : 0,
    }
  }
  canUse(seat: Seat, target: Seat, skill: 1 | 2) {
    const { actor, strike, dash } = this.fighters[seat]
    // The query form leaves the processor command sequence untouched on repeated observations.
    const check = actor.readActivation(skill === 1 ? strike : dash, this.fighters[target].actor)
    return check.allowed && check.notEvaluated.length === 0
  }
  // InputTriggered is the only writer of the activation. A successful input command
  // alone is not proof that its triggered ability actually committed.
  tap(seat: Seat, skill: 1 | 2) {
    const { actor } = this.fighters[seat]
    const tag = skill === 1 ? 'Attack' : 'Dash'
    const before = actor.read('Committed')
    requireGas(actor.pressInput(tag))
    requireGas(actor.releaseInput(tag))
    if (actor.read('Committed') !== before + 1) throw new Error('arena.gas.unconfirmed')
  }
  hit(source: Seat, target: Seat, damage: number) {
    const { actor } = this.fighters[target]
    const before = actor.read('Health')
    requireGas(
      actor.apply('Damage', {
        source: this.fighters[source].actor,
        setByCaller: { 'Data.Damage': -damage },
      }),
    )
    return before - actor.read('Health')
  }
  snapshot(): Snapshot {
    return this.game.snapshot()
  }
  dispose() {
    this.game.dispose()
  }
}
