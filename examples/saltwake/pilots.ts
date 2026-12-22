import { harbor, progress } from './harbor'
import { hulls, watches, type TowerKind } from './fleets'
import { type Lane } from './chart'
export type Strategy = 'idle' | 'repeat' | 'crossfire' | 'lens'
export function voyage(seed: number, style: Strategy, record = false) {
  const h = harbor(undefined, seed)
  const orders: unknown[] = [],
    result: unknown[] = []
  const hullBefore = () => h.light.read('Health')
  let max = 0,
    paid = 0,
    peakTick = 0,
    finalGuns: unknown[] = []
  const build = (spot: number, k: TowerKind) => {
    const t = h.towerAt(spot)
    const command = t
      ? { op: 'upgrade' as const, spot, id: t.id }
      : { op: 'build' as const, kind: k, spot }
    if (h.order(command)) {
      if (record) orders.push({ level: h.state.watch + 1, command })
      paid += h.quote(command).price
    }
  }
  for (let wave = 0; wave < watches.length && !h.terminal(); wave++) {
    const start = hullBefore()
    const challenge = h.arrivals
    const counts = (lane: Lane) =>
      challenge.filter((b) => b.lane === lane).reduce((n, c) => n + hulls[c.hull].hp, 0)
    const n = counts('north') >= counts('south')
    let choices: [number, TowerKind][] = []
    if (style === 'repeat') choices = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i, 'bolt'])
    if (style === 'crossfire')
      choices = [
        [2, 'fire'],
        [5, 'bolt'],
        [5, 'bolt'],
        [2, 'fire'],
        [n ? 3 : 4, 'bolt'],
        [n ? 6 : 7, 'bolt'],
        [n ? 4 : 3, 'bolt'],
        [n ? 7 : 6, 'bolt'],
        [0, 'bolt'],
        [1, 'bolt'],
      ]
    if (style === 'lens')
      choices = [
        [5, 'fire'],
        [2, 'bolt'],
        [n ? 3 : 4, 'lens'],
        [2, 'bolt'],
        [5, 'fire'],
        [n ? 4 : 3, 'lens'],
        [n ? 6 : 7, 'bolt'],
        [n ? 7 : 6, 'bolt'],
      ]
    for (const [spot, k] of choices) build(spot, k)
    h.start()
    for (let i = 0; i < 2200 && h.state.phase === 'sailing'; i++) {
      if (style === 'crossfire' || style === 'lens') {
        const emergency = h.state.fleet
          .filter((b) => progress(b) > 0.57 && h.view(b.lane) > 0)
          .sort((a, b) => progress(b) - progress(a))
        const crown = h.state.fleet.find(
          (b) =>
            b.hull === 'whale' &&
            progress(b) > 0.18 &&
            h.state.towers.some((t) => h.targets(t).some((x) => x.id === b.id)),
        )
        const first = crown ?? emergency[0]
        if (first && h.light.read('Echo') >= 3 && !h.cooldown() && h.ring(first.lane) && record)
          orders.push({ level: h.state.watch + 1, step: i, lane: first.lane })
      }
      h.tick()
      h.events.length = 0
      if (h.state.fleet.length > max) {
        max = h.state.fleet.length
        peakTick = h.run.tick
      }
    }
    if (h.state.phase === 'sailing') throw Error('run stalled')
    finalGuns = h.state.towers.map((t) => [t.spot, t.kind, t.tier, t.tally])
    result.push({
      wave: wave + 1,
      hp: hullBefore(),
      leaks: start - hullBefore(),
      silver: h.light.read('Silver'),
      shots: h.state.kills,
      echo: h.light.read('Echo'),
      bells: h.state.bells,
      finalGuns,
    })
  }
  const summary = {
    seed,
    style,
    outcome: h.state.phase,
    wave: h.state.watch + 1,
    life: hullBefore(),
    kills: h.state.kills,
    time: h.run.tick / 1e6,
    paid,
    silver: h.light.read('Silver'),
    echo: h.light.read('Echo'),
    bells: h.state.bells,
    max,
    peakTick,
    finalGuns,
    result,
    orders,
  }
  h.run.dispose()
  return summary
}
