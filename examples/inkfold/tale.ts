import type { Result, AbilitySystem } from 'everlight-engine/gameplay'
import { book, plan, spine, turnOver, type Figure, type Fold, type Notice } from './paper'

export type Order = { revision: number; action: Fold }
export type Painting = {
  at: number
  hp: number
  ink: number
  figures: (Figure & { hp: number })[]
  marks: Notice[]
}
export type Beat =
  | { kind: 'fold'; sheet: Painting; axis: Fold }
  | { kind: 'strike'; sheet: Painting; who: number; cells: number[]; harm: number }
export type Turn = { before: Painting; beats: Beat[]; end: Painting }
function ok<T>(result: Result<T>) {
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    throw Error(JSON.stringify(result))
  return result.value
}
export function tale(saved?: unknown, seed = 317, compiled = plan) {
  const run = saved === undefined ? compiled.create({ seed }) : compiled.restore(saved)
  const api = run.processor(spine)
  const state = run.processor(book)
  const hero = api.actor('Haneul')
  const actor = (id: number) => {
    const value = api.resolveSystem(id)
    if (!value) throw Error('Unbound figure ' + id)
    return value
  }
  function paint(): Painting {
    return {
      at: state.at,
      hp: hero.read('Health'),
      ink: hero.read('Ink'),
      figures: state.foes.map((f) => ({ ...f, hp: actor(f.id).read('Health') })),
      marks: structuredClone(state.marks),
    }
  }
  const declare = () =>
    (state.marks = state.foes.map((f) => ({ from: f.id, cells: [state.at], power: 3 })))
  if (saved === undefined) {
    const shadow = ok(api.createSystem(['Shadow']))
    ok(shadow.grant('Impact'))
    state.foes.push({ id: shadow.id, kind: 'crow', at: 18 })
    declare()
  }
  const grant = (source: AbilitySystem, definition: string) => source.readGrants({ definition })[0]
  function play(order: Order): Turn | undefined {
    if (
      state.phase !== 'turn' ||
      state.revision !== order.revision ||
      !['across', 'down'].includes(order.action)
    )
      return
    const before = paint()
    if (hero.read('Ink') < 1) return
    ok(hero.tryActivate(hero.readGrants()[0]))
    state.revision++
    state.at = turnOver(state.at, order.action)
    for (const foe of state.foes) foe.at = turnOver(foe.at, order.action)
    const beats: Beat[] = [{ kind: 'fold', sheet: paint(), axis: order.action }]
    // Positions turn with the sheet. The impression underneath stays put.
    for (const mark of state.marks) {
      if (!state.foes.some((f) => f.id === mark.from)) continue
      const source = actor(mark.from)
      let harm = 0
      for (const pos of mark.cells) {
        const f = state.foes.find((f) => f.at === pos)
        const target = state.at === pos ? hero : f && actor(f.id)
        if (!target) continue
        const hp = target.read('Health')
        ok(
          source.tryActivate(grant(source, 'Impact'), target, {
            setByCaller: { 'Impact.Change': -mark.power },
          }),
        )
        harm += hp - target.read('Health')
      }
      beats.push({ kind: 'strike', sheet: paint(), who: mark.from, cells: mark.cells, harm })
      state.foes = state.foes.filter((f) => {
        if (actor(f.id).read('Health')) return true
        ok(actor(f.id).dispose())
        return false
      })
    }
    run.advanceToTick(run.tick + 1_000_000)
    state.phase = hero.read('Health') <= 0 ? 'dead' : state.foes.length ? 'turn' : 'cleared'
    declare()
    return { before, beats, end: paint() }
  }
  function preview(order: Order) {
    const branch = tale(run.snapshot(), seed, compiled)
    try {
      return branch.play(order)
    } finally {
      branch.run.dispose()
    }
  }
  return { api, state, run, hero, paint, play, preview }
}
