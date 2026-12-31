import { fail } from '../ir/fault'
import { allowance, type BudgetSample } from './cache-budget'
export { allowance, costWindow, memoryBudget, type BudgetSample } from './cache-budget'

type Bank = 0 | 1
export type Ticket = Readonly<{
  device: number
  session: number
  world: number
  cell: string
  format: number
  slot: number
  generation: number
  dependency: number
  request: number
  readBank: Bank
  writeBank: Bank
}>

export type CacheOptions = Readonly<{
  capacity: number
  device?: number
  session?: number
  world?: number
  format?: number
  /** Equal revisions must describe identical inputs, including their dependencies. */
  revision?: string
  maxAgeMs?: number
  targetMs?: number
  /** Actual storage of one physical slot, including both banks. */
  slotBytes?: number
  limitBytes?: number
}>

type Published<T> = Readonly<{ ticket: Ticket; value: T; observedAtMs: number; revision?: string }>
type Job<T> = { ticket: Ticket; mask: number; output?: { value: T } }
type Slot<T> = {
  cell: string
  index: number
  generation: number
  dependency: number
  revision?: string
  current: Bank
  banks: [Published<T>?, Published<T>?]
  pins: [number, number]
  lastUse: number
  job?: Job<T>
}
type Need = { views: Map<string, number>; since: number; misses: number }
type View = { cells: Set<string>; turn: number }

/** Maps an absolute world position to a stable level and integer cell address. */
export function cellKey(position: readonly number[], level = 0, spacingM = 2): string {
  const width = spacingM * 2 ** level
  if (
    !Number.isInteger(level) ||
    level < 0 ||
    !(width > 0) ||
    !Number.isFinite(width) ||
    position.length !== 3
  )
    fail(
      'lighting.cell',
      ['lighting', 'volume'],
      'Expected positive spacing, a level and three world coordinates.',
    )
  const coordinates = position.map((x) => Math.floor(x / width))
  if (!coordinates.every(Number.isSafeInteger))
    fail('lighting.cell', ['lighting', 'volume'], 'Cell address outside the safe integer range.')
  return [level, ...coordinates].join(':')
}

/**
 * Owns the address table of one world in one device session. Ticket identity stays in the
 * host. A worker or GPU completion resolves the original ticket, never a reconstructed one.
 */
export function cache<T>(options: CacheOptions) {
  const {
    capacity,
    world = 0,
    session = 0,
    format = 1,
    maxAgeMs = 500,
    slotBytes = 0,
    limitBytes = 128 * 1024 * 1024,
  } = options
  let device = options.device ?? 0
  if (
    ![capacity, world, session, format, slotBytes, limitBytes, device].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    !capacity ||
    !Number.isFinite(maxAgeMs) ||
    maxAgeMs <= 0
  )
    fail('lighting.cache', ['lighting', 'cache'], 'Invalid pool dimensions or ownership.')
  const views = new Map<string, View>()
  const needs = new Map<string, Need>()
  const slots = new Map<string, Slot<T>>()
  const jobs = new Set<Slot<T>>()
  const free: number[] = []
  let revision = options.revision
  let clock = 0,
    turn = 0,
    serial = 0,
    generation = 0,
    published = 0,
    reused = 0,
    discarded = 0,
    starved = 0,
    peakBytes = 0
  const reasons = { stale: 0, cancel: 0, duplicate: 0, coverage: 0, busy: 0, pressure: 0 }
  const pinned = (slot: Slot<T>) => slot.pins[0] + slot.pins[1]
  function drop(slot: Slot<T>) {
    slots.delete(slot.cell)
    free.push(slot.index)
  }
  function current(slot: Slot<T> | undefined) {
    if (!slot) return
    const data = slot.banks[slot.current]
    if (data && data.ticket.dependency === slot.dependency) return data
  }
  function reject(reason: keyof typeof reasons) {
    reasons[reason]++
    return false
  }
  function abort(slot: Slot<T>, reason: keyof typeof reasons) {
    if (slot.job) {
      slot.job = undefined
      jobs.delete(slot)
      discarded++
      reasons[reason]++
    }
  }
  function remove(view: string, cell: string) {
    const need = needs.get(cell)
    if (!need) return
    need.views.delete(view)
    if (need.views.size === 0) {
      needs.delete(cell)
      const slot = slots.get(cell)
      if (slot) abort(slot, 'cancel')
    }
  }
  /** Replaces a single view's ordered requests. Unchanged requests keep their original age. */
  function demand(view: string, cells: readonly string[], nowMs: number) {
    clock = nowMs
    const row = views.get(view) ?? { cells: new Set<string>(), turn: 0 }
    const next = new Set(cells)
    for (const cell of row.cells) if (!next.has(cell)) remove(view, cell)
    let priority = 0
    for (const cell of next) {
      const need = needs.get(cell) ?? { views: new Map<string, number>(), since: nowMs, misses: 0 }
      if (!row.cells.has(cell) && (need.views.size > 0 || current(slots.get(cell)))) reused++
      need.views.set(view, priority++)
      needs.set(cell, need)
    }
    row.cells = next
    views.set(view, row)
  }
  /** Detaches one view. Submitted work keeps its address pinned until its completion callback. */
  function release(view: string) {
    const row = views.get(view)
    if (!row) return
    for (const cell of row.cells) remove(view, cell)
    views.delete(view)
    if (!views.size) {
      for (const slot of slots.values()) {
        if (!pinned(slot)) drop(slot)
        else {
          slot.dependency++
          slot.banks = []
        }
      }
    }
  }
  function acquire(cell: string) {
    let index = free.pop()
    if (index === undefined) {
      if (slots.size < capacity && (slots.size + 1) * slotBytes <= limitBytes) index = slots.size
      else {
        let victim: Slot<T> | undefined
        for (const s of slots.values())
          if (!needs.has(s.cell) && !pinned(s) && (!victim || s.lastUse < victim.lastUse)) victim = s
        if (!victim) {
          reject('pressure')
          return
        }
        slots.delete(victim.cell)
        index = victim.index
      }
    }
    const slot: Slot<T> = {
      cell,
      index,
      generation: ++generation,
      dependency: 0,
      revision,
      current: 0,
      banks: [],
      pins: [0, 0],
      lastUse: clock,
    }
    slots.set(cell, slot)
    peakBytes = Math.max(peakBytes, slots.size * slotBytes)
    return slot
  }
  function available(slot?: Slot<T>) {
    return !slot || (!slot.job && !current(slot) && !slot.pins[slot.current === 0 ? 1 : 0])
  }
  function candidate(need: Need) {
    let best = ''
    let turnAt = Infinity,
      rank = Infinity
    for (const [id, priority] of need.views) {
      const served = views.get(id)!.turn
      if (served < turnAt || (served === turnAt && priority < rank)) {
        best = id
        turnAt = served
        rank = priority
      }
    }
    return { view: best, turn: turnAt, rank }
  }
  /** Returns the oldest overdue address, otherwise the first request of the least recently served view. */
  function next(nowMs: number) {
    clock = nowMs
    let canAllocate = slots.size < capacity && (slots.size + 1) * slotBytes <= limitBytes
    if (!canAllocate && slots.size > 0) {
      for (const slot of slots.values()) {
        if (!needs.has(slot.cell) && !pinned(slot)) {
          canAllocate = true
          break
        }
      }
    }
    let best: string | undefined
    let oldest = Infinity,
      lastTurn = Infinity,
      rank = Infinity
    for (const [cell, need] of needs) {
      const slot = slots.get(cell)
      if ((!slot && !canAllocate) || !available(slot)) continue
      const row = candidate(need)
      const age = nowMs - need.since >= maxAgeMs ? need.since : Infinity
      if (
        age < oldest ||
        (age === oldest && (row.turn < lastTurn || (row.turn === lastTurn && row.rank < rank)))
      ) {
        best = cell
        oldest = age
        lastTurn = row.turn
        rank = row.rank
      }
    }
    return best
  }
  /** Reserves an unpinned write bank exactly once across all requesting views. */
  function request(cell: string): Ticket | undefined {
    const need = needs.get(cell)
    if (!need) return
    const slot = slots.get(cell) ?? acquire(cell)
    if (!slot) return
    if (!available(slot)) {
      reject('busy')
      return
    }
    const due = next(clock)
    if (due !== undefined && due !== cell) {
      const missed = needs.get(due)!
      if (clock - missed.since >= maxAgeMs && ++missed.misses === 2) starved++
    }
    views.get(candidate(need).view)!.turn = ++turn
    need.misses = 0
    const ticket: Ticket = Object.freeze({
      device,
      session,
      world,
      cell,
      format,
      slot: slot.index,
      generation: slot.generation,
      dependency: slot.dependency,
      request: ++serial,
      readBank: slot.current,
      writeBank: slot.current === 0 ? 1 : 0,
    })
    slot.banks[ticket.writeBank] = undefined
    slot.job = { ticket, mask: 0 }
    jobs.add(slot)
    return ticket
  }
  function pending(ticket: Ticket) {
    const slot = slots.get(ticket.cell)
    if (!slot || slot.job?.ticket !== ticket) {
      reject('stale')
      return
    }
    return slot
  }
  /** Accepts each index once. Inconsistent coverage invalidates the whole cube. */
  function face(ticket: Ticket, index: number) {
    const slot = pending(ticket)
    if (!slot) return false
    const job = slot.job!
    if (!Number.isInteger(index) || index < 0 || index > 5) {
      abort(slot, 'coverage')
      return false
    }
    if (job.mask & (1 << index)) {
      abort(slot, 'duplicate')
      return false
    }
    job.mask |= 1 << index
    return true
  }
  /** Reports the producer fence after all required faces, filtering and transfers. */
  function complete(ticket: Ticket, value: T) {
    const slot = pending(ticket)
    if (!slot) return false
    if (slot.job!.mask !== 63) {
      abort(slot, 'coverage')
      return false
    }
    if (slot.job!.output) return reject('duplicate')
    slot.job!.output = { value }
    return true
  }
  /** Publishes only the completed work at the shared frame boundary. */
  function commit(nowMs: number) {
    clock = nowMs
    const changes: Ticket[] = []
    for (const slot of jobs) {
      const job = slot.job!
      if (!job.output) continue
      const ticket = job.ticket
      if (
        !needs.has(slot.cell) ||
        ticket.dependency !== slot.dependency ||
        ticket.device !== device ||
        ticket.generation !== slot.generation ||
        ticket.readBank !== slot.current ||
        ticket.readBank === ticket.writeBank
      ) {
        abort(slot, 'stale')
        continue
      }
      if (slot.pins[ticket.writeBank]) continue
      slot.current = ticket.writeBank
      slot.banks[slot.current] = {
        ticket,
        value: job.output.value,
        observedAtMs: nowMs,
        revision: slot.revision,
      }
      slot.lastUse = nowMs
      slot.job = undefined
      jobs.delete(slot)
      changes.push(ticket)
      published++
    }
    return changes
  }
  /** A source transition may certify the current committed bank as equivalent
   * for this cell. It must never promote an inactive bank or an unfinished job. */
  function invalidate(
    cells?: readonly string[],
    nowMs = clock,
    version?: string,
    preserve?: (entry: T) => boolean,
  ) {
    clock = nowMs
    const previous = revision
    if (!cells) revision = version
    for (const cell of cells ? new Set(cells) : slots.keys()) {
      const slot = slots.get(cell)
      if (!slot) continue
      abort(slot, 'cancel')
      const active = current(slot)
      const canRetain = previous && slot.revision === previous && active?.revision === previous
      slot.revision = version
      const saved = version === undefined ? -1 : slot.banks.findIndex((b) => b?.revision === version)
      if (saved >= 0) {
        slot.current = saved as Bank
        slot.dependency = slot.banks[slot.current]!.ticket.dependency
        reused++
      } else if (canRetain && version && active && preserve?.(active.value)) {
        slot.banks[slot.current] = { ...active, revision: version }
        reused++
      } else {
        slot.dependency = ++serial
        const need = needs.get(cell)
        if (need) need.since = nowMs
      }
    }
  }
  /** Pins a submitted reader or writer. Invoke the returned release when its fence settles. */
  function pin(ticket: Ticket) {
    const slot = slots.get(ticket.cell)
    if (!slot || !(slot.job?.ticket === ticket || current(slot)?.ticket === ticket)) return
    const bank = ticket.writeBank
    slot.pins[bank]++
    let released = false
    return () => {
      if (released || slots.get(ticket.cell) !== slot) return
      released = true
      slot.pins[bank]--
      if (!views.size && !pinned(slot)) drop(slot)
    }
  }
  /** Cancels only the exact allocation that originated the work. */
  function cancel(ticket: Ticket) {
    const slot = pending(ticket)
    if (!slot) return false
    abort(slot, 'cancel')
    return true
  }
  /** Reads the currently published contents, without waiting for the producer. */
  function lookup(cell: string) {
    const slot = slots.get(cell)
    const data = current(slot)
    if (slot && data) slot.lastUse = clock
    return data?.value
  }
  /** Invalidates handles and fences on device loss. Active views demand a fresh capture. */
  function lose(nowMs = clock) {
    device++
    for (const slot of jobs) abort(slot, 'cancel')
    for (const need of needs.values()) {
      need.since = nowMs
      need.misses = 0
    }
    slots.clear()
    free.length = 0
    clock = nowMs
  }
  /** Reports address pressure and freshness separately from submitted and published counts. */
  function stats(nowMs = clock) {
    let pins = 0,
      resident = 0,
      queued = 0,
      oldestMs = 0,
      overdue = 0
    for (const slot of slots.values()) {
      pins += pinned(slot)
      if (current(slot)) resident++
    }
    for (const [cell, need] of needs) {
      const slot = slots.get(cell)
      if (current(slot)) continue
      if (!slot?.job) queued++
      const age = nowMs - need.since
      if (age >= maxAgeMs) overdue++
      oldestMs = Math.max(oldestMs, age)
    }
    return {
      device,
      views: views.size,
      demanded: needs.size,
      queued,
      inFlight: jobs.size,
      resident,
      published,
      reused,
      discarded,
      oldestMs,
      overdue,
      starved,
      pins,
      slots: slots.size,
      bytes: slots.size * slotBytes,
      peakBytes,
      reasons: { ...reasons },
    }
  }
  return {
    demand,
    release,
    next,
    request,
    face,
    complete,
    commit,
    pin,
    invalidate,
    lookup,
    allowance: (sample: BudgetSample) => allowance({ targetMs: options.targetMs, ...sample }),
    inspect: (cell: string) => current(slots.get(cell)),
    cancel,
    lose,
    stats,
  }
}
