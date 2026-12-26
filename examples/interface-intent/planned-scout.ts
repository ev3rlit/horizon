import {
  comparePlans,
  compileInterface,
  createDelegationHost,
  previewPlan,
  type DelegationOutcome,
  type PlanComparison,
  type DelegationReview,
} from 'everlight-engine/interface'
import { compileWorlds } from 'everlight-engine/worlds'
import { EngineFault, ref, type Ref } from '../../packages/engine/src/composition/index.js'
import { compileRecovery, hp, type Method } from './scout-domain.js'
import { scoutSpec } from './scout.js'

function battle(initial: number) {
  const { world, predicate } = compileRecovery({ initial })
  const plan = compileWorlds({
    version: 1,
    definitions: [{ id: 'battle', game: world.ir.game, clock: { source: 'manual', hz: 10 } }],
  })
  return { predicate, plan }
}
const normal = battle(50)
const view = compileInterface(scoutSpec)
const throughUs = 1_000_000
const expiresUs = throughUs
const limits = { potions: 1, mana: 0 }
const effects = { consumed: 'capture', healed: 'capture', resolved: 'capture' } as const
type Comparison = PlanComparison<
  Method,
  {
    hp: number
    score: number
    available: boolean
    satisfied: boolean
    cost: { potions: number; mana: number }
  }
>
type Search = { strategy?: 'explicit' | 'best'; order?: readonly Method[]; limit?: number }

/** The owner holds this session. A consuming view receives only the authorized port,
 * the comparison and the cost summary, never a delegate or World handle. */
export function openPlannedScout(initial = 50) {
  const { plan, predicate } = initial === 50 ? normal : battle(initial)
  function satisfied(read: (field: Ref) => number) {
    const output = predicate.evaluate({ read })
    if (!output.ok) throw new EngineFault(output.error)
    return output.value
  }

  const runtime = plan.create()
  const main = runtime.instantiate('battle', 'main', 73)
  const events: string[] = []
  const publicId = crypto.randomUUID()
  let commit = 0
  let count = 0
  // The owner maintains a replaceable buffer before publishing the next step's inputs.
  let pending: number[] = []
  let last: { commit: number; damage: number[]; options: Search; result: Comparison } | undefined
  let consent: DelegationReview | undefined
  let running = false
  const read = (field: Ref) => runtime.read(main, field)
  const stamp = () => ({ commit, timeUs: runtime.snapshot(main).simulation.tick })
  const state = () => ({
    ...stamp(),
    generation: main.generation,
    hp: read(hp),
    maxHp: read(ref('Scout', 'maxHp')),
    potions: read(ref('Scout', 'potions')),
    mana: read(ref('Scout', 'mana')),
    satisfied: satisfied(read),
    events: [...events],
  })
  runtime.subscribe(main, ({ output }) => events.push(output.name))
  runtime.start(main)
  const port = view.open({
    run: publicId,
    generation: main.generation,
    reads: predicate.reads,
    stamp,
    read: (name) => read(ref('Scout', name)),
    condition: () => satisfied(read),
    access: () => ({ subject: 'Ada', revision: 1, fields: Object.keys(scoutSpec.fields), actions: [] }),
    act: () => false,
  })
  const current = () =>
    last &&
    last.commit === commit &&
    last.damage.length === pending.length &&
    last.damage.every((v, i) => v === pending[i])
  const host = createDelegationHost({
    publicId,
    lineage: crypto.randomUUID(),
    grant: 'Recovery',
    owner: 'Ada',
    delegate: 'Helper',
    actor: 'Scout',
    generation: main.generation,
    clock: 'battle',
    startUs: 0,
    expiresUs,
    throughUs,
    definition: 'recover@1',
    intent: { id: 'recover', revision: 1, arguments: { percent: 80 } },
    rules: 'battle@1',
    mode: 'fixed',
    limits,
    requests: 1,
    prerequisites: ['check'],
    replacements: 0,
    access: { Ada: { read: true, edit: [] }, Helper: { read: true, edit: [], execute: true } },
    validate: (intent) => intent.arguments.percent === 80,
    generate: () => [
      {
        id: 'Heal',
        step: 'heal',
        replacements: [],
        candidates: [
          {
            action: 'potion',
            target: 'Scout',
            value: 1,
            version: 1,
            requires: ['check'],
            limits,
            effects: [...scoutSpec.actions.potion.effects],
          },
        ],
      },
    ],
    inspect(step) {
      const source = state()
      const available =
        consent && current() && last?.result.selected === step.action && source.potions > 0
      return {
        allowed: step.action === 'potion' && step.target === 'Scout',
        available: !!available,
        satisfied: source.satisfied,
        passed: available ? ['check'] : [],
        cost: { potions: 1, mana: 0 },
        timeUs: source.timeUs,
      }
    },
  })
  function compare(options: Search = {}): Comparison {
    const { strategy = 'best', order = ['potion', 'spell'], limit = 2 } = options
    if (
      !['best', 'explicit'].includes(strategy) ||
      order.length !== 2 ||
      !order.includes('potion') ||
      !order.includes('spell')
    )
      throw new RangeError('search')
    const saved = runtime.snapshot(main)
    const damage = [...pending]
    const before = state()
    const result = comparePlans(
      {
        strategy:
          strategy === 'best' ? { kind: 'best', prefer: 'max' } : { kind: 'explicit', id: 'potion' },
        limit,
        limits,
        orders: host.read().orders,
      },
      order.map((id) => ({ id })),
      ({ id }) => {
        const report = previewPlan(
          plan,
          saved,
          {
            steps: 1,
            inputs: [
              ...damage.map((amount) => ({ step: 0, event: 'change', value: -amount })),
              { step: 0, event: id },
            ],
          },
          effects,
        )
        count++
        const values = report.inspection.values
        const hp = values['Scout.hp']
        return {
          hp,
          score: hp,
          available: report.requests.some((r) => r.output.name === 'healed'),
          satisfied: satisfied((field) => values['Scout.' + field.component]),
          cost: {
            potions: before.potions - values['Scout.potions'],
            mana: before.mana - values['Scout.mana'],
          },
        }
      },
    )
    if (consent && result.selected !== consent.selected.action) consent = undefined
    last = { commit, damage, options: { strategy, order: [...order], limit }, result }
    return result
  }
  function sorted(reverse: boolean) {
    const rows = last?.result.candidates.slice() ?? []
    return rows.sort((a, b) => (reverse ? -1 : 1) * (a.hp - b.hp))
  }
  function approve() {
    const ticket = host.review('Ada', 'Heal')
    if (
      !ticket ||
      consent ||
      !current() ||
      state().satisfied ||
      last?.result.selected !== ticket.selected.action
    )
      return false
    // The fixed grant covers the command. A change in preceding inputs still needs a new preview and consent.
    if (!host.read().plans[0].approved && !host.approve('Ada', ticket)) return false
    consent = ticket
    return true
  }
  async function apply() {
    if (running) return 'conflict'
    const prior = host.order('Ada', 'R1')
    if (prior) return prior.status
    if (!last) return 'rejected'
    if (!current()) {
      compare(last.options)
      return 'stale'
    }
    if (
      !consent ||
      last.result.selected !== consent.selected.action ||
      !host.check('Helper', consent, 'check')
    )
      return 'rejected'
    const accepted = host.submit('Helper', 'R1', consent)
    if (accepted !== 'accepted') return accepted
    running = true
    try {
      const status = await host.commit('Helper', 'R1', ({ id, review }, quote): DelegationOutcome => {
        // Reissue only the admitted command on the owner. The predicted world is never installed.
        if (!current() || review.selected.action !== 'potion' || quote.mana !== 0)
          return { status: 'rejected' }
        const before = state()
        for (const amount of pending) runtime.post(main, 'change', -amount)
        runtime.post(main, review.selected.action)
        runtime.step(main)
        pending = []
        commit++
        const after = state()
        const cost = { potions: before.potions - after.potions, mana: before.mana - after.mana }
        const actual = events.slice(before.events.length)
        if (
          !after.satisfied ||
          cost.potions !== 1 ||
          cost.mana !== 0 ||
          actual.length !== 2 ||
          actual[0] !== 'consumed' ||
          actual[1] !== 'healed'
        )
          return { status: 'unknown' }
        return {
          status: 'applied',
          evidence: {
            status: 'applied',
            peer: 'Helper',
            message: { id, review },
            receipt: { commit, hp: after.hp, events: actual },
            cost,
            effects: ['potions.consume', 'hp.add', ...actual.map((name) => name + '.emit')],
            atUs: after.timeUs,
            commit,
          },
        }
      })
      port.refresh()
      return status
    } finally {
      running = false
    }
  }
  return {
    port,
    host,
    expiresUs,
    throughUs,
    compare,
    sorted,
    state,
    approve,
    apply,
    simulations: () => count,
    approved: () =>
      !!consent &&
      !!current() &&
      host.review('Ada', 'Heal') === consent &&
      last?.result.selected === consent.selected.action,
    replaceDamage(values: readonly number[]) {
      if (running || values.length >= 256 || !values.every((n) => Number.isSafeInteger(n) && n >= 0))
        throw new RangeError('damage')
      const next = [...values]
      if (next.length !== pending.length || next.some((n, i) => n !== pending[i])) consent = undefined
      pending = next
    },
    close() {
      port.close()
      runtime.close()
    },
  }
}
