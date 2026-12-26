import { produced } from '../encounters'
import { validOrders } from '../encounters/orders'
import { initialMember } from '../content/animals'
import { wildlife } from '../content/wild'
import { chapterOrder, quests, reported } from '../content/quests'
import { prepareSortie, same, validateSortie } from '../encounters/input'
import { completed, validPosition } from '../field/model'
import { arrange, buy, companion, equip, playerName } from './inventory'
import { accept, discover, focus, inspect, near, report, story, travel } from './progression'
import { book, initial, requireRule, state, type Run } from './rules'
import { token, type BattleRecord, type Command, type Profile, type Sortie, type Travel } from './types'

export function begin(run: Run, profile: Profile, now: number) {
  const { trip, request, keeper = '하루', seed = 47341 } = profile
  requireRule(token.safeParse(trip).success && token.safeParse(request).success, 'request.invalid')
  const next: Travel = {
    ...structuredClone(initial),
    trip,
    keeper: playerName(keeper),
    seed,
    lastRequest: request,
    savedAt: now,
    signs: [],
    seen: [],
    clues: [],
    paused: [],
    stories: [],
    receipts: [],
    learned: [],
    owned: [],
    history: [],
    members: [initialMember(0), initialMember(1), initialMember(2)],
    lineup: [
      { member: 0, cell: 'BC' },
      { member: 1, cell: 'FC' },
      { member: 2, cell: 'BR' },
    ],
  }
  requireRule(run.processor(book).command('begin', { next }))
}

function closed(t: Travel, attempt: string) {
  return t.receipts.some((r) => r.key === attempt + '/end')
}

function depart(t: Travel, input: Sortie, request: string) {
  validateSortie(input)
  requireRule(input.attempt === t.trip + '/attempt/' + request, 'attempt.stale')
  requireRule(!closed(t, input.attempt), 'attempt.closed')
  if (input.purpose === 'story') {
    requireRule(
      t.step === 'ready' &&
        t.quest &&
        t.quest === input.quest &&
        quests[t.quest].encounter === input.encounter,
      'quest.step',
    )
    requireRule(near(t, input.encounter), 'field.range')
  } else {
    const stage = chapterOrder.find((q) => q.encounter === input.encounter)
    requireRule(input.purpose === 'rematch' && stage && reported(t, stage.id), 'quest.step')
    requireRule(near(t, 'tower'), 'field.range')
  }
  const expected = prepareSortie(t, input.encounter, input.lineup, request, input.purpose)
  requireRule(same(input, expected), 'encounter.invalid')
  arrange(t, expected.lineup)
  t.active = { input: expected, frame: 0, entrance: { ...t.position } }
}

// Wild battles are temporary. Only a genuine first win for this party at
// this landmark can add a discovery. No story result or silver changes hands.
function tame(t: Travel, record: BattleRecord, request: string) {
  requireRule(
    produced(record) &&
      record.end === 'won' &&
      record.input.purpose === 'wild' &&
      record.input.quest === null,
    'result.invalid',
  )
  const { input } = record
  const wild = wildlife.find((w) => w.encounter === input.encounter)
  requireRule(wild && wild.region === t.position.region && near(t, wild.id), 'field.range')
  requireRule(!t.seen.includes(wild.id), 'wild.tamed')
  requireRule(
    same(input, prepareSortie(t, input.encounter, t.lineup, request, 'wild')),
    'result.invalid',
  )
  t.seen.push(wild.id)
  t.learned.push(wild.passive)
}

function inProgress(t: Travel, attempt: string) {
  if (!t.active && closed(t, attempt)) requireRule(false, 'attempt.closed')
  requireRule(t.active && t.active.input.attempt === attempt, 'attempt.stale')
  return t.active
}

function finish(t: Travel, record: BattleRecord, retreat: boolean) {
  const active = inProgress(t, record.input.attempt)
  requireRule(
    produced(record) &&
      same(active.input, record.input) &&
      Number.isSafeInteger(record.frame) &&
      validOrders(record.orders, record.frame, active.orders, active.frame) &&
      record.frame <= active.input.limit &&
      (record.end === 'retreat') === retreat &&
      record.end !== 'practice',
    'result.invalid',
  )
  const { input } = active
  requireRule(
    input.goal.kind === 'calm' &&
      record.units.length === input.units.length &&
      input.units.every((u) =>
        record.units.some((v) => v.key === u.key && v.side === u.side && Number.isFinite(v.hp)),
      ),
    'result.invalid',
  )
  const alive = record.units.some((u) => u.side === 'dawn' && u.hp > 0)
  const remaining = input.goal.targets.some((key) => record.units.some((u) => u.key === key && u.hp > 0))
  const end = !alive
    ? remaining
      ? 'wipe'
      : 'mutual'
    : !remaining
      ? 'won'
      : record.frame === input.limit
        ? 'timeout'
        : 'retreat'
  requireRule(record.end === end, 'result.invalid')
  const first = t.history.find((r) => r.input.encounter === input.encounter && r.end === 'won')
  t.history = t.history.filter((r) => r.input.encounter !== input.encounter || r === first)
  t.history.push(structuredClone(record))
  t.position = active.entrance
  t.active = null
  if (input.purpose === 'story' && end === 'won') {
    t.step = 'after'
    if (t.quest === 'Q10') t.puzzle = { id: t.quest, values: [] }
  }
}

/** Compute a detached proposal from the last committed state. Only the book
 * can apply it. Payouts, debits and receipts are evaluated by its row rules. */
export function applyCommand(run: Run, cmd: Command, now: number) {
  const original = state(run)
  requireRule(original.trip === cmd.trip, 'trip.stale')
  requireRule(token.safeParse(cmd.request).success, 'request.invalid')
  if (original.active && !['finish', 'retreat', 'cancel', 'checkpoint'].includes(cmd.kind))
    requireRule(false, 'battle.active')
  const t = structuredClone(original)
  if (cmd.position && !original.active) {
    requireRule(
      (cmd.kind === 'save' || cmd.position.region === t.position.region) &&
        validPosition(cmd.position, completed(t, 0)),
      'field.range',
    )
    t.position = { ...cmd.position }
  }
  const attempt = original.active?.input.attempt ?? null
  let key: string | null = null
  let item: string | null = null
  switch (cmd.kind) {
    case 'save':
      break
    case 'discover':
      discover(t, cmd.payload)
      break
    case 'tame':
      tame(t, cmd.payload, cmd.request)
      break
    case 'accept':
      accept(t, cmd.payload)
      break
    case 'focus':
      focus(t, cmd.payload)
      break
    case 'inspect':
      inspect(t, cmd.payload)
      break
    case 'solve':
      inspect(t, cmd.payload.spot, cmd.payload.choice)
      break
    case 'report':
      item = cmd.payload
      key = t.trip + '/report/' + item
      report(t, cmd.payload)
      break
    case 'story':
      story(t, cmd.payload.member, cmd.payload.spot, cmd.payload.choice)
      break
    case 'travel':
      travel(t, cmd.payload)
      break
    case 'track':
      t.tracked = cmd.payload
      break
    case 'buy':
      item = cmd.payload
      key = t.trip + '/buy/' + item
      buy(t, item)
      requireRule(near(t, 'shop'), 'field.range')
      break
    case 'rename':
      companion(t, cmd.payload.member).name = playerName(cmd.payload.name)
      break
    case 'equip':
      equip(t, cmd.payload)
      break
    case 'arrange':
      arrange(t, cmd.payload)
      break
    case 'leader':
      requireRule(
        t.lineup.some((seat) => seat.member === cmd.payload),
        'party.unknown',
      )
      t.leader = cmd.payload
      break
    case 'depart':
      depart(t, cmd.payload, cmd.request)
      break
    case 'checkpoint': {
      const { attempt, frame, orders } = cmd.payload
      const active = inProgress(t, attempt)
      requireRule(
        frame > active.frame &&
          frame < active.input.limit &&
          validOrders(orders, frame, active.orders, active.frame),
        'checkpoint.invalid',
      )
      active.frame = frame
      if (orders) active.orders = structuredClone(orders)
      break
    }
    case 'finish':
    case 'retreat':
      finish(t, cmd.payload, cmd.kind === 'retreat')
      key = attempt + '/end'
      break
    case 'cancel':
      t.position = inProgress(t, cmd.payload).entrance
      key = attempt + '/end'
      t.active = null
      break
    case 'endParade':
      requireRule(t.ending === 'parade', 'ending.order')
      t.ending = 'home'
      t.position = { ...initial.position }
      break
    default:
      requireRule(false, 'command.invalid')
  }
  requireRule(
    cmd.request !== original.lastRequest && !original.receipts.some((r) => r.request === cmd.request),
    'request.duplicate',
  )
  t.savedAt = now
  t.lastRequest = cmd.request
  const session = run.processor(book)
  const data = { trip: cmd.trip, next: t, key, item, attempt }
  // Wild wins use the v2 discovery effect after the independent result checks.
  const command = cmd.kind === 'tame' ? 'discover' : cmd.kind
  requireRule(session.read(command, data) && session.command(command, data), 'command.rejected')
  return key
}
