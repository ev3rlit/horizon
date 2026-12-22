import type { rows as r } from 'everlight-engine/composition'
import type { Point } from '../path.js'
import type { defense } from './compile.js'
import type { State, Defense, Unit, Member, Lane, Tower, Order, Pulse } from './model.js'

type Game<C extends Defense> = ReturnType<typeof defense<C>>
export function open<C extends Defense>(
  game: Game<C>,
  snapshot?: unknown,
  seed = game.config.seed,
  compiled: Game<C>['plan'] = game.plan,
) {
  const config = game.config
  const run: ReturnType<Game<C>['plan']['create']> =
    snapshot === undefined
      ? compiled.create({ seed: game.seed.parse(seed) })
      : compiled.restore(snapshot)
  const api = run.processor(game.abilities),
    session: r.RuleSession<State<C>> = run.processor(game.book)
  const actor = (id: number) => {
    const owner = api.resolveSystem(id)
    if (!owner) throw Error('Unknown actor ' + id)
    return owner
  }
  function quote(raw: Order<C>) {
    const { command, price, reason } = session.read('quote', raw) as {
      command?: Order<C>
      price: number
      reason: string | null
    }
    return { command, price, reason: reason ?? undefined }
  }
  const order = (raw: Order<C>) => session.command('order', raw)
  return {
    game,
    compiled,
    run,
    api,
    actor,
    quote,
    order,
    state: session.state,
    base: api.actor(config.base.id),
    events: session.events as Pulse<C>[],
    start: () => session.command('start'),
    pause: () => session.command('pause'),
    tick: () => session.step(),
    cast: (lane: Lane<C>) => order({ op: config.keys.cast, lane }),
    terminal: () => session.read('terminal') as boolean,
    view: (lane: Lane<C>) => session.read('flow', lane) as number,
    cooldown: () => session.read('cooldown') as number,
    health: (u: Unit<C>) => session.read('health', u) as number,
    position: (u: Unit<C>) => session.read('position', u) as Point,
    progress: (u: Unit<C>) => session.read('progress', u) as number,
    towerAt: (spot: number) => session.read('towerAt', spot) as Tower<C> | undefined,
    projections: (t: Tower<C>) => session.read('projections', t) as Tower<C>[],
    targets: (t: Tower<C>) => session.read('targets', t) as Unit<C>[],
    get arrivals() {
      return session.read('arrivals') as (Member<C> & { at: number })[]
    },
    get units() {
      return session.state[config.keys.units as C['keys']['units']] as Unit<C>[]
    },
  }
}
export type Session<C extends Defense> = ReturnType<typeof open<C>>
export type Forecast = {
  price: number
  range: number
  power: number
  reason?: string
  targets: number[]
  paths?: { from: Point; to: Point }[]
  threats?: number
  energy?: number
  prevented?: number
}

// Reuse the exact plan, including derived features. Only the speculative
// branch receives temporary credit for inspecting unaffordable purchases.
export function forecast<C extends Defense>(h: Session<C>, raw: Order<C>, steps: number): Forecast {
  if (!Number.isSafeInteger(steps) || steps < 0) throw Error('Invalid forecast horizon')
  const { command: o, price, reason } = h.quote(raw)
  const facts: Forecast = { price, range: 0, power: 0, reason, targets: [] }
  if (
    !o ||
    (reason && ('lane' in o || ('id' in o ? o.id !== h.towerAt(o.spot)?.id : !!h.towerAt(o.spot))))
  )
    return facts
  const save = h.run.snapshot()
  const branch = () => open(h.game, save, h.state.seed, h.compiled)
  const copy = branch()
  const { currency, energy } = h.game.config.economy
  try {
    if (reason && price > copy.base.read(currency)) copy.base.setBase(currency, price)
    if (o.op === 'sell' && 'id' in o) {
      facts.range = copy.actor(o.id).read('Reach')
      facts.power = copy.actor(o.id).read('Power')
      return facts
    }
    if (!copy.order(o)) return facts
    if ('lane' in o) {
      const rival = branch()
      try {
        for (const test of [copy, rival]) {
          if (test.state.phase === 'paused') test.pause()
          for (let i = 0; i < steps; i++) test.tick()
        }
        facts.paths = h.units
          .filter((u) => u.lane === o.lane)
          .flatMap((u) => {
            const end = copy.units.find((other) => other.id === u.id)
            return end ? [{ from: h.position(u), to: copy.position(end) }] : []
          })
        facts.threats = copy.units.length
        facts.energy = copy.base.read(energy)
        facts.prevented = copy.base.read('Health') - rival.base.read('Health')
      } finally {
        rival.run.dispose()
      }
    } else {
      const t = copy.towerAt(o.spot)!
      facts.range = copy.actor(t.id).read('Reach')
      facts.power = copy.actor(t.id).read('Power')
      facts.targets = h.game.config.towers[t.kind].aura
        ? copy.state.towers.filter((g) => copy.projections(g).includes(t)).map((g) => g.id)
        : copy.targets(t).map((u) => u.id)
    }
    return facts
  } finally {
    copy.run.dispose()
  }
}
