import {
  atLeast,
  component,
  emit,
  EngineFault,
  ensure,
  entity,
  event,
  increment,
  override,
  ref,
  sequence,
  set,
  when,
  type Simulation,
} from '../../packages/engine/src/composition/index.js'
import { command, compileDomain, domain } from '../../packages/engine/src/domains/index.js'
import {
  createDelegationHost,
  type DelegatedStep,
  type DelegationOutcome,
} from 'everlight-engine/interface'
import { compileRecovery, hp, type Method } from './scout-domain.js'

// Reuse the original commands and goal. The station belongs only to this battle.
const base = compileRecovery()
const stationOpen = ref('Scout', 'stationOpen')
const scout = entity(
  'Scout',
  base.world.ir.game.entities.find(({ id }) => id === 'Scout')!,
  component('stationOpen', 1),
  when(event('closeStation'), set(stationOpen, 0)),
  when(
    event('station'),
    sequence(ensure(atLeast(stationOpen, 1), 'closed'), increment(hp, 30), emit('healed', hp)),
  ),
)
const world = compileDomain(
  domain(base.world.ir, override(scout), command('station', 'station', 'Scout')),
)
const goal = world.game.predicate('Scout', base.predicate.ir)
if (!goal.ok) throw new EngineFault(goal.error)
const predicate = goal.value
function read(run: Simulation) {
  const result = predicate.evaluate(run)
  if (!result.ok) throw new EngineFault(result.error)
  return {
    hp: run.read(hp),
    potions: run.read(ref('Scout', 'potions')),
    mana: run.read(ref('Scout', 'mana')),
    satisfied: result.value,
  }
}

function step(action: 'station' | 'potion'): DelegatedStep {
  return {
    action,
    target: 'Scout',
    value: 1,
    version: 1,
    effects:
      action === 'potion'
        ? ['potions.consume', 'hp.add', 'consumed.emit', 'healed.emit']
        : ['hp.add', 'healed.emit'],
    requires: ['check'],
    limits: { potions: action === 'potion' ? 1 : 0, mana: 0 },
  }
}

/** Open the trusted battle owner. Only scope consent can replace a closed station with one potion. */
export function openDelegatedScout(mode: 'proposal' | 'fixed' | 'scope', replacements: 0 | 1 = 0) {
  let run = world.game.create()
  let sequenceNumber = 0
  const events: string[] = []
  const scoped = mode === 'scope'
  const previewers = new Set(['Ada', 'Helper'])
  function forecast(action: string) {
    // A preview has the real rules and inputs but no live publishers, approvals or ledger.
    const copy = world.game.restore(run.snapshot())
    try {
      const result = world.connect(copy).act(action)
      return { ...read(copy), available: result.ok }
    } finally {
      copy.dispose()
    }
  }
  const host = createDelegationHost({
    publicId: crypto.randomUUID(),
    lineage: crypto.randomUUID(),
    grant: 'Recovery',
    owner: 'Ada',
    delegate: 'Helper',
    actor: 'Scout',
    generation: run.generation,
    clock: 'battle',
    startUs: 0,
    expiresUs: 1_000_000,
    throughUs: 1_000_000,
    definition: 'recover@1',
    intent: { id: 'recover', revision: 1, arguments: { percent: 80 } },
    rules: 'battle@1',
    mode: scoped ? 'scope' : 'fixed',
    limits: { potions: 1, mana: 0 },
    requests: 1,
    prerequisites: ['check'],
    replacements: scoped ? replacements : 0,
    access: {
      Ada: { read: true, edit: [] },
      Helper: { read: true, edit: [], execute: mode !== 'proposal' },
      Reader: { read: true, edit: [] },
    },
    validate: (intent) => intent.arguments.percent === 80,
    generate: () => [
      {
        id: 'Heal',
        step: 'heal',
        candidates: scoped ? [step('station'), step('potion')] : [step('station')],
        replacements: scoped && replacements ? [{ from: 'station', to: 'potion' }] : [],
      },
    ],
    inspect(selected) {
      const { action } = selected
      const prediction = forecast(action)
      return {
        allowed:
          (action === 'station' || action === 'potion') &&
          selected.target === 'Scout' &&
          (!prediction.available || prediction.satisfied),
        available: prediction.available,
        passed: prediction.available && prediction.satisfied ? ['check'] : [],
        satisfied: read(run).satisfied,
        cost: { potions: action === 'potion' ? 1 : 0, mana: 0 },
        timeUs: run.tick,
      }
    },
  })

  function commit(request: string) {
    return host.commit('Helper', request, ({ id, review }, quote): DelegationOutcome => {
      const { action, effects } = review.selected
      if (action !== 'potion' && action !== 'station') return { status: 'rejected' }
      const before = read(run)
      const candidate = world.game.restore(run.snapshot())
      try {
        const result = world.connect(candidate).act(action)
        if (!result.ok) return { status: 'rejected' }
        const after = read(candidate)
        const cost = { potions: before.potions - after.potions, mana: before.mana - after.mana }
        const { outputs } = result.value
        const expected = action === 'potion' ? ['consumed', 'healed'] : ['healed']
        const observed = [
          ...(cost.potions ? ['potions.consume'] : []),
          'hp.add',
          ...outputs.map((output) => output.name + '.emit'),
        ]
        if (
          !after.satisfied ||
          after.hp - before.hp !== 30 ||
          effects.length !== observed.length ||
          effects.some((effect, i) => effect !== observed[i]) ||
          cost.potions !== quote.potions ||
          cost.mana !== 0 ||
          outputs.length !== expected.length ||
          outputs.some(
            (output, i) =>
              output.entity !== 'Scout' ||
              output.name !== expected[i] ||
              output.value !== (output.name === 'healed' ? after.hp : after.potions),
          )
        )
          return { status: 'rejected' }
        // Publish only a verified candidate. A replay returns the recorded result.
        run.dispose()
        run = candidate
        events.push(...outputs.map((output) => output.name))
        return {
          status: 'applied',
          evidence: {
            status: 'applied',
            peer: 'Helper',
            message: { id, review },
            receipt: result.value,
            cost,
            effects: observed,
            atUs: run.tick,
            commit: ++sequenceNumber,
          },
        }
      } finally {
        if (run !== candidate) candidate.dispose()
      }
    })
  }

  return {
    host,
    commit,
    preview: (principal: string, method: Method | 'station') =>
      previewers.has(principal) && host.intent(principal) ? forecast(method) : undefined,
    state: () => ({ ...read(run), events: [...events] }),
    closeStation() {
      run.send('closeStation')
      sequenceNumber++
    },
    changeHp(amount: number) {
      run.send('change', amount)
      sequenceNumber++
    },
    advanceToTick: (tick: number) => run.advanceToTick(tick),
    close: () => run.dispose(),
  }
}
