import type { Result, AbilitySystem } from 'everlight-engine/gameplay'
import { impact } from 'everlight-engine/gameplay/spells'
import {
  book,
  Brush,
  Draw,
  Rest,
  Step,
  Thorn,
  plan,
  spine,
  creaseCost,
  order as orderSchema,
  type Order,
  type Figure,
  type Notice,
} from './paper'
import { column, row, distance, side, turnOver, type Fold } from './grid'
import { chapters, charms, masks, paths, stage, threats, type PathChoice } from './journey'

export type { Order }
export type Move<T extends Order = Order> = T extends Order ? Omit<T, 'revision'> : never
export type Painting = {
  at: number
  hp: number
  ink: number
  turn: number
  figures: (Figure & { hp: number; wet: boolean; thorn: boolean })[]
  marks: (Notice & { danger: number })[]
  wells: number[]
}
export type Hit = { id: number; at: number; damage: number; fallen: boolean }
type Change = { sheet: Painting; hits: Hit[]; cells: number[] }
export type Beat = Change &
  (
    | { kind: 'fold'; axis: Fold }
    | { kind: 'strike' | 'echo' | 'skip'; who: number }
    | { kind: 'cut' | 'rest' | 'step' | 'well' | 'fog' | 'thorn' }
  )
export type Turn = { before: Painting; beats: Beat[]; end: Painting }
export const fogTurn = 7
function ok<T>(result: Result<T>) {
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    throw Error(JSON.stringify(result))
  return result.value
}
function drawPaths(hero: AbilitySystem, route: PathChoice[]) {
  const draw = (size: number) => {
    ok(hero.apply(Draw.id))
    return Math.floor(hero.read('Die') * size)
  }
  const available = charms.filter((c) => !route.some((r) => r.charm === c))
  const offer = (path: PathChoice['path']): PathChoice => ({
    path,
    charm: available.splice(draw(available.length), 1)[0],
    rotation: draw(4),
    reverse: !!draw(2),
  })
  return [offer('brook'), offer('pass')]
}

// Only replay the small reward stream at the external bookmark boundary.
// Never consume a die or issue an order on the resumed timeline.
export function checkPaths(game: Tale) {
  const { seed, route, offers } = game.state
  if (!route.length && !offers.length) {
    if (game.api.randomCursor !== 0) throw Error('Mismatched draw count')
    return
  }
  const probe = plan.create({ seed })
  try {
    const hero = probe.processor(spine).actor('Haneul')
    const same = (a: PathChoice, b: PathChoice) =>
      a.path === b.path && a.charm === b.charm && a.rotation === b.rotation && a.reverse === b.reverse
    for (const [i, taken] of route.entries()) {
      const pair = drawPaths(hero, route.slice(0, i))
      if (!pair.some((p) => same(p, taken))) throw Error('Unissued path')
    }
    if (offers.length && !drawPaths(hero, route).every((p, i) => same(p, offers[i])))
      throw Error('Unissued offer')
    if (probe.processor(spine).randomCursor !== game.api.randomCursor)
      throw Error('Mismatched draw count')
  } finally {
    probe.dispose()
  }
}
export function tale(saved?: unknown, seed = 317, compiled = plan) {
  if (saved === undefined && (!Number.isSafeInteger(seed) || seed < 1 || seed > 999999))
    throw Error('Invalid journey seed')
  const run = saved === undefined ? compiled.create({ seed }) : compiled.restore(saved)
  const api = run.processor(spine),
    state = run.processor(book)
  const hero = api.actor('Haneul')
  const actor = (id: number) => {
    const value = api.resolveSystem(id)
    if (!value) throw Error('Unbound figure ' + id)
    return value
  }
  const grant = (source: AbilitySystem, id: string) => source.readGrants({ definition: id })[0]
  // The mark shows the damage the crane would take on this cell. Its
  // modifiers are the same ones used during the corresponding reaction.
  const danger = (m: Notice) =>
    Math.max(
      0,
      m.power -
        actor(m.from).read('Vulnerable') -
        hero.read('Guard') -
        (hero.readTagCount('Paper.Folded') ? hero.read('Silk') : 0),
    )
  function paint(): Painting {
    return {
      at: state.at,
      hp: hero.read('Health'),
      ink: hero.read('Ink'),
      turn: state.turn,
      figures: state.foes.map((f) => {
        const a = actor(f.id)
        return {
          ...f,
          hp: a.read('Health'),
          wet: !!a.readTagCount('Ink.Wet'),
          thorn: !!a.readTagCount('Ink.Thorn'),
        }
      }),
      marks: state.marks
        .filter((m) => api.resolveSystem(m.from))
        .map((m) => ({ ...m, cells: [...m.cells], danger: danger(m) })),
      wells: [...state.wells],
    }
  }
  const targets = (): Notice[] =>
    state.foes.map((f, i) => ({
      from: f.id,
      cells: threats(f.kind, state.at, state.turn, (state.route.at(-1)?.rotation ?? 0) + i),
      power: masks[f.kind].power,
    }))
  function enter() {
    const next = stage(state.route)
    state.at = next.bird
    state.turn = 1
    state.origin = state.moves
    state.wells = [...next.wells]
    for (const [kind, at] of next.foes) {
      const shadow = ok(api.createSystem(['Shadow']))
      ok(shadow.setBase('Health', masks[kind].hp))
      ok(shadow.grant(impact.id))
      state.foes.push({ id: shadow.id, kind, at })
    }
    state.marks = targets()
    state.phase = 'turn'
  }
  function crossroads() {
    state.offers = drawPaths(hero, state.route)
    state.phase = 'cleared'
  }
  function choose(index: number, revision: number) {
    if (state.phase !== 'cleared' || state.revision !== revision || !Number.isInteger(index))
      return false
    const choice = state.offers[index]
    if (!choice) return false
    const gift = paths[choice.path]
    ok(hero.applySet('Talisman.' + choice.charm, { sourceObject: choice.path }))
    ok(hero.setBase('Health', hero.read('Health') + gift.hp))
    ok(hero.setBase('Ink', hero.read('Ink') + gift.ink + hero.read('Dew')))
    state.route.push(choice)
    state.revision++
    state.offers = []
    enter()
    return true
  }
  function reason(move: Order): string | undefined {
    if (!orderSchema.safeParse(move).success) return '알 수 없는 수입니다.'
    if (state.phase !== 'turn' || move.revision !== state.revision) return '이미 끝난 수입니다.'
    switch (move.action) {
      case 'across':
      case 'down':
        return hero.read('Ink') < creaseCost ? '먹이 모자랍니다. 걷거나 먹을 가세요.' : undefined
      case 'rest':
        return
      case 'cut':
      case 'step': {
        const pos = move.cell
        const enemy = state.foes.find((f) => f.at === pos)
        const d = distance(state.at, pos)
        if (move.action === 'cut') {
          if (!enemy) return '붓끝이 닿을 적을 고르세요.'
          if (d > hero.read('Reach')) return '붓끝이 닿지 않습니다.'
          return
        }
        if (enemy || !d) return '빈칸만 밟을 수 있습니다.'
        if (
          d !== 1 &&
          !(
            hero.read('Diagonal') &&
            Math.abs(column(pos) - column(state.at)) === 1 &&
            Math.abs(row(pos) - row(state.at)) === 1
          )
        )
          return '한 번에 한 칸만 걸을 수 있습니다.'
        return
      }
      default:
        return '알 수 없는 수입니다.'
    }
  }
  function options() {
    const revision = state.revision
    const moves: Order[] = [
      { action: 'across', revision },
      { action: 'down', revision },
      { action: 'rest', revision },
    ]
    for (let cell = 0; cell < side * side; cell++)
      moves.push({ action: state.foes.some((f) => f.at === cell) ? 'cut' : 'step', cell, revision })
    return moves.filter((m) => !reason(m))
  }
  function play(order: Order): Turn | undefined {
    if (reason(order)) return
    const before = paint()
    const beats: Beat[] = []
    const hp = (unit: AbilitySystem) => unit.read('Health')
    function hit(
      source: AbilitySystem,
      at: number,
      amount: number,
      cause: string,
      stroke = impact.id,
    ): Hit | undefined {
      const f = state.foes.find((f) => f.at === at)
      const target = at === state.at ? hero : f && actor(f.id)
      if (!target || !hp(target)) return
      const prev = hp(target)
      if (amount > 0)
        ok(
          source.tryActivate(grant(source, stroke), target, {
            setByCaller: { 'Impact.Change': -amount },
            combat: {
              sourceObject: cause,
              hit: { targetId: target.id, point: [column(at), 0, row(at)] },
            },
          }),
        )
      const damage = prev - hp(target)
      if (target === hero) {
        state.received += damage
        if (!hp(hero)) state.cause = cause
      }
      return { id: target.id, at, damage, fallen: !hp(target) }
    }
    // An entire mark resolves against one formation. Only then remove the
    // fallen and process each echo in order. Removed archers cannot fire.
    function reap() {
      const burst = hero.read('Burst')
      const queue: Figure[] = []
      function collect() {
        state.foes = state.foes.filter((f) => {
          if (hp(actor(f.id))) return true
          ok(actor(f.id).dispose())
          state.kills++
          if (burst) queue.push(f)
          return false
        })
      }
      collect()
      for (const f of queue) {
        const near = state.foes.filter((k) => distance(f.at, k.at) <= 2)
        if (!near.length) continue
        const hits = near.map((k) => hit(hero, k.at, burst, '산울림')!)
        beats.push({ kind: 'echo', who: f.id, cells: hits.map((h) => h.at), hits, sheet: paint() })
        collect()
      }
    }
    state.revision++
    state.moves++
    switch (order.action) {
      case 'across':
      case 'down': {
        // The first grant is the selected fold declaration. A derived crease
        // can replace it without mutating the other grants or changing the AI.
        ok(hero.tryActivate(hero.readGrants()[0]))
        state.folds++
        state.at = turnOver(state.at, order.action)
        for (const f of state.foes) f.at = turnOver(f.at, order.action)
        beats.push({ kind: 'fold', axis: order.action, sheet: paint(), cells: [], hits: [] })
        break
      }
      case 'cut': {
        const wound = hit(hero, order.cell, hero.read('Edge'), '붓끝', Brush.id)!
        if (!wound.fallen && hero.read('Bleed')) ok(actor(wound.id).apply(Thorn.id, { source: hero }))
        beats.push({ kind: 'cut', sheet: paint(), hits: [wound], cells: [order.cell] })
        reap()
        break
      }
      case 'rest': {
        ok(hero.tryActivate(grant(hero, Rest.id)))
        beats.push({ kind: 'rest', sheet: paint(), hits: [], cells: [state.at] })
        break
      }
      case 'step': {
        ok(hero.tryActivate(grant(hero, Step.id)))
        state.at = order.cell
        beats.push({ kind: 'step', sheet: paint(), hits: [], cells: [state.at] })
        break
      }
    }
    if (state.wells.includes(state.at)) {
      state.wells = state.wells.filter((p) => p !== state.at)
      ok(hero.setBase('Health', hp(hero) + 1 + 2 * hero.read('Dew')))
      ok(hero.setBase('Ink', hero.read('Ink') + 1))
      beats.push({ kind: 'well', sheet: paint(), hits: [], cells: [state.at] })
    }
    for (const mark of state.marks) {
      if (!hp(hero)) break
      const source = state.foes.find((f) => f.id === mark.from)
      if (!source) {
        beats.push({ kind: 'skip', who: mark.from, cells: mark.cells, sheet: paint(), hits: [] })
        continue
      }
      const hits: Hit[] = []
      const folded = hero.readTagCount('Paper.Folded') > 0
      for (const at of mark.cells) {
        const f = state.foes.find((f) => f.at === at)
        const power = f
          ? mark.power +
            actor(f.id).read('Vulnerable') +
            hero.read('Transfer') +
            (folded ? hero.read('Seal') : 0)
          : danger(mark)
        const wound = hit(actor(source.id), at, power, masks[source.kind].name)
        if (wound) hits.push(wound)
      }
      beats.push({ kind: 'strike', who: source.id, cells: mark.cells, hits, sheet: paint() })
      reap()
    }
    const last = paint()
    // One logical second is one completed move. Neither drawing nor the
    // animation clock advances the model. Periods settle before expiration.
    run.advanceToTick(run.tick + 1_000_000)
    const delayed: Hit[] = last.figures.flatMap((f) => {
      const life = hp(actor(f.id))
      return life < f.hp ? [{ id: f.id, at: f.at, damage: f.hp - life, fallen: !life }] : []
    })
    if (delayed.length) {
      beats.push({ kind: 'thorn', hits: delayed, cells: delayed.map((h) => h.at), sheet: paint() })
      reap()
    }
    if (state.foes.length && state.turn >= fogTurn && hp(hero)) {
      const wound = hit(hero, state.at, 1, '달그늘')!
      beats.push({ kind: 'fog', hits: [wound], cells: [state.at], sheet: paint() })
    }
    state.turn++
    state.marks = []
    if (!hp(hero)) state.phase = 'dead'
    else if (state.foes.length) state.marks = targets()
    else if (state.route.length === chapters.length - 1) state.phase = 'won'
    else crossroads()
    return { before, beats, end: paint() }
  }
  function preview(order: Order) {
    if (reason(order)) return
    const branch = tale(run.snapshot(), state.seed, compiled)
    try {
      return branch.play(order)
    } finally {
      branch.run.dispose()
    }
  }
  function previewPath(index: number, revision: number): Painting | undefined {
    if (state.phase !== 'cleared' || revision !== state.revision || !state.offers[index]) return
    const branch = tale(run.snapshot(), state.seed, compiled)
    try {
      if (branch.choose(index, revision)) return branch.paint()
    } finally {
      branch.run.dispose()
    }
  }
  if (saved === undefined) {
    state.seed = seed
    enter()
  } else
    try {
      const formation = stage(state.route)
      const total = state.route.reduce(
        (n, _, i) => n + stage(state.route.slice(0, i)).foes.length,
        formation.foes.length,
      )
      if (
        state.kills + state.foes.length !== total ||
        state.wells.some((cell) => !formation.wells.includes(cell)) ||
        run.tick !== state.moves * 1_000_000 ||
        state.seed !== run.initialSeed ||
        api.resources().owners !== 1 + state.foes.length ||
        state.foes.some((f) => f.id === hero.id || actor(f.id).read('Health') <= 0) ||
        (state.phase === 'turn') !== (!!hero.read('Health') && state.foes.length > 0) ||
        (state.phase === 'dead') !== (hero.read('Health') === 0) ||
        (state.phase === 'won') !==
          (state.route.length === chapters.length - 1 && !state.foes.length && !!hero.read('Health')) ||
        (state.phase === 'turn'
          ? JSON.stringify(state.marks) !== JSON.stringify(targets())
          : state.marks.length) ||
        charms.some(
          (key) =>
            Boolean(hero.readTagCount('Charm.' + key)) !== state.route.some((v) => v.charm === key),
        )
      )
        throw Error('Inconsistent book')
    } catch (error) {
      run.dispose()
      throw error
    }
  return { state, hero, api, run, paint, play, preview, options, reason, choose, previewPath }
}
export type Tale = ReturnType<typeof tale>
