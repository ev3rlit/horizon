import { upgradeSave } from './saves'
import type { Lane, Point } from './chart'
import { abilities, book, plan, voyageSeed, type Order, type Ship, type Tower } from './charter'
import type { Formation } from './fleets'

export type Pulse = {
  kind:
    | 'ring'
    | 'arrival'
    | 'loss'
    | 'victory'
    | 'fire'
    | 'bolt'
    | 'sink'
    | 'build'
    | 'upgrade'
    | 'sell'
    | 'launch'
    | 'harvest'
    | 'crown'
    | 'alarm'
    | 'brace'
  p: Point
  lane?: Lane
  from?: Point
  value?: number
  target?: number
  source?: number
}
export type { Order }
export type Offer = { price: number; range: number; power: number; reason?: string }
export function harbor(snapshot?: unknown, seed = 73, compiled = plan) {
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
  const terminal = () => session.read('terminal') as boolean
  const view = (lane: Lane) => session.read('flow', lane) as number
  const towerAt = (spot: number) => session.read('towerAt', spot) as Tower | undefined
  const events = session.events as Pulse[]
  const health = (b: Ship) => session.read('health', b) as number
  const cooldown = () => session.read('cooldown') as number
  const projections = (source: Tower) => session.read('projections', source) as Tower[]
  const start = () => session.command('start')
  const pause = () => session.command('pause')
  const position = (ship: Ship) => session.read('position', ship) as Point
  const progress = (ship: Ship) => session.read('progress', ship) as number
  function quote(raw: Order) {
    const { command, price, reason } = session.read('quote', raw) as {
      command: Order | undefined
      price: number
      reason: string | null
    }
    return { command, price, reason: reason ?? undefined }
  }
  const order = (raw: Order) => session.command('order', raw)
  const ring = (lane: Lane) => order({ op: 'ring', lane })
  const targets = (tower: Tower) => session.read('targets', tower) as Ship[]
  const tick = () => session.step()
  return {
    state,
    compiled,
    run,
    api,
    light,
    actor,
    cooldown,
    health,
    position,
    progress,
    events,
    start,
    tick,
    view,
    order,
    ring,
    quote,
    pause,
    targets,
    towerAt,
    terminal,
    projections,
    get arrivals() {
      return session.read('arrivals') as Formation[]
    },
  }
}
export type Harbor = ReturnType<typeof harbor>
