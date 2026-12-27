import { fail, ok, type Result } from '../result.js'
export type Channel = 'move' | 'look' | 'interact' | 'ui' | 'skip'
const channels: readonly Channel[] = ['move', 'look', 'interact', 'ui', 'skip']
export type Actor = { player: string; role: string; generation: number; owner: string }
export type Claim = {
  owner: string
  channels: readonly Channel[]
  generation: number
  authorized?: readonly Channel[]
  ready?: boolean
  returnReady?: boolean
}
export type Lease = Readonly<{
  id: number
  generation: number
  owner: string
  channels: readonly Channel[]
}>
export type ExitReason = 'normal' | 'skip' | 'cancel'
export type ExitReceipt = Readonly<{
  id: number
  reason: ExitReason
  returned: readonly Channel[]
  throughInput: number
}>
type ChannelState = { stack: Lease[]; held: boolean; blocked: boolean; axis?: number; last: number }

/** Own controller stacks for one player. A lease is scoped to its actor generation and issuing controller. */
export function controls(subject: Actor) {
  let actor = { ...subject }
  let serial = 0,
    throughInput = 0
  const active = new Set<Lease>()
  const closed = new WeakMap<Lease, ExitReceipt>()
  const states = new Map<Channel, ChannelState>(
    channels.map((c) => [c, { stack: [], held: false, blocked: false, last: -1 }]),
  )
  const state = (c: Channel) => states.get(c)!
  function boundary(s: ChannelState) {
    if (s.held) s.blocked = true
    delete s.axis
  }
  /** Read the current recipient for one channel. */
  function owner(c: Channel) {
    return state(c).stack.at(-1)?.owner ?? actor.owner
  }
  /** Check every prerequisite before acquiring even one channel. */
  function enter(claim: Claim): Result<Lease> {
    if (claim.generation !== actor.generation) return fail('generation')
    if (!claim.owner || !actor.owner || claim.ready === false || claim.returnReady === false)
      return fail('notReady')
    if (
      claim.channels.some((c) => !states.has(c) || (claim.authorized && !claim.authorized.includes(c)))
    )
      return fail('authority')
    if (new Set(claim.channels).size !== claim.channels.length) return fail('duplicate')
    const lease = Object.freeze({
      id: ++serial,
      generation: actor.generation,
      owner: claim.owner,
      channels: Object.freeze([...claim.channels]),
    })
    for (const c of lease.channels) {
      const s = state(c)
      boundary(s)
      s.stack.push(lease)
    }
    active.add(lease)
    return ok(lease)
  }
  /** Invalidate a lower owner under a modal overlay without stealing the overlay's channels. */
  function exit(lease: Lease, reason: ExitReason): Result<ExitReceipt> {
    const old = closed.get(lease)
    if (old) return ok(old)
    if (!active.delete(lease)) return fail('stale')
    const returned: Channel[] = []
    for (const c of [...lease.channels].reverse()) {
      const s = state(c)
      if (s.stack.at(-1) === lease) {
        boundary(s)
        returned.push(c)
      }
      s.stack = s.stack.filter((l) => l !== lease)
    }
    const receipt = Object.freeze({
      id: lease.id,
      reason,
      returned: Object.freeze(returned),
      throughInput,
    })
    closed.set(lease, receipt)
    return ok(receipt)
  }
  /** Replace with a new default controller. Held buttons require release before crossing the boundary. */
  function replace(next: Actor): Result<void> {
    if (
      !next.owner ||
      next.player !== actor.player ||
      next.generation <= actor.generation ||
      !Number.isSafeInteger(next.generation)
    )
      return fail('generation')
    for (const lease of [...active].reverse()) exit(lease, 'cancel')
    actor = { ...next }
    for (const s of states.values()) boundary(s)
    return ok(undefined)
  }
  function accept(s: ChannelState, seq: number) {
    if (!Number.isSafeInteger(seq) || seq < 0 || seq <= s.last) return false
    s.last = seq
    throughInput = Math.max(throughInput, seq)
    return true
  }
  /** Dispatch one button edge. Repeated presses and held releases across an ownership change are suppressed. */
  function input(channel: Channel, seq: number, edge: 'down' | 'up'): Result<string | undefined> {
    const s = state(channel)
    if (!accept(s, seq)) return fail('stale')
    const down = edge === 'down'
    const emit = s.held !== down && !s.blocked
    s.held = down
    if (!down) s.blocked = false
    return ok(emit ? owner(channel) : undefined)
  }
  /** Rebase an absolute controller axis on its first sample after each handoff. */
  function axis(channel: Channel, seq: number, value: number): Result<{ owner: string; delta: number }> {
    const s = state(channel)
    if (!Number.isFinite(value)) return fail('range')
    if (!accept(s, seq)) return fail('stale')
    const delta = value - (s.axis ?? value)
    s.axis = value
    return ok({ owner: owner(channel), delta })
  }
  /** Inspect current owners without returning bearer capabilities. */
  function inspect() {
    return channels.map((channel) => {
      const s = state(channel)
      return {
        ...actor,
        channel,
        owner: owner(channel),
        previous: s.stack.at(-2)?.owner ?? actor.owner,
        lease: s.stack.at(-1)?.id,
        throughInput: s.last,
      }
    })
  }
  return Object.freeze({ enter, exit, owner, replace, input, axis, inspect })
}
export type Controls = ReturnType<typeof controls>
/** Enter a scene after checking its complete channel claim. */
export const enter = (control: Controls, claim: Claim) => control.enter(claim)
/** End one scene without changing another scene's owner. */
export const exit = (control: Controls, lease: Lease, reason: ExitReason) => control.exit(lease, reason)

export type Branch = { id: string; required: readonly string[]; optional?: readonly string[] }
export type Decision = {
  branch: string
  reason: 'selected' | 'timeout' | 'skip' | 'cancel'
  candidates: readonly string[]
}
/** Pause only local dialogue time. Resolve a branch once and never burst skipped incidental events. */
export function decision(branches: readonly Branch[], opened: number, timeoutTicks: number) {
  const options = branches.map(({ id, required, optional }) => ({
    id,
    required: [...required],
    optional: [...(optional ?? [])],
  }))
  let resolved: Decision | undefined
  let now = opened
  function resolve(
    at: number,
    option?: string,
    mode: 'select' | 'skip' | 'cancel' = 'select',
  ): Result<Decision | undefined> {
    if (resolved || !Number.isSafeInteger(at) || at < now) return fail('stale')
    if (
      !Number.isSafeInteger(opened) ||
      !Number.isSafeInteger(timeoutTicks) ||
      timeoutTicks < 0 ||
      opened < 0 ||
      !Number.isSafeInteger(opened + timeoutTicks)
    )
      return fail('range')
    const late = at > opened + timeoutTicks
    const branch = options.find((b) => b.id === option)
    if (option !== undefined && (!branch || late)) return fail('stale')
    if (mode === 'skip' && !branch) return fail('missing')
    now = at
    if (mode === 'cancel' || (!branch && at >= opened + timeoutTicks)) {
      resolved = { branch: '', reason: mode === 'cancel' ? 'cancel' : 'timeout', candidates: [] }
    } else if (branch) {
      resolved = {
        branch: branch.id,
        reason: mode === 'skip' ? 'skip' : 'selected',
        candidates: [...branch.required, ...(mode === 'skip' ? [] : branch.optional)],
      }
    }
    if (resolved) {
      Object.freeze(resolved.candidates)
      Object.freeze(resolved)
    }
    return ok(resolved)
  }
  return Object.freeze({
    resolve,
    inspect: () => ({ waiting: !resolved, at: now, pausedTicks: now - opened, resolved }),
  })
}

/** Freeze eligibility on entry. Late spectators can read the decision but cannot vote. */
export function quorum(participants: readonly string[], required: number) {
  const voters = new Set(participants)
  const votes = new Set<string>()
  const valid = Number.isSafeInteger(required) && required >= 1 && required <= voters.size
  function vote(id: string): Result<boolean> {
    if (!valid) return fail('range')
    if (!voters.has(id)) return fail('authority')
    if (votes.size >= required || votes.has(id)) return ok(false)
    votes.add(id)
    return ok(votes.size === required)
  }
  return Object.freeze({
    vote,
    inspect: () => ({ count: votes.size, required, approved: valid && votes.size === required }),
  })
}
