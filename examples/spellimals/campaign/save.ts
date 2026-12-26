import {
  compilePersistence,
  persistence,
  migrate,
  type Migration,
  type SaveStore,
} from 'everlight-engine/persistence'
import { asIssue, err, issue, ok, type Result } from 'everlight-engine/result'
import { freeze } from '../encounters/input'
import { applyCommand, begin } from './commands'
import { legacyPlan, plan, requireRule, state, type Run } from './rules'
import type { Change, Command, Profile, Slot, Travel } from './types'
import { validate } from './validate'

type Loaded = { slot: Slot; revision: number; run: Run; travel: Travel }
const reject = (code: string) => err(issue(code, { kind: 'rejection', path: ['travel'] }))
function failed(error: unknown) {
  if (
    error instanceof Error &&
    /^(edit|party|encounter|checkpoint|result)\.[A-Za-z]+$/.test(error.message)
  )
    return reject(error.message)
  return err(asIssue(error, 'validation', 'travel.invalid'))
}
function inspectRun(slot: Slot, revision: number, run: Run): Loaded {
  const t = state(run)
  validate(t)
  return { slot, revision, run, travel: freeze(structuredClone(t)) }
}

// Reading old slots is side-effect free. Only the next successful CAS publishes v2.
const addBranches: Migration = (snapshot) => {
  const old = legacyPlan().tryRestore(snapshot)
  if (!old.ok) return old
  const fresh = plan.create()
  try {
    const travel = state(old.value)
    validate(travel)
    const processor = snapshot.processors?.[0]
    requireRule(travel.paused === undefined && processor?.id === 'Travel')
    const saved = processor.state
    requireRule(saved && typeof saved === 'object' && !Array.isArray(saved))
    return ok({
      ...snapshot,
      game: fresh.snapshot().game,
      processors: [{ ...processor, state: { ...saved, paused: [] } }],
    })
  } finally {
    fresh.dispose()
    old.value.dispose()
  }
}

/** One writer per tab. The visible run is never used to build an in-place draft. */
export function campaign(store: SaveStore, clock: () => number = Date.now) {
  const saves = compilePersistence(persistence('SpellimalsRPG', 2, migrate(1, 'addBranches')), store, {
    addBranches,
  })
  const unresolved = new Set<Slot>()
  let live: Loaded | null = null
  let epoch = 0,
    busy = false,
    disposed = false

  async function fetchSlot(slot: Slot): Promise<Result<Loaded | null>> {
    const found = await saves.find(slot)
    if (!found.ok) return found
    if (found.value === null) return ok(null)
    const restored = plan.tryRestore(found.value.snapshot)
    if (!restored.ok) return restored
    try {
      return ok(inspectRun(slot, found.value.revision, restored.value))
    } catch {
      restored.value.dispose()
      return reject('travel.invalid')
    }
  }
  function adopt(value: Loaded) {
    live?.run.dispose()
    live = value
    unresolved.delete(value.slot)
  }
  async function peek(slot: Slot) {
    const found = await fetchSlot(slot)
    if (!found.ok) return found
    if (!found.value) return ok(null)
    const { travel, revision, run } = found.value
    run.dispose()
    return ok({ travel, revision })
  }
  async function load(slot: Slot): Promise<Result<Travel>> {
    if (disposed) return reject('save.closed')
    const token = ++epoch
    const result = await fetchSlot(slot)
    if (!result.ok) return result
    if (token !== epoch) {
      result.value?.run.dispose()
      return reject('trip.stale')
    }
    if (!result.value) {
      unresolved.delete(slot)
      return reject('save.missing')
    }
    adopt(result.value)
    return ok(result.value.travel)
  }

  async function commit(
    slot: Slot,
    expected: number,
    command: Command | Profile,
  ): Promise<Result<Change>> {
    if (disposed) return reject('save.closed')
    if (busy) return reject('save.busy')
    if (unresolved.has(slot)) return reject('save.unresolved')
    const create = !('kind' in command)
    const { trip, request } = command
    const token = ++epoch
    busy = true
    let candidate: Run | undefined
    try {
      if (create && expected !== 0) {
        const original = await fetchSlot(slot)
        if (!original.ok) return original
        original.value?.run.dispose()
        if (original.value?.revision !== expected) return reject('save.conflict')
        if (original.value.travel.trip === trip) return reject('trip.stale')
        if (token !== epoch) return reject('trip.stale')
      }
      candidate = create ? plan.create() : plan.restore(live!.run.snapshot())
      let key: string | null = null
      if (create) begin(candidate, command, clock())
      else key = applyCommand(candidate, command, clock())
      const proposed = inspectRun(slot, expected + 1, candidate)
      const event = create ? 'begin' : command.kind
      const change = (revision: number, recovered: boolean) =>
        ok({ revision, request, events: [event], recovered })
      const saved = await saves.save(slot, candidate, expected)
      if (token !== epoch) return reject('trip.stale')
      if (saved.ok) {
        adopt(proposed)
        candidate = undefined
        return change(saved.value, false)
      }

      // A write can commit even if the adapter loses its response. Read one
      // snapshot back and compare the request, not just the revision or seed.
      const recovered = await fetchSlot(slot)
      if (token !== epoch) {
        if (recovered.ok) recovered.value?.run.dispose()
        return reject('trip.stale')
      }
      if (!recovered.ok) {
        unresolved.add(slot)
        return reject('save.unresolved')
      }
      const current = recovered.value
      if (!current) return expected === 0 ? saved : reject('save.conflict')
      if (current.travel.trip !== trip || current.revision <= expected) {
        current.run.dispose()
        return current.revision === expected ? saved : reject('save.conflict')
      }
      const receipt = key && current.travel.receipts.find((r) => r.key === key)
      const matched =
        current.travel.lastRequest === request || (!!receipt && receipt.request === request)
      adopt(current)
      if (matched) return change(current.revision, true)
      if (receipt)
        return reject(
          event === 'report' ? 'report.duplicate' : event === 'buy' ? 'shop.sold' : 'attempt.closed',
        )
      return reject('save.conflict')
    } catch (error) {
      return failed(error)
    } finally {
      candidate?.dispose()
      busy = false
    }
  }

  return {
    read: () => live?.travel ?? null,
    revision: () => live?.revision ?? 0,
    slot: () => live?.slot ?? null,
    peek,
    load,
    create: (slot: Slot, expected: number, profile: Profile) => commit(slot, expected, profile),
    async dispatch(command: Command): Promise<Result<Change>> {
      if (!live) return reject('trip.stale')
      return commit(live.slot, live.revision, command)
    },
    dispose() {
      disposed = true
      epoch++
      live?.run.dispose()
      live = null
    },
  }
}
