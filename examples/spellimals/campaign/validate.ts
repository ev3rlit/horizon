import { initialMember } from '../content/animals'
import { chapterOrder, crossing, escort, canStart, quests, signals, tracks } from '../content/quests'
import { products } from '../content/shop'
import { springs } from '../content/springs'
import { wildlife } from '../content/wild'
import { validOrders } from '../encounters/orders'
import { stories } from '../content/stories'
import { same } from '../encounters/input'
import { completed, validPosition } from '../field/model'
import { checkEquipment, checkParty, playerName } from './inventory'
import { puzzleSolved } from './progression'
import { requireRule } from './rules'
import { token, travelSchema, type MemberId, type QuestId, type Travel } from './types'

const distinct = (xs: unknown[]) => new Set(xs).size === xs.length
const prefix = (actual: string[], expected: string[]) => actual.every((v, i) => expected[i] === v)

function progress(t: Travel, done: ReadonlySet<QuestId>) {
  requireRule((t.quest === null) === (t.step === 'idle'))
  if (!t.quest) {
    requireRule(!t.puzzle && !t.clues.length)
    return
  }
  requireRule(canStart(t.quest, done) && distinct(t.clues) && t.clues.every((id) => t.seen.includes(id)))
  const q = quests[t.quest]
  const after = t.step === 'after' || t.step === 'report'
  if (q.encounter) {
    const clues = q.clues.filter((id) => t.clues.includes(id))
    const enough = clues.length >= (q.id === 'Q01' ? 1 : q.clues.length)
    requireRule(enough === (t.step !== 'investigate'))
    if (after)
      requireRule(
        t.history.some(
          (r) =>
            r.input.purpose === 'story' &&
            r.input.quest === q.id &&
            r.input.encounter === q.encounter &&
            r.end === 'won',
        ),
      )
    if (q.id !== 'Q10' || !after) {
      if (t.step === 'report' && q.after) clues.push(q.after)
      requireRule(!t.puzzle && same(t.clues, clues))
      return
    }
  }
  requireRule(
    t.puzzle &&
      t.puzzle.id === q.id &&
      (t.step === 'report' || t.step === (q.id === 'Q10' ? 'after' : 'investigate')),
  )
  const v = t.puzzle.values
  switch (q.id) {
    case 'Q03': {
      const visited = v.map((x, i) => (i < 2 ? 'knots' : x))
      requireRule(prefix(v, crossing) && same(t.clues, [...new Set(visited)]))
      break
    }
    case 'Q05':
      requireRule(prefix(v, ['post', 'red']) && same(t.clues, v))
      break
    case 'Q07':
      requireRule(
        !v.length
          ? !t.clues.length
          : v.length === 3 &&
              t.clues[0] === 'well' &&
              t.clues.slice(1).every((x) => /^panel[123]$/.test(x)) &&
              v.every((x, i) => x === '0' || (/^[123]$/.test(x) && t.clues.includes('panel' + (i + 1)))),
      )
      break
    case 'Q09':
      requireRule(
        !v.length
          ? !t.clues.length
          : v.length === 3 &&
              t.clues[0] === 'shelter' &&
              t.clues.slice(1).every((x) => /^print[123]$/.test(x)) &&
              v.every((x, i) => x === (t.clues.includes('print' + (i + 1)) ? tracks[i] : '')),
      )
      break
    case 'Q10':
      requireRule(prefix(v, escort) && same(t.clues, v))
      break
    case 'Q11':
      requireRule(
        same(t.clues, v.length ? ['summit'] : []) &&
          distinct(v.map((x) => x.slice(0, 3))) &&
          v.every((x) => Object.hasOwn(signals, x.slice(0, 3)) && /^Q\d\d:(home|danger)$/.test(x)),
      )
      break
    default:
      requireRule(false)
  }
  requireRule((t.step === 'report') === puzzleSolved(q.id, v))
}

/** Reconcile ownership and balances from receipts on both sides of storage. */
export function validate(t: Travel) {
  requireRule(travelSchema.safeParse(t).success)
  requireRule(playerName(t.keeper) === t.keeper && distinct(t.signs) && distinct(t.seen))
  requireRule(validPosition(t.position, completed(t, 0)))
  requireRule(distinct(t.receipts.map((r) => r.key)) && distinct(t.receipts.map((r) => r.request)))
  const done = new Set<QuestId>()
  let balance = 0
  const learned: string[] = [],
    owned: string[] = [],
    ids: MemberId[] = [0, 1, 2]
  for (const r of t.receipts) {
    const [trip, kind, id, end, ...rest] = r.key.split('/')
    requireRule(trip === t.trip && token.safeParse(id).success && rest.length === 0)
    if (kind === 'attempt') {
      requireRule(end === 'end')
      continue
    }
    requireRule(end === undefined)
    if (kind === 'report') {
      const q = chapterOrder.find((q) => q.id === id)
      requireRule(q && canStart(q.id, done))
      done.add(q.id)
      if (q.tech) learned.push(q.tech)
      if (q.join !== null) ids.push(q.join)
      if (q.id === 'Q11') owned.push('keeperBell')
      balance += q.silver
    } else {
      const product = products.find((p) => p.id === id)
      requireRule(kind === 'buy' && product && done.has(product.unlock))
      balance -= product.price
      requireRule(balance >= 0)
      owned.push(id)
    }
  }
  const passives = [...springs, ...wildlife].filter((s) => t.seen.includes(s.id)).map((s) => s.passive)
  requireRule(
    distinct(t.learned) &&
      same(
        t.learned.filter((skill) => !passives.some((p) => p === skill)),
        learned,
      ) &&
      passives.every((p) => t.learned.includes(p)),
  )
  requireRule(t.xp === done.size * 100 && t.silver === balance && same(t.owned, owned))
  requireRule((t.ending !== 'none') === (done.size === chapterOrder.length))
  requireRule(
    same(
      t.members.map((m) => m.id),
      ids,
    ),
  )
  for (const m of t.members) {
    const own = initialMember(m.id)
    requireRule(
      m.skill === own.skill &&
        m.species === own.species &&
        m.coat === own.coat &&
        playerName(m.name) === m.name,
    )
    checkEquipment(t, m)
  }
  requireRule(
    distinct(t.members.map((m) => m.gear).filter(Boolean)) &&
      distinct(t.members.map((m) => m.look).filter(Boolean)),
  )
  checkParty(t, t.lineup)
  requireRule(t.lineup.some((s) => s.member === t.leader))
  requireRule(distinct(t.stories.map((s) => s.id)))
  for (const s of t.stories) {
    const story = stories.find((q) => q.id === s.id)
    requireRule(
      story && ids.includes(s.id) && t.seen.includes(story.spots[0]) && s.stage <= story.spots.length,
    )
    requireRule(
      s.step === (s.stage === 0 ? 'offered' : s.stage === story.spots.length ? 'done' : 'started'),
    )
  }
  progress(t, done)
  const paused = t.paused ?? []
  requireRule(distinct([t.quest, ...paused.map((q) => q.quest)]))
  for (const q of paused) progress({ ...t, ...q }, done)
  requireRule(distinct(t.history.map((r) => r.input.attempt)))
  for (const record of t.history) {
    requireRule(
      record.input.trip === t.trip && t.receipts.some((r) => r.key === record.input.attempt + '/end'),
    )
    requireRule(record.frame <= record.input.limit && validOrders(record.orders, record.frame))
  }
  if (t.active) {
    const { input, entrance } = t.active
    requireRule(t.active.frame < input.limit && validOrders(t.active.orders, t.active.frame))
    requireRule(input.trip === t.trip && same(entrance, t.position) && same(t.lineup, input.lineup))
    requireRule(!t.receipts.some((r) => r.key === input.attempt + '/end'))
    if (input.purpose === 'story') requireRule(input.quest === t.quest && t.step === 'ready')
  }
}
