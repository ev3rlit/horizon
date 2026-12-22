import { channels, type Point } from './chart'
import { harbor, position, type Harbor, type Order, type Offer } from './harbor'
import { horizon, returnSeconds } from './fleets'

export type Projection = Offer & {
  targets: number[]
  landfalls?: { from: Point; to: Point }[]
  threats?: number
  echo?: number
  prevented?: number
}
export function preview(h: Harbor, raw: Order): Projection {
  const { command: o, price, reason } = h.quote(raw)
  const facts: Projection = { price, range: 0, power: 0, reason, targets: [] }
  if (!o) return facts
  if (
    reason &&
    (o.op === 'ring' || (o.op === 'build' ? !!h.towerAt(o.spot) : o.id !== h.towerAt(o.spot)?.id))
  )
    return facts
  const save = h.run.snapshot()
  const copy = harbor(save, h.state.seed, h.compiled)
  try {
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
      const duration = horizon * returnSeconds
      const rival = harbor(save, h.state.seed, h.compiled)
      try {
        for (const test of [copy, rival]) {
          if (test.state.phase === 'paused') test.pause()
          for (let i = 0; i < duration; i++) test.tick()
        }
        facts.landfalls = h.state.fleet
          .filter((b) => b.lane === o.lane)
          .flatMap((b) => {
            const end = copy.state.fleet.find((other) => other.id === b.id)
            return end ? [{ from: position(b), to: channels[end.lane].at(end.d) }] : []
          })
        facts.threats = copy.state.fleet.length
        facts.echo = copy.light.read('Echo')
        facts.prevented = copy.light.read('Health') - rival.light.read('Health')
      } finally {
        rival.run.dispose()
      }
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
  } finally {
    copy.run.dispose()
  }
}
