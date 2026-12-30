// Pure design oracle. It assigns quotas to already validated candidates. It
// neither starts a worker nor invokes a user function while updating a ledger.
import * as cpu from '../reference/model.mjs'

function requireValue(ok, code) {
  if (!ok) throw new Error(code)
}
export function quotas(budget, candidates) {
  // budget.scopes is the remaining capacity of each shared ancestor. Each
  // candidate names an ancestor at most once. Costs are cumulative by width.
  const remaining = { ...budget.scopes }
  let slots = budget.slots,
    bytes = budget.bytes
  const shares = candidates.map(() => 0)
  function give(i, count) {
    const { limit, path = [], cost } = candidates[i]
    const from = shares[i],
      to = from + count
    if (to > limit || count > slots || path.some((k) => remaining[k] < count)) return false
    const additional = cost ? cost[to] - cost[from] : 0
    if (additional > bytes) return false
    shares[i] = to
    slots -= count
    bytes -= additional
    for (const k of path) remaining[k] -= count
    return true
  }
  for (const [i, c] of candidates.entries()) {
    if (c.mode === 'fixed' || c.mode === 'parallel') {
      requireValue(give(i, c.mode === 'fixed' ? c.count : 2), 'policy.capacity')
    }
  }
  for (const [i, c] of candidates.entries()) {
    if (c.mode === 'algorithm') give(i, 1)
    if (c.mode === 'adaptive' || c.mode === 'available') give(i, 2)
  }
  // Among the eligible candidates that can still grow, increase the smallest
  // share first. Original input order breaks ties, even when IDs repeat.
  while (slots > 0) {
    const active = shares
      .map((n, i) => ({ n, i }))
      .filter(({ n, i }) => n && candidates[i].mode !== 'fixed')
    active.sort((a, b) => a.n - b.n || a.i - b.i)
    if (!active.some(({ i }) => give(i, 1))) break
  }
  return shares
}

export function choose(nominal, live, jobs, registry = new Map()) {
  const maximum = quotas(nominal, jobs)
  const available = quotas(
    live,
    jobs.map((c, i) => ({ ...c, limit: maximum[i] })),
  )
  return jobs.map((c, i) => {
    const context = {
      maximum: maximum[i],
      available: available[i],
      groups: c.groups ?? c.limit,
      units: c.units ?? c.limit,
      width: c.rule ?? { op: c.mode, count: c.count },
    }
    return { ...cpu.decide(context, c.history, registry), maximum: maximum[i], available: available[i] }
  })
}

// A released port may cross a lease boundary only with explicit proof.
// The time argument is monotonic, in milliseconds. A lane with an owner may
// never be reissued by this transition. It is handled by the quota ledger.
export function handoff(receipt, next) {
  if (receipt.state === 'owned') return 'busy'
  if (receipt.state === 'retiring') return 'wait'
  if (receipt.state === 'fenced') return 'reject'
  if (receipt.state === 'empty') return 'launch'
  const clean =
    receipt.state === 'idle' &&
    receipt.reusable &&
    receipt.ack &&
    receipt.drained &&
    !receipt.failed &&
    !receipt.closing &&
    !receipt.borrowed &&
    !receipt.tainted
  if (!clean || receipt.key !== next.key || next.now >= receipt.deadline) return 'retire'
  requireValue(next.generation > receipt.generation && next.lease > receipt.lease, 'policy.generation')
  return 'hello'
}

// A new hello must use a new lease and generation. Validate an incoming reply
// against its own lease before considering its per-lease request number.
export function reply(active, h) {
  if (h.slot !== active.slot || h.kind !== active.kind || h.session !== h.lease) return 'reject'
  if (h.generation < active.generation && h.lease < active.lease) return 'stale'
  if (h.generation !== active.generation || h.lease !== active.lease) return 'reject'
  if (h.request < active.request) return 'stale'
  return h.request === active.request && h.phase === active.phase ? 'accept' : 'reject'
}
