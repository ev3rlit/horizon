import { compare, tick, publish, type GridPoint } from './grid.js'
import { validRate, type Rate } from './clock.js'
import { ok, fail, type Result } from '../cinematic/result.js'
import { digest } from '../cinematic/data.js'
import type { SequencePlan } from './compiler.js'
import type { Value } from './declaration.js'

type EventRow = SequencePlan['events'][number]
export type Occurrence = EventRow & Readonly<{ key: string; actionable: boolean }>
export type CrossingQuery = Readonly<{
  run?: string
  enter?: boolean
  visit?: number
  signal?: AbortSignal
}>
export type Bookmark = Readonly<{ after: string; index: number }>
export type EventPage = Readonly<{ items: readonly Occurrence[]; next?: Bookmark }>

function occurrence(row: EventRow, forward: boolean, q: CrossingQuery): Occurrence {
  const direction = forward ? row.direction : -row.direction
  const key = JSON.stringify([
    q.run ?? 'query',
    row.revision,
    row.path,
    row.marker.id,
    row.branch,
    row.iterations,
    direction,
    [q.visit ?? 0, ...row.visit],
  ])
  return {
    ...row,
    key,
    direction,
    actionable: forward && direction === 1 && row.marker.kind === 'action',
  }
}
type Position = Readonly<{ at: number; grid?: GridPoint }>
/** The frame and its rate are converted directly to an exact position on the sequence grid. */
export type Destination = number | Readonly<{ frame: number; rate: Rate; endpoint?: boolean }>
function position(plan: SequencePlan, to: Destination): Result<Position> {
  if (typeof to === 'number') return Number.isFinite(to) ? ok({ at: to }) : fail('range')
  if (!to || !Number.isSafeInteger(to.frame) || !validRate(to.rate)) return fail('clock')
  const [n, d] = plan.source.rate
  const [f, g] = to.rate
  const point = publish(
    [BigInt(to.frame) * BigInt(n) * BigInt(g), BigInt(d) * BigInt(f)],
    plan.source.rate,
  )
  return point && order(point, { at: plan.source.length }) <= 0 ? ok(point) : fail('range')
}
function order(a: Position, b: Position) {
  return a.grid || b.grid ? compare(tick(a.at, a.grid), tick(b.at, b.grid)) : Math.sign(a.at - b.at)
}
function bound(rows: readonly EventRow[], target: Position, inclusive: boolean) {
  let low = 0,
    high = rows.length
  while (low < high) {
    const m = (low + high) >> 1
    const relation = order(rows[m], target)
    if (relation < 0 || (inclusive && relation === 0)) low = m + 1
    else high = m
  }
  return low
}

/** Read at most 1024 markers. Resume with the exact returned bookmark, including at coincident timestamps. */
export function crossingPage(
  plan: SequencePlan,
  a: number,
  b: number,
  q: CrossingQuery = {},
  cursor?: Bookmark,
): Result<EventPage> {
  return page(plan, { at: a }, { at: b }, q, cursor)
}
function page(
  plan: SequencePlan,
  a: Position,
  b: Position,
  q: CrossingQuery,
  cursor?: Bookmark,
): Result<EventPage> {
  if (q.signal?.aborted) return fail('cancelled')
  if (![a, b].every(({ at }) => Number.isFinite(at) && at >= 0 && at <= plan.source.length))
    return fail('range')
  const rows = plan.events,
    forward = order(b, a) >= 0,
    dir = forward ? 1 : -1
  const begin = forward ? bound(rows, a, !(q.enter && a.at === 0)) : bound(rows, a, false) - 1
  const end = forward ? bound(rows, b, true) : bound(rows, b, false) - 1
  const key = (index: number) =>
    digest([plan.source.id, plan.source.revision, a, b, occurrence(rows[index], forward, q).key])
  let i = cursor ? cursor.index + dir : begin
  if (
    cursor &&
    (!Number.isSafeInteger(cursor.index) ||
      dir * (cursor.index - begin) < 0 ||
      dir * (end - cursor.index) <= 0 ||
      cursor.after !== key(cursor.index))
  )
    return fail('cursor')
  const items: Occurrence[] = []
  for (; i !== end && items.length < 1024; i += dir) items.push(occurrence(rows[i], forward, q))
  return i === end ? ok({ items }) : ok({ items, next: { after: key(i - dir), index: i - dir } })
}

/** Enumerate (from,to] or [to,from) without delivering any effects. Enter explicitly to include markers at zero. */
export function crossings(
  plan: SequencePlan,
  from: number,
  to: number,
  q: CrossingQuery = {},
): Result<readonly Occurrence[]> {
  return collect(plan, { at: from }, { at: to }, q)
}
function collect(
  plan: SequencePlan,
  from: Position,
  to: Position,
  q: CrossingQuery,
): Result<readonly Occurrence[]> {
  let cursor: Bookmark | undefined
  const result: Occurrence[] = []
  do {
    const read = page(plan, from, to, q, cursor)
    if (!read.ok) return read
    result.push(...read.value.items)
    cursor = read.value.next
  } while (cursor)
  return ok(result)
}

export type Cursor = Position &
  Readonly<{
    run: string
    visit: number
    direction: number
    entered: boolean
  }>
export type Turn = Readonly<{
  cursor: Cursor
  values: Readonly<Record<string, Value>>
  markers: readonly Occurrence[]
}>
/** Start a new independent visit. No markers are fired until advance. */
export function cursor(run: string): Cursor {
  return { at: 0, run, visit: 0, direction: 0, entered: false }
}
/** Prepare the complete value and marker turn. Adopt its new cursor only on successful commit. */
export function advance(
  plan: SequencePlan,
  previous: Cursor,
  to: Destination,
  signal?: AbortSignal,
): Result<Turn> {
  const target = position(plan, to)
  if (!target.ok) return target
  const direction = order(target.value, previous) || previous.direction
  const visit = previous.visit + (previous.direction !== 0 && direction !== previous.direction ? 1 : 0)
  const markers = collect(plan, previous, target.value, {
    run: previous.run,
    visit,
    enter: !previous.entered,
    signal,
  })
  if (!markers.ok) return markers
  const values = plan.read(
    target.value.at,
    typeof to !== 'number' && to.endpoint,
    undefined,
    target.value.grid,
  )
  return values.ok
    ? ok({
        cursor: { ...target.value, run: previous.run, visit, direction, entered: true },
        values: values.value,
        markers: markers.value,
      })
    : values
}
/** Jump to the explicit destination without emitting intermediate action, sound or annotation cues. */
export function skip(plan: SequencePlan, previous: Cursor, to: Destination): Result<Turn> {
  const target = position(plan, to)
  if (!target.ok) return target
  const values = plan.read(
    target.value.at,
    typeof to !== 'number' && to.endpoint,
    undefined,
    target.value.grid,
  )
  return values.ok
    ? ok({
        cursor: {
          ...target.value,
          run: previous.run,
          visit: previous.visit + 1,
          direction: 0,
          entered: true,
        },
        values: values.value,
        markers: [],
      })
    : values
}
/** Bake only the requested values. Both ends are integer ticks, with an exclusive upper bound. */
export function bake(
  plan: SequencePlan,
  start: number,
  end: number,
  signal?: AbortSignal,
): Result<readonly Readonly<Record<string, Value>>[]> {
  if (![start, end].every(Number.isSafeInteger) || start < 0 || end < start || end > plan.source.length)
    return fail('range')
  const rows: Readonly<Record<string, Value>>[] = []
  for (let i = start; i < end; i++) {
    if (signal?.aborted) return fail('cancelled')
    const result = plan.read(i)
    if (!result.ok) return result
    rows.push(result.value)
  }
  return ok(rows)
}
