import { z } from 'zod'
import { compileGame, game as combine, records, rows } from 'everlight-engine/composition'
import { AbilityRuntime, gameplay, gameplayPorts, type GameplayContent } from 'everlight-engine/gameplay'
import { compose, lower, eq, speculate, type Module } from '@everlight/compose'
import { rules } from './abilities'
import { orders } from './commands'
import { chart, voyage, phase } from './voyage'
import {
  buildings,
  hulls,
  lanes,
  reefs,
  watches,
  pointAt,
  interval,
  horizon,
  returnSeconds,
  type Lane,
  type Hull,
  type Point,
} from './content'
export { rules, Ring, Return } from './abilities'

const species = z.enum(Object.keys(hulls) as Hull[])
const count = z.int().nonnegative(),
  identity = z.int().positive()
const ship = z.strictObject({
  id: identity,
  lane: z.enum(lanes),
  d: z.number().nonnegative(),
  hull: species,
})
const post = z.strictObject({
  id: identity,
  spot: count.max(reefs.length - 1),
  kind: z.enum(buildings),
  tier: z.union([z.literal(0), z.literal(1)]),
  priority: z.enum(['near', 'strong']),
  tally: count,
})
const voyageSeed = z.int().positive().max(999999)
const orderSchema = z.discriminatedUnion('op', [
  ship.pick({ lane: true }).extend({ op: z.literal('ring') }),
  post.pick({ spot: true, kind: true }).extend({ op: z.literal('build') }),
  post.pick({ spot: true, id: true }).extend({ op: z.enum(['priority', 'upgrade', 'sell']) }),
])
export type Order = z.infer<typeof orderSchema>
export type Ship = z.infer<typeof ship>
export type Tower = z.infer<typeof post>
const storage = records(
  'Harbor',
  1,
  z
    .strictObject({
      seed: voyageSeed,
      phase: z.enum(['plan', 'sailing', 'paused', 'victory', 'loss']),
      watch: count.max(watches.length - 1),
      departure: count,
      sent: count,
      fleet: z.array(ship).max(256),
      towers: z.array(post).max(reefs.length),
      kills: count,
      escaped: count,
      bells: count,
      lastBreach: species.nullable(),
    })
    .refine(
      (s) =>
        new Set(s.towers.map((t) => t.spot)).size === s.towers.length &&
        new Set([...s.fleet, ...s.towers].map((t) => t.id)).size === s.fleet.length + s.towers.length,
    ),
)
export const abilities = AbilityRuntime.processor()
export const book = rows.rules(storage, {
  ...gameplayPorts(abilities),
  pointAt: rows.port('query', {}, 2, () => pointAt),
  parseOrder: rows.port('query', {}, 1, () => (input: unknown) => orderSchema.safeParse(input).data),
})
export const options = { processors: [abilities, book] }
const initial = {
  phase: 'plan' as const,
  seed: 73,
  watch: 0,
  departure: 0,
  sent: 0,
  kills: 0,
  escaped: 0,
  bells: 0,
  lastBreach: null,
  fleet: [],
  towers: [],
}
export const module = compose(chart, orders, voyage)
const lowerHarbor = (source: Module) => lower(source, { interval, active: eq(phase, 'sailing') })
export const program = lowerHarbor(module)
export function compileHarbor(content: GameplayContent = rules, world = program) {
  return compileGame(combine(gameplay(content), book.declare(initial, world)), options)
}
export const plan = compileHarbor()
export const derive = (source: Module) => compileHarbor(rules, lowerHarbor(source))
export type Pulse = {
  kind: string
  p: Point
  lane?: Lane
  from?: Point
  value?: number
  target?: number
  source?: number
}
type Formation = { at: number; lane: Lane; hull: Hull }
export function harbor(snapshot?: unknown, seed = initial.seed, compiled = plan) {
  const run =
    snapshot === undefined
      ? compiled.create({ seed: voyageSeed.parse(seed) })
      : compiled.restore(upgradeSave(snapshot))
  const api = run.processor(abilities),
    session = run.processor(book),
    state = session.state
  const light = api.actor('Beacon')
  const actor = (id: number) => {
    const current = api.resolveSystem(id)
    if (!current) throw Error('Unregistered fleet member ' + id)
    return current
  }
  const order = (raw: Order) => session.command('order', raw)
  const ring = (lane: Lane) => order({ op: 'ring', lane })
  return {
    state,
    compiled,
    run,
    api,
    light,
    actor,
    order,
    ring,
    base: light,
    cast: ring,
    events: session.events as Pulse[],
    start: () => session.command('start'),
    pause: () => session.command('pause'),
    tick: () => session.step(),
    terminal: () => session.read('terminal') as boolean,
    view: (lane: Lane) => session.read('flow', lane) as number,
    towerAt: (spot: number) => session.read('towerAt', spot) as Tower | undefined,
    health: (ship: Ship) => session.read('health', ship) as number,
    cooldown: () => session.read('cooldown') as number,
    projections: (tower: Tower) => session.read('projections', tower) as Tower[],
    targets: (tower: Tower) => session.read('targets', tower) as Ship[],
    position: (ship: Ship) => session.read('position', ship) as Point,
    progress: (ship: Ship) => session.read('progress', ship) as number,
    quote(raw: Order) {
      const { command, price, reason } = session.read('quote', raw) as {
        command: Order | undefined
        price: number
        reason: string | null
      }
      return { command, price, reason: reason ?? undefined }
    },
    get units() {
      return state.fleet
    },
    get arrivals() {
      return session.read('arrivals') as Formation[]
    },
  }
}
export type Harbor = ReturnType<typeof harbor>
export type Projection = {
  price: number
  range: number
  power: number
  reason?: string
  targets: number[]
  landfalls?: { from: Point; to: Point }[]
  threats?: number
  echo?: number
  prevented?: number
}
export function preview(h: Harbor, raw: Order, steps = horizon * returnSeconds): Projection {
  if (!Number.isSafeInteger(steps) || steps < 0) throw Error('Invalid forecast horizon')
  const { command: o, price, reason } = h.quote(raw)
  const facts: Projection = { price, range: 0, power: 0, reason, targets: [] }
  if (!o) return facts
  if (
    reason &&
    (o.op === 'ring' || (o.op === 'build' ? !!h.towerAt(o.spot) : o.id !== h.towerAt(o.spot)?.id))
  )
    return facts
  const save = h.run.snapshot()
  return speculate(
    () => harbor(save, h.state.seed, h.compiled),
    (fork) => {
      const copy = fork()
      // An unaffordable tower can still be inspected. Credit is confined to
      // the throwaway branch and never changes whether confirmation is legal.
      if (reason && facts.price > copy.light.read('Silver')) copy.light.setBase('Silver', facts.price)
      if (o.op === 'sell') {
        facts.range = copy.actor(o.id).read('Reach')
        facts.power = copy.actor(o.id).read('Power')
        return facts
      }
      if (!copy.order(o)) return facts
      if (o.op === 'ring') {
        const rival = fork()
        for (const test of [copy, rival]) {
          if (test.state.phase === 'paused') test.pause()
          for (let i = 0; i < steps; i++) test.tick()
        }
        facts.landfalls = h.state.fleet
          .filter((b) => b.lane === o.lane)
          .flatMap((b) => {
            const end = copy.state.fleet.find((other) => other.id === b.id)
            return end ? [{ from: h.position(b), to: copy.position(end) }] : []
          })
        facts.threats = copy.state.fleet.length
        facts.echo = copy.light.read('Echo')
        facts.prevented = copy.light.read('Health') - rival.light.read('Health')
      } else {
        const tower = copy.towerAt(o.spot)!
        const self = copy.actor(tower.id)
        facts.range = self.read('Reach')
        facts.power = self.read('Power')
        facts.targets =
          tower.kind === 'lens'
            ? copy.state.towers.filter((t) => copy.projections(t).includes(tower)).map((t) => t.id)
            : copy.targets(tower).map((b) => b.id)
      }
      return facts
    },
  )
}

// Recognize the exact serialized release of the old static rules (f9e4aa14).
// This is a format discriminator. The engine still validates the run and GAS.
function previousProgram(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('data' in value) ||
    !value.data ||
    typeof value.data !== 'object' ||
    !('hulls' in value.data)
  )
    return false
  const text = JSON.stringify(value)
  if (text?.length !== 68671) return false
  let a = 0,
    b = 0
  for (let i = 0; i < text.length; i++) {
    a = (Math.imul(31, a) + text.charCodeAt(i)) >>> 0
    b = (Math.imul(131, b) + text.charCodeAt(i)) >>> 0
  }
  return a === 2967248721 && b === 3849537109
}

export function upgradeSave(snapshot: unknown): unknown {
  if (!snapshot || typeof snapshot !== 'object' || !('game' in snapshot)) return snapshot
  const game = snapshot.game
  if (!game || typeof game !== 'object' || !('processors' in game) || !Array.isArray(game.processors))
    return snapshot
  const saved = game.processors.find((p) => p?.id === book.id)
  const params = saved?.parameters
  if (!params) return snapshot
  const legacy = Object.hasOwn(params, 'phase')
  if (!legacy && !previousProgram(params.program)) return snapshot
  const processors = game.processors.map((p) =>
    p === saved
      ? { ...p, parameters: legacy ? { initial: params, program } : { ...params, program } }
      : p,
  )
  return { ...snapshot, game: { ...game, processors } }
}
